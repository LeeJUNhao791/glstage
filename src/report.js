import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
export const settings = {
  width: 640, height: 640, deviceScaleFactor: 1, background: '#eeeeee',
  cameraFov: 45, framingMargin: 1.25, pose: 'initial',
  lights: { hemisphere: 2, key: 3, fill: 1.5 },
  chromiumArgs: ['--enable-automation', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
};

export function problem(category, message, exitCode = 2) {
  return Object.assign(new Error(message), { category, exitCode });
}

export function newReport() {
  const decoder = kind => ({ kind, status: 'not-used', attempted: 0, succeeded: 0, errors: [] });
  return {
    schemaVersion: 1, tool: { name: pkg.name, version: pkg.version },
    startedAt: new Date().toISOString(), finishedAt: null, status: 'unable', exitCode: 2,
    input: { path: null, bytes: null, sha256Before: null, sha256After: null, unchanged: null },
    environment: { node: process.version, platform: process.platform, arch: process.arch, osRelease: os.release(), playwright: pkg.dependencies.playwright, three: null, browserVersion: null, browserRevision: null, browserExecutable: null, browserSha256: null, browserCommandLine: [], renderer: null, vendor: null, webgl: null, softwareRenderer: null },
    settings, decoders: { draco: decoder('mesh'), ktx2: decoder('texture') },
    console: [], pageErrors: [], requests: [],
    network: { policy: 'loopback-only', externalRequests: [] },
    errors: [], warnings: [], views: [], artifacts: { json: null, html: null }
  };
}

const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function writeReport(report, out) {
  report.artifacts = { json: 'report.json', html: 'report.html' };
  const json = JSON.stringify(report, null, 2) + '\n';
  const images = report.views.map(view => `<figure><img src="${escape(view.file)}" alt="${escape(view.name)} view"><figcaption>${escape(view.name)}</figcaption></figure>`).join('');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'"><title>glstage ${escape(report.status)}</title><style>body{font:16px system-ui,sans-serif;max-width:1200px;margin:2rem auto;padding:0 1rem;background:#fafafa;color:#222}h1{font-size:2rem}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:1rem}figure{margin:0}img{width:100%;height:auto}figcaption{padding:.4rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eee;padding:1rem;border-radius:6px}</style><h1>glstage: ${escape(report.status)} (exit ${report.exitCode})</h1><p>${escape(report.input.path ?? 'No asset')}<br>SHA-256: ${escape(report.input.sha256Before ?? 'unavailable')}</p><p>Renderer: ${escape(report.environment.renderer ?? 'unavailable')}<br>Software rendering is not physical GPU compatibility evidence. Pixel statistics have no visual baseline and are risk hints only.</p><main>${images}</main><details open><summary>Complete runtime evidence</summary><pre>${escape(json)}</pre></details></html>`;
  await writeFile(path.join(out, 'report.html'), html);
  await writeFile(path.join(out, 'report.json'), json);
}
