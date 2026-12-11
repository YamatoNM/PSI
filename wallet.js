// ============================================================
//  wallet.js — UI for the investment wallet page.
//  All calculations live in wallet-logic.js; all rates come from
//  wallet-api.js. This file only wires the DOM to those modules.
// ============================================================
import { CURRENT_ISO_CURRENCIES, CRYPTO_CODES } from "./config.js";
import {
  emptyWallet,
  addLot,
  removeLot,
  holdings,
  sellLots,
  swapLots,
  setReference,
  portfolioValue,
  exportWallet,
  importWallet,
} from "./wallet-logic.js";
import { fetchLatestRate, fetchHistoricalRate } from "./wallet-api.js";

const STORAGE_KEY = "cc:wallet";
const DEFAULT_REFERENCE = "EUR";
const METALS = ["xau", "xag", "xpt", "xpd"];
const FIAT = CURRENT_ISO_CURRENCIES.filter((c) => !METALS.includes(c));

// Major currencies get their own group; the rest of the fiat list is "Alte valute".
const BASE_CURRENCIES = ["usd", "eur", "gbp", "ron", "chf", "jpy", "cad", "aud"];

// Asset categories, in display order. Used by the dropdowns and the holdings table.
const CATEGORIES = [
  ["Valute de bază", BASE_CURRENCIES],
  ["Alte valute", FIAT.filter((c) => !BASE_CURRENCIES.includes(c))],
  ["Metale prețioase", METALS],
  ["Cripto", CRYPTO_CODES],
];

/** Category label for an asset code, e.g. "usd" -> "Valute de bază". */
function categoryOf(code) {
  const c = String(code).toLowerCase();
  const found = CATEGORIES.find(([, codes]) => codes.includes(c));
  return found ? found[0] : "Alte valute";
}

const categoryRank = (code) =>
  CATEGORIES.findIndex(([, codes]) => codes.includes(String(code).toLowerCase()));

const $ = (id) => document.getElementById(id);
const up = (code) => String(code).toUpperCase();

const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

const fmtMoney = (n, code) =>
  `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${up(code)}`;
const fmtAmount = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 8 });
const fmtRate = (n) => String(Number(n.toPrecision(8)));
const today = () => new Date().toLocaleDateString("sv");

// ---------- state ----------

let wallet = loadWallet();

// Latest rates for the held assets, expressed in the reference currency.
// `ref` says which reference the rates belong to; they are dropped when it changes.
let rateState = { ref: null, rates: new Map(), token: 0, loading: false };

// Buy-form price tracking: once the user types a price, auto-fill stops.
let buyPriceEdited = false;
let buyPriceToken = 0;

// Sell/swap panel state.
let action = null; // { type: "sell" | "swap", code }

function loadWallet() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return importWallet(raw);
  } catch {
    // Corrupt or unreadable data: start with an empty wallet instead of crashing.
  }
  return emptyWallet(DEFAULT_REFERENCE);
}

function saveWallet() {
  try {
    localStorage.setItem(STORAGE_KEY, exportWallet(wallet));
  } catch {
    setStatus("Nu am putut salva datele în browser (spațiu insuficient sau blocat).", true);
  }
}

function setStatus(message, isError = false) {
  const el = $("status");
  el.textContent = message;
  el.classList.toggle("error", isError);
}

function priceFor(code) {
  return rateState.ref === wallet.reference ? rateState.rates.get(code) : undefined;
}

/** Apply a new wallet state, persist it, and redraw. */
function commit(next, message) {
  wallet = next;
  saveWallet();
  renderAll();
  refreshRates();
  if (message) setStatus(message);
}

// ---------- dropdowns ----------

function optionTag(code, selected) {
  const c = up(code);
  return `<option value="${c}"${c === selected ? " selected" : ""}>${c}</option>`;
}

function fillGroupedSelect(select, selected, exclude = null) {
  select.innerHTML = CATEGORIES.map(([label, codes]) => {
    const options = codes
      .filter((code) => up(code) !== exclude)
      .map((code) => optionTag(code, selected))
      .join("");
    return `<optgroup label="${label}">${options}</optgroup>`;
  }).join("");
}

function fillFlatSelect(select, codes, selected) {
  select.innerHTML = codes.map((code) => optionTag(code, selected)).join("");
}

// ---------- rendering ----------

function renderAll() {
  renderSummary();
  renderHoldings();
  renderLots();
  renderSales();
}

function renderSummary() {
  const ref = wallet.reference;
  const totalEl = $("total");
  const warn = $("price-warn");

  if (rateState.loading) {
    totalEl.textContent = "…";
    warn.hidden = true;
    return;
  }

  const value = portfolioValue(wallet, priceFor);
  totalEl.textContent = fmtMoney(value.total, ref);

  if (value.missing.length) {
    warn.hidden = false;
    warn.textContent =
      `Nu am găsit curs pentru: ${value.missing.join(", ")}. ` +
      `Acestea nu sunt incluse în total.`;
  } else {
    warn.hidden = true;
    warn.textContent = "";
  }
}

