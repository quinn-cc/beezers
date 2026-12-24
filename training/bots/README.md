# Reproduce the Beezers training run

Start in the project root with Node.js 22, Python 3.12 and the locked dependencies. Read the [bot design and limitations](../../docs/BOTS.md). The training lab writes only to a new directory per run. Keep the generated data outside version control. All examples below use local simulation. Neither AWS nor the game service is required.

## Train the runner selector

This experiment only needs the Node dependencies. It writes a new `runner.json` and `report.json` to a fresh output directory. It leaves the game's bundled models untouched.

```sh
npm ci
mkdir -p artifacts/bot-lab
npm run bots:runners -- --out artifacts/bot-lab/runner-fit --rounds 32 --seconds 80 --start 56200000 --workers 4
```

The [collector and trainer](../../scripts/bot-lab/runners.ts) simulate 640 four-on-four Capture and Relay matches on the ten development maps. Castle Scarwall stays out of training. A separate random stream varies the bids. At most once a second per team, the collector records the selected driver's 12 features. Taking the assigned flag within nine seconds earns a label of 0.75. Scoring after that pickup within 20 seconds of the decision raises it to 1. A knockout or a drop ends the opportunity. Each label has a full 20-second observation window.

Every fifth round goes to validation, keeping whole matches together. The trainer selects the lowest validation mean squared error over 25 passes of an eight-unit tanh network. The constant comparison uses the training mean. This estimates a pickup and delivery outcome for the selected runner. It cannot tell us whether another teammate would have done better in the same situation.

To test the [experimental selector](runner.json) in isolation, run both teams with identical combat weights and give only the candidate the runner network. Both sides use Ace's reaction limits. Use fresh seeds to evaluate a different model.

```sh
npm run bots:evaluate -- --candidate neural-runner --opponent neural --out artifacts/bot-lab/runner-eval --maps all --modes capture,relay --duels 0 --rounds 16 --seconds 90 --start 805160 --workers 4
```

