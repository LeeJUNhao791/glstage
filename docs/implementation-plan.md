# glstage implementation plan

Goal: a minimal installable preview with reproducible local GLB rendering and honest exit statuses.

- [x] Add a Node test that imports pinned Three.js from a loopback server, renders geometry in real Chromium, reads pixels and records browser/renderer. Initial `npm run test:feasibility` passed. A later redundant recheck was interrupted under host memory pressure; its final command is not reported as passing.
- [x] Add failing Node CLI tests for successful black/untextured assets, invalid GLB, unsupported external references, missing Chromium, and genuine corrupt Draco/KTX2 decoder inputs. Retain the initial failures and all actual exits.
- [x] Implement `bin/glstage.js` and the four focused modules described in design.md. All 13 CLI contracts passed in the final combined run; the extra feasibility recheck made that overall command exit 1 after it was stopped. The black isometric PNG was inspected. Offline HTML browser QA remains pending.
- [ ] Read-only reuse of the frozen Avocado/mounting plate inputs: copy provenance/license into new evidence, run the CLI, compare original hashes before/after.
- [x] Add English/Chinese README, MIT notice, changelog, GitHub templates and locked-dependency CI. `npm pack --offline --ignore-scripts` produced the preview tarball. Clean install and installed normal/fault rendering status are recorded in the external handoff; browser-heavy follow-up was deferred by Root under resource pressure.
- [ ] Record exact commands, actual exit codes, file hashes and git identity in evidence `REVIEW-HANDOFF.md` and `.json`. Commit only this repository on a codex/ branch and hand over for independent review.
