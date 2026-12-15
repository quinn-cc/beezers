# How the Beezers bots play

**Try it** · From the home screen, open the mode and map strip under **Flag Guide**. Choose **Neural** and **Play now**, or **Save choice** to use that level for Quick Play. In **Multiplayer → Private server**, set a nonzero bot fill to see the same control. The host chooses the level for a room. The desktop command is `./Beezers --quick --difficulty neural`. The browser, desktop and practice server share the same code.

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
| Shots | After a bolt appears in the cockpit or on radar, the controller may use its exact 3D flight geometry, including altitude, direction and speed. Own ricochets count. A hidden bolt does not enter the forecast. |
| Pickups | Anonymous white marks, without a type, random pool or future spawn time. The route planner receives a map copy with the pickup definitions removed. |
| Objectives | Visible standards, radar crosses, public scoreboard counts, flag status and match clock. The driver can associate a moving cross with a nearby single return. The controller never receives a hidden carrier ID. |

Observation filtering must inspect live state to decide what to draw. The [simulation adapter](../src/server/bots.ts) hands the [controller](../src/server/controller.ts) copied readings. Neither the scripted driver nor the learned function can query the match. Own-name randomness stays separate from the host's spawn and pickup randomness.

**Limits of the approximation** · Static navigation knows the published course, including routes the player could learn between games. Own position and posture are estimated in course coordinates. A player may have a different aspect ratio, radar zoom or labels setting. The object filter does not simulate exact screen pixels, smoke density, lighting, post-processing, visual attention, network loss or human motor error. A visible center can still be hard for a person to see. Conversely a partially exposed tank can be missed by the center test. These bots have explicit information and reaction limits, without a claim of human equivalence.

## Decisions and training

All four drivers navigate toward map objectives, collect anonymous flags, identify opponents, use powers and recover when stuck. [Tactics](../src/server/tactics.ts) estimates motion across observations, projects jump arcs onto the public platforms and checks overhead clearance before jumping. A driver can wait for a landing, lead a crossing target, avoid a friendly lane or change its spacing after identifying an opposing power. Powers are interpreted through blueprint traits. Replacing flag or team IDs does not require retraining.

The [flight calculation](../src/server/flight-path.ts) is shared with the host. [Evasion](../src/server/evasion.ts) checks returns around corners, across gates and back toward the firing driver. A forecast cannot see a future guidance turn, a hidden driver intercepting the path or the next button press. [Bank aiming](../src/server/bank.ts) reflects a visible estimate across a vertical face and checks both legs against the course. The same visibility, delayed observations and legal input constraints apply to the learned and scripted drivers.

When a Neural driver chooses to engage, the [encoder](../src/server/policy.ts) provides 75 numbers including estimated relative speed, angle, height, readiness, identified power traits, apparent time to contact and an incoming threat. A small [network](../src/server/network.ts) chooses throttle, steering, fire and jump. Legal jump, cooldown, teammate and obstruction checks still apply. A separate rule handles objective routing, identification, flag use and recovery. Both models in the comparison submit the same kind of input a player submits.

The [export](../src/server/models/duelist.json) has three ReLU hidden layers of 80, 80 and 40 units. Capture, Relay and Crown use the imitation-trained readout. Team Battle and Free-for-All use a second readout refined with match results. Each decision evaluates 15,964 parameters. Only the final 164 weights and biases differ. The scoring mode is public and selects the readout before inference. No live outcome, map name, identity or expert button label is fed into the network.

1. **Imitation.** Scripted demonstrations supplied 2,772,171 decisions from duels, bank shots, movement drills and 540 map games.
2. **Correcting mistakes.** The teacher labeled the student's own observations, adding 1,344,174 examples. The next model trained on all 4,116,345 decisions.
3. **Outcome training.** A mirrored evolution strategy ran 200 generations × 48 perturbations × 128 seeds × 2 directions, or 2,457,600 simulated duels. Opponents alternated between Ace and a frozen student. The elimination readout uses generation 120, while the objective readout retains the imitation weights.
4. **Selection.** The development set had 359,622 decisions on separate seeds. Castle Scarwall stayed out of collection. The final tests used new seeds across all seven maps with Avenger enabled. No player logs entered training.

## Why these methods

- [Jaderberg et al. on multiplayer capture the flag](https://arxiv.org/abs/1807.01281) motivate testing varied teams and environments and separating an agent's observations from game state. [Large-scale behavioral cloning in a first-person game](https://arxiv.org/abs/2104.04258) provides another route using images and human play. Training and serving a rendered view for every bot would require a different hosting budget.
- [OpenAI Five](https://openai.com/index/openai-five/) and [work on compute-efficient sensors](https://arxiv.org/abs/2501.00078) informed the choice of structured, rate-limited observations. Here the cockpit, radar, freshness and ink colors are independently testable. [Deep recurrent Q-learning](https://arxiv.org/abs/1507.06527) is another approach to partial observations. Explicit short-lived tracks make it straightforward to verify that a hidden contact loses its motion history.
- [Ross, Gordon and Bagnell](https://proceedings.mlr.press/v15/ross11a.html) explain why a learner can encounter unfamiliar situations after its own mistakes. DAgger addresses that shift by collecting corrective labels while the learner drives.
- [Evolution strategies](https://arxiv.org/abs/1703.03864) let independent simulation workers test parameters using just a score. Keeping the shared representation fixed made this experiment small. [PPO](https://arxiv.org/abs/1707.06347) is an alternative for a future stochastic controller with a value function and rollout buffers.
- [Agarwal et al.](https://arxiv.org/abs/2108.13264) motivate reporting evaluation uncertainty. The test harness resamples whole seat-swapped pairs within each map and mode. These intervals describe scenario variation for a fixed model, without estimating variation across independent retraining runs.

## Evidence and reproduction

See the [training recipe](../training/bots/README.md) and the [evaluation record](BOT-RESULTS.md). The [visibility suite](../tests/bot-fairness.test.ts) changes hidden fields, player identifiers, roster order and random state while replaying the same apparent view. It checks the resulting observations and inputs to the game. The [model suite](../tests/neural-bots.test.ts) checks both readouts against CPU PyTorch, invalid exports, the activation path and the reaction delay. [Gameplay tests](../tests/bots.test.ts) cover jamming, invisibility, anonymous flags, delayed histories, cover and friendly traffic.
