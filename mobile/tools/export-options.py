"""Construct a manual export recipe only for the intended App Store application."""
import datetime
import json
import os
from pathlib import Path
import plistlib
import sys
import uuid

folder = Path(sys.argv[1])
team = os.environ["IOS_TEAM_ID"]
metadata = json.loads(Path("artifacts/phone/build.json").read_text())
if metadata["build"] != int(os.environ["BEEZERS_BUILD_NUMBER"]):
    raise ValueError("Mismatched build number")
profile = plistlib.loads((folder / "profile.plist").read_bytes())
bundle = "io.beezers.game"
identifier = str(uuid.UUID(profile["UUID"])).upper()
rights = profile["Entitlements"]
if (team not in profile["TeamIdentifier"]
        or rights["application-identifier"] != team + "." + bundle
        or rights.get("get-task-allow")
        or profile.get("ProvisionsAllDevices")
        or "ProvisionedDevices" in profile
        or profile["ExpirationDate"].replace(tzinfo=datetime.timezone.utc) <= datetime.datetime.now(datetime.timezone.utc)):
    raise ValueError("Provide an active App Store distribution profile for io.beezers.game")
options = {
    "method": "app-store-connect", "destination": "export", "signingStyle": "manual",
    "teamID": team, "signingCertificate": "Apple Distribution",
    "provisioningProfiles": {bundle: identifier}, "manageAppVersionAndBuildNumber": False,
}
(folder / "Export.plist").write_bytes(plistlib.dumps(options))
print(identifier)
