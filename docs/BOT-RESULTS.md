# Beezers bot evaluation

## Squad tactics and evasive driving

The comparison uses the local source immediately before the strategy changes. Both sides run on the same simulation and content revision `cc2f5d7cc7b35e84`. The [combat weights](../src/server/models/duelist.json) are unchanged. All tests use simulated players. They cannot measure how opponents experience the difficulty.

### Playing against the earlier bots

The [match harness](../scripts/bot-lab/evaluate.ts) played the final Neural bots against the earlier Neural bots on all 11 maps. Each mode used ten seeds per map, each played twice with the seats swapped. Eight bots played up to 90 seconds per game. In individual modes, the highest scoring driver on each side determines the result. A win earns one point and a draw earns half a point. The intervals resample whole seat pairs within each map and mode.

| Mode | Wins | Losses | Draws | Points share | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Capture | 73 | 50 | 97 | 55.2% | 50.9–59.5% |
| Relay | 68 | 63 | 89 | 51.1% | 46.4–55.9% |
| Team Battle | 127 | 82 | 11 | 60.2% | 53.9–66.6% |
| Free-for-All | 91 | 96 | 33 | 48.9% | 43.4–54.5% |
| Crown Run | 117 | 94 | 9 | 55.2% | 50.0–60.7% |
| **All map matches** | **476** | **385** | **239** | **54.1%** | **51.7–56.5%** |

The new side delivered 144 flags against 122 in Capture and 110 batons against 96 in Relay. It returned its own flag 213 times against 170. The largest advantage came in Team Battle. Free-for-All had five more losses than wins. Its interval includes even play.

Across all five modes, takeoffs fell from 15,640 to 13,325. The earlier side landed more than a metre higher on 1,220 of 10,682 landings (11.4%). The new side did so on 2,942 of 9,436 (31.2%). With Guided Missile equipped at takeoff, the counts were 16 of 186 takeoffs and 341 of 418 respectively. Combat deaths within a second of landing fell from 19.5% to 13.7% of landings. These descriptive counts include different encounters and loadouts on each side.

The new drivers spent slightly longer in one place. The fraction of live samples within two metres of the same anchor for at least four seconds rose from 0.57% to 0.69%. This includes working sniper positions, guards and drivers stuck on obstacles. Separate seven-second challenges yielded 49.8% of points in 4,400 open duels (49.0–50.5%) and 54.8% in 1,600 bank-shot trials (53.2–56.3%).

### Jumping on Windward

The [landing check](../scripts/bot-lab/landings.ts) runs 12 fixed seeds on Ace and again on Neural. Each game is two minutes of four-on-four Capture with the ordinary opening and pickups. Each column uses the same driver for all eight seats. The drivers make different choices, so later encounters and power availability can differ even on paired seeds.

| Event across 24 matches | Earlier | Squad tactics |
| --- | ---: | ---: |
| Takeoffs excluding lift pads and extra flaps | 1,014 | 801 |
| Combat deaths before landing | 296 | 181 |
| Completed landings | 653 | 583 |
| Landings more than 1 m higher | 48 | 126 |
| Deaths within one second after landing | 82 | 62 |
| Guided Missile takeoffs | 22 | 49 |
| Guided Missile landings more than 1 m higher | 3 | 42 |
| Captures | 37 | 37 |

Airborne deaths fell from 29.2% to 22.6% of takeoffs. The share of completed landings followed by a combat death within one second fell from 12.6% to 10.6%. These are counts over the observed match window. A capture wipe can interrupt a jump and the last second can truncate the follow-up. Neither a capture wipe nor a moderator removal counts as a combat death. A height gain can include a raised deck or ramp. The [scripted scenarios](../tests/bot-strategy.test.ts) check actual roof landings and a successful guided shot from the edge.

### Neural runner selection

