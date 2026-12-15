"""Fit a small arcade policy on simulated cockpit observations.

The game and tools use a single TypeScript encoder. This trainer never
opens the game world, a user database, network traffic, or player replays.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import time

os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


def read_meta(folder):
    meta = json.loads((folder / "index.json").read_text())
    if meta["version"] != 1 or meta["actions"] != ["drive", "turn", "fire", "jump"]:
        raise ValueError("Unexpected demonstration schema")
    return meta


def read_rows(folders, metas, device):
    size = sum(meta["rows"] for meta in metas)
    width = len(metas[0]["channels"]) + 4
    out = torch.empty((size, width), dtype=torch.float32, device=device)
    cursor = 0
    for folder, meta in zip(folders, metas):
        for i in range(meta["workers"]):
            data = np.fromfile(folder / f"part-{i}.f32", dtype="<f4").reshape(-1, width)
            if not np.isfinite(data).all() or np.max(np.abs(data), initial=0.0) > 1.00001:
                raise ValueError(f"Input outside [-1, 1] in {folder}, shard {i}")
            out[cursor : cursor + len(data)] = torch.from_numpy(data)
            cursor += len(data)
    if cursor != size or not size:
        raise ValueError("Empty or incomplete data")
    return out


def layers(model):
    return [m for m in model if isinstance(m, nn.Linear)]


def export(model, channels, thresholds):
    def rounded(t):
        return np.round(t.detach().cpu().numpy().astype(float).flatten(), 7).tolist()

    return {
        "version": 1,
        "channels": channels,
        "thresholds": thresholds,
        "layers": [
            {"bias": rounded(m.bias), "weight": rounded(m.weight)} for m in layers(model)
        ],
    }


@torch.no_grad()
def load(model, data, channels):
    if data["channels"] != channels or data["version"] != 1:
        raise ValueError("Incompatible feature schema")
    for fc, p in zip(layers(model), data["layers"], strict=True):
        fc.weight.copy_(torch.tensor(p["weight"]).view_as(fc.weight))
        fc.bias.copy_(torch.tensor(p["bias"]))


def decision_metrics(logits, truth, beta, threshold=None):
    """Pick a validation-set operating point, valuing precision on rare jumps."""
    scores = np.array(logits, dtype=np.float64)
    positives = np.array(truth, dtype=np.bool_)
    if not positives.any():
        raise ValueError("Validation split has no positive samples")
    if threshold is None:
        order = np.argsort(-scores, kind="stable")
        tp = np.cumsum(positives[order])
        count = np.arange(len(tp)) + 1
        f = (1 + beta**2) * tp / (count + beta**2 * positives.sum())
        index = int(np.argmax(f))
        threshold = round(float(scores[order[index]]), 5)
    keep = scores >= threshold
    hit = np.logical_and(positives, keep).sum()
    return {
        "threshold": threshold,
        "precision": float(hit / max(1, keep.sum())),
        "recall": float(hit / positives.sum()),
        "f1": float(2 * hit / (keep.sum() + positives.sum())),
        "positive": int(positives.sum()),
        "predicted": int(keep.sum()),
    }


def metrics(pred, target, thresholds=(None, None)):
    y = pred.detach().cpu().numpy()
    t = target.detach().cpu().numpy()
    return {
        "drive_mae": float(np.abs(y[:, 0].clip(-0.5, 1) - t[:, 0]).mean()),
        "turn_mae": float(np.abs(y[:, 1].clip(-1, 1) - t[:, 1]).mean()),
        "fire": decision_metrics(y[:, 2], t[:, 2], 0.88, thresholds[0]),
        "jump": decision_metrics(y[:, 3], t[:, 3], 0.70, thresholds[1]),
    }


def fit(a):
    begin = time.perf_counter()
    random.seed(a.seed)
    torch.manual_seed(a.seed)
    torch.use_deterministic_algorithms(True)
    torch.set_num_threads(a.threads)
    device = torch.device(a.device)
    folders = [*a.train, a.valid]
    metas = [read_meta(folder) for folder in folders]
    channels = metas[0]["channels"]
    for i, m in enumerate(metas):
        if m["channels"] != channels or m["revision"] != metas[0]["revision"]:
            raise ValueError("Different feature schema or game revision")
        for n in metas[:i]:
            if m["start"] < n["end"] and n["start"] < m["end"]:
                raise ValueError("Overlapping episode identifiers")
    train = read_rows(a.train, metas[:-1], device)
    valid = read_rows([a.valid], metas[-1:], device)
    n = len(channels)
    widths = [n, a.width, a.width, a.width // 2, 4]
    body = []
    for i, (before, after) in enumerate(zip(widths[:-1], widths[1:])):
        if i:
            body.append(nn.ReLU())
        body.append(nn.Linear(before, after))
    model = nn.Sequential(*body).to(device)
    if a.warm:
        load(model, json.loads(a.warm.read_text()), channels)
    params = sum(p.numel() for p in model.parameters())
    print(
        "torch", torch.__version__, torch.cuda.get_device_name(device) if device.type == "cuda" else "CPU",
        "train", len(train), "dev", len(valid), "widths", widths, "parameters", params, flush=True,
    )

    weights = torch.tensor([1.55, 7.0], device=device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=0.0003, fused=device.type == "cuda")
    anneal = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, a.epochs, eta_min=a.lr * 0.05)

    def objective(pred, label):
        # Analog controls and independent button logits. A missed jump is rare
        # in ordinary driving. Weight positives, then calibrate on intact games.
        axes = F.smooth_l1_loss(pred[:, :2], label[:, :2], beta=0.085, reduction="none")
        keys = F.binary_cross_entropy_with_logits(
            pred[:, 2:], label[:, 2:], pos_weight=weights, reduction="none"
        )
        return (axes[:, 0] * 0.65 + axes[:, 1] * 1.2 + keys[:, 0] + keys[:, 1]).mean()

    best_loss = float("inf")
    best_epoch = 0
    best_state = {}
    for epoch in range(1, a.epochs + 1):
        model.train()
        order = torch.randperm(len(train), device=device)
        for ids in order.split(a.batch):
            data = train.index_select(0, ids)
            loss = objective(model(data[:, :n]), data[:, n:])
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            optimizer.step()
        anneal.step()
        model.eval()
        with torch.no_grad():
            output = model(valid[:, :n])
            validation = float(objective(output, valid[:, n:]).item())
            if not np.isfinite(validation):
                raise ValueError("Invalid loss")
            if validation < best_loss:
                best_epoch = epoch
                best_loss = validation
                best_state = {k: v.clone() for k, v in model.state_dict().items()}
            if epoch in (1, a.epochs) or epoch % 5 == 0:
                print(
                    f"epoch {epoch} dev loss {validation:.6f} best {best_epoch} "
                    f"{time.perf_counter()-begin:.1f}s", flush=True
                )
    model.load_state_dict(best_state)
    with torch.no_grad():
        stats = metrics(model(valid[:, :n]), valid[:, n:])
        thresholds = [stats[k]["threshold"] for k in ("fire", "jump")]
        packed = export(model, channels, thresholds)
        # Run the actual rounded export through torch once more. Save a few
        # independent input/output pairs to verify the JS implementation.
        load(model, packed, channels)
        output = model(valid[:, :n])
        stats = metrics(output, valid[:, n:], thresholds)
        chosen = [0, 1, int(valid[:, -1].argmax()), int(valid[:, -2].argmax())]
        parity = [
            {"x": valid[i, :n].tolist(), "y": output[i].tolist()} for i in chosen
        ]
    a.out.mkdir(parents=True, exist_ok=False)
    payload = (json.dumps(packed, separators=(",", ":"), allow_nan=False) + "\n").encode()
    digest = hashlib.sha256(payload).hexdigest()
    (a.out / "policy.json").write_bytes(payload)
    report = {
        "sha256": digest,
        "seed": a.seed,
        "device": str(device),
        "torch": str(torch.__version__),
        "inputs": [m["rows"] for m in metas[:-1]],
        "validation": len(valid),
        "widths": widths,
        "params": params,
        "batch": a.batch,
        "lr": a.lr,
        "epochs": a.epochs,
        "best_epoch": best_epoch,
        "validation_loss": best_loss,
        "metrics": stats,
    }
    for name, obj in [("report", report), ("parity", parity)]:
        (a.out / f"{name}.json").write_text(json.dumps(obj, indent=2, allow_nan=False) + "\n")
    print(digest, json.dumps(stats), flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--train", type=Path, required=True, nargs="+")
    cli.add_argument("--valid", type=Path, required=True)
    cli.add_argument("--out", type=Path, required=True)
    cli.add_argument("--warm", type=Path)
    cli.add_argument("--seed", type=int, default=3119)
    cli.add_argument("--width", type=int, default=64)
    cli.add_argument("--epochs", type=int, default=35)
    cli.add_argument("--batch", type=int, default=4096)
    cli.add_argument("--lr", type=float, default=0.004)
    cli.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    cli.add_argument("--threads", type=int, default=4)
    fit(cli.parse_args())
