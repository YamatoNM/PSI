import { jest } from "@jest/globals";
import { API_HISTORICAL_BASE, API_LATEST_BASE, CURRENT_ISO_CURRENCIES } from "../../config.js";
import { convertCurrency } from "../../currency-utils.js";
import { fetchRatesWithFallback, readCachedRates } from "../../rate-cache.js";
import { filterCurrencyMap } from "../../currency-list.js";
import { DEFAULT_CODES, loadFavorites, toggleFavorite } from "../../favorites.js";
import { fetchHistoricalRate, fetchLatestRate } from "../../wallet-api.js";
import { addLot, emptyWallet, portfolioValue } from "../../wallet-logic.js";

class MapStorage {
  constructor() {
    this.values = new Map();
  }
  getItem(key) {
    return this.values.get(key) ?? null;
  }
  setItem(key, value) {
    this.values.set(key, String(value));
  }
}

const latestUrl = (base) => `${API_LATEST_BASE}/${base}.json`;

// Fake CDN: each URL maps to { status, body }, or { networkError } for a dropped connection.
function fakeCdn(routes) {
  return jest.fn(async (url) => {
    const route = routes[url];
    if (!route) throw new Error(`no route for ${url}`);
    if (route.networkError) throw new Error(route.networkError);
    const status = route.status ?? 200;
    return { ok: status < 400, status, json: async () => route.body };
  });
}

// Same contract script.js uses: fetchImpl(base) returns a Response-like object.
const fetchImplFor = (fetchFn) => (base) => fetchFn(latestUrl(base.toLowerCase()));

// The API returns lowercase keys; currency-utils.js looks up uppercase codes.
const upperKeys = (rates) =>
  rates && Object.fromEntries(Object.entries(rates).map(([k, v]) => [k.toUpperCase(), v]));

describe("Integration — rates, cache, currency list and wallet", () => {
  test("the URL built from config is requested and the fetched rates convert correctly", async () => {
    const storage = new MapStorage();
    const fetchFn = fakeCdn({
      [latestUrl("usd")]: { body: { date: "2026-12-09", usd: { usd: 1, eur: 0.92, gbp: 0.8, ron: 4.6 } } },
    });

    const result = await fetchRatesWithFallback({ base: "USD", fetchImpl: fetchImplFor(fetchFn), storage });

    expect(fetchFn).toHaveBeenCalledWith(latestUrl("usd"));
    expect(result).toMatchObject({ base: "USD", date: "2026-12-09", stale: false });
    expect(convertCurrency(100, "USD", "RON", upperKeys(result.rates))).toBe(460);
    expect(readCachedRates(storage, "USD")).toMatchObject({ date: "2026-12-09" });
  });

  test("offline, the cached rates give the same conversion as the last online fetch", async () => {
    const storage = new MapStorage();
    const online = await fetchRatesWithFallback({
      base: "USD",
      fetchImpl: fetchImplFor(fakeCdn({ [latestUrl("usd")]: { body: { date: "2026-12-08", usd: { usd: 1, eur: 0.92 } } } })),
      storage,
    });
    const onlineAmount = convertCurrency(250, "USD", "EUR", upperKeys(online.rates));

    const onOffline = jest.fn();
    const offline = await fetchRatesWithFallback({
      base: "USD",
      fetchImpl: fetchImplFor(fakeCdn({ [latestUrl("usd")]: { networkError: "Failed to fetch" } })),
      storage,
      onOffline,
    });

    expect(offline.stale).toBe(true);
    expect(onOffline).toHaveBeenCalledWith("2026-12-08");
    expect(convertCurrency(250, "USD", "EUR", upperKeys(offline.rates))).toBe(onlineAmount);
    expect(onlineAmount).toBe(230);
  });

  test("an HTTP error with no saved copy reports the error and conversion refuses to return NaN", async () => {
    const onError = jest.fn();
    const result = await fetchRatesWithFallback({
      base: "USD",
      fetchImpl: fetchImplFor(fakeCdn({ [latestUrl("usd")]: { status: 500, body: null } })),
      storage: new MapStorage(),
      onError,
    });

    expect(result.error).toContain("no saved copy");
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("no saved copy"));
    expect(() => convertCurrency(1, "USD", "EUR", upperKeys(result.rates))).toThrow("Missing exchange rate");
  });

  test("the currency list keeps active codes, defaults and stored favorites, and drops defunct and crypto codes", () => {
    const storage = new MapStorage();
    toggleFavorite(storage, "jpy");
    const masterList = { ITL: "Italian Lira", ROL: "Old Leu", EUR: "Euro", RON: "Romanian Leu", JPY: "Yen", XAU: "Gold", BTC: "Bitcoin" };

    const visible = filterCurrencyMap(masterList, CURRENT_ISO_CURRENCIES, [...DEFAULT_CODES, ...loadFavorites(storage)]);

    expect(Object.keys(visible)).toEqual(["EUR", "RON", "JPY", "XAU"]);
  });

  test("a wallet purchase priced from its day's rate is valued with today's rate", async () => {
    const day = "2026-06-15";
    const histUrl = `${API_HISTORICAL_BASE.replace("{date}", day)}/btc.json`;
    const cdn = jest.fn(async (url) => {
      const body = url === histUrl ? { btc: { eur: 60000 } } : url === latestUrl("btc") ? { btc: { eur: 70000 } } : null;
      if (!body) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => body };
    });

    const buyPrice = await fetchHistoricalRate("BTC", "EUR", day, cdn);
    const wallet = addLot(emptyWallet("EUR"), { code: "BTC", amount: 0.5, date: day, unitCost: buyPrice, costCurrency: "EUR" });
    const currentPrice = await fetchLatestRate("BTC", "EUR", cdn);
    const value = portfolioValue(wallet, (code) => (code === "BTC" ? currentPrice : undefined));

    expect(buyPrice).toBe(60000);
    expect(value.total).toBeCloseTo(35000);
    expect(cdn).toHaveBeenCalledWith(histUrl);
  });
});
