import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { localPath, sha256 } from './input.js';
import { problem } from './report.js';

export const STANDARD_VIEWS = ['front', 'back', 'left', 'right', 'top', 'bottom', 'isometric'];

function roundDelta(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeViewName(name) {
  return name === 'iso' ? 'isometric' : name;
}

async function loadReportDir(dirPath, label) {
  const resolved = localPath(dirPath);
  let info;
  try {
    info = await stat(resolved);
  } catch (error) {
    throw problem('environment', `Cannot access ${label} directory: ${error.message}`);
  }
  if (!info.isDirectory()) {
    throw problem('unsupported', `${label} path must be a glstage report directory.`);
  }
  const reportFile = path.join(resolved, 'report.json');
  let raw;
  try {
    raw = await readFile(reportFile, 'utf8');
  } catch (error) {
    throw problem('environment', `Cannot read ${label} report.json: ${error.message}`);
  }
  let report;
  try {
    report = JSON.parse(raw);
  } catch (error) {
    throw problem('content', `Invalid JSON in ${label} report.json: ${error.message}`, 2);
  }
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    throw problem('content', `${label} report.json must be a JSON object.`, 2);
  }
  if (report.schemaVersion !== 1 || report.tool?.name !== 'glstage'
      || typeof report.tool?.version !== 'string' || !report.tool.version.trim()
      || !['pass', 'fail', 'unable'].includes(report.status)
      || report.exitCode !== { pass: 0, fail: 1, unable: 2 }[report.status]
      || !Array.isArray(report.views)) {
    throw problem('unsupported', `${label} report.json has an invalid glstage report identity, status or views structure.`);
  }

  const viewsMap = new Map();
  const warnings = [];
  const listedViews = report.views;
  for (const entry of listedViews) {
    if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string') continue;
    const canonical = normalizeViewName(entry.name);
    let diskSha = null;
    if (typeof entry.file === 'string' && !path.isAbsolute(entry.file)) {
      const candidate = path.resolve(resolved, entry.file);
      const rel = path.relative(resolved, candidate);
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
        try {
          diskSha = sha256(await readFile(candidate));
        } catch {
          diskSha = null;
        }
      }
    }
    const reportedSha = typeof entry.sha256 === 'string' ? entry.sha256 : null;
    if (diskSha && reportedSha && diskSha !== reportedSha) {
      warnings.push(`${label} view "${canonical}" PNG SHA-256 on disk differs from report.json.`);
    }
    viewsMap.set(canonical, {
      name: canonical,
      sha256: diskSha ?? reportedSha,
      pixelStats: entry.pixelStats && typeof entry.pixelStats === 'object' ? entry.pixelStats : null
    });
  }

  // Also check standard views directly on disk if not already captured
  for (const name of STANDARD_VIEWS) {
    if (viewsMap.has(name)) continue;
    for (const candidateName of name === 'isometric' ? ['isometric', 'iso'] : [name]) {
      const pngPath = path.join(resolved, 'views', `${candidateName}.png`);
      try {
        const bytes = await readFile(pngPath);
        viewsMap.set(name, { name, sha256: sha256(bytes), pixelStats: null });
        break;
      } catch {
        // Not present on disk
      }
    }
  }

  return { report, viewsMap, warnings };
}

