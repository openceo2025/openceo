import qrcode from "qrcode-generator";

/**
 * A QR code for the phone to read off the PC's screen (CO-002, ADR 0057).
 *
 * `qrcode-generator` makes the matrix; the picture is drawn here as one SVG
 * path of black squares on white, with the quiet zone the standard asks for,
 * so the page shows it as an image and never as markup.
 */
export function qrSvg(text: string): string {
  const code = qrcode(0, "M");
  code.addData(text, "Byte");
  code.make();
  const size = code.getModuleCount();
  const quiet = 4;
  const full = size + quiet * 2;
  let path = "";
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (code.isDark(row, col)) {
        path += `M${String(col + quiet)} ${String(row + quiet)}h1v1h-1z`;
      }
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(full)} ${String(full)}" shape-rendering="crispEdges">` +
    `<rect width="${String(full)}" height="${String(full)}" fill="#fff"/>` +
    `<path d="${path}" fill="#000"/></svg>`
  );
}
