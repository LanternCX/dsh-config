#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_MACOS_APP_PATH = '/Applications/DeepSeek Harness.app';
const MACOS_CLI_REL_PATH = 'Contents/Resources/runtime/cli/bin/dsh';
const REPO_RAW_BASE = 'https://raw.githubusercontent.com/LanternCX/dsh-config';
const TAG_PREFIX = 'dsh-';
const SEMVER_TOKEN_RE =
  /(?:^|[\s/])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)(?=$|[\s,;)(\]])/g;

/**
 * Parse a strict semver string from `dsh --version` output.
 * Returns null if empty, unrecognizable, or ambiguous (multiple distinct versions).
 */
export function parseDshVersion(rawOutput) {
  if (typeof rawOutput !== 'string') return null;
  const trimmed = rawOutput.trim();
  if (!trimmed) return null;

  const matches = new Set();
  for (const match of trimmed.matchAll(SEMVER_TOKEN_RE)) {
    matches.add(match[1]);
  }
  if (matches.size !== 1) return null;
  return [...matches][0];
}

/**
 * Strict version check: only versions explicitly listed in supportedVersions pass.
 */
export function isSupportedVersion(detectedVersion, supportedVersions) {
  if (typeof detectedVersion !== 'string' || !detectedVersion) return false;
  if (!Array.isArray(supportedVersions) || supportedVersions.length === 0) return false;
  return supportedVersions.includes(detectedVersion);
}

/**
 * Load and validate .dsh/compat.json.
 */
export function loadCompatConfig(compatPath = path.join(__dirname, 'compat.json')) {
  const raw = fs.readFileSync(compatPath, 'utf8');
  const data = JSON.parse(raw);

  if (typeof data.dshVersion !== 'string' || !parseDshVersion(data.dshVersion)) {
    throw new Error(`Invalid dshVersion in ${compatPath}`);
  }
  if (!Array.isArray(data.supportedVersions) || data.supportedVersions.length === 0) {
    throw new Error(`Invalid supportedVersions in ${compatPath}`);
  }
  if (!data.supportedVersions.includes(data.dshVersion)) {
    throw new Error(`dshVersion (${data.dshVersion}) must be included in supportedVersions`);
  }
  if (!Array.isArray(data.profiles) || data.profiles.length === 0) {
    throw new Error(`Invalid profiles in ${compatPath}`);
  }
  if (!data.officialPackages || typeof data.officialPackages !== 'object') {
    throw new Error(`Invalid officialPackages in ${compatPath}`);
  }

  const expectedTag = `${TAG_PREFIX}${data.dshVersion}`;
  if (data.releaseTag !== undefined && data.releaseTag !== expectedTag) {
    throw new Error(`Invalid releaseTag (${data.releaseTag}) in ${compatPath}, expected ${expectedTag}`);
  }

  const releaseTags = data.releaseTags ?? { [data.dshVersion]: expectedTag };
  if (!releaseTags || typeof releaseTags !== 'object' || Array.isArray(releaseTags)) {
    throw new Error(`Invalid releaseTags in ${compatPath}`);
  }
  for (const [ver, tag] of Object.entries(releaseTags)) {
    if (!parseDshVersion(ver) || tag !== `${TAG_PREFIX}${ver}`) {
      throw new Error(`Invalid releaseTags entry ${JSON.stringify(ver)}: ${JSON.stringify(tag)} in ${compatPath}`);
    }
  }
  if (releaseTags[data.dshVersion] !== expectedTag) {
    throw new Error(`releaseTags[${data.dshVersion}] must equal ${expectedTag} in ${compatPath}`);
  }

  return {
    ...data,
    releaseTag: expectedTag,
    releaseTags,
  };
}

/**
 * Resolve an exact immutable Git release tag for a detected DSH version.
 * Never falls back to another version or main.
 */
export function resolveReleaseTag(detectedVersion, compat) {
  const releaseTags = compat?.releaseTags && typeof compat.releaseTags === 'object' ? compat.releaseTags : {};
  const knownTags = Object.values(releaseTags);
  if (typeof detectedVersion !== 'string' || !detectedVersion) {
    return {
      ok: false,
      code: 'NO_MATCHING_TAG',
      version: null,
      tag: null,
      rawBaseUrl: null,
      installUrl: null,
      knownTags,
    };
  }
  const tag = Object.prototype.hasOwnProperty.call(releaseTags, detectedVersion)
    ? releaseTags[detectedVersion]
    : null;
  if (!tag || tag !== `${TAG_PREFIX}${detectedVersion}`) {
    return {
      ok: false,
      code: 'NO_MATCHING_TAG',
      version: detectedVersion,
      tag: null,
      rawBaseUrl: null,
      installUrl: null,
      knownTags,
    };
  }
  const rawBaseUrl = `${REPO_RAW_BASE}/${tag}/`;
  return {
    ok: true,
    code: 'OK',
    version: detectedVersion,
    tag,
    rawBaseUrl,
    installUrl: `${rawBaseUrl}.dsh/INSTALL.md`,
    knownTags,
  };
}

