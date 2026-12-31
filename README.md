<p align="center">
  <img src="docs/icon.svg" width="256" height="256" alt="Lava Lamp icon">
</p>

# Lava Lamp

<!-- BADGES:START -->
![HTML, CSS, JS no build step](https://img.shields.io/badge/HTML,%20CSS,%20JS-no%20build%20step-e34f26?style=flat-square&logo=html5)
![Cloudflare Workers static assets](https://img.shields.io/badge/Cloudflare%20Workers-static%20assets-f38020?style=flat-square&logo=cloudflare)
[![Licence GPL-3.0-or-later](https://img.shields.io/badge/licence-GPL--3.0--or--later-blue?style=flat-square)](LICENSE.md)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square)](CONTRIBUTING.md)
<!-- BADGES:END -->

## Table of Contents

- [Description](#description)
- [Screenshots](#screenshots)
- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
  - [Controls](#controls)
  - [Tilt and shake](#tilt-and-shake)
- [Deployment](#deployment)
- [Architecture](#architecture)
- [Credits](#credits)
- [Contributing](#contributing)
- [License](#license)

## Description

A lava lamp that fills the browser window. A pool of wax warms on the floor,
swells into a dome, pulls away on a thinning neck, rises, cools near the top and
sinks again, merging and splitting on the way. You can warm and drag it with a
touch or the mouse, change the colours and the physics from a side panel, and on
a phone, tilt the device to pour the wax around.

The wax isn't animated: the page solves the flow of two viscous liquids that
don't mix, with heat, buoyancy and surface tension. It has no libraries and no
build step. A WebGPU shader lights the result, or WebGL 2 where there is no
WebGPU. It runs live at [lava-lamp.geoffmyers.com](https://lava-lamp.geoffmyers.com).

## Screenshots

<p align="center">
  <img src="docs/screenshots/desktop.png" width="100%" alt="A window-filling lava lamp in the Magma palette: glowing yellow and orange wax with soft highlights on a dark red background">
</p>

<p align="center"><em>The default Magma palette in a desktop browser window.</em></p>

<p align="center">
  <img src="docs/screenshots/controls.png" width="68%" alt="The lamp in the purple Neon palette with the control panel open, showing quick actions, eight palette swatches and physics sliders">
  <img src="docs/screenshots/phone.png" width="24%" alt="The lamp on a phone-sized screen, with wax rising and sinking">
</p>

<p align="center"><em>Left: the control panel open, with the Neon palette chosen. Right: the same page on a phone-sized screen.</em></p>

## Features

- **Real fluid motion.** Two immiscible fluids on a grid: viscous flow, heat
  carried and conducted, wax that floats when hot, and surface tension that
  rounds it off and pinches necks apart. The amount of wax never drifts.
- **Lit as solid wax.** The shader gives the wax a rounded depth, lights it from
  the bulb below, lets thin parts glow through, and adds a soft highlight.
- **Touch and mouse.** Pressing warms the wax under your finger, and dragging
  pulls the fluid along.
- **Tilt and shake** on a phone: gravity follows the device, and a sharp shake
  swirls the wax and breaks it up.
- **Eight palettes:** Magma, Ocean, Neon, Sunset, Acid, Ice, Rose and Aurora.
- **Ten sliders** for lamp heat, cooling, wax thickness, surface tension, wax
  expansion, gravity, tilt sensitivity, touch force and radius, and glow.
- **Quick actions:** heat burst, cool down, add or remove wax, low gravity,
  turbulence, and a reset that restores every default.
- **Any screen, any refresh rate.** The lamp takes the window's shape, keeps its
  wax when you turn the device, and runs at the same speed at 60 or 120 Hz.

## Requirements

- A browser with **WebGPU** or **WebGL 2** (any current desktop or mobile browser).
  WebGPU also needs the page served over HTTPS or from `localhost`; otherwise the
  lamp uses WebGL.
- For tilt and shake: a phone or tablet with motion sensors, and the page served
  over **HTTPS** (browsers only expose device motion to secure pages; iOS also
  asks for permission).
- To serve it locally: any static file server, for example Python 3.
- To deploy it as the author does: a Cloudflare account and
  [Wrangler](https://developers.cloudflare.com/workers/wrangler/) 4.

## Installation

```bash
git clone https://github.com/geoffmyers/lava-lamp.git
cd lava-lamp
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Opening `index.html` straight from disk also
works, since the page loads nothing but its own scripts and a web font.

## Usage

Press or drag anywhere on the lamp to warm the wax under your finger or pointer and pull it along.
A hint at the bottom of the screen fades after your first touch.

### Controls

The **☰** button at the top right opens the side panel:

| Section | What it holds |
|---|---|
| Quick Actions | Heat Burst, Cool Down, Add Wax and Remove Wax (4 % of the lamp at a time, from 5 % to 45 %), Low Gravity, Turbulence, Gyroscope, Shake, and Reset Simulation |
| Palette | The eight colour schemes |
| Physics | Lamp Heat, Cooling, Wax Thickness, Surface Tension, Wax Expansion, Gravity, Gyro Sensitivity, Touch Force, Touch Radius |
| Display | Glow |

Each slider multiplies the lamp's normal value, so 1.00 is the default.

The credits at the bottom of the panel name the renderer in use. Add
`?renderer=webgl` to the address to use WebGL even where WebGPU works.

If the system asks for reduced motion, or after **Pause Animation**, the lamp
stays still and moves only while you touch it.

Nothing is saved: reloading the page, or **Reset Simulation**, returns every
setting to its default.

### Tilt and shake

Tap **Gyroscope** in the panel. The page explains what it will do and asks
before requesting motion access; on iOS the system then shows its own prompt.
Once enabled, an indicator at the top left shows the direction of gravity, and
tilting the device moves the wax. **Shake** uses the same permission: with it
on, a sharp shake breaks up the wax.

## Deployment

The site is deployed as a [Cloudflare Worker with static
assets](https://developers.cloudflare.com/workers/static-assets/). The
repository root is the asset directory:

- `wrangler.toml` names the Worker and its custom domain. Both are the author's:
  change `name`, `account_id` and `routes` before deploying your own copy.
- `_headers` sets the Content-Security-Policy and other security headers.
  Wrangler 4 applies it; older versions uploaded it as a public file instead.
- `.assetsignore` keeps the repository's own files (this README, the licence,
  `wrangler.toml`) from being served.

```bash
npx wrangler@4 deploy
```

## Architecture

`fluid.js` is the physics, on the CPU: it advances the wax, heat and flow on a
grid of 128 cells across the shorter side, about 30 times a second. `index.html`
is everything else: the panel, the input, and a full-screen shader that lights
the grid. Each frame blends the last two states of the fluid, uploads them as a
small texture, and draws once. A second, 2D canvas adds dust that drifts with
the liquid.

| Path | Role |
|---|---|
| `index.html` | The page: controls, input, renderers and shaders |
| `fluid.js` | The physics; also runs in Node |
| `_headers` | Security headers, including the Content-Security-Policy |
| `wrangler.toml` | Cloudflare Worker name, custom domain and asset directory |
| `.assetsignore` | Files Wrangler must not publish |
| `tests/` | Physics test, and a browser test of the animation, touch and both renderers |
| `docs/` | README icon and screenshots |

See [ARCHITECTURE.md](ARCHITECTURE.md) for the equations, how
they are solved, and the shader.

## Credits

- Set in [Outfit](https://fonts.google.com/specimen/Outfit), served by Google
  Fonts under the SIL Open Font License.
- Built on the browser's
  [WebGPU](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API),
  [WebGL](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API) and
  [Device Orientation](https://developer.mozilla.org/en-US/docs/Web/API/Device_orientation_events)
  APIs; no libraries.
- The README icon is the [Font Awesome](https://fontawesome.com/) `fire` glyph,
  as shown for this app on [geoffmyers.com](https://www.geoffmyers.com), used under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Written by Geoff Myers ([geoffmyers.com](https://www.geoffmyers.com)).

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md)
for setup, checks and how this repository is published.

## License

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY
WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
PARTICULAR PURPOSE. See [LICENSE.md](LICENSE.md) for the full text of the GNU
General Public License.

SPDX-License-Identifier: `GPL-3.0-or-later`
