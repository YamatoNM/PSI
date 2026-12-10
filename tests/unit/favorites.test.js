import { loadFavorites, saveFavorites, toggleFavorite } from "../../favorites.js";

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

describe("Unit — favorite currencies", () => {
  test("toggling adds then removes a favorite, and duplicates are stored once", () => {
    const storage = new MapStorage();

    toggleFavorite(storage, "jpy");
    expect(loadFavorites(storage)).toEqual(["JPY"]);

    toggleFavorite(storage, "JPY");
    expect(loadFavorites(storage)).toEqual([]);

    saveFavorites(storage, ["JPY", "jpy", "JPY"]);
    expect(loadFavorites(storage)).toEqual(["JPY"]);
  });
});
