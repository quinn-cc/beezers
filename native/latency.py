"""Measure input to pixels in a private test display. Never inspect a user's desktop."""
import ctypes as c
import json
import os
from statistics import median
import sys
from time import monotonic, sleep

screen = os.environ.get("BEEZERS_TEST_DISPLAY") or os.environ["SKY_TEST_DISPLAY"]
if not screen.isdecimal() or os.environ["DISPLAY"] != ":" + screen:
    raise RuntimeError("Expected a private test display")
x11 = c.CDLL("libX11.so.6")
xtest = c.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = c.c_void_p
conn = c.c_void_p(x11.XOpenDisplay(None))
if not conn.value:
    raise RuntimeError("Cannot open test display")
x11.XDefaultRootWindow.restype = c.c_ulong
root = c.c_ulong(x11.XDefaultRootWindow(conn))


class Image(c.Structure):
    _fields_ = [("width", c.c_int), ("height", c.c_int), ("offset", c.c_int),
                ("format", c.c_int), ("pixels", c.c_void_p)]


x11.XGetImage.restype = c.POINTER(Image)
mode = sys.argv[1]
key = x11.XKeysymToKeycode(conn, x11.XStringToKeysym(b"c"))
if not key:
    raise RuntimeError("No c key")
# At 1280x720 the console body and middle guide card both have generous
# margins. Read the green channel of a small patch of their interior.
def capture(area):
    x, y, w, h = area
    im = x11.XGetImage(conn, root, x, y, w, h, c.c_ulong(-1), 2)
    if not im:
        raise RuntimeError("No image on test display")
    pixels = c.string_at(im.contents.pixels, w * h * 4)[1::16]
    x11.XDestroyImage(im)
    return pixels


def actuate(button, pressed):
    if button:
        xtest.XTestFakeButtonEvent(conn, button, pressed, 0)
    else:
        xtest.XTestFakeKeyEvent(conn, key, pressed, 0)
    x11.XFlush(conn)


def response(area, button=0, threshold=8):
    previous = capture(area)
    start = monotonic()
    actuate(button, True)
    actuate(button, False)
    while monotonic() - start < 1.8:
        current = capture(area)
        elapsed = monotonic() - start
        delta = sum(abs(a-b) for a, b in zip(current, previous)) / len(previous)
        if delta > threshold:
            return round(elapsed * 1000, 2)
        sleep(.001)
    raise RuntimeError(f"No response to {button} in {area}, mean intensity {sum(previous)/len(previous):.2f}, delta {delta:.2f}")


def report(label, items):
    print(json.dumps({"event": label, "medianMs": median(items),
                      "p95Ms": sorted(items)[int(.95 * len(items))], "samples": items}), flush=True)


if mode == "guide":
    xtest.XTestFakeMotionEvent(conn, 0, 204, 535, 0)
    x11.XSync(conn, False)
    sleep(.18)
    report("openGuide", [response((560, 379, 170, 44), 1, 13)])
    xtest.XTestFakeMotionEvent(conn, 0, 740, 462, 0)
    x11.XSync(conn, False)
    sleep(.6)
timings = []
for i in range(int(os.environ.get("SAMPLES", "20"))):
    if mode == "guide":
        timings.append(response((410, 383, 436, 67), 5 if (i // 6) % 2 == 0 else 4, 3))
    else:
        timings.append(response((555, 610, 184, 36), 0, 12))
    sleep(.149 + (i * 29 % 75) * .001)
report(mode, timings)
x11.XCloseDisplay(conn)
