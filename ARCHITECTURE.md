# Architecture

`fluid.js` is the physics and knows nothing of the page. `index.html` is the
rest: canvas sizing, the menu, palettes and sliders, motion sensors, the
renderers, and the loop.

## The physics

A lava lamp is two liquids that don't mix. `LavaFluid` keeps, for every cell of a
grid:

| Field | Meaning |
|---|---|
| `c` | wax fraction: 1 in the wax, 0 in the liquid, a thin smooth step between |
| `T` | temperature: about 0 (cold) to 1 (hot) |
| `u`, `v` | flow, from a stream function, so it can't compress |
| `thickness`, `halo` | for the picture, and for cohesion (below) |

Lengths are in units of 1/100 of the shorter side, times in seconds, and row 0
is the top. The grid has 128 cells across the shorter side and a power of two
along the other, so a phone gets 128 × 256.

`step()` advances the lamp by up to 1/30 s, less while the flow is fast:

1. **Wax** (`_phase`). A Cahn–Hilliard equation: the flow carries `c`, and wax
   also creeps down the gradient of its chemical potential. That keeps the
   boundary thin, lets bodies merge and split by themselves, and moves wax only
   between neighbours, so the total never changes. The glass repels wax; the
   floor doesn't, so the pool rests there.
2. **Heat** (`_temperature`). Carried by the flow and conducted; added at the
   middle of the floor, lost mostly near the top.
3. **Flow** (`_flow`). Slow viscous flow, solved as vorticity. It is driven by
   buoyancy (hot wax is lighter than the liquid, cold wax heavier), by surface
   tension along the boundary, by the finger, and by stirring. Wax is thicker
   than the liquid.
4. **Thickness and halo** (`_sweep`). A few relaxation sweeps.

The stiff linear parts (surface tension's fourth derivative, viscosity, the
pressure solve) are done exactly with cosine and sine transforms, which is what
allows steps this long. Transport is Lax–Wendroff, widened for diagonal flow.

A flat fluid differs from a deep one in two ways that show, so two terms stand in
for the missing direction. **Cohesion** pulls wax together over a few units: a
round neck is squeezed apart by its own surface tension and a flat one isn't.
**Drag** is the friction of the front and back glass, which also stops the whole
tank from turning over as one.

The constants at the top of `fluid.js` were set by eye against how lamps move, not
measured. The sliders multiply them.

## Frame loop

`frame()` runs once per animation frame: it calls `advance()` with the seconds
since the last frame, then `render()`, and schedules the next frame while the
lamp should move. It stops when the page is hidden, when the GPU is lost, and
when the lamp is paused and not being touched; `kickLoop()` restarts it.

- `advance()` hands gravity, stirring and the finger to the fluid, steps it at
  most twice, and blends its last two states into `shown`. The blend keeps the
  motion smooth at any refresh rate. A device too slow to keep up gets a slower
  lamp, not a jerky one.
- `render()` packs the palette, pointer and sizes into `scene`, asks the renderer
  to draw it with `shown`, and moves the dust on the 2D canvas above.
- `showNow()` drops the blend after a change made by hand (a heat burst, more wax),
  so a paused lamp shows it too.

## Renderers

`startRenderer()` tries WebGPU first, then WebGL 2, then shows a message. Both
renderers draw the same scene and fluid texture with the same shader, written once in WGSL
and once in GLSL; a change to one belongs in the other.

- **WebGPU** is used only once it has drawn a frame without a validation error,
  since most WebGPU errors otherwise leave a black canvas and no exception. A
  lost device is replaced, after the page is visible again if it was hidden.
  After three losses the lamp stays on WebGL.
- **WebGL 2** rebuilds its program and texture when the browser restores a lost context.

A canvas keeps the first kind of context it gives out, so each start makes a new
canvas inside `#stage`, which holds the touch and mouse listeners.

## The shader

The fluid arrives as one small half-float texture (`c`, `T`, thickness, halo).
The shader works in CSS pixels with y down, reads it with cubic filtering so
the grid doesn't show, and then:

- colours the liquid with the palette's background, the bulb's glow from the
  floor, and the halo around the wax;
- finds the wax surface. Thickness solves a Poisson equation inside the wax,
  so across a round blob it is a parabola and its square root is a sphere's
  height, which gives a normal for any shape;
- colours the wax from the palette by temperature and lights it: mostly from
  below, more where it is thin, with a highlight at the upper left;
- turns `c` into a distance from the boundary for a sharp, smooth edge;
- darkens the sides like curved glass, adds the glow under a pressed pointer,
  and adds a little noise so that dark gradients show no bands.

## Sizing

`resize()` sets both canvases to the window size × the device pixel ratio, capped
at 2. When the window's shape changes by more than about 10 %, `fitLamp()` pours the same
wax into a lamp of the new shape; smaller changes, such as Safari's
toolbars, only stretch it.

## Motion sensors

- `deviceorientation`: `beta` and `gamma` (front-back and left-right tilt)
  become the gravity direction as `sin(angle)`, and move the dot in the
  indicator.
- `devicemotion`: a change in `accelerationIncludingGravity` of more than
  25 m/s² between events counts as a shake, at most one every 500 ms.

Where the browser has `DeviceOrientationEvent.requestPermission` (iOS 13 and
later), the page asks for it from the **Enable** button, because iOS only
allows the request from a tap. Elsewhere the listeners are added directly.

## Deployment files

| File | Purpose |
|---|---|
| `_headers` | `Content-Security-Policy` allows inline script and styles (the page's own), `fluid.js`, and Google Fonts; nothing else loads. Plus `nosniff`, `DENY` framing and a referrer policy |
| `wrangler.toml` | Worker `lava-lamp`, custom domain, `assets.directory = "./"` |
| `.assetsignore` | Keeps `wrangler.toml`, the repository docs and `docs/` off the site |
