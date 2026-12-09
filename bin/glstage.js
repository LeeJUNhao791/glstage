#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { newReport, problem, writeReport } from '../src/report.js';
import { readInput, sha256, localPath } from '../src/input.js';
import { render } from '../src/run.js';

const report = newReport();
let out = null;
try {
  let args;
  try {
    args = parseArgs({ options: { out: { type: 'string' }, help: { type: 'boolean' }, version: { type: 'boolean' } }, allowPositionals: true, strict: true });
  } catch (error) { throw problem('unsupported', error.message); }
  if (args.values.help || args.values.version) {
    report.message = args.values.help ? 'Usage: glstage <local.glb> [--out <new-or-empty-directory>]. Exit 0 pass; 1 content/load/render failure; 2 unsupported or environment inability. Install the pinned browser first: npx playwright install chromium --only-shell.' : report.tool.version;
  } else {
    if (args.positionals.length !== 1) throw problem('unsupported', 'Usage: glstage <local.glb> [--out <directory>].');
    localPath(args.positionals[0]);
    out = localPath(args.values.out ?? 'glstage-report');
    await mkdir(out, { recursive: true });
    if ((await readdir(out)).length) { out = null; throw problem('environment', 'Output directory must be new or empty. Existing files were preserved.'); }
    const bytes = await readInput(args.positionals[0], report);
    await render(bytes, out, report);
  }
  report.status = 'pass';
  report.exitCode = 0;
} catch (error) {
  report.exitCode = error.exitCode ?? 2;
  report.status = report.exitCode === 1 ? 'fail' : 'unable';
  report.errors.push({ category: error.category ?? 'environment', message: error.message });
} finally {
  if (report.input.sha256Before) {
    try {
      report.input.sha256After = sha256(await readFile(report.input.path));
      report.input.unchanged = report.input.sha256After === report.input.sha256Before;
      if (!report.input.unchanged) throw new Error('Input changed during this run; results are inconclusive.');
    } catch (error) {
      report.status = 'unable'; report.exitCode = 2;
      report.errors.push({ category: 'environment', message: error.message });
    }
  }
  report.finishedAt = new Date().toISOString();
  if (out) {
    try { await writeReport(report, out); }
    catch (error) {
      report.status = 'unable'; report.exitCode = 2;
      report.artifacts = { json: null, html: null };
      report.errors.push({ category: 'environment', message: `Could not write report: ${error.message}` });
    }
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exitCode = report.exitCode;
}
