import { DomainError } from "../errors.ts";

/**
 * Supported content hash algorithms and the exact hex length each produces.
 *
 * The length is part of the contract rather than a derived detail: a truncated
 * hash still looks like valid hex, and an artifact identified by a truncated
 * digest would be far easier to collide than the algorithm name suggests.
 */
const HEX_LENGTH_BY_ALGORITHM = {
  sha256: 64,
  sha512: 128,
} as const;

export const DIGEST_ALGORITHMS = Object.keys(
  HEX_LENGTH_BY_ALGORITHM,
) as readonly DigestAlgorithm[];

export type DigestAlgorithm = keyof typeof HEX_LENGTH_BY_ALGORITHM;

const HEX_PATTERN = /^[0-9a-f]+$/;
const DIGEST_PATTERN = /^([a-z0-9]+):([0-9a-fA-F]+)$/;

declare const digestBrand: unique symbol;

/**
 * A content digest written as `algorithm:lowercase-hex`, for example
 * `sha256:e3b0c442...`.
 *
 * The algorithm travels with the value on purpose. A bare hex string forces
 * every consumer to guess which function produced it, and provenance checks
 * (INV-014) have to state what was hashed and how, not only the result.
 *
 * A digest is deliberately not an opaque identifier: identifiers name a thing,
 * digests describe content. Confusing the two would let a caller look up an
 * artifact by a value that never proves what the artifact contains.
 */
export type Digest = string & {
  readonly [digestBrand]: "digest";
};

function reject(reason: string): never {
  throw new DomainError("INVALID_DIGEST", "A content digest is invalid.", {
    // The rejected text is not echoed. Digests arrive from build output and
    // untrusted metadata, and the shape is enough to locate the producer.
    details: { reason },
  });
}

function assertKnownAlgorithm(value: string): asserts value is DigestAlgorithm {
  if (!Object.hasOwn(HEX_LENGTH_BY_ALGORITHM, value)) {
    reject("unsupported_algorithm");
  }
}

/**
 * Validates a digest and returns its canonical spelling.
 *
 * Hex is lowercased because letter case carries no information in base 16,
 * while digests are compared byte for byte in approval fingerprints and
 * artifact lookups. Two spellings of one hash must not both exist inside the
 * system. The algorithm name is not repaired: an unexpected one is a producer
 * mistake, not a formatting variation.
 */
export function digest(value: unknown): Digest {
  if (typeof value !== "string") {
    reject("not_a_string");
  }
  const match = DIGEST_PATTERN.exec(value);
  if (match === null) {
    reject("not_algorithm_prefixed_hex");
  }
  const algorithm = match[1] as string;
  const hex = (match[2] as string).toLowerCase();
  assertKnownAlgorithm(algorithm);
  if (hex.length !== HEX_LENGTH_BY_ALGORITHM[algorithm]) {
    reject("wrong_hex_length_for_algorithm");
  }
  return `${algorithm}:${hex}` as Digest;
}

/**
 * Builds a digest from an algorithm and raw hex. This is the intended bridge
 * from a hashing adapter: the domain never hashes anything itself, because
 * hashing belongs to the impure edge that reads bytes.
 */
export function digestOf(algorithm: DigestAlgorithm, hex: unknown): Digest {
  assertKnownAlgorithm(algorithm);
  if (typeof hex !== "string") {
    reject("not_a_string");
  }
  const normalised = hex.toLowerCase();
  if (!HEX_PATTERN.test(normalised)) {
    reject("not_hexadecimal");
  }
  if (normalised.length !== HEX_LENGTH_BY_ALGORITHM[algorithm]) {
    reject("wrong_hex_length_for_algorithm");
  }
  return `${algorithm}:${normalised}` as Digest;
}

export function isDigest(value: unknown): value is Digest {
  if (typeof value !== "string") {
    return false;
  }
  try {
    return digest(value) === value;
  } catch {
    return false;
  }
}

export function digestAlgorithm(value: Digest): DigestAlgorithm {
  return value.slice(0, value.indexOf(":")) as DigestAlgorithm;
}

export function digestHex(value: Digest): string {
  return value.slice(value.indexOf(":") + 1);
}

/**
 * Compares two digests. Digests of different algorithms are never equal even if
 * one is a prefix of the other, because the pair `algorithm` and `hex` is the
 * identity, not the hex alone.
 */
export function sameDigest(left: Digest, right: Digest): boolean {
  return left === right;
}
