import { describe, it, expect } from "vitest";
import { getDb } from "@/db";
import {
  createAddOn,
  createService,
  listPublicServices,
  listServicesAdmin,
  setServiceActive,
  updateAddOn,
  updateService,
  validateService,
  type ServiceInput,
} from "@/server/catalog";
import { formatMoney, parseMoney } from "@/lib/money";

const base = (over: Partial<ServiceInput> = {}): ServiceInput => ({
  name: "Interior Deep Clean",
  description: "",
  inclusions: "vacuum\nsteam",
  durationMin: "120",
  prices: { sedan: "150", suv: "170", truck: "180", van: "190" },
  active: true,
  addOnIds: [],
  ...over,
});

describe("money", () => {
  it.each([
    ["80", 8000],
    ["80.5", 8050],
    ["80.50", 8050],
    ["$1,080.00", 108000],
    [" 30 ", 3000],
  ])("parses %j", (raw, cents) => expect(parseMoney(raw)).toBe(cents));
  it.each(["", "-5", "80.555", "abc", "1e3", "100001"])("rejects %j", (raw) => expect(parseMoney(raw)).toBeNull());
  it("formats", () => {
    expect(formatMoney(8000)).toBe("$80");
    expect(formatMoney(8050)).toBe("$80.50");
    expect(formatMoney(108000)).toBe("$1,080");
  });
});

describe("UC-13 service validation (input boundaries)", () => {
  it("accepts the TC-060 data", () => expect(validateService(base()).ok).toBe(true));
  it.each([
    ["15", true],
    ["1440", true],
    ["10", false],
    ["1445", false],
    ["17", false],
    ["90.5", false],
    ["", false],
  ])("duration %j → %s", (d, ok) => expect(validateService(base({ durationMin: d })).ok).toBe(ok));
  it("requires a name of 1–80 characters", () => {
    expect(validateService(base({ name: "  " })).ok).toBe(false);
    expect(validateService(base({ name: "x".repeat(80) })).ok).toBe(true);
    expect(validateService(base({ name: "x".repeat(81) })).ok).toBe(false);
  });
  it("requires a positive price for every vehicle size", () => {
    const r = validateService(base({ prices: { sedan: "150", suv: "", truck: "0", van: "abc" } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["price_suv", "price_truck", "price_van"]);
  });
  it("splits inclusions by line and drops blanks", () => {
    const r = validateService(base({ inclusions: "hand wash\n\n  tire shine \n" }));
    expect(r.ok && r.value.inclusions).toEqual(["hand wash", "tire shine"]);
  });
});

describe("TC-060 / TC-061 / PT-06 at the service layer", () => {
  it("a new active service with per-size prices and an add-on is public", async () => {
    const db = await getDb();
    const odor = await createAddOn(db, { name: "Odor removal", price: "40", extraMin: "30", active: true });
    expect(odor.ok).toBe(true);
    const r = await createService(db, base({ addOnIds: [odor.ok ? odor.id : ""] }));
    expect(r.ok).toBe(true);
    const [s] = await listPublicServices(db);
    expect(s.name).toBe("Interior Deep Clean");
    expect(s.prices).toEqual({ sedan: 15000, suv: 17000, truck: 18000, van: 19000 });
    expect(s.durationMin).toBe(120);
    expect(s.inclusions).toEqual(["vacuum", "steam"]);
    expect(s.addOns.map((a) => a.name)).toEqual(["Odor removal"]);
  });

  it("a hidden service is listed as Hidden for the admin and absent from the public list", async () => {
    const db = await getDb();
    const r = await createService(db, base());
    if (!r.ok) throw new Error();
    await setServiceActive(db, r.id, false);
    expect(await listPublicServices(db)).toEqual([]);
    const [row] = await listServicesAdmin(db);
    expect(row.active).toBe(false);
    await setServiceActive(db, r.id, true);
    expect(await listPublicServices(db)).toHaveLength(1);
  });

  it("editing changes prices for new reads; a hidden add-on leaves the public card", async () => {
    const db = await getDb();
    const a = await createAddOn(db, { name: "Engine bay", price: "30", extraMin: "20", active: true });
    if (!a.ok) throw new Error();
    const s = await createService(db, base({ name: "Exterior", addOnIds: [a.id] }));
    if (!s.ok) throw new Error();
    expect((await updateService(db, s.id, base({ name: "Exterior", prices: { sedan: "85", suv: "100", truck: "110", van: "120" }, addOnIds: [a.id] }))).ok).toBe(true);
    expect((await listPublicServices(db))[0].prices.sedan).toBe(8500);
    expect((await updateAddOn(db, a.id, { name: "Engine bay", price: "35", extraMin: "25", active: true })).ok).toBe(true);
    expect((await listPublicServices(db))[0].addOns[0]).toMatchObject({ priceCents: 3500, extraMin: 25 });
    await updateAddOn(db, a.id, { name: "Engine bay", price: "35", extraMin: "25", active: false });
    expect((await listPublicServices(db))[0].addOns).toEqual([]);
  });

  it("add-on validation: price required, extra time 0–480 in steps of 5", async () => {
    const db = await getDb();
    expect((await createAddOn(db, { name: "X", price: "", extraMin: "0", active: true })).ok).toBe(false);
    expect((await createAddOn(db, { name: "X", price: "10", extraMin: "7", active: true })).ok).toBe(false);
    expect((await createAddOn(db, { name: "X", price: "10", extraMin: "485", active: true })).ok).toBe(false);
    expect((await createAddOn(db, { name: "X", price: "10", extraMin: "480", active: true })).ok).toBe(true);
  });

  it("updating a service that doesn't exist is refused", async () => {
    const r = await updateService(await getDb(), "00000000-0000-4000-8000-000000000000", base());
    expect(r.ok).toBe(false);
  });
});