function deriveRepairHints(afterReport) {
  const hints = [];
  const seen = new Set();
  const addHint = (code, severity, message, suggestion) => {
    if (seen.has(code)) return;
    seen.add(code);
    hints.push({ code, severity, message, suggestion });
  };

  const errors = Array.isArray(afterReport.errors) ? afterReport.errors : [];
  const warnings = Array.isArray(afterReport.warnings) ? afterReport.warnings : [];
  const errorText = errors.map(e => `${e?.category ?? ''} ${e?.message ?? ''}`).join(' \n ').toLowerCase();
  const dracoStatus = afterReport.decoders?.draco?.status ?? 'not-used';
  const ktx2Status = afterReport.decoders?.ktx2?.status ?? 'not-used';

  if (dracoStatus === 'failed' || /draco/.test(errorText)) {
    addHint(
      'DRACO_DECODE_FAILED',
      'error',
      'Draco mesh decoding failed in the after report.',
      'Re-export the GLB without KHR_draco_mesh_compression or re-encode with a valid glTF 2.0 Draco bitstream.'
    );
  }
  if (ktx2Status === 'failed' || /ktx2|basis/.test(errorText)) {
    addHint(
      'KTX2_DECODE_FAILED',
      'error',
      'KTX2/Basis texture transcoding failed in the after report.',
      'Re-export textures as standard embedded PNG/JPEG or valid Basis Universal KTX2 containers.'
    );
  }
  if (/meshopt/.test(errorText)) {
    addHint(
      'MESHOPT_UNSUPPORTED',
      'error',
      'Meshopt compression is not supported by glstage.',
      'Decompress EXT_meshopt_compression / KHR_meshopt_compression buffers into standard GLB accessors before staging.'
    );
  }
  if (/no renderable geometry|empty.*geometry|empty scene/.test(errorText)) {
    addHint(
      'EMPTY_GEOMETRY',
      'error',
      'The asset loaded with no renderable geometry.',
      'Verify the active scene contains at least one mesh primitive with valid POSITION attributes and non-zero scale.'
    );
  }

  const visualRiskWarnings = warnings.filter(w => typeof w === 'string' && /near-background|mostly dark/i.test(w));
  if (visualRiskWarnings.length > 0) {
    addHint(
      'VISUAL_RISK_HINT',
      'warning',
      `${visualRiskWarnings.length} view(s) triggered near-background or mostly-dark risk hints.`,
      'Inspect the flagged view PNGs for clipped geometry, inverted normals, or overly dark/unlit materials.'
    );
  }

  return hints;
}

