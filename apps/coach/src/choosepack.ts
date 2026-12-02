/** C19: which pack the menu selects on load. Pure, so it can be tested without a browser. */

/** The pack selected when neither the URL nor the browser names a valid one. */
export const DEFAULT_PACK_ID = "ai-engineer";

/**
 * A valid `?pack=` wins, then a valid stored choice, then the default interview pack.
 * If the default is not in the menu, the first option is used ("" when the menu is empty).
 */
export function choosePack(
  queryValue: string | null,
  storedValue: string | null,
  optionIds: readonly string[],
): string {
  if (queryValue != null && optionIds.includes(queryValue)) return queryValue;
  if (storedValue != null && optionIds.includes(storedValue)) return storedValue;
  if (optionIds.includes(DEFAULT_PACK_ID)) return DEFAULT_PACK_ID;
  return optionIds[0] ?? "";
}
