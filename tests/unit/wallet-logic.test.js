import {
  addLot,
  sellLots,
  swapLots,
  holdings,
  portfolioValue,
  exportWallet,
  importWallet,
  emptyWallet,
} from "../../wallet-logic.js";

const base = () => emptyWallet("EUR");

describe("Wallet — purchases, sales and valuation", () => {
  test("addLot rejects invalid amount, date and price", () => {
    const w = base();
    const good = { code: "btc", amount: 1, date: "2026-01-10", unitCost: 40000, costCurrency: "eur" };

    expect(() => addLot(w, { ...good, amount: 0 })).toThrow("Amount must be a positive number");
    expect(() => addLot(w, { ...good, date: "10/01/2026" })).toThrow("Date must be in YYYY-MM-DD format");
    expect(() => addLot(w, { ...good, unitCost: -5 })).toThrow("Unit price must be a positive number");
  });

  test("sellLots takes the oldest lots first (FIFO) and records the sale", () => {
    let w = base();
    w = addLot(w, { code: "BTC", amount: 1, date: "2026-01-01", unitCost: 30000, costCurrency: "EUR" }, "old");
    w = addLot(w, { code: "BTC", amount: 2, date: "2026-03-01", unitCost: 50000, costCurrency: "EUR" }, "new");

    const after = sellLots(w, { code: "BTC", amount: 1.5, date: "2026-06-01", unitPrice: 60000, priceCurrency: "EUR" });

    expect(after.lots.find((l) => l.id === "old")).toBeUndefined();
    expect(after.lots.find((l) => l.id === "new").amount).toBeCloseTo(1.5);
    expect(holdings(after).BTC).toBeCloseTo(1.5);
    expect(after.sales).toHaveLength(1);
    expect(after.sales[0]).toMatchObject({ type: "sell", code: "BTC", amount: 1.5, proceeds: 90000 });
  });

  test("selling more than held is refused and the wallet is unchanged", () => {
    const w = addLot(base(), { code: "ETH", amount: 1, date: "2026-02-02", unitCost: 2000, costCurrency: "EUR" });

    expect(() =>
      sellLots(w, { code: "ETH", amount: 2, date: "2026-03-03", unitPrice: 2500, priceCurrency: "EUR" })
    ).toThrow("Not enough ETH");
    expect(holdings(w).ETH).toBe(1);
  });

  test("swapLots converts one asset into another and creates a lot in the new asset", () => {
    let w = addLot(base(), { code: "EUR", amount: 1000, date: "2026-04-01", unitCost: 1, costCurrency: "EUR" });

    const after = swapLots(w, { fromCode: "EUR", fromAmount: 500, toCode: "USD", rate: 1.1, date: "2026-05-01" });

    expect(holdings(after).EUR).toBeCloseTo(500);
    expect(holdings(after).USD).toBeCloseTo(550);
    expect(after.sales[0]).toMatchObject({ type: "swap", code: "EUR", toCode: "USD", rate: 1.1 });
  });

  test("swapLots refuses to swap an asset into itself", () => {
    const w = addLot(base(), { code: "USD", amount: 10, date: "2026-04-01", unitCost: 1, costCurrency: "USD" });
    expect(() => swapLots(w, { fromCode: "USD", fromAmount: 5, toCode: "usd", rate: 1, date: "2026-04-02" })).toThrow(
      "Choose two different assets"
    );
  });

  test("portfolioValue sums holdings in the reference currency and lists assets without a price", () => {
    let w = base();
    w = addLot(w, { code: "EUR", amount: 100, date: "2026-01-01", unitCost: 1, costCurrency: "EUR" });
    w = addLot(w, { code: "BTC", amount: 0.5, date: "2026-01-02", unitCost: 40000, costCurrency: "EUR" });
    w = addLot(w, { code: "XAU", amount: 2, date: "2026-01-03", unitCost: 2000, costCurrency: "EUR" });

    const prices = { BTC: 50000 };
    const value = portfolioValue(w, (code) => prices[code]);

    expect(value.total).toBeCloseTo(100 + 25000);
    expect(value.perAsset.BTC).toBeCloseTo(25000);
    expect(value.missing).toEqual(["XAU"]);
  });
});

describe("Wallet — export and import", () => {
  test("an exported wallet imports back to the same holdings and reference", () => {
    let w = addLot(base(), { code: "BTC", amount: 0.25, date: "2026-01-01", unitCost: 40000, costCurrency: "EUR" });
    w = { ...w, reference: "RON" };

    const restored = importWallet(exportWallet(w));

    expect(restored.reference).toBe("RON");
    expect(holdings(restored)).toEqual(holdings(w));
  });

  test("importWallet rejects files that are not JSON or not a wallet", () => {
    expect(() => importWallet("not json")).toThrow("not valid JSON");
    expect(() => importWallet(JSON.stringify({ hello: 1 }))).toThrow("not a wallet export");
  });

  test("importWallet re-validates each lot, so bad data in a hand-edited file is rejected", () => {
    const bad = JSON.stringify({
      reference: "EUR",
      lots: [{ id: "x", code: "BTC", amount: -1, date: "2026-01-01", unitCost: 1, costCurrency: "EUR" }],
      sales: [],
    });
    expect(() => importWallet(bad)).toThrow("Amount must be a positive number");
  });
});
