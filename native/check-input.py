"""Drive a test client on a new, private Xvfb connection."""
import ctypes as c
import os
import sys
import time

# The check harness acquires this number from Xvfb's displayfd pipe.
number = os.environ["BEEZERS_TEST_DISPLAY"]
if not number.isdecimal() or os.environ["DISPLAY"] != ":" + number:
    raise RuntimeError("Expected the private test display")
x11 = c.CDLL("libX11.so.6")
xtest = c.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = c.c_void_p
d = c.c_void_p(x11.XOpenDisplay(None))
if not d.value:
    raise RuntimeError("Cannot open test display")


def check_cursor(action, x, y):
    """Read the OS cursor, which is deliberately absent from Vulkan screenshots."""
    class Image(c.Structure):
        _fields_ = [
            ("x", c.c_short), ("y", c.c_short),
            ("width", c.c_ushort), ("height", c.c_ushort),
            ("hot_x", c.c_ushort), ("hot_y", c.c_ushort),
            ("serial", c.c_ulong), ("pixels", c.POINTER(c.c_ulong)),
        ]

    fixes = c.CDLL("libXfixes.so.3")
    fixes.XFixesGetCursorImage.restype = c.POINTER(Image)

    def pixels():
        image = fixes.XFixesGetCursorImage(d)
        try:
            pos = image.contents
            assert (pos.x, pos.y) == (x, y), "The hotspot moved"
            rgba = [pixel & 0xffffffff for pixel in pos.pixels[:pos.width * pos.height]]
            return (pos.width, pos.height, pos.hot_x, pos.hot_y), rgba
        finally:
            x11.XFree(image)

    def button(down):
        xtest.XTestFakeButtonEvent(d, 1, down, 0)
        x11.XSync(d, False)
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            view = pixels()
            changed = view != idle
            if changed == down:
                assert view[0] == idle[0], "Press should preserve the cursor hotspot"
                return
            time.sleep(0.01)
        raise RuntimeError("Cursor failed to change on " + ("press" if down else "release"))

    xtest.XTestFakeMotionEvent(d, 0, x, y, 0)
    x11.XSync(d, False)
    # The offscreen panel posts cursor changes after hit testing in WebKit.
    deadline = time.monotonic() + 3
    while True:
        idle = pixels()
        size, colors = idle
        hotspot = {"hover": (10, 5), "grab": (13, 14), "cursor": (13, 13)}[action]
        if size == (27, 27, *hotspot):
            assert colors[hotspot[1] * 27 + hotspot[0]] == 0xFFFFBD36, sorted(map(hex, set(colors)))
            assert 0xFFFFFBE3 in colors and 0xFF091A1D in colors
            if action == "hover":
                return
            break
        assert time.monotonic() < deadline, (action, size)
        time.sleep(0.01)
    try:
        button(True)
    finally:
        button(False)


for key in sys.argv[1:]:
    action, name = key.split(":", maxsplit=1)
    if action in ("cursor", "grab", "hover"):
        check_cursor(action, *map(int, name.split(",")))
        continue
    if action == "resize":
        # Xvfb has no window manager. Find the game under the pointer.
        window = c.c_ulong()
        root = c.c_ulong()
        point = [c.c_int() for _ in range(5)]
        x11.XQueryPointer(d, x11.XDefaultRootWindow(d), c.byref(root), c.byref(window),
                          *(c.byref(n) for n in point))
        if not window.value:
            raise RuntimeError("No game under the pointer")
        x11.XMoveResizeWindow(d, window, *map(int, name.split(",")))
        continue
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

