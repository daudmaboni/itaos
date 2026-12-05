import { describe, it, expect } from "vitest";
import { orderedSignals, rankCalls, lateHour, telOf, defaultCallback, localHour, type CallRow } from "../src/calls";
import { mergeToday, type QueueItem } from "../src/today";
import type { Outcome } from "../src/lib";

const now = Date.parse("2026-11-29T12:00:00Z"); // 15:00 in Dar es Salaam
const hAgo = (h: number) => new Date(now - h * 3600e3).toISOString();
const call = (p: Partial<CallRow>): CallRow => ({
  conversation_id: "c1", contact_id: "k1", contact_name: "Juma", phone: "255712345678", state: "call",
  signals: ["asked_delivery"], quote: null, opening: null, voice: false, last_in_at: hAgo(3), last_message_at: hAgo(2),
  last_dir: "out", last_outcome: null, last_called_at: null, callback_at: null, ...p,
});

describe("orderedSignals", () => {
  it("puts the strongest first and drops unknown ones", () =>
    expect(orderedSignals(["has_doubts", "nonsense", "asked_payment", "promised_pay", "asked_payment"])).toEqual(["promised_pay", "asked_payment", "has_doubts"]));
  it("handles null", () => expect(orderedSignals(null)).toEqual([]));
});

describe("rankCalls", () => {
  it("callbacks due come first, then the strongest signal, then more signals, then most recently quiet", () => {
    const rows = [
      call({ conversation_id: "doubts", signals: ["has_doubts"] }),
      call({ conversation_id: "pay", signals: ["asked_payment"] }),
      call({ conversation_id: "pay2", signals: ["asked_payment", "gave_location"] }),
      call({ conversation_id: "cb", state: "callback", signals: [] }),
      call({ conversation_id: "pay_old", signals: ["asked_payment"], last_in_at: hAgo(40) }),
    ];
    expect(rankCalls(rows).map((r) => r.conversation_id)).toEqual(["cb", "pay2", "pay", "pay_old", "doubts"]);
  });
});

describe("time and phone helpers", () => {
  it("reads the hour in the business timezone", () => expect(localHour(now, "Africa/Dar_es_Salaam")).toBe(15));
  it("15:00 is fine, 22:00 and 05:00 are late", () => {
    expect(lateHour(now, "Africa/Dar_es_Salaam")).toBe(false);
    expect(lateHour(now + 7 * 3600e3, "Africa/Dar_es_Salaam")).toBe(true);
    expect(lateHour(now - 10 * 3600e3, "Africa/Dar_es_Salaam")).toBe(true);
  });
  it("dials with a plus", () => {
    expect(telOf("255712345678")).toBe("+255712345678");
    expect(telOf("+255 712 345 678")).toBe("+255712345678");
    expect(telOf("abc")).toBeNull();
    expect(telOf(null)).toBeNull();
  });
  it("callback: in 3 hours by day, next morning 10:00 in the evening", () => {
    expect(defaultCallback(now, "Africa/Dar_es_Salaam").getTime()).toBe(now + 3 * 3600e3);
    const eve = now + 5 * 3600e3; // 20:00 local
    expect(localHour(defaultCallback(eve, "Africa/Dar_es_Salaam").getTime(), "Africa/Dar_es_Salaam")).toBe(10);
  });
});

describe("Today with calls", () => {
  const r = { id: "c1", contact_id: "k1" } as Outcome;
  const q: QueueItem = { r: { ...r, id: "w1" } as Outcome, reason: "reply", temp: "hot", age: 1000 };
  it("calls come right after customers waiting for a reply, once per chat", () => {
    const items = mergeToday({
      queue: [q], promises: [], reorders: [], bucket: () => "today", now,
      quiet: [{ r: { ...r, kito_temp: "hot" } as Outcome, quietFor: 3 * 3600e3 }],
      calls: [call({ conversation_id: "c1" }), call({ conversation_id: "c2" })],
    });
    expect(items.map((i) => i.kind + ":" + i.id)).toEqual(["reply:w1", "call:c1", "call:c2"]);
  });
});

describe("who to call (5 Dec)", () => {
  it("ranks 'explained their problem' and 'asked for help' after a call request, before bargaining", () =>
    expect(orderedSignals(["bargained", "asked_help", "described_problem", "wants_call"])).toEqual(["wants_call", "described_problem", "asked_help", "bargained"]));
});
