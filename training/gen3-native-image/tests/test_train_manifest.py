from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from train_sd_turbo_lora import read_manifest


class ReadManifestTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.dataset = Path(self.temp.name)
        (self.dataset / "images").mkdir()
        (self.dataset / "images" / "sample.jpg").write_bytes(b"not-decoded-by-manifest-reader")

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_reads_valid_training_row(self) -> None:
        row = {"image_path": "images/sample.jpg", "caption": "A realistic photograph of a city."}
        (self.dataset / "train.jsonl").write_text(json.dumps(row), encoding="utf-8")
        result = read_manifest(self.dataset, "train")
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["caption"], row["caption"])
        self.assertEqual(Path(result[0]["image_path"]), (self.dataset / row["image_path"]).resolve())

    def test_rejects_path_traversal(self) -> None:
        outside = self.dataset.parent / "outside.jpg"
        outside.write_bytes(b"x")
        try:
            row = {"image_path": "../outside.jpg", "caption": "An image outside the dataset."}
            (self.dataset / "train.jsonl").write_text(json.dumps(row), encoding="utf-8")
            with self.assertRaises(SystemExit):
                read_manifest(self.dataset, "train")
        finally:
            outside.unlink(missing_ok=True)

    def test_rejects_missing_image(self) -> None:
        row = {"image_path": "images/missing.jpg", "caption": "A missing image."}
        (self.dataset / "train.jsonl").write_text(json.dumps(row), encoding="utf-8")
        with self.assertRaises(SystemExit):
            read_manifest(self.dataset, "train")

    def test_rejects_short_caption(self) -> None:
        row = {"image_path": "images/sample.jpg", "caption": "ok"}
        (self.dataset / "train.jsonl").write_text(json.dumps(row), encoding="utf-8")
        with self.assertRaises(SystemExit):
            read_manifest(self.dataset, "train")

    def test_requires_nonempty_train_split(self) -> None:
        (self.dataset / "train.jsonl").write_text("\n", encoding="utf-8")
        with self.assertRaises(SystemExit):
            read_manifest(self.dataset, "train")

    def test_validation_split_may_be_absent(self) -> None:
        self.assertEqual(read_manifest(self.dataset, "validation"), [])


if __name__ == "__main__":
    unittest.main()
