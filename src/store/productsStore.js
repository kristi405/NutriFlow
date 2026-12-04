import { makeAutoObservable } from 'mobx';
import { persistStore } from './persist';

const MAX_RECENT = 30;

/**
 * Local cache of products found by barcode (ingredient rows with
 * kind = 'product', server shape — see NUTRIFLOW_BACKEND API.md, «Товары по
 * штрихкоду»).
 *
 * Shared products never come with the catalog sync (it would swell with every
 * scanned chocolate bar), so the app keeps each one it received here: for the
 * "recently scanned" list and so getIngredientById() still knows it (see
 * data/catalog.js). Rows are refreshed via GET /app/ingredients/:id when older
 * than a week (lib/products.js).
 *
 * A row may be the user's own private product, so the cache belongs to one
 * account: `userId` is checked before use and the cache cleared on a switch.
 */
class ProductsStore {
  // id → raw ingredient row
  items = {};
  // id → { at: ISO time it was fetched, lang }
  fetchedAt = {};
  // Most recently scanned first.
  recentIds = [];
  userId = null;
  hasHydrated = false;

  constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
    persistStore(this, 'nutriflow.products', ['items', 'fetchedAt', 'recentIds', 'userId']);
  }

  get recent() {
    return this.recentIds.map(id => this.items[id]).filter(Boolean);
  }

  /** Clears the cache if it was filled for another account. */
  useAccount(userId) {
    if (this.userId === userId) return;
    this.reset();
    this.userId = userId;
  }

  put(raw, lang) {
    if (!raw?.id) return;
    this.items = { ...this.items, [raw.id]: raw };
    this.fetchedAt = { ...this.fetchedAt, [raw.id]: { at: new Date().toISOString(), lang } };
  }

  markScanned(id) {
    this.recentIds = [id, ...this.recentIds.filter(recentId => recentId !== id)].slice(0, MAX_RECENT);
    // Rows that dropped out of the recent list are no longer needed for it;
    // keep them anyway — a recipe or the food log may still point at them.
  }

  remove(id) {
    const { [id]: _removed, ...items } = this.items;
    const { [id]: _removedAt, ...fetchedAt } = this.fetchedAt;
    this.items = items;
    this.fetchedAt = fetchedAt;
    this.recentIds = this.recentIds.filter(recentId => recentId !== id);
  }

  // Account deletion / account switch.
  reset() {
    this.items = {};
    this.fetchedAt = {};
    this.recentIds = [];
    this.userId = null;
  }
}

export const productsStore = new ProductsStore();
