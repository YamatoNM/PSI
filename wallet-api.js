// ============================================================
//  wallet-api.js — exchange-rate lookups for the wallet.
//  Uses the endpoints in config.js. Returns null (never throws) when a
//  rate is unavailable, so the UI can ask for a manual price instead.
// ============================================================
import { API_LATEST_BASE, API_HISTORICAL_BASE } from "./config.js";

const lower = (code) => String(code).toLowerCase();

async function readRate(url, from, to, fetchImpl) {
  try {
    const response = await fetchImpl(url);
    if (!response.ok) return null;
    const data = await response.json();
    const rate = data?.[lower(from)]?.[lower(to)];
    return typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? rate : null;
  } catch {
    return null;
  }
}

/** Units of `to` for 1 unit of `from`, using the latest rates. */
export function fetchLatestRate(from, to, fetchImpl = (u) => fetch(u)) {
  return readRate(`${API_LATEST_BASE}/${lower(from)}.json`, from, to, fetchImpl);
}

/** Units of `to` for 1 unit of `from` on a given YYYY-MM-DD day. */
export function fetchHistoricalRate(from, to, date, fetchImpl = (u) => fetch(u)) {
  const base = API_HISTORICAL_BASE.replace("{date}", date);
  return readRate(`${base}/${lower(from)}.json`, from, to, fetchImpl);
}
