// Browser regression test: the lamp keeps drawing, a held touch warms and drags the wax, each
// renderer is used where it should be, and both draw the same picture.
// WebKit (Safari's engine; its Linux build has no WebGPU) covers the fallback.
// Needs Playwright and both browsers:
//   node tests/animation.mjs [webkit|chromium-webgl|chromium-webgpu|recovery]
import { readFileSync } from 'node:fs';
import { chromium, webkit, devices } from 'playwright';

// Served from this folder by the test itself; https because WebGPU needs it.
const url = 'https://lava-lamp.test/';
const files = { '/': ['index.html', 'text/html'], '/fluid.js': ['fluid.js', 'text/javascript'] };
const serve = page => page.route(`${url}**`, route => {
  const [name, contentType] = files[new URL(route.request().url()).pathname] ?? [];
  if (!name) return route.fulfill({ status: 404 });
  return route.fulfill({ contentType, body: readFileSync(new URL(`../${name}`, import.meta.url), 'utf8') });
});
const only = process.argv[2];
const software = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
// Chromium can't show a WebGPU canvas without a real GPU (its GPU process dies),
// so the WebGPU suites need one: here, or in the browser at CDP_URL.
const launchWebGPU = () => process.env.CDP_URL
  ? chromium.connectOverCDP(process.env.CDP_URL)
  : chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
let failed = 0;
const check = (ok, label) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++; };

// Runs in the page before its script: counts draws and keeps the GPU device.
const instrument = () => {
  window.draws = 0;
  const count = (proto, method) => {
    if (!proto) return;
    const draw = proto[method];
    proto[method] = function (...a) { window.draws++; return draw.apply(this, a); };
  };
  count(window.WebGL2RenderingContext?.prototype, 'drawArrays');
  count(window.GPURenderPassEncoder?.prototype, 'draw');
  if (window.GPUAdapter) {
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...a) { return window.device = await request.apply(this, a); };
  }
};
const rendererName = page => page.textContent('#rendererName');

for (const [suite, engine, args, expected] of [
  ['webkit', webkit, [], 'WebGL'],
  ['chromium-webgl', chromium, [...software, '--disable-features=WebGPU'], 'WebGL'],
  ['chromium-webgpu', chromium, null, 'WebGPU'],
]) {
if (only && only !== suite) continue;
const browser = args ? await engine.launch({ args }) : await launchWebGPU();
for (const name of ['iPhone 13', 'iPad Mini']) {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const { defaultBrowserType, ...device } = devices[name];
    // Half a pixel per CSS pixel: some suites draw in software.
    const context = await browser.newContext({ ...device, deviceScaleFactor: 0.5, reducedMotion });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await serve(page);
    await page.addInitScript(instrument);
    const label = `${suite}, ${name}, reduced motion ${reducedMotion}`;
    const drawn = async ms => {
      const before = await page.evaluate(() => window.draws);
      await page.waitForTimeout(ms);
      return await page.evaluate(() => window.draws) - before;
    };
    await page.goto(url);
    await page.waitForFunction(() => window.draws > 0);
    await page.waitForTimeout(500);
    const used = await rendererName(page);
    check(used === expected, `${label}: draws with ${expected} (${used})`);
    const idle = await drawn(1500);
    if (reducedMotion === 'reduce') check(idle === 0, `${label}: still until touched (${idle} draws)`);
    else check(idle > 1, `${label}: keeps drawing (${idle} draws)`);

    // Playwright can tap but not hold, so the touch events are dispatched by hand.
    const touch = (type, touches) => page.evaluate(([type, touches]) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: touches });
      document.querySelector('#stage canvas').dispatchEvent(e);
    }, [type, touches]);
    const { width, height } = page.viewportSize();
    await touch('touchstart', [{ clientX: width / 2, clientY: height / 2 }]);
    const waxHere = () => page.evaluate(() => {
      let sum = 0;
      for (let y = -10; y <= 10; y++) for (let x = -10; x <= 10; x++) sum += fluid.T[(fluid.ny / 2 + y) * fluid.nx + fluid.nx / 2 + x];
      return sum / 441;
    });
    const cold = await waxHere();
    const held = await drawn(1500);
    const warm = await waxHere();
    check(warm > cold + 0.02, `${label}: a held touch warms the lamp there (${cold.toFixed(2)} to ${warm.toFixed(2)})`);
    check(held > 1, `${label}: draws while touched (${held} draws)`);
    await touch('touchcancel', []);
    await page.waitForTimeout(300);
    const after = await drawn(800);
    if (reducedMotion === 'reduce') check(after === 0, `${label}: still again after the touch is cancelled (${after} draws)`);

    if (reducedMotion === 'no-preference') {
      await page.tap('#menuBtn');
      await page.tap('#btnAnim');
      await page.waitForTimeout(300);
      check(await drawn(800) === 0, `${label}: Pause stops it`);
      await page.tap('#btnAnim');
      check(await drawn(1500) > 1, `${label}: Play restarts it`);
    } else {
      const wax = () => page.evaluate(() => fluid.waxShare());
      const share = await wax();
      for (const [id, more] of [['btnMore', 1], ['btnFewer', -1]]) {
        const was = await wax();
        await page.evaluate(id => document.getElementById(id).click(), id);
        check((await wax() - was) * more > 0.03, `${label}: ${id} changes the amount of wax`);
      }
      await page.setViewportSize({ width: height, height: width });
      await page.waitForTimeout(300);
      const turned = await page.evaluate(() => fluid.W > fluid.H);
      check(turned && Math.abs(await wax() - share) < 0.01, `${label}: turning the device keeps the wax`);
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(300);
      const before = await page.evaluate(() => window.draws);
      await page.setViewportSize({ width, height: height - 20 });
      await page.waitForTimeout(400);
      check(await page.evaluate(() => window.draws) > before, `${label}: redrawn after a resize clears it`);
    }
    check(errors.length === 0, `${label}: no page errors ${errors.join('; ')}`);
    await context.close();
  }
}
await browser.close();
}

