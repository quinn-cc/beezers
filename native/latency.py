"""Measure input to pixels in a private test display. Never inspect a user's desktop."""
import ctypes as c
import json
import os
from statistics import median
import sys
from time import monotonic, sleep

screen = os.environ["BEEZERS_TEST_DISPLAY"]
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
samples = int(os.environ.get("SAMPLES", "20"))


# Read the green channel of a small interior patch at 1280x720.
def capture(area):
    x, y, w, h = area
    im = x11.XGetImage(conn, root, x, y, w, h, c.c_ulong(-1), 2)
    if not im:
        raise RuntimeError("No image on test display")
    pixels = c.string_at(im.contents.pixels, w * h * 4)[1::16]
    x11.XDestroyImage(im)
    return pixels


def move(x, y):
    xtest.XTestFakeMotionEvent(conn, 0, x, y, 0)
    x11.XSync(conn, False)


def delta(current, previous):
    return sum(abs(a-b) for a, b in zip(current, previous)) / len(previous)


def response(area, action, threshold, folded=None):
    if isinstance(action, str):
        key = x11.XKeysymToKeycode(conn, x11.XStringToKeysym(action.encode()))
        if not key:
            raise RuntimeError(f"No {action} key")
        event = xtest.XTestFakeKeyEvent
    else:
        key = action
        event = xtest.XTestFakeButtonEvent
    previous = capture(area)
    # A single X11 read observes both the menu and the folded console on
    # the same displayed frame. Time the top 48 rows of this taller probe.
    focus = area[2] * 48 // 4 if folded else len(previous)
    start = monotonic()
    event(conn, key, True, 0)
    event(conn, key, False, 0)
    x11.XFlush(conn)
    while monotonic() - start < 1.8:
        current = capture(area)
        elapsed = monotonic() - start
        change = delta(current[:focus], previous[:focus])
        if change > threshold:
            return round(elapsed * 1000, 2)
        if folded and delta(current[-len(folded):], folded) < 8:
            raise RuntimeError("Hidden console flashed before the Escape menu")
        sleep(.001)
    raise RuntimeError(f"No response to {action} in {area}, mean intensity {sum(previous)/len(previous):.2f}, delta {change:.2f}")


def report(label, items):
    print(json.dumps({"event": label, "medianMs": round(median(items), 2),
                      "p95Ms": sorted(items)[int(.95 * len(items))], "samples": items}), flush=True)


def panel(label, action, area):
    # Time the visible dialog, not the pointer hover, sound or state change.
    # Open from the field or lobby, then dismiss one layer with Escape.
    opened, closed = [], []
    for i in range(samples):
        if mode == "settings":
            move(1225, 44)
            sleep(.09)
        opened.append(response(area, action, 18))
        sleep(.19 + (i * 29 % 80) * .001)
        closed.append(response(area, "Escape", 18))
        sleep(.19 + (i * 17 % 50) * .001)
    report("open" + label, opened)
    report("dismiss" + label, closed)


if mode == "escape":
    panel("Menu", "Escape", (575, 350, 130, 48))
    console = (576, 610, 128, 36)
    visible = capture(console)
    response(console, "c", 12)
    sleep(.2)
    for _ in range(3):
        response((576, 350, 128, 296), "Escape", 18, folded=visible)
        sleep(.2)
        response((576, 350, 128, 48), "Escape", 18)
        sleep(.2)
elif mode == "commands":
    panel("Commands", "slash", (530, 350, 220, 48))
elif mode == "settings":
    panel("Settings", 1, (600, 320, 132, 65))
elif mode in ("console", "guide"):
    if mode == "guide":
        move(204, 535)
        sleep(.18)
        report("openGuide", [response((560, 379, 170, 44), 1, 13)])
        move(740, 462)
        sleep(.6)
    timings = []
    for i in range(samples):
        if mode == "guide":
            timings.append(response((410, 383, 436, 67), 5 if (i // 6) % 2 == 0 else 4, 3))
        else:
            timings.append(response((555, 610, 184, 36), "c", 12))
        sleep(.149 + (i * 29 % 75) * .001)
    report(mode, timings)
else:
    raise RuntimeError(f"Unknown mode {mode}")
x11.XCloseDisplay(conn)
