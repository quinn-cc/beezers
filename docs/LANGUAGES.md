# Game languages

Choose **Settings → Gameplay → Language** from the main menu or a match. Selecting a language updates the game immediately. The choice stays in the local profile, so switching game servers does not change it.

**Automatic** uses the first supported entry in the browser’s language list or the desktop’s SDL locale list. It recognizes regional preferences such as `es-MX` and `fr_CA.UTF-8`. A browser language change takes effect while the game is running. Restart the desktop game after changing the system language. Choose **English** to keep it in English on any device regardless of its locale.

English is the source and fallback. The browser requests only the selected translation. If no preferred language matches, a translation fails to load or a phrase is missing, the original English text remains available. Desktop packages include Spanish and French locally.

## Scope

The menu, sign-in and reset forms, lobby, game settings, guide, in-game reporting, HUD and built-in match messages use the same translations on both clients. Flag search accepts names and descriptions in English or the active language. The same flag codes, team identifiers, bindings and server commands work in every language.

Player names, chat, room codes and server-authored text stay as sent. A new mod can supply its own display text. The website’s community and administration pages and platform startup dialogs are separate from the in-game interface.

## Adding a language

1. Register the language code and native name in [languages.ts](../src/client/languages.ts). Add its local import to [i18n.ts](../src/client/i18n.ts).
2. Copy a [language pack](../src/client/locales/) and translate the values. Keep the English keys, placeholders and significant whitespace. Add the pack to the test registry in [languages.test.ts](../tests/languages.test.ts).
3. Check the rendering of the language’s characters with the bundled fonts. Check long labels in small windows, key hints at high HUD scale and the touch layout.
4. Run the checks below. The browser test uses the production bundles and a local server.

```sh
npm run check
node --import tsx --test tests/languages.test.ts
npm run build
npm run test:languages
npm run test:hud
```

## Writing display text

Call `tr` during rendering so changes take effect without reloading. Use complete phrases with named values. Keep typed text and identifiers out of the lookup key.

```ts
tr('{name} wins!', { name: winner.name })
quantity(count, '{count} hit', '{count} hits')
```

The helpers format numbers and choose the singular or plural form with the active locale. Add a new string to both packs when adding an English label. The tests check literal calls in the two clients, stock flag actions, map descriptions, control labels, mode text and placeholder parity.

A flag defines its Use action in `use.description`. Dimension Door can supply `use.activeDescription` for the second press. Add the display text to the translation packs alongside the flag name and description. The HUD supplies the current input hint. See the [blueprint guide](BLUEPRINTS.md).
