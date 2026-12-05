import { gt } from "@/utils/generatedCopy";

// R3-5-05: the feeding forms (and smart entry, utils/smartEntry/save.js) store the stock meal names in
// English ("Breakfast", "Dinner", …), so a Spanish owner saw "Breakfast" on the form, on Today and in the
// "Time for breakfast" notification. A stock name is shown in the app language; a name the owner typed
// is shown as typed.
const STOCK = { meal: "Meal", breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" };
const KEY_BY_NAME = Object.fromEntries(Object.entries(STOCK).map(([key, en]) => [en.toLowerCase(), key]));

export function stockMealKey(name) {
  if (typeof name !== "string") return null;
  return KEY_BY_NAME[name.trim().toLowerCase()] ?? null;
}

// translate(key, englishFallback) → string. Defaults to gt (generation time, outside React).
export function displayMealName(name, translate = gt) {
  const key = stockMealKey(name);
  return key ? translate(`generatedUi.meal.stock.${key}`, STOCK[key]) : name;
}
