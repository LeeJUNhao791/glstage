import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { chromium } from 'playwright';

test('headless Chromium renders real Three.js geometry and exposes renderer identity', async () => {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/three.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(await readFile(new URL('../node_modules/three/build/three.module.js', import.meta.url)));
    } else if (req.url === '/three.core.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(await readFile(new URL('../node_modules/three/build/three.core.js', import.meta.url)));
    } else {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body><script type="module">import * as THREE from "/three.js"; window.THREE=THREE;</script></body></html>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--enable-automation', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const blocked = [];
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      blocked.push(route.request().url());
      return route.abort('blockedbyclient');
    });
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.THREE));
    const result = await page.evaluate(() => {
      const THREE = window.THREE;
      const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
      renderer.setSize(32, 32);
      document.body.append(renderer.domElement);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xeeeeee);
      scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0x000000 })));
      const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
      camera.position.z = 3;
      renderer.render(scene, camera);
      const gl = renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const rgba = new Uint8Array(4);
      gl.readPixels(16, 16, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR), webgl: gl.getParameter(gl.VERSION), three: THREE.REVISION, centerPixel: [...rgba], contextLost: gl.isContextLost() };
    });
    const cdp = await browser.newBrowserCDPSession();
    const command = await cdp.send('Browser.getBrowserCommandLine');
    const executable = command.arguments[0];
    assert.ok((await stat(executable)).size > 1000);
    console.log(JSON.stringify({ browser: browser.version(), executable, blocked, ...result }));
    assert.equal(result.contextLost, false);
    assert.deepEqual(result.centerPixel, [0, 0, 0, 255]);
    assert.ok(result.renderer);
    assert.deepEqual(blocked, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
