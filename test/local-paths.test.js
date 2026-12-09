import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as input from '../src/input.js';

const cli = fileURLToPath(new URL('../bin/glstage.js', import.meta.url));
const preload = new URL('./helpers/deny-unc-io.js', import.meta.url).href;
const outputRoot = fileURLToPath(new URL('../test-output/', import.meta.url));
await mkdir(outputRoot, { recursive: true });
const networkPaths = [
  '//glstage-unc-test.invalid/share/model.glb',
  String.raw`\\glstage-unc-test.invalid\share\model.glb`,
  String.raw`\\?\UNC\glstage-unc-test.invalid\share\model.glb`,
  '//?/UNC/glstage-unc-test.invalid/share/model.glb',
  String.raw`\\.\UNC\glstage-unc-test.invalid\share\model.glb`,
  String.raw`/\glstage-unc-test.invalid/share/model.glb`
];

test('local path guard rejects UNC spellings and retains local drive paths without I/O', () => {
  assert.equal(typeof input.localPath, 'function');
  for (const value of [...networkPaths, 'https://glstage-unc-test.invalid/model.glb']) {
    assert.throws(() => input.localPath(value), error => error.category === 'unsupported' && error.exitCode === 2, value);
  }
  for (const value of ['E:/models/model.glb', String.raw`E:\models\model.glb`, String.raw`\\?\E:\models\model.glb`, './model.glb']) {
    assert.equal(input.localPath(value), path.resolve(value), value);
  }
});

test('UNC input is rejected before any asset or output filesystem I/O', async () => {
  for (const value of networkPaths) {
    const dir = await mkdtemp(path.join(outputRoot, 'unc-input-'));
    const out = path.join(dir, 'report');
    const result = spawnSync(process.execPath, ['--import', preload, cli, value, '--out', out], { encoding: 'utf8', timeout: 10000, env: process.env, windowsHide: true });
    assert.equal(result.error, undefined, result.error?.message);
    assert.doesNotMatch(result.stderr, /UNC_IO_ATTEMPT/, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, 2);
    assert.equal(report.exitCode, 2);
    assert.equal(report.status, 'unable');
    assert.equal(report.errors[0].category, 'unsupported');
    assert.equal(report.input.path, null);
    assert.deepEqual(report.requests, []);
    await assert.rejects(stat(out), { code: 'ENOENT' });
  }
});

test('UNC output is rejected before mkdir and the local input remains unchanged', async () => {
  const dir = await mkdtemp(path.join(outputRoot, 'unc-output-'));
  const file = path.join(dir, 'model.glb');
  const contents = Buffer.from('malformed local GLB, path check must happen first');
  await writeFile(file, contents);
  for (const value of networkPaths) {
    const result = spawnSync(process.execPath, ['--import', preload, cli, file, '--out', value], { encoding: 'utf8', timeout: 10000, env: process.env, windowsHide: true });
    assert.equal(result.error, undefined, result.error?.message);
    assert.doesNotMatch(result.stderr, /UNC_IO_ATTEMPT/, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(result.status, 2);
    assert.equal(report.exitCode, 2);
    assert.equal(report.status, 'unable');
    assert.equal(report.errors[0].category, 'unsupported');
    assert.equal(report.input.sha256Before, null);
    assert.deepEqual(report.requests, []);
    assert.deepEqual(await readFile(file), contents);
  }
});
