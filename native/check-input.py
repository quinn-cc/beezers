"""Drive a test client on a new, private Xvfb connection."""
import ctypes as c
import os
import sys

# The check harness acquires this number from Xvfb's displayfd pipe.
number = os.environ.get("BEEZERS_TEST_DISPLAY") or os.environ["SKY_TEST_DISPLAY"]
if not number.isdecimal() or os.environ["DISPLAY"] != ":" + number:
    raise RuntimeError("Expected the private test display")
x11 = c.CDLL("libX11.so.6")
xtest = c.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = c.c_void_p
d = c.c_void_p(x11.XOpenDisplay(None))
if not d.value:
    raise RuntimeError("Cannot open test display")
for key in sys.argv[1:]:
    action, name = key.split(":", maxsplit=1)
    if action in ("click", "move", "drag", "wheel"):
        x, y, *rest = [int(n) for n in name.split(",")]
        xtest.XTestFakeMotionEvent(d, 0, x, y, 0)
        if action != "move":
            button = (4 if rest[0] > 0 else 5) if action == "wheel" else 1
            for _ in range(abs(rest[0]) if action == "wheel" else 1):
                xtest.XTestFakeButtonEvent(d, button, True, 8)
                if action == "drag":
                    xtest.XTestFakeMotionEvent(d, 0, *rest, 18)
                xtest.XTestFakeButtonEvent(d, button, False, 8)
        continue
    code = x11.XKeysymToKeycode(d, x11.XStringToKeysym(name.encode()))
    if not code:
        raise RuntimeError("Missing keysym " + name)
    if action != "up":
        xtest.XTestFakeKeyEvent(d, code, True, 0)
    if action != "down":
        xtest.XTestFakeKeyEvent(d, code, False, 0)
x11.XSync(d, False)
x11.XCloseDisplay(d)

