import { addLot, sellLots, holdings, emptyWallet } from "../../wallet-logic.js";

describe("Unit — wallet sales", () => {
  test("a sale takes the oldest lots first and refuses to sell more than is held", () => {
    let wallet = emptyWallet("EUR");
    wallet = addLot(wallet, { code: "BTC", amount: 1, date: "2026-01-01", unitCost: 30000, costCurrency: "EUR" }, "old");
    wallet = addLot(wallet, { code: "BTC", amount: 2, date: "2026-03-01", unitCost: 50000, costCurrency: "EUR" }, "new");

    const after = sellLots(wallet, { code: "BTC", amount: 1.5, date: "2026-06-01", unitPrice: 60000, priceCurrency: "EUR" });
    expect(after.lots.some((lot) => lot.id === "old")).toBe(false);
    expect(holdings(after).BTC).toBeCloseTo(1.5);
    expect(after.sales[0]).toMatchObject({ type: "sell", proceeds: 90000 });

    expect(() =>
      sellLots(after, { code: "BTC", amount: 5, date: "2026-06-02", unitPrice: 60000, priceCurrency: "EUR" })
    ).toThrow("Not enough BTC");
  });
});
