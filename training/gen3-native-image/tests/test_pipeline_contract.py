from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import train_sd_turbo_lora as trainer  # noqa: E402


class _CudaUnavailable:
    @staticmethod
    def is_available() -> bool:
        return False


class _CudaAvailable:
    @staticmethod
    def is_available() -> bool:
        return True

    @staticmethod
    def get_device_properties(_index: int):
        return SimpleNamespace(name="test-cuda", total_memory=10 * 1024**3)


class PipelineContractTests(unittest.TestCase):
    def test_trainer_refuses_cpu_without_torch_installed(self) -> None:
        fake_torch = SimpleNamespace(cuda=_CudaUnavailable())
        with self.assertRaisesRegex(SystemExit, "GPU CUDA obligatoire"):
            trainer.require_cuda(8, torch_module=fake_torch)

    def test_trainer_accepts_cuda_when_vram_threshold_is_met(self) -> None:
        fake_torch = SimpleNamespace(cuda=_CudaAvailable())
        loaded, gpu_name, vram = trainer.require_cuda(8, torch_module=fake_torch)
        self.assertIs(loaded, fake_torch)
        self.assertEqual(gpu_name, "test-cuda")
        self.assertEqual(vram, 10)

    def test_trainer_rejects_gpu_below_minimum_vram(self) -> None:
        fake_torch = SimpleNamespace(
            cuda=SimpleNamespace(
                is_available=lambda: True,
                get_device_properties=lambda _index: SimpleNamespace(
                    name="small-gpu", total_memory=4 * 1024**3
                ),
            )
        )
        with self.assertRaisesRegex(SystemExit, "VRAM insuffisante"):
            trainer.require_cuda(8, torch_module=fake_torch)

    def test_manifest_loads_valid_image_caption_pairs(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            dataset = Path(temp_dir)
            image = dataset / "images" / "photo.jpg"
            image.parent.mkdir(parents=True)
            image.write_bytes(b"test-image")
            (dataset / "train.jsonl").write_text(
                json.dumps({"image_path": "images/photo.jpg", "caption": "Photographie d'un paysage."}) + "\n",
                encoding="utf-8",
            )
            rows = trainer.read_manifest(dataset, "train")
            self.assertEqual(
                rows,
                [{"image_path": str(image.resolve()), "caption": "Photographie d'un paysage."}],
            )

    def test_manifest_rejects_path_traversal(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            dataset = root / "dataset"
            dataset.mkdir()
            (root / "outside.jpg").write_bytes(b"not-inside-dataset")
            (dataset / "train.jsonl").write_text(
                json.dumps({"image_path": "../outside.jpg", "caption": "Image hors dataset."}),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(SystemExit, "hors dataset"):
                trainer.read_manifest(dataset, "train")

    def test_manifest_requires_nonempty_train_split(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            dataset = Path(temp_dir)
            (dataset / "train.jsonl").write_text("\n", encoding="utf-8")
            with self.assertRaisesRegex(SystemExit, "aucun exemple valide"):
                trainer.read_manifest(dataset, "train")

    def test_validation_split_can_be_absent(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            self.assertEqual(trainer.read_manifest(Path(temp_dir), "validation"), [])


if __name__ == "__main__":
    unittest.main()
