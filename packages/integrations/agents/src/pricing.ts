/**
 * The models this adapter is allowed to run, and what they cost.
 *
 * The rate card itself lives in `@openceo/domain` (ADR 0158), because the
 * office's 図鑑 reads the same prices and must not keep a second copy. A model
 * that is not on it cannot be selected here: an unpriced model is a run whose
 * ceiling nobody can enforce.
 */
export {
  MODEL_RATES,
  RATES_CHECKED,
  RATES_SOURCE,
  SUPPORTED_MODELS,
  costInCents,
  ratesFor,
} from "@openceo/domain";
export type { ModelRates } from "@openceo/domain";
