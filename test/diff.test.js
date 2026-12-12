import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { sha256 } from '../src/input.js';
import { STANDARD_VIEWS } from '../src/diff.js';
import { settings as fixedSettings } from '../src/report.js';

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
  environment = { node: 'v22.14.0', platform: 'win32', arch: 'x64', osRelease: 'test', playwright: '1.65.2', three: '0.187.0', browserVersion: '159.0.8154.6', browserRevision: '1255', browserExecutable: '/synthetic/chromium', browserCommandLine: ['/synthetic/chromium', '--headless'], browserSha256: 'a'.repeat(64), renderer: 'SwiftShader', vendor: 'Google Inc.', webgl: 'WebGL 2.0', softwareRenderer: true },
  settings = structuredClone(fixedSettings),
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
      environment: {},
      settings: {},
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

test('incomplete fixed settings on both sides are unable before output creation', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-settings-missing-'));
  try {
    const cases = [{ label: 'empty', settings: {} }];
    for (const field of Object.keys(fixedSettings)) {
      const settings = structuredClone(fixedSettings);
      delete settings[field];
      cases.push({ label: field, settings });
    }
    for (const field of Object.keys(fixedSettings.lights)) {
      const settings = structuredClone(fixedSettings);
      delete settings.lights[field];
      cases.push({ label: `lights-${field}`, settings });
    }
    for (const { label, settings } of cases) {
      const beforeDir = path.join(root, `${label}-before`);
      const afterDir = path.join(root, `${label}-after`);
      const out = path.join(root, `${label}-out`);
      await writeSyntheticReportDir(beforeDir, { settings });
      await writeSyntheticReportDir(afterDir, { settings });
      const original = await readFile(path.join(beforeDir, 'report.json'));
      const res = runDiff([beforeDir, afterDir, '--out', out]);
      assert.equal(res.status, 2, label);
      assert.equal(res.json.status, 'unable', label);
      assert.match(res.json.errors[0].message, /render settings/, label);
      await assert.rejects(stat(out), { code: 'ENOENT' });
      assert.deepEqual(await readFile(path.join(beforeDir, 'report.json')), original);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('invalid fixed setting values on both sides are unable', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-settings-invalid-'));
  try {
    const cases = [
      { width: 0 }, { height: 640.5 }, { deviceScaleFactor: -1 },
      { background: null }, { background: 'not-a-color' },
      { cameraFov: 0 }, { cameraFov: 180 }, { cameraFov: '45' },
      { framingMargin: 0 }, { pose: 'animated' },
      { lights: { hemisphere: -1, key: 3, fill: 1.5 } },
      { lights: { hemisphere: 2, key: null, fill: 1.5 } },
      { lights: { hemisphere: 2, key: 3, fill: '1.5' } },
      { chromiumArgs: [] }, { chromiumArgs: [false] }, { chromiumArgs: [''] }
    ];
    for (const [index, invalid] of cases.entries()) {
      const settings = { ...structuredClone(fixedSettings), ...invalid };
      const beforeDir = path.join(root, `before-${index}`);
      const afterDir = path.join(root, `after-${index}`);
      const out = path.join(root, `out-${index}`);
      await writeSyntheticReportDir(beforeDir, { settings });
      await writeSyntheticReportDir(afterDir, { settings });
      const res = runDiff([beforeDir, afterDir, '--out', out]);
      assert.equal(res.status, 2, JSON.stringify(invalid));
      assert.equal(res.json.status, 'unable');
      await assert.rejects(stat(out), { code: 'ENOENT' });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('matching complete legal settings remain comparable regardless of object key order', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-settings-valid-'));
  try {
    const settings = {
      ...structuredClone(fixedSettings), width: 800, height: 480, deviceScaleFactor: 2,
      background: '#000000', cameraFov: 60, framingMargin: 1.5,
      lights: { hemisphere: 0, key: 3, fill: 0 }
    };
    const reordered = Object.fromEntries(Object.entries(settings).reverse());
    reordered.lights = Object.fromEntries(Object.entries(settings.lights).reverse());
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    await writeSyntheticReportDir(beforeDir, { settings });
    await writeSyntheticReportDir(afterDir, { settings: reordered });
    const res = runDiff([beforeDir, afterDir, '--out', path.join(root, 'out')]);
    assert.equal(res.status, 0);
    assert.equal(res.json.diff.summary.unchangedViews, 7);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('invalid render identity values on both sides are unable', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-identity-invalid-'));
  try {
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    const base = await writeSyntheticReportDir(beforeDir);
    await writeSyntheticReportDir(afterDir);
    const cases = [];
    for (const field of Object.keys(base.environment).filter(field => field !== 'softwareRenderer')) {
      for (const value of [undefined, '', ' ', 123]) cases.push({ field, value });
    }
    cases.push(
      { field: 'browserSha256', value: 'g'.repeat(64) },
      { field: 'browserSha256', value: 'a'.repeat(63) },
      { field: 'softwareRenderer', value: 'true' },
      { field: 'softwareRenderer', value: 1 },
      { field: 'softwareRenderer', value: null },
      { field: 'browserCommandLine', value: [] },
      { field: 'browserCommandLine', value: [false] }
    );
    for (const [index, { field, value }] of cases.entries()) {
      const report = structuredClone(base);
      if (value === undefined) delete report.environment[field];
      else report.environment[field] = value;
      const raw = JSON.stringify(report);
      for (const dir of [beforeDir, afterDir]) await writeFile(path.join(dir, 'report.json'), raw);
      const out = path.join(root, `out-${index}`);
      const res = runDiff([beforeDir, afterDir, '--out', out]);
      assert.equal(res.status, 2, `${field}=${JSON.stringify(value)}`);
      assert.equal(res.json.status, 'unable');
      assert.match(res.json.errors[0].message, /render identity/);
      await assert.rejects(stat(out), { code: 'ENOENT' });
      for (const dir of [beforeDir, afterDir]) assert.equal(await readFile(path.join(dir, 'report.json'), 'utf8'), raw);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('invalid report envelopes are unable even without views', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-report-invalid-'));
  try {
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    const base = await writeSyntheticReportDir(beforeDir, { status: 'unable', exitCode: 2, includeViews: false });
    await writeSyntheticReportDir(afterDir, { status: 'unable', exitCode: 2, includeViews: false });
    const cases = [{}];
    for (const field of ['schemaVersion', 'tool', 'status', 'exitCode', 'views']) {
      const report = structuredClone(base);
      delete report[field];
      cases.push(report);
    }
    cases.push(
      { ...base, schemaVersion: '1' }, { ...base, schemaVersion: 2 },
      { ...base, tool: { name: 'another-tool', version: '0.1.0' } },
      { ...base, tool: { name: 'glstage', version: '' } },
      { ...base, tool: { name: 'glstage', version: ' ' } },
      { ...base, tool: { name: 'glstage', version: 2 } },
      { ...base, tool: { name: 'glstage' } },
      { ...base, tool: { version: '0.1.0' } },
      { ...base, status: 'unknown' }, { ...base, exitCode: '2' },
      { ...base, exitCode: 0 }, { ...base, views: {} }
    );
    for (const [index, report] of cases.entries()) {
      for (const dir of [beforeDir, afterDir]) await writeFile(path.join(dir, 'report.json'), JSON.stringify(report));
      const out = path.join(root, `out-${index}`);
      const res = runDiff([beforeDir, afterDir, '--out', out]);
      assert.equal(res.status, 2, JSON.stringify(report));
      assert.equal(res.json.status, 'unable');
      assert.match(res.json.errors[0].message, /glstage report/);
      await assert.rejects(stat(out), { code: 'ENOENT' });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('boolean false identity and complete no-view inability reports remain supported', async () => {
  const root = await mkdtemp(path.join(outputRoot, 'diff-identity-valid-'));
  try {
    const beforeDir = path.join(root, 'before');
    const afterDir = path.join(root, 'after');
    const report = await writeSyntheticReportDir(beforeDir);
    report.environment.softwareRenderer = false;
    await writeFile(path.join(beforeDir, 'report.json'), JSON.stringify(report));
    await writeSyntheticReportDir(afterDir, { environment: report.environment });
    const same = runDiff([beforeDir, afterDir, '--out', path.join(root, 'same')]);
    assert.equal(same.status, 0);
    assert.equal(same.json.diff.summary.unchangedViews, 7);

    const after = structuredClone(report);
    after.environment.softwareRenderer = true;
    await writeFile(path.join(afterDir, 'report.json'), JSON.stringify(after));
    assert.equal(runDiff([beforeDir, afterDir, '--out', path.join(root, 'different-bool')]).status, 2);
    after.environment.softwareRenderer = false;
    after.tool.version = '0.1.0-preview.1';
    await writeFile(path.join(afterDir, 'report.json'), JSON.stringify(after));
    assert.equal(runDiff([beforeDir, afterDir, '--out', path.join(root, 'different-version')]).status, 2);

    const unableDir = path.join(root, 'unable');
    await writeSyntheticReportDir(unableDir, {
      status: 'unable', exitCode: 2, environment: {}, settings: {}, includeViews: false,
      errors: [{ category: 'environment', message: 'Synthetic unavailable browser' }]
    });
    const recovery = runDiff([unableDir, beforeDir, '--out', path.join(root, 'recovery')]);
    assert.equal(recovery.status, 0);
    assert.equal(recovery.json.diff.status.transition, 'unable -> pass');
    assert.equal(recovery.json.diff.summary.addedViews, 7);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
