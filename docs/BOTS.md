# How the Beezers bots play

**Try it** · From the home screen, open the mode and map strip under **Flag Guide**. Choose **Neural** and **Play now**, or **Save choice** to use that level for Quick Play. In **Multiplayer → Create**, set a nonzero bot fill to see the same control. The host chooses the level for a room. The desktop command is `./Beezers --quick --difficulty neural`. The browser, desktop and practice server share the same code.

Pilot stays the default. The model is trained offline on simulated play. Inference runs in the match process on CPU. No training data, account information, API key or machine learning service is required to play.

| Level | Decisions per second | Earliest response to a sampled change | Driving style |
| --- | ---: | ---: | --- |
| Rookie | 6 | 333 ms | Shorter view, less frequent dodges and more aim drift |
| Pilot | 10 | 200 ms | General-purpose scripted driver |
| Ace | 15 | 133 ms | Scripted driver with tighter tracking and earlier reactions |
| Neural | 15 | 133 ms | Learned close engagements under the Ace perception and reaction limits |

The simulation runs at 60 Hz. The delay queue releases the most recent eligible sample on a decision tick. For example, an Ace that samples a new return on tick 20 can first respond on tick 28. If the change happens just after a sample, the response takes longer. Steering and throttle persist between decisions. One-shot keys are released. Local steering feedback uses the current cockpit pose.

## What a bot can know

The fairness boundary is a [simulated cockpit](../src/server/sensors.ts) and a [history of observations](../src/server/perception.ts). It uses semantic estimates of visible objects, player instruments and the published map geometry. This is an approximation of player information. It does not process video pixels or run the renderer on the server.

| Input | Evidence available to the controller |
| --- | --- |
| Own driver | Quantized camera pose, own team and flag, current banner, movement and protection indicators, shield and shot readiness. Speed comes from changes in pose. |
| Sight | Default 16:9 cockpit with pitch, bank, power-specific field of view and haze. Center rays test solid cover and nearer visible hulls. Positions and heights are rounded. Distant positions use coarser steps. |
| Radar | A 240-pixel square at normal zoom. Dots are quantized in rotating screen space. Altitude is an up or down arrow. Edge markers retain a bearing. Radar jamming, limited range, cloak, disguise, decoys and reveal powers use player visibility rules. |
| Opponents | Paint, pennant, visible hull size, spawn glow, banner and radar cues. Anonymous tracks are joined by appearance and motion. Losing sight resets the estimate. The policy receives no roster ID, unobserved loadout, true velocity, remaining cooldown or button presses. |
| Identify and lock | The bot presses the ordinary player command. A 1.7 second result can label a visible matching callsign with its announced power. The controller assumes the optional name labels are on. A stale announcement can be wrong if an opponent swaps powers. |
| Shots | Visible projectile or radar streak, approximate bearing and paint. Motion estimates need successive samples. A radar streak gives no altitude or exact speed. A same-color bounce can be mistaken for friendly traffic. |
| Pickups | Anonymous white marks, without a type, random pool or future spawn time. The route planner receives a map copy with the pickup definitions removed. |
| Objectives | Visible standards, radar crosses, public scoreboard counts, flag status and match clock. The driver can associate a moving cross with a nearby single return. The controller never receives a hidden carrier ID. |

Observation filtering must inspect live state to decide what to draw. The [simulation adapter](../src/server/bots.ts) hands the [controller](../src/server/controller.ts) copied readings. Neither the scripted driver nor the learned function can query the match. Own-name randomness stays separate from the host's spawn and pickup randomness.

**Limits of the approximation** · Static navigation knows the published course, including routes the player could learn between games. Own position and posture are estimated in course coordinates. A player may have a different aspect ratio, radar zoom or labels setting. The object filter does not simulate exact screen pixels, smoke density, lighting, post-processing, visual attention, network loss or human motor error. A visible center can still be hard for a person to see. Conversely a partially exposed tank can be missed by the center test. These bots have explicit information and reaction limits, without a claim of human equivalence.

## Decisions and training

All four drivers navigate toward map objectives, collect anonymous flags, identify opponents, use powers and recover when stuck. [Tactics](../src/server/tactics.ts) estimates motion across observations, projects jump arcs onto the public platforms and checks overhead clearance before jumping. A driver can wait for a landing, lead a crossing target, avoid a friendly lane or change its spacing after identifying an opposing power. Powers are interpreted through blueprint traits. Replacing flag or team IDs does not require retraining.