function renderHoldings() {
  const ref = wallet.reference;
  const totals = holdings(wallet);
  const codes = Object.keys(totals).sort(
    (a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b)
  );

  $("holdings-empty").hidden = codes.length > 0;
  $("holdings").innerHTML = codes
    .map((code) => {
      const amount = totals[code];
      let valueText = "—";
      if (code === ref) valueText = fmtMoney(amount, ref);
      else if (priceFor(code) !== undefined) valueText = fmtMoney(amount * priceFor(code), ref);
      const c = esc(code);
      return `<tr>
        <td>${c}</td>
        <td>${esc(categoryOf(code))}</td>
        <td class="num">${fmtAmount(amount)}</td>
        <td class="num">${valueText}</td>
        <td class="num">
          <button type="button" class="btn small" data-act="sell" data-code="${c}">Vinde</button>
          <button type="button" class="btn small" data-act="swap" data-code="${c}">Schimbă</button>
        </td>
      </tr>`;
    })
    .join("");
}

function renderLots() {
  const lots = [...wallet.lots].sort((a, b) => b.date.localeCompare(a.date));
  $("lots").innerHTML = lots
    .map(
      (lot) => `<tr>
        <td>${esc(lot.date)}</td>
        <td>${esc(lot.code)}</td>
        <td class="num">${fmtAmount(lot.amount)}</td>
        <td class="num">${fmtMoney(lot.unitCost, lot.costCurrency)}</td>
        <td class="num">${fmtMoney(lot.amount * lot.unitCost, lot.costCurrency)}</td>
        <td class="num"><button type="button" class="btn small danger" data-del="${esc(lot.id)}">Șterge</button></td>
      </tr>`
    )
    .join("");
}

function renderSales() {
  const sales = [...wallet.sales].sort((a, b) => b.date.localeCompare(a.date));
  $("sales-empty").hidden = sales.length > 0;
  $("sales").innerHTML = sales
    .map((s) => {
      if (s.type === "swap") {
        return `<tr>
          <td>${esc(s.date)}</td>
          <td>Schimb</td>
          <td>${fmtAmount(s.amount)} ${esc(s.code)} → ${fmtAmount(s.toAmount)} ${esc(s.toCode)} (curs ${fmtRate(s.rate)})</td>
        </tr>`;
      }
      return `<tr>
        <td>${esc(s.date)}</td>
        <td>Vânzare</td>
        <td>${fmtAmount(s.amount)} ${esc(s.code)} la ${fmtRate(s.unitPrice)} ${esc(s.priceCurrency)} = ${fmtMoney(s.proceeds, s.priceCurrency)}</td>
      </tr>`;
    })
    .join("");
}

// ---------- live rates ----------

/** Fetch the current price of every held asset in the reference currency. */
async function refreshRates() {
  const ref = wallet.reference;
  const token = ++rateState.token;
  const codes = Object.keys(holdings(wallet)).filter((code) => code !== ref);

  if (rateState.ref !== ref) rateState = { ref, rates: new Map(), token, loading: false };
  rateState.token = token;
  rateState.loading = codes.length > 0;
  renderAll();

  await Promise.all(
    codes.map(async (code) => {
      const rate = await fetchLatestRate(code, ref);
      if (token === rateState.token && rate !== null) rateState.rates.set(code, rate);
    })
  );

  if (token === rateState.token) {
    rateState.loading = false;
    renderAll();
  }
}

// ---------- buy form ----------

/** Pre-fill the buy price from the historical rate for the chosen day. */
async function autoFillBuyPrice() {
  if (buyPriceEdited) return;
  const asset = $("buy-asset").value;
  const currency = $("buy-cost-currency").value;
  const date = $("buy-date").value;
  const hint = $("buy-price-hint");
  const priceInput = $("buy-price");
  if (!asset || !currency || !date) return;

  const token = ++buyPriceToken;
  hint.textContent = "Caut cursul pentru această zi…";
  let rate = asset === currency ? 1 : await fetchHistoricalRate(asset, currency, date);
  let usedLatest = false;

  // Today's rate is not always published yet: fall back to the latest available one.
  if (rate === null && asset !== currency && date === today()) {
    rate = await fetchLatestRate(asset, currency);
    usedLatest = rate !== null;
  }
  if (token !== buyPriceToken || buyPriceEdited) return;

  if (rate === null) {
    priceInput.value = "";
    hint.textContent = "Nu am curs pentru această dată. Introdu prețul manual.";
  } else {
    priceInput.value = fmtRate(rate);
    hint.textContent = usedLatest
      ? `Cursul de azi nu e disponibil încă. Am folosit ultimul curs disponibil: 1 ${up(asset)} = ${fmtRate(rate)} ${up(currency)}. Îl poți modifica.`
      : `Curs din ${date}: 1 ${up(asset)} = ${fmtRate(rate)} ${up(currency)}. Îl poți modifica.`;
  }
}

