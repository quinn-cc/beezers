#!/bin/sh
set -eu
dest=$(CDPATH='' cd -P -- "$(dirname -- "$0")" && pwd)
base=$(dirname "$dest")
if ! test -f "$dest/.installer" || test "$(basename "$dest")" != @COMMAND@; then
  echo "Run the uninstaller from the installed game directory." >&2; exit 1
fi
if test "${1:-}" != --quiet && command -v zenity >/dev/null && test -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}"; then
  zenity --question --title="@LABEL@" --ok-label=Uninstall --text="Remove @LABEL@? Your settings will be kept." || exit 0
fi
link="$HOME/.local/bin/@COMMAND@"
if test "$(readlink -- "$link" 2>/dev/null || true)" = "$dest/Beezers"; then
  rm -f -- "$link"
fi
rm -f -- "$base/applications/@ENTRY@" \
  "$base/icons/hicolor/scalable/apps/@COMMAND@.svg" "$base/icons/hicolor/256x256/apps/@COMMAND@.png"
for item in .installer LICENSES.txt README.md Beezers uninstall; do rm -f -- "$dest/$item"; done
rmdir -- "$dest" 2>/dev/null || true
if command -v update-desktop-database >/dev/null; then update-desktop-database "$base/applications" || true; fi
echo 'Removed @LABEL@. Kept settings, cache and exports.'
