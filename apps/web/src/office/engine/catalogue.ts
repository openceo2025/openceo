import { CATALOGUE, WORLD } from "../data/index.ts";

/**
 * Looking things up in the 図鑑.
 *
 * Everything the company has — the agency that pays, the model somebody works
 * as, the machine in the corner — is a reference of the form
 * `category/provider/entry` into one catalogue. This is the only place that
 * knows how to follow one.
 */

export const CREATURE = 32;

export type Category = (typeof CATALOGUE.categories)[number];
export type Provider = Category["providers"][number];
export type Entry = Provider["entries"][number];

export interface Found {
  readonly category: Category;
  readonly provider: Provider;
  readonly entry: Entry;
}

/**
 * Every entry, flattened, in the order the catalogue lists them.
 *
 * This is both where a picture lives in `catalogue.png` and the order the page
 * turns in: left and right on an entry sheet step along this list, so they run
 * off the end of one provider and straight into the next.
 */
export const CATALOGUE_ORDER: readonly string[] = CATALOGUE.categories.flatMap(
  (category) =>
    category.providers.flatMap((provider) =>
      provider.entries.map(
        (entry) => `${category.id}/${provider.id}/${entry.id}`,
      ),
    ),
);

export const creatureAt = new Map(
  CATALOGUE_ORDER.map((reference, index) => [reference, index] as const),
);

/** Resolves a category/provider/entry reference into the catalogue. */
export function catalogueEntry(reference: string): Found | null {
  const [categoryId, providerId, entryId] = String(reference).split("/");
  const category = CATALOGUE.categories.find((one) => one.id === categoryId);
  const provider = category?.providers.find((one) => one.id === providerId);
  const entry = provider?.entries.find((one) => one.id === entryId);
  return entry && category && provider ? { category, provider, entry } : null;
}

/** The parameter axes a category uses. */
export const scalesFor = (
  category: Category,
): readonly { readonly id: string; readonly label: string }[] =>
  CATALOGUE.scales[category.scales as keyof typeof CATALOGUE.scales] ?? [];

export type Agency = (typeof WORLD.company.agencies)[number];

/** The agency an employment is paid through. */
export const agencyOf = (id: string): Agency | null =>
  WORLD.company.agencies.find((one) => one.id === id) ?? null;

/** What the company pays for one catalogue entry, if it holds that contract. */
export const contractFor = (
  reference: string,
): { readonly status: string; readonly credits: number } | null =>
  WORLD.company.equipment.find((one) => one.ref === reference) ??
  WORLD.company.agencies.find((one) => one.ref === reference) ??
  null;
