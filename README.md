# glstage

[![CI](https://github.com/LeeJUNhao791/glstage/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/LeeJUNhao791/glstage/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/LeeJUNhao791/glstage?include_prereleases)](https://github.com/LeeJUNhao791/glstage/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

Render a local, self-contained GLB in a fixed headless Chromium + Three.js scene. Keep seven PNG views, a JSON result, and an HTML report that opens offline.

Preview `0.1.0-preview.2`. No model service, API key, paid model, or LLM is used. [中文说明](README.zh-CN.md).

![Illustrative diagram of the glstage local CLI guardrails, fixed headless Chromium + Three.js scene, seven-view offline report bundle, and 3-state exit contract](docs/assets/glstage-demo.svg)

*Illustrative overview of the CLI flow, fixed scene boundaries, offline report bundle, and 3-state exit contract.*

![15-second offline CLI walkthrough of glstage 0.1.0-preview.2 version output, UNC guardrail, missing Chromium rev 1255 boundary, and glstage-diff synthetic report comparison](docs/assets/glstage-demo.gif)

*15-second offline CLI replay rendered from actual local `0.1.0-preview.2` runs (step 5 uses synthetic `report.json` fixtures; this environment lacks `chromium_headless_shell-1255`, so no live WebGL capture is shown). See the [verbatim sanitized transcript](docs/assets/glstage-demo-transcript.txt).*

## Install and run

Requires Node.js 22 or newer. From a source checkout:

```sh
npm ci
npm run install:browser
node bin/glstage.js ./model.glb --out ./model-report
```

For an unpublished tarball:

```sh
npm install /path/to/glstage-0.1.0-preview.2.tgz
npx playwright install chromium --only-shell
npx glstage ./model.glb --out ./model-report
```

Browser installation uses the network. Rendering uses only a loopback server, package-owned scripts/decoders, and the given asset. It does not download a browser automatically. On Linux, install Playwright's OS dependencies first (`npx playwright install --with-deps chromium --only-shell`). Set `PLAYWRIGHT_BROWSERS_PATH` to retain the browser in a chosen directory; use the same value for installation and rendering.

Use a new or empty output directory. The CLI does not modify the input. Standard output contains one JSON envelope for success and handled errors. `--help` and `--version` also return JSON. Report-write failures remain visible on stdout even if files cannot be written.

## Results

| Exit | Status | Meaning |
| --- | --- | --- |
| 0 | `pass` | The bounded load and seven views completed without captured errors. |
| 1 | `fail` | Confirmed content, loader, decoder, or captured render error. |
| 2 | `unable` | Unsupported input, unavailable browser/WebGL, timeout, I/O/report failure, or other inconclusive environment. |

The directory contains `report.json`, `report.html`, and `views/*.png`. The HTML uses relative image paths and no remote scripts, styles, fonts, or images. Keep these files together. Reports include the input SHA-256 before/after, tool/Node/OS/Chromium/Three.js versions, executable path and hash, renderer/vendor identity, launch settings, request evidence, console/page/load errors, and screenshot hashes.

### Offline 7-view PR comparison (`glstage-diff`)

Compare two existing `glstage` report directories offline without launching Chromium:

```sh
node bin/glstage-diff.js ./before-report ./after-report --out ./diff-report
# or after install:
npx glstage-diff ./before-report ./after-report --out ./diff-report
```

`glstage-diff` is strictly read-only on inputs, create-only on `--out`, and enforces the same local-path / UNC guardrails as `glstage`. It writes deterministic, path-free `diff.json` and a GitHub PR-ready `pr-comment.md` comparing status, Draco/KTX2 decoder states, error/warning counts, all 7 view PNG SHA-256 hashes and pixel-stat deltas, plus structured `repair_hints` when the `after` report contains decoder, Meshopt, empty-geometry, or visual-risk findings.

When both reports contain views, their tool version, recorded render environment and fixed scene settings must match; missing or incompatible identity returns `2 / unable` before creating output. A failed load without views can still be compared for status/decoder recovery. A changed PNG hash records different bytes and does not prove a visual defect.

`decoders.draco` describes **mesh** decoding; `decoders.ktx2` describes **texture** loading/transcoding. Their statuses distinguish not used, pending, successful, and failed operations. An extension declaration alone does not prove decoding happened. Errors come from the actual loader/decoder path. Local decoder-resource failures are classified as environment failures.

## Fixed scene and boundaries

- Playwright `1.65.2`, Three.js `0.187.0`, their bundled Chromium build, and explicit SwiftShader software rendering. This is **not physical GPU compatibility evidence**.
- 640×640 pixels, device scale 1, sRGB output, neutral `#eeeeee` background, hemisphere/key/fill lights, 45° perspective, deterministic framing from the scene bounds.
- Front/back/left/right/top/bottom and isometric views. glTF Y-up; front is +Z. Animation is held at its initial pose. Asset lights and cameras are not used as the report camera/lighting.
- Only local `.glb`, glTF 2.0, self-contained buffers/images, and implemented required extensions are accepted. Embedded `data:` resources are allowed; external files and URLs are not. Meshopt-compressed assets are currently unsupported. Maximum input size: 128 MiB.
- Input and output paths reject explicit UNC shares (including slash, backslash, and extended UNC forms) before asset/report file I/O. Ordinary local drive paths and local `\\?\E:\...` drive paths are accepted. Mapped network drives and symlinks are not resolved into a filesystem sandbox; choose genuinely local paths.
- Unknown optional extensions produce a warning; unknown required extensions return `unable`. This is not a complete glTF schema validator.
- Pixel statistics have no reference baseline and are risk hints only. Black, untextured, transparent, or low-contrast material is never rejected just for its color/statistics. A load with no renderable geometry is a content failure.
- A pass does not verify intended appearance, every shader/material problem, animation playback, physical dimensions, other browsers/engines, mobile devices, or hardware drivers. Fixed lighting has no environment map, so some reflective/transmissive assets can appear different from their intended presentation.
- The network guard blocks all origins except the per-run loopback origin and embedded resources. Only allowlisted package resources and asset bytes are served. Do not expose this service to a network. This preview is not a security sandbox for hostile or oversized assets.

[Real GLB trial and reproduction steps](docs/real-asset-trial.md).

## Development

```sh
npm test
npm pack
```

Tests execute real Chromium, including black untextured geometry, malformed input, unsupported references/extensions, absent browser, and corrupted Draco/KTX2 binary data. Test fixtures are synthetic and do not claim to represent real-world asset coverage. Independent sourced-asset evidence belongs in the external validation bundle, not in the npm package.

Source is MIT licensed. Dependencies retain their own licenses. No model files are bundled in the published package. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
