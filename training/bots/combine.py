"""Bundle the original readout for objective play with the evolved duel readout."""
import argparse
import json
from pathlib import Path


def combine(original: Path, evolved: Path, out: Path):
    teacher = json.loads(original.read_text())
    child = json.loads(evolved.read_text())
    for key in ("version", "channels", "thresholds"):
        if teacher[key] != child[key]:
            raise ValueError(f"Incompatible {key}")
    if teacher["layers"][:-1] != child["layers"][:-1]:
        raise ValueError("Both readouts must use the same hidden layers")
    if "elimination" in teacher or "elimination" in child:
        raise ValueError("Supply single-head models")
    teacher["elimination"] = child["layers"][-1]
    out.parent.mkdir(exist_ok=True, parents=True)
    with out.open("x") as handle:
        json.dump(teacher, handle, allow_nan=False, separators=(",", ":"))
        handle.write("\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--objective", type=Path, required=True)
    cli.add_argument("--duel", type=Path, required=True)
    cli.add_argument("--out", type=Path, required=True)
    args = cli.parse_args()
    combine(args.objective, args.duel, args.out)
