#!/usr/bin/env bash
# Manually promote a locally staged release. There is no deployment endpoint.
set -euo pipefail
if [[ $EUID != 0 || $# != 1 || ! $1 =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo 'Run as root with a version such as v2.3.0' >&2
  exit 2
fi
cd /opt/beezers
exec 9>.promotion-lock
flock -n 9 || { echo 'Another release is in progress' >&2; exit 1; }
version=$1
build="/opt/beezers/builds/$version"
downloads="/opt/beezers/releases/$version"
old_build=$(readlink -e current)
old_downloads=$(readlink -e downloads)
test -f "$build/Beezers.mjs"
test -f "$build/dist/web/index.html"
test -f "$downloads/manifest.json"

# Only promote a matching host and download set. Read each large file once.
python3 - "$version" "$build" "$downloads" <<'PY'
import hashlib, json, pathlib, sys, zipfile
version, build, downloads = sys.argv[1:]
root = pathlib.Path(downloads)
app = pathlib.Path(build)
def check(ok, part):
    if not ok:
        raise SystemExit("Release check failed for " + part)
manifest = json.loads((root / 'manifest.json').read_text())
check('v' + manifest['version'] == version, 'version')
wanted = {'Beezers-' + f for f in ('Server.zip', 'Linux-x64.deb', 'Linux-x64.run',
                                  'Windows-x64.exe', 'macOS-arm64.pkg')}
check({a['name'] for a in manifest['files']} == wanted, 'asset list')
sums = {}
for item in manifest['files']:
    f = root / item['name']
    check(f.is_file() and not f.is_symlink() and f.stat().st_size == item['bytes'], f.name)
    with f.open('rb') as handle:
        digest = hashlib.file_digest(handle, 'sha256').hexdigest()
    check(digest == item['sha256'], f.name)
    sums[f.name] = digest
check(set((root/'SHA256SUMS').read_text().splitlines()) == {d+'  '+k for k,d in sums.items()}, 'checksums')
with zipfile.ZipFile(root/'Beezers-Server.zip') as archive:
    paths = {p.relative_to(app).as_posix() for p in app.rglob('*') if p.is_file()}
    check({'Beezers/'+p for p in paths} == {f.filename for f in archive.infolist() if not f.is_dir()}, 'host files')
    for name in paths:
        check((app/name).read_bytes() == archive.read('Beezers/'+name), name)
PY
health() {
  curl --noproxy '*' --fail --silent --max-time 2 http://127.0.0.1:4173/health
}
health | python3 -c '
import json, sys
status = json.load(sys.stdin)
if status["status"] != "up" or status["clients"] or status["rooms"]:
    raise SystemExit("Cannot switch while rooms or clients are active")
'
promote() {
  ln -s "$1" ".current.$$"
  ln -s "$2" ".downloads.$$"
  mv -Tf ".current.$$" current
  mv -Tf ".downloads.$$" downloads
  systemctl restart beezers
}
rollback() {
  echo "Reverting to $old_build" >&2
  rm -f ".current.$$" ".downloads.$$"
  promote "$old_build" "$old_downloads"
}
trap rollback EXIT
trap 'exit 1' HUP INT TERM
promote "$build" "$downloads"
for (( i=0; i<30; i++ )); do
  if status=$(health) && python3 -c '
import json, sys, urllib.request
s = json.loads(sys.argv[1])
with urllib.request.urlopen("http://127.0.0.1:4173/downloads/manifest.json", timeout=3) as response:
    manifest = json.load(response)
if not (s["status"] == "up" and s["downloads"] and s["community"] and "v"+manifest["version"] == sys.argv[2]):
    sys.exit(1)
' "$status" "$version"; then
    trap - EXIT
    echo "Live $version. Previous build $old_build"
    exit 0
  fi
  sleep 0.5
done
exit 1