The [local viewer](../../docs/BOTS.md#watch-a-decision) and tests in `tests/bot-strategy.test.ts` exercise the decisions. The [evaluation record](../../docs/BOT-RESULTS.md) separates the selector's results from changes to the rest of the driver.

## Prepare the combat lab

```sh
npm ci
lab=artifacts/bot-lab
mkdir -p "$lab"
python3.12 -m venv "$lab/venv"
py="$lab/venv/bin/python"
"$py" -m pip install -r training/bots/requirements.txt
"$py" -c 'import torch; print(torch.__version__, torch.cuda.is_available())'
```

On Windows the Python executable is in `venv/Scripts`. Use the appropriate [PyTorch wheel](https://pytorch.org/get-started/locally/) for your system. The original 2.4 training run used PyTorch 2.13.0+cu130, NumPy 2.5.2, an RTX 5080 Laptop GPU and three to nine CPU simulation workers. The trainer defaults to CUDA where available. Use `--device cpu` on CPU. Different hardware, library versions and worker counts can give different weights. The runtime has no dependency on PyTorch.

## Current 37-power comparison

These shell examples use a fresh directory inside the checkout so the copied source resolves the locked dependencies. The comparison holds the catalog, navigation, shot visibility and simulation constant. Replace only the former controller, tactics and weights, adapting the old property names. The maps in this suite use the default 30° slope limit.

```sh
study=artifacts/bot-study-replay
old="$study/previous"
mkdir -p "$old/src" "$old/scripts"
cp -R src/server src/shared "$old/src/"
cp -R scripts/bot-lab "$old/scripts/"
cp -R content package.json tsconfig.json "$old/"
# In this revision the team flag field is the last member of Combatant.
field=$(git show 4451dc0:src/shared/types.ts | awk -F"'" '/^export type Combatant = / {print $(NF-1)}')
for file in bots.ts controller.ts tactics.ts; do
  git show "4451dc0:src/server/$file" | sed "s/$field/teamFlag/g" > "$old/src/server/$file"
done
git show 4451dc0:src/server/models/duelist.json > "$old/src/server/models/duelist.json"
export NODE_OPTIONS=--max-old-space-size=256
model=src/server/models/duelist.json
```

### Run the full comparison

These commands define a complete follow-up evaluation on the current checkout. The [completed results](../../docs/BOT-RESULTS.md) identify the development builds used for each measurement. The full comparison on the latest balance remains unfinished.

Each course seed runs twice with the seats exchanged. Team modes compare teams of four. In the individual modes, the best finisher among each set of four alternating seats decides the result. A course runs until its goal or the lab cap. The lower levels skip the synthetic duels and reuse the same initial course seeds. To replay only Castle Scarwall use `--maps held-out` with a fresh output path. That option assigns new seed positions, so use the `heldOut` section of the full report for the published subset.

```sh
for level in pilot rookie; do
  nice -n 15 node --import tsx scripts/bot-lab/evaluate.ts --difficulty "$level" --previous "$old" --out "$study/$level" --maps all --rounds 6 --seconds 180 --duels 0 --banks 0 --start 96004800 --workers 2
done
compare_bot_controllers() {
  result=$1
  trials=$2
  seed=$3
  shift 3
  nice -n 15 node --import tsx scripts/bot-lab/evaluate.ts --previous "$old" --out "$study/$result" --maps all --rounds "$trials" --seconds 180 --duels 3200 --banks 1600 --start "$seed" --workers 3 "$@"
}
compare_bot_controllers ace 6 96000000 --candidate ace --opponent previous
compare_bot_controllers neural 6 96000000 --candidate "$model" --opponent previous-neural
compare_bot_controllers cross 4 98000000 --candidate "$model" --opponent ace
```

The course report counts movement every quarter second. A live sample counts as stalled after four seconds within two metres of its anchor. A death or movement beyond that radius resets the anchor. These samples include deliberate pauses. The two entries in `activity` follow candidate and opponent order. Shots, jumps, team flag pickups, recoveries, returns, charges and deliveries come from events after a simulation tick. Neither controller can read these totals.

The `cross` run compares the bundled Neural with the current Ace. Choose `--modes` to restrict the course set. In an open-duel run, `--loadout` fixes a power or `none` on each seat. Each controller tries both seats.

```sh
for kit in machine-gun,shield machine-gun,wings wings,shield gruesome-killer,none; do
  nice -n 15 node --import tsx scripts/bot-lab/evaluate.ts --candidate "$model" --opponent previous-neural --previous "$old" --out "$study/$kit" --loadout "$kit" --duels 800 --rounds 0 --start 93500000 --workers 2
done
nice -n 15 node --import tsx scripts/bot-lab/aim.ts --candidate "$model" --opponent previous-neural --previous "$old" --out "$study/aim" --count 600 --start 93000000 --workers 2
nice -n 15 node --import tsx scripts/bot-lab/returns.ts --candidate "$model" --opponent previous-neural --previous "$old" --out "$study/returns" --count 600 --start 94000000 --workers 2
for probe in routes timing; do
  nice -n 15 node --import tsx "$old/scripts/bot-lab/$probe.ts" > "$study/$probe-before.json"
  nice -n 15 node --import tsx "scripts/bot-lab/$probe.ts" > "$study/$probe-after.json"
done
```

The route test runs a single Ace without opposing drivers or powers. It alternates bases in Capture and Relay and stops on delivery or at 180 seconds. The timing test runs 24 Neural seats for 20 measured seconds per map and mode after a five-second warmup. Run it away from other heavy tasks. It includes match simulation and excludes setup, network and graphics costs.

### Refine the elimination policy on CPU

Start with the previously shipped network. Split its heads, keep the objective weights intact and optimize just the 164 parameters in the elimination head. Every generation uses paired positive and negative perturbations with identical scenario seeds. Each set of four games alternates seats and opponents between the scripted driver and the frozen starting policy.

```sh
node --input-type=module - "$study" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
const dir = process.argv[2]
const student = JSON.parse(readFileSync(dir + '/previous/src/server/models/duelist.json', 'utf8'))
const output = student.elimination
delete student.elimination
writeFileSync(dir + '/objective.json', JSON.stringify(student) + '\n')
student.layers[student.layers.length - 1] = output
writeFileSync(dir + '/elim.json', JSON.stringify(student) + '\n')
JS
nice -n 15 node --import tsx scripts/bot-lab/evolve.ts --model "$study/elim.json" --out "$study/refined" --start 81000000 --seed 40189 --steps 100 --pairs 30 --samples 96 --bank-percent 35 --workers 3
nice -n 15 node --import tsx scripts/bot-lab/collect.ts --out "$study/verification" --start 85000000 --duels 320 --banks 160 --matches 0 --drills 320 --workers 1
```

The optimizer rounds the requested bank share to blocks of four to preserve both seat and opponent balance. With 96 samples and the 35% setting that gives 32 bank trials. The 100 generations cost 576,000 simulated games including both signs. The final search starts directly from the shipped 2.5.1 policy, so reproducing it requires none of the earlier experiments.

```sh
for generation in 30 60 80 100; do
  candidate="$study/step$generation.json"
  python3 training/bots/combine.py --objective "$study/objective.json" --duel "$study/refined/step$generation/policy.json" --out "$candidate"
  nice -n 15 node --import tsx scripts/bot-lab/evaluate.ts --candidate "$candidate" --opponent previous-neural --previous "$old" --out "$study/dev$generation" --start 83000000 --duels 1800 --banks 800 --rounds 0 --workers 1
  nice -n 15 node --import tsx scripts/bot-lab/aim.ts --candidate "$candidate" --opponent previous-neural --previous "$old" --out "$study/aim$generation" --start 83100000 --count 350 --workers 1
done
```

Keep experimental weights outside the runtime until selection and verification are complete. For example, this isolates the generation-80 weights in the current controller and writes a new CPU parity fixture. The local build retains its previous policy and fixture.

```sh
candidate="$study/step80.json"
compare_bot_controllers weights 6 97000000 --candidate "$candidate" --opponent "$model" --modes skirmish,solo
CUDA_VISIBLE_DEVICES='' nice -n 15 "$py" training/bots/verify.py --valid "$study/verification" "$candidate" --fixture "$study/parity.json"
```

## Historical 2.4 recipe

The following procedure records the original collection, training and evaluation. To reproduce those releases use the corresponding historical checkout, including the matching catalog and player field names. The earlier source trees predate the current team flag naming.

### Collect and imitate

The 2.4 training run used the 35-power catalog before adding Avenger. The final evaluation used the shipping 36-power catalog. The following commands use your checkout's content. A fresh training run on current content can change the sample counts and learned weights. To evaluate the shipped weights directly, skip to **Evaluate gameplay**.

```sh
npm run bots:collect -- --out "$lab/trainD" --start 53000000 --duels 18500 --banks 9200 --matches 540 --seconds 150 --workers 7 --drills 12960
npm run bots:collect -- --out "$lab/devD" --start 54000000 --duels 3200 --banks 1300 --matches 60 --seconds 135 --workers 3 --drills 2400
"$py" training/bots/train.py --train "$lab/trainD" --valid "$lab/devD" --out "$lab/cloneD" --epochs 60 --seed 13081 --width 80
npm run bots:collect -- --out "$lab/mixD" --start 55000000 --duels 12000 --banks 6200 --matches 360 --seconds 150 --workers 9 --model "$lab/cloneD/policy.json" --drills 14820
"$py" training/bots/train.py --train "$lab/trainD" "$lab/mixD" --valid "$lab/devD" --out "$lab/studentD" --epochs 95 --seed 13003 --width 80
```

Workers use disjoint seed ranges. The first student imitates the scripted controller. The second collection labels observations encountered by the student. Keep training, development and evaluation seeds separate. For a quick pipeline check use `--duels 80 --banks 40 --drills 100 --matches 6 --seconds 45 --workers 2` for each collection. Allow enough validation examples for both buttons.

### Refine the elimination readout

```sh
npm run bots:evolve -- --model "$lab/studentD/policy.json" --out "$lab/searchD" --start 57000000 --seed 82137 --steps 200 --pairs 48 --samples 128 --bank-percent 25 --workers 8
"$py" training/bots/combine.py --objective "$lab/studentD/policy.json" --duel "$lab/searchD/step120/policy.json" --out "$lab/combinedD/policy.json"
"$py" training/bots/verify.py --valid "$lab/devD" "$lab/combinedD/policy.json" --fixture "$lab/combinedD/parity.json"
```

The search saves a checkpoint every ten generations. Each direction is tested with both signs, identical matches, alternating seats and a mix of scripted and frozen learner opponents. A draw earns zero, a win one and a loss minus one. The optimizer uses Adam on the paired differences with decaying step size, bounded deltas and a penalty for drifting too far from the student. Combining the readouts requires identical hidden weights and button thresholds. The CPU check runs each readout against the same validation set. Its scores measure imitation fidelity, including intentional departures from the teacher.

### Evaluate gameplay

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
