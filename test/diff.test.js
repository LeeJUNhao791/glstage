import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { sha256 } from '../src/input.js';
import { STANDARD_VIEWS } from '../src/diff.js';

const cli = fileURLToPath(new URL('../bin/glstage-diff.js', import.meta.url));
const preload = new URL('./helpers/deny-unc-io.js', import.meta.url).href;
const outputRoot = fileURLToPath(new URL('../test-output/', import.meta.url));
await mkdir(outputRoot, { recursive: true });

function fakePng(tag) {
  // Deterministic PNG-like bytes for SHA-256 fixture testing
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(tag, 'utf8')
  ]);
}

async function writeSyntheticReportDir(dir, {
  status = 'pass',
  exitCode = 0,
  assetTag = 'asset-v1',
  dracoStatus = 'not-used',
  ktx2Status = 'not-used',
  errors = [],
  warnings = [],
  environment = { node: 'v22.14.0', platform: 'win32', arch: 'x64', osRelease: 'test', playwright: '1.65.2', three: '0.187.0', browserVersion: '159.0.8154.6', browserRevision: '1255', browserSha256: 'a'.repeat(64), renderer: 'SwiftShader', vendor: 'Google Inc.', webgl: 'WebGL 2.0', softwareRenderer: true },
  settings = { width: 640, height: 640, deviceScaleFactor: 1, background: '#eeeeee' },
  includeViews = true,
  viewOverrides = {}
} = {}) {
  await mkdir(dir, { recursive: true });
  const views = [];
  if (includeViews) {
    await mkdir(path.join(dir, 'views'), { recursive: true });
    for (const name of STANDARD_VIEWS) {
      const override = viewOverrides[name] ?? {};
      const bytes = fakePng(override.tag ?? `${assetTag}-${name}`);
      const file = `views/${name}.png`;
      await writeFile(path.join(dir, file), bytes);
      views.push({
        name,
        file,
        sha256: sha256(bytes),
        pixelStats: override.pixelStats ?? { foregroundFraction: 0.25, darkFraction: 0.1 }
      });
    }
  }
  const assetSha = sha256(Buffer.from(assetTag, 'utf8'));
  const report = {
    schemaVersion: 1,
    tool: { name: 'glstage', version: '0.1.0-preview.2' },
    status,
    exitCode,
    environment,
    settings,
    input: { path: path.join(dir, 'PRIVATE_model.glb'), bytes: 1024, sha256Before: assetSha, sha256After: assetSha, unchanged: true },
    decoders: {
      draco: { kind: 'mesh', status: dracoStatus, attempted: dracoStatus === 'not-used' ? 0 : 1, succeeded: dracoStatus === 'succeeded' ? 1 : 0, errors: [] },
      ktx2: { kind: 'texture', status: ktx2Status, attempted: ktx2Status === 'not-used' ? 0 : 1, succeeded: ktx2Status === 'succeeded' ? 1 : 0, errors: [] }
    },
    errors,
    warnings,
    views
  };
  await writeFile(path.join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  return report;
}

function runDiff(args, { withUncGuard = false } = {}) {
  const nodeArgs = withUncGuard ? ['--import', preload, cli, ...args] : [cli, ...args];
  const result = spawnSync(process.execPath, nodeArgs, {
    encoding: 'utf8',
    timeout: 10000,
    env: process.env,
    windowsHide: true
  });
  assert.equal(result.error, undefined, result.error?.message);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, json: JSON.parse(result.stdout) };
}