When a Neural driver chooses to engage, the [encoder](../src/server/policy.ts) provides 56 numbers including estimated relative speed, angle, height, readiness, identified power traits, apparent time to contact and an incoming threat. A small [network](../src/server/network.ts) chooses throttle, steering, fire and jump. Legal jump, cooldown, teammate and obstruction checks still apply. A separate rule handles objective routing, identification, flag use and recovery. Both models in the comparison submit the same kind of input a player submits.

The [export](../src/server/models/duelist.json) has three ReLU hidden layers of 64, 64 and 32 units. Capture, Relay and Crown use the imitation-trained readout. Team Battle and Free-for-All use a second readout refined with match results. Each decision evaluates 10,020 parameters. Only the final 132 weights and biases differ. The scoring mode is public and selects the readout before inference. No live outcome, map name, identity or expert button label is fed into the network.

1. **Imitation.** The scripted Ace generated 1,464,720 decisions from 15,000 randomized duels and 360 map games. The PyTorch trainer used smooth L1 regression for continuous controls and weighted logistic loss for the button decisions.
2. **Correcting mistakes.** A student took about two thirds of the seats in another 9,000 duels and 210 games. An expert labeled those student observations, adding 565,661 decisions. The selected objective model learned from all 2,030,381 examples. A second iteration was also evaluated.
3. **Outcome training.** A mirrored evolution strategy tested opposing changes to the final layer on identical seeds against a mixture of Ace and a frozen student. Only the final scoreboard supplied the reward. The run used 150 generations × 48 pairs × 128 seeds × 2 directions, or 1,843,200 simulated duels. Generation 100 was selected on development performance. The evolved readout kept more distance. Restricting it to elimination modes lets the other readout keep pursuing objectives.
4. **Selection.** A disjoint development set of 221,013 decisions was used for loss, thresholds and checks against PyTorch. New game seeds tested actual control. Castle Scarwall was excluded from collection, training and checkpoint selection. No human player logs were used.

## Why these methods

- [Jaderberg et al. on multiplayer capture the flag](https://arxiv.org/abs/1807.01281) motivate testing varied teams and environments and separating an agent's observations from game state. [Large-scale behavioral cloning in a first-person game](https://arxiv.org/abs/2104.04258) provides another route using images and human play. Training and serving a rendered view for every bot would require a different hosting budget.
- [OpenAI Five](https://openai.com/index/openai-five/) and [work on compute-efficient sensors](https://arxiv.org/abs/2501.00078) informed the choice of structured, rate-limited observations. Here the cockpit, radar, freshness and ink colors are independently testable. [Deep recurrent Q-learning](https://arxiv.org/abs/1507.06527) is another approach to partial observations. Explicit short-lived tracks make it straightforward to verify that a hidden contact loses its motion history.
- [Ross, Gordon and Bagnell](https://proceedings.mlr.press/v15/ross11a.html) explain why a learner can encounter unfamiliar situations after its own mistakes. DAgger addresses that shift by collecting corrective labels while the learner drives.
- [Evolution strategies](https://arxiv.org/abs/1703.03864) let independent simulation workers test parameters using just a score. Keeping the shared representation fixed made this experiment small. [PPO](https://arxiv.org/abs/1707.06347) is an alternative for a future stochastic controller with a value function and rollout buffers.
- [Agarwal et al.](https://arxiv.org/abs/2108.13264) motivate reporting evaluation uncertainty. The test harness resamples whole seat-swapped pairs within each map and mode. These intervals describe scenario variation for a fixed model, without estimating variation across independent retraining runs.

## Evidence and reproduction

See the [training recipe](../training/bots/README.md) and the [evaluation record](BOT-RESULTS.md). The [visibility suite](../tests/bot-fairness.test.ts) changes hidden fields, player identifiers, roster order and random state while replaying the same apparent view. It checks the resulting observations and inputs to the game. The [model suite](../tests/neural-bots.test.ts) checks both readouts against CPU PyTorch, invalid exports, the activation path and the reaction delay. [Gameplay tests](../tests/bots.test.ts) cover jamming, invisibility, anonymous flags, delayed histories, cover and friendly traffic.
