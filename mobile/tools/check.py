"""Check the actual mobile container, including its bundled offline simulation."""
import hashlib
import json
from pathlib import Path
import sys
from zipfile import ZipFile

metadata = json.loads(Path("artifacts/phone/build.json").read_text())
for name in sys.argv[1:]:
    with ZipFile(name) as archive:
        assert archive.testzip() is None, "Corrupt archive"
        files = set(archive.namelist())
        if name.endswith(".aab"):
            assert {"BundleConfig.pb", "base/manifest/AndroidManifest.xml", "base/dex/classes.dex"} <= files
            prefix = "base/assets/"
        elif name.endswith(".apk"):
            assert {"AndroidManifest.xml", "classes.dex"} <= files
            prefix = "assets/"
        else:
            roots = [p for p in files if p.endswith("/Beezers.app/Game/index.html") or p=="Beezers.app/Game/index.html"]
            assert len(roots) == 1, roots
            prefix = roots[0][:-len("index.html")]
            app = prefix[:-len("Game/")]
            assert {app+"Info.plist", app+"Beezers", app+"Assets.car", app+"PrivacyInfo.xcprivacy"} <= files
        for path, digest in metadata["hashes"].items():
            assert hashlib.sha256(archive.read(prefix + path)).hexdigest()==digest, path
        expected_wavs = {prefix+"sounds/"+v["name"]: v["sha256"] for v in json.loads(Path("scripts/wav-manifest.json").read_text()).values()}
        assert {p:hashlib.sha256(archive.read(p)).hexdigest() for p in files if p.lower().endswith(".wav")} == expected_wavs
        assert {prefix+"sounds/"+name for name in ("NOTICE.txt","MPL-2.0.txt")} <= files
        blocked=(".env",".jks",".keystore",".p12",".p8",".pem",".sqlite",".map")
        assert not any(p.lower().endswith(blocked) for p in files)
        print(name, "verified", len(metadata["hashes"]), "bundled files")
