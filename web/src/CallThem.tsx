// "Call them" (29 Nov 2026): hot customers a phone call could close now. Kito notes the buying signals; the
// database decides who shows up (call_candidates, migration 0090). Calling is manual: the Call button opens the
// phone's dialer. Tapping it never counts as a call; only the result the owner taps afterwards is recorded.
import { useEffect, useRef, useState } from "react";
import { supabase, Workspace } from "./lib";
import { errText } from "./errText";
import { avaText } from "./ActionBits";
import { useKept } from "./keep";
import { useLive } from "./live";
import { type CallRow, type Outcome, SIGNAL_TEXT, orderedSignals, rankCalls, lateHour, telOf, defaultCallback } from "./calls";
export type { CallRow } from "./calls";

type TFn = (en: string, sw: string) => string;

/** The ranked "Call them" list for a business; reloads by itself when chats or calls change. */
export function useCalls(ws: Workspace, bump = 0): { rows: CallRow[] | null; err: string; reload: () => void } {
  const [rows, setRows] = useKept<CallRow[] | null>("calls:" + ws.id, null);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);
  useLive(ws.id, () => setTick((t) => t + 1));
  useEffect(() => {
    let live = true;
    supabase.rpc("call_candidates", { p_ws: ws.id }).then(({ data, error }) => {
      if (!live) return;
      // An older database without 0090: show nobody rather than an error on Today.
      if (error) { setErr(/function .* does not exist|schema cache|could not find/i.test(error.message) ? "" : errText(error)); setRows((r) => r ?? []); }
      else { setErr(""); setRows(rankCalls((data as CallRow[]) ?? [])); }
    });
    return () => { live = false; };
  }, [ws.id, tick, bump]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, err, reload: () => setTick((t) => t + 1) };
}

/** The Call label: this customer should get a phone call now (call_candidates). The reason is in the tooltip. */
export function CallTag({ c, T }: { c: CallRow; T: TFn }) {
  const why = orderedSignals(c.signals).map((k) => T(...SIGNAL_TEXT[k])).join(" · ");
  const tip = c.state === "callback" ? T("Call back now: you booked this", "Mpigie sasa: uliweka muda huu") : why || T("Call this customer", "Mpigie mteja huyu");
  return <span className="cc-call" title={c.quote ? `${tip}\n“${c.quote}”` : tip}>📞 {c.state === "callback" ? T("Call back", "Mpigie tena") : T("Call", "Mpigie")}</span>;
}

/** A chat the owner already phoned (called_chats, migration 0096): a tapped call result where they talked,
 *  or a business message with one of the business's "called" words (☑️ ✔️). */
export type CalledRow = { conversation_id: string; called_at: string; how: string };