function resetBuyPriceAuto() {
  buyPriceEdited = false;
  autoFillBuyPrice();
}

// ---------- sell / swap panel ----------

async function openAction(type, code) {
  action = { type, code };
  const form = $("action-form");
  const isSwap = type === "swap";
  const ref = wallet.reference;

  $("action-title").textContent = isSwap ? `Schimbă ${code} în altă valută` : `Vinde ${code}`;
  $("action-amount").value = "";
  $("action-amount").max = String(holdings(wallet)[code] ?? "");
  $("action-date").value = today();
  $("action-target-field").hidden = !isSwap;
  $("action-price").value = "";
  $("action-price-label").textContent = isSwap
    ? `Câte ${code} primești pentru 1 ${code}`
    : `Preț unitar în ${ref}`;

  if (isSwap) fillGroupedSelect($("action-target"), null, code);
  form.hidden = false;
  form.scrollIntoView?.({ behavior: "smooth", block: "nearest" });

  // Pre-fill with the current rate; the user can still change it.
  const target = isSwap ? $("action-target").value : ref;
  const rate = await fetchLatestRate(code, target);
  if (action && action.code === code && action.type === type && rate !== null) {
    $("action-price").value = fmtRate(rate);
  }
}

function closeAction() {
  action = null;
  $("action-form").hidden = true;
}

// ---------- events ----------

function wireEvents() {
  $("ref").addEventListener("change", () => {
    wallet = setReference(wallet, $("ref").value);
    saveWallet();
    closeAction();
    renderAll();
    refreshRates();
    setStatus(`Valuta de referință: ${wallet.reference}.`);
  });

  $("holdings").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-act]");
    if (btn) openAction(btn.dataset.act, btn.dataset.code);
  });

  $("action-cancel").addEventListener("click", closeAction);

  $("action-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!action) return;
    const amount = $("action-amount").value;
    const date = $("action-date").value;
    const price = $("action-price").value;
    try {
      if (action.type === "sell") {
        const next = sellLots(wallet, {
          code: action.code,
          amount,
          date,
          unitPrice: price,
          priceCurrency: wallet.reference,
        });
        commit(next, `Ai vândut ${amount} ${action.code}.`);
      } else {
        const target = $("action-target").value;
        const next = swapLots(wallet, {
          fromCode: action.code,
          fromAmount: amount,
          toCode: target,
          rate: price,
          date,
        });
        commit(next, `Ai schimbat ${action.code} în ${target}.`);
      }
      closeAction();
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  $("buy-asset").addEventListener("change", resetBuyPriceAuto);
  $("buy-cost-currency").addEventListener("change", resetBuyPriceAuto);
  $("buy-date").addEventListener("change", resetBuyPriceAuto);
  $("buy-price").addEventListener("input", () => {
    buyPriceEdited = true;
  });

  $("buy-form").addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const next = addLot(wallet, {
        code: $("buy-asset").value,
        amount: $("buy-amount").value,
        date: $("buy-date").value,
        unitCost: $("buy-price").value,
        costCurrency: $("buy-cost-currency").value,
      });
      commit(next, `Achiziție adăugată: ${$("buy-amount").value} ${$("buy-asset").value}.`);
      $("buy-amount").value = "";
      buyPriceEdited = false;
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  $("lots").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-del]");
    if (!btn) return;
    commit(removeLot(wallet, btn.dataset.del), "Achiziție ștearsă.");
  });

  $("export").addEventListener("click", () => {
    const blob = new Blob([exportWallet(wallet)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `portofel-${today()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatus("Fișierul JSON a fost descărcat.");
  });

  $("import").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const imported = importWallet(await file.text());
      if (!confirm("Importul înlocuiește portofelul curent. Continui?")) return;
      wallet = imported;
      saveWallet();
      closeAction();
      $("ref").value = wallet.reference;
      renderAll();
      refreshRates();
      setStatus("Portofel importat.");
    } catch (err) {
      setStatus(`Import eșuat: ${err.message}`, true);
    }
  });
}

// ---------- init ----------

function init() {
  fillFlatSelect($("ref"), FIAT, wallet.reference);
  fillGroupedSelect($("buy-asset"), "USD");
  fillFlatSelect($("buy-cost-currency"), FIAT, wallet.reference);
  $("buy-date").value = today();
  $("buy-date").max = today();
  $("action-date").max = today();

  wireEvents();
  renderAll();
  refreshRates();
  autoFillBuyPrice();
}

init();
