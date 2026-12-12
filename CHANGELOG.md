# Changelog

## 0.1.0-preview.2 — 2026-12-12

- Added offline 7-view PR comparison CLI `glstage-diff` (`bin/glstage-diff.js`, `src/diff.js`) with synthetic unit tests (`test/diff.test.js`), generating deterministic `diff.json` and GitHub PR-ready `pr-comment.md` with decoder/view SHA-256 diffs and structured `repair_hints`.
- Reject missing or incompatible render identity/settings with `unable` when both comparison reports contain views; PNG hash changes alone are not visual defect findings.
- Added real GLB asset trial documentation and Windows reproduction steps (`docs/real-asset-trial.md`, `docs/real-asset-trial.zh-CN.md`).
- Include linked documentation, illustration, contribution and security notes in the npm tarball.
- Added CI, release, and MIT license badges plus an illustrative workflow/report overview (`docs/assets/glstage-demo.svg`) to `README.md` and `README.zh-CN.md`.
- Added `CONTRIBUTING.md` and `SECURITY.md` documenting development setup, PR expectations, and explicit security boundaries.
- Hardened `.gitignore` with `.env*`, `.DS_Store`, `Thumbs.db`, `npm-debug.log*`, and `_validation/`.

## 0.1.0-preview.1

- Local self-contained GLB rendering with pinned Chromium/Three.js and seven fixed views.
- JSON/offline HTML, input and screenshot hashes, browser/renderer identity, and captured runtime/request evidence.
- Separate Draco mesh and KTX2 texture statuses; content failures and environment/unsupported cases have distinct exit codes.
- Reject explicit UNC input/output paths before asset/report filesystem I/O.
- Preview boundary: software rendering, initial pose, no visual baseline or physical GPU/device compatibility claim.
