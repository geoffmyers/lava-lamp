# Architecture

The whole app is `index.html`. Its script has six parts, in file order: canvas
sizing, the menu, palettes and sliders, motion sensors, the WebGL program, and
the simulation and render loop.

## Frame loop

`render()` runs once per animation frame:

1. **Touch.** While a pointer is down, every blob within the touch radius
   (12 % of the shorter screen side × *Touch Radius*) gains heat, is pushed
   directly away from the pointer, and gets a small sideways push that makes
   the wax swirl. All three scale with closeness and *Touch Force*.
2. **Turbulence**, if on, adds a random kick to every blob.
3. **Blob pairs** (`interactBlobs`). Two blobs closer than 85 % of their summed
   radii push apart in proportion to the overlap × *Blob Repulsion*, and move 2 %
   of their temperature difference towards each other.
4. **Each blob** (`Blob.update`):
   - Force: gravity down, and buoyancy up in proportion to temperature. With the
     gyroscope on, gravity instead points where the device leans, scaled by
     *Gyro Sensitivity*.
   - Heat: gained in the bottom 35 % of the screen (× *Heat Source*), lost in the
     top 30 %, and lost everywhere at the *Cooling Rate*; kept within 0–1.
   - Size: the radius grows by up to 40 % with temperature.
   - Wobble: a slow sine drift plus noise, × *Wobble*.
   - Walls: the sides push blobs back in; the floor and ceiling bounce them,
     warming them at the floor and cooling them at the ceiling.
   - Motion: velocity is multiplied by *Viscosity* (damping), then applied.
5. **Uniforms.** The palette, pointer, sliders and every blob's `(x, y, r, t)`
   go to the shader, which draws one full-screen quad.
6. **Overlay.** A 2D canvas above the WebGL canvas draws twelve faint drifting
   motes.

Nothing uses the frame time, so the simulation runs faster on a high-refresh
display.

## The shader

The fragment shader works in CSS pixels: it divides `gl_FragCoord` by the device
pixel ratio, so blob positions from the simulation need no conversion.

For each pixel it:

- starts from a vertical gradient between the palette's two background colours,
  plus a glow rising from the bottom edge;
- sums each blob's field `r² × strength / (d² + 1)`, skipping blobs more than
  25 radii away in either axis. Blobs contributing more than 0.003 also add
  their colour, picked from the palette's five colours by temperature;
- where the total field passes 1, blends from the background to the weighted
  blob colour with a smooth edge between 0.85 and 1.1, and brightens it by how
  far the field is over 1 × *Glow Intensity*;
- adds a highlight near the upper left of each blob it is inside, and a glow
  under a pressed pointer.

WebGL 1 has no dynamic loop bounds, so the loop runs to the constant 64
(`MAX_BLOBS`) and breaks at `u_numBlobs`. The same constant caps **Add Blobs**.

## Sizing

`resize()` sets both canvases' backing stores to the window size × the device
pixel ratio, capped at 3, and updates the WebGL viewport. The starting blob
count is the window area ÷ 28 000 px², at least 14, so a phone gets fewer blobs
than a desktop monitor.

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
| `_headers` | `Content-Security-Policy` allows inline script and styles (the app is one file) and Google Fonts; nothing else loads. Plus `nosniff`, `DENY` framing and a referrer policy |
| `wrangler.toml` | Worker `lava-lamp`, custom domain, `assets.directory = "./"` |
| `.assetsignore` | Keeps `wrangler.toml`, the repository docs and `docs/` off the site |