function findExecutableOnPath(cmdName, envPath, platform, existsSyncFn) {
  if (!envPath) return null;
  const dirs = envPath.split(path.delimiter).filter(Boolean);
  const candidates = platform === 'win32'
    ? [`${cmdName}.exe`, `${cmdName}.cmd`, `${cmdName}.bat`, cmdName]
    : [cmdName];

  for (const dir of dirs) {
    for (const candidate of candidates) {
      const fullPath = path.join(dir, candidate);
      try {
        if (existsSyncFn(fullPath)) {
          const stat = fs.statSync(fullPath);
          if (stat.isFile()) return fullPath;
        }
      } catch {
        // Ignore unreadable entries on PATH
      }
    }
  }
  return null;
}

/**
 * Resolve the DSH CLI binary without running any mutating command.
 */
export function resolveDshBinary({
  dshBin,
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
  pathLookup = findExecutableOnPath,
} = {}) {
  if (dshBin) {
    return existsSync(dshBin) ? { binPath: dshBin, source: 'flag' } : null;
  }

  if (env.DSH_BIN) {
    return existsSync(env.DSH_BIN) ? { binPath: env.DSH_BIN, source: 'env' } : null;
  }

  const fromPath = pathLookup('dsh', env.PATH || '', platform, existsSync);
  if (fromPath) {
    return { binPath: fromPath, source: 'path' };
  }

  if (platform === 'darwin') {
    const appPath = env.DSH_APP_PATH || DEFAULT_MACOS_APP_PATH;
    const bundledCli = path.join(appPath, MACOS_CLI_REL_PATH);
    if (existsSync(bundledCli)) {
      return { binPath: bundledCli, source: 'macos-app' };
    }
  }

  return null;
}

/**
 * Execute `<dshBin> --version` read-only and parse the version.
 */
