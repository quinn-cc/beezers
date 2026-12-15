"""Check an exported controller with PyTorch on CPU, independently of JS.

Optionally write a small set of simulated test vectors including both
buttons, forward/reverse and left/right actions for the runtime tests.
"""
import argparse
import hashlib
import json
from pathlib import Path

import torch
from torch.nn import functional as F

from train import metrics, read_meta, read_rows


@torch.inference_mode()
def verify(model: Path, valid: Path, fixture: Path | None):
    raw = model.read_bytes()
    data = json.loads(raw)
    metadata = read_meta(valid)
    if data["version"] != 1 or data["channels"] != metadata["channels"]:
        raise ValueError("Unexpected schema")
    torch.set_num_threads(3)
    rows = read_rows([valid], [metadata], torch.device("cpu"))
    x, targets = rows[:, :-4], rows[:, -4:]
    values = x
    for index, layer in enumerate(data["layers"]):
        bias = torch.tensor(layer["bias"], dtype=torch.float32)
        weight = torch.tensor(layer["weight"], dtype=torch.float32).reshape(len(bias), values.shape[1])
        inputs = values if index == 0 else F.relu(values)
        values = F.linear(inputs, weight, bias)
    if not torch.isfinite(values).all() or values.shape != targets.shape:
        raise ValueError("Invalid output")
    thresholds = data["thresholds"]
    report = {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "dev": len(rows),
        **metrics(values, targets, thresholds),
    }
    if "elimination" in data:
        extra = data["elimination"]
        bias = torch.tensor(extra["bias"], dtype=torch.float32)
        weight = torch.tensor(extra["weight"], dtype=torch.float32).reshape(len(bias), inputs.shape[1])
        duel = F.linear(inputs, weight, bias)
        report["elimination"] = metrics(duel, targets, thresholds)
    else:
        duel = values
    print(model, json.dumps(report, allow_nan=False), flush=True)
    if fixture:
        chosen = set()
        buttons = values[:, 2:] >= torch.tensor(thresholds)
        for col in range(2):
            chosen.update([int(values[:, col].argmax()), int(values[:, col].argmin())])
            chosen.add(int(buttons[:, col].to(torch.int32).argmax()))
        chosen.update([0, 1])
        report["vectors"] = [
            {"x": x[i].tolist(), "y": values[i].tolist(), "duel": duel[i].tolist()} for i in sorted(chosen)
        ]
        fixture.write_text(json.dumps(report, allow_nan=False, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("models", type=Path, nargs="+")
    parser.add_argument("--valid", type=Path, required=True)
    parser.add_argument("--fixture", type=Path)
    args = parser.parse_args()
    if args.fixture and len(args.models) != 1:
        parser.error("--fixture requires exactly one model")
    for path in args.models:
        verify(path, args.valid, args.fixture)
