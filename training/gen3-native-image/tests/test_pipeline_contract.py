from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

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


def test_trainer_refuses_cpu_even_without_torch_installed() -> None:
    fake_torch = SimpleNamespace(cuda=_CudaUnavailable())
    with pytest.raises(SystemExit, match="GPU CUDA obligatoire"):
        trainer.require_cuda(8, torch_module=fake_torch)


def test_trainer_accepts_cuda_only_when_vram_threshold_is_met() -> None:
    fake_torch = SimpleNamespace(cuda=_CudaAvailable())
    loaded, gpu_name, vram = trainer.require_cuda(8, torch_module=fake_torch)
    assert loaded is fake_torch
    assert gpu_name == "test-cuda"
    assert vram == 10


def test_trainer_rejects_gpu_below_minimum_vram() -> None:
    fake_torch = SimpleNamespace(
        cuda=SimpleNamespace(
            is_available=lambda: True,
            get_device_properties=lambda _index: SimpleNamespace(
                name="small-gpu", total_memory=4 * 1024**3
            ),
        )
    )
    with pytest.raises(SystemExit, match="VRAM insuffisante"):
        trainer.require_cuda(8, torch_module=fake_torch)


def test_manifest_loads_valid_image_caption_pairs(tmp_path: Path) -> None:
    image = tmp_path / "images" / "photo.jpg"
    image.parent.mkdir(parents=True)
    image.write_bytes(b"test-image")
    (tmp_path / "train.jsonl").write_text(
        json.dumps({"image_path": "images/photo.jpg", "caption": "Photographie d'un paysage."}) + "\n",
        encoding="utf-8",
    )
    rows = trainer.read_manifest(tmp_path, "train")
    assert rows == [
        {"image_path": str(image.resolve()), "caption": "Photographie d'un paysage."}
    ]


def test_manifest_rejects_path_traversal(tmp_path: Path) -> None:
    outside = tmp_path.parent / "outside.jpg"
    outside.write_bytes(b"not-inside-dataset")
    (tmp_path / "train.jsonl").write_text(
        json.dumps({"image_path": "../outside.jpg", "caption": "Image hors dataset."}),
        encoding="utf-8",
    )
    with pytest.raises(SystemExit, match="hors dataset"):
        trainer.read_manifest(tmp_path, "train")


def test_manifest_requires_train_split(tmp_path: Path) -> None:
    (tmp_path / "train.jsonl").write_text("\n", encoding="utf-8")
    with pytest.raises(SystemExit, match="aucun exemple valide"):
        trainer.read_manifest(tmp_path, "train")


def test_validation_split_can_be_absent(tmp_path: Path) -> None:
    assert trainer.read_manifest(tmp_path, "validation") == []
