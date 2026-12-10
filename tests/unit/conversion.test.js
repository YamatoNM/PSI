import { convertCurrency } from "../../currency-utils.js";

const rates = { USD: 1, EUR: 1.2345, GBP: 0.8 };

describe("Unit — currency conversion", () => {
  test("converts an amount and rounds the result to two decimals", () => {
    expect(convertCurrency(100, "USD", "EUR", rates)).toBe(123.45);
    expect(convertCurrency(10.01, "USD", "EUR", rates)).toBe(12.36);
  });

  test("rejects negative, non-numeric and unknown-currency input", () => {
    expect(() => convertCurrency(-1, "USD", "EUR", rates)).toThrow("Amount cannot be negative");
    expect(() => convertCurrency("abc", "USD", "EUR", rates)).toThrow("Amount must be a number");
    expect(() => convertCurrency(100, "USD", "CAD", rates)).toThrow("Missing exchange rate");
  });
});
