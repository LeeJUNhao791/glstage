import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createReadStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { problem, settings } from './report.js';
import { sha256 } from './input.js';

const require = createRequire(import.meta.url);
const threeRoot = path.resolve(path.dirname(require.resolve('three')), '..');
const resources = new Set([
  'build/three.module.js', 'build/three.core.js',
  'examples/jsm/loaders/GLTFLoader.js', 'examples/jsm/loaders/DRACOLoader.js', 'examples/jsm/loaders/KTX2Loader.js',
  'examples/jsm/utils/BufferGeometryUtils.js', 'examples/jsm/utils/SkeletonUtils.js', 'examples/jsm/utils/WorkerPool.js',
  'examples/jsm/math/ColorSpaces.js', 'examples/jsm/libs/ktx-parse.module.js', 'examples/jsm/libs/zstddec.module.js',
  'examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js', 'examples/jsm/libs/draco/gltf/draco_decoder.wasm',
  'examples/jsm/libs/draco/gltf/draco_decoder.js', 'examples/jsm/libs/basis/basis_transcoder.js', 'examples/jsm/libs/basis/basis_transcoder.wasm'
]);
const directions = [
  ['front', [0,0,1]], ['back', [0,0,-1]], ['left', [-1,0,0]], ['right', [1,0,0]],
  ['top', [0,1,0]], ['bottom', [0,-1,0]], ['isometric', [1,1,1]]
];

async function fileHash(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function render(bytes, out, report) {
  let browser, context, page;
  const infrastructureErrors = [];
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      let body, type = 'text/javascript';
      if (request.method !== 'GET') { response.writeHead(405); response.end(); return; }
      if (url.pathname === '/') {
        body = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}canvas{display:block}</style><script>window.glstageSettings=${JSON.stringify(settings)}</script><script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><script type="module" src="/viewer.js"></script>`;
        type = 'text/html';
      } else if (url.pathname === '/viewer.js') body = await readFile(new URL('./viewer.js', import.meta.url));
      else if (url.pathname === '/asset.glb') { body = bytes; type = 'model/gltf-binary'; }
      else if (url.pathname.startsWith('/three/') && resources.has(url.pathname.slice(7))) {
        body = await readFile(path.join(threeRoot, url.pathname.slice(7)));
        if (url.pathname.endsWith('.wasm')) type = 'application/wasm';
      } else { response.writeHead(404); response.end(); return; }
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' blob: data:; style-src 'unsafe-inline'" });
      response.end(body);
    } catch (error) {
      infrastructureErrors.push(error.message);
      response.writeHead(500); response.end();
    }
  });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, args: settings.chromiumArgs, timeout: 30000 });
    report.environment.browserVersion = browser.version();
    const cdp = await browser.newBrowserCDPSession();
    const command = await cdp.send('Browser.getBrowserCommandLine');
    report.environment.browserCommandLine = command.arguments;
    report.environment.browserExecutable = command.arguments[0];
    report.environment.browserSha256 = await fileHash(command.arguments[0]);
    await cdp.detach();
    const registry = JSON.parse(await readFile(path.join(path.dirname(require.resolve('playwright-core/package.json')), 'browsers.json'), 'utf8'));
    report.environment.browserRevision = registry.browsers.find(b => b.name === 'chromium-headless-shell').revision;
    context = await browser.newContext({ viewport: { width: settings.width, height: settings.height }, deviceScaleFactor: 1, locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === origin)) return route.continue();
      report.network.externalRequests.push(url.href);
      return route.abort('blockedbyclient');
    });
    const requests = new Map();
    context.on('request', request => {
      const entry = { url: request.url(), method: request.method(), resourceType: request.resourceType(), status: null, failure: null };
      report.requests.push(entry); requests.set(request, entry);
    });
    context.on('response', response => { const entry = requests.get(response.request()); if (entry) entry.status = response.status(); });
    context.on('requestfailed', request => { const entry = requests.get(request); if (entry) entry.failure = request.failure()?.errorText ?? 'Request failed'; });
    page = await context.newPage();
    page.on('console', event => report.console.push({ type: event.type(), text: event.text(), location: event.location() }));
    page.on('pageerror', error => report.pageErrors.push({ name: error.name, message: error.message, stack: error.stack }));
    await page.goto(origin, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForFunction(() => window.glstage?.ready === true, null, { timeout: 30000 });
    const snapshot = await page.evaluate(() => { const { drawView, ...data } = window.glstage; return data; });
    Object.assign(report.environment, snapshot.environment);
    report.decoders = snapshot.decoders;
    report.geometry = snapshot.geometry ?? null;
    report.errors.push(...snapshot.errors);
    report.warnings.push(...snapshot.warnings);
    if (!report.errors.length) {
      await mkdir(path.join(out, 'views'));
      for (const [name, direction] of directions) {
        const pixelStats = await page.evaluate(direction => window.glstage.drawView(direction), direction);
        const file = `views/${name}.png`;
        const png = await page.locator('canvas').screenshot({ path: path.join(out, file), timeout: 15000 });
        report.views.push({ name, direction, file, sha256: sha256(png), pixelStats });
        if (pixelStats.foregroundFraction < 0.001) report.warnings.push(`${name}: near-background image; risk hint only, no visual baseline.`);
        if (pixelStats.darkFraction > 0.9) report.warnings.push(`${name}: mostly dark image; risk hint only, no visual baseline.`);
      }
      const lateErrors = await page.evaluate(() => window.glstage.errors);
      report.errors = lateErrors;
    }
    await page.evaluate(() => window.glstageDispose?.());
    const failedResources = report.requests.filter(r => r.url.startsWith(origin) && (r.failure || r.status >= 400));
    if (infrastructureErrors.length || failedResources.length || report.network.externalRequests.length) throw problem('environment', `Local resource/network guard failure: ${JSON.stringify({ infrastructureErrors, failedResources, blocked: report.network.externalRequests })}`);
    if (report.errors.some(error => error.category === 'environment')) throw problem('environment', 'WebGL environment became unavailable.');
    if (report.pageErrors.length) report.errors.push(...report.pageErrors.map(error => ({ category: 'render', message: error.message })));
    for (const event of report.console.filter(event => event.type === 'error')) report.errors.push({ category: 'render', message: event.text });
    if (report.errors.length) throw problem(report.errors[0].category, 'Asset load/render did not complete without captured errors.', 1);
    if (report.views.length !== directions.length) throw problem('environment', 'Not all fixed views completed.');
  } catch (error) {
    if (page && !page.isClosed()) {
      const partial = await page.evaluate(() => {
        if (!window.glstage) return null;
        const { drawView, ...data } = window.glstage;
        return data;
      }).catch(() => null);
      if (partial) {
        Object.assign(report.environment, partial.environment);
        report.decoders = partial.decoders;
        for (const entry of partial.errors) {
          if (!report.errors.some(existing => existing.category === entry.category && existing.message === entry.message)) report.errors.push(entry);
        }
      }
    }
    if (error.exitCode) throw error;
    throw problem('environment', error.message);
  } finally {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
