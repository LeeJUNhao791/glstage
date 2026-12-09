import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { problem } from './report.js';

export const sha256 = data => createHash('sha256').update(data).digest('hex');

export function localPath(value) {
  const resolved = path.resolve(value);
  for (const candidate of [value, resolved]) {
    const normalized = candidate.replaceAll('\\', '/');
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(candidate) || (normalized.startsWith('//') && !/^\/\/\?\/[a-z]:\//i.test(normalized))) {
      throw problem('unsupported', 'Only local paths are supported; URLs and UNC shares are not.');
    }
  }
  return resolved;
}

const supported = new Set([
  'KHR_draco_mesh_compression', 'KHR_texture_basisu', 'KHR_lights_punctual',
  'KHR_materials_anisotropy', 'KHR_materials_clearcoat', 'KHR_materials_diffuse_roughness',
  'KHR_materials_dispersion', 'KHR_materials_emissive_strength', 'KHR_materials_ior',
  'KHR_materials_iridescence', 'KHR_materials_sheen', 'KHR_materials_specular',
  'KHR_materials_transmission', 'KHR_materials_unlit', 'KHR_materials_volume',
  'KHR_mesh_quantization', 'KHR_texture_transform', 'EXT_materials_bump',
  'EXT_mesh_gpu_instancing', 'EXT_texture_avif', 'EXT_texture_webp'
]);

export async function readInput(input, report) {
  report.input.path = localPath(input);
  const info = await stat(report.input.path);
  if (!info.isFile()) throw problem('unsupported', 'Input must be a regular GLB file.');
  report.input.bytes = info.size;
  if (info.size > 128 * 1024 * 1024) throw problem('unsupported', 'Inputs above 128 MiB are outside this preview.');
  const bytes = await readFile(report.input.path);
  report.input.sha256Before = sha256(bytes);
  if (path.extname(input).toLowerCase() !== '.glb') throw problem('unsupported', 'Only .glb input is supported.');
  const invalid = message => problem('content', message, 1);
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF') throw invalid('Invalid GLB header.');
  if (bytes.readUInt32LE(4) !== 2) throw problem('unsupported', 'Only GLB version 2 is supported.');
  if (bytes.readUInt32LE(8) !== bytes.length) throw invalid('GLB declared length does not match the file.');
  let json = null, offset = 12, binarySeen = false;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw invalid('Truncated GLB chunk header.');
    const length = bytes.readUInt32LE(offset), type = bytes.readUInt32LE(offset + 4);
    if (length % 4 || offset + 8 + length > bytes.length) throw invalid('Invalid GLB chunk length.');
    if (offset === 12 && type !== 0x4e4f534a) throw invalid('First GLB chunk must contain JSON.');
    if (type === 0x4e4f534a) {
      if (json !== null) throw invalid('Duplicate GLB JSON chunk.');
      try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 8, offset + 8 + length))); }
      catch (error) { throw invalid(`Invalid GLB JSON: ${error.message}`); }
    } else if (type === 0x004e4942) {
      if (binarySeen) throw invalid('Duplicate GLB binary chunk.');
      binarySeen = true;
    }
    offset += 8 + length;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw invalid('Missing GLB JSON object.');
  if (json.asset?.version !== '2.0' || (json.asset.minVersion && json.asset.minVersion !== '2.0')) throw problem('unsupported', 'Only glTF 2.0 is supported.');
  for (const key of ['buffers', 'images', 'extensionsUsed', 'extensionsRequired']) {
    if (json[key] !== undefined && !Array.isArray(json[key])) throw invalid(`${key} must be an array.`);
  }
  for (const resource of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    if (resource?.uri !== undefined && (typeof resource.uri !== 'string' || !resource.uri.startsWith('data:'))) throw problem('unsupported', 'External buffer/image references are outside this preview.');
  }
  for (const extension of json.extensionsRequired ?? []) {
    if (!supported.has(extension)) throw problem('unsupported', `Required extension is not implemented: ${extension}`);
  }
  for (const extension of json.extensionsUsed ?? []) {
    if (extension === 'EXT_meshopt_compression' || extension === 'KHR_meshopt_compression') throw problem('unsupported', 'Meshopt compression is outside this preview.');
    if (!supported.has(extension)) report.warnings.push(`Optional extension is not implemented: ${extension}`);
  }
  return bytes;
}
