import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "../errors.ts";
import { companyId } from "./identifier.ts";
import {
  DIGEST_ALGORITHMS,
  digest,
  digestAlgorithm,
  digestHex,
  digestOf,
  isDigest,
  sameDigest,
} from "./digest.ts";

const SHA256_HEX =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const SHA512_HEX =
  "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce" +
  "47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e";
const SHA256 = `sha256:${SHA256_HEX}`;

test("both supported algorithms are accepted at their exact hex length", () => {
  assert.deepEqual([...DIGEST_ALGORITHMS], ["sha256", "sha512"]);
  assert.equal(digest(SHA256), SHA256);
  assert.equal(digest(`sha512:${SHA512_HEX}`), `sha512:${SHA512_HEX}`);
});

test("hex case is canonicalised because base 16 carries no case information", () => {
  const upper = `sha256:${SHA256_HEX.toUpperCase()}`;

  assert.equal(digest(upper), SHA256);
  assert.equal(digest(upper), digest(SHA256));
  // The upper-case spelling is therefore not already canonical.
  assert.equal(isDigest(upper), false);
  assert.equal(isDigest(SHA256), true);
});

test("the algorithm name is not repaired", () => {
  for (const value of [
    `SHA256:${SHA256_HEX}`,
    `sha-256:${SHA256_HEX}`,
    `md5:${"a".repeat(32)}`,
    `sha1:${"a".repeat(40)}`,
  ]) {
    assert.throws(
      () => digest(value),
      DomainError,
      `expected ${value.slice(0, 12)} to be rejected`,
    );
  }
});

test("an unsupported algorithm is reported as such", () => {
  assert.throws(
    () => digest(`sha1:${"a".repeat(40)}`),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, "INVALID_DIGEST");
      assert.equal(error.details["reason"], "unsupported_algorithm");
      return true;
    },
  );
});

test("a truncated or padded hash is rejected rather than accepted as shorter", () => {
  for (const hex of [SHA256_HEX.slice(0, 32), `${SHA256_HEX}ab`, SHA512_HEX]) {
    assert.throws(
      () => digest(`sha256:${hex}`),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "wrong_hex_length_for_algorithm");
        return true;
      },
    );
  }
});

test("text that is not algorithm-prefixed hex is rejected", () => {
  for (const value of [
    SHA256_HEX,
    "sha256:",
    ":e3b0c442",
    "sha256:not-hex-at-all",
    `sha256:${"g".repeat(64)}`,
    `sha256:${SHA256_HEX}:extra`,
    "",
  ]) {
    assert.throws(
      () => digest(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "not_algorithm_prefixed_hex");
        return true;
      },
      `expected ${JSON.stringify(value.slice(0, 20))} to be rejected`,
    );
  }
});

test("a non-string is rejected instead of being coerced", () => {
  for (const value of [undefined, null, 0, {}, []]) {
    assert.throws(
      () => digest(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "not_a_string");
        return true;
      },
    );
  }
});

test("building from parts matches parsing the joined form", () => {
  assert.equal(digestOf("sha256", SHA256_HEX), SHA256);
  assert.equal(digestOf("sha256", SHA256_HEX.toUpperCase()), SHA256);
  assert.equal(digestOf("sha512", SHA512_HEX), digest(`sha512:${SHA512_HEX}`));
});

test("building from parts enforces the same algorithm and length rules", () => {
  assert.throws(
    () => digestOf("sha256", SHA512_HEX),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "wrong_hex_length_for_algorithm");
      return true;
    },
  );
  assert.throws(
    () => digestOf("sha256", "z".repeat(64)),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "not_hexadecimal");
      return true;
    },
  );
  assert.throws(
    () =>
      digestOf(
        "sha3" as unknown as (typeof DIGEST_ALGORITHMS)[number],
        SHA256_HEX,
      ),
    DomainError,
  );
  assert.throws(() => digestOf("sha256", 1234), DomainError);
});

test("the algorithm and the hex can be read back", () => {
  const value = digest(SHA256);

  assert.equal(digestAlgorithm(value), "sha256");
  assert.equal(digestHex(value), SHA256_HEX);
});

test("the same hex under different algorithms is not the same digest", () => {
  const shorter = digestOf("sha256", SHA256_HEX);
  const longer = digestOf("sha512", SHA512_HEX);

  assert.equal(sameDigest(shorter, shorter), true);
  assert.equal(sameDigest(shorter, longer), false);
  assert.equal(digestHex(shorter) === digestHex(longer), false);
});

test("a digest and an opaque identifier are not interchangeable", () => {
  const identifier = companyId("company-0001");

  // An identifier never satisfies the digest constructor, so a caller cannot
  // pass one where content is meant to be proven.
  assert.equal(isDigest(identifier), false);
  assert.throws(() => digest(identifier), DomainError);

  // The reverse is only prevented by the type system: the identifier character
  // set allows a colon and hex, so digest text is valid identifier text. The
  // brands are what keep the two apart, and this pins that so nobody relies on
  // a runtime check that does not exist.
  assert.doesNotThrow(() => companyId(SHA256));
});
