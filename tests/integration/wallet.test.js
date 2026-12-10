import { jest } from "@jest/globals";
import { API_HISTORICAL_BASE, API_LATEST_BASE } from "../../config.js";
import { fetchHistoricalRate, fetchLatestRate } from "../../wallet-api.js";
import { addLot, emptyWallet, holdings, portfolioValue, swapLots } from "../../wallet-logic.js";

// Fake CDN keyed by full URL. Unknown URLs answer 404, like a missing day.
function fakeCdn(routes) {
  return jest.fn(async (url) => {
    const route = routes[url];
    if (route === undefined) return { ok: false, status: 404, json: async () => ({}) };
    if (route === "network") throw new Error("Failed to fetch");
    return { ok: true, status: 200, json: async () => route };
  });
}

describe("Integration — wallet with live rate lookups", () => {
  test("a purchase priced from the historical rate of its day is valued with today's rate", async () => {
    const day = "2026-06-15";
    const histUrl = `${API_HISTORICAL_BASE.replace("{date}", day)}/btc.json`;
    const latestUrl = `${API_LATEST_BASE}/btc.json`;
    const cdn = fakeCdn({
      [histUrl]: { btc: { eur: 60000 } },
      [latestUrl]: { btc: { eur: 70000 } },
    });

    const buyPrice = await fetchHistoricalRate("BTC", "EUR", day, cdn);
    expect(buyPrice).toBe(60000);

    const wallet = addLot(emptyWallet("EUR"), {
      code: "BTC",
      amount: 0.5,
      date: day,
      unitCost: buyPrice,
      costCurrency: "EUR",
    });

    const currentPrice = await fetchLatestRate("BTC", "EUR", cdn);
    const value = portfolioValue(wallet, (code) => (code === "BTC" ? currentPrice : undefined));

    expect(value.total).toBeCloseTo(35000);
    expect(cdn).toHaveBeenCalledWith(histUrl);
    expect(cdn).toHaveBeenCalledWith(latestUrl);
  });

  test("a day with no rate returns null so the user can type the price manually", async () => {
    const cdn = fakeCdn({});
    await expect(fetchHistoricalRate("XAU", "EUR", "2010-01-01", cdn)).resolves.toBeNull();
  });

  test("a dropped connection returns null instead of throwing", async () => {
    const cdn = fakeCdn({ [`${API_LATEST_BASE}/usd.json`]: "network" });
    await expect(fetchLatestRate("USD", "RON", cdn)).resolves.toBeNull();
  });

  test("swapping EUR into USD uses the latest rate and leaves the total value consistent", async () => {
    const cdn = fakeCdn({
      [`${API_LATEST_BASE}/eur.json`]: { eur: { usd: 1.1 } },
    });
    const rate = await fetchLatestRate("EUR", "USD", cdn);

    let wallet = addLot(emptyWallet("EUR"), {
      code: "EUR",
      amount: 1000,
      date: "2026-05-01",
      unitCost: 1,
      costCurrency: "EUR",
    });
    wallet = swapLots(wallet, { fromCode: "EUR", fromAmount: 400, toCode: "USD", rate, date: "2026-06-01" });

    expect(holdings(wallet).EUR).toBeCloseTo(600);
    expect(holdings(wallet).USD).toBeCloseTo(440);

    const value = portfolioValue(wallet, (code) => (code === "USD" ? 1 / rate : undefined));
    expect(value.total).toBeCloseTo(1000);
    expect(value.missing).toEqual([]);
  });
});
