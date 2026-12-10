import { jest } from "@jest/globals";
import { debounce } from "../../debounce.js";

describe("Unit — debounce", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test("rapid calls run the function once, with the latest argument", () => {
    const fn = jest.fn();
    const debounced = debounce(fn, 300);

    debounced("1");
    debounced("12");
    debounced("123");
    jest.advanceTimersByTime(299);
    expect(fn).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith("123");
  });
});