export function detectDshVersion({
  binPath,
  execFileSyncFn = execFileSync,
  timeoutMs = 5000,
  env = process.env,
} = {}) {
  try {
    const stdout = execFileSyncFn(binPath, ['--version'], {
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    const version = parseDshVersion(stdout);
    if (!version) {
      return {
        ok: false,
        code: 'UNPARSEABLE_VERSION',
        rawOutput: String(stdout ?? '').trim(),
        error: `Unable to parse a valid DSH version from "${binPath} --version" output: ${JSON.stringify(String(stdout ?? '').trim())}`,
      };
    }
    return {
      ok: true,
      version,
      rawOutput: String(stdout).trim(),
    };
  } catch (err) {
    return {
      ok: false,
      code: 'CLI_EXEC_FAILED',
      rawOutput: '',
      error: `Failed to execute "${binPath} --version": ${err?.message || String(err)}`,
    };
  }
}

/**
 * Validate repository profiles and local plugins declare versions consistent with compat.json.
 */
export function validateRepoMetadata({ repoRoot, compat }) {
  const errors = [];
  const expected = compat.dshVersion;

  for (const profile of compat.profiles) {
    const pkgPath = path.join(repoRoot, 'profiles', profile, 'package.json');
    if (!fs.existsSync(pkgPath)) {
      errors.push(`Missing profile manifest: profiles/${profile}/package.json`);
      continue;
    }
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg.dshCompat?.dsh !== expected) {
      errors.push(
        `profiles/${profile}/package.json dshCompat.dsh is ${JSON.stringify(pkg.dshCompat?.dsh)}, expected ${JSON.stringify(expected)}`,
      );
    }

    const deps = pkg.dependencies || {};
    for (const [depName, depVer] of Object.entries(deps)) {
      if (!depName.startsWith('@deepseek-ai/')) continue;
      if (!isSupportedVersion(depVer, compat.supportedVersions)) {
        errors.push(
          `profiles/${profile}/package.json pins ${depName} to ${JSON.stringify(depVer)}, which is not in supportedVersions (${compat.supportedVersions.join(', ')})`,
        );
      }
      if (compat.officialPackages[depName] && compat.officialPackages[depName] !== depVer) {
        errors.push(
          `profiles/${profile}/package.json pins ${depName} to ${JSON.stringify(depVer)}, expected ${JSON.stringify(compat.officialPackages[depName])} from compat.json`,
        );
      }
    }
  }

  const pluginsDir = path.join(repoRoot, 'plugins');
  if (fs.existsSync(pluginsDir)) {
    const entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const pkgPath = path.join(pluginsDir, entry.name, 'package.json');
      if (!fs.existsSync(pkgPath)) continue;
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.dshCompat?.dsh !== expected) {
        errors.push(
          `plugins/${entry.name}/package.json dshCompat.dsh is ${JSON.stringify(pkg.dshCompat?.dsh)}, expected ${JSON.stringify(expected)}`,
        );
      }
      const declaredProfiles = Array.isArray(pkg.dshCompat?.profiles) ? pkg.dshCompat.profiles : [];
      for (const requiredProfile of compat.profiles) {
        if (!declaredProfiles.includes(requiredProfile)) {
          errors.push(
            `plugins/${entry.name}/package.json dshCompat.profiles is missing ${JSON.stringify(requiredProfile)}`,
          );
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

function buildGuidance(compat, recommendedTag = null) {
  const supported = compat.supportedVersions.join(', ');
  const lines = [];
  if (recommendedTag) {
    lines.push(
      `检测到匹配的不可变 tag ${recommendedTag}：请改从 ${REPO_RAW_BASE}/${recommendedTag}/.dsh/INSTALL.md（或本地 git checkout ${recommendedTag}）安装，不要使用当前分支/main；`,
    );
    lines.push(`或将本机 DeepSeek Harness（CLI / Desktop）升级至 ${supported} 后重试。`);
  } else {
    lines.push(`未找到与当前 DSH 版本匹配的发布 tag：请升级本机 DeepSeek Harness（CLI / Desktop）至支持版本（${supported}）后重试。`);
  }
  lines.push(`安装已中止：禁止继续执行 dsh plugin add，禁止修改任何 profile 或锁文件。`);
  return lines;
}

/**
 * Resolve which immutable Git tag (`dsh-<version>`) matches the local DSH CLI.
 * Strictly read-only: never executes install commands or modifies files.
 */
export function runTagResolution({
  compatPath = path.join(__dirname, 'compat.json'),
  dshBin,
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
  execFileSyncFn = execFileSync,
  timeoutMs = 5000,
} = {}) {
  let compat;
  try {
    compat = loadCompatConfig(compatPath);
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_COMPAT_CONFIG',
      detectedVersion: null,
      releaseTag: null,
      rawBaseUrl: null,
      installUrl: null,
      knownTags: [],
      dshBin: null,
      errors: [err.message],
      guidance: ['检查 .dsh/compat.json 文件是否完整且格式正确。'],
    };
  }

  const resolved = resolveDshBinary({ dshBin, env, platform, existsSync });
  if (!resolved) {
    return {
      ok: false,
      code: 'CLI_NOT_FOUND',
      detectedVersion: null,
      releaseTag: null,
      rawBaseUrl: null,
      installUrl: null,
      knownTags: Object.values(compat.releaseTags),
      dshBin: null,
      errors: [
        dshBin
          ? `Specified DSH CLI binary does not exist: ${dshBin}`
          : 'Could not locate DSH CLI (`dsh` not found on PATH, DSH_BIN not set, and default macOS Desktop CLI not found).',
      ],
      guidance: buildGuidance(compat),
    };
  }

  const versionResult = detectDshVersion({
    binPath: resolved.binPath,
    execFileSyncFn,
    timeoutMs,
    env,
  });

  if (!versionResult.ok) {
    return {
      ok: false,
      code: versionResult.code,
      detectedVersion: null,
      releaseTag: null,
      rawBaseUrl: null,
      installUrl: null,
      knownTags: Object.values(compat.releaseTags),
      dshBin: resolved.binPath,
      errors: [versionResult.error],
      guidance: buildGuidance(compat),
    };
  }

  const tagResult = resolveReleaseTag(versionResult.version, compat);
  if (!tagResult.ok) {
    return {
      ok: false,
      code: 'NO_MATCHING_TAG',
      detectedVersion: versionResult.version,
      releaseTag: null,
      rawBaseUrl: null,
      installUrl: null,
      knownTags: tagResult.knownTags,
      dshBin: resolved.binPath,
      errors: [
        `No release tag matches DSH ${versionResult.version} (known tags: ${tagResult.knownTags.join(', ')}).`,
      ],
      guidance: buildGuidance(compat),
    };
  }

  return {
    ok: true,
    code: 'OK',
    detectedVersion: versionResult.version,
    releaseTag: tagResult.tag,
    rawBaseUrl: tagResult.rawBaseUrl,
    installUrl: tagResult.installUrl,
    knownTags: tagResult.knownTags,
    dshBin: resolved.binPath,
    dshBinSource: resolved.source,
    errors: [],
    guidance: [],
  };
}

/**
 * Main preflight entry point shared by Web and Desktop installation flows.
 * Strictly read-only: never executes install commands or modifies files.
 */
export function runPreflight({
  profile,
  compatPath = path.join(__dirname, 'compat.json'),
  repoRoot,
  checkRepo,
  dshBin,
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
  execFileSyncFn = execFileSync,
  timeoutMs = 5000,
} = {}) {
  let compat;
  try {
    compat = loadCompatConfig(compatPath);
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_COMPAT_CONFIG',
      profile: profile || null,
      detectedVersion: null,
      supportedVersions: [],
      dshBin: null,
      errors: [err.message],
      guidance: ['检查 .dsh/compat.json 文件是否完整且格式正确。'],
    };
  }

  const errors = [];

  if (!profile || !compat.profiles.includes(profile)) {
    return {
      ok: false,
      code: 'INVALID_PROFILE',
      profile: profile || null,
      detectedVersion: null,
      supportedVersions: compat.supportedVersions,
      dshBin: null,
      errors: [
        `Unsupported or missing --profile ${JSON.stringify(profile)}. Must be one of: ${compat.profiles.join(', ')}.`,
      ],
      guidance: [`使用 --profile web 或 --profile desktop 重新执行预检。`],
    };
  }

  const effectiveRepoRoot = repoRoot ?? path.resolve(path.dirname(compatPath), '..');
  const shouldCheckRepo =
    typeof checkRepo === 'boolean'
      ? checkRepo
      : fs.existsSync(path.join(effectiveRepoRoot, 'profiles')) &&
        fs.existsSync(path.join(effectiveRepoRoot, 'plugins'));

  if (shouldCheckRepo) {
    const repoResult = validateRepoMetadata({ repoRoot: effectiveRepoRoot, compat });
    if (!repoResult.ok) {
      return {
        ok: false,
        code: 'REPO_METADATA_MISMATCH',
        profile,
        detectedVersion: null,
        supportedVersions: compat.supportedVersions,
        dshBin: null,
        errors: repoResult.errors,
        guidance: [
          '仓库内 compat.json、profiles/*/package.json 与 plugins/*/package.json 的版本声明不一致，请先修复仓库配置后再安装。',
        ],
      };
    }
  }

  const resolved = resolveDshBinary({ dshBin, env, platform, existsSync });
  if (!resolved) {
    return {
      ok: false,
      code: 'CLI_NOT_FOUND',
      profile,
      detectedVersion: null,
      supportedVersions: compat.supportedVersions,
      dshBin: null,
      errors: [
        dshBin
          ? `Specified DSH CLI binary does not exist: ${dshBin}`
          : 'Could not locate DSH CLI (`dsh` not found on PATH, DSH_BIN not set, and default macOS Desktop CLI not found).',
      ],
      guidance: buildGuidance(compat),
    };
  }

  const versionResult = detectDshVersion({
    binPath: resolved.binPath,
    execFileSyncFn,
    timeoutMs,
    env,
  });

  if (!versionResult.ok) {
    return {
      ok: false,
      code: versionResult.code,
      profile,
      detectedVersion: null,
      supportedVersions: compat.supportedVersions,
      dshBin: resolved.binPath,
      errors: [versionResult.error],
      guidance: buildGuidance(compat),
    };
  }

  const detectedVersion = versionResult.version;
  if (!isSupportedVersion(detectedVersion, compat.supportedVersions)) {
    const tagMatch = resolveReleaseTag(detectedVersion, compat);
    errors.push(
      `Incompatible DSH version: detected ${detectedVersion}, but this tag (${compat.releaseTag}) only supports ${compat.supportedVersions.join(', ')}.`,
    );
    return {
      ok: false,
      code: 'VERSION_MISMATCH',
      profile,
      detectedVersion,
      supportedVersions: compat.supportedVersions,
      releaseTag: compat.releaseTag,
      recommendedTag: tagMatch.ok ? tagMatch.tag : null,
      recommendedInstallUrl: tagMatch.ok ? tagMatch.installUrl : null,
      dshBin: resolved.binPath,
      errors,
      guidance: buildGuidance(compat, tagMatch.ok ? tagMatch.tag : null),
    };
  }

  const dshHome = env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const targetProfileDir = path.join(dshHome, 'profiles', profile);

  return {
    ok: true,
    code: 'OK',
    profile,
    detectedVersion,
    supportedVersions: compat.supportedVersions,
    releaseTag: compat.releaseTag,
    dshBin: resolved.binPath,
    dshBinSource: resolved.source,
    targetProfileDir,
    repoMetadataChecked: shouldCheckRepo,
    errors: [],
    guidance: [],
  };
}

export function parseCliArgs(argv) {
  const args = {
    profile: undefined,
    compatPath: undefined,
    dshBin: undefined,
    checkRepo: undefined,
    resolveTag: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      args.help = true;
    } else if (token === '--resolve-tag') {
      args.resolveTag = true;
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--check-repo') {
      args.checkRepo = true;
    } else if (token === '--no-check-repo') {
      args.checkRepo = false;
    } else if (token === '--profile' && i + 1 < argv.length) {
      args.profile = argv[++i];
    } else if (token.startsWith('--profile=')) {
      args.profile = token.slice('--profile='.length);
    } else if (token === '--compat' && i + 1 < argv.length) {
      args.compatPath = argv[++i];
    } else if (token.startsWith('--compat=')) {
      args.compatPath = token.slice('--compat='.length);
    } else if (token === '--dsh-bin' && i + 1 < argv.length) {
      args.dshBin = argv[++i];
    } else if (token.startsWith('--dsh-bin=')) {
      args.dshBin = token.slice('--dsh-bin='.length);
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

function printUsage() {
  console.log(`Usage: node .dsh/preflight.mjs --profile <web|desktop> [options]
       node .dsh/preflight.mjs --resolve-tag [options]

Options:
  --profile <web|desktop>  Target DSH profile to validate (required unless --resolve-tag)
  --resolve-tag            Resolve the immutable Git tag (dsh-<version>) matching local dsh --version
  --compat <path>          Path to compat.json (defaults to .dsh/compat.json)
  --dsh-bin <path>         Explicit path to the dsh CLI binary
  --check-repo             Force validation of profiles/* and plugins/* version metadata
  --no-check-repo          Skip repository metadata validation (for standalone online preflight)
  --json                   Print machine-readable JSON output
  -h, --help               Show this help`);
}

function main() {
  let args;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[dsh-preflight] ${err.message}`);
    printUsage();
    process.exit(1);
  }

  if (args.help) {
    printUsage();
    process.exit(0);
  }

  if (args.resolveTag) {
    const result = runTagResolution({
      compatPath: args.compatPath,
      dshBin: args.dshBin,
    });
    if (args.json) {
      const out = JSON.stringify(result, null, 2);
      if (result.ok) {
        console.log(out);
      } else {
        console.error(out);
      }
      process.exit(result.ok ? 0 : 1);
    }
    if (result.ok) {
      console.log(
        `[dsh-preflight] TAG: ${result.releaseTag} (DSH ${result.detectedVersion}, install: ${result.installUrl})`,
      );
      process.exit(0);
    }
    console.error(`[dsh-preflight] FAILED (${result.code})`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    for (const line of result.guidance) {
      console.error(`  -> ${line}`);
    }
    process.exit(1);
  }

  const result = runPreflight({
    profile: args.profile,
    compatPath: args.compatPath,
    dshBin: args.dshBin,
    checkRepo: args.checkRepo,
  });

  if (args.json) {
    const out = JSON.stringify(result, null, 2);
    if (result.ok) {
      console.log(out);
    } else {
      console.error(out);
    }
    process.exit(result.ok ? 0 : 1);
  }

  if (result.ok) {
    console.log(
      `[dsh-preflight] OK: DSH ${result.detectedVersion} matches supported version (${result.supportedVersions.join(', ')}) for profile "${result.profile}" (CLI: ${result.dshBin}).`,
    );
    process.exit(0);
  }

  console.error(`[dsh-preflight] FAILED (${result.code})`);
  for (const err of result.errors) {
    console.error(`  - ${err}`);
  }
  for (const line of result.guidance) {
    console.error(`  -> ${line}`);
  }
  process.exit(1);
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(__filename);
  }
}

if (isDirectExecution()) {
  main();
}