The [training recipe](../training/bots/README.md#train-the-runner-selector) ran 640 simulated matches with 34,843 training decisions and 9,704 validation decisions. The selected checkpoint was pass 24. Mean squared error on validation was 0.0955 against 0.1294 for a constant estimate. The export has SHA-256 `37d4c197f4b65bb0bb7ff25ec1d4ab09fb1a82bfb8e20de013d878e184069d7b`.

In the controlled test, both sides used the new tactics and identical combat weights. Only the candidate used the [runner network](../training/bots/runner.json). The 704 Capture and Relay games produced 200 wins, 223 losses and 281 draws for that candidate. It earned 48.4% of the points with a paired 95% interval of 46.6–50.2%. It took 2,428 objectives against 2,427 and delivered 363 against 410. Predicting whether the chosen driver will get to the flag was insufficient evidence for choosing that driver over a teammate. The network remains in the lab. Every playable level uses the rules for assigning roles.

Against the earlier bots, enabling the experimental selector on the same 1,100 games gave 492 wins, 386 losses and 222 draws (54.8%, interval 52.4–57.2%). Its 274 deliveries exceeded the default configuration's 254 in that comparison. The effect depends on the opposition. The direct test above gave no clear winning advantage to the additional model.

### Cost of a 24-bot match

The [local benchmark](../scripts/bot-lab/timing.ts) used 24 Neural drivers on every combination of 11 maps and five modes on an Intel Core Ultra 9 275HX. Each game ran for five warm-up seconds followed by eight timed seconds. Mean simulation time per tick rose from 1.02 to 1.11 ms. The 95th percentile rose from 3.11 to 3.54 ms and the 99th percentile from 4.83 to 5.83 ms. Both runs had 11 of 26,400 ticks over the 16.67 ms budget. This check excludes startup, rendering and networking. Timing varies by host and load.

### Running the checks

`previous` below points to the earlier driver saved in the local evaluation directory. This directory is outside version control. On another checkout, point the variable at a saved source tree with its dependencies available. The old tree is only needed for the comparison. The route and timing scripts run in the current checkout. The 264 isolated Ace runs on Capture and Relay all scored within three minutes. Mean time was 39.0 seconds.

```sh
previous=artifacts/checks/squad-strategy/previous
node --import tsx scripts/bot-lab/landings.ts
node --import tsx scripts/bot-lab/landings.ts --previous "$previous"
node --import tsx scripts/bot-lab/routes.ts
node --import tsx scripts/bot-lab/timing.ts --size 24 --seconds 8
npm run bots:evaluate -- --candidate neural --opponent previous-neural --previous "$previous" --out artifacts/squad-comparison --maps all --rounds 10 --start 2064100 --seconds 90 --duels 2200 --banks 800 --workers 4
```

## Earlier development work with 37 powers on 11 maps

The local build includes the shared driving, objective and firing changes. It keeps the previously verified neural weights (`932be91d5748b7a5a40e6a13c6564f36b1d76472fee90d14710a40a3ab8f37d4`). The new training runs produced experimental candidates. The extended multiplayer comparison stopped when the focus shifted to local play. The completed tests below cover navigation, specific weapon interactions and earlier development builds.

### What the development games revealed

* **Getting stuck.** A tank can turn without driving, and its corner can catch on a wall. Checking throttle alone missed those cases. In 50 eight-player Neural self-play games on the ten development maps, 6.77% of live samples had stayed within two metres of a fixed point for at least four seconds. That reached 10.17% in Capture. A first pass at movement recovery and flag handling brought those figures to 0.43% and 0.12% on the same seeds. This measure also counts intentional pauses.
* **Finding the objective.** A clipped radar marker could make a flag at home look closer than its known pedestal. Another failure came from carrying a dropped home flag in circles inside its base. Returning it requires crossing back onto the base. A route trial with no enemies separated those mistakes from combat. With a 65-second limit the earlier driver finished 61 of 80 routes and the revised driver finished 70. A steering experiment inspired by [regulated pure pursuit](https://arxiv.org/abs/2305.20026) finished 67, so the shipping controller kept its existing steering. Neither driver could finish Apocalypse that quickly. The complete route test allows three minutes.
* **Firing too early.** Making the network more willing to shoot across the board gave little benefit. Adding 2 or 5 to its fire output left open-duel points near 50.2% on the same 3,600 games. Adding 15 dropped that to 44.2%. A more selective launch-speed change helped close exchanges but initially cost 13 hits on 220 falling targets. The final rule preserves the original speed plan for vertical movement and waits for better overlap with a descending target.
* **Holding the trigger.** The regular tap-fire pause could interrupt a Machine Gun burst even with the target still aligned. With just the trigger rule changed, Ace scored 716 wins, 413 losses and 271 draws across 1,400 Machine Gun versus Shield duels. Each driver took both seats. That is 60.8% of the points, with a paired 95% interval of 59.6–62.1%. In the Machine Gun mirror matchup each side won 700 games.

These were development checks on successive builds. Each comparison uses the same balance for both entrants. The [design notes](BOTS.md) explain the observations and the [training guide](../training/bots/README.md) gives replay commands.

### What training changed

Navigation failures often happened while the driver had no opponent in view. The combat network would have had no opportunity to correct them. The route changes therefore live in the shared controller. The experimental elimination readout affects only Team Battle and Free-for-All.

The lab ran five CPU searches with [mirrored evolution strategies](https://arxiv.org/abs/1703.03864). Each positive and negative perturbation encountered identical opponents and starting conditions. Only the match result contributed to the update. Pickups, deliveries, time spent stationary and shot counts were diagnostics. The shared hidden layers and objective readout remained frozen.

| Search | Generations | Directions per generation | Games per direction and sign | Simulated games |
| --- | ---: | ---: | ---: | ---: |
| Initial search | 90 | 30 | 96 | 518,400 |
| Follow-up with more open duels | 110 | 32 | 96 | 675,840 |
| Follow-up with more banks | 90 | 30 | 96 | 518,400 |
| Updated weapon settings | 100 | 30 | 96 | 576,000 |
| Updated weapon and door rules | 100 | 30 | 96 | 576,000 |

The 2,864,640 games include both signs and repeated seeds. The two follow-ups began at generation 60 of the first search. The last two searches restarted from the previously shipped elimination readout and reused the same schedule. The final search tested 32 bank arenas and 64 open duels per direction and sign, splitting each set equally between Ace and a frozen copy of the starting network.

**Isolating the weights.** On the fourth build, a generation-80 candidate faced the original weights with the same controller on both sides. It took 51.46% of the points on 6,800 open games (95% interval 50.82–52.07%) and 53.75% on 3,400 bank games (52.49–55.07%). These were development scenarios starting at episode 84,000,000. They measure short exchanges. The candidate has no completed all-map comparison under the final rules.

### Earlier multiplayer checks

Both rows use 440 eight-driver games on all 11 maps, four seat-swapped pairs per map and mode, with episodes beginning at 91,004,800. This development catalog (`047b7f85b5a3c07f`) predates the final Machine Gun, Wings, Shield and door changes and the last bridge fixes. Paired counts show the candidate first. Deliveries combine Capture and Relay. Stationary time counts live samples after four seconds within two metres, including deliberate pauses.

| Level | Wins / losses / draws | Points | 95% interval | Deliveries | Returns | Stationary time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Pilot | 274 / 137 / 29 | 65.6% | 62.6–68.8% | 325 / 130 | 230 / 47 | 0.84% / 6.88% |
| Rookie | 274 / 139 / 27 | 65.3% | 62.4–68.3% | 334 / 170 | 248 / 51 | 0.62% / 7.22% |

The advantage varied by mode. Pilot scored 80.7% in Capture and 72.2% in Relay, but only 44.3% in Team Battle (36.4–51.1%). Its overall score should not be read as a gain in every mode.

### Test design

The control uses the decision code and policy at `4451dc0`, with the team flag fields renamed to match the current simulation. Both entrants use the same public map, movement rules, equipment, cockpit visibility and delayed observations. The test catalog `ea280f803f691ce8` includes Cloaked Bullet, the 36 m Gruesome Killer radius, three-hit Shield, three Wings pumps and the ten-slot Machine Gun.

Castle Scarwall stayed out of neural training. It did appear in a navigation diagnostic, where a driver stopped on a bridge directly above the relay pickup. A radar marker lacks altitude, so a driver above a cross overlapping the public neutral spawn now tries the ground-level route. Related failures on Ashfall and Midnight motivated a bounded search for clear deck edges. The final route and match tests use fresh seeds. Scarwall results measure behavior on a map outside the training set, with its public layout available to both drivers.

Scores count a draw as half a point. Both seat assignments use the same starting seed. Team modes compare teams of four. Free-for-All and Crown compare the best individual in each group of four alternating seats. A game ends at its goal or 180 seconds. Short open duels and bank arenas run for at most seven seconds. They use disjoint seeds.

The intervals use 4,000 [bootstrap resamples](https://proceedings.neurips.cc/paper/2021/hash/f514cec81cb148559cf475e7426eed5e-Abstract.html) of whole seed pairs within each map and mode. A range crossing 50% leaves superiority uncertain. These intervals describe the sampled scenarios for a fixed controller. They exclude variation from retraining. A bot-versus-bot result cannot establish a human win rate.

### Routes without opponents

The [route test](../scripts/bot-lab/routes.ts) gives an Ace a normal spawn, disables power pickups and measures delivery at home. Each direction on every map has six runs per mode, beginning at episode 95,700,000. Failed runs count as 180 seconds in the mean.

| Objective | Current completed | Control completed | Current mean | Control mean |
| --- | ---: | ---: | ---: | ---: |
| Capture | 132/132 | 123/132 | 41.38 s | 53.23 s |
| Relay | 132/132 | 108/132 | 36.49 s | 64.40 s |
| Combined | 264/264 | 231/264 | 38.94 s | 58.82 s |

The largest change was in Relay, which requires navigating to a beacon and returning home. An opponent can block the route, steal the baton or force a detour in a real game. Completing all sampled routes gives no guarantee for every spawn or custom map.

## Beezers 2.4 archive

Both current drivers scored markedly better against their 2.3 counterparts in map games. Neural's small lead over the new Ace falls within the uncertainty of this test. Both benefit from better scripted aiming and evasion, so comparing releases does not isolate the effect of learning.

Each row covers 560 eight-player games with the 36-power catalog, eight paired seeds per map and mode, both seat assignments, seven maps and five modes. Games ran for at most 240 simulated seconds. Share counts each draw as half a point. Intervals use paired resampling. Short duels and bank-shot arenas use separate seed sets of 6,400 and 3,200 games per row.

| Controller vs opponent | Map wins / losses / draws | Map points | 95% interval | Short duel points | Bank arena points |
| --- | ---: | ---: | ---: | ---: | ---: |
| Neural vs 2.3 Neural | 434 / 101 / 25 | 79.73% | 76.88–82.50% | 52.38% | 63.98% |
| Ace vs 2.3 Ace | 442 / 95 / 23 | 80.98% | 77.77–84.11% | 54.41% | 54.84% |
| Neural vs Ace | 274 / 257 / 29 | 51.52% | 47.77–55.45% | 51.84% | 60.00% |

### Controlled geometry checks

* **Single-shot trials** · Against a stationary target behind a screen, the 2.4 and 2.3 Neural drivers scored 648 and 352 hits in 650 opportunities each. Against a moving screened target they scored 647 and 318. On open crossings they scored 632 and 634. The overall improvement depends strongly on the course.
* **Evasion** · In 4,800 threats spanning six routes, 2.4 Neural took 20 hits and 2.3 Neural took 2,133. Gate returns accounted for 3 and 789 hits. Own returns accounted for 0 and 772. In 9,600 nominally harmless passes, the new driver did not jump and took no hits. The previous driver took 591 hits after reacting.
* **Limits** · These are synthetic tests of flight geometry under the same game simulation. Human opponents, network conditions, irregular cover and other drivers can change outcomes. The new rules permit exact flight geometry once a shot becomes visible in the cockpit or on radar.

Training catalog `4d8a919cb3f7e14b` contained 35 powers. Final evaluation catalog `a0b1d2eada9389ea` includes Avenger. The exported policy has SHA-256 `932be91d5748b7a5a40e6a13c6564f36b1d76472fee90d14710a40a3ab8f37d4`. [Run the experiments](../training/bots/README.md) or [review the observation limits](BOTS.md).

## Beezers 2.3 archive

The test compares bots in the authoritative simulation. It measures relative play against other controllers. It cannot predict a human win rate. [Design, limits and research](BOTS.md) · [Reproduction commands](../training/bots/README.md)

## Eight-player map games

Team modes use four seats on each of two teams. In individual modes, alternate seats go to different policies, and the highest individual score on each side decides the result. Both controllers play both seat assignments from the same starting seed. Each game ends at a win or 300 seconds. Points share awards one point per win, half for a draw and zero for a loss. This differs from the fraction of games won.

| Matchup | Wins | Losses | Draws | Points share | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ace vs previous Ace | 578 | 348 | 54 | 61.7% | 59.1% – 64.3% |
| Neural vs Ace | 487 | 438 | 55 | 52.5% | 49.6% – 55.5% |
| Neural vs previous Ace | 577 | 346 | 57 | 61.8% | 58.9% – 64.5% |
| Neural vs neutral controls | 260 | 1 | 19 | 96.3% | 95.2% – 97.1% |

Both new controllers scored over 61% against the previous Ace. Their direct matchup was close. Neural scored 52.5% against Ace and the interval includes 50%. The strongest difference in that matchup was in Team Battle, where Neural won 123 games, lost 73 and drew none. The neutral control checks whether the learned decisions matter when the rest of the controller stays active. It is intentionally weak.

### Points share by mode

| Matchup | Capture | Relay | Team Battle | Free-for-All | Crown |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ace vs previous Ace | 52.0% | 58.2% | 74.0% | 59.7% | 64.8% |
| Neural vs Ace | 49.0% | 49.2% | 62.8% | 51.0% | 50.5% |
| Neural vs previous Ace | 56.4% | 57.4% | 79.1% | 57.1% | 58.9% |
| Neural vs neutral controls | 95.5% | 86.6% | 100.0% | 99.1% | 100.0% |

### Castle Scarwall only

These games are included in the map totals. The learner never trained on this course. All drivers can use its public geometry during play. Caution is warranted because a single map has fewer independent scenarios.

| Matchup | Wins | Losses | Draws | Points share | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ace vs previous Ace | 73 | 62 | 5 | 53.9% | 46.4% – 61.4% |
| Neural vs Ace | 75 | 58 | 7 | 56.1% | 48.6% – 63.6% |
| Neural vs previous Ace | 78 | 58 | 4 | 57.1% | 48.9% – 65.4% |
| Neural vs neutral controls | 40 | 0 | 0 | 100.0% | 100.0% – 100.0% |

## Short duels

Random starting offsets, distances, powers and jumps on a flat training course. The test uses unseen seeds and seven seconds per game. Some trials end with no winner.

| Matchup | Wins | Losses | Draws | Points share | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ace vs previous Ace | 5426 | 4080 | 2494 | 55.6% | 55.0% – 56.2% |
| Neural vs Ace | 5094 | 4698 | 2208 | 51.7% | 51.2% – 52.1% |
| Neural vs previous Ace | 5915 | 4096 | 1989 | 57.6% | 56.9% – 58.2% |
| Neural vs neutral controls | 11207 | 450 | 343 | 94.8% | 94.4% – 95.2% |

## How to read the evidence

- Previous Ace is the bot implementation at `6130bcc` run inside the same contemporary simulation. It consumes the original shared game random stream, so trajectories and subsequent spawns can diverge after the same start. The replacement drivers have separate control randomness.
- The main comparisons use 6,000 paired duel scenarios and 14 pairs per map and mode, beginning at episode 9107000. The course test covers seven maps and five modes. The neutral-control check uses 4 pairs per map and mode and a separate interval starting at 9500000. It disables steering, throttle, fire and jump during learned engagements while retaining the shared objective and recovery code.
- The 95% intervals use 4,000 deterministic bootstrap resamples of paired seeds, separately within each map and mode. A pair stays intact. Intervals that include 50% are inconclusive for superiority. Per-mode comparisons are descriptive. The tests do not span multiple independent training runs.
- The [model](../src/server/models/duelist.json) is 107,570 bytes. Its SHA-256 is `4b883e4c909dbe7e7318bc5b7d6eefebb22c9269c163f5ba6b639da4e50ed9e3`. The content revision is `53bdd181cc010c1d`. Development and final seeds are separate.

## Imitation checks

On 221,013 development examples the objective readout had mean absolute errors of 0.030 throttle and 0.040 steering, and F1 scores of 0.996 fire and 0.967 jump. The elimination readout had 0.415 throttle, 0.045 steering, 0.994 fire and 0.961 jump. Score-based training deliberately changed approach speed, so the higher throttle error is expected. The [PyTorch fixture](../tests/fixtures/bot-parity.json) checks the exported matrices and both outputs in TypeScript.

## Runtime checks

A separate playtest ran each of Pilot, Ace and Neural for 35 complete rounds with the default team lineups. Every simulation finished and passed the position, possession and end-of-round checks. Pilot had 31 decisive rounds, Ace 33 and Neural 31. A decisive round in a same-level bot match is a completion measure.

On an Intel Core Ultra 9 275HX with Node.js 22.23.5, the CPU model alone took a median of 10.8 µs per decision with the objective output and 11.0 µs with the elimination output. These are batch averages from 41 passes over 2,048 development inputs per output after six warm-up passes. They exclude perception, navigation, world simulation and networking.

The local WebSocket benchmark sustained 60 simulation ticks and 20 updates per second with two clients and 22 Neural bots for 15 seconds. This is a single-room measurement on the development computer with no internet transit. Capacity depends on the host and how many matches and downloads are active.
