import type { ModelChoices } from "@openceo/integration-company";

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

// ------------------------------------------------------------ AIモデル

/**
 * The 図鑑's AIモデル, as the office last read them (ADR 0158).
 *
 * Not written in `data/catalogue.ts`: it is every agency's list exactly as its
 * model picker offers it, read from the bridge each time the 図鑑 is opened.
 * Absent where the office has no company to ask (the fixture, the overlay).
 */
export type ModelShelf =
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly agencies: readonly ModelChoices[] }
  | { readonly state: "failed"; readonly detail: string };

/** The category id the AIモデル are shown under. */
export const MODELS = "models";

/** A model's sheet: `models/<agency>/<model>`. A model id may hold a slash. */
export const modelReference = (agency: string, model: string): string =>
  `${MODELS}/${agency}/${model}`;

export interface ModelFound {
  readonly agency: ModelChoices;
  readonly option: ModelChoices["options"][number];
}

/** The model a sheet reference names, if the shelf lists it. */
export function modelAt(
  shelf: ModelShelf | undefined,
  reference: string,
): ModelFound | null {
  if (shelf?.state !== "ready" || !reference.startsWith(`${MODELS}/`)) {
    return null;
  }
  const rest = reference.slice(MODELS.length + 1);
  const cut = rest.indexOf("/");
  if (cut <= 0) return null;
  const agency = shelf.agencies.find(
    (one) => one.agency === rest.slice(0, cut),
  );
  const model = rest.slice(cut + 1);
  const option =
    model === ""
      ? undefined
      : agency?.options.find((one) => one.model === model);
  return agency && option ? { agency, option } : null;
}

/** The models an agency lists, without the "use the default" choice. */
export const modelsOf = (
  agency: ModelChoices,
): ModelChoices["options"][number][] =>
  agency.options.filter((one) => one.model !== "");

/** Every model sheet, in the order the agencies and their lists give them. */
export function modelOrder(shelf: ModelShelf | undefined): readonly string[] {
  if (shelf?.state !== "ready") return [];
  return shelf.agencies.flatMap((agency) =>
    modelsOf(agency).map((one) => modelReference(agency.agency, one.model)),
  );
}
