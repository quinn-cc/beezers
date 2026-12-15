#!/bin/sh
set -eu
dest=$(CDPATH='' cd -P -- "$(dirname -- "$0")" && pwd)
base=$(dirname "$dest")
if ! test -f "$dest/.installer" || test "$(basename "$dest")" != beezers; then
  echo "Run the uninstaller from the installed game directory." >&2; exit 1
fi
if test "${1:-}" != --quiet && command -v zenity >/dev/null && test -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}"; then
  zenity --question --title=Beezers --ok-label=Uninstall --text="Remove Beezers? Your settings will be kept." || exit 0
fi
rm -f -- "$base/applications/io.github.quinn_cc.Beezers.desktop" \
  "$base/icons/hicolor/scalable/apps/beezers.svg" "$base/icons/hicolor/256x256/apps/beezers.png"
for item in .installer LICENSES.txt README.md Beezers uninstall; do rm -f -- "$dest/$item"; done
rmdir -- "$dest" 2>/dev/null || true
if command -v update-desktop-database >/dev/null; then update-desktop-database "$base/applications" || true; fi
echo 'Removed Beezers. Kept settings, cache and exports.'
