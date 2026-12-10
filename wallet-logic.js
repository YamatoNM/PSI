// ============================================================
//  wallet-logic.js — pure portfolio logic (no DOM, no network).
//  A wallet is plain data:
//    { version, reference, lots: [...], sales: [...] }
//  lot   = one purchase: { id, code, amount, date, unitCost, costCurrency }
//  sale  = one sell or swap event (for history).
//  Every function returns a NEW wallet object; inputs are never mutated.
// ============================================================

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EPS = 1e-9;

export const normCode = (code) => String(code ?? "").trim().toUpperCase();

export function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function emptyWallet(reference = "EUR") {
  return { version: 1, reference: normCode(reference), lots: [], sales: [] };
}

function requirePositive(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${label} must be a positive number`);
  }
  return n;
}

function requireDate(value) {
  const s = String(value ?? "");
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) {
    throw new Error("Date must be in YYYY-MM-DD format");
  }
  return s;
}

function requireCode(value, label) {
  const code = normCode(value);
  if (!code) throw new Error(`${label} is required`);
  return code;
}

export function setReference(wallet, code) {
  return { ...wallet, reference: requireCode(code, "Reference currency") };
}

/** Add one purchase. Throws a readable Error if any field is invalid. */
export function addLot(wallet, { code, amount, date, unitCost, costCurrency }, id = newId()) {
  const lot = {
    id: String(id),
    code: requireCode(code, "Asset"),
    amount: requirePositive(amount, "Amount"),
    date: requireDate(date),
    unitCost: requirePositive(unitCost, "Unit price"),
    costCurrency: requireCode(costCurrency, "Price currency"),
  };
  return { ...wallet, lots: [...wallet.lots, lot] };
}

export function removeLot(wallet, id) {
  return { ...wallet, lots: wallet.lots.filter((lot) => lot.id !== String(id)) };
}

/** Total amount held per asset code, e.g. { EUR: 120, BTC: 0.5 }. */
export function holdings(wallet) {
  const totals = {};
  for (const lot of wallet.lots) {
    totals[lot.code] = (totals[lot.code] ?? 0) + lot.amount;
  }
  return totals;
}

/**
 * Remove `amount` of `code` from the wallet, oldest lots first (FIFO).
 * Throws if the wallet holds less than `amount`.
 */
function consume(wallet, code, amount) {
  const available = holdings(wallet)[code] ?? 0;
  if (amount > available + EPS) {
    throw new Error(`Not enough ${code}: you hold ${available}`);
  }

  const oldestFirst = wallet.lots
    .filter((lot) => lot.code === code)
    .sort((a, b) => a.date.localeCompare(b.date));

  let remaining = amount;
  const newAmounts = new Map();
  for (const lot of oldestFirst) {
    if (remaining <= EPS) break;
    const take = Math.min(lot.amount, remaining);
    newAmounts.set(lot.id, lot.amount - take);
    remaining -= take;
  }

  const lots = wallet.lots
    .map((lot) => (newAmounts.has(lot.id) ? { ...lot, amount: newAmounts.get(lot.id) } : lot))
    .filter((lot) => lot.amount > EPS);

  return { ...wallet, lots };
}

/**
 * Sell `amount` of `code` for `unitPrice` per unit, paid in `priceCurrency`.
 * The sale is recorded in history.
 */
export function sellLots(wallet, { code, amount, date, unitPrice, priceCurrency }) {
  const assetCode = requireCode(code, "Asset");
  const qty = requirePositive(amount, "Amount");
  const day = requireDate(date);
  const price = requirePositive(unitPrice, "Sale price");
  const currency = requireCode(priceCurrency, "Price currency");

  const next = consume(wallet, assetCode, qty);
  const sale = {
    id: newId(),
    type: "sell",
    date: day,
    code: assetCode,
    amount: qty,
    unitPrice: price,
    priceCurrency: currency,
    proceeds: qty * price,
  };
  return { ...next, sales: [...wallet.sales, sale] };
}

/**
 * Exchange `fromAmount` of `fromCode` into `toCode` at `rate`
 * (units of toCode per 1 fromCode). The received amount becomes a new lot
 * whose cost is expressed in fromCode.
 */
export function swapLots(wallet, { fromCode, fromAmount, toCode, rate, date }) {
  const from = requireCode(fromCode, "Source asset");
  const to = requireCode(toCode, "Target asset");
  if (from === to) throw new Error("Choose two different assets");
  const qty = requirePositive(fromAmount, "Amount");
  const r = requirePositive(rate, "Rate");
  const day = requireDate(date);

  const received = qty * r;
  const consumed = consume(wallet, from, qty);
  const lot = {
    id: newId(),
    code: to,
    amount: received,
    date: day,
    unitCost: 1 / r,
    costCurrency: from,
  };
  const sale = {
    id: newId(),
    type: "swap",
    date: day,
    code: from,
    amount: qty,
    toCode: to,
    toAmount: received,
    rate: r,
  };
  return {
    ...consumed,
    lots: [...consumed.lots, lot],
    sales: [...wallet.sales, sale],
  };
}

/**
 * Value the whole portfolio in the reference currency.
 * `priceOf(code)` must return the price of 1 unit of `code` in the reference
 * currency, or null/undefined when unknown.
 * Assets with no price are listed in `missing` and left out of `total`.
 */
export function portfolioValue(wallet, priceOf) {
  const perAsset = {};
  const missing = [];
  let total = 0;

  for (const [code, amount] of Object.entries(holdings(wallet))) {
    if (amount <= EPS) continue;
    if (code === wallet.reference) {
      perAsset[code] = amount;
    } else {
      const price = priceOf(code);
      if (typeof price !== "number" || !Number.isFinite(price)) {
        missing.push(code);
        continue;
      }
      perAsset[code] = amount * price;
    }
    total += perAsset[code];
  }

  return { total, perAsset, missing };
}

/** Serialize the wallet to a JSON string for download. */
export function exportWallet(wallet) {
  return JSON.stringify({ app: "currency-exchange-wallet", ...wallet }, null, 2);
}

/**
 * Parse and validate a JSON string produced by exportWallet.
 * Every lot is re-validated, so a hand-edited file cannot inject bad data.
 */
export function importWallet(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON");
  }
  if (!data || typeof data !== "object" || !Array.isArray(data.lots) || !Array.isArray(data.sales)) {
    throw new Error("The file is not a wallet export");
  }

  let wallet = emptyWallet(data.reference ?? "EUR");
  for (const lot of data.lots) {
    wallet = addLot(wallet, lot, String(lot.id ?? newId()));
  }
  const sales = data.sales.filter(
    (s) => s && (s.type === "sell" || s.type === "swap") && typeof s.date === "string"
  );
  return { ...wallet, sales };
}
