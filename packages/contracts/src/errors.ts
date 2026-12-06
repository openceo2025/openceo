/**
 * Contract failures are reported without depending on the domain package, so a
 * consumer can validate a payload before any business rule is loaded.
 */
export class ContractError extends Error {
  readonly code: string;
  readonly details: Readonly<Record<string, string>>;

  constructor(
    code: string,
    message: string,
    details: Readonly<Record<string, string>> = {},
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

export function isContractError(value: unknown): value is ContractError {
  return value instanceof ContractError;
}
