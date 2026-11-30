// Went quiet after the price (Actions → After price): customers who got a price, didn't buy and
// haven't written for a day or more. Kito writes a gentle follow-up; the owner opens WhatsApp with
// the message filled in and sends it themselves, or taps "Send from itaOS" (SendNow: the draft inside
// WhatsApp's 24 hours, the approved template after). "Sent" records it, so the list
// can show who replied and who bought afterwards.
import { errText } from "./errText";
import CopyBtn from "./CopyBtn";
import { showUndo } from "./undo";
import { useEffect, useMemo, useState } from "react";
import { supabase, callFn, Workspace, Outcome, Task, L, ago } from "./lib";
import { phoneOf } from "./chatParts";
import { KitoLoader } from "./KitoLoader";
import { avaText, DoneRow, PcStep } from "./ActionBits";
import { useKept } from "./keep";
import { quietAfterPrice, contactedAfterPrice } from "./afterPrice";
import { SendNow } from "./SendNow";

type Draft = { text: string; why: string; missing: string[] };
const DAY = 864e5;

export function afterPriceCount(rows: Outcome[], tasks: Task[]) { return quietAfterPrice(rows, tasks).length; }

export function AfterPriceList({ rows, tasks, ws, editor, onChange }: { rows: Outcome[]; tasks: Task[]; ws: Workspace; editor: boolean; onChange: () => void | Promise<void> }) {
  const sw = ws.language === "sw";
  const T = (en: string, s: string) => (sw ? s : en);
  const todo = useMemo(() => quietAfterPrice(rows, tasks), [rows, tasks]);
  const done = useMemo(() => contactedAfterPrice(rows, tasks), [rows, tasks]);
  const [phones, setPhones] = useState<Record<string, string>>({});
  const ids = todo.map((x) => x.r.contact_id).filter((id) => !(id in phones));
  useEffect(() => {
    if (!ids.length) return;
    supabase.from("contacts").select("id,wa_id").eq("workspace_id", ws.id).in("id", ids).then(({ data }) => {
      setPhones((p) => ({ ...p, ...Object.fromEntries((data ?? []).map((c: any) => [c.id, c.wa_id ?? ""])) }));
    });
  }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const replied = done.filter((c) => c.replied).length, bought = done.filter((c) => c.bought).length;

  return (
    <>
      <section className="card flat">
        <div><h2>{T("Went quiet after the price", "Wamenyamaza baada ya bei")} ({todo.length})</h2>
          <span className="small muted">{T("Got your price, didn't buy, quiet a day or more (last 14 days). Hot first.", "Walipata bei, hawakununua, kimya siku 1 au zaidi (siku 14 zilizopita). Wa moto kwanza.")}</span></div>
        {todo.length === 0
          ? <div className="empty">{T("Nobody waiting on a follow-up. Customers appear here a day after they go quiet on your price.", "Hakuna anayesubiri kufuatiliwa. Wateja wanaonekana hapa siku moja baada ya kunyamaza kwenye bei yako.")}</div>
          : <div className="pgrid">{todo.map(({ r, quietFor }) => <QuietCard key={r.id} r={r} quietDays={Math.max(1, Math.floor(quietFor / DAY))} phone={phoneOf(phones[r.contact_id])} ws={ws} editor={editor} T={T} onDone={onChange} />)}</div>}
      </section>
      {done.length > 0 && (
        <section className="card by-list">
          <div className="by-list-h"><h2 style={{ margin: 0 }}>{T("Followed up", "Umewafuatilia")} ({done.length})</h2>
            <span className="small muted">{T(`Last 14 days: ${replied} replied, ${bought} bought.`, `Siku 14 zilizopita: ${replied} wamejibu, ${bought} wamenunua.`)}</span></div>
          {done.map(({ r, t, replied, bought }) => (
            <DoneRow key={t.id} seed={t.conversation_id} name={r?.contact_name ?? T("Customer", "Mteja")} href={"#chats/ids=" + t.conversation_id}
              sub={`${T("Followed up", "Ulimfuatilia")} ${ago(t.completed_at)}`}
              right={bought ? <span className="chip ok">{T("Bought", "Amenunua")}</span>
                : replied ? <span className="chip">{T("Replied", "Amejibu")}</span> : <span className="chip">{T("No reply yet", "Bado hajajibu")}</span>} />
          ))}
        </section>
      )}
    </>
  );
}

export function QuietCard({ r, quietDays, phone, ws, editor, T, onDone }: { r: Outcome; quietDays: number; phone: string | null; ws: Workspace; editor: boolean; T: (en: string, s: string) => string; onDone: () => void | Promise<void> }) {
  const lang = ws.language;
  // The draft survives switching tabs (and arrives even if you left while Kito was writing).
  const [d, setD] = useKept<Draft | null>("afterprice-draft:" + r.id, null);
  const [writing, setWriting] = useState(false);
  const [doing, setDoing] = useState<"" | "sent" | "skip">("");
  const [msg, setMsg] = useState("");

  async function ask() {
    setWriting(true); setMsg("");
    try {
      const x = await callFn<{ chat_lang: string; draft_sw: string; draft_en: string; why: string; missing: string[] }>("kito", { workspace_id: ws.id, action: "draft_reply", conversation_id: r.id });
      // Send in the language the customer writes in.
      setD({ text: x.chat_lang === "en" ? x.draft_en : x.draft_sw, why: x.why, missing: x.missing ?? [] });
    } catch (e) { setMsg(errText(e)); }
    setWriting(false);
  }
  async function record(status: "done" | "dismissed", sentText?: string) {
    setDoing(status === "done" ? "sent" : "skip"); setMsg("");
    const now = new Date().toISOString();
    const { data: u } = await supabase.auth.getUser();
    const { data: made, error } = await supabase.from("follow_up_tasks").insert({
      workspace_id: ws.id, conversation_id: r.id, source: "after_price", status,
      title: T("Follow-up after the price", "Ufuatiliaji baada ya bei"), draft: sentText ?? d?.text ?? null, draft_source: sentText && sentText !== d?.text ? "edited" : d ? "kito" : null,
      result: status === "done" ? "called" : "not_interested", completed_at: now, due_at: now, created_by: u.user?.id ?? null,
    }).select("id").single();
    if (error) { setDoing(""); setMsg(/check constraint/i.test(error.message) ? T("This needs the latest itaOS update. Try again in a few minutes.", "Hii inahitaji sasisho jipya. Jaribu tena baada ya dakika chache.") : errText(error)); return; }
    setD(null); await onDone(); setDoing("");
    // A slip can be undone: the toast removes the record and the card comes back.
    if (made?.id) showUndo(status === "done" ? T("Marked as sent", "Imewekwa: umetuma") : T("Hidden: not now", "Imefichwa: si sasa"), async () => {
      await supabase.from("follow_up_tasks").delete().eq("id", (made as { id: string }).id).eq("workspace_id", ws.id);
      await onDone();
    }, T("Undo", "Rudisha"));
  }

  const name = r.contact_name ?? T("Customer", "Mteja");
  return (
    <div className={"pcard pc2" + (doing ? " busy" : "")}>
      <div className="pc-head">
        <span className="pc-ava" aria-hidden>{avaText(name)}</span>
        <div className="pc-who">
          <b title={name}>{name}</b>
          <span className="small muted">{quietDays === 1 ? T("quiet for 1 day after the price", "kimya siku 1 baada ya bei") : T(`quiet for ${quietDays} days after the price`, `kimya siku ${quietDays} baada ya bei`)}</span>
        </div>
        <div className="pc-chips">
          {r.kito_temp && <span className={"temp " + r.kito_temp}>{L[lang].temp[r.kito_temp]}</span>}
          {r.kito_blocker && r.kito_blocker !== "none" && <span className="chip">{L[lang].blocker[r.kito_blocker] ?? r.kito_blocker}</span>}
        </div>
      </div>
      {r.kito_summary && <p className="pc-sum"><span className="pc-label">{T("Kito's note", "Kito anasema")}</span> {r.kito_summary}</p>}
      {r.kito_next && <p className="pc-sum"><span className="pc-label">{T("Next step", "Hatua inayofuata")}</span> {r.kito_next}</p>}
      <a className="pc-open-btn" href={"#chats/ids=" + r.id}>{T("Open chat", "Fungua chat")} →</a>
      <div className="pc-foot pc-steps">
        <PcStep n={1} title={T("Message them", "Mtumie ujumbe")} hint={T("not sent yet", "bado haujatumwa")}>
        <textarea value={d?.text ?? ""} disabled={!editor} onChange={(e) => setD({ text: e.target.value, why: d?.why ?? "", missing: d?.missing ?? [] })}
          placeholder={T("Tap “Ask Kito to write it”, or type your own message.", "Gusa “Kito akuandikie”, au andika ujumbe wako.")} />
        {d?.why ? <div className="small muted">{d.why}</div> : null}
        {d?.missing?.length ? <div className="small warnt">{T("Fill in before sending:", "Jaza kabla ya kutuma:")} {d.missing.join(", ")}</div> : null}
        {editor && <div className="pc-tools">
          <button className="pc-pick" disabled={writing} onClick={ask}>{writing ? <><KitoLoader size="sm" />{T("Kito is writing…", "Kito anaandika…")}</> : d ? T("Write it again", "Andika upya") : T("Ask Kito to write it", "Kito akuandikie")}</button>
          <CopyBtn text={d?.text} T={T} />
        </div>}
        {editor && <SendNow ws={ws} conversationId={r.id} purpose="after_price" draft={d?.text} name={r.contact_name} T={T} onSent={(txt) => record("done", txt)} />}
        </PcStep>
        {editor && (
          <PcStep n={2} title={T("Already sent it, or skip for now?", "Umeshatuma, au uache kwa sasa?")}>
          <div className="pc-outcomes">
            <button className="pc-pick" disabled={!!doing} onClick={() => record("dismissed")} title={T("Hide for 14 days", "Ficha kwa siku 14")}>{doing === "skip" && <span className="kito-spin sm" aria-hidden />}{T("Not now", "Si sasa")}</button>
            <button className="pc-pick pc-paid" disabled={!!doing} onClick={() => record("done")} title={T("You sent a follow-up from WhatsApp", "Umetuma ujumbe kutoka WhatsApp")}>{doing === "sent" && <span className="kito-spin sm" aria-hidden />}{T("Yes, I sent it ✓", "Ndiyo, nimetuma ✓")}</button>
          </div>
          </PcStep>
        )}
      </div>
      {msg && <div className={"pc-msg small " + (/Copied|Imenakiliwa/.test(msg) ? "ok" : "err")}>{msg}</div>}
    </div>
  );
}
