import { runInAction } from 'mobx';
import { ApiError, apiRequest } from '@/lib/api';
import { formatQuantity } from '@/lib/ingredientUnits';
import { authStore } from '@/store/authStore';
import { localeStore } from '@/store/localeStore';
import { productsStore } from '@/store/productsStore';

/**
 * Products by barcode — GET /app/products/barcode/:code (see NUTRIFLOW_BACKEND
 * API.md, «Товары по штрихкоду»). Every product received is kept in
 * productsStore. Throws ApiError: status 0 = offline, 400 with code
 * INVALID_BARCODE, 404 = not found anywhere.
 */

const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

function token() {
  if (!authStore.token) throw new ApiError('Not signed in', 401);
  return authStore.token;
}

function lang() {
  return localeStore.language;
}

function prepareCache() {
  productsStore.useAccount(authStore.currentUser?.id ?? null);
}

/** Puts a product row (from the server) into the local cache and the recent list. */
export function rememberProduct(raw, { scanned = true } = {}) {
  runInAction(() => {
    prepareCache();
    productsStore.put(raw, lang());
    if (scanned) productsStore.markScanned(raw.id);
  });
}

export async function findProductByBarcode(code) {
  const raw = await apiRequest(`/app/products/barcode/${encodeURIComponent(code)}?lang=${lang()}`, { token: token() });
  rememberProduct(raw);
  return raw;
}

export function isInvalidBarcodeError(error) {
  return error instanceof ApiError && error.status === 400;
}

export function isProductNotFoundError(error) {
  return error instanceof ApiError && error.status === 404;
}

/**
 * Re-reads a cached product if it's older than a week or in another language.
 * Returns the fresh row, the cached one (offline / still fresh) or null when
 * the server says it's gone (404 — it is dropped from the cache).
 */
export async function refreshProduct(id) {
  prepareCache();
  const cached = productsStore.items[id];
  const fetched = productsStore.fetchedAt[id];
  const isFresh = cached && fetched && fetched.lang === lang() && Date.now() - new Date(fetched.at).getTime() < REFRESH_AFTER_MS;
  if (isFresh) return cached;
  try {
    const raw = await apiRequest(`/app/ingredients/${id}?lang=${lang()}`, { token: token() });
    runInAction(() => productsStore.put(raw, lang()));
    return raw;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      runInAction(() => productsStore.remove(id));
      return null;
    }
    return cached ?? null;
  }
}

/** Open Food Facts page of a product (ODbL attribution link). */
export function openFoodFactsUrl(barcode) {
  return `https://world.openfoodfacts.org/product/${barcode}`;
}

/**
 * Food log fields for a product picked on its card — a snack that carries its
 * own name and nutrition (label, manualCalories, profile): shared products
 * aren't in the synced catalog, so after a reinstall the entry must show
 * without looking the product up. `unitLabel` — formatUnit(t, unit) of the amount.
 */
export function productFoodLogFields({ ingredient, quantity, profile }, unitLabel) {
  return {
    label: `${ingredient.name} (${formatQuantity(quantity)} ${unitLabel})`,
    manualCalories: Math.round(profile.nutrition.calories),
    profile,
    productId: ingredient.id
  };
}
