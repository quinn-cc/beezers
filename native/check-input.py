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
    """Read the windowed SDL pointer independently of the game image."""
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


def check_fullscreen(action, x, y):
    """XGetImage samples only the framebuffer, excluding the OS cursor."""
    x11.XGetImage.restype = c.c_void_p
    root = x11.XDefaultRootWindow(d)
    gold, ink, ivory = 0xffbd36, 0x091a1d, 0xfffbe3

    def check(down):
        expected = [gold, ink, ivory if action == "full-hover" else ink,
                    gold if down else ivory, gold if down else ink]
        deadline = time.monotonic() + 3
        while True:
            image = c.c_void_p(x11.XGetImage(d, root, x, y-4, 6, 9, c.c_ulong(-1), 2))
            assert image.value, "Missing fullscreen window"
            try:
                colors = [x11.XGetPixel(image, u, v) & 0xffffff for u, v in
                          ((0, 4), (2, 4), (0, 0), (0, 8), (4, 4))]
            finally:
                x11.XDestroyImage(image)
            if colors == expected:
                return
            assert time.monotonic() < deadline, (action, down, x, y, colors, expected)
            time.sleep(0.01)

    xtest.XTestFakeMotionEvent(d, 0, x, y, 0)
    x11.XSync(d, False)
    check(False)
    if action == "full-grab":
        try:
            xtest.XTestFakeButtonEvent(d, 1, True, 0)
            check(True)
        finally:
            xtest.XTestFakeButtonEvent(d, 1, False, 0)
        check(False)


for key in sys.argv[1:]:
    action, name = key.split(":", maxsplit=1)
    if action in ("full-grab", "full-hover"):
        check_fullscreen(action, *map(int, name.split(",")))
        continue
    if action in ("cursor", "grab", "hover"):
        check_cursor(action, *map(int, name.split(",")))
        continue
    if action == "paste":
        # Serve the invite on the private Xvfb clipboard while WebKit requests it.
        os.environ["GDK_BACKEND"] = "x11"
        gtk = c.CDLL("libgtk-3.so.0")
        gtk.gtk_init(None, None)
        gtk.gdk_atom_intern_static_string.restype = c.c_void_p
        gtk.gtk_clipboard_get.restype = c.c_void_p
        atom = c.c_void_p(gtk.gdk_atom_intern_static_string(b"CLIPBOARD"))
        clipboard = c.c_void_p(gtk.gtk_clipboard_get(atom))
        gtk.gtk_clipboard_set_text(clipboard, name.encode(), -1)
        for symbol, pressed in [(b"Control_L", True), (b"v", True), (b"v", False), (b"Control_L", False)]:
            code = x11.XKeysymToKeycode(d, x11.XStringToKeysym(symbol))
            xtest.XTestFakeKeyEvent(d, code, pressed, 10)
        x11.XSync(d, False)
        deadline = time.monotonic() + 1
        while time.monotonic() < deadline:
            gtk.gtk_main_iteration_do(False)
            time.sleep(0.005)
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