export async function compareReports(beforeDir, afterDir) {
  const before = await loadReportDir(beforeDir, 'before');
  const after = await loadReportDir(afterDir, 'after');

  // View hashes need the same fixed renderer and scene to be comparable.
  // A failed load with no views can still be compared for status/decoder recovery.
  if (before.viewsMap.size && after.viewsMap.size) {
    const identityFields = ['node', 'platform', 'arch', 'osRelease', 'playwright', 'three', 'browserVersion', 'browserRevision', 'browserExecutable', 'browserSha256', 'renderer', 'vendor', 'webgl'];
    const invalid = identityFields.filter(field => [before.report, after.report].some(report => {
      const value = report.environment?.[field];
      return typeof value !== 'string' || !value.trim()
        || (field === 'browserSha256' && !/^[a-f0-9]{64}$/i.test(value));
    }));
    if ([before.report, after.report].some(report => typeof report.environment?.softwareRenderer !== 'boolean')) invalid.push('softwareRenderer');
    if ([before.report, after.report].some(report => !Array.isArray(report.environment?.browserCommandLine)
        || !report.environment.browserCommandLine.length
        || !report.environment.browserCommandLine.every(arg => typeof arg === 'string' && arg.trim()))) invalid.push('browserCommandLine');
    if (invalid.length) {
      throw problem('unsupported', `Missing or invalid render identity: ${invalid.join(', ')}.`);
    }
    // Executable paths and command lines contain installation/temporary paths.
    const incompatible = identityFields.filter(field => field !== 'browserExecutable' && before.report.environment[field] !== after.report.environment[field]);
    if (before.report.environment.softwareRenderer !== after.report.environment.softwareRenderer) incompatible.push('softwareRenderer');
    if (before.report.tool.version !== after.report.tool.version) incompatible.push('tool.version');
    if (incompatible.length) {
      throw problem('unsupported', `Incompatible render identity: ${incompatible.join(', ')}.`);
    }
    const invalidSettings = [before.report.settings, after.report.settings].some(scene =>
      !scene || typeof scene !== 'object' || Array.isArray(scene)
      || !['width', 'height'].every(field => Number.isSafeInteger(scene[field]) && scene[field] > 0)
      || !['deviceScaleFactor', 'cameraFov', 'framingMargin'].every(field => Number.isFinite(scene[field]) && scene[field] > 0)
      || scene.cameraFov >= 180
      || typeof scene.background !== 'string' || !/^#[0-9a-f]{6}$/i.test(scene.background)
      || scene.pose !== 'initial'
      || !scene.lights || typeof scene.lights !== 'object' || Array.isArray(scene.lights)
      || !['hemisphere', 'key', 'fill'].every(field => Number.isFinite(scene.lights[field]) && scene.lights[field] >= 0)
      || !Array.isArray(scene.chromiumArgs) || !scene.chromiumArgs.length
      || !scene.chromiumArgs.every(arg => typeof arg === 'string' && arg.trim().length > 0)
    );
    if (invalidSettings || !isDeepStrictEqual(before.report.settings, after.report.settings)) {
      throw problem('unsupported', 'Missing, invalid or incompatible render settings.');
    }
  }

  const allViewNames = [...STANDARD_VIEWS];
  for (const name of [...before.viewsMap.keys(), ...after.viewsMap.keys()]) {
    if (!allViewNames.includes(name)) allViewNames.push(name);
  }

  const views = [];
  const summary = { changedViews: 0, unchangedViews: 0, addedViews: 0, removedViews: 0, missingViews: 0 };

  for (const name of allViewNames) {
    const b = before.viewsMap.get(name) ?? null;
    const a = after.viewsMap.get(name) ?? null;
    const beforeSha256 = b?.sha256 ?? null;
    const afterSha256 = a?.sha256 ?? null;
    let status;
    if (beforeSha256 && afterSha256) {
      status = beforeSha256 === afterSha256 ? 'unchanged' : 'changed';
    } else if (!beforeSha256 && afterSha256) {
      status = 'added';
    } else if (beforeSha256 && !afterSha256) {
      status = 'removed';
    } else {
      status = 'missing';
    }
    summary[`${status}Views`] += 1;

    let pixelStatsDelta = null;
    if (b?.pixelStats && a?.pixelStats) {
      pixelStatsDelta = {
        foregroundFractionDelta: roundDelta((a.pixelStats.foregroundFraction ?? NaN) - (b.pixelStats.foregroundFraction ?? NaN)),
        darkFractionDelta: roundDelta((a.pixelStats.darkFraction ?? NaN) - (b.pixelStats.darkFraction ?? NaN))
      };
    }

    views.push({
      name,
      beforeSha256,
      afterSha256,
      status,
      beforePixelStats: b?.pixelStats ?? null,
      afterPixelStats: a?.pixelStats ?? null,
      pixelStatsDelta
    });
  }

  const beforeStatus = before.report.status;
  const afterStatus = after.report.status;
  const beforeExit = before.report.exitCode;
  const afterExit = after.report.exitCode;
  const beforeAssetSha = before.report.input?.sha256Before ?? null;
  const afterAssetSha = after.report.input?.sha256Before ?? null;
  const beforeDraco = before.report.decoders?.draco?.status ?? 'not-used';
  const afterDraco = after.report.decoders?.draco?.status ?? 'not-used';
  const beforeKtx2 = before.report.decoders?.ktx2?.status ?? 'not-used';
  const afterKtx2 = after.report.decoders?.ktx2?.status ?? 'not-used';
  const beforeErrors = Array.isArray(before.report.errors) ? before.report.errors.length : 0;
  const afterErrors = Array.isArray(after.report.errors) ? after.report.errors.length : 0;
  const beforeWarnings = Array.isArray(before.report.warnings) ? before.report.warnings.length : 0;
  const afterWarnings = Array.isArray(after.report.warnings) ? after.report.warnings.length : 0;

  return {
    schemaVersion: 1,
    tool: 'glstage-diff',
    status: {
      before: beforeStatus,
      after: afterStatus,
      transition: `${beforeStatus} -> ${afterStatus}`,
      changed: beforeStatus !== afterStatus
    },
    exitCode: {
      before: beforeExit,
      after: afterExit,
      changed: beforeExit !== afterExit
    },
    asset: {
      beforeSha256: beforeAssetSha,
      afterSha256: afterAssetSha,
      changed: beforeAssetSha !== afterAssetSha
    },
    decoders: {
      draco: { before: beforeDraco, after: afterDraco, changed: beforeDraco !== afterDraco },
      ktx2: { before: beforeKtx2, after: afterKtx2, changed: beforeKtx2 !== afterKtx2 }
    },
    errors: { beforeCount: beforeErrors, afterCount: afterErrors, delta: afterErrors - beforeErrors },
    warnings: { beforeCount: beforeWarnings, afterCount: afterWarnings, delta: afterWarnings - beforeWarnings },
    integrityWarnings: [...before.warnings, ...after.warnings],
    summary,
    views,
    repair_hints: deriveRepairHints(after.report)
  };
}

