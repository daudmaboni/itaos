// Action Centre: the follow-up queue. Surfaces chats that need a reply or a follow-up, lets
// staff assign / snooze / complete / dismiss tasks, and asks Kito for a DRAFT that a human reviews and
// sends (copy to WhatsApp, or Send from itaOS). The Today tab (Today.tsx) merges all lists into one.
import { errText } from "./errText";
import { useEntryState } from "./pageMemory";
import { useTabBar } from "./tabbar";
import CopyBtn from "./CopyBtn";
import { showUndo } from "./undo";
import { useEffect, useMemo, useRef, useState } from "react";
import Attention from "./Attention";
import { enterCards, enterRows, usePageEnter, select } from "./motion";
import { supabase, callFn, Workspace, Outcome, Task, L, when, ago, canEdit } from "./lib";
import { KitoLoader } from "./KitoLoader";
import { PromiseList, dueBucket } from "./Promises";
import { ReorderList } from "./Reorders";
import { AfterPriceList, afterPriceCount } from "./AfterPrice";
import { avaText, DoneRow } from "./ActionBits";
import { useKept, kept, put } from "./keep";
import { TodayList, QueueCard } from "./Today";
import { useLive } from "./live";
import { CallList, useCalls } from "./CallThem";

type Member = { user_id: string; role: string; email: string };
type Hidden = { after_price: string[]; promise: string[]; reorder: string[] };
const NO_HIDDEN: Hidden = { after_price: [], promise: [], reorder: [] };
type Msg = { id: string; direction: "in" | "out"; sent_at: string; body: string | null };
type Draft = { draft_sw: string; draft_en: string; why: string; grounded_on: string[]; missing: string[]; profile_used: boolean };

const tempOf = (r: Outcome) => r.kito_temp ?? (r.warm ? "warm" : null);

