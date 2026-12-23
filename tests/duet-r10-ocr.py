"""Deterministic R10 box-layout tests; Python standard library, no OCR engine or network."""
import importlib.util
import unittest
from pathlib import Path
from types import SimpleNamespace


FILE = Path(__file__).resolve().parents[1] / "scripts" / "lib" / "duet-r10-ocr.py"
spec = importlib.util.spec_from_file_location("local_crop", FILE)
crop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(crop)
head = "Claude Duet クレジット"
amounts = "$12.34 / $500 USD 使用済み"
reset = "6月18日 12:00にリセット"


def boxes(*rows):
    return [SimpleNamespace(text=text, x=10, x1=400, cy=y*40+10, h=20)
            for y, text in enumerate(rows)]


class LayoutTest(unittest.TestCase):
    def test_exact_section(self):
        for lines in [(head, amounts), (head, reset, amounts), (head+"  "+reset, amounts)]:
            self.assertEqual(crop.extract(boxes(*lines)), {"used":1234, "limit":50000})
        self.assertEqual(crop.extract(boxes(head, "$0.00 / $0 USD 使用済み")), {"used":0, "limit":0})

    def test_no_repairs_guesses_or_other_sections(self):
        for lines in [(amounts,), (head,), (reset,amounts), (head,amounts,amounts),
                      ("通常の利用枠",amounts), (head,"24時間",amounts), (head, reset, reset, amounts),
                      (head, "4月31日 12:00にリセット", amounts),
                      (head, "6月18日 29:00にリセット", amounts),
                      (head, "7日後にリセット", amounts), (head+" Other",amounts),
                      (head, "$12,34 / $500 USD 使用済み"),(head, "$12.3O / $500 USD 使用済み"),
                      (head, "$12. 34 / $500 USD 使用済み"),(head, "$1 2.34 / $500 USD 使用済み"),
                      (head, "$12.34 / $50O USD 使用済み"), (head, "$12.34 / $500 EUR 使用済み"),
                      (head, "¥12.34 / $500 USD 使用済み"),(head, "$600 / $500 USD 使用済み")]:
            with self.subTest(lines=len(lines)):
                with self.assertRaises(ValueError):
                    crop.extract(boxes(*lines))


if __name__ == "__main__":
    unittest.main()
