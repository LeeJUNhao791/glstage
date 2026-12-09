import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const config = window.glstageSettings;
const decoder = kind => ({ kind, status: 'not-used', attempted: 0, succeeded: 0, errors: [] });
const result = { environment: {}, decoders: { draco: decoder('mesh'), ktx2: decoder('texture') }, errors: [], warnings: [], ready: false };
window.glstage = result;
const message = error => error?.message ?? error?.error ?? String(error);
const fail = (category, error) => result.errors.push({ category, message: message(error) });

function track(state, category, onLoad, onError) {
  state.attempted++;
  if (state.status !== 'error') state.status = 'pending';
  return {
    loaded(value) {
      state.succeeded++;
      if (state.status !== 'error') state.status = state.succeeded === state.attempted ? 'ok' : 'pending';
      onLoad?.(value);
    },
    failed(error) {
      state.status = 'error';
      state.errors.push(message(error));
      fail(category, error);
      onError?.(error);
    }
  };
}

let renderer, draco, ktx2;
try {
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false });
  } catch (error) {
    fail('environment', error);
    throw error;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(config.width, config.height);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  document.body.append(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', event => { event.preventDefault(); fail('environment', 'WebGL context lost.'); });
  const gl = renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  result.environment = {
    three: THREE.REVISION,
    renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    webgl: gl.getParameter(gl.VERSION)
  };
  result.environment.softwareRenderer = /swiftshader|llvmpipe|software/i.test(result.environment.renderer);

  const manager = new THREE.LoadingManager();
  manager.onError = url => fail('loading', `Resource failed to load: ${url}`);
  draco = new DRACOLoader(manager).setDecoderPath('/three/examples/jsm/libs/draco/gltf/').setWorkerLimit(1);
  const decode = draco.decodeDracoFile.bind(draco);
  draco.decodeDracoFile = (buffer, onLoad, ids, types, colorSpace, onError) => {
    const callbacks = track(result.decoders.draco, 'draco', onLoad, onError);
    return decode(buffer, callbacks.loaded, ids, types, colorSpace, callbacks.failed);
  };
  ktx2 = new KTX2Loader(manager).setTranscoderPath('/three/examples/jsm/libs/basis/').setWorkerLimit(1).detectSupport(renderer);
  const parseTexture = ktx2.parse.bind(ktx2);
  ktx2.parse = (buffer, onLoad, onError) => {
    const callbacks = track(result.decoders.ktx2, 'ktx2', onLoad, onError);
    try { return parseTexture(buffer, callbacks.loaded, callbacks.failed); }
    catch (error) { callbacks.failed(error); }
  };
  const loader = new GLTFLoader(manager).setDRACOLoader(draco).setKTX2Loader(ktx2);
  const gltf = await loader.loadAsync('/asset.glb');
  const model = gltf.scene;
  model.updateMatrixWorld(true);
  let geometryCount = 0;
  model.traverse(object => {
    if (object.isLight) object.visible = false;
    if ((object.isMesh || object.isLine || object.isPoints) && object.geometry?.getAttribute('position')?.count > 0) geometryCount++;
  });
  const box = new THREE.Box3().setFromObject(model, true);
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  if (!geometryCount || box.isEmpty() || !Number.isFinite(radius) || radius <= 0) {
    fail('content', 'Scene has no finite, nonzero renderable geometry bounds.');
  } else {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(config.background);
    scene.add(model, new THREE.HemisphereLight(0xffffff, 0x777777, config.lights.hemisphere));
    const key = new THREE.DirectionalLight(0xffffff, config.lights.key);
    key.position.copy(center).add(new THREE.Vector3(3, 5, 4).multiplyScalar(radius));
    key.target.position.copy(center);
    const fill = new THREE.DirectionalLight(0xffffff, config.lights.fill);
    fill.position.copy(center).add(new THREE.Vector3(-4, 2, -3).multiplyScalar(radius));
    fill.target.position.copy(center);
    scene.add(key, key.target, fill, fill.target);
    const camera = new THREE.PerspectiveCamera(config.cameraFov, 1, radius / 100, radius * 100);
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(config.cameraFov / 2)) * config.framingMargin;
    const background = new Uint8Array(4);
    const backgroundScene = new THREE.Scene();
    backgroundScene.background = scene.background;
    renderer.render(backgroundScene, camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, background);
    result.geometry = { objects: geometryCount, bounds: { min: box.min.toArray(), max: box.max.toArray() }, radius };
    result.drawView = direction => {
      camera.up.set(0, 1, 0);
      if (Math.abs(direction[1]) === 1 && direction[0] === 0 && direction[2] === 0) camera.up.set(0, 0, direction[1] > 0 ? -1 : 1);
      camera.position.copy(center).add(new THREE.Vector3(...direction).normalize().multiplyScalar(distance));
      camera.lookAt(center);
      renderer.render(scene, camera);
      if (gl.isContextLost()) throw new Error('WebGL context lost.');
      gl.finish();
      const pixels = new Uint8Array(config.width * config.height * 4);
      gl.readPixels(0, 0, config.width, config.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let foreground = 0, dark = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (Math.max(Math.abs(pixels[i] - background[0]), Math.abs(pixels[i+1] - background[1]), Math.abs(pixels[i+2] - background[2])) > 6) foreground++;
        if (pixels[i] < 12 && pixels[i+1] < 12 && pixels[i+2] < 12) dark++;
      }
      return { foregroundFraction: foreground / (config.width * config.height), darkFraction: dark / (config.width * config.height), backgroundPixel: [...background] };
    };
  }
} catch (error) {
  if (!result.errors.length) fail('loading', error);
} finally {
  result.ready = true;
}

window.glstageDispose = () => {
  draco?.dispose();
  ktx2?.dispose();
  renderer?.dispose();
};
