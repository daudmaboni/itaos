// "Open chat" from any page (Buyers, Promises, Reorders, Kito, Receipts …) opens the chat right there, on top of
// the page (30 Nov 2026). Before, the link jumped to the Chats page, which loaded its whole list first and then
// opened the chat; Back then landed on the Chats list. Now the chat opens at once and the phone's Back (or the
// chat's own back arrow / ✕) closes it and leaves you exactly where you were, scroll position included.
//
// Taken over: links to one chat ("#chats/open=<id>" or "#chats/ids=<one id>") clicked anywhere outside the Chats
// page, and openChat() from code. Links to several chats (#chats/ids=a,b,c) still open the filtered Chats list.
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { supabase, Workspace, Outcome, Task } from "./lib";
import { useBackLayer } from "./backStack";
import { phoneOf } from "./chatParts";
import { takeChatReturn } from "./chatReturn";

const ChatPane = lazy(() => import("./ChatPane").then((m) => ({ default: m.ChatPane })));

const EVT = "itaos:open-chat";
type Want = { id: string; confirm?: boolean };

/** Open a chat on top of the current page (falls back to the Chats page when already there). */
let mounted = 0;
export function openChat(id: string, opts: { confirm?: boolean } = {}) {
  if (location.hash.startsWith("#chats") || !mounted) { location.hash = "#chats/open=" + id; return; }
  window.dispatchEvent(new CustomEvent<Want>(EVT, { detail: { id, confirm: opts.confirm } }));
}

const ONE = /^#chats\/(?:open|ids)=([0-9a-f-]{36})$/i;

type Loaded = { r: Outcome; phone: string | null; task?: Task; adName?: string };

export default function ChatOverlay({ ws }: { ws: Workspace }) {
  const sw = ws.language === "sw";
  const T = (en: string, sw_: string) => (sw ? sw_ : en);
  const [want, setWant] = useState<Want | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const close = useCallback(() => { setWant(null); setData(null); setFailed(false); }, []);
  useBackLayer(!!want, close); // phone Back closes the chat and stays on this page

  useEffect(() => { mounted++; return () => { mounted--; }; }, []);
  // Catch "Open chat" links before the address changes.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (location.hash.startsWith("#chats")) return;
      const a = (e.target as Element | null)?.closest?.("a[href^='#chats/']") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank") return;
      const m = (a.getAttribute("href") ?? "").match(ONE);
      if (!m) return;
      e.preventDefault();
      takeChatReturn(); // the Chats page isn't involved: forget the page chatReturn just noted
      setWant({ id: m[1].toLowerCase() });
    };
    const onOpen = (e: Event) => setWant((e as CustomEvent<Want>).detail);
    document.addEventListener("click", onClick);
    window.addEventListener(EVT, onOpen);
    return () => { document.removeEventListener("click", onClick); window.removeEventListener(EVT, onOpen); };
  }, []);

  // Moving to another page (a menu link, a link inside the chat) closes it.
  useEffect(() => {
    if (!want) return;
    const off = () => close();
    window.addEventListener("hashchange", off);
    return () => window.removeEventListener("hashchange", off);
  }, [want, close]);

  const load = useCallback(async (id: string) => {
    const { data: row } = await supabase.from("conversation_outcomes").select("*").eq("workspace_id", ws.id).eq("id", id).maybeSingle();
    if (!row) return null;
    const r = row as Outcome;
    const [ct, tk, ad] = await Promise.all([
      supabase.from("contacts").select("wa_id").eq("id", r.contact_id).maybeSingle(),
      supabase.from("follow_up_tasks").select("*").eq("workspace_id", ws.id).eq("conversation_id", id).in("status", ["open", "snoozed"]).order("updated_at", { ascending: false }).limit(1),
      r.ad_id ? supabase.from("ads").select("name").eq("workspace_id", ws.id).eq("ad_id", r.ad_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    return { r, phone: phoneOf((ct.data as any)?.wa_id ?? undefined), task: ((tk.data ?? []) as Task[])[0], adName: (ad.data as any)?.name ?? undefined } as Loaded;
  }, [ws.id]);

  useEffect(() => {
    if (!want) return;
    let live = true;
    setData(null); setFailed(false);
    load(want.id).then((d) => { if (!live) return; if (d) setData(d); else setFailed(true); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [want?.id, load]);

  if (!want) return null;
  const refresh = () => { load(want.id).then((d) => { if (d) setData(d); }); window.dispatchEvent(new Event("itaos-refresh")); };
  return (
    <div className="chat-ovl" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="chat-ovl-box inbox frame">
        {data ? (
          <Suspense fallback={<div className="chat-ovl-wait"><span className="kito-spin" aria-hidden /></div>}>
            <ChatPane key={data.r.id} r={data.r} ws={ws} T={T} adName={data.adName} phone={data.phone} task={data.task}
              onChange={refresh} onClose={close} startConfirm={!!want.confirm} />
          </Suspense>
        ) : (
          <div className="chat-ovl-wait">
            {failed ? <><span>{T("This chat could not be opened.", "Chat hii haikufunguka.")}</span><button className="small" onClick={close}>{T("Close", "Funga")}</button></>
              : <span className="kito-spin" aria-hidden />}
          </div>
        )}
      </div>
    </div>
  );
}
