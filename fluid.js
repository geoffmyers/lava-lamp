// The lamp's physics: two immiscible viscous fluids, wax and liquid, heated
// from below. No DOM and no GPU, so it also runs in Node (tests/fluid.mjs).
//
//   wax fraction c   Cahn-Hilliard phase field, carried by the flow
//   temperature  T   advection, diffusion, a heater at the floor, cooling above
//   flow             unsteady Stokes: buoyancy + surface tension + viscosity,
//                    as vorticity and a stream function, so it can't compress
//
// Lengths are in units of 1/100 of the shorter side; times are in seconds.
// Row 0 is the top of the lamp. ARCHITECTURE.md explains the method.
(function (root) {
'use strict';

// ---------------------------------------------------------------------------
// Cosine transform (Lee 1984) down the columns of an n-row, m-column array.
// Every row is treated as one number, which keeps the inner loops sequential.
// ---------------------------------------------------------------------------
const C1 = Math.cos(Math.PI / 8), C2 = Math.SQRT1_2, C3 = Math.sin(Math.PI / 8);

class ColumnDCT {
  constructor(n, m) {
    this.n = n; this.m = m;
    this.tmp = new Float32Array(n * m);
    this.cos = {};
    for (let len = n; len > 4; len >>= 1) {
      this.cos[len] = Float32Array.from({ length: len / 2 }, (_, i) => 2 * Math.cos((i + 0.5) * Math.PI / len));
    }
  }
  forward(a) { this._forward(a, this.tmp, 0, this.n); }
  // The inverse of forward(), including its scale.
  inverse(a) {
    const { m } = this, s = 2 / this.n;
    for (let j = 0; j < m; j++) a[j] *= 0.5;
    this._inverse(a, this.tmp, 0, this.n);
    for (let i = 0; i < a.length; i++) a[i] *= s;
  }
  // The length-4 transforms, written out.
  _forward4(a, o) {
    const { m } = this;
    for (let i = o * m, end = i + m; i < end; i++) {
      const a0 = a[i], a1 = a[i + m], a2 = a[i + 2 * m], a3 = a[i + 3 * m];
      const s0 = a0 + a3, s1 = a1 + a2, d0 = a0 - a3, d1 = a1 - a2;
      a[i] = s0 + s1;
      a[i + m] = d0 * C1 + d1 * C3;
      a[i + 2 * m] = (s0 - s1) * C2;
      a[i + 3 * m] = d0 * C3 - d1 * C1;
    }
  }
  _inverse4(a, o) {
    const { m } = this;
    for (let i = o * m, end = i + m; i < end; i++) {
      const a0 = a[i], a1 = a[i + m], a2 = a[i + 2 * m] * C2, a3 = a[i + 3 * m];
      const e0 = a0 + a2, e1 = a0 - a2, o0 = a1 * C1 + a3 * C3, o1 = a1 * C3 - a3 * C1;
      a[i] = e0 + o0;
      a[i + m] = e1 + o1;
      a[i + 2 * m] = e1 - o1;
      a[i + 3 * m] = e0 - o0;
    }
  }
  _forward(a, t, o, len) {
    if (len === 4) { this._forward4(a, o); return; }
    const { m } = this, h = len >> 1, cos = this.cos[len];
    for (let i = 0; i < h; i++) {
      const p = (o + i) * m, q = (o + len - 1 - i) * m, r = (o + i + h) * m, w = 1 / cos[i];
      for (let j = 0; j < m; j++) {
        const x = a[p + j], y = a[q + j];
        t[p + j] = x + y;
        t[r + j] = (x - y) * w;
      }
    }
    this._forward(t, a, o, h);
    this._forward(t, a, o + h, h);
    for (let i = 0; i < h; i++) {
      const p = (o + i) * m, r = (o + i + h) * m, e = (o + 2 * i) * m, f = e + m;
      for (let j = 0; j < m; j++) a[e + j] = t[p + j];
      if (i === h - 1) for (let j = 0; j < m; j++) a[f + j] = t[r + j];
      else for (let j = 0; j < m; j++) a[f + j] = t[r + j] + t[r + m + j];
    }
  }
  _inverse(a, t, o, len) {
    if (len === 4) { this._inverse4(a, o); return; }
    const { m } = this, h = len >> 1, cos = this.cos[len];
    for (let i = 0; i < h; i++) {
      const p = (o + i) * m, r = (o + i + h) * m, e = (o + 2 * i) * m, f = e + m;
      for (let j = 0; j < m; j++) t[p + j] = a[e + j];
      if (i === 0) for (let j = 0; j < m; j++) t[r + j] = a[f + j];
      else for (let j = 0; j < m; j++) t[r + j] = a[f + j] + a[f - 2 * m + j];
    }
    this._inverse(t, a, o, h);
    this._inverse(t, a, o + h, h);
    for (let i = 0; i < h; i++) {
      const p = (o + i) * m, r = (o + i + h) * m, q = (o + len - 1 - i) * m, w = 1 / cos[i];
      for (let j = 0; j < m; j++) {
        const x = t[p + j], y = t[r + j] * w;
        a[p + j] = x + y;
        a[q + j] = x - y;
      }
    }
  }
}

function transpose(a, out, rows, cols) {
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) out[x * rows + y] = a[y * cols + x];
}

const DEFAULTS = {
  heat: 1,             // lamp power
  cooling: 1,          // how fast heat leaves
  gravity: 1,
  expansion: 1,        // how much the wax swells, and so lightens, when hot
  viscosity: 1,        // of the wax
  tension: 1,          // surface tension between wax and liquid
  touchForce: 1,
  touchRadius: 1,
  wax: 0.2,            // share of the lamp that is wax
};

const NU_WAX = 160, NU_LIQUID = 80;     // viscosities
// Friction on the front and back glass, per second. It also stops the whole
// tank turning over, which a flat flow does and a deep one, free to slip past a
// blob in front and behind, does not.
const DRAG = 4.5;
const BUOYANCY = 270;                   // wax, per unit of temperature
const LIQUID_EXPANSION = 0.12;          // of the liquid, relative to the wax
const NEUTRAL = 0.45;                   // temperature at which wax floats level
const SIGMA = 1500;                     // surface tension
const DELTA = 0.85;                     // half-thickness of the wax boundary
const MOBILITY = 5;                     // how fast that boundary heals
const COHESION = 0.10, COHESION_RANGE = 9; // see _phase()
const CONDUCTION = 1.5;                 // of heat; much more is unstable, see step()
const WALL = 0.5;                       // how strongly the glass repels wax
const DEPTH = 17;                       // front-to-back half-depth of a wide body of wax
const MAX_DT = 1 / 30;

class LavaFluid {
  // width and height in any unit; only their ratio matters.
  constructor(width, height, params) {
    this.params = Object.assign({}, DEFAULTS, params);
    const short = Math.min(width, height);
    this.W = 100 * width / short;
    this.H = 100 * height / short;
    // The transform needs powers of two; cells need not be square.
    const cells = side => 128 * 2 ** Math.round(Math.log2(side / 100));
    const nx = this.nx = cells(this.W), ny = this.ny = cells(this.H), n = nx * ny;
    this.dx = this.W / nx; this.dy = this.H / ny;
    const array = () => new Float32Array(n);
    this.c = array(); this.T = array(); this.thickness = array(); this.halo = array();
    this.psi = array(); this.vort = array();         // vort is kept transformed
    this.u = array(); this.v = array();              // at cell centres
    this.mu = array(); this.fx = array(); this.fy = array(); this.txx = array(); this.txy = array();
    this.src = array(); this.next = array(); this.flip = array(); this.spec = array();
    this.cHat = array();
    this.corner = new Float32Array((nx + 1) * (ny + 1)); // stream function at cell corners
    this.dctY = new ColumnDCT(ny, nx);
    this.dctX = new ColumnDCT(nx, ny);
    // Squared wavenumbers, stored [x * ny + y] like every transformed array.
    this.kCos = array(); this.kSin = array();
    for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) {
      this.kCos[x * ny + y] = (Math.PI * x / this.W) ** 2 + (Math.PI * y / this.H) ** 2;
      this.kSin[x * ny + y] = (Math.PI * (x + 1) / this.W) ** 2 + (Math.PI * (y + 1) / this.H) ** 2;
    }
    this.wall = array(); this.heater = array(); this.cooler = array();
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const px = (x + 0.5) * this.dx, py = (y + 0.5) * this.dy, i = y * nx + x;
      // Glass prefers the liquid, except the floor, where the pool rests.
      this.wall[i] = WALL * Math.exp(-Math.min(px, this.W - px, py) / 2.5);
      const off = (px / this.W - 0.5) / 0.3;
      this.heater[i] = Math.exp(-(this.H - py) / (0.05 * this.H)) * (0.15 + 0.85 * Math.exp(-off * off));
      this.cooler[i] = 0.004 + 0.14 * Math.exp(-py / (0.12 * this.H));
    }
    this.time = 0;
    this.gravityX = 0; this.gravityY = 1;
    this.touch = null;   // {x, y, vx, vy} in lamp units, or null
    this.stirring = 0;   // strength of the random stirring force
    this.phase = [Math.random() * 100, Math.random() * 100];
    this.reset();
  }

  // ----- transforms: cosine for c, T and mu; sine for the flow, whose stream
  // function is zero on the glass. A sine transform is a cosine transform of
  // the sign-alternated input with its output reversed. -----
  _cosine(a, out) {
    this.flip.set(a);
    this.dctY.forward(this.flip);
    transpose(this.flip, out, this.ny, this.nx);
    this.dctX.forward(out);
  }
  _invCosine(spec, out) {
    this.dctX.inverse(spec);
    transpose(spec, out, this.nx, this.ny);
    this.dctY.inverse(out);
  }
  _alternate(a) {
    const { nx, ny } = this;
    for (let y = 0; y < ny; y++) for (let x = (y & 1) ^ 1; x < nx; x += 2) a[y * nx + x] = -a[y * nx + x];
  }
  _sine(a, out) { this._alternate(a); this._cosine(a, out); out.reverse(); }
  _invSine(spec, out) { spec.reverse(); this._invCosine(spec, out); this._alternate(out); }

  reset() {
    const { nx, ny, c, T } = this;
    // A warm pool on the floor and a few blobs already on their way.
    const area = this.params.wax * this.W * this.H, blobs = [];
    const count = Math.max(3, Math.round(this.W * this.H / 3600));
    for (let i = 0, left = area * 0.5; i < count; i++) {
      const r = Math.sqrt(left / count / Math.PI) * (0.75 + 0.5 * Math.random());
      let best = null, bestGap = -Infinity;
      for (let k = 0; k < 30; k++) {
        const b = { x: r + 4 + Math.random() * (this.W - 2 * r - 8), y: r + 4 + Math.random() * (this.H * 0.75 - r), r };
        const gap = Math.min(50, ...blobs.map(o => Math.hypot(o.x - b.x, o.y - b.y) - o.r - r));
        if (gap > bestGap) { best = b; bestGap = gap; }
      }
      best.T = 0.35 + 0.4 * Math.random();
      blobs.push(best);
    }
    const used = blobs.reduce((s, b) => s + Math.PI * b.r * b.r, 0);
    const pool = this.H - Math.max(0, area - used) / this.W, lean = Math.random() * 6;
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const px = (x + 0.5) * this.dx, py = (y + 0.5) * this.dy, i = y * nx + x;
      let d = py - pool + 2.5 * Math.sin(px / this.W * 9 + lean), t = 0.3 + 0.35 * py / this.H;
      for (const b of blobs) {
        const e = b.r - Math.hypot(px - b.x, py - b.y);
        if (e > d) d = e;
        if (e > -1) t = b.T;
      }
      c[i] = 0.5 + 0.5 * Math.tanh(d / (2 * DELTA));
      T[i] = t;
    }
    this.vort.fill(0); this.psi.fill(0); this.u.fill(0); this.v.fill(0); this.corner.fill(0);
    this.thickness.fill(0); this.halo.set(c);
    this.time = 0;
    this.courant = 0;
    this._relaxThickness(40);
    this._relaxHalo(40);
  }

  // Take over another lamp's wax, heat and age, stretched to this one's shape.
  copyFrom(old) {
    const { nx, ny } = this;
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const i = y * nx + x, j = Math.floor((y + 0.5) * old.ny / ny) * old.nx + Math.floor((x + 0.5) * old.nx / nx);
      this.c[i] = old.c[j]; this.T[i] = old.T[j];
    }
    this.thickness.fill(0); this.halo.set(this.c);
    this._relaxThickness(40);
    this._relaxHalo(40);
    this.time = old.time;
  }

  waxShare() { let s = 0; for (const v of this.c) s += v; return s / this.c.length; }

  // Warm (or, below zero, chill) all of the wax at once.
  warm(amount) {
    const { c, T } = this;
    for (let i = 0; i < T.length; i++) T[i] = Math.min(1.1, Math.max(0, T[i] + amount * c[i]));
  }

  // Grow or shrink every body of wax at its surface.
  addWax(share) {
    const { c } = this, target = Math.min(0.45, Math.max(0.05, this.waxShare() + share));
    for (let k = 0; k < 40; k++) {
      let mass = 0, edge = 0;
      for (const v of c) { mass += v; edge += Math.max(0, v * (1 - v)); }
      const s = (target * c.length - mass) / Math.max(edge, 1);
      if (Math.abs(s) < 1e-4) break;
      const step = Math.max(-0.5, Math.min(0.5, s));
      for (let i = 0; i < c.length; i++) c[i] += step * Math.max(0, c[i] * (1 - c[i]));
    }
    this.params.wax = target;
  }

  // The flow at a point, for things that drift in it.
  velocityAt(x, y) {
    const i = Math.min(this.nx - 1, Math.max(0, Math.floor(x / this.dx)));
    const j = Math.min(this.ny - 1, Math.max(0, Math.floor(y / this.dy)));
    return [this.u[j * this.nx + i], this.v[j * this.nx + i]];
  }

  // c, T, thickness and halo for the renderer, four floats to a cell. The
  // thickness is averaged so that the two colours of its relaxation don't show.
  pack(out) {
    const { nx, ny, c, T, thickness: p, halo } = this;
    for (let y = 0, i = 0, k = 0; y < ny; y++) {
      const up = y ? -nx : 0, dn = y < ny - 1 ? nx : 0;
      for (let x = 0; x < nx; x++, i++) {
        out[k++] = c[i];
        out[k++] = T[i];
        out[k++] = 0.5 * p[i] + 0.125 * (p[i + up] + p[i + dn] + p[i - (x ? 1 : 0)] + p[i + (x < nx - 1 ? 1 : 0)]);
        out[k++] = halo[i];
      }
    }
  }

  // Throw the liquid about: a random swirl made of a few large eddies.
  shake(strength) {
    const { ny, vort } = this;
    for (let x = 0; x < 5; x++) for (let y = 0; y < 7; y++) {
      vort[x * ny + y] += (Math.random() - 0.5) * strength * vort.length / 4 / (1 + x + y);
    }
  }

  // Advance the lamp by up to MAX_DT, less while the flow is fast. Returns the
  // seconds advanced. The explicit transport of heat is stable while
  // MAX_DT * CONDUCTION * (1/dx^2 + 1/dy^2) + courant^2 / 2 is below 1/2, which
  // 0.7 leaves room for at every cell shape the constructor can pick.
  step() {
    this.dt = Math.max(MAX_DT / 4, Math.min(MAX_DT, 0.7 / this.courant));
    this._relaxHalo();
    this._phase();
    this._temperature();
    this._flow();
    this._relaxThickness();
    this.time += this.dt;
    return this.dt;
  }

  // Cahn-Hilliard: wax moves with the flow and down the gradient of its
  // chemical potential mu, which keeps the boundary thin and the total fixed.
  _phase() {
    const { nx, ny, dx, dy, c, src, next, mu, cHat, kCos, wall, halo } = this;
    const tension = Math.max(0.05, this.params.tension), sigma = SIGMA * tension;
    // M * A does not depend on the tension, so the boundary heals at one rate.
    const A = 3 * sigma / DELTA, K = 6 * sigma * DELTA, M = MOBILITY / (3 * SIGMA / DELTA) / tension;
    this._advect(c, src, 0);
    for (let i = 0; i < c.length; i++) {
      const v = c[i];
      mu[i] = A * (v * (2 + v * (-6 + 4 * v)) + wall[i]);
    }
    // The bulk term is explicit, less a stabiliser 2v that the implicit part
    // adds back; the stiff fourth-order term is implicit.
    const ax = 1 / (dx * dx), ay = 1 / (dy * dy);
    const B = COHESION * A;
    const g = i => mu[i] - 2 * A * c[i] - B * halo[i];
    for (let y = 0; y < ny; y++) {
      const up = y ? -nx : 0, dn = y < ny - 1 ? nx : 0;
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x, lf = x ? -1 : 0, rt = x < nx - 1 ? 1 : 0, here = 2 * g(i);
        next[i] = c[i] + this.dt * (src[i] + M * (ax * (g(i + lf) + g(i + rt) - here) + ay * (g(i + up) + g(i + dn) - here)));
      }
    }
    this._cosine(next, cHat);
    for (let i = 0; i < cHat.length; i++) {
      const k = kCos[i];
      cHat[i] /= 1 + this.dt * M * k * (2 * A + K * k);
    }
    this._invCosine(cHat, c);
    // What mu does to the flow. Its bulk term is left out: a function of c alone
    // only adds pressure in theory, and on a grid it stirs up false currents.
    for (let y = 0; y < ny; y++) {
      const up = y ? -nx : 0, dn = y < ny - 1 ? nx : 0;
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x, lf = x ? -1 : 0, rt = x < nx - 1 ? 1 : 0, v = c[i];
        mu[i] = A * wall[i] - B * halo[i]
          - K * (ax * (c[i + lf] + c[i + rt] - 2 * v) + ay * (c[i + up] + c[i + dn] - 2 * v));
      }
    }
  }

  // dst = -div(flow * q) + conduction * laplacian(q), in flux form, so what
  // leaves one cell enters the next and nothing is lost. The `half` terms are
  // Lax-Wendroff's, second order in time, widened so that flow across the grid's
  // diagonal is stable too.
  _advect(q, dst, conduction) {
    const { nx, ny, dx, dy, corner, u, v } = this, m = nx + 1;
    const ix = 1 / dx, iy = 1 / dy, a = 1 / (dx * dy), half = this.dt / 2;
    dst.fill(0);
    for (let y = 0; y < ny; y++) for (let x = 1; x < nx; x++) {
      const i = y * nx + x, j = y * m + x;
      const w = (corner[j + m] - corner[j]) * a, d = q[i] - q[i - 1]; // w = speed / dx
      const f = w * 0.5 * (q[i] + q[i - 1]) - (conduction * ix * ix + half * Math.abs(w) * (Math.abs(w) + Math.abs(v[i]) * iy)) * d;
      dst[i] += f; dst[i - 1] -= f;
    }
    for (let y = 1; y < ny; y++) for (let x = 0; x < nx; x++) {
      const i = y * nx + x, j = y * m + x;
      const w = (corner[j] - corner[j + 1]) * a, d = q[i] - q[i - nx];
      const f = w * 0.5 * (q[i] + q[i - nx]) - (conduction * iy * iy + half * Math.abs(w) * (Math.abs(w) + Math.abs(u[i]) * ix)) * d;
      dst[i] += f; dst[i - nx] -= f;
    }
  }

  _temperature() {
    const { nx, ny, T, src, heater, cooler, params, time, phase } = this;
    this._advect(T, src, CONDUCTION);
    // The hot spot wanders a little, as it does under a real coil.
    const heat = 0.6 * params.heat, cool = params.cooling;
    for (let x = 0; x < nx; x++) {
      const s = x / nx * 6.28;
      const h = heat * (1 + 0.3 * Math.sin(s * 2 + phase[0] + time * 0.11) + 0.3 * Math.sin(s * 3 + phase[1] - time * 0.07));
      for (let y = 0; y < ny; y++) {
        const i = y * nx + x;
        T[i] += this.dt * (src[i] + h * heater[i] * (1.1 - T[i]) - cool * cooler[i] * T[i]);
      }
    }
    const t = this.touch;
    if (t) this._eachTouched((i, w) => { T[i] += this.dt * 1.6 * w * (1.1 - T[i]); });
  }

  _eachTouched(fn) {
    const { nx, ny, dx, dy, touch: t } = this, r = 11 * this.params.touchRadius;
    const x0 = Math.max(0, Math.floor((t.x - 2 * r) / dx)), x1 = Math.min(nx - 1, Math.ceil((t.x + 2 * r) / dx));
    const y0 = Math.max(0, Math.floor((t.y - 2 * r) / dy)), y1 = Math.min(ny - 1, Math.ceil((t.y + 2 * r) / dy));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const ex = (x + 0.5) * dx - t.x, ey = (y + 0.5) * dy - t.y;
      fn(y * nx + x, Math.exp(-(ex * ex + ey * ey) / (r * r)));
    }
  }

  _flow() {
    const { nx, ny, dx, dy, c, T, mu, u, v, fx, fy, txx, txy, src, vort, spec, kSin, params } = this;
    const hx = 0.5 / dx, hy = 0.5 / dy;
    const nuW = NU_WAX * params.viscosity, nuL = NU_LIQUID, nuRef = Math.max(nuW, nuL);
    const B = BUOYANCY * params.gravity * params.expansion, BL = BUOYANCY * LIQUID_EXPANSION * params.gravity;
    for (let y = 0; y < ny; y++) {
      const up = y ? -nx : 0, dn = y < ny - 1 ? nx : 0;
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x, lf = x ? -1 : 0, rt = x < nx - 1 ? 1 : 0;
        const w = c[i], t = T[i];
        const light = B * w * (t - NEUTRAL) + BL * (1 - w) * t;
        fx[i] = mu[i] * (c[i + rt] - c[i + lf]) * hx - light * this.gravityX;
        fy[i] = mu[i] * (c[i + dn] - c[i + up]) * hy - light * this.gravityY;
        // The part of the viscous stress the constant-viscosity solve misses.
        const extra = nuL + (nuW - nuL) * Math.min(1, Math.max(0, w)) - nuRef;
        txx[i] = 2 * extra * (u[i + rt] - u[i + lf]) * hx;
        txy[i] = extra * ((u[i + dn] - u[i + up]) * hy + (v[i + rt] - v[i + lf]) * hx);
      }
    }
    if (this.touch) {
      const { vx, vy } = this.touch, k = 14 * params.touchForce;
      this._eachTouched((i, w) => { fx[i] += k * w * (vx - u[i]); fy[i] += k * w * (vy - v[i]); });
    }
    for (let y = 0; y < ny; y++) {
      const up = y ? -nx : 0, dn = y < ny - 1 ? nx : 0;
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x, lf = x ? -1 : 0, rt = x < nx - 1 ? 1 : 0;
        // Force including the divergence of that stress; its curl follows.
        this.next[i] = fx[i] + (txx[i + rt] - txx[i + lf]) * hx + (txy[i + dn] - txy[i + up]) * hy;
        this.flip[i] = fy[i] + (txy[i + rt] - txy[i + lf]) * hx - (txx[i + dn] - txx[i + up]) * hy;
      }
    }
    const gx = this.next, gy = this.flip;
    for (let y = 0; y < ny; y++) {
      const up = y ? -nx : 0, dn = y < ny - 1 ? nx : 0;
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x, lf = x ? -1 : 0, rt = x < nx - 1 ? 1 : 0;
        src[i] = (gy[i + rt] - gy[i + lf]) * hx - (gx[i + dn] - gx[i + up]) * hy;
      }
    }
    this._sine(src, spec);
    const stiff = 6 * this.dt ** 2 * SIGMA * params.tension;
    if (this.stirring) this.shake(this.stirring * this.dt);
    for (let i = 0; i < vort.length; i++) {
      // Surface tension is explicit; inertia added at the frequency of capillary
      // waves keeps it stable at this step without changing a steady flow.
      const k = kSin[i], s = 1 + stiff * k * Math.sqrt(k);
      vort[i] = (s * vort[i] + this.dt * spec[i]) / (s + this.dt * (nuRef * k + DRAG));
      // Numbers near the float limit would slow the transform tenfold.
      if (Math.abs(vort[i]) < 1e-20) vort[i] = 0;
      spec[i] = vort[i] / k;
    }
    this._invSine(spec, this.psi);
    this._velocity();
  }

  // Corner values are averages of the four cells round them, and zero on the
  // glass. Differences of corners give flows that conserve volume exactly.
  _velocity() {
    const { nx, ny, dx, dy, psi, corner, u, v } = this, m = nx + 1;
    let fastest = 0; // in cells per second
    for (let y = 1; y < ny; y++) for (let x = 1; x < nx; x++) {
      const i = y * nx + x;
      corner[y * m + x] = 0.25 * (psi[i] + psi[i - 1] + psi[i - nx] + psi[i - nx - 1]);
    }
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const j = y * m + x, a = corner[j], b = corner[j + 1], d = corner[j + m], e = corner[j + m + 1];
      u[y * nx + x] = (d + e - a - b) * 0.5 / dy;
      v[y * nx + x] = -(b + e - a - d) * 0.5 / dx;
      fastest = Math.max(fastest, Math.abs(u[y * nx + x]) / dx + Math.abs(v[y * nx + x]) / dy);
    }
    // A hard shake could outrun the smallest step: hold the flow to what it allows.
    const limit = 0.7 / (MAX_DT / 4);
    if (fastest > limit) {
      const s = limit / fastest;
      for (const a of [this.vort, corner, u, v]) for (let i = 0; i < a.length; i++) a[i] *= s;
      fastest = limit;
    }
    this.courant = fastest;
  }

  // halo solves halo - COHESION_RANGE^2 * laplacian(halo) = c: the wax, blurred.
  // Cohesion uses it to pull wax together over that range. A 3-D neck is
  // squeezed off by its round cross-section; a flat one is not, so this stands
  // in. It is also the glow round the wax.
  _relaxHalo(sweeps = 1) {
    const L2 = COHESION_RANGE * COHESION_RANGE;
    this._sweep(this.halo, sweeps, 1.8, 1 / L2, 0, 1 / L2);
  }

  // How deep the wax is, front to back, for the lighting. p solves
  // laplacian(p) = -1 in the wax and is held at zero outside, which makes
  // 2*sqrt(p) exactly a sphere's profile over a round blob; the 1/DEPTH^2 term
  // flattens it over a wide one. It barely changes between steps, so one sweep
  // from the last answer is enough.
  _relaxThickness(sweeps = 1) { this._sweep(this.thickness, sweeps, 1.6, 1 / (DEPTH * DEPTH), 3, 1); }

  // Red-black relaxation of (decay + outside * (1 - c)^2) p - laplacian(p) = source * c.
  _sweep(p, sweeps, over, decay, outside, source) {
    const { nx, ny, c } = this;
    const ax = 1 / (this.dx * this.dx), ay = 1 / (this.dy * this.dy), base = 2 * ax + 2 * ay + decay;
    for (let colour = 0; colour < 2 * sweeps; colour++) for (let y = 0; y < ny; y++) {
      const up = y ? -nx : 0, dn = y < ny - 1 ? nx : 0;
      for (let x = (y + colour) & 1; x < nx; x += 2) {
        const i = y * nx + x, w = Math.min(1, Math.max(0, c[i])), out = 1 - w;
        const s = (ax * (p[i + (x ? -1 : 0)] + p[i + (x < nx - 1 ? 1 : 0)]) + ay * (p[i + up] + p[i + dn]) + source * w) / (base + outside * out * out);
        p[i] += over * (s - p[i]);
      }
    }
  }
}
LavaFluid.MAX_DT = MAX_DT;
LavaFluid.DEFAULTS = DEFAULTS;
LavaFluid.ColumnDCT = ColumnDCT;

root.LavaFluid = LavaFluid;
if (typeof module !== 'undefined') module.exports = LavaFluid;
})(globalThis);
