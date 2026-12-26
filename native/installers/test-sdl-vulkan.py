"""Exercise the installed Windows SDL window path that --help and offscreen tests skip."""

import ctypes as c
import os
from pathlib import Path
import sys

SDL_INIT_VIDEO = 0x20
SDL_WINDOW_HIDDEN = 0x8
SDL_WINDOW_VULKAN = 0x10000000


def probe(sdl, platform_extension):
    sdl.SDL_GetError.restype = c.c_char_p
    sdl.SDL_CreateWindow.restype = c.c_void_p
    sdl.SDL_SetMainReady()
    if sdl.SDL_Init(SDL_INIT_VIDEO) != 0:
        raise RuntimeError(sdl.SDL_GetError())
    window = None
    try:
        flags = SDL_WINDOW_HIDDEN | SDL_WINDOW_VULKAN
        window = sdl.SDL_CreateWindow(b"Beezers installer test", 0, 0, 320, 200, flags)
        if not window:
            raise RuntimeError("SDL_CreateWindow", sdl.SDL_GetError())
        count = c.c_uint()

        def extensions(names):
            if not sdl.SDL_Vulkan_GetInstanceExtensions(c.c_void_p(window), c.byref(count), names):
                raise RuntimeError(sdl.SDL_GetError())

        extensions(None)
        names = (c.c_char_p * count.value)()
        extensions(names)
        if platform_extension not in names:
            raise RuntimeError("SDL did not request the platform surface extension", list(names))
    finally:
        if window:
            sdl.SDL_DestroyWindow(c.c_void_p(window))
        sdl.SDL_Quit()


if __name__ == "__main__":
    root = Path(sys.argv[1]).resolve(strict=True)
    # Use the packaged software driver only in this process on GPU-less CI runners.
    driver = root / "panel" / "vk_swiftshader.dll"
    os.environ["SDL_VULKAN_LIBRARY"] = str(driver.resolve(strict=True))
    os.environ["SDL_VIDEODRIVER"] = "windows"
    loader = c.CDLL(str(root / "vulkan-1.dll"))
    probe(c.CDLL(str(root / "SDL2.dll")), b"VK_KHR_win32_surface")
