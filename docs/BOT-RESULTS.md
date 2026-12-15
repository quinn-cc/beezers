# Beezers bot evaluation

## Beezers 2.4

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
