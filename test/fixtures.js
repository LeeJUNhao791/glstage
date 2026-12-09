import { createDefaultContainer, write } from 'three/examples/jsm/libs/ktx-parse.module.js';

export function glb(json, binary = Buffer.alloc(0)) {
  const text = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.alloc(Math.ceil(text.length / 4) * 4, 0x20);
  text.copy(jsonChunk);
  const binChunk = Buffer.alloc(Math.ceil(binary.length / 4) * 4);
  binary.copy(binChunk);
  const result = Buffer.alloc(12 + 8 + jsonChunk.length + (binChunk.length ? 8 + binChunk.length : 0));
  result.write('glTF');
  result.writeUInt32LE(2, 4);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(jsonChunk.length, 12);
  result.writeUInt32LE(0x4e4f534a, 16);
  jsonChunk.copy(result, 20);
  if (binChunk.length) {
    result.writeUInt32LE(binChunk.length, 20 + jsonChunk.length);
    result.writeUInt32LE(0x004e4942, 24 + jsonChunk.length);
    binChunk.copy(result, 28 + jsonChunk.length);
  }
  return result;
}

export function cube({ black = false, external = null, brokenDraco = false, brokenKtx2 = false, empty = false, requiredExtension = null } = {}) {
  const positions = new Float32Array([-1,-1,-1, 1,-1,-1, 1,1,-1, -1,1,-1, -1,-1,1, 1,-1,1, 1,1,1, -1,1,1]);
  const indices = new Uint16Array([0,2,1,0,3,2, 4,5,6,4,6,7, 0,1,5,0,5,4, 3,7,6,3,6,2, 0,4,7,0,7,3, 1,2,6,1,6,5]);
  let corrupt = Buffer.alloc(96, 0xff);
  if (brokenKtx2) {
    const container = createDefaultContainer();
    container.pixelWidth = container.pixelHeight = 4;
    container.dataFormatDescriptor[0].colorModel = 166;
    container.dataFormatDescriptor[0].texelBlockDimension = [3,3,0,0];
    container.dataFormatDescriptor[0].bytesPlane = [16,0,0,0,0,0,0,0];
    container.levels = [{ levelData: new Uint8Array([255]), uncompressedByteLength: 16 }];
    corrupt = Buffer.from(write(container));
  }
  const binary = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(indices.buffer), corrupt]);
  const json = {
    asset: { version: '2.0', generator: 'glstage synthetic test fixture' },
    scene: 0,
    scenes: [{ nodes: empty ? [] : [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: black ? [0,0,0,1] : [0.15,0.45,0.8,1], metallicFactor: 0, roughnessFactor: 0.8 } }],
    buffers: [{ byteLength: binary.length, ...(external ? { uri: external } : {}) }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }, { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-1,-1,-1], max: [1,1,1] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }]
  };
  if (brokenDraco) {
    json.bufferViews.push({ buffer: 0, byteOffset: positions.byteLength + indices.byteLength, byteLength: corrupt.length });
    delete json.accessors[0].bufferView;
    delete json.meshes[0].primitives[0].indices;
    json.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 2, attributes: { POSITION: 0 } } };
    json.extensionsUsed = json.extensionsRequired = ['KHR_draco_mesh_compression'];
  }
  if (brokenKtx2) {
    json.bufferViews.push({ buffer: 0, byteOffset: positions.byteLength + indices.byteLength, byteLength: corrupt.length });
    json.images = [{ bufferView: 2, mimeType: 'image/ktx2' }];
    json.textures = [{ extensions: { KHR_texture_basisu: { source: 0 } } }];
    json.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
    json.extensionsUsed = json.extensionsRequired = ['KHR_texture_basisu'];
  }
  if (requiredExtension) json.extensionsUsed = json.extensionsRequired = [requiredExtension];
  return glb(json, binary);
}
