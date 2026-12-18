"""Measure input to pixels in a private test display. Never inspect a user's desktop."""
import ctypes as c
import json
from math import ceil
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
if samples < 1:
    raise ValueError("Expected a positive sample count")


width, height = map(int, os.environ.get("UI_SIZE", "1280x720").split("x"))
sx, sy = width / 1280, height / 720


# Probe positions are expressed in reference units, then scaled to the test display.
def capture(area):
    x, y, w, h = area
    x, y, w, h = round(x * sx), round(y * sy), 4 * round(w * sx / 4), round(h * sy)
    im = x11.XGetImage(conn, root, x, y, w, h, c.c_ulong(-1), 2)
    if not im:
        raise RuntimeError("No image on test display")
    pixels = c.string_at(im.contents.pixels, w * h * 4)[1::16]
    x11.XDestroyImage(im)
    return pixels


def move(x, y):
    xtest.XTestFakeMotionEvent(conn, 0, round(x * sx), round(y * sy), 0)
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
    focus = round(area[2] * sx / 4) * round(48 * sy) if folded else len(previous)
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
                      "p95Ms": sorted(items)[ceil(.95 * len(items)) - 1], "samples": items}), flush=True)


def gold(pixels, offset):
    b, g, r = pixels[offset:offset+3]
    return r > 204 and 174 < g and 105 < b < 214 and r - b > 43


def match_settings():
    # Resume is gold. Locate its left side, then press Settings in the
    # following row. The title may wrap differently at different DPI.
    response((575, 350, 130, 48), "Escape", 18)
    sleep(.35)
    x = round(width * .43)
    im = x11.XGetImage(conn, root, x, 0, 1, height, c.c_ulong(-1), 2)
    if not im:
        raise RuntimeError("Missing match menu image")
    pixels = c.string_at(im.contents.pixels, height * 4)
    x11.XDestroyImage(im)
    top = None
    for row in range(height // 3, height):
        if gold(pixels, row * 4):
            if top is None:
                top = row
        elif top is not None:
            span = row - top
            if span > height / 30:
                move(x / sx, (row + span * .73) / sy)
                sleep(.1)
                response((x / sx - 12, (top + span * .3) / sy, 24, 10), 1, 50)
                return
            top = None
    raise RuntimeError("Cannot find Resume")


def selected_tab():
    """Find the topmost wide gold tab, even if the previous layout recentered the panel."""
    x, y, w, h = width // 4, height // 12, width // 2, height // 2
    im = x11.XGetImage(conn, root, x, y, w, h, c.c_ulong(-1), 2)
    if not im:
        raise RuntimeError("Missing settings image")
    pixels = c.string_at(im.contents.pixels, w * h * 4)
    x11.XDestroyImage(im)
    for row in range(0, h, 3):
        left = None
        for col in range(0, w, 3):
            offset = (row*w + col)*4
            if gold(pixels, offset):
                if left is None:
                    left = col
            else:
                if left is not None and col - left > 78 and x + col < width * .55:
                    return (x + left) / sx, (y + row) / sy, (col - left) / sx
                left = None
    raise RuntimeError("Cannot find selected tab")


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
elif mode in ("tabs", "match-tabs"):
    if mode == "match-tabs":
        match_settings()
    else:
        move(1225, 44)
        sleep(.1)
        response((600, 320, 132, 65), 1, 18)
    sleep(.38)
    timings = []
    for i in range(samples):
        x, y, span = selected_tab()
        move(x + span * (1.55 if i % 2 == 0 else -.55), y + 12)
        sleep(.1)
        timings.append(response((x + 4, y + 5, span - 10, 14), 1, 34))
        sleep(.15 + (i * 17 % 65) * .001)
    report("switchMatchTabs" if mode == "match-tabs" else "switchTabs", timings)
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
