import assert from "node:assert/strict";
import { test } from "node:test";
import { Painter, newSheets } from "./draw.ts";

test("the coloured desktop draws every membership and retains the side-facing PC in either direction", () => {
  for (const east of [false, true]) {
    const calls: {
      x: number;
      y: number;
      w: number;
      h: number;
      colour: string;
    }[] = [];
    const ctx = {
      fillStyle: "",
      imageSmoothingEnabled: false,
      fillRect(x: number, y: number, w: number, h: number) {
        calls.push({ x, y, w, h, colour: this.fillStyle });
      },
    };
    // This recorder observes pixel operations only, not browser layout.
    const painter = new Painter(
      ctx as unknown as CanvasRenderingContext2D,
      newSheets(),
    );
    painter.teamDesk(16, 32, east, []);
    assert.equal(
      calls.length,
      0,
      "unassigned desks retain their original artwork",
    );
    painter.teamDesk(16, 32, east, ["#69b9ed", "#edac62"]);
    assert.deepEqual(calls.slice(0, 2), [
      { x: 17, y: 33, w: 14, h: 7, colour: "#69b9ed" },
      { x: 17, y: 40, w: 14, h: 7, colour: "#edac62" },
    ]);
    assert.ok(
      calls.some(
        (one) => one.x === 16 + (east ? 10 : 3) && one.colour === "#1b2b3a",
      ),
    );
    assert.ok(
      calls.some((one) => one.colour === "#3fd7a6"),
      "monitor screen remains visible",
    );
  }
});
