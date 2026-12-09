import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cube, glb } from './fixtures.js';

const cli = fileURLToPath(new URL('../bin/glstage.js', import.meta.url));
const outputRoot = fileURLToPath(new URL('../test-output/', import.meta.url));
await mkdir(outputRoot, { recursive: true });
const sha = data => createHash('sha256').update(data).digest('hex');
async function run(data, { args = [], env = {}, inputName = 'model.glb' } = {}) {
  const dir = await mkdtemp(path.join(outputRoot, 'case-'));
  const input = path.join(dir, inputName);
  if (data) await writeFile(input, data);
  const out = path.join(dir, 'report');
  const result = spawnSync(process.execPath, [cli, input, '--out', out, ...args], { encoding: 'utf8', timeout: 90000, env: { ...process.env, ...env }, windowsHide: true });
  assert.equal(result.error, undefined, result.error?.message);
  let report;
  assert.doesNotThrow(() => { report = JSON.parse(result.stdout); }, `Expected JSON stdout, exit ${result.status}: ${result.stderr}`);
  assert.equal(report.exitCode, result.status);
  assert.equal(report.schemaVersion, 1);
  assert.ok(Array.isArray(report.errors));
  assert.ok(Array.isArray(report.console));
  assert.ok(Array.isArray(report.requests));
  assert.ok(report.decoders.draco);
  assert.ok(report.decoders.ktx2);
  if (data) {
    assert.equal(sha(await readFile(input)), sha(data));
    assert.equal(report.input.sha256Before, sha(data));
    assert.equal(report.input.sha256After, sha(data));
  }
  const saved = JSON.parse(await readFile(path.join(out, 'report.json'), 'utf8'));
  assert.deepEqual(saved, report);
  const html = await readFile(path.join(out, 'report.html'), 'utf8');
  assert.ok(html.includes(report.status));
  assert.doesNotMatch(html, /<(?:script|link)[^>]+(?:src|href)="https?:/i);
  return { ...result, report, dir, html };
}

test('black untextured GLB succeeds with seven actual screenshots and renderer identity', async () => {
  const { report, status, dir } = await run(cube({ black: true }));
  assert.equal(status, 0);
  assert.equal(report.status, 'pass');
  assert.equal(report.views.length, 7);
  assert.equal(report.environment.three, '187');
  assert.ok(report.environment.browserVersion);
  assert.ok((await stat(report.environment.browserExecutable)).size > 1000);
  assert.match(report.environment.browserSha256, /^[0-9a-f]{64}$/);
  assert.match(report.environment.renderer, /SwiftShader/i);
  assert.equal(report.environment.softwareRenderer, true);
  assert.equal(report.decoders.draco.status, 'not-used');
  assert.equal(report.decoders.ktx2.status, 'not-used');
  assert.equal(report.network.externalRequests.length, 0);
  for (const view of report.views) {
    const png = await readFile(path.join(dir, 'report', view.file));
    assert.deepEqual([...png.subarray(0, 8)], [137,80,78,71,13,10,26,10]);
    assert.ok(view.pixelStats.foregroundFraction > 0);
    assert.equal(sha(png), view.sha256);
  }
});

test('malformed GLB is a content failure with unchanged input hashes', async () => {
  const { status, report } = await run(Buffer.from('not glb'));
  assert.equal(status, 1);
  assert.equal(report.status, 'fail');
  assert.equal(report.errors[0].category, 'content');
});

test('external resource is unsupported and never requested', async () => {
  const { status, report } = await run(cube({ external: 'https://example.invalid/private.bin' }));
  assert.equal(status, 2);
  assert.equal(report.status, 'unable');
  assert.equal(report.errors[0].category, 'unsupported');
  assert.equal(report.requests.length, 0);
});

test('unknown required extension is unsupported rather than a model defect', async () => {
  const { status, report } = await run(cube({ requiredExtension: 'EXT_glstage_unknown' }));
  assert.equal(status, 2);
  assert.equal(report.errors[0].category, 'unsupported');
});

test('missing Chromium is an environment inability with JSON output', async () => {
  const missingBrowser = await mkdtemp(path.join(outputRoot, 'no-browser-'));
  const { status, report } = await run(cube(), { env: { PLAYWRIGHT_BROWSERS_PATH: missingBrowser } });
  assert.equal(status, 2);
  assert.equal(report.status, 'unable');
  assert.equal(report.errors[0].category, 'environment');
});

test('invalid compressed mesh is passed to the genuine local Draco decoder', async () => {
  const { status, report } = await run(cube({ brokenDraco: true }));
  assert.equal(status, 1);
  assert.equal(report.decoders.draco.status, 'error');
  assert.equal(report.decoders.ktx2.status, 'not-used');
  assert.ok(report.requests.some(r => /draco_decoder.wasm/.test(r.url)));
  assert.ok(report.errors.some(e => e.category === 'draco'));
});

test('invalid compressed texture is passed to the genuine local KTX2 loader', async () => {
  const { status, report } = await run(cube({ brokenKtx2: true }));
  assert.equal(status, 1);
  assert.equal(report.decoders.ktx2.status, 'error');
  assert.equal(report.decoders.draco.status, 'not-used');
  assert.ok(report.requests.some(r => /basis_transcoder.wasm/.test(r.url)));
  assert.ok(report.errors.some(e => e.category === 'ktx2'));
});

test('scene without renderable geometry is a content failure', async () => {
  const { status, report } = await run(glb({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }] }));
  assert.equal(status, 1);
  assert.equal(report.errors[0].category, 'content');
});

test('unsupported file extension is unable', async () => {
  const { status, report } = await run(cube(), { inputName: 'model.gltf' });
  assert.equal(status, 2);
  assert.equal(report.errors[0].category, 'unsupported');
});

test('missing file is an environment inability', async () => {
  const { status, report } = await run(null);
  assert.equal(status, 2);
  assert.equal(report.errors[0].category, 'environment');
  assert.equal(report.input.sha256Before, null);
});

test('existing output is preserved and reported as unable JSON', async () => {
  const dir = await mkdtemp(path.join(outputRoot, 'existing-'));
  const input = path.join(dir, 'model.glb');
  const marker = path.join(dir, 'keep.txt');
  await writeFile(input, cube());
  await writeFile(marker, 'unchanged');
  const result = spawnSync(process.execPath, [cli, input, '--out', dir], { encoding: 'utf8', env: process.env, windowsHide: true });
  const report = JSON.parse(result.stdout);
  assert.equal(result.status, 2);
  assert.equal(report.exitCode, 2);
  assert.equal(report.status, 'unable');
  assert.equal(await readFile(marker, 'utf8'), 'unchanged');
  assert.equal(sha(await readFile(input)), sha(cube()));
});

test('usage and remote URL return the same JSON envelope', async () => {
  for (const args of [[], ['--unknown'], ['https://example.invalid/model.glb', '--out', await mkdtemp(path.join(outputRoot, 'url-'))]]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: process.env, windowsHide: true });
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, 2);
    assert.equal(report.exitCode, 2);
    assert.equal(report.schemaVersion, 1);
    assert.deepEqual(report.requests, []);
  }
});

test('help and version succeed as JSON', () => {
  for (const option of ['--help', '--version']) {
    const result = spawnSync(process.execPath, [cli, option], { encoding: 'utf8', env: process.env, windowsHide: true });
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, 0);
    assert.equal(report.exitCode, 0);
    assert.ok(report.message);
  }
});
