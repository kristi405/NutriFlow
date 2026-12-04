/**
 * Maps backend catalog JSON (ingredient/recipe/tag rows as returned by
 * /app/sync and /app/recipes|ingredients) onto the view-model shapes the UI
 * was originally built against for the local seed data (§ src/data/seed/*).
 * Keeping that shape stable meant every screen/hook downstream of these
 * adapters needed only an import swap, not a rewrite.
 *
 * Text fields (name, description, cook_time, steps) arrive already resolved
 * to the requested language by the server (?lang=), so they're used as-is.
 * Tags are different: the app's logic keys off stable ids like "breakfast" or
 * "gluten-free", which the localized `name` can't provide — `slugs` maps each
 * tag id to its slug (see catalogStore.tagSlugs).
 */

import { Image } from 'react-native';
import { toFileUrl, toThumbUrl } from './api';

const NUTRITION_KEY_MAP = {
  calories: 'calories',
  protein: 'protein',
  carbs: 'carbs',
  fat: 'fat',
  fiber: 'fiber',
  sugar: 'sugar',
  saturated_fat: 'saturatedFat',
  cholesterol: 'cholesterol',
  sodium: 'sodium',
  omega_3: 'omega3',
  omega_6: 'omega6',
  omega_9: 'omega9'
};

const VITAMIN_KEY_MAP = {
  vitamin_a: 'vitaminA',
  vitamin_b1: 'vitaminB1',
  vitamin_b2: 'vitaminB2',
  vitamin_b3: 'vitaminB3',
  vitamin_b5: 'vitaminB5',
  vitamin_b6: 'vitaminB6',
  vitamin_b7: 'vitaminB7',
  vitamin_b9: 'vitaminB9',
  vitamin_b12: 'vitaminB12',
  vitamin_c: 'vitaminC',
  vitamin_d: 'vitaminD',
  vitamin_e: 'vitaminE',
  vitamin_k: 'vitaminK'
};

const MINERAL_KEYS = ['calcium', 'iron', 'magnesium', 'phosphorus', 'potassium', 'zinc', 'copper', 'manganese', 'selenium', 'iodine'];

// The backend has no ingredient-category taxonomy (meat/fish/dairy/...) — that
// grouping only exists client-side (§ src/data/seed/ingredientCategories.js)
// for shopping-list grouping and ingredient-swap candidates. Every migrated
// ingredient gets the catch-all bucket; swap suggestions simply won't offer
// alternatives for them and the shopping list groups them under "Other".
const FALLBACK_INGREDIENT_CATEGORY_ID = 'other';

// Ownership flags shared by ingredients and recipes (see NUTRIFLOW_BACKEND
// API.md, «Пользовательские ингредиенты и рецепты»):
// - user_id null            → admin-created catalog row
// - own + is_public false   → the user's private row, editable
// - own + is_public true    → an admin published it to the shared catalog:
//                             same id, read-only from now on
export function ownershipOf(raw, currentUserId) {
  const isOwn = Boolean(raw.user_id) && raw.user_id === currentUserId;
  const isPublic = raw.is_public !== false;
  return { isOwn, isEditable: isOwn && !isPublic, isPublished: isOwn && isPublic };
}

function slugOf(tag, slugs) {
  return slugs?.[tag.id] ?? tag.name.toLowerCase();
}

export function adaptIngredient(raw, slugs, currentUserId) {
  const nutrition = {};
  for (const [dbKey, appKey] of Object.entries(NUTRITION_KEY_MAP)) {
    nutrition[appKey] = Number(raw[dbKey] ?? 0);
  }
  const vitamins = {};
  for (const [dbKey, appKey] of Object.entries(VITAMIN_KEY_MAP)) {
    vitamins[appKey] = Number(raw[dbKey] ?? 0);
  }
  const minerals = {};
  for (const key of MINERAL_KEYS) {
    minerals[key] = Number(raw[key] ?? 0);
  }
  // The DB has a single `sodium` column shared between the macro table and the
  // mineral table (see NUTRIFLOW_BACKEND's mapNutrients) — mirrored into both
  // here since the app reads it as nutrition.sodium, not minerals.sodium.
  minerals.sodium = nutrition.sodium;

  return {
    id: raw.id,
    name: raw.name,
    imageUrl: toFileUrl(raw.image_url),
    thumbUrl: toThumbUrl(raw.image_url),
    categoryId: FALLBACK_INGREDIENT_CATEGORY_ID,
    subcategoryId: undefined,
    // The unit this ingredient is normally measured in (g, piece, tbsp, ...).
    defaultUnit: raw.default_unit || 'g',
    gramsPerUnit: raw.grams_per_unit || {},
    per100g: { nutrition, vitamins, minerals },
    allergens: tagValuesByType(raw.tags, 'allergen', slugs),
    // food_group slugs ("meat", "vegetables", "side dish", ...) — decide which
    // ingredients can replace each other in a recipe (lib/ingredientSwap.js).
    foodGroups: tagValuesByType(raw.tags, 'food_group', slugs),
    // Kept alongside `allergens` (slugs, used by existing logic) with real
    // ids/localized names — the ingredients screen's tag filter needs those.
    tags: (raw.tags || []).map(({ id, name }) => ({ id, name })),
    // Raw file name (not the full URL) — what PUT /app/ingredients expects back.
    imageFilename: raw.image_url || undefined,
    // Products found by barcode are ingredients too (see «Товары по штрихкоду»):
    // kind 'product' vs 'basic', source 'catalog' | 'user' | 'openfoodfacts'.
    barcode: raw.barcode ?? null,
    kind: raw.kind ?? 'basic',
    source: raw.source ?? 'catalog',
    ...ownershipOf(raw, currentUserId)
  };
}