function shortHash(hex) {
  return typeof hex === 'string' && hex.length >= 12 ? `\`${hex.slice(0, 12)}\`` : '`none`';
}

function fmtDelta(value) {
  if (value === null || value === undefined) return 'n/a';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value}`;
}

export function renderPrCommentMarkdown(diff) {
  const lines = [
    '## glstage 7-View Comparison',
    '',
    '| Metric | Before | After | Change |',
    '| --- | --- | --- | --- |',
    `| Status | \`${diff.status.before}\` | \`${diff.status.after}\` | \`${diff.status.transition}\` |`,
    `| Exit code | ${diff.exitCode.before} | ${diff.exitCode.after} | ${diff.exitCode.changed ? 'changed' : 'unchanged'} |`,
    `| Asset SHA-256 | ${shortHash(diff.asset.beforeSha256)} | ${shortHash(diff.asset.afterSha256)} | ${diff.asset.changed ? 'changed' : 'unchanged'} |`,
    `| Draco decoder | \`${diff.decoders.draco.before}\` | \`${diff.decoders.draco.after}\` | ${diff.decoders.draco.changed ? 'changed' : 'unchanged'} |`,
    `| KTX2 decoder | \`${diff.decoders.ktx2.before}\` | \`${diff.decoders.ktx2.after}\` | ${diff.decoders.ktx2.changed ? 'changed' : 'unchanged'} |`,
    `| Errors | ${diff.errors.beforeCount} | ${diff.errors.afterCount} | ${fmtDelta(diff.errors.delta)} |`,
    `| Warnings | ${diff.warnings.beforeCount} | ${diff.warnings.afterCount} | ${fmtDelta(diff.warnings.delta)} |`,
    '',
    '### Views (7 Fixed Angles)',
    '',
    '| View | Before SHA-256 | After SHA-256 | Change | Foreground Δ | Dark Δ |',
    '| --- | --- | --- | --- | --- | --- |'
  ];

  for (const view of diff.views) {
    const fg = view.pixelStatsDelta ? fmtDelta(view.pixelStatsDelta.foregroundFractionDelta) : 'n/a';
    const dk = view.pixelStatsDelta ? fmtDelta(view.pixelStatsDelta.darkFractionDelta) : 'n/a';
    lines.push(`| \`${view.name}\` | ${shortHash(view.beforeSha256)} | ${shortHash(view.afterSha256)} | ${view.status} | ${fg} | ${dk} |`);
  }

  lines.push(
    '',
    `Summary: ${diff.summary.changedViews} changed, ${diff.summary.unchangedViews} unchanged, ${diff.summary.addedViews} added, ${diff.summary.removedViews} removed, ${diff.summary.missingViews} missing.`
  );

  if (diff.integrityWarnings.length > 0) {
    lines.push('', '### Integrity Warnings', '');
    for (const warning of diff.integrityWarnings) {
      lines.push(`- ${warning}`);
    }
  }

  if (diff.repair_hints.length > 0) {
    lines.push('', '### Repair Hints', '');
    for (const hint of diff.repair_hints) {
      lines.push(`- **${hint.code}** (\`${hint.severity}\`): ${hint.message} ${hint.suggestion}`);
    }
  }

  lines.push(
    '',
    '_Generated offline by `glstage-diff`. Pixel statistics have no visual baseline and are risk hints only._'
  );

  return lines.join('\n') + '\n';
}

export async function writeDiffOutput(diff, outDir) {
  const resolvedOut = localPath(outDir);
  try {
    await mkdir(resolvedOut, { recursive: false });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw problem('environment', 'Output directory already exists; choose a new directory.');
    }
    throw problem('environment', `Cannot create output directory: ${error.message}`);
  }
  const jsonText = JSON.stringify(diff, null, 2) + '\n';
  const markdownText = renderPrCommentMarkdown(diff);
  await writeFile(path.join(resolvedOut, 'diff.json'), jsonText, { flag: 'wx', encoding: 'utf8' });
  await writeFile(path.join(resolvedOut, 'pr-comment.md'), markdownText, { flag: 'wx', encoding: 'utf8' });
  return { jsonText, markdownText };
}
