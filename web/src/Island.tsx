// Dynamic-Island-style pop-up for new WhatsApp messages while itaOS is open.
// A black pill drops from the top, grows into a card (customer, message preview), and opens the chat on tap.
// Phone notifications (push) still cover the app when it is closed; this covers the app when it is open.
import { openChat } from "./ChatOverlay";
import { useEffect, useRef, useState } from "react";
import { supabase } from "./lib";
import { onLive } from "./realtime";
import type { Workspace } from "./lib";
import { leaveLayers } from "./backStack";
import { islandMode, setIslandMode, whyPop, newCallReason, busyNow, type Why } from "./islandRules";

type Note = { id: string; name: string; text: string; count: number; why?: Why };
type Phase = "hidden" | "pill" | "open" | "leaving";

export { islandMode, setIslandMode } from "./islandRules";
export const islandOn = () => islandMode() !== "off";
/** Show a sample pop-up (Settings → Phone app → "Show me"). */
export const islandPreview = (sw: boolean) => window.dispatchEvent(new CustomEvent("itaos:island", {
  detail: { id: "", name: sw ? "Mteja (mfano)" : "Customer (example)", text: sw ? "Habari, bidhaa hii inapatikana bei gani?" : "Hi, how much is this one?", count: 1 } satisfies Note,
}));

const SHOW_MS = 8000;

function preview(type: string, body: string | null, sw: boolean) {
  const T = (en: string, s: string) => (sw ? s : en);
  switch (type) {
    case "image": return "📷 " + (body && body !== "[image]" ? body : T("Photo", "Picha"));
    case "audio": return "🎤 " + T("Voice note", "Ujumbe wa sauti");
    case "video": return "🎥 " + (body && body !== "[video]" ? body : T("Video", "Video"));
    case "document": return "📄 " + (body && body !== "[document]" ? body : T("File", "Faili"));
    case "location": return "📍 " + T("Location", "Mahali");
    case "sticker": return T("Sticker", "Stika");
    default: { const t = (body ?? "").replace(/\s+/g, " ").trim(); return t.length > 120 ? t.slice(0, 119) + "…" : t || T("New message", "Ujumbe mpya"); }
  }
}

