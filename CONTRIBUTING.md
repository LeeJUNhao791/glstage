# Contributing to glstage

Thank you for your interest in contributing to `glstage`.

`glstage` aims to stay small, factual, and boundary-explicit: every claim in code, reports, and documentation must match what the pinned headless Chromium + Three.js scene actually verifies.

## Development setup

Requires **Node.js 22 or newer**.

```sh
npm ci
npm run install:browser
npm test
```

- On Linux, install Playwright's OS dependencies before running Chromium tests:

  ```sh
  npx playwright install --with-deps chromium --only-shell
  ```

- To keep the Chromium binary in a specific directory, set `PLAYWRIGHT_BROWSERS_PATH` to the same path for both installation and test/CLI runs.
- To verify package contents before opening a PR, run `npm pack` and inspect the tarball.

## Project guidelines

- **Preserve the 3-state CLI contract**:
  - `0` (`pass`): bounded load and seven views completed without captured errors.
  - `1` (`fail`): confirmed content, loader, decoder, or captured render error.
  - `2` (`unable`): unsupported input/extension, unavailable browser/WebGL, timeout, I/O/report failure, or other inconclusive environment.
- **No network during rendering**: rendering must use only the per-run loopback server, allowlisted package resources/decoders, and the local input GLB. Never auto-download browsers or fetch remote assets during rendering.
- **Keep fixtures synthetic and the npm package lean**: `test/` uses synthetic fixtures. Do not commit third-party or licensed `.glb` assets into the npm package; real-asset trial documentation belongs under `docs/` with reproducible download/hash steps and upstream credits.
- **Maintain bilingual documentation parity**: when updating `README.md` or `docs/real-asset-trial.md`, keep `README.zh-CN.md` and `docs/real-asset-trial.zh-CN.md` aligned.
- **Be explicit about boundaries**: do not overstate what software rendering (SwiftShader), fixed lighting, initial pose, or pixel statistics can prove.

## Pull request checklist

1. Keep changes focused and well-scoped.
2. Add or update tests in `test/` for behavior changes (including `test/local-paths.test.js`, `test/cli.test.js`, or `test/feasibility.test.js` as appropriate).
3. Ensure `npm test` passes and CI (`.github/workflows/ci.yml`) is green.
4. Update `CHANGELOG.md` under `## Unreleased` when introducing user-visible changes.
