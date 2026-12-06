import assert from "node:assert/strict";
import test from "node:test";

import { qrSvg } from "./qr.ts";

/**
 * The QR code on the PC's screen (ADR 0057). The matrix is the library's;
 * fixed here is that the picture is a plain image of it: black squares on
 * white, square, with a quiet zone, and nothing that runs.
 */

test("a QR code is a square SVG of black squares on white, and nothing else", () => {
  const svg = qrSvg("https://192.168.0.12:3443/#pair=482913");
  const box = /viewBox="0 0 (\d+) (\d+)"/u.exec(svg);
  assert.ok(box);
  assert.equal(box[1], box[2]);
  // The smallest code is 21 modules, plus four on each side.
  assert.ok(Number(box[1]) >= 21 + 8, String(box[1]));
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/u);
  assert.match(svg, /fill="#fff"/u);
  assert.match(svg, /<path d="(?:M\d+ \d+h1v1h-1z)+" fill="#000"\/><\/svg>$/u);
  assert.equal(/script|href|on\w+=/iu.test(svg), false);
  assert.equal(svg.includes("482913"), false);
});

test("the same text always makes the same picture", () => {
  const text = "https://10.0.0.5:3443/#pair=000001";
  assert.equal(qrSvg(text), qrSvg(text));
  assert.notEqual(qrSvg(text), qrSvg("https://10.0.0.5:3443/#pair=000002"));
});
