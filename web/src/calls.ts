// "Call them" rules on the app side (pure, tested). Who shows up is decided in the database (call_candidates,
// migration 0090); this file only orders the list, words the reasons and says when a call would be too late.

export type CallRow = {
  conversation_id: string; contact_id: string; contact_name: string | null; phone: string | null; state: "call" | "callback";
  signals: string[]; quote: string | null; opening: string | null; voice: boolean;
  last_in_at: string | null; last_message_at: string | null; last_dir: string | null;
  last_outcome: string | null; last_called_at: string | null; callback_at: string | null;
};

export type Outcome = "sold" | "talked" | "callback" | "no_answer" | "not_interested" | "wrong_number";

/** Strongest first: the order the reasons are shown in, and how the list is ranked. */
export const SIGNAL_ORDER = ["promised_pay", "asked_payment", "wants_call", "described_problem", "asked_help", "bargained", "asked_delivery", "gave_location", "bigger_package", "has_doubts"] as const;

export const SIGNAL_TEXT: Record<string, [string, string]> = {
  promised_pay: ["Promised to pay, hasn't paid", "Aliahidi kulipa, bado hajalipa"],
  asked_payment: ["Asked how to pay", "Aliuliza jinsi ya kulipa"],
  wants_call: ["Asked to be called", "Aliomba apigiwe simu"],
  bargained: ["Bargained on the price", "Alijadili bei"],
  asked_delivery: ["Asked about delivery", "Aliuliza kuhusu delivery"],
  gave_location: ["Gave their location", "Alitaja mahali alipo"],
  bigger_package: ["Asked about a bigger package", "Aliuliza kifurushi kikubwa"],
  has_doubts: ["Has doubts a call can clear", "Ana wasiwasi, simu itasaidia"],
  described_problem: ["Explained their problem", "Ameelezea changamoto yake"],
  asked_help: ["Asked for help or an explanation", "Ameomba msaada au maelezo"],
};

const strength = (s: string) => { const i = (SIGNAL_ORDER as readonly string[]).indexOf(s); return i < 0 ? 99 : i; };

/** The signals, strongest first, unknown ones dropped. */
export function orderedSignals(signals: string[] | null | undefined): string[] {
  return [...new Set(signals ?? [])].filter((s) => s in SIGNAL_TEXT).sort((a, b) => strength(a) - strength(b));
}

/** Rank: callbacks due first, then the strongest signal, then more signals, then who went quiet most recently. */
export function rankCalls(rows: CallRow[]): CallRow[] {
  const best = (r: CallRow) => Math.min(99, ...orderedSignals(r.signals).map(strength));
  const quiet = (r: CallRow) => Date.parse(r.last_in_at ?? r.last_message_at ?? "") || 0;
  return [...rows].sort((a, b) =>
    (a.state === "callback" ? 0 : 1) - (b.state === "callback" ? 0 : 1)
    || best(a) - best(b)
    || orderedSignals(b.signals).length - orderedSignals(a.signals).length
    || quiet(b) - quiet(a));
}

/** Hour of the day in the business's timezone. */
export function localHour(now: number, tz: string): number {
  try {
    const h = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: tz }).format(new Date(now));
    return Number(h) % 24;
  } catch { return new Date(now).getHours(); }
}

/** Too early or too late to ring a customer (before 07:00 or from 21:00, business time). */
export const lateHour = (now: number, tz: string) => { const h = localHour(now, tz); return h < 7 || h >= 21; };

/** Dialer number: Tanzanian WhatsApp ids come as 2557…; the phone dials them with a leading +. */
export function telOf(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 9 && d.length <= 15 ? "+" + d : null;
}

/** When the owner taps "Callback": tomorrow at 10:00 business time if it's evening, else in 3 hours. */
export function defaultCallback(now: number, tz: string): Date {
  const h = localHour(now, tz);
  if (h >= 18 || h < 7) {
    const add = h >= 18 ? 24 - h + 10 : 10 - h;
    const d = new Date(now + add * 3600e3);
    d.setMinutes(0, 0, 0);
    return d;
  }
  return new Date(now + 3 * 3600e3);
}
