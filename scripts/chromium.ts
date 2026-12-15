import { chromium } from 'playwright'
export function launchBrowser(testPublicKey?: string) {
  // The opt-in Compose test pins one ephemeral Caddy certificate. No system
  // trust store or normal game connection is changed.
  const trusted = testPublicKey ? ['--ignore-certificate-errors-spki-list=' + testPublicKey] : []
  const gpu = process.env.GPU === '1'
  const automatic = process.env.GPU === 'default'
  const executablePath = process.env.CHROMIUM_BIN
  return chromium.launch({
    headless: true,
    ...(executablePath
      ? { executablePath, chromiumSandbox: true }
      : gpu || automatic
        ? { channel: 'chromium' }
        : {}),
    args:
      gpu || automatic
        ? [
            ...trusted,
            '--enable-gpu',
            ...(gpu ? ['--use-angle=gl'] : []),
            ...(process.env.UNCAPPED === '1' ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []),
          ]
        : [...trusted, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: gpu
      ? { ...process.env, __NV_PRIME_RENDER_OFFLOAD: '1', __GLX_VENDOR_LIBRARY_NAME: 'nvidia' }
      : process.env,
  })
}
