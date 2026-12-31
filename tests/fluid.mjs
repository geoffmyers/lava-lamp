// Physics test, no browser: the transforms are right, wax is neither made nor
// lost, warm wax rises and cold wax sinks, and nothing blows up when every
// control is at its worst. Run: node tests/fluid.mjs
import { createRequire } from 'node:module';
const LavaFluid = createRequire(import.meta.url)('../fluid.js');

let failed = 0;
const check = (ok, label) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++; };
let n = 5;
Math.random = () => (n = n * 16807 % 2147483647) / 2147483647;

{
  const size = 32, dct = new LavaFluid.ColumnDCT(size, 1);
  const input = Float32Array.from({ length: size }, Math.random), out = input.slice();
  dct.forward(out);
  let error = 0;
  for (let k = 0; k < size; k++) {
    const direct = input.reduce((s, v, i) => s + v * Math.cos(Math.PI * k * (i + 0.5) / size), 0);
    error = Math.max(error, Math.abs(direct - out[k]));
  }
  check(error < 1e-4, `cosine transform matches its definition (error ${error.toExponential(1)})`);
  dct.inverse(out);
  error = Math.max(...out.map((v, i) => Math.abs(v - input[i])));
  check(error < 1e-5, `inverse undoes it (error ${error.toExponential(1)})`);
}

for (const [T, up] of [[1, true], [0, false]]) {
  const lamp = new LavaFluid(100, 100, { heat: 0, cooling: 0 });
  lamp.T.fill(T);
  const centre = () => {
    let sum = 0, mass = 0;
    lamp.c.forEach((c, i) => { sum += c * Math.floor(i / lamp.nx); mass += c; });
    return sum / mass / lamp.ny; // 0 is the top
  };
  const before = centre();
  for (let i = 0; i < 90; i++) lamp.step();
  const after = centre();
  check(up ? after < before - 0.01 : after > before + 0.01, `${up ? 'hot wax rises' : 'cold wax sinks'} (${before.toFixed(3)} to ${after.toFixed(3)})`);
}

for (const [label, width, height, params, abuse] of [
  ['defaults', 390, 844, {}],
  ['hottest', 390, 844, { heat: 2, cooling: 0, expansion: 2, gravity: 2, viscosity: 0.3 }, { stirring: 120 }],
  ['thickest', 390, 844, { viscosity: 4, tension: 2.5 }, { shake: 250 }],
  ['thinnest', 1000, 780, { viscosity: 0.3, tension: 0.3, expansion: 2 }, { shake: 250 }],
  ['dragged hard, tilted', 1280, 720, { touchForce: 3, touchRadius: 2 }, { drag: true, shake: 250 }],
]) {
  const lamp = new LavaFluid(width, height, params), before = lamp.waxShare();
  if (abuse?.drag) { lamp.gravityX = 1.4; lamp.gravityY = -0.4; }
  for (let i = 0; i < 400; i++) {
    lamp.stirring = abuse?.stirring ?? 0;
    if (abuse?.drag) lamp.touch = { x: 50 + 30 * Math.sin(i / 9), y: 50 + 40 * Math.cos(i / 7), vx: 120 * Math.cos(i / 9), vy: -200 * Math.sin(i / 7) };
    if (abuse?.shake && i % 90 === 40) lamp.shake(abuse.shake);
    lamp.step();
  }
  const drift = Math.abs(lamp.waxShare() / before - 1);
  const wild = lamp.c.some(c => !(c > -0.3 && c < 1.3)) || lamp.T.some(t => !(t > -0.3 && t < 1.5)) || lamp.u.some(u => !Number.isFinite(u));
  check(drift < 1e-3 && !wild, `${label}: stable, wax kept to ${(drift * 100).toFixed(3)} %`);
}
process.exit(failed ? 1 : 0);