const openChatId = () => location.hash.match(/#chats\/open=([0-9a-f-]+)/i)?.[1] ?? null;

export default function Island({ ws }: { ws: Workspace }) {
  const sw = ws.language === "sw";
  const [note, setNote] = useState<Note | null>(null);
  const [phase, setPhase] = useState<Phase>("hidden");
  const phaseRef = useRef<Phase>("hidden");
  phaseRef.current = phase;
  const seen = useRef(new Map<string, string>()); // chat id → last_message_at already handled
  const timers = useRef<number[]>([]);
  const hideAt = useRef<number | undefined>(undefined);
  const paused = useRef(false);
  const burst = useRef<{ start: number; n: number }>({ start: 0, n: 0 });
  const touchY = useRef<number | null>(null);

  const clearTimers = () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; window.clearTimeout(hideAt.current); };
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };
  const scheduleHide = () => {
    window.clearTimeout(hideAt.current);
    hideAt.current = window.setTimeout(() => { if (!paused.current) dismiss(); else scheduleHide(); }, SHOW_MS);
  };
  const dismiss = () => {
    clearTimers();
    if (phaseRef.current === "hidden") return;
    setPhase("leaving");
    later(() => { setPhase("hidden"); setNote(null); }, 420);
  };

  const show = (n: Note) => {
    clearTimers();
    const showing = phaseRef.current === "open" || phaseRef.current === "pill";
    setNote(n);
    setPhase("pill");
    later(() => setPhase("open"), showing ? 160 : 380); // already up: quick squeeze, then the new card; else pill first, then it grows
    try { if (document.visibilityState === "visible") navigator.vibrate?.([30, 60, 30]); } catch { /* not supported */ }
    scheduleHide();
  };

  // Settings preview
  useEffect(() => {
    const onPreview = (e: Event) => show((e as CustomEvent<Note>).detail);
    window.addEventListener("itaos:island", onPreview);
    return () => window.removeEventListener("itaos:island", onPreview);
  }, []);

  // Held while the owner is typing or reading a chat; shown once they stop (5 Dec 2026).
  const held = useRef<Note[]>([]);
  const release = () => {
    if (!held.current.length || busyNow()) return;
    const q = held.current; held.current = [];
    if (q.length === 1) show(q[0]);
    else show({ id: "", name: sw ? "Wanakuhitaji" : "Need you", text: sw ? `Wateja ${q.length} wa kushughulikia sasa` : `${q.length} customers to handle now`, count: q.length });
  };
  const offer = (n: Note) => {
    if (busyNow() || phaseRef.current === "open" || phaseRef.current === "pill") {
      // already showing one, or busy: hold it (one combined card later, never a stream)
      held.current = [...held.current.filter((x) => x.id !== n.id || !n.id), n].slice(-20);
      if (!busyNow() && phaseRef.current !== "open" && phaseRef.current !== "pill") release();
      return;
    }
    show(n);
  };
  useEffect(() => {
    const t = window.setInterval(() => { if (phaseRef.current === "hidden") release(); }, 3000);
    return () => window.clearInterval(t);
  }, [sw]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (why: Why | undefined, text: string) =>
    why === "paid" ? (sw ? "💰 Ametuma malipo · " : "💰 Sent a payment · ") + text
    : why === "explained" ? (sw ? "📞 Ameelezea changamoto · " : "📞 Explained their problem · ") + text
    : why === "waiting" ? (sw ? "⏳ Anasubiri jibu dakika 10+ · " : "⏳ Waiting 10+ min for a reply · ") + text
    : text;

  // Live: a chat's summary changes whenever a message lands, so watch chats (messages aren't streamed).
  const waiting = useRef(new Map<string, { at: number; nagged: boolean }>()); // chat → customer's unanswered message time
  const calls = useRef(new Map<string, string[]>()); // chat → Kito's call reasons last seen
  useEffect(() => {
    seen.current.clear(); waiting.current.clear(); calls.current.clear();
    const nameOf = async (id: string) => {
      const { data: row } = await supabase.from("conversation_outcomes").select("contact_name").eq("workspace_id", ws.id).eq("id", id).maybeSingle();
      return String(row?.contact_name ?? "").replace(/✅/g, "").trim() || (sw ? "Mteja" : "Customer");
    };
    const stop = onLive(ws.id, "conversations", async (p: any) => {
        const c = p?.new;
        if (!c?.id || !c.last_message_at || c.phone_number_id === "import") return;
        const mode = islandMode();
        const fresh = Date.now() - Date.parse(c.last_message_at) <= 3 * 60_000;

        // Kito just found a new reason to call (it reads a chat a few minutes after it goes quiet).
        const sig: string[] = Array.isArray(c.kito_call_signals) ? c.kito_call_signals : [];
        const before = calls.current.get(c.id);
        calls.current.set(c.id, sig);
        if (mode === "important" && before && newCallReason(before, sig) && Date.now() - Date.parse(c.last_message_at) < 60 * 60_000
            && document.visibilityState === "visible" && openChatId() !== c.id && c.kito_outcome !== "sold") {
          offer({ id: c.id, name: await nameOf(c.id), text: label("explained", sw ? "mpigie simu" : "give them a call"), count: 1, why: "explained" });
        }

        // Replies: the business wrote last, so nobody is waiting on this chat any more.
        if (c.last_dir !== "in") { waiting.current.delete(c.id); return; }
        if (seen.current.get(c.id) === c.last_message_at) return; // Kito's label updates, re-analysis etc.
        seen.current.set(c.id, c.last_message_at);
        if (!fresh) return; // backfills / history, not fresh news
        if (!waiting.current.has(c.id)) waiting.current.set(c.id, { at: Date.parse(c.last_message_at), nagged: false });
        if (mode === "off" || document.visibilityState !== "visible") return; // phone notification covers a hidden app
        if (openChatId() === c.id) return; // already reading this chat

        const { data: msg } = await supabase.from("messages").select("type,body,media").eq("conversation_id", c.id).eq("direction", "in").order("sent_at", { ascending: false }).limit(1).maybeSingle();
        const why = whyPop(msg ?? {}, ws.rule_ad_texts ?? []);
        if (mode === "important" && !why) return; // everyday message: the Chats badge counts it, no pop-up

        // A newly connected number can flood in: after 3 in 4 s, show one "N new messages" card instead.
        const now = Date.now();
        if (now - burst.current.start > 4000) burst.current = { start: now, n: 0 };
        burst.current.n += 1;
        if (burst.current.n > 3) {
          show({ id: "", name: sw ? "Ujumbe mpya" : "New messages", text: sw ? `Wateja ${burst.current.n} wameandika` : `${burst.current.n} customers wrote`, count: burst.current.n });
          return;
        }
        offer({ id: c.id, name: await nameOf(c.id), text: label(why ?? undefined, preview(msg?.type ?? "text", msg?.body ?? null, sw)), count: 1, why: why ?? undefined });
      });
    // Waiting 10+ minutes with no reply: one reminder per message, checked every minute.
    const tick = window.setInterval(async () => {
      if (islandMode() !== "important" || document.visibilityState !== "visible") return;
      const late = [...waiting.current.entries()].filter(([id, w]) => !w.nagged && Date.now() - w.at >= 10 * 60_000 && Date.now() - w.at < 60 * 60_000 && openChatId() !== id);
      if (!late.length) return;
      late.forEach(([, w]) => { w.nagged = true; });
      if (late.length === 1) offer({ id: late[0][0], name: await nameOf(late[0][0]), text: label("waiting", sw ? "mjibu sasa" : "reply now"), count: 1, why: "waiting" });
      else offer({ id: "", name: sw ? "Wanasubiri jibu" : "Waiting for a reply", text: sw ? `Wateja ${late.length} wanasubiri dakika 10+` : `${late.length} customers waiting 10+ min`, count: late.length, why: "waiting" });
    }, 60_000);
    return () => { clearTimers(); stop(); window.clearInterval(tick); };
  }, [ws.id, sw]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opening the chat some other way hides its pop-up.
  useEffect(() => {
    const onHash = () => { if (note?.id && openChatId() === note.id) dismiss(); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [note?.id]);

  if (phase === "hidden" || !note) return null;

  const open = () => {
    // One chat opens on top of the current page (ChatOverlay); close any open popup first, so Back doesn't land on it.
    const id = note.id;
    leaveLayers(() => { if (id) openChat(id); else location.hash = "#chats"; });
    dismiss();
  };

  return (
    <div className="isl-wrap" role="status" aria-live="polite">
      <div
        className={"isl " + phase}
        onMouseEnter={() => { paused.current = true; }}
        onMouseLeave={() => { paused.current = false; }}
        onTouchStart={(e) => { touchY.current = e.touches[0].clientY; paused.current = true; }}
        onTouchMove={(e) => { if (touchY.current !== null && e.touches[0].clientY - touchY.current < -24) { touchY.current = null; dismiss(); } }}
        onTouchEnd={() => { touchY.current = null; paused.current = false; }}
      >
        <button type="button" className="isl-main" onClick={open} aria-label={(sw ? "Fungua chat ya " : "Open chat with ") + note.name}>
          <span className="isl-av" aria-hidden="true">{note.count > 1 ? note.count : note.name.slice(0, 1).toUpperCase()}<i className="isl-wa" /></span>
          <span className="isl-txt">
            <span className="isl-top"><b>{note.name}</b><em>{sw ? "sasa hivi" : "now"}</em></span>
            <span className="isl-msg">{note.text}</span>
          </span>
          <span className="isl-cta">{note.id ? (sw ? "Jibu" : "Reply") : (sw ? "Fungua" : "Open")}</span>
        </button>
        <button type="button" className="isl-x" onClick={dismiss} aria-label={sw ? "Funga" : "Close"}>×</button>
        <span className="isl-dot" aria-hidden="true" />
      </div>
    </div>
  );
}
