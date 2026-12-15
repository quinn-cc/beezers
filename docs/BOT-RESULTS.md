# Beezers 2.3 bot evaluation

The test compares bots in the authoritative simulation. It measures relative play against other controllers. It cannot predict a human win rate. [Design, limits and research](BOTS.md) · [Reproduction commands](../training/bots/README.md)

## Eight-player map games

Team modes use four seats on each of two teams. In individual modes, alternate seats go to different policies, and the highest individual score on each side decides the result. Both controllers play both seat assignments from the same starting seed. Each game ends at a win or 300 seconds. Points share awards one point per win, half for a draw and zero for a loss. This differs from the fraction of games won.

| Matchup | Wins | Losses | Draws | Points share | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ace vs previous Ace | 578 | 348 | 54 | 61.7% | 59.1% – 64.3% |
| Neural vs Ace | 487 | 438 | 55 | 52.5% | 49.6% – 55.5% |

### Points share by mode

| Matchup | Capture | Relay | Team Battle | Free-for-All | Crown |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ace vs previous Ace | 52.0% | 58.2% | 74.0% | 59.7% | 64.8% |
| Neural vs Ace | 49.0% | 49.2% | 62.8% | 51.0% | 50.5% |

### Castle Scarwall only

These games are included in the map totals. The learner never trained on this course. All drivers can use its public geometry during play. Caution is warranted because a single map has fewer independent scenarios.

| Matchup | Wins | Losses | Draws | Points share | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ace vs previous Ace | 73 | 62 | 5 | 53.9% | 46.4% – 61.4% |
| Neural vs Ace | 75 | 58 | 7 | 56.1% | 48.6% – 63.6% |

## Short duels

Random starting offsets, distances, powers and jumps on a flat training course. The test uses unseen seeds and seven seconds per game. Some trials end with no winner.

| Matchup | Wins | Losses | Draws | Points share | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ace vs previous Ace | 5426 | 4080 | 2494 | 55.6% | 55.0% – 56.2% |
| Neural vs Ace | 5094 | 4698 | 2208 | 51.6% | 51.2% – 52.1% |

## How to read the evidence

- Previous Ace is the bot implementation at `6130bcc` run inside the same contemporary simulation. It consumes the original shared game random stream, so trajectories and subsequent spawns can diverge after the same start. The replacement drivers have separate control randomness.
- The main comparisons use 6,000 paired duel scenarios and 14 pairs per map and mode, beginning at episode 9107000. The course test covers seven maps and five modes. The neutral-control check uses 4 pairs per map and mode and a separate interval starting at 9500000. It disables steering, throttle, fire and jump during learned engagements while retaining the shared objective and recovery code.
- The 95% intervals use 4,000 deterministic bootstrap resamples of paired seeds, separately within each map and mode. A pair stays intact. Intervals that include 50% are inconclusive for superiority. Per-mode comparisons are descriptive. The tests do not span multiple independent training runs.
- The [model](../src/server/models/duelist.json) is 107,570 bytes. Its SHA-256 is `4b883e4c909dbe7e7318bc5b7d6eefebb22c9269c163f5ba6b639da4e50ed9e3`. The content revision is `53bdd181cc010c1d`. Development and final seeds are separate.

## Imitation checks

On 221,013 development examples the objective readout had mean absolute errors of 0.030 throttle and 0.040 steering, and F1 scores of 0.996 fire and 0.967 jump. The elimination readout had 0.415 throttle, 0.045 steering, 0.994 fire and 0.961 jump. Score-based training deliberately changed approach speed, so the higher throttle error is expected. The [PyTorch fixture](../tests/fixtures/bot-parity.json) checks the exported matrices and both outputs in TypeScript.

## Runtime checks

A separate playtest ran each of Pilot, Ace and Neural for 35 complete rounds with the default team lineups. Every simulation finished and passed the position, possession and end-of-round checks. Pilot had 31 decisive rounds, Ace 33 and Neural 31. A decisive round in a same-level bot match is a completion measure.

The local WebSocket benchmark sustained 60 simulation ticks and 20 updates per second with two clients and 22 Neural bots for 15 seconds. This is a single-room measurement on the development computer with no internet transit. Capacity depends on the host and how many matches and downloads are active.