test('identical passing reports produce deterministic unchanged 7-view diff without path leaks', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-same-'));
  try {
    const beforeDir = path.join(root, 'PRIVATE_before');
    const afterDir = path.join(root, 'PRIVATE_after');
    await writeSyntheticReportDir(beforeDir, { assetTag: 'box-v1' });
    await writeSyntheticReportDir(afterDir, { assetTag: 'box-v1' });
    const beforeRaw = await readFile(path.join(beforeDir, 'report.json'), 'utf8');

    const out1 = path.join(root, 'out-1');
    const out2 = path.join(root, 'out-2');
    const r1 = runDiff([beforeDir, afterDir, '--out', out1]);
    const r2 = runDiff([beforeDir, afterDir, '--out', out2]);

    assert.equal(r1.status, 0);
    assert.equal(r1.json.status, 'pass');
    assert.equal(r1.json.diff.status.transition, 'pass -> pass');
    assert.equal(r1.json.diff.summary.unchangedViews, 7);
    assert.equal(r1.json.diff.summary.changedViews, 0);
    assert.deepEqual(r1.json.diff.repair_hints, []);

    const json1 = await readFile(path.join(out1, 'diff.json'), 'utf8');
    const json2 = await readFile(path.join(out2, 'diff.json'), 'utf8');
    const md1 = await readFile(path.join(out1, 'pr-comment.md'), 'utf8');
    const md2 = await readFile(path.join(out2, 'pr-comment.md'), 'utf8');
    assert.equal(json1, json2);
    assert.equal(md1, md2);
    assert.doesNotMatch(json1, /PRIVATE_/);
    assert.doesNotMatch(md1, /PRIVATE_/);
    assert.match(md1, /## glstage 7-View Comparison/);
    for (const viewName of STANDARD_VIEWS) {
      assert.match(md1, new RegExp(`\\| \`${viewName}\` \\|`));
    }
    assert.equal(await readFile(path.join(beforeDir, 'report.json'), 'utf8'), beforeRaw);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('partial view changes compute SHA-256 diffs and pixelStats deltas accurately', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-views-'));
  try {
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    await writeSyntheticReportDir(beforeDir, { assetTag: 'mesh-v1' });
    await writeSyntheticReportDir(afterDir, {
      assetTag: 'mesh-v2',
      viewOverrides: {
        front: { tag: 'mesh-v2-front-fixed', pixelStats: { foregroundFraction: 0.4, darkFraction: 0.05 } },
        back: { tag: 'mesh-v1-back' },
        left: { tag: 'mesh-v1-left' },
        right: { tag: 'mesh-v1-right' },
        top: { tag: 'mesh-v1-top' },
        bottom: { tag: 'mesh-v1-bottom' },
        isometric: { tag: 'mesh-v2-iso-fixed', pixelStats: { foregroundFraction: 0.35, darkFraction: 0.1 } }
      }
    });

    const out = path.join(root, 'diff-out');
    const res = runDiff([beforeDir, afterDir, '--out', out]);
    assert.equal(res.status, 0);
    const diff = res.json.diff;
    assert.equal(diff.asset.changed, true);
    assert.equal(diff.summary.changedViews, 2);
    assert.equal(diff.summary.unchangedViews, 5);
    const front = diff.views.find(v => v.name === 'front');
    assert.equal(front.status, 'changed');
    assert.equal(front.pixelStatsDelta.foregroundFractionDelta, 0.15);
    assert.equal(front.pixelStatsDelta.darkFractionDelta, -0.05);

    const md = await readFile(path.join(out, 'pr-comment.md'), 'utf8');
    assert.match(md, /\| `front` \| .* \| changed \| \+0\.15 \| -0\.05 \|/);
    assert.match(md, /Summary: 2 changed, 5 unchanged, 0 added, 0 removed, 0 missing\./);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('fail-to-pass transition tracks decoder recovery and added views', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-recover-'));
  try {
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    await writeSyntheticReportDir(beforeDir, {
      status: 'fail',
      exitCode: 1,
      assetTag: 'broken-draco',
      dracoStatus: 'failed',
      errors: [{ category: 'decoder', message: 'Draco decode error' }],
      includeViews: false
    });
    await writeSyntheticReportDir(afterDir, {
      status: 'pass',
      exitCode: 0,
      assetTag: 'fixed-draco',
      dracoStatus: 'succeeded',
      includeViews: true
    });

    const out = path.join(root, 'diff-out');
    const res = runDiff([beforeDir, afterDir, '--out', out]);
    assert.equal(res.status, 0);
    const diff = res.json.diff;
    assert.equal(diff.status.transition, 'fail -> pass');
    assert.equal(diff.decoders.draco.before, 'failed');
    assert.equal(diff.decoders.draco.after, 'succeeded');
    assert.equal(diff.decoders.draco.changed, true);
    assert.equal(diff.errors.delta, -1);
    assert.equal(diff.summary.addedViews, 7);
    assert.deepEqual(diff.repair_hints, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('repair_hints flag Draco, KTX2, Meshopt, empty geometry, and visual risk warnings', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-hints-'));
  try {
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    await writeSyntheticReportDir(beforeDir, { assetTag: 'good' });
    await writeSyntheticReportDir(afterDir, {
      status: 'fail',
      exitCode: 1,
      assetTag: 'bad',
      dracoStatus: 'failed',
      ktx2Status: 'failed',
      errors: [
        { category: 'unsupported', message: 'Meshopt compression is outside this preview.' },
        { category: 'content', message: 'Asset loaded with no renderable geometry.' }
      ],
      warnings: ['front: near-background image; risk hint only, no visual baseline.'],
      includeViews: false
    });

    const out = path.join(root, 'diff-out');
    const res = runDiff([beforeDir, afterDir, '--out', out]);
    assert.equal(res.status, 0);
    const codes = res.json.diff.repair_hints.map(h => h.code);
    assert.deepEqual(codes, [
      'DRACO_DECODE_FAILED',
      'KTX2_DECODE_FAILED',
      'MESHOPT_UNSUPPORTED',
      'EMPTY_GEOMETRY',
      'VISUAL_RISK_HINT'
    ]);
    const md = await readFile(path.join(out, 'pr-comment.md'), 'utf8');
    assert.match(md, /### Repair Hints/);
    for (const code of codes) {
      assert.match(md, new RegExp(code));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('existing --out directory is refused (create-only) without modifying contents', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-exists-'));
  try {
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    const existingOut = path.join(root, 'existing');
    await writeSyntheticReportDir(beforeDir);
    await writeSyntheticReportDir(afterDir);
    await mkdir(existingOut);
    await writeFile(path.join(existingOut, 'keep.txt'), 'preserve me', 'utf8');

    const res = runDiff([beforeDir, afterDir, '--out', existingOut]);
    assert.equal(res.status, 2);
    assert.equal(res.json.status, 'unable');
    assert.equal(await readFile(path.join(existingOut, 'keep.txt'), 'utf8'), 'preserve me');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UNC paths are rejected before filesystem I/O', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-unc-'));
  try {
    const localDir = path.join(root, 'local');
    await writeSyntheticReportDir(localDir);
    const unc = String.raw`\\glstage-unc-test.invalid\share\report`;

    for (const argv of [
      [unc, localDir, '--out', path.join(root, 'out-a')],
      [localDir, unc, '--out', path.join(root, 'out-b')],
      [localDir, localDir, '--out', unc]
    ]) {
      const res = runDiff(argv, { withUncGuard: true });
      assert.doesNotMatch(res.stderr, /UNC_IO_ATTEMPT/, res.stderr);
      assert.equal(res.status, 2);
      assert.equal(res.json.status, 'unable');
      assert.equal(res.json.errors[0].category, 'unsupported');
    }
    await assert.rejects(stat(path.join(root, 'out-a')), { code: 'ENOENT' });
    await assert.rejects(stat(path.join(root, 'out-b')), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('--help and --version return JSON envelopes with exit code 0', () => {
  const helpRes = runDiff(['--help']);
  assert.equal(helpRes.status, 0);
  assert.equal(helpRes.json.status, 'pass');
  assert.match(helpRes.json.message, /glstage-diff/);

  const verRes = runDiff(['--version']);
  assert.equal(verRes.status, 0);
  assert.equal(verRes.json.status, 'pass');
  assert.ok(verRes.json.message);
});

test('incompatible or missing render identity cannot produce a comparable view diff', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-environment-'));
  try {
    const beforeDir = path.join(root, 'before');
    const report = await writeSyntheticReportDir(beforeDir);
    const cases = [
      { environment: { ...report.environment, renderer: 'physical GPU' } },
      { environment: { ...report.environment, browserSha256: 'b'.repeat(64) } },
      { settings: { ...report.settings, width: 800 } },
      { environment: {} }
    ];
    for (const [index, override] of cases.entries()) {
      const afterDir = path.join(root, `after-${index}`);
      const out = path.join(root, `out-${index}`);
      await writeSyntheticReportDir(afterDir, override);
      const res = runDiff([beforeDir, afterDir, '--out', out]);
      assert.equal(res.status, 2);
      assert.equal(res.json.status, 'unable');
      assert.match(res.json.errors[0].message, /render identity|render settings/);
      await assert.rejects(stat(out), { code: 'ENOENT' });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
