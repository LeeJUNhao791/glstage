#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { localPath } from '../src/input.js';
import { problem } from '../src/report.js';
import { compareReports, writeDiffOutput } from '../src/diff.js';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

let output = {
  schemaVersion: 1,
  tool: { name: 'glstage-diff', version: pkg.version },
  status: 'unable',
  exitCode: 2,
  errors: []
};

try {
  let args;
  try {
    args = parseArgs({
      options: {
        out: { type: 'string' },
        help: { type: 'boolean' },
        version: { type: 'boolean' }
      },
      allowPositionals: true,
      strict: true
    });
  } catch (error) {
    throw problem('unsupported', error.message);
  }

  if (args.values.help || args.values.version) {
    output = {
      schemaVersion: 1,
      tool: { name: 'glstage-diff', version: pkg.version },
      status: 'pass',
      exitCode: 0,
      message: args.values.help
        ? 'Usage: glstage-diff <before-report-dir> <after-report-dir> --out <new-directory>. Offline comparison emitting diff.json and pr-comment.md.'
        : pkg.version,
      errors: []
    };
  } else {
    if (args.positionals.length !== 2 || !args.values.out) {
      throw problem('unsupported', 'Usage: glstage-diff <before-report-dir> <after-report-dir> --out <new-directory>.');
    }
    const [beforeDir, afterDir] = args.positionals;
    // Validate all local paths up front before any filesystem I/O
    localPath(beforeDir);
    localPath(afterDir);
    localPath(args.values.out);

    const diff = await compareReports(beforeDir, afterDir);
    await writeDiffOutput(diff, args.values.out);
    output = {
      schemaVersion: 1,
      tool: { name: 'glstage-diff', version: pkg.version },
      status: 'pass',
      exitCode: 0,
      artifacts: { json: 'diff.json', markdown: 'pr-comment.md' },
      diff,
      errors: []
    };
  }
} catch (error) {
  output.exitCode = error.exitCode ?? 2;
  output.status = 'unable';
  output.errors.push({ category: error.category ?? 'environment', message: error.message });
} finally {
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  process.exitCode = output.exitCode;
}
