# glstage preview design

Approved scope: a Node CLI using one pinned Three.js engine and one Playwright Chromium build to inspect local, self-contained GLB files. No URL inputs, LLMs, automatic repairs, baseline diffs, or second engine.

The CLI parses the GLB container before serving only its in-memory bytes and package-owned browser scripts/decoders on loopback. The browser context blocks every other origin. Draco mesh decoding and KTX2 texture transcoding have separate statuses. A fixed 640×640 viewport, neutral background, lights, perspective camera and seven viewing directions produce PNG files. Reports contain input hashes before/after, software versions, renderer identity, logs and request evidence. Software rendering is named explicitly. Animation stays at its initial pose.

Exit 0 means this bounded render completed without captured errors. Exit 1 means confirmed asset loading/content/render error. Exit 2 means unsupported input or unavailable/inconclusive environment. All paths return the same JSON envelope on stdout; writable report directories also receive JSON and offline HTML. Pixel statistics without a baseline are warnings only; black or untextured material does not itself fail.

Files: bin/glstage.js (arguments and process status), src/input.js (GLB trust boundary), src/run.js (browser and local server lifecycle), src/viewer.js (Three.js scene and screenshots), src/report.js (offline report), test/*.test.js and test/fixtures.js (real browser contracts and synthetic fixtures).

Validation order: real browser feasibility; failing CLI contract tests then minimal implementation; real sourced asset with retained license/provenance; corrupt Draco/KTX2 data through actual decoders; environment failure; clean tarball install and offline checks. Input files stay byte-identical. Root owns remote publication and independent review.
