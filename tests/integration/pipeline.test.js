import { jest } from "@jest/globals";
import { API_LATEST_BASE, CURRENT_ISO_CURRENCIES } from "../../config.js";
import { convertCurrency } from "../../currency-utils.js";
import { fetchRatesWithFallback, readCachedRates } from "../../rate-cache.js";
import { filterCurrencyMap } from "../../currency-list.js";
import {
  DEFAULT_CODES,
  loadFavorites,
  toggleFavorite,
} from "../../favorites.js";
import { debounce } from "../../debounce.js";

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

// Fake CDN: each URL maps to a { status, body } response, or to a
// { networkError } that makes fetch reject like a dropped connection.
function fakeCdn(routes) {
  return jest.fn(async (url) => {
    const route = routes[url];
    if (!route) throw new Error(`no route for ${url}`);
    if (route.networkError) throw new Error(route.networkError);
    const status = route.status ?? 200;
    return {
      ok: status < 400,
      status,
      json: async () => route.body,
    };
  });
}

// Same contract script.js uses: rate-cache calls fetchImpl(base) and
// expects a Response-like object back.
const fetchImplFor = (fetchFn) => (base) => fetchFn(latestUrl(base.toLowerCase()));

// The API returns lowercase keys, but currency-utils.js looks up uppercase
// codes. This adapter bridges the two so the real fetched data can be used.
const upperKeys = (rates) =>
  rates && Object.fromEntries(Object.entries(rates).map(([k, v]) => [k.toUpperCase(), v]));

describe("Integration — rates pipeline (config → fetch → cache → conversion)", () => {
  test("requests the CDN URL built from config and converts with the fetched rates", async () => {
    const storage = new MapStorage();
    const fetchFn = fakeCdn({
      [latestUrl("usd")]: {
        body: { date: "2026-12-09", usd: { usd: 1, eur: 0.92, gbp: 0.8, ron: 4.6 } },
      },
    });

    const result = await fetchRatesWithFallback({
      base: "USD",
      fetchImpl: fetchImplFor(fetchFn),
      storage,
    });

    expect(fetchFn).toHaveBeenCalledWith(
      "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json"
    );
    expect(result).toMatchObject({ base: "USD", date: "2026-12-09", stale: false });
    expect(convertCurrency(100, "USD", "RON", upperKeys(result.rates))).toBe(460);
    expect(readCachedRates(storage, "USD")).toMatchObject({ date: "2026-12-09" });
  });

  test("offline conversion uses the last cached rates and gives the same amount as online", async () => {
    const storage = new MapStorage();
    const onlineFetch = fakeCdn({
      [latestUrl("usd")]: { body: { date: "2026-12-08", usd: { usd: 1, eur: 0.92 } } },
    });
    const online = await fetchRatesWithFallback({
      base: "USD",
      fetchImpl: fetchImplFor(onlineFetch),
      storage,
    });
    const onlineAmount = convertCurrency(250, "USD", "EUR", upperKeys(online.rates));

    const onOffline = jest.fn();
    const offlineFetch = fakeCdn({
      [latestUrl("usd")]: { networkError: "Failed to fetch" },
    });
    const offline = await fetchRatesWithFallback({
      base: "USD",
      fetchImpl: fetchImplFor(offlineFetch),
      storage,
      onOffline,
    });

    expect(offline.stale).toBe(true);
    expect(onOffline).toHaveBeenCalledWith("2026-12-08");
    expect(convertCurrency(250, "USD", "EUR", upperKeys(offline.rates))).toBe(onlineAmount);
    expect(onlineAmount).toBe(230);
  });

  test("HTTP error with no saved copy reports an error and conversion refuses to return NaN", async () => {
    const storage = new MapStorage();
    const onError = jest.fn();
    const fetchFn = fakeCdn({
      [latestUrl("usd")]: { status: 500, body: null },
    });

    const result = await fetchRatesWithFallback({
      base: "USD",
      fetchImpl: fetchImplFor(fetchFn),
      storage,
      onError,
    });

    expect(result.error).toContain("no saved copy");
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("no saved copy"));
    expect(() => convertCurrency(1, "USD", "EUR", upperKeys(result.rates))).toThrow(
      "Missing exchange rate for USD or EUR"
    );
  });

  test("currency dropdown list keeps active codes, defaults and stored favorites, and drops defunct ones", () => {
    const storage = new MapStorage();
    toggleFavorite(storage, "jpy");
    const masterList = {
      ITL: "Italian Lira",
      ROL: "Old Leu",
      EUR: "Euro",
      RON: "Romanian Leu",
      JPY: "Yen",
      XAU: "Gold",
      BTC: "Bitcoin",
    };

    const visible = filterCurrencyMap(masterList, CURRENT_ISO_CURRENCIES, [
      ...DEFAULT_CODES,
      ...loadFavorites(storage),
    ]);

    expect(Object.keys(visible)).toEqual(["EUR", "RON", "JPY", "XAU"]);
  });

  test("typing an amount quickly converts only the final value once the debounce delay passes", () => {
    jest.useFakeTimers();
    try {
      const rates = { USD: 1, EUR: 0.92 };
      const shown = [];
      const onAmountInput = debounce((raw) => {
        try {
          shown.push(convertCurrency(raw, "USD", "EUR", rates));
        } catch (error) {
          shown.push(error.message);
        }
      }, 300);

      onAmountInput("1");
      onAmountInput("10");
      onAmountInput("-5");
      jest.advanceTimersByTime(300);

      expect(shown).toEqual(["Amount cannot be negative"]);

      onAmountInput("100");
      jest.advanceTimersByTime(300);

      expect(shown).toEqual(["Amount cannot be negative", 92]);
    } finally {
      jest.useRealTimers();
    }
  });
});
