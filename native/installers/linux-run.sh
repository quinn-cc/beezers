#!/bin/sh
# Per-user installer. The binary archive starts after the last line of this script.
set -eu
umask 022
base=${XDG_DATA_HOME:-"$HOME/.local/share"}
dest="$base/beezers"
desktop="$base/applications/io.github.quinn_cc.Beezers.desktop"
icons="$base/icons/hicolor"
case "$base" in /*) ;; *) echo "Set an absolute XDG_DATA_HOME." >&2; exit 1;; esac
case "$base" in *'"'*|*'`'*|*'$'*|*'\'*|*'%'*|*'
'*) echo "Choose a data directory without shell special characters." >&2; exit 1;; esac
quiet=0
case "${1:-}" in
  --quiet|--yes) quiet=1 ;;
  --help) echo "Install Beezers @VERSION@ for this user. Run with --quiet for unattended setup, --uninstall to remove the game."; exit 0;;
  --uninstall) if test -f "$dest/.installer"; then exec "$dest/uninstall" --quiet; fi
               echo "No Beezers installation found." >&2; exit 1;;
  '') ;;
  *) echo "Unknown installer option. Try --help." >&2; exit 1;;
esac
if test "$(uname -m)" != x86_64; then echo "Use the Linux x86-64 build on an x86-64 PC." >&2; exit 1; fi
if test -L "$dest" || { test -e "$dest" && ! test -f "$dest/.installer"; }; then
  echo "An unrelated folder already exists at $dest." >&2; exit 1
fi
gui=0
if test "$quiet" = 0 && command -v zenity >/dev/null && test -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}"; then
  gui=1
  zenity --question --title=Beezers --ok-label=Install --text="Install Beezers @VERSION@ for your account? Your settings and replays will be kept." || exit 0
fi
mkdir -p "$base" "$(dirname "$desktop")" "$icons/scalable/apps" "$icons/256x256/apps"
staging=$(mktemp -d "$base/.beezers-install.XXXXXXXX")
trap 'rm -rf -- "$staging"' EXIT
trap 'exit 1' HUP INT TERM
line=$(awk '/^__BEEZERS_PAYLOAD__$/ { print NR + 1; exit }' "$0")
tail -n +"$line" "$0" > "$staging/game.tar.gz"
if ! (cd "$staging" && echo "@DIGEST@  game.tar.gz" | sha256sum -c --status -); then
  echo "The installer is incomplete or damaged. Download it again." >&2
  exit 1
fi
tar xzf "$staging/game.tar.gz" -C "$staging"
if ! "$staging/Beezers" --help >/dev/null; then
  echo "The system needs Vulkan, SDL2, WebKitGTK 4.1 and a compatible Linux runtime." >&2
  if test "$gui" = 1; then zenity --error --title=Beezers --text="Could not load the game. Check Vulkan, SDL2 and WebKitGTK 4.1, or install the Debian package to resolve dependencies."; fi
  exit 1
fi
mkdir -p "$dest"
printf '%s\n' '@VERSION@' > "$staging/.installer"
for item in .installer LICENSES.txt README.md uninstall Beezers; do mv -fT "$staging/$item" "$dest/$item"; done
mv -fT "$staging/beezers.svg" "$icons/scalable/apps/beezers.svg"
mv -fT "$staging/beezers.png" "$icons/256x256/apps/beezers.png"
{
  grep -v '^Exec=' "$staging/beezers.desktop"
  printf 'Exec="%s/Beezers"\n' "$dest"
} > "$staging/launcher"
mv -fT "$staging/launcher" "$desktop"
if command -v update-desktop-database >/dev/null; then update-desktop-database "$base/applications" || true; fi
printf 'Installed Beezers @VERSION@. Start it from Applications or run "%s/Beezers".\n' "$dest"
if test "$gui" = 1 && zenity --question --title=Beezers --ok-label=Play --cancel-label=Close --text="Beezers is installed. Play now?"; then
  "$dest/Beezers" </dev/null >/dev/null 2>&1 &
fi
exit 0
__BEEZERS_PAYLOAD__
