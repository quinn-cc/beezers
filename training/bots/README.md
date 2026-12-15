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

On Windows the Python executable is in `venv/Scripts`. Use the appropriate [PyTorch wheel](https://pytorch.org/get-started/locally/) for your system. The run used PyTorch 2.13.0+cu130, NumPy 2.5.2, an RTX 5080 Laptop GPU and three to nine CPU simulation workers. The trainer defaults to CUDA where available. Use `--device cpu` on CPU. Different hardware, library versions and worker counts can give different weights. The runtime has no dependency on PyTorch.

## Collect and imitate

The 2.4 training run used the 35-power catalog before adding Avenger. The final evaluation used the shipping 36-power catalog. The following commands use your checkout's content. A fresh training run on current content can change the sample counts and learned weights. To evaluate the shipped weights directly, skip to **Evaluate gameplay**.

```sh
npm run bots:collect -- --out "$lab/trainD" --start 53000000 --duels 18500 --banks 9200 --matches 540 --seconds 150 --workers 7 --drills 12960
npm run bots:collect -- --out "$lab/devD" --start 54000000 --duels 3200 --banks 1300 --matches 60 --seconds 135 --workers 3 --drills 2400
"$py" training/bots/train.py --train "$lab/trainD" --valid "$lab/devD" --out "$lab/cloneD" --epochs 60 --seed 13081 --width 80
npm run bots:collect -- --out "$lab/mixD" --start 55000000 --duels 12000 --banks 6200 --matches 360 --seconds 150 --workers 9 --model "$lab/cloneD/policy.json" --drills 14820
"$py" training/bots/train.py --train "$lab/trainD" "$lab/mixD" --valid "$lab/devD" --out "$lab/studentD" --epochs 95 --seed 13003 --width 80
```

Workers use disjoint seed ranges. The first student imitates the scripted controller. The second collection labels observations encountered by the student. Keep training, development and evaluation seeds separate. For a quick pipeline check use `--duels 80 --banks 40 --drills 100 --matches 6 --seconds 45 --workers 2` for each collection. Allow enough validation examples for both buttons.

## Refine the elimination readout

```sh
npm run bots:evolve -- --model "$lab/studentD/policy.json" --out "$lab/searchD" --start 57000000 --seed 82137 --steps 200 --pairs 48 --samples 128 --bank-percent 25 --workers 8
"$py" training/bots/combine.py --objective "$lab/studentD/policy.json" --duel "$lab/searchD/step120/policy.json" --out "$lab/combinedD/policy.json"
"$py" training/bots/verify.py --valid "$lab/devD" "$lab/combinedD/policy.json" --fixture "$lab/combinedD/parity.json"
```

The search saves a checkpoint every ten generations. Each direction is tested with both signs, identical matches, alternating seats and a mix of scripted and frozen learner opponents. A draw earns zero, a win one and a loss minus one. The optimizer uses Adam on the paired differences with decaying step size, bounded deltas and a penalty for drifting too far from the student. Combining the readouts requires identical hidden weights and button thresholds. The CPU check runs each readout against the same validation set. Its scores measure imitation fidelity, including intentional departures from the teacher.

## Evaluate gameplay

Extract the 2.3 baseline under the repository. Only use trusted code for this step. The offline lab imports the historical controller into the new simulation. The five runs below use the shipped weights. To check your own model, substitute `"$lab/combinedD/policy.json"` for `src/server/models/duelist.json`.

```sh
mkdir "$lab/base"
git archive 9e5f93a src/server src/shared content package.json tsconfig.json | tar -xf - -C "$lab/base"
npm run bots:evaluate -- --candidate src/server/models/duelist.json --opponent previous-neural --previous "$lab/base" --out "$lab/n36" --maps all --duels 3200 --rounds 8 --seconds 240 --start 67000000 --workers 7 --banks 1600
npm run bots:evaluate -- --candidate ace --opponent previous --previous "$lab/base" --out "$lab/a36" --maps all --duels 3200 --rounds 8 --seconds 240 --start 67000000 --workers 7 --banks 1600
npm run bots:evaluate -- --candidate src/server/models/duelist.json --opponent ace --previous "$lab/base" --out "$lab/cross36" --maps all --duels 3200 --rounds 8 --seconds 240 --start 67000000 --workers 7 --banks 1600
npm run bots:returns -- --candidate src/server/models/duelist.json --opponent previous-neural --previous "$lab/base" --out "$lab/returns36" --count 800 --start 68000000 --workers 7
npm run bots:aim -- --candidate src/server/models/duelist.json --opponent previous-neural --previous "$lab/base" --out "$lab/aim36" --count 650 --start 69000000 --workers 7
```

Each evaluation writes per-scenario JSON and aggregate `report.json`. After selecting a future model, replace `src/server/models/duelist.json` and `tests/fixtures/bot-parity.json` together using the same exported model and its verification fixture. Rerun `npm test`, `npm run playtest -- neural`, `npm run soak` and `npm run benchmark`. If any of the encoder channels change, retrain the model and regenerate both readouts. Rebuild the host and standalone clients for embedded play.