/** Chats already called, by chat id; reloads by itself when chats or calls change. */
export function useCalled(ws: Workspace): Map<string, CalledRow> {
  const [rows, setRows] = useKept<CalledRow[]>("called:" + ws.id, []);
  const [tick, setTick] = useState(0);
  useLive(ws.id, () => setTick((t) => t + 1));
  useEffect(() => {
    let live = true;
    // An older database without 0096: no marks, no error.
    supabase.rpc("called_chats", { p_ws: ws.id }).then(({ data, error }) => { if (live && !error) setRows((data as CalledRow[]) ?? []); });
    return () => { live = false; };
  }, [ws.id, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return new Map(rows.map((r) => [r.conversation_id, r]));
}

const CALLED_HOW: Record<string, [string, string]> = {
  message: ["you sent your ☑️ message", "ulituma ujumbe wako wenye ☑️"],
  talked: ["you talked", "mliongea"],
  callback: ["you talked and booked a callback", "mliongea, ukapanga kumpigia tena"],
  sold: ["they bought", "alinunua"],
  not_interested: ["not interested", "hana hamu"],
};

/** The "Called ☑️" mark: this customer has already had a call. Hidden while they're due another (📞 Call shows). */
export function CalledTag({ c, T }: { c: CalledRow; T: TFn }) {
  const how = CALLED_HOW[c.how];
  const day = new Date(c.called_at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const tip = T(`Already called on ${day}`, `Alipigiwa ${day}`) + (how ? ` · ${T(...how)}` : "");
  return <span className="cc-called" title={tip}>{T("Called", "Amepigiwa")} ☑️</span>;
}

/** Actions → Call them. */
export function CallList({ ws, editor, onCount }: { ws: Workspace; editor: boolean; onCount?: (n: number) => void }) {
  const T: TFn = (en, sw) => (ws.language === "sw" ? sw : en);
  const { rows, err, reload } = useCalls(ws);
  useEffect(() => { if (rows) onCount?.(rows.length); }, [rows?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows && !err) return <div className="skeleton" style={{ minHeight: 200 }} aria-busy="true" />;
  return (
    <section className="card flat">
      <div><h2>{T("Call them", "Wapigie simu")} ({rows?.length ?? 0})</h2>
        <span className="small muted">{T("Customers who explained their problem or asked for help, and hot customers who went quiet. One call could close it. Send your ☑️ message after the call and they leave the list.", "Wateja walioelezea changamoto zao au kuomba msaada, na wateja wa moto walionyamaza. Simu moja inaweza kumaliza. Tuma ujumbe wako wenye ☑️ baada ya simu na wanaondoka kwenye orodha.")}</span></div>
      {err && <p className="err">{err}</p>}
      {!rows?.length
        ? <div className="empty">{T("Nobody to call right now. Customers who explain their problem show up here by themselves.", "Hakuna wa kumpigia sasa. Wateja wanaoelezea changamoto zao wanaonekana hapa wenyewe.")}</div>
        : <div className="pgrid">{rows.map((r) => <CallCard key={r.conversation_id} r={r} ws={ws} editor={editor} T={T} onDone={reload} />)}</div>}
    </section>
  );
}

const OUTCOMES: { k: Outcome; en: string; sw: string; tone?: "good" | "bad" }[] = [
  { k: "sold", en: "Sold", sw: "Amenunua", tone: "good" },
  { k: "talked", en: "Talked, not yet", sw: "Tumeongea, bado" },
  { k: "callback", en: "Call back later", sw: "Nimpigie baadaye" },
  { k: "no_answer", en: "No answer", sw: "Hakupokea" },
  { k: "not_interested", en: "Not interested", sw: "Hataki", tone: "bad" },
  { k: "wrong_number", en: "Wrong number", sw: "Namba si sahihi", tone: "bad" },
];

/** "5 h" / "2 days" since a time, in the business's language. */
function since(iso: string | null, T: TFn) {
  const m = Math.max(0, (Date.now() - (Date.parse(iso ?? "") || Date.now())) / 60000);
  if (m < 60) return T(`${Math.round(m)} min`, `dakika ${Math.round(m)}`);
  if (m < 48 * 60) return T(`${Math.round(m / 60)} h`, `saa ${Math.round(m / 60)}`);
  return T(`${Math.round(m / 1440)} days`, `siku ${Math.round(m / 1440)}`);
}

const localInput = (d: Date) => { const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

export function CallCard({ r, ws, editor, T, onDone }: { r: CallRow; ws: Workspace; editor: boolean; T: TFn; onDone?: () => void | Promise<void> }) {
  const name = r.contact_name ?? T("Customer", "Mteja");
  const tel = telOf(r.phone);
  const sigs = orderedSignals(r.signals);
  const late = lateHour(Date.now(), ws.timezone || "Africa/Dar_es_Salaam");
  const [asking, setAsking] = useState(false);      // "How did it go?" open
  const [cbAt, setCbAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Outcome | null>(null);
  const [err, setErr] = useState("");

  async function record(outcome: Outcome, callbackAt?: string) {
    setBusy(true); setErr("");
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("call_activity").insert({
      workspace_id: ws.id, conversation_id: r.conversation_id, outcome, signals: r.signals ?? [],
      callback_at: callbackAt ? new Date(callbackAt).toISOString() : null, created_by: u.user?.id,
    });
    setBusy(false);
    if (error) { setErr(errText(error)); return; }
    setDone(outcome);
    if (outcome !== "sold") await onDone?.();
  }

  // "Don't call" takes the card away, so it can be undone for 6 seconds before it is saved.
  const [skipping, setSkipping] = useState(false);
  const skipTimer = useRef<number | null>(null);
  useEffect(() => () => { if (skipTimer.current) window.clearTimeout(skipTimer.current); }, []);
  function skip() {
    setSkipping(true);
    skipTimer.current = window.setTimeout(() => { skipTimer.current = null; void noCalls(); }, 6000);
  }
  function undoSkip() {
    if (skipTimer.current) window.clearTimeout(skipTimer.current);
    skipTimer.current = null; setSkipping(false);
  }
  async function noCalls() {
    setBusy(true);
    const { error } = await supabase.rpc("set_no_calls", { p_contact: r.contact_id, p_value: true });
    setBusy(false);
    if (error) { setErr(errText(error)); setSkipping(false); } else await onDone?.();
  }

  if (done === "sold") return (
    <div className="pcard pq call-card">
      <p className="pc-sum"><b>{name}</b>: {T("great! Record the order in the chat so it counts as a sale.", "safi! Rekodi oda kwenye chat ili ihesabiwe kama mauzo.")}</p>
      <div className="pc-row"><a className="pc-take" href={"#chats/ids=" + r.conversation_id}>{T("Record the order", "Rekodi oda")}</a>
        <button className="linkish small" onClick={() => void onDone?.()}>{T("Later", "Baadaye")}</button></div>
    </div>
  );

  if (skipping) return (
    <div className="pcard pq call-card">
      <div className="call-undo" role="status"><span>{T(`You won't be asked to call ${name}.`, `Hutaombwa kumpigia ${name}.`)}</span>
        <button type="button" onClick={undoSkip}>{T("Undo", "Rudisha")}</button></div>
    </div>
  );

  return (
    <div className="pcard pq call-card">
      <div className="pc-head">
        <span className="pc-ava" aria-hidden>{avaText(name)}</span>
        <div className="pc-who">
          <b title={name}>{name}</b>
          <span className="small muted">
            {r.state === "callback" && r.callback_at ? T("Callback due", "Umpigie tena")
              : T("Quiet for ", "Kimya kwa ") + since(r.last_in_at, T)}
            {r.last_outcome === "no_answer" ? T(" · didn't answer last time", " · hakupokea mara iliyopita") : ""}
          </span>
        </div>
        {r.state === "callback" && <span className="call-cbchip">{T("Callback", "Mpigie tena")}</span>}
      </div>
      {sigs.length > 0 && <ul className="call-why" title={sigs.map((s) => T(...SIGNAL_TEXT[s])).join(" · ")}>
        {sigs.slice(0, 3).map((s) => <li key={s}>{T(...SIGNAL_TEXT[s])}</li>)}
        {sigs.length > 3 && <li className="more wide-only">+{sigs.length - 3}</li>}
        {sigs.length > 1 && <li className="more phone-only">+{sigs.length - 1}</li>}
      </ul>}
      {r.voice && <p className="small muted" style={{ margin: 0 }}>{T("Sends voice notes: happy to talk", "Hutuma voice notes: yuko tayari kuongea")}</p>}
      {r.quote && <p className="call-quote">“{r.quote}”</p>}
      {r.opening && <div className="pc-next"><b>{T("Say", "Sema")}</b><span>{r.opening}</span></div>}
      {late && <p className="small muted call-late">{T("It's late. Best to call after 7am.", "Ni usiku. Bora umpigie baada ya saa moja asubuhi.")}</p>}
      {err && <p className="err small">{err}</p>}
      {editor && asking ? (
        <div className="call-out">
          <div className="draft-label">{T("How did it go?", "Imeendaje?")}</div>
          {cbAt !== null ? (
            <div className="call-cb">
              <input type="datetime-local" value={cbAt} onChange={(e) => setCbAt(e.target.value)} />
              <button className="pc-take" disabled={busy || !cbAt} onClick={() => void record("callback", cbAt)}>{T("Save", "Hifadhi")}</button>
              <button className="linkish small" onClick={() => setCbAt(null)}>{T("Back", "Rudi")}</button>
            </div>
          ) : (
            <div className="call-btns">{OUTCOMES.map((o) => (
              <button key={o.k} className={"call-o" + (o.tone ? " " + o.tone : "")} disabled={busy}
                onClick={() => (o.k === "callback" ? setCbAt(localInput(defaultCallback(Date.now(), ws.timezone || "Africa/Dar_es_Salaam"))) : void record(o.k))}>
                {T(o.en, o.sw)}
              </button>))}
            </div>
          )}
          <button className="linkish small" onClick={() => { setAsking(false); setCbAt(null); }}>{T("Not now", "Si sasa")}</button>
        </div>
      ) : (
        <div className="call-acts">
          {tel ? <a className="call-go" href={"tel:" + tel} onClick={() => setTimeout(() => setAsking(true), 600)}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M6.6 10.8a15.2 15.2 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.6a1 1 0 0 1-.25 1l-2.2 2.2Z" /></svg>
              {T("Call", "Piga simu")}</a>
            : <span className="call-nophone">{T("No phone number", "Hakuna namba")}</span>}
          {editor && <button type="button" className="call-sec" onClick={() => setAsking(true)}>{T("I called", "Nimempigia")}</button>}
          <a className="call-sec" href={"#chats/ids=" + r.conversation_id}>{T("Open chat", "Fungua chat")}</a>
          {editor && <button type="button" className="call-skip" disabled={busy} onClick={skip} title={T("This customer asked not to be called", "Mteja huyu aliomba asipigiwe")}>{T("Don't call", "Usimpigie")}</button>}
        </div>
      )}
    </div>
  );
}
