import json
import re
import shutil
import sys
from pathlib import Path

root = Path(sys.argv[1])
gadget = Path(sys.argv[2])

lib = root / "lib" / "arm64-v8a"
lib.mkdir(parents=True, exist_ok=True)

shutil.copyfile(gadget, lib / "libfrida-gadget.so")
shutil.copyfile("gadget/kimi.js", lib / "libfrida-gadget.script.so")

config = {
    "interaction": {
        "type": "script",
        "path": "libfrida-gadget.script.so",
        "on_change": "reload"
    }
}

(lib / "libfrida-gadget.config.so").write_text(json.dumps(config))

manifest_path = root / "AndroidManifest.xml"
manifest = manifest_path.read_text()

if "android:extractNativeLibs=" in manifest:
    manifest = re.sub(
        r'android:extractNativeLibs="[^"]*"',
        'android:extractNativeLibs="true"',
        manifest
    )
else:
    manifest = manifest.replace(
        "<application ",
        '<application android:extractNativeLibs="true" ',
        1
    )

manifest_path.write_text(manifest)

activity = next(
    root.glob("smali*/com/unity3d/player/UnityPlayerActivity.smali"),
    None
)

if activity is None:
    raise SystemExit("UnityPlayerActivity.smali not found")

smali = activity.read_text()

if "frida-gadget" not in smali:
    load = '''
        const-string v0, "frida-gadget"
        invoke-static {v0}, Ljava/lang/System;->loadLibrary(Ljava/lang/String;)V
'''

    match = re.search(
        r"\.method static constructor <clinit>\(\)V.*?\.end method",
        smali,
        re.S
    )

    if match:
        block = match.group(0)
        block = block.replace(".locals 0", ".locals 1", 1)
        block = block.replace(".registers 0", ".registers 1", 1)

        directive = re.search(
            r"^[ \t]*\.(?:locals|registers) [0-9]+.*$",
            block,
            re.M
        )

        if directive:
            position = directive.end()
            block = block[:position] + load + block[position:]
        else:
            block = block.replace(
                ".method static constructor <clinit>()V",
                ".method static constructor <clinit>()V\n.locals 1" + load,
                1
            )

        smali = smali[:match.start()] + block + smali[match.end():]
    else:
        smali += '''
.method static constructor <clinit>()V
    .locals 1
    const-string v0, "frida-gadget"
    invoke-static {v0}, Ljava/lang/System;->loadLibrary(Ljava/lang/String;)V
    return-void
.end method
'''

    activity.write_text(smali)

print("Kimi Gadget injected successfully")

