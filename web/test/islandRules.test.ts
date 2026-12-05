import { describe, it, expect } from "vitest";
import { whyPop, isAdOpener, newCallReason } from "../src/islandRules";

const ads = ["Mnapatikana Wapi??", "Hello! Can I get more info on this*", "Hallo, Nahitaji Tiba Ya KayaPower*", "Hallo, Nahitaji Kupata Offer Hii Ya Dawa*"];

describe("which messages pop up (important only)", () => {
  it("a payment screenshot or 'nimetuma' pops up", () => {
    expect(whyPop({ body: "[picha ya malipo] M-Pesa · 175,000" }, ads)).toBe("paid");
    expect(whyPop({ body: "Nimetuma boss" }, ads)).toBe("paid");
    expect(whyPop({ body: "", media: { receipt: { is_receipt: true } } }, ads)).toBe("paid");
  });
  it("someone explaining their problem or asking for help pops up", () => {
    expect(whyPop({ body: "Mimi nasumbuliwa na ngiri muda mrefu" }, ads)).toBe("explained");
    expect(whyPop({ body: "Naomba maelezo" }, ads)).toBe("explained");
    expect(whyPop({ body: "Nahitaji hii huduma" }, ads)).toBe("explained");
    expect(whyPop({ body: "Hiyo hali ndio napitia mimi mkuu" }, ads)).toBe("explained");
  });
  it("greetings, price questions, stickers and the ad's tapped first message stay quiet", () => {
    expect(whyPop({ body: "Habari" }, ads)).toBeNull();
    expect(whyPop({ body: "Bei gani?" }, ads)).toBeNull();
    expect(whyPop({ type: "sticker", body: null }, ads)).toBeNull();
    expect(whyPop({ body: "Hallo, Nahitaji Tiba Ya KayaPower" }, ads)).toBeNull();
    expect(whyPop({ body: "Hello! Can I get more info on this?" }, ads)).toBeNull();
  });
  it("knows the ad's first message, with * meaning 'starts with'", () => {
    expect(isAdOpener("mnapatikana wapi??", ads)).toBe(true);
    expect(isAdOpener("Mnapatikana wapi? Nipo Mwanza", ads)).toBe(false);
    expect(isAdOpener("Hallo, nahitaji kupata offer hii ya dawa tafadhali", ads)).toBe(true);
  });
  it("only a newly added call reason counts", () => {
    expect(newCallReason([], ["described_problem"])).toBe(true);
    expect(newCallReason(["described_problem"], ["described_problem", "bargained"])).toBe(false);
    expect(newCallReason(["bargained"], ["bargained", "asked_help"])).toBe(true);
  });
});
