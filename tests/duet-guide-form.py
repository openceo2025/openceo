"""Windows regression through the image selection callback's real image_file."""
import base64
import importlib.util
import os
import stat
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "local_guide", ROOT / "scripts" / "lib" / "duet-guide-form.py"
)
guide = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guide)
PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZisAAAAASUVORK5CYII="


@unittest.skipUnless(os.name == "nt", "Windows drive and Tcl path behavior")
class ImageFileTest(unittest.TestCase):
    def setUp(self):
        work = self.enterContext(tempfile.TemporaryDirectory(
            dir=ROOT, prefix="synthetic-guide-"
        ))
        self.directory = Path(work)
        self.image = self.directory / "合成.png"
        self.image.write_bytes(base64.b64decode(PNG))

    def test_tcl_normalized_file_is_same_as_conventional_file(self):
        # Tcl alone: no Tk window, file dialog or real screen.
        import tkinter
        normal = str(self.image)
        from_picker = str(tkinter.Tcl().call("file", "normalize", normal))
        self.assertEqual(normal[2], "\\")
        self.assertEqual(from_picker[2], "/")
        self.assertEqual(guide.image_file(normal)[0], PNG)
        self.assertEqual(guide.image_file(from_picker), guide.image_file(normal))

    def test_rejects_raw_aliases_before_even_constructing_a_path(self):
        normal = str(self.image)
        forward = self.image.as_posix()
        root = self.directory.as_posix()
        bad = [
            "//invalid.invalid/share/synthetic.png",
            r"\\invalid.invalid\share\synthetic.png",
            "\\\\?\\" + normal,
            "\\\\.\\" + normal,
            "//?/" + forward,
            normal[:2] + "relative.png",
            root + "/../" + self.directory.name + "/合成.png",
            root + "/./合成.png",
            root + "/.. /合成.png",
            root + "//合成.png",
            root + r"/folder\合成.png",
            root + "/synthetic.png:other.png",
            root + "/synthetic.png.",
            root + "/CON .png",
        ]
        with patch.object(guide, "Path", side_effect=AssertionError("first validate raw path")):
            for case, name in enumerate(bad):
                with self.subTest(case=case), self.assertRaises(ValueError):
                    guide.image_file(name)

    def test_rejects_remote_and_indeterminate_drive_before_file_io(self):
        drive_types = {"unknown": 0, "invalid-root": 1, "remote": 4}
        for kind, value in drive_types.items():
            for name in [str(self.image), self.image.as_posix()]:
                with (
                    self.subTest(kind=kind, separator=name[2]),
                    patch.object(guide.ctypes.windll.kernel32, "GetDriveTypeW", return_value=value),
                    patch.object(type(self.image), "lstat", side_effect=AssertionError("file I/O")),
                    self.assertRaisesRegex(ValueError, "^file$"),
                ):
                    guide.image_file(name)

    def test_rejects_hardlinks_and_enumerates_reparse_ancestors_before_child(self):
        alias = self.directory / "alias.png"
        os.link(self.image, alias)
        for file in [self.image, alias]:
            with self.assertRaisesRegex(ValueError, "^file$"):
                guide.image_file(file.as_posix())
        alias.unlink()
        real_lstat = type(self.image).lstat
        for flag in [stat.FILE_ATTRIBUTE_REPARSE_POINT, None]:
            def mock_stat(path):
                if path == self.directory:
                    return SimpleNamespace(st_file_attributes=flag)
                if path == self.image:
                    raise AssertionError("did not stop at ancestor")
                return real_lstat(path)
            with (
                self.subTest(attributes=flag),
                patch.object(type(self.image), "lstat", autospec=True, side_effect=mock_stat),
                self.assertRaisesRegex(ValueError, "^file$"),
            ):
                guide.image_file(self.image.as_posix())

    def test_rejects_old_future_missing_and_wrong_png_size_or_type(self):
        name = self.image.as_posix()
        for seconds in [-66, 66]:
            now = time.time() + seconds
            os.utime(self.image, (now, now))
            with self.assertRaisesRegex(ValueError, "^old$"):
                guide.image_file(name)
        for size in [23, 768 * 1024 + 1, 150]:
            self.image.write_bytes(b"x" * size)
            with self.assertRaisesRegex(ValueError, "^file$"):
                guide.image_file(name)
        self.image.unlink()
        with self.assertRaises(OSError):
            guide.image_file(name)



class GuideScopeTest(unittest.TestCase):
    def test_standalone_needs_official_independent_check_but_not_coding_or_gmail(self):
        display = {"gmail": False, "authorized": False, "displayOnly": True}
        title, acknowledgement, scope = guide.form_copy(display)
        self.assertIn("表示だけ", title)
        self.assertIn("登録したDuet本人", acknowledgement)
        self.assertIn("OCRとは別", acknowledgement)
        self.assertNotIn("コーディング", acknowledgement)
        self.assertIn("受理・拒否せず", scope)
        for field in ["gmail", "authorized"]:
            with self.assertRaises(ValueError):
                guide.form_copy({**display, field: True})
        _, request, _ = guide.form_copy({**display, "displayOnly": False})
        self.assertIn("対象内コーディング", request)

if __name__ == "__main__":
    unittest.main()
