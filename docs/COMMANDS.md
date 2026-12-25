# Console and command API

In the cockpit press **/** to enter a command or **O** to browse the current room’s list. The Match menu also opens Commands. Both shortcuts can be rebound.

**Tab** completes the word at the cursor. When several choices match it extends their shared prefix and lists the options. Press **Tab** again or **Shift+Tab** to cycle. Choose a suggestion with **↑** or **↓** and **Enter**, or click it. Press **Enter** with the list dismissed to run the command. **Esc** dismisses the suggestions, then returns to driving. With no suggestions, the arrows recall previous commands.

For example, type `/flag give` and press **Tab** to list drivers, even before typing a space. Pick a name and press **Tab** to see flag codes. The game quotes names containing spaces. A leading `#` offers slot numbers at the player position and flag IDs at the flag position. Tab leaves password input, messages and moderation reasons alone.

| I want to … | Try |
| --- | --- |
| Learn the controls | `/help controls` and `/help flags` |
| Discover a command | `/? *ban*` or `/help poll` |
| Send a message | `/msg "Blue Sky" Left ramp`, `/msg >team Left ramp` |
| Check the server | `/serverquery`, `/uptime` and `/lagstats` |
| Check a power | `/flaghistory` |
| Inspect motion | `/debug 4`, then `/debug 1` to return to FPS only |
| Check room settings | `/set` and `/handicap` |
| Request a reset | `/poll flagreset`, `/poll status` and `/vote yes` |
| Manage flags as an admin | `/help flag`, `/flag show` and `/flag reset unused noteam` |
| Review a clip with admin access | `/record start`, `/record save trial`, `/replay load trial`, `/replay play` and `/replay stop` |

Quote callsigns containing spaces. The parser accepts up to 500 characters per command. Commands are case-insensitive. Arguments in angle brackets are required, square brackets indicate optional input. Available options also depend on the game mode and your role. For example, reading variables is open to players while editing them requires ownership. The browser shows the renderer and graphics timing only to you. See [frame pacing](PACING.md) for the graph and [hosting](HOSTING.md) for owner configuration.

Stock worlds run continuously. Room owners can add a five-minute clock with `/set _timeLimit 300` or a five-point goal with `/set _scoreLimit 5`. Set either limit to zero to disable it. A positive time limit uses seconds in whole minutes. In untimed play, `/modcount` and clock pause or resume have no clock to change. Admins can still invoke `/gameover` or start a pre-match countdown.

Use `/set` to inspect available [world settings](MODS.md#world-fields). To slow a tank and give it longer jumps, try `/set _tankSpeed 18` and `/set _gravity -6.5`. The command uses a signed vertical acceleration, while the editor shows the positive magnitude. Owners can also change `_reverseSpeed`, `_tankAcceleration`, `_turnAcceleration`, `_shotRadius` and `_inheritVertical`. Run `/reset _gravity` for one value or `/reset *` to restore the room's original preset.

Use `/set _maxSlope 30` to limit climbing to slopes of 30 degrees or less. Setting it to 45 also allows driving up the pyramids on Apocalypse.

## Flag administration

The [BZFlag flag reference](https://www.bzflag.org/documentation/slash-commands/flag/) describes the command family. In Beezers, players can vote on unused flags with `/poll flagreset`. Admins and owners can act directly.

| Command | Effect |
| --- | --- |
| `/flag show` | List IDs, codes, positions and status. An ordinary power being carried and its replacement have separate IDs. |
| `/flag reset` or `/flag reset all` | Return team flags home and redistribute all powers, including carried ones. |
| `/flag reset unused` | Reset loose and cooling flags, leaving carriers alone. |
| `/flag reset team` | Return only team objectives. Add `noteam` after `all` or `unused` to exclude objectives. |
| `/flag reset GM`, `/flag reset R*`, `/flag reset #5` | Reset a power type, team flag or one specific ID. |
| `/flag up` | Remove flags from the field until a matching reset or the next round. |
| `/flag give "Blue Sky" GM` | Assign an available flag by code or ID. Use `force` to transfer a held team flag. |
| `/flag take #2` or `/flag drop "Blue Sky"` | Make a driver release their flag. A forced take inside a building clears the flag. |

## Who can do what

- **Player** is the usual public room role. Local actions change this browser. Silencing someone locally hides their chat on your screen. A server mute affects the room.
- **Admin** can moderate, resolve votes, control the countdown, manage flags and record the match.
- Ban durations accept seconds, minutes, hours, days, weeks and years, including `1w2d30m`. Bare numbers mean minutes. `short` and `default` mean five hours. `0`, `max`, `forever` and `permanent` last for the room’s lifetime.
- **Owner** has the other roles’ capabilities and can tune settings, manage the room and activate approved extensions. The private room creator and a practice driver have owner access in their own rooms. A configured host operator can authenticate with `/password` over a secure or local connection. Operators can inspect socket addresses. Keep the key out of content files, links and chat.
- A poll takes a snapshot of participating driver identities. Each gets one vote. An absolute majority must vote yes within 30 seconds. Administrators then have three seconds to veto. A vote ban lasts 30 minutes.
- The default identity is a host-scoped browser session. Host integrations can supply a stable account. Room grants, reports, bans and clips are in memory. Reopening a room does not recover them. See [room policy](../content/room-policy.json) for initial groups, help pages, word filters and the master ban list.

## Browser and host behavior

Beezers implements the 67 names in the [BZFlag command guide](https://www.bzflag.org/documentation/slash-commands/) and 17 additional commands. See the [research notes](BZFLAG-RESEARCH.md) for the sources. A room is an independent match inside the host. Several operations have Beezers-specific behavior.

| Area | Behavior |
| --- | --- |
| Server lifecycle | `/shutdownserver` closes the current room. Other rooms keep running. `/quit` returns to the garage. |
| Timings | The host samples round trips and missed heartbeat replies. The loss estimate counts missed application replies. |
| Accounts | `/idlist` reports room or integration identities. Hostname rules require the integration to supply a trusted hostname. |
| Chat | `/silence *` hides all chat and `/silence -` hides guest chat. Server notices stay visible. `/highlight` supports words, `*` and `?` wildcards and alternatives like `(laser\|guided missile)`. It uses a bounded pattern matcher. |
| Files | Downloads go to the browser. `/saveworld` exports the JSON map, `-m` includes a collision mesh and `-o` selects OBJ. Maps are already expanded. `/savemsgs` saves the local log. |
| Replay | Clips contain public snapshots. Private chat, authentication and operator traffic stay out. A room has an 8 MiB rolling buffer by default, adjustable from 1 to 16 MiB, and up to 12 saved clips within 24 MiB. The viewer sees their own playback while the live game continues. A driver’s tank stays vulnerable. |
| Rules | Only exposed room variables can change. `/handicap` reports the current fair-play policy. The spectator camera works while watching. Active driving stays in the cockpit. |
| Extensions | `/loadplugin` selects a named extension supplied by trusted host code. Filesystem paths and downloaded code cannot be executed through chat. |

## Add a command

[Command definitions](../content/commands.json) choose names, roles, descriptions, handlers and optional arguments. The [schema](schemas/commands.json) describes the allowed fields. Several names may reuse a capability. To give an existing command another spelling, add an `aliases` array to its definition. To add a new information page, edit `pages` in the [policy](../content/room-policy.json). The [policy schema](schemas/room-policy.json) describes its keys.

For a new room behavior, register a provider with the server and expose it through a definition. This example adds one read-only command in a custom pack. The following TypeScript assumes the entry point is in the repository root.

```ts
import { createHost } from './src/server/host.js'

const host = await createHost({
  commands: {
    configure(api) {
      api.provide('headcount', ({ context }) => {
        return context.room.match.humans.length + ' human drivers'
      })
    },
  },
})
await host.listen(4173)
```

Append this definition to that pack’s `commands.json` array, then launch the custom entry point.

```json
{
  "name": "drivers",
  "aliases": ["headcount"],
  "handler": "headcount",
  "summary": "Count human drivers in this room.",
  "category": "Discovery",
  "scope": "room",
  "level": "player"
}
```

The [registry](../src/shared/commands.ts) provides the following operations.

| Method | Contract |
| --- | --- |
| `provide(key, run, options?)` | Supply a capability before loading the JSON definitions. Mark credentials with `{ sensitive: true }`. The flag applies even when a definition changes the public name. |
| `register(definition, run?)` | Register the name and aliases together, either binding a capability or supplying a direct handler. Returns a function that removes this registration. Duplicate names and unresolved capabilities fail registration. |
| `describe()` and `find(name)` | List unique definitions or inspect one name. |
| `execute(line, context, rank)` | Parse, resolve, verify the role and invoke the handler with `args`, `raw`, `command`, `context` and `definition`. Return a string, an array of lines or nothing. Use `CommandError` for expected input errors. |

The [host](../src/server/commands/console.ts) installs providers, invokes `configure`, binds the definition list and applies active extensions to a fresh registry. A failed extension leaves the previous registry intact. Use `commands.extensions` for trusted factories with `name` and `install(api, options)`. Keep registration free of side effects because a room can rebuild its registry. Local capabilities are supplied by the [client](../src/client/commands.ts). Register a local provider there before referring to it in a pack.

`GET /api/commands` returns the host index. The welcome packet’s `console` field gives the active definitions and access level. A `commands` message refreshes both. Send a room command as `{"op":"command","line":"/help flags"}` on the game WebSocket. The server rechecks access at execution. Local capabilities never execute as host actions.

## Stock command index

These 84 definitions come from the bundled pack. Regenerate the index with `npm run commands:docs` after editing the definitions.

### Discovery

| Command | Access | Purpose |
| --- | --- | --- |
| `/? [pattern]` | player | List command names or look up a single command. |
| `/help [page or command]` | player | Read a help page or get examples for one command. |
| `/owner` | player | Show the room owner. |
| `/serverquery` | player | Show server, protocol and room information. |
| `/date` | player | Read the server clock in UTC. |
| `/time` | player | Read the server clock in UTC. |
| `/uptime` | player | Show how long this host and room have been running. |
| `/lagstats [player]` | player | Show measured network delay, variation and missed replies. |
| `/idlestats [player]` | player | List how long each player has been inactive. |
| `/flaghistory [player]` | player | Show flags that players have picked up. |
| `/clientquery [player]` | player | List client versions for the room. |

### Communication

| Command | Access | Purpose |
| --- | --- | --- |
| `/me <action>` | player | Send an action to the current chat channel. |
| `/msg <player, >team, >all or >admin> <message>` | player | Send a private, team or public message. |
| `/report <message>` | player | Send a report privately to the room moderators. |
| `/part [message]` | player | Leave this match with an optional parting message. |
| `/quit [message]` | player | Leave the match and return to the garage. |
| `/poll [status, kill, kick, ban, flagreset, set, vote or veto] [arguments]` | player | Call a vote, inspect a ballot or cast a vote. |
| `/vote <yes or no>` | player | Vote in the open poll. |

### Access

| Command | Access | Purpose |
| --- | --- | --- |
| `/grouplist` | player | List the groups available in this room. |
| `/groupperms [group]` | player | Show the commands available to a group. |
| `/showgroup [player]` | player | Show your groups or those of another player. |
| `/showperms [player]` | player | List effective permissions. |
| `/password <password>` | player | Authenticate with the configured host password. |

### Local

| Command | Access | Purpose |
| --- | --- | --- |
| `/bind [key down, up or both action]` | local | Inspect bindings or change a key action. |
| `/cmds` | local | List client and room commands. |
| `/debug [level]` | local | 0 off, 1 FPS, 2 frame times, 3 timing graph, 4 server corrections. |
| `/diff [pattern]` | local | Show changed settings. |
| `/dumpvars` | local | Export a snapshot of the current settings. |
| `/forceradar` | local | Toggle radar as an observer. |
| `/highlight [pattern]` | local | Highlight a word, wildcard or list such as (laser\|missile). Omit the pattern to clear it. |
| `/localset [variable or pattern] [value]` | local | Read or change preferences in this browser. |
| `/retexture` | local | Refresh surface textures on the GPU. |
| `/roampos [reset, send, degrees or x y z [yaw pitch zoom]]` | local | Inspect or set a spectator viewpoint. |
| `/savemsgs [-s] [-t] [filename]` | local | Save a local text copy of the console. |
| `/saveworld [-g] [-m] [-o] <filename>` | local | Save this map as a blueprint in the browser. |
| `/silence <player, * or ->` | local | Hide chat from one player, everyone (*) or guests (-) for this session. |
| `/unsilence <player, * or ->` | local | Remove a player, everyone (*) or guests (-) from your silence list. |

### Moderation

| Command | Access | Purpose |
| --- | --- | --- |
| `/kick <player> [reason]` | admin | Disconnect a player from the room. |
| `/kill <player> [reason]` | admin | Knock out a driver. Normal respawn rules apply. |
| `/mute <player>` | admin | Prevent a player from sending chat. |
| `/unmute <player>` | admin | Restore a player’s chat access. |
| `/mutelist` | admin | List muted players. |
| `/playerlist` | admin | List players and slot numbers. |
| `/idlist` | admin | List room identities and slots. |
| `/say <message>` | admin | Post a room announcement. |
| `/sendhelp <player> <page>` | admin | Send a help page to a player. |
| `/veto` | admin | Cancel an active or pending vote. |
| `/viewreports [filter]` | admin | Read this room’s player reports. |
| `/ban <player or address> <duration> <reason>` | admin | Block a player or network from joining this room. |
| `/banlist [filter]` | admin | List matching address bans. |
| `/unban <address>` | admin | Remove a room address ban. |
| `/checkip <address>` | admin | Check a supplied address against room rules. |
| `/hostban <host pattern> <duration> <reason>` | admin | Block a hostname in the room. |
| `/hostbanlist [filter]` | admin | List hostname bans. |
| `/hostunban <hostname>` | admin | Remove a hostname ban. |
| `/idban <player or +ID> <duration> <reason>` | admin | Block a room identity. |
| `/idbanlist [filter]` | admin | List blocked identities. |
| `/idunban <ID>` | admin | Remove an identity ban. |
| `/masterban <list, flush or reload>` | admin | Manage the host’s blocklist copy for this room. |

### Match

| Command | Access | Purpose |
| --- | --- | --- |
| `/countdown [seconds, pause, resume or cancel]` | admin | Manage the round clock and pre-match countdown. |
| `/modcount <+seconds or -seconds>` | admin | Adjust the round clock. |
| `/flag <show, up, reset, give, take or drop> [arguments]` | admin | Manage flags. Use /flag reset for all flags or /help flag for specific targets. |
| `/record <start, stop, save, file, list, size, rate or stats> [arguments]` | admin | Record match snapshots and manage this room’s clips. |
| `/replay <list, load, play, loop, pause, skip, stats or stop> [arguments]` | admin | Review a clip without rewinding the live room. |

### Room

| Command | Access | Purpose |
| --- | --- | --- |
| `/gameover` | owner | End this round and show the result. |
| `/superkill` | owner | Disconnect everyone from the room. |
| `/shutdownserver` | owner | Close this game room for all participants. |
| `/handicap` | player | Display the score balance for each driver. |
| `/setgroup <player> <group>` | owner | Grant a permission group in this room. |
| `/removegroup <player> <group>` | owner | Revoke a granted permission group. |
| `/idletime [seconds]` | owner | View or set the idle time limit. |
| `/lagwarn [ms]` | owner | View or set the latency warning threshold. |
| `/lagdrop [warnings]` | owner | Set how many latency warnings trigger a disconnect. |
| `/jitterwarn [ms]` | owner | Set the warning threshold for changes in latency. |
| `/jitterdrop [warnings]` | owner | Set how many jitter warnings trigger a disconnect. |
| `/packetlosswarn [percent]` | owner | Set the warning threshold for missed heartbeat replies. |
| `/packetlossdrop [warnings]` | owner | Set how many loss warnings trigger a disconnect. |
| `/serverdebug [level]` | owner | Read or change room diagnostics. |
| `/reload [all, groups, bans, users, badwords or helpfiles]` | owner | Refresh the room’s host configuration. |
| `/listplugins` | owner | List loaded command extensions. |
| `/loadplugin <name> [options]` | owner | Enable a preinstalled room extension. |
| `/unloadplugin <name>` | owner | Disable a room extension. |
| `/reset <variable or *>` | owner | Restore a variable or all gameplay settings. |
| `/set [variable or pattern] [value]` | player | Read room settings. Owners can edit them. |
