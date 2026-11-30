import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../dist', import.meta.url));
const contentTypes = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
};

const server = createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    const path = decodeURIComponent(pathname);
    const file = resolve(root, `.${path}${path.endsWith('/') ? 'index.html' : ''}`);
    if (!file.startsWith(root + sep)) throw new Error('Invalid asset path');
    const body = await readFile(file);
    response.setHeader('Content-Type', contentTypes[extname(file)] ?? 'application/octet-stream');
    response.end(body);
  } catch {
    response.statusCode = 404;
    response.end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const baseURL = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  });
  const page = await browser.newPage({ baseURL, viewport: { width: 1100, height: 900 } });
  await page.addInitScript(() => {
    window.addEventListener('pageshow', (event) => {
      document.documentElement.dataset.restored = String(event.persisted);
    });
  });

  await page.goto('/projects/llm-layer-distillation/');
  const player = page.locator('distillation-experiment');
  const slider = player.locator('input[data-progress]');
  const play = player.locator('[data-play]');
  await player.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => !document.querySelector('[data-play]').disabled);
  await play.click();
  await page.waitForFunction(
    () => Number(document.querySelector('input[data-progress]').value) > 0,
  );
  await play.click();
  assert.equal(await play.getAttribute('aria-label'), 'Play replacement animation');
  await slider.fill('0.66');
  assert.match(await player.locator('[data-phase]').innerText(), /Hyena/);
  const restored = await player.locator('canvas').evaluate(async (canvas) => {
    const gl = canvas.getContext('webgl2');
    const control = gl.getExtension('WEBGL_lose_context');
    function waitFor(type) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${type}`)), 5000);
        canvas.addEventListener(
          type,
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
    }
    const lost = waitFor('webglcontextlost');
    control.loseContext();
    await lost;
    const unavailable = canvas.closest('distillation-experiment').dataset.ready === 'false';
    // Let Chromium finish dispatching the loss event before requesting restoration.
    await new Promise((resolve) => setTimeout(resolve, 700));
    const recovered = waitFor('webglcontextrestored');
    control.restoreContext();
    await recovered;
    return unavailable;
  });
  assert(restored, 'Distillation shows the fallback while graphics are unavailable');
  await page.waitForFunction(() => !document.querySelector('[data-play]').disabled);
  assert.equal(await slider.inputValue(), '0.66');
  assert.match(await player.locator('[data-phase]').innerText(), /Hyena/);
  console.log('Distillation playback, scrubbing, and graphics recovery passed.');

  await page.goto('/projects/layer-probing/');
  const residual = page.locator('#residual-scene');
  const annotation = page.locator('[data-anchor="state"]');
  await residual.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('[data-anchor="state"]').style.left);
  await page.goto('/projects/agent-context-evals/');
  await page.goBack({ waitUntil: 'commit' });
  await page.waitForFunction(() => document.documentElement.dataset.restored === 'true');
  const before = await annotation.evaluate((label) => label.style.left);
  await page.locator('#layer').fill('11');
  await page.waitForFunction(
    (left) => document.querySelector('[data-anchor="state"]').style.left !== left,
    before,
  );
  assert.equal(await page.locator('#layer-number').innerText(), '11');
  console.log('Layer Probing draws new frames after Browser Back.');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const preview = page.locator('video[data-loop-media]').first();
  await preview.scrollIntoViewIfNeeded();
  assert.equal(await preview.getAttribute('src'), null);
  assert(await preview.evaluate((video) => video.paused));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => {
    const video = document.querySelector('video[data-loop-media]');
    return !video.paused && video.currentTime > 0;
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => {
    const video = document.querySelector('video[data-loop-media]');
    return video.paused && !video.hasAttribute('src');
  });
  console.log('Homepage previews play only when reduced motion is off.');

  await page.goto('/projects/agentic-researcher/');
  await page.locator('a.screenshot-link:visible').click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  console.log('Researcher screenshots use the shared in-page viewer.');
} finally {
  await browser?.close();
  server.close();
}
