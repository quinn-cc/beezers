# Gameplay settings and scripts

Use [world settings](MODS.md#configure-a-world) to change gravity or a flag’s built-in values. A pack can add a new mechanic by connecting a game event to one or more effects. Drivers and observers install the same verified pack. The host applies the effects to human drivers and bots.

## A working example

[Mirage](../content/mods/mirage.json) creates a decoy when a pilot collects a power flag. Its optional burst lets the pilot move away while opponents aim at the copy. Enable the pack under **Multiplayer → Private server → Server mods** and open **Mirage settings** to change both effects.

This smaller example fits in a single JSON file. Place it under `content/mods/` on a development host and run `npm run validate`. For the public Mod Bank, use the [package and review workflow](MARKETPLACE.md).

```json
{
  "api": 1,
  "id": "vault",
  "name": "Vault",
  "author": "Local creator",
  "description": "A jump leaves a decoy. With Wings, a second jump gives a burst of speed instead.",
  "version": "1.0.0",
  "settings": [
    { "id": "lifetime", "label": "Decoy lifetime", "unit": "s", "min": 1, "max": 6, "default": 3 },
    { "id": "boost", "label": "Midair boost", "default": true }
  ],
  "script": "function jump() {\n  if (settings.boost && pilot.jumps > 0) surge(1.5, 2)\n  else decoy(settings.lifetime, 3)\n}"
}
```

For a [ZIP package](MOD-PACKAGES.md), replace the inline `script` property with `"files": { "script": "gameplay.js" }` in `manifest.json`. Save the handler below in `gameplay.js`.

```js
function jump() {
  if (settings.boost && pilot.jumps > 0) {
    surge(1.5, 2)
  } else {
    decoy(settings.lifetime, 3)
  }
}
```

Every setting belongs to its pack. A room can override the defaults with `"modSettings": { "vault": { "lifetime": 5, "boost": false } }` inside `rules`. The digest covers the setting definitions. Changing a room value leaves that digest unchanged.

## Settings

A pack can declare up to eight settings. Give each one a unique `id`, a short `label` and a `default`. For a switch, use a boolean default. For a number, include `min` and `max` and optionally `unit`. The default and each override must fall within the declared range. Each control must be used by a handler or trigger.

Use `settings.lifetime` or a literal key such as `settings['boost-time']`. Computed keys and references to other packs are unavailable.

## Events

Declare each handler at most once, with no parameters. The server checks the pilot's actual motion and pickups. A button press alone cannot trigger a handler.

| Handler | When it runs |
| --- | --- |
| `jump()` | A successful ground or midair jump |
| `land()` | Touchdown after being airborne. `event.impact` is the downward speed in m/s. |
| `dash()` | A successful dash in a world with dash enabled |
| `warp()` | A movement warp through a gate or portal |
| `pickup()` | The pilot collects a power flag from the world |

The handler can read the following scalar values.

| Type | Fields |
| --- | --- |
| Number | `pilot.health`, `pilot.jumps`, `pilot.speed`, `world.gravity`, `world.speed`, `world.jump`, `event.impact` |
| Boolean | `pilot.grounded`, `pilot.bot` |
| Text | `pilot.team`, `pilot.flag`, `pilot.teamFlag` |

`pilot.jumps` counts extra jumps since leaving the ground. `pilot.speed` is horizontal speed in m/s. `world.speed` is base tank speed and `world.jump` is base jump speed. The two carried flag fields hold IDs or an empty string. Impact is zero outside a landing.

## Effects

Every effect has a final cooldown argument of 1–60 seconds. The host tracks each pilot, event and effect separately. A second call during the cooldown is ignored, including across a respawn. A new round clears the timers. A room cannot combine packs that claim the same event and effect.

| Call | Behavior |
| --- | --- |
| `pulse(radius, cooldown)` | Emit a damaging shockwave with a radius of 2–24 m, respecting team damage and target protection. |
| `surge(duration, cooldown)` | Boost speed for 0.25–6 seconds. A longer active surge keeps its remaining time. |
| `decoy(duration, cooldown)` | Leave a radar and visual copy for 0.25–6 seconds. A shot can destroy it. |
| `repair(cooldown)` | Restore one hit point, up to the room’s health limit. |
| `mine(cooldown)` | Deploy an explosive pod at the pilot’s position when there are fewer than 30 active shots for the pilot and 420 in the room. |

Offensive pulses and mines cancel the pilot’s spawn protection. Direct constants and setting ranges are checked before play. Values computed from gameplay are checked again when used. An invalid calculation, including division by zero, skips the affected effect or condition.

## Declarative triggers

Simple event rules can use `triggers` instead of a script. [Tremors](../content/mods/tremors.json) is a complete example. This fragment creates a 12 m shockwave after landing at 14 m/s or faster.

```json
{
  "triggers": [
    { "on": "land", "effect": "pulse", "minImpact": 14, "radius": 12, "cooldown": 3 }
  ]
}
```

A pack can include up to four triggers. Use the handler name without parentheses for `on`. Supply the effect’s named arguments. Each value may be a constant or the ID of a setting of the right type. The optional `enabled` switch can turn a trigger off. Only landings accept `minImpact`, from 0 to 40 m/s.

## Language and limits

Beezers parses a restricted subset of JavaScript syntax with Acorn. [The interpreter](../src/shared/mod-script.ts) translates accepted statements into fixed game operations. The source is never loaded as a JavaScript module or passed to a JavaScript evaluator.

* Use blocks, `if` and `else`, direct effect calls, numeric arithmetic (`+ - * / %`), ordered numeric comparisons, strict equality (`=== !==`), and boolean operators (`! && ||`). An `if` condition must be boolean.
* Text literals may contain up to 32 characters. Numbers must be finite with magnitude at most 1,000,000.
* The script limit is 12 KiB of UTF-8 source, 160 statements and expressions, 12 nesting levels, and four effect calls per handler. Both branches of a condition count toward the limits.
* The language excludes variables, assignment, loops, calls to other handlers, imports, arrays, objects, arbitrary property access, clocks, randomness and system or browser APIs.

Run `node --import tsx --test tests/mod-script.test.ts tests/worlds.test.ts` to exercise the shipped packs, event guards, arithmetic, cooldowns, setting validation and rejected syntax.
