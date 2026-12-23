// Finding and starting Chrome for the CDP tools (tools/cdp.mjs, tools/e2e/run.mjs, trailer/lib/cdp.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Chrome/Chromium binary: $CHROME_PATH, else the usual install locations on macOS, Windows and Linux. */
export function chromeBinary() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const c = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]
    : process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].flatMap((n) => dirs.map((d) => path.join(d, n)));
  const hit = c.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('no Chrome found; set CHROME_PATH');
  return hit;
}

/** Flags for a test Chrome: its own profile and debugging port, nothing running in the background, and no
 *  timer throttling (the suites and the trailer time animations against the page's clock). */
export function chromeFlags({ profile, port, headless = true, size = '1512,982' }) {
  return [
    `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
    '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--disable-extensions',
    '--password-store=basic', '--use-mock-keychain', '--force-color-profile=srgb',
    `--window-size=${size}`,
    ...(headless ? ['--headless=new', '--autoplay-policy=no-user-gesture-required'] : []),
  ];
}
