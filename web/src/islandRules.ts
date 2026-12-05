// Which customer messages are worth a pop-up while itaOS is open (5 Dec 2026). Pure, so it can be tested.
//
// Default "important": only messages close to money or a call pop up —
//   - a payment screenshot or "nimelipa / nimetuma" (check the payment),
//   - a customer who explains their problem or asks for help (the Call list),
//   - a customer left waiting 10+ minutes with no reply (checked on a timer, see Island.tsx).
// Greetings, "bei gani?", stickers and the ad's ready-made first message stay quiet: the Chats badge counts them.
// "all" keeps the old behaviour (every message). "off" shows nothing.

export type IslandMode = "important" | "all" | "off";
export type Why = "paid" | "explained" | "waiting";

const KEY = "itaos-island";
export function islandMode(): IslandMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === "off" ? "off" : v === "all" ? "all" : "important"; // old "on" → the new default
  } catch { return "important"; }
}
export function setIslandMode(m: IslandMode) { try { localStorage.setItem(KEY, m); } catch { /* storage blocked */ } }

const PAID = /(\[picha ya malipo\]|nimetuma|nimelipa|nimelipia|nimeshalipa|nimeshalipia|nishalipa|nishatuma|nimeshatuma|nimekutumia|nimeweka (pesa|hela)|(nimefanya|nimeshafanya) malipo|muamala|i have paid|i'?ve (sent|paid)|sent the money)/i;
// The customer talks about their own problem, or asks for help or an explanation.
const EXPLAINED = /(nasumbuliwa|ninasumbuliwa|nina (tatizo|shida|changamoto)|changamoto yangu|tatizo langu|shida yangu|dalili|napitia|ninapitia|nimetoka hospitali|naumwa|ninaumwa|maumivu|naomba (maelezo|msaada|ushauri)|nahitaji (hii |hiyo )?(huduma|tiba|dawa|msaada)|nisaidie|nieleze|nipigie|naomba unipigie|tuongee kwa simu|nataka kuanza tiba|nahitaji kuanza)/i;
const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Is this the ad's ready-made first message (tapped, not typed)? "*" at the end of a rule = starts with. */
export function isAdOpener(body: string, adTexts: string[] = []): boolean {
  const b = squash(body);
  if (!b) return false;
  return adTexts.some((t) => {
    const star = t.trim().endsWith("*");
    const q = squash(t.replace(/\*\s*$/, ""));
    return q.length >= 4 && (star ? b.startsWith(q) : b === q);
  });
}

/** Why a just-arrived customer message deserves a pop-up in "important" mode, or null to stay quiet. */
export function whyPop(msg: { type?: string | null; body?: string | null; media?: any }, adTexts: string[] = []): Why | null {
  const body = (msg.body ?? "").trim();
  if (msg.media?.receipt?.is_receipt === true || PAID.test(body)) return "paid";
  if (body && !isAdOpener(body, adTexts) && EXPLAINED.test(body)) return "explained";
  return null;
}

/** Kito's newer read added a call reason this chat didn't have before (it explained the problem / asked for help). */
export function newCallReason(before: string[] | null | undefined, after: string[] | null | undefined): boolean {
  const had = new Set(before ?? []);
  return (after ?? []).some((s) => (s === "described_problem" || s === "asked_help" || s === "wants_call") && !had.has(s));
}

/** Busy right now (typing, or reading a chat): hold the pop-up until they stop. */
export function busyNow(doc: Document = document): boolean {
  const a = doc.activeElement as HTMLElement | null;
  const typing = !!a && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && !["button", "checkbox", "radio"].includes((a as HTMLInputElement).type)) || a.isContentEditable);
  const inChat = !!doc.querySelector(".chat-ovl, .wa-pane:not(.wa-leave)");
  return typing || inChat;
}