export default function Actions({ ws }: { ws: Workspace }) {
  const lang = ws.language;
  const T = (en: string, sw: string) => (lang === "sw" ? sw : en);
  // Kept while the app is open: coming back to Actions shows the last list at once and refreshes it quietly.
  const K = "actions:" + ws.id;
  const [rows, setRows] = useKept<Outcome[]>(K + ":rows", []);
  const [tasks, setTasks] = useKept<Task[]>(K + ":tasks", []);
  const [members, setMembers] = useKept<Member[]>(K + ":members", []);
  const [me, setMe] = useKept<string>(K + ":me", "");
  // Customers itaOS keeps aside to measure what it adds (0068): left out of these lists and reminders only.
  const [hidden, setHidden] = useKept<Hidden>(K + ":hidden", NO_HIDDEN);
  const [loading, setLoading] = useState(!kept(K + ":loaded"));
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);
  useLive(ws.id, () => setTick((t) => t + 1)); // updates by itself (live.ts)
  const [tab, setTab] = useEntryState<"today" | "calls" | "attention" | "promises" | "after_price" | "reorders" | "queue" | "tasks" | "done">("actions.tab", () => (location.hash.startsWith("#attention") || location.hash.includes("tab=attention") ? "attention" : location.hash.includes("tab=queue") ? "queue" : location.hash.includes("tab=calls") ? "calls" : location.hash.includes("tab=reorders") ? "reorders" : location.hash.includes("tab=after_price") ? "after_price" : location.hash.includes("tab=promises") ? "promises" : "today"));
  const [reorderCount, setReorderCount] = useKept<number | null>(K + ":reorders", null);
  const [lastMsg, setLastMsg] = useEntryState<typeof tab>("actions.msg", () => "promises");
  useEffect(() => { if (["promises", "after_price", "queue", "reorders"].includes(tab)) setLastMsg(tab); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const tabWrap = useTabBar<HTMLDivElement>(tab, !loading);
  const { rows: callRows } = useCalls(ws, tick);
  const callCount = callRows?.length ?? 0;
  useEffect(() => {
    supabase.rpc("reorder_candidates", { p_ws: ws.id }).then(({ data }) => {
      const out = new Set(hidden.reorder);
      if (Array.isArray(data)) setReorderCount(data.filter((r: { state: string; conversation_id: string }) => r.state === "todo" && !out.has(r.conversation_id)).length);
    });
  }, [ws.id, hidden.reorder.join(), tick]); // eslint-disable-line react-hooks/exhaustive-deps
  // Refresh quietly: after the first load the page stays on screen while new data comes in
  // (no skeleton flash). The returned promise resolves once the new data is shown, so a button
  // can keep its spinner until its card has moved.
  const waiters = useRef<(() => void)[]>([]);

  const refresh = () => new Promise<void>((res) => { waiters.current.push(res); setTick((t) => t + 1); });
  const editor = canEdit(ws);

  useEffect(() => {
    let live = true;
    if (!kept(K + ":loaded")) setLoading(true);
    setErr("");
    const since = new Date(Date.now() - 45 * 864e5).toISOString();
    Promise.all([
      supabase.from("conversation_outcomes").select("*").eq("workspace_id", ws.id).gte("last_message_at", since).order("last_message_at", { ascending: false }).limit(500),
      supabase.from("follow_up_tasks").select("*").eq("workspace_id", ws.id).order("updated_at", { ascending: false }).limit(300),
      supabase.rpc("workspace_members", { p_ws: ws.id }),
      supabase.auth.getUser(),
      // Runs the at-risk check first, so a customer kept aside never flashes up in a list. Errors (older database) hide nobody.
      supabase.rpc("atrisk_hidden", { p_ws: ws.id }),
    ]).then(([c, t, m, u, h]) => {
      if (!live) return;
      const hd: Hidden = { after_price: [], promise: [], reorder: [] };
      for (const x of (h.data as { conversation_id: string; kind: keyof Hidden }[] | null) ?? []) hd[x.kind]?.push(x.conversation_id);
      setHidden(hd);
      const e = c.error || t.error || m.error;
      if (e) setErr(errText(e));
      setRows((c.data as Outcome[]) ?? []); setTasks((t.data as Task[]) ?? []); setMembers((m.data as Member[]) ?? []); setMe(u.data.user?.id ?? "");
      setLoading(false); put(K + ":loaded", true);
      const w = waiters.current; waiters.current = []; w.forEach((f) => f());
    });
    return () => { live = false; };
  }, [ws.id, tick]);

  const hideAP = useMemo(() => new Set(hidden.after_price), [hidden]);
  const hideAny = useMemo(() => new Set([...hidden.after_price, ...hidden.promise, ...hidden.reorder]), [hidden]);
  const hideReorder = useMemo(() => new Set(hidden.reorder), [hidden]);
  const rowsAP = useMemo(() => rows.filter((r) => !hideAP.has(r.id)), [rows, hideAP]);
  // A customer kept aside gets no promise card (proposed or opened by Kito) during their window; finished ones stay in history.
  const tasksShown = useMemo(() => tasks.filter((t) => !(t.source === "kito_promise" && (t.status === "proposed" || t.status === "open" || t.status === "snoozed") && hideAny.has(t.conversation_id))), [tasks, hideAny]);
  // Customer promises (Ahadi) live in their own tab; the Tasks tab keeps the other follow-ups.
  const promises = useMemo(() => tasksShown.filter((t) => t.source === "kito_promise"), [tasksShown]);
  const promiseCount = useMemo(() => promises.filter((t) => t.status === "proposed" || ((t.status === "open" || t.status === "snoozed") && dueBucket(t) !== "upcoming")).length, [promises]);
  const open = useMemo(() => tasks.filter((t) => t.source !== "kito_promise").filter((t) => t.status === "open" || (t.status === "snoozed" && (!t.snoozed_until || Date.parse(t.snoozed_until) <= Date.now()))), [tasks]);
  const snoozed = useMemo(() => tasks.filter((t) => t.source !== "kito_promise" && t.status === "snoozed" && t.snoozed_until && Date.parse(t.snoozed_until) > Date.now()), [tasks]);
  const quietCount = useMemo(() => afterPriceCount(rowsAP, tasks), [rowsAP, tasks]);
  const closed = useMemo(() => tasks.filter((t) => t.status === "done" || t.status === "dismissed").slice(0, 50), [tasks]);
  const handled = useMemo(() => new Set(tasks.filter((t) => t.status !== "done" && t.status !== "dismissed" && t.status !== "proposed" || (t.completed_at && Date.now() - Date.parse(t.completed_at) < 7 * 864e5)).map((t) => t.conversation_id)), [tasks]);

  // Eligibility rules (deterministic): not a confirmed buyer, not marked lost, not already handled.
  const queue = useMemo(() => {
    const H = ws.follow_up_hours * 3600e3;
    const now = Date.now();
    const items = rows.filter((r) => !r.not_customer && r.outcome !== "sold" && Number(r.paid_orders) === 0 && r.outcome_override !== "lost" && !handled.has(r.id))
      .map((r) => {
        const temp = tempOf(r);
        const waiting = r.last_dir === "in" && !r.last_in_closing && r.last_message_at && now - Date.parse(r.last_message_at) > 30 * 60e3;
        const stale = r.last_dir === "out" && r.last_out_at && now - Date.parse(r.last_out_at) > H && (temp === "hot" || temp === "warm");
        // Someone waiting for a reply is always shown; a follow-up nudge is not, for a customer kept aside.
        const reason: "reply" | "follow_up" | null = waiting ? "reply" : stale && !hideAny.has(r.id) ? "follow_up" : null;
        return reason ? { r, reason, temp, age: now - Date.parse((waiting ? r.last_message_at : r.last_out_at) ?? r.last_message_at ?? "") } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    const rank = (x: typeof items[number]) => (x.reason === "reply" ? 0 : 10) + (x.temp === "hot" ? 0 : x.temp === "warm" ? 1 : 2);
    return items.sort((a, b) => rank(a) - rank(b) || b.age - a.age);
  }, [rows, handled, ws.follow_up_hours, hideAny]);

  const pageRef = usePageEnter<HTMLDivElement>((root) => { if (loading) return; enterCards(select(root, ":scope > .card"), { stagger: 0.07 }); enterRows(select(root, ".pcard, .by-item"), { delay: 0.25, stagger: 0.04 }); }, [loading, tab]);

  async function createTask(r: Outcome, reason: string) {
    const { error } = await supabase.from("follow_up_tasks").insert({
      workspace_id: ws.id, conversation_id: r.id, source: "queue",
      title: reason === "reply" ? T(`Reply to ${r.contact_name ?? "customer"}`, `Mjibu ${r.contact_name ?? "mteja"}`) : T(`Follow up with ${r.contact_name ?? "customer"}`, `Mfuatilie ${r.contact_name ?? "mteja"}`),
      draft: r.kito_next ? T("Suggested next step: ", "Hatua inayopendekezwa: ") + r.kito_next : null, draft_source: r.kito_next ? "kito" : null,
      due_at: new Date().toISOString(), created_by: me,
    });
    if (error) setErr(error.code === "23505" ? T("A task already exists for this chat.", "Tayari kuna kazi ya chat hii.") : errText(error)); else refresh();
  }

  // Four tabs, by what you do (5 Dec 2026): Today, Call, Message (promises, after price, replies, reorders as chips),
  // Payments. Tasks and Done live under "History" at the bottom. The fine-grained tab is still what's remembered.
  type TabKey = typeof tab;
  const MSG: TabKey[] = ["promises", "after_price", "queue", "reorders"];
  const group = (t: TabKey) => (MSG.includes(t) ? "message" : t === "tasks" || t === "done" ? "history" : t);
  const top = group(tab);
  const msgCounts: Record<string, number> = { promises: promiseCount, after_price: quietCount, queue: queue.length, reorders: reorderCount ?? 0 };
  const msgTotal = MSG.reduce((n, k) => n + (msgCounts[k] || 0), 0);
  const openMessage = () => setTab(MSG.includes(lastMsg) ? lastMsg : (MSG.find((k) => msgCounts[k] > 0) ?? "promises"));
  const tabs: { k: string; label: string; n?: number | null; go: () => void }[] = [
    { k: "today", label: T("Today", "Leo"), go: () => setTab("today") },
    { k: "calls", label: T("Call", "Piga simu"), n: callCount, go: () => setTab("calls") },
    { k: "message", label: T("Message", "Ujumbe"), n: msgTotal, go: openMessage },
    { k: "attention", label: T("Payments", "Malipo"), go: () => setTab("attention") },
  ];
  const msgChips: { k: TabKey; label: string }[] = [
    { k: "promises", label: T("Promises", "Ahadi") },
    { k: "after_price", label: T("After price", "Baada ya bei") },
    { k: "queue", label: T("Waiting for reply", "Wanasubiri jibu") },
    { k: "reorders", label: T("Reorders", "Nunua tena") },
  ];


  if (loading) return <div className="skeletons" aria-busy="true"><div className="skeleton" style={{ minHeight: 90 }} /><div className="skeleton" style={{ minHeight: 300 }} /></div>;

  return (
    <div className="shell-grid" ref={pageRef}>
      <div className="hero">
        <div style={{ display: "grid", gap: 4 }}>
          <h2>{T("Actions", "Vitendo")}</h2>
          <div className="sub"><span>{T(`${queue.length} need you · ${open.length} ${open.length === 1 ? "task" : "tasks"}`, `${queue.length} wanakuhitaji · kazi ${open.length}`)}</span></div>
        </div>
        <div className="tabbar-wrap" ref={tabWrap}>
          <div className="seg act-tabs tabbar" role="tablist" aria-label={T("Actions", "Vitendo")}>
            {tabs.map((t) => (
              <button key={t.k} type="button" role="tab" aria-selected={top === t.k} className={top === t.k ? "on" : ""} onClick={t.go}>
                {t.label}{t.n ? <em>{t.n > 99 ? "99+" : t.n}</em> : null}
              </button>))}
          </div>
        </div>
      </div>
      {top === "message" && (
        <div className="chips-tabs act-chips" role="tablist" aria-label={T("Who to message", "Wa kumtumia ujumbe")}>
          {msgChips.map((c) => (
            <button key={c.k} type="button" role="tab" aria-selected={tab === c.k} className={tab === c.k ? "on" : ""} onClick={() => setTab(c.k)}>
              {c.label}{msgCounts[c.k] ? <span className="cnt">{msgCounts[c.k] > 99 ? "99+" : msgCounts[c.k]}</span> : null}
            </button>))}
        </div>
      )}
      {top === "history" && (
        <div className="act-hist-head">
          <button type="button" className="linkish small" onClick={() => setTab("today")}>← {T("Back to Today", "Rudi Leo")}</button>
          <div className="chips-tabs act-chips" role="tablist" aria-label={T("History", "Historia")}>
            <button type="button" role="tab" aria-selected={tab === "tasks"} className={tab === "tasks" ? "on" : ""} onClick={() => setTab("tasks")}>{T("Open tasks", "Kazi wazi")}{open.length + snoozed.length ? <span className="cnt">{open.length + snoozed.length}</span> : null}</button>
            <button type="button" role="tab" aria-selected={tab === "done"} className={tab === "done" ? "on" : ""} onClick={() => setTab("done")}>{T("Done", "Zilizokamilika")}</button>
          </div>
        </div>
      )}
      {err && <p className="err">{err}</p>}
      {!editor && <p className="small muted">{T("You have a viewer role: you can see the queue but not change tasks.", "Una nafasi ya kutazama tu: unaweza kuona foleni lakini si kubadilisha kazi.")}</p>}

      {tab === "attention" && <Attention ws={ws} embedded />}
      {tab === "calls" && <CallList ws={ws} editor={editor} />}
      {tab === "today" && <TodayList ws={ws} rows={rowsAP} tasks={tasks} promises={promises} queue={queue} hiddenReorder={hideReorder} editor={editor} onChange={refresh} onTake={createTask} />}
      {tab === "promises" && <PromiseList tasks={tasksShown} rows={rows} ws={ws} editor={editor} onChange={refresh} />}
      {tab === "after_price" && <AfterPriceList rows={rowsAP} tasks={tasks} ws={ws} editor={editor} onChange={refresh} />}
      {tab === "reorders" && <ReorderList ws={ws} editor={editor} onCount={setReorderCount} hidden={hideReorder} />}

      {tab === "queue" && (
        <section className="card flat">
          <div><h2>{T("Needs a reply or a follow-up", "Inahitaji jibu au ufuatiliaji")}</h2><span className="small muted">{T(`Waiting for your reply, or warm and quiet for ${ws.follow_up_hours} h.`, `Wanasubiri jibu, au wenye nia na kimya kwa saa ${ws.follow_up_hours}.`)}</span></div>
          {queue.length === 0 ? <div className="empty">{T("Nothing waiting. Nice.", "Hakuna anayesubiri. Safi.")}</div> : (
            <div className="pgrid">{queue.map((q) => <QueueCard key={q.r.id} q={q} ws={ws} editor={editor} onTake={createTask} />)}</div>
          )}
        </section>
      )}

      {tab === "tasks" && (
        <section className="card flat">
          <h2>{T("Open tasks", "Kazi zilizo wazi")}</h2>
          {open.length === 0 && snoozed.length === 0 ? <div className="empty">{T("No open tasks. Take one from the queue.", "Hakuna kazi wazi. Chukua moja kutoka foleni.")}</div> : (
            <div className="pgrid">
              {open.map((t) => <TaskCard key={t.id} t={t} r={rows.find((x) => x.id === t.conversation_id)} ws={ws} members={members} me={me} editor={editor} onChange={refresh} />)}
              {snoozed.length > 0 && <h3 style={{ gridColumn: "1 / -1", margin: "8px 0 0" }}>{T("Snoozed", "Zimeahirishwa")}</h3>}
              {snoozed.map((t) => <TaskCard key={t.id} t={t} r={rows.find((x) => x.id === t.conversation_id)} ws={ws} members={members} me={me} editor={editor} onChange={refresh} />)}
            </div>
          )}
        </section>
      )}

      {tab === "done" && (
        <section className="card by-list">
          <h2 className="by-list-h">{T("Completed and dismissed", "Zilizokamilika na zilizoondolewa")}</h2>
          {closed.length === 0 ? <div className="empty">{T("Nothing yet.", "Hakuna bado.")}</div> : closed.map((t) => {
            const r = rows.find((x) => x.id === t.conversation_id);
            const name = r?.contact_name ?? t.title;
            return <DoneRow key={t.id} seed={t.conversation_id} name={name} href={"#chats/ids=" + t.conversation_id}
              sub={`${r?.contact_name ? t.title + " · " : ""}${T("closed", "imefungwa")} ${when(t.completed_at)}`}
              right={<span className={"pill " + (t.status === "done" ? "sold" : "lost")}>{t.status === "done" ? T("Done", "Imekamilika") : T("Dismissed", "Imeondolewa")}</span>} />;
          })}
        </section>
      )}

      {top !== "history" && <button type="button" className="linkish small act-hist-link" onClick={() => setTab(open.length + snoozed.length ? "tasks" : "done")}>
        {T("History: tasks and done", "Historia: kazi na zilizokamilika")}{open.length + snoozed.length ? ` (${open.length + snoozed.length})` : ""}</button>}
      <details className="act-how">
        <summary className="small muted">{T("How Actions works", "Vitendo vinavyofanya kazi")}</summary>
        <div className="small muted">
          <p>{T("Nothing is sent without you. Ask Kito for a draft, edit it, then copy it to WhatsApp or tap Send from itaOS (an approved WhatsApp template after 24 hours).", "Hakuna kinachotumwa bila wewe. Muombe Kito rasimu, ihariri, kisha inakili WhatsApp au bonyeza Tuma kutoka itaOS (kiolezo kilichoidhinishwa na WhatsApp baada ya saa 24).")}</p>
          <p>{T("Four tabs: Today (everyone, most urgent first), Call (people to phone), Message (promises due, quiet after the price, waiting for your reply, due to buy again) and Payments. Old tasks are under History.", "Vichupo vinne: Leo (wote, wa haraka kwanza), Piga simu (wa kuwapigia), Tuma ujumbe (ahadi zilizofika, kimya baada ya bei, wanasubiri jibu, wanaofaa kununua tena) na Malipo. Kazi za zamani ziko kwenye Historia.")}</p>
          <p>{T("Today lists everyone worth contacting now, each customer once: payments to check, customers waiting for a reply, promises that are due, chats that went quiet after the price, and past buyers due to buy again.", "Leo inaorodhesha kila anayefaa kuwasiliana naye sasa, kila mteja mara moja: malipo ya kukagua, wanaosubiri jibu, ahadi zilizofika, waliokaa kimya baada ya bei, na wanunuzi wa zamani wanaofaa kununua tena.")}</p>
          <p>{T(`A warm chat counts as due for a follow-up after ${ws.follow_up_hours} hours without a message from you.`, `Chat yenye nia inahitaji ufuatiliaji baada ya saa ${ws.follow_up_hours} bila ujumbe wako.`)} <a href="#settings/rules">{T("Change", "Badilisha")}</a></p>
        </div>
      </details>
    </div>
  );
}

export function TaskCard({ t, r, ws, members, me, editor, onChange, compact }: { t: Task; r?: Outcome; ws: Workspace; members: Member[]; me: string; editor: boolean; onChange: () => void; compact?: boolean }) {
  const lang = ws.language;
  const T = (en: string, sw: string) => (lang === "sw" ? sw : en);
  const [draft, setDraft] = useState(t.draft ?? "");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false); // Kito is writing a draft
  const [err, setErr] = useState("");
  const [kito, setKito] = useState<Draft | null>(null);
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [history, setHistory] = useState<{ action: string; at: string; details: any }[] | null>(null);
  useEffect(() => setDraft(t.draft ?? ""), [t.id, t.draft]);

  async function patch(p: Partial<Task>, okMsg?: string) {
    setBusy(true); setErr("");
    const before = { status: t.status, snoozed_until: t.snoozed_until ?? null } as Partial<Task>;
    const { error } = await supabase.from("follow_up_tasks").update(p).eq("id", t.id).eq("workspace_id", ws.id);
    setBusy(false);
    if (error) { setErr(errText(error)); return; }
    if (okMsg) setErr(okMsg);
    onChange();
    // Closing or snoozing takes the card away: a slip can be undone.
    const said = p.status === "dismissed" ? T("Dismissed", "Imeondolewa") : p.status === "done" ? T("Marked done", "Imekamilika") : p.status === "snoozed" ? T("Snoozed", "Imeahirishwa") : null;
    if (said) showUndo(`${r?.contact_name ?? t.title}: ${said}`, async () => { await supabase.from("follow_up_tasks").update(before).eq("id", t.id).eq("workspace_id", ws.id); onChange(); }, T("Undo", "Rudisha"));
  }
  async function askKito() {
    setBusy(true); setAsking(true); setErr(""); setKito(null);
    try {
      const d = await callFn<Draft>("kito", { workspace_id: ws.id, action: "draft_reply", conversation_id: t.conversation_id });
      setKito(d);
      const text = lang === "sw" ? d.draft_sw : d.draft_en;
      setDraft(text);
      await supabase.from("follow_up_tasks").update({ draft: text, draft_source: "kito" }).eq("id", t.id).eq("workspace_id", ws.id);
      onChange();
    } catch (e) { setErr(errText(e)); }
    setBusy(false); setAsking(false);
  }
  async function showChat() {
    if (msgs) { setMsgs(null); return; }
    const { data } = await supabase.from("messages").select("id,direction,sent_at,body").eq("conversation_id", t.conversation_id).order("sent_at", { ascending: false }).limit(12);
    setMsgs(((data as Msg[]) ?? []).reverse());
  }
  async function showHistory() {
    if (history) { setHistory(null); return; }
    const { data } = await supabase.from("task_events").select("action,at,details").eq("task_id", t.id).order("at", { ascending: false }).limit(20);
    setHistory((data as any[]) ?? []);
  }
  const snoozeFor = (days: number) => patch({ status: "snoozed", snoozed_until: new Date(Date.now() + days * 864e5).toISOString() });

  const name = r?.contact_name ?? t.title;
  return (
    <div className={"pcard" + (busy ? " busy" : "")}>
      <div className="pc-head">
        <span className="pc-ava" aria-hidden>{avaText(name)}</span>
        <div className="pc-who">
          <b title={name}>{name}</b>
          <span className="small muted">{r?.contact_name ? t.title + " · " : ""}{t.status === "snoozed" ? `${T("snoozed until", "imeahirishwa hadi")} ${when(t.snoozed_until)}` : `${T("created", "imetengenezwa")} ${ago(t.created_at)}`}</span>
        </div>
        <div className="pc-chips"><span className="chip">{t.source === "queue" ? T("from queue", "kutoka foleni") : T("manual", "mkono")}</span></div>
      </div>
      {r?.kito_summary && <p className="pc-sum">{r.kito_summary}</p>}
      {!compact && <div className="small" style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        <a className="pc-open" href={"#chats/ids=" + t.conversation_id}>{T("Open chat", "Fungua chat")} →</a>
        <button className="linkish small" onClick={showChat}>{msgs ? T("Hide last messages", "Ficha") : T("Last messages", "Ujumbe wa mwisho")}</button>
        <button className="linkish small" onClick={showHistory}>{history ? T("Hide history", "Ficha historia") : T("History", "Historia")}</button>
      </div>}
      {msgs && <div className="bubbles" style={{ maxHeight: 220 }}>{msgs.map((m) => <div key={m.id} className={"bub " + m.direction}><span className="t">{m.direction === "in" ? r?.contact_name ?? T("Customer", "Mteja") : ws.name} · {when(m.sent_at)}</span>{m.body ?? ""}</div>)}</div>}
      {history && <div className="evidence">{history.length === 0 ? <span className="muted">–</span> : history.map((h, i) => <span key={i}><b>{h.action}</b> · {when(h.at)} {h.details ? <span className="muted">{JSON.stringify(h.details)}</span> : null}</span>)}</div>}
      <div className="pc-foot">
        {editor && (
          <div className="pc-fields">
            <span className="small muted">{T("Assigned to", "Imepewa")}</span>
            <select className="pc-kind" value={t.assigned_to ?? ""} disabled={busy} onChange={(e) => patch({ assigned_to: e.target.value || null })}>
              <option value="">{T("nobody", "hakuna")}</option>
              {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.email}{m.user_id === me ? T(" (me)", " (mimi)") : ""}</option>)}
            </select>
          </div>
        )}
        <div className="draft-label">{T("Draft — not sent", "Rasimu — haijatumwa")}{t.draft_source ? ` · ${t.draft_source === "kito" ? T("written by Kito", "imeandikwa na Kito") : t.draft_source === "edited" ? T("edited by you", "imehaririwa na wewe") : T("written by you", "imeandikwa na wewe")}` : ""}</div>
        <textarea value={draft} disabled={!editor || busy} onChange={(e) => setDraft(e.target.value)} placeholder={T("Write the message you plan to send, or ask Kito for a draft.", "Andika ujumbe unaopanga kutuma, au muombe Kito rasimu.")} />
        {kito && (
          <div className="evidence">
            <span><b>{T("Why", "Kwa nini")}:</b> {kito.why}</span>
            {kito.grounded_on.length > 0 && <span><b>{T("Based on", "Kwa msingi wa")}:</b> {kito.grounded_on.map((q, i) => <q key={i}>{q}</q>).reduce((a: any[], x, i) => (i ? [...a, " · ", x] : [x]), [])}</span>}
            {kito.missing.length > 0 && <span className="warnt"><b>{T("Fill in before sending", "Jaza kabla ya kutuma")}:</b> {kito.missing.join(", ")}</span>}
            {!kito.profile_used && <span className="muted">{T("No business profile yet: prices and delivery are placeholders. Add it in Settings → Business.", "Hakuna wasifu wa biashara: bei na usafirishaji ni nafasi tupu. Ongeza kwenye Mipangilio.")}</span>}
            <span className="muted">{lang === "sw" ? "English: " + kito.draft_en : "Kiswahili: " + kito.draft_sw}</span>
          </div>
        )}
        {editor && (
          <div className="pc-picks">
            <button className="pc-pick" disabled={busy} onClick={askKito}>{asking ? <><KitoLoader size="sm" />{T("Kito is writing…", "Kito anaandika…")}</> : T("Ask Kito for a draft", "Muombe Kito rasimu")}</button>
            <button className="pc-pick" disabled={busy || draft === (t.draft ?? "")} onClick={() => patch({ draft: draft || null }, T("Draft saved.", "Rasimu imehifadhiwa."))}>{T("Save draft", "Hifadhi rasimu")}</button>
            <CopyBtn text={draft} T={T} />
          </div>
        )}
        {editor && (
          <div className="pc-acts wrap">
            <button className="pc-pick" disabled={busy} onClick={() => patch({ status: "dismissed" })}>{T("Dismiss", "Ondoa")}</button>
            <button className="pc-pick" disabled={busy} onClick={() => snoozeFor(1)}>{T("Snooze 1 day", "Ahirisha siku 1")}</button>
            <button className="pc-pick" disabled={busy} onClick={() => snoozeFor(3)}>{T("Snooze 3 days", "Ahirisha siku 3")}</button>
            <button className="primary" disabled={busy} onClick={() => patch({ status: "done" })}>{T("Done", "Imekamilika")}</button>
          </div>
        )}
      </div>
      {err && <div className={"pc-msg small " + (/saved|Copied|Imenakiliwa|imehifadhiwa/.test(err) ? "ok" : "err")}>{err}</div>}
    </div>
  );
}