function tagValuesByType(tags, type, slugs) {
  return (tags || []).filter(tag => tag.type === type).map(tag => slugOf(tag, slugs));
}

// Steps arrive as one "1. Do this\n2. Do that" string — split back into the
// {order, instruction} rows the UI renders.
function parseSteps(stepsText) {
  if (!stepsText) return [];
  return stepsText
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map((line, index) => ({ order: index + 1, instruction: line.replace(/^\d+\.\s*/, '') }));
}

// cook_time is free text in the requested language ("10 minutes", "1 ч 10 мин")
// so the UI shows it verbatim (cookTimeText). The numeric value is only a
// best-effort guess for logic that needs minutes — it can't reliably parse
// every language's units.
function parseCookTimeMinutes(cookTimeText) {
  if (!cookTimeText) return 0;
  const hourMatch = cookTimeText.match(/(\d+)\s*h/i);
  const minuteMatch = cookTimeText.match(/(\d+)\s*m/i);
  if (hourMatch || minuteMatch) {
    return (hourMatch ? Number(hourMatch[1]) * 60 : 0) + (minuteMatch ? Number(minuteMatch[1]) : 0);
  }
  const plainMatch = cookTimeText.match(/(\d+)/);
  return plainMatch ? Number(plainMatch[1]) : 0;
}

export function adaptRecipe(raw, slugs, currentUserId) {
  const tags = raw.tags || [];
  const mealTypes = tagValuesByType(tags, 'meal_type', slugs);
  // Recipes are grouped on-screen by category tag, but not every recipe in
  // the admin panel gets one assigned (meal_type alone is common) — falling
  // back to the first meal type (they share almost the same slugs, e.g.
  // "breakfast"/"dinner") keeps such a recipe from silently vanishing from
  // every category view instead of just not getting a "Salad"-style label.
  const [categoryId = mealTypes[0]] = tagValuesByType(tags, 'category', slugs);

  return {
    id: raw.id,
    title: raw.name,
    description: raw.description,
    imageUrl: toFileUrl(raw.image_url),
    thumbUrl: toThumbUrl(raw.image_url),
    servings: raw.servings || 1,
    categoryId,
    mealTypes,
    dietaryTags: tagValuesByType(tags, 'dietary', slugs),
    allergens: tagValuesByType(tags, 'allergen', slugs),
    // No backend equivalent yet — undefined lets the UI's existing
    // `{recipe.difficulty && ...}` guards skip the badge instead of crashing.
    difficulty: undefined,
    rating: undefined,
    ratingCount: undefined,
    prepTimeMinutes: 0,
    cookTimeText: raw.cook_time || undefined,
    cookTimeMinutes: parseCookTimeMinutes(raw.cook_time),
    // "My recipe" in the UI = the user's own private recipe. Once published to
    // the catalog it behaves like any other catalog recipe (read-only).
    ...ownershipOf(raw, currentUserId),
    isUserRecipe: ownershipOf(raw, currentUserId).isEditable,
    imageFilename: raw.image_url || undefined,
    tagIds: tags.map(tag => tag.id),
    ingredients: (raw.ingredients || [])
      .map(line => ({ ingredientId: line.ingredient?.id, quantity: Number(line.quantity), unit: line.unit }))
      .filter(line => line.ingredientId),
    steps: parseSteps(raw.steps)
  };
}

const CATEGORY_IMAGES = {
  breakfast: Image.resolveAssetSource(require('../../assets/images/breakfast-category.png')).uri,
  lunch: Image.resolveAssetSource(require('../../assets/images/lunch-category.png')).uri,
  dinner: Image.resolveAssetSource(require('../../assets/images/dinner-category.png')).uri,
  salad: 'https://images.unsplash.com/photo-1498837167922-ddd27525d352?w=800',
  snack: Image.resolveAssetSource(require('../../assets/images/snack-category.png')).uri,
  fruits: 'https://images.unsplash.com/photo-1610832958506-aa56368176cf?w=800',
  fruit: 'https://images.unsplash.com/photo-1610832958506-aa56368176cf?w=800'
};
const DEFAULT_CATEGORY_IMAGE = 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=800';

// Recipe categories used to be a fixed seed array; now they're just the
// `category`-type tags, so a new one added from the admin panel shows up here
// automatically (with a generic fallback photo instead of a curated one). The
// id stays the language-independent slug; the label is the localized name.
export function adaptCategories(tags, slugs) {
  return (tags || [])
    .filter(tag => tag.type === 'category')
    .map(tag => {
      const slug = slugOf(tag, slugs);
      return { id: slug, name: tag.name, imageUrl: CATEGORY_IMAGES[slug] ?? DEFAULT_CATEGORY_IMAGE };
    });
}
