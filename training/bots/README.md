# Reproduce the Beezers training run

Start in the project root with Node.js 22, Python 3.12 and the locked dependencies. Read the [bot design and limitations](../../docs/BOTS.md). The training lab writes only to a new directory per run. Keep the generated data outside version control. All examples below use local simulation. Neither AWS nor the game service is required.

## Prepare the lab

```sh
npm ci
lab=artifacts/bot-lab
mkdir -p "$lab"
python3.12 -m venv "$lab/venv"
py="$lab/venv/bin/python"
"$py" -m pip install -r training/bots/requirements.txt
"$py" -c 'import torch; print(torch.__version__, torch.cuda.is_available())'
```

On Windows the Python executable is in `venv/Scripts`. Use the appropriate [PyTorch wheel](https://pytorch.org/get-started/locally/) for your system. The run used PyTorch 2.13.0+cu130, NumPy 2.5.2, an RTX 5080 Laptop GPU and six low-priority CPU simulation workers. The trainer defaults to CUDA where available. Use `--device cpu` on CPU. Different hardware, library versions and worker counts can give different weights. The runtime has no dependency on PyTorch.

## Collect and imitate

The school scenario randomizes positions, approach, heading, starting powers and jump arcs. On course games the normal simulation chooses pickups and spawns. Six maps and all five modes appear. Splits use separate ranges of episode IDs transformed by a fixed 32-bit permutation. The index records the content revision, feature order and seed range. Each row contains little-endian float32 features followed by the four expert labels. The trainer rejects mixed schemas, overlaps and nonfinite samples.

```sh
npm run bots:collect -- --out "$lab/train" --start 1000000 --duels 15000 --matches 360 --seconds 125 --workers 6
npm run bots:collect -- --out "$lab/dev" --start 2000000 --duels 2000 --matches 60 --seconds 115 --workers 6
"$py" training/bots/train.py --train "$lab/train" --valid "$lab/dev" --out "$lab/clone" --epochs 45 --seed 3119

npm run bots:collect -- --out "$lab/mix" --start 3000000 --duels 9000 --matches 210 --seconds 120 --workers 6 --model "$lab/clone/policy.json"
"$py" training/bots/train.py --train "$lab/train" "$lab/mix" --valid "$lab/dev" --out "$lab/student" --epochs 48 --seed 3143
```

Use `--duels 80 --matches 6 --seconds 45 --workers 2` for a pipeline check. Collect enough validation examples to include jumps and firing. The training scripts calibrate the two thresholds on the validation set, favoring precision on rare jumps. They export JSON matrices, a metrics report and a few raw parity vectors. An optional second DAgger pass in development used the student, seed range 4000000, 9,000 duels, 210 games, 120 seconds and a refit over all three training sets for 55 epochs with seed 3271. It was excluded from the shipped model.

## Refine the elimination readout

```sh
npm run bots:evolve -- --model "$lab/student/policy.json" --out "$lab/search" --start 12000000 --seed 31029 --steps 150 --pairs 48 --samples 128 --workers 6
"$py" training/bots/combine.py --objective "$lab/student/policy.json" --duel "$lab/search/step100/policy.json" --out "$lab/combined/policy.json"
"$py" training/bots/verify.py --valid "$lab/dev" "$lab/combined/policy.json" --fixture "$lab/combined/parity.json"
```

The search saves a checkpoint every ten generations. Each direction is tested with both signs, identical matches, alternating seats and a mix of scripted and frozen learner opponents. A draw earns zero, a win one and a loss minus one. The optimizer uses Adam on the paired differences with decaying step size, bounded deltas and a penalty for drifting too far from the student. Combining the readouts requires identical hidden weights and button thresholds. The CPU check runs each readout against the same validation set. Its scores measure imitation fidelity, including intentional departures from the teacher.

## Evaluate gameplay

```sh
npm run bots:evaluate -- --candidate "$lab/combined/policy.json" --opponent ace --out "$lab/compare" --maps dev --duels 3500 --rounds 7 --seconds 140 --start 8030000 --workers 7
```

Use untouched seeds for a final test. Values for `--maps` are `dev`, `held-out` and `all`. A round covers every selected map and mode twice with swapped seats. `--candidate` and `--opponent` accept `ace`, a local JSON path or `ablation`, which holds the learned engagement controls neutral. For `previous`, extract the historical source under the repository and pass its path explicitly. Only load a trusted source checkout. This imports the old bot as executable TypeScript into an offline evaluation worker.

```sh
mkdir "$lab/base"
git archive 6130bcc src/server src/shared content package.json tsconfig.json | tar -xf - -C "$lab/base"
policy=src/server/models/duelist.json
npm run bots:evaluate -- --candidate ace --opponent previous --previous "$lab/base" --out "$lab/ace-old" --maps all --duels 6000 --rounds 14 --seconds 300 --start 9107000 --workers 6
npm run bots:evaluate -- --candidate "$policy" --opponent ace --out "$lab/neural-ace" --maps all --duels 6000 --rounds 14 --seconds 300 --start 9107000 --workers 7
npm run bots:evaluate -- --candidate "$policy" --opponent previous --previous "$lab/base" --out "$lab/neural-old" --maps all --duels 6000 --rounds 14 --seconds 300 --start 9107000 --workers 7
npm run bots:evaluate -- --candidate "$policy" --opponent ablation --out "$lab/neural-off" --maps all --duels 6000 --rounds 4 --seconds 300 --start 9500000 --workers 6
```

Each evaluation writes per-scenario JSON and aggregate `report.json`. After selecting a future model, replace `src/server/models/duelist.json` and `tests/fixtures/bot-parity.json` together using the same exported model and its verification fixture. Rerun `npm test`, `npm run playtest -- neural`, `npm run soak` and `npm run benchmark`. If any of the encoder channels change, retrain the model and regenerate both readouts. Rebuild the host and standalone clients for embedded play.