if (!only || only === 'recovery') {
  const browser = await launchWebGPU();
  const open = async (query, reducedMotion, init) => {
    const page = await browser.newPage({ viewport: { width: 300, height: 450 }, reducedMotion });
    await serve(page);
    await page.addInitScript(instrument);
    if (init) await page.addInitScript(init);
    await page.goto(url + query);
    await page.waitForFunction(() => window.draws > 0);
    await page.waitForTimeout(500);
    return page;
  };
  const drawing = async page => {
    const before = await page.evaluate(() => window.draws);
    await page.waitForTimeout(1000);
    return await page.evaluate(() => window.draws) > before + 1;
  };

  // The same seeded lamp, one frame, in each renderer. The motes and the UI
  // sit above both.
  const seed = () => { let n = 1; Math.random = () => (n = n * 16807 % 2147483647) / 2147483647; };
  const shots = [];
  for (const [query, name] of [['', 'WebGPU'], ['?renderer=webgl', 'WebGL']]) {
    const page = await open(query, 'reduce', seed);
    const used = await rendererName(page);
    check(used === name, `parity: ${query || 'no query'} draws with ${name} (${used})`);
    shots.push((await page.screenshot({ path: process.env.SHOTS && `${process.env.SHOTS}/${name}.png` })).toString('base64'));
    await page.close();
  }
  const page = await browser.newPage();
  const diff = await page.evaluate(async shots => {
    const [a, b] = await Promise.all(shots.map(async shot => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const ctx = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d');
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, img.width, img.height).data;
    }));
    let max = 0, bright = 0;
    a.forEach((v, i) => { max = Math.max(max, Math.abs(v - b[i])); if (i % 4 === 0 && v > 200) bright++; });
    return { max, bright };
  }, shots);
  check(diff.bright > 1000, `parity: the lamp shows wax (${diff.bright} bright pixels)`);
  check(diff.max <= 3, `parity: WebGPU and WebGL match (largest difference ${diff.max} of 255)`);
  await page.close();

  const lossy = await open('', 'no-preference');
  for (const expected of ['WebGPU', 'WebGPU', 'WebGL']) {
    await lossy.evaluate(() => window.device.destroy());
    await lossy.waitForTimeout(1500);
    const used = await rendererName(lossy);
    check(used === expected && await drawing(lossy), `recovery: a lost device comes back with ${expected} (${used})`);
  }
  await lossy.evaluate(() => {
    const ext = document.querySelector('#stage canvas').getContext('webgl2').getExtension('WEBGL_lose_context');
    ext.loseContext();
    setTimeout(() => ext.restoreContext(), 300);
  });
  await lossy.waitForTimeout(1500);
  check(await drawing(lossy), 'recovery: a lost WebGL context comes back');
  await lossy.close();

  const broken = await open('', 'no-preference', () => {
    const create = GPUDevice.prototype.createShaderModule;
    GPUDevice.prototype.createShaderModule = function () { return create.call(this, { code: 'not wgsl' }); };
  });
  check(await rendererName(broken) === 'WebGL' && await drawing(broken), 'recovery: a WebGPU shader error falls back to WebGL');
  await browser.close();
}
process.exit(failed ? 1 : 0);
