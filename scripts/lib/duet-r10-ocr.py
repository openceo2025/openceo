"""Read one previously supplied PNG with the standalone R10 Windows OCR. No screen capture."""
import base64
import io
import json
import os
from pathlib import Path
import re
import site
import sys
import stat
from calendar import monthrange

MAX_BYTES = 768 * 1024
MONEY = r"(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{2})?"
HEADING = "ClaudeDuetクレジット"
RESET = re.compile(r"([1-9]|1[0-2])月([1-9]|[12][0-9]|3[01])日(?:[01][0-9]|2[0-3]):[0-5][0-9]にリセット")


def reset_label(s):
    match = RESET.fullmatch(s)
    return bool(match and int(match[2]) <= monthrange(2000, int(match[1]))[1])


SPACE = r"[ \u3000]*"
AMOUNTS = re.compile(SPACE + r"\$" + SPACE + "(" + MONEY + ")" + SPACE + "/" + SPACE +
                     r"\$" + SPACE + "(" + MONEY + ")" + SPACE + "USD" + SPACE +
                     "使" + SPACE + "用" + SPACE + "済" + SPACE + "み" + SPACE)


def cents(value):
    integer, _, fraction = value.partition(".")
    return int(integer) * 100 + int(fraction or "00")


def extract(boxes):
    # Accept only a tight crop of this heading and its amount. Do not fish numbers
    # out of a whole tab or cross a line, fix lookalike characters or guess a decimal.
    if not 1 <= len(boxes) <= 128:
        raise ValueError()
    rows = []
    for box in sorted(boxes, key=lambda b: (b.cy, b.x)):
        if not rows or abs(box.cy - rows[-1][0].cy) > max(4, rows[-1][0].h * 0.55):
            rows.append([])
        rows[-1].append(box)
    def line(row):
        return "".join(b.text.replace(" ", "").replace("　", "")
                       for b in sorted(row, key=lambda b: b.x))
    text = [line(row) for row in rows]
    if len(text) == 3:
        valid = text[0] == HEADING and reset_label(text[1])
    elif len(text) == 2:
        valid = text[0] == HEADING or (text[0].startswith(HEADING) and reset_label(text[0][len(HEADING):]))
    else:
        valid = False
    if not valid:
        raise ValueError()
    fragments = sorted(rows[-1], key=lambda b: b.x)
    amount_row = fragments[0].text
    for previous, current in zip(fragments, fragments[1:]):
        if current.x - previous.x1 > max(3, min(previous.h, current.h) * 0.45):
            amount_row += " "
        amount_row += current.text
    match = AMOUNTS.fullmatch(amount_row)
    if not match:
        raise ValueError()
    used, limit = (cents(n) for n in match.groups())
    if used > limit:
        raise ValueError()
    return {"used": used, "limit": limit}


def fixture(kind):
    from PIL import Image, ImageDraw, ImageFont
    im = Image.new("RGB", (800, 248 if kind in ("mixed", "reset") else 170), "white")
    draw = ImageDraw.Draw(im)
    font = ImageFont.truetype(str(Path(os.environ["SystemRoot"]) / "Fonts" / "meiryo.ttc"), 20)
    rows = ["Claude Duet クレジット", "$12.34 / $500 USD 使用済み"]
    if kind == "reset":
        rows.insert(1, "6月18日 12:00にリセット")
    if kind == "inline":
        rows[0] += "　6月18日 12:00にリセット"
    if kind == "mixed":
        rows.append("$12.84 / $500 USD 使用済み")
    for index, line in enumerate(rows):
        draw.text((20, 4 + 80 * index), line, fill="black", font=font)
    return im


def main():
    if os.name != "nt" or len(sys.argv) != 3 or sys.argv[2] not in ("read", "sample", "fixture-good", "fixture-mixed", "fixture-reset", "fixture-inline"):
        return {"error": "ocr-unavailable"}
    root = Path(sys.argv[1]) / "src"
    if not root.is_absolute() or str(root).startswith("\\\\"):
        return {"error": "ocr-unavailable"}
    try:
        # -I -S -B: no automatic .pth, usercustomize, PYTHONPATH or bytecode writes.
        # Import R10 only from the operator's OpenCEO checkout selection, not an
        # identically named installed package. Pillow and WinRT are installed locally.
        from ctypes import windll
        if windll.kernel32.GetDriveTypeW(str(root.anchor)) != 3:
            raise ValueError()
        for part in (*reversed(root.parents), root, root / "r10", root / "r10" / "ocr"):
            if part.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                raise ValueError()
        src = root.resolve(strict=True)
        package = src / "r10"
        for path in (package / "__init__.py", package / "ocr" / "windows_ocr.py"):
            if path.resolve(strict=True) != path:
                raise ValueError()
        sys.path.insert(0, str(src))
        sys.path.extend(site.getsitepackages() + [site.getusersitepackages()])
        from r10.ocr import windows_ocr
        if Path(windows_ocr.__file__).resolve() != package / "ocr" / "windows_ocr.py":
            raise ValueError()
        from PIL import Image
        engine = windows_ocr.WindowsOcr(language="ja")
        if not engine.available()[0]:
            raise ValueError()
    except Exception:
        return {"error": "ocr-unavailable"}
    try:
        if sys.argv[2] == "sample":
            image = fixture("good")
            try:
                extract(engine.read(fixture("mixed")))
            except ValueError:
                pass
            else:
                return {"error": "mixed-crop-accepted"}
        elif sys.argv[2].startswith("fixture-"):
            buf = io.BytesIO()
            fixture(sys.argv[2].removeprefix("fixture-")).save(buf, format="PNG")
            return {"png": base64.b64encode(buf.getvalue()).decode("ascii")}
        else:
            raw = sys.stdin.buffer.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES or raw[:8] != b"\x89PNG\r\n\x1a\n":
                raise ValueError()
            image = Image.open(io.BytesIO(raw), formats=["PNG"])
            if not (32 <= image.width <= 1600 and 24 <= image.height <= 512 and
                    image.width * image.height <= 600000 and image.n_frames == 1):
                raise ValueError()
            image.load()
            image = image.convert("RGB")
        result = extract(engine.read(image))
        if sys.argv[2] == "sample" and result != {"used": 1234, "limit": 50000}:
            raise ValueError()
        return result
    except Exception:
        return {"error": "ocr-unreadable"}


if __name__ == "__main__":
    try:
        result = main()
    except Exception:
        result = {"error": "ocr-unavailable"}
    print(json.dumps(result, ensure_ascii=True))
