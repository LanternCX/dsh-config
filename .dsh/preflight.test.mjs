import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  isSupportedVersion,
  loadCompatConfig,
  parseDshVersion,
  resolveReleaseTag,
  runPreflight,
  runTagResolution,
  validateRepoMetadata,
} from './preflight.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const PREFLIGHT_SCRIPT = path.join(__dirname, 'preflight.mjs');
const COMPAT_PATH = path.join(__dirname, 'compat.json');

function makeTempDir(prefix = 'dsh-preflight-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeCli(dir, { stdout = '', stderr = '', exitCode = 0, logFile }) {
  const scriptPath = path.join(dir, 'fake-dsh');
  const lines = [
    '#!/bin/sh',
    logFile ? `printf '%s\\n' "$*" >> ${JSON.stringify(logFile)}` : '',
    stdout ? `printf '%s\\n' ${JSON.stringify(stdout)}` : '',
    stderr ? `printf '%s\\n' ${JSON.stringify(stderr)} >&2` : '',
    `exit ${exitCode}`,
  ].filter(Boolean);
  fs.writeFileSync(scriptPath, `${lines.join('\n')}\n`, { mode: 0o755 });
  return scriptPath;
}

function createIsolatedDshHome(baseDir, profile) {
  const dshHome = path.join(baseDir, 'dsh-home');
  const profileDir = path.join(dshHome, 'profiles', profile);
  fs.mkdirSync(profileDir, { recursive: true });
  const pkgContent = JSON.stringify({ name: `dsh-profile-${profile}`, dependencies: {} }, null, 2);
  const lockContent = "lockfileVersion: '9.0'\n";
  fs.writeFileSync(path.join(profileDir, 'package.json'), pkgContent, 'utf8');
  fs.writeFileSync(path.join(profileDir, 'pnpm-lock.yaml'), lockContent, 'utf8');
  return { dshHome, profileDir, pkgContent, lockContent };
}

test('parseDshVersion handles valid formats and rejects empty/unparseable/ambiguous output', () => {
  assert.equal(parseDshVersion('0.4.0-rc.2'), '0.4.0-rc.2');
  assert.equal(parseDshVersion('  0.4.0-rc.2\n'), '0.4.0-rc.2');
  assert.equal(parseDshVersion('v0.4.0-rc.2'), '0.4.0-rc.2');
  assert.equal(parseDshVersion('dsh 0.4.0-rc.2'), '0.4.0-rc.2');
  assert.equal(parseDshVersion('dsh/0.4.0-rc.2'), '0.4.0-rc.2');
  assert.equal(parseDshVersion('DeepSeek Harness v0.3.0-rc.2 (darwin-arm64)'), '0.3.0-rc.2');
  assert.equal(parseDshVersion('0.4.0-rc.10'), '0.4.0-rc.10');
  assert.equal(parseDshVersion('0.4.0-rc.2+build.12'), '0.4.0-rc.2+build.12');

  assert.equal(parseDshVersion(''), null);
  assert.equal(parseDshVersion('   \n'), null);
  assert.equal(parseDshVersion(null), null);
  assert.equal(parseDshVersion('unknown version'), null);
  assert.equal(parseDshVersion('0.3'), null);
  assert.equal(parseDshVersion('0.4.0-rc.1 -> 0.4.0-rc.2'), null);
});

test('isSupportedVersion strictly accepts 0.4.0-rc.2 and rejects rc.1/rc.5/rc.4 and variants', () => {
  const compat = loadCompatConfig(COMPAT_PATH);
  assert.deepEqual(compat.supportedVersions, ['0.4.0-rc.2']);

  assert.equal(isSupportedVersion('0.4.0-rc.2', compat.supportedVersions), true);
  assert.equal(isSupportedVersion('0.4.0-rc.1', compat.supportedVersions), false);
  assert.equal(isSupportedVersion('0.3.0-rc.5', compat.supportedVersions), false);
  assert.equal(isSupportedVersion('0.3.0-rc.4', compat.supportedVersions), false);
  assert.equal(isSupportedVersion('0.3.0-rc.3', compat.supportedVersions), false);
  assert.equal(isSupportedVersion('0.3.0-rc.2', compat.supportedVersions), false);
  assert.equal(isSupportedVersion('0.4.0', compat.supportedVersions), false);
  assert.equal(isSupportedVersion('0.4.0-rc.20', compat.supportedVersions), false);
  assert.equal(isSupportedVersion('0.4.0-rc.2+build.1', compat.supportedVersions), false);
  assert.equal(isSupportedVersion('', compat.supportedVersions), false);
  assert.equal(isSupportedVersion(null, compat.supportedVersions), false);
});

test('repository profiles and all plugins align with .dsh/compat.json', () => {
  const compat = loadCompatConfig(COMPAT_PATH);
  const res = validateRepoMetadata({ repoRoot: REPO_ROOT, compat });
  assert.equal(res.ok, true, `Expected aligned repo metadata, got errors: ${res.errors.join('; ')}`);
});

test('validateRepoMetadata catches mismatched official package or plugin version', () => {
  const tmpDir = makeTempDir();
  try {
    fs.mkdirSync(path.join(tmpDir, 'profiles', 'web'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'profiles', 'desktop'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'plugins', 'demo'), { recursive: true });

    fs.writeFileSync(
      path.join(tmpDir, 'profiles', 'web', 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-web',
        dshCompat: { dsh: '0.4.0-rc.2' },
        dependencies: { '@deepseek-ai/dsh-client-ui-sidechat': '0.4.0-rc.1' },
      }),
    );
    fs.writeFileSync(
      path.join(tmpDir, 'profiles', 'desktop', 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-desktop',
        dshCompat: { dsh: '0.4.0-rc.2' },
        dependencies: { '@deepseek-ai/dsh-client-ui-sidechat': '0.4.0-rc.2' },
      }),
    );
    fs.writeFileSync(
      path.join(tmpDir, 'plugins', 'demo', 'package.json'),
      JSON.stringify({
        name: 'dsh-plugin-demo',
        dshCompat: { dsh: '0.4.0-rc.1', profiles: ['web'] },
      }),
    );

    const compat = loadCompatConfig(COMPAT_PATH);
    const res = validateRepoMetadata({ repoRoot: tmpDir, compat });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('profiles/web/package.json') && e.includes('0.4.0-rc.1')));
    assert.ok(res.errors.some((e) => e.includes('plugins/demo/package.json') && e.includes('0.4.0-rc.1')));
    assert.ok(res.errors.some((e) => e.includes('missing "desktop"')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

for (const profile of ['web', 'desktop']) {
  test(`preflight CLI rejects DSH 0.4.0-rc.1 for ${profile}, recommends dsh-0.4.0-rc.1, invokes only --version, and leaves DSH_HOME untouched`, () => {
    const tmpDir = makeTempDir();
    try {
      const logFile = path.join(tmpDir, 'cli-invocations.log');
      const fakeCli = createFakeCli(tmpDir, { stdout: '0.4.0-rc.1', logFile });
      const { dshHome, profileDir, pkgContent, lockContent } = createIsolatedDshHome(tmpDir, profile);

      const proc = spawnSync(
        process.execPath,
        [PREFLIGHT_SCRIPT, '--profile', profile, '--dsh-bin', fakeCli],
        {
          encoding: 'utf8',
          env: { ...process.env, DSH_HOME: dshHome },
        },
      );

      assert.equal(proc.status, 1);
      assert.match(proc.stderr, /FAILED \(VERSION_MISMATCH\)/);
      assert.match(proc.stderr, /0\.4\.0-rc\.1/);
      assert.match(proc.stderr, /0\.4\.0-rc\.2/);
      assert.match(proc.stderr, /dsh-0\.4\.0-rc\.1/);
      assert.match(proc.stderr, /禁止继续执行 dsh plugin add/);

      // Ensure fake CLI was only invoked with --version, never plugin/add
      const invocations = fs.readFileSync(logFile, 'utf8').trim().split('\n');
      assert.deepEqual(invocations, ['--version']);

      // Ensure isolated profile files were never modified
      assert.equal(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'), pkgContent);
      assert.equal(fs.readFileSync(path.join(profileDir, 'pnpm-lock.yaml'), 'utf8'), lockContent);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test(`preflight CLI accepts DSH 0.4.0-rc.2 for ${profile} without mutating DSH_HOME`, () => {
    const tmpDir = makeTempDir();
    try {
      const logFile = path.join(tmpDir, 'cli-invocations.log');
      const fakeCli = createFakeCli(tmpDir, { stdout: '0.4.0-rc.2', logFile });
      const { dshHome, profileDir, pkgContent, lockContent } = createIsolatedDshHome(tmpDir, profile);

      const proc = spawnSync(
        process.execPath,
        [PREFLIGHT_SCRIPT, '--profile', profile, '--dsh-bin', fakeCli, '--json'],
        {
          encoding: 'utf8',
          env: { ...process.env, DSH_HOME: dshHome },
        },
      );

      assert.equal(proc.status, 0, proc.stderr);
      const parsed = JSON.parse(proc.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.code, 'OK');
      assert.equal(parsed.profile, profile);
      assert.equal(parsed.detectedVersion, '0.4.0-rc.2');
      assert.equal(parsed.repoMetadataChecked, true);

      const invocations = fs.readFileSync(logFile, 'utf8').trim().split('\n');
      assert.deepEqual(invocations, ['--version']);

      assert.equal(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'), pkgContent);
      assert.equal(fs.readFileSync(path.join(profileDir, 'pnpm-lock.yaml'), 'utf8'), lockContent);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
}

test('preflight fails closed when CLI is missing, crashes, or returns unparseable output', () => {
  const tmpDir = makeTempDir();
  try {
    // 1. Missing CLI (isolated env with empty PATH and nonexistent DSH_APP_PATH)
    const missing = runPreflight({
      profile: 'web',
      compatPath: COMPAT_PATH,
      env: { PATH: '', DSH_APP_PATH: path.join(tmpDir, 'no-such-app') },
      platform: 'linux',
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'CLI_NOT_FOUND');

    // 2. CLI exits non-zero
    const crashCli = createFakeCli(tmpDir, { stderr: 'boom', exitCode: 2 });
    const crashed = runPreflight({
      profile: 'desktop',
      compatPath: COMPAT_PATH,
      dshBin: crashCli,
    });
    assert.equal(crashed.ok, false);
    assert.equal(crashed.code, 'CLI_EXEC_FAILED');

    // 3. CLI prints unrecognizable output
    const weirdCli = createFakeCli(tmpDir, { stdout: 'dev-build-no-semver' });
    const weird = runPreflight({
      profile: 'web',
      compatPath: COMPAT_PATH,
      dshBin: weirdCli,
    });
    assert.equal(weird.ok, false);
    assert.equal(weird.code, 'UNPARSEABLE_VERSION');

    // 4. Invalid profile
    const badProfile = runPreflight({
      profile: 'tui',
      compatPath: COMPAT_PATH,
      dshBin: weirdCli,
    });
    assert.equal(badProfile.ok, false);
    assert.equal(badProfile.code, 'INVALID_PROFILE');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('standalone online mode works when only preflight.mjs and compat.json are downloaded to a temp dir', () => {
  const tmpDir = makeTempDir();
  try {
    const standalonePreflight = path.join(tmpDir, 'preflight.mjs');
    const standaloneCompat = path.join(tmpDir, 'compat.json');
    fs.copyFileSync(PREFLIGHT_SCRIPT, standalonePreflight);
    fs.copyFileSync(COMPAT_PATH, standaloneCompat);

    const fakeRc2 = createFakeCli(tmpDir, { stdout: '0.4.0-rc.2' });
    const okOut = execFileSync(
      process.execPath,
      [standalonePreflight, '--profile', 'web', '--compat', standaloneCompat, '--dsh-bin', fakeRc2, '--json'],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(okOut);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.repoMetadataChecked, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveReleaseTag maps rc.4, rc.5, 0.4.0-rc.1, and 0.4.0-rc.2 to exact immutable tags and rejects unknown/missing versions', () => {
  const compat = loadCompatConfig(COMPAT_PATH);
  assert.equal(compat.releaseTag, 'dsh-0.4.0-rc.2');

  const rc4 = resolveReleaseTag('0.3.0-rc.4', compat);
  assert.equal(rc4.ok, true);
  assert.equal(rc4.tag, 'dsh-0.3.0-rc.4');
  assert.equal(rc4.installUrl, 'https://raw.githubusercontent.com/LanternCX/dsh-config/dsh-0.3.0-rc.4/.dsh/INSTALL.md');

  const rc5 = resolveReleaseTag('0.3.0-rc.5', compat);
  assert.equal(rc5.ok, true);
  assert.equal(rc5.tag, 'dsh-0.3.0-rc.5');
  assert.equal(rc5.installUrl, 'https://raw.githubusercontent.com/LanternCX/dsh-config/dsh-0.3.0-rc.5/.dsh/INSTALL.md');

  const rc1 = resolveReleaseTag('0.4.0-rc.1', compat);
  assert.equal(rc1.ok, true);
  assert.equal(rc1.tag, 'dsh-0.4.0-rc.1');
  assert.equal(rc1.installUrl, 'https://raw.githubusercontent.com/LanternCX/dsh-config/dsh-0.4.0-rc.1/.dsh/INSTALL.md');

  const rc2 = resolveReleaseTag('0.4.0-rc.2', compat);
  assert.equal(rc2.ok, true);
  assert.equal(rc2.tag, 'dsh-0.4.0-rc.2');
  assert.equal(rc2.installUrl, 'https://raw.githubusercontent.com/LanternCX/dsh-config/dsh-0.4.0-rc.2/.dsh/INSTALL.md');

  for (const bad of ['0.3.0-rc.2', '0.4.0-rc.3', '0.4.0', '', null]) {
    const res = resolveReleaseTag(bad, compat);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'NO_MATCHING_TAG');
    assert.equal(res.tag, null);
  }
});

test('CLI --resolve-tag maps rc.4/rc.5/0.4.0-rc.1/0.4.0-rc.2 to exact tags and rejects unknown versions read-only', () => {
  const tmpDir = makeTempDir();
  try {
    for (const [ver, expectedTag] of [
      ['0.3.0-rc.4', 'dsh-0.3.0-rc.4'],
      ['0.3.0-rc.5', 'dsh-0.3.0-rc.5'],
      ['0.4.0-rc.1', 'dsh-0.4.0-rc.1'],
      ['0.4.0-rc.2', 'dsh-0.4.0-rc.2'],
    ]) {
      const logFile = path.join(tmpDir, `log-${ver}.txt`);
      const fakeCli = createFakeCli(tmpDir, { stdout: ver, logFile });
      const proc = spawnSync(
        process.execPath,
        [PREFLIGHT_SCRIPT, '--resolve-tag', '--dsh-bin', fakeCli, '--json'],
        { encoding: 'utf8' },
      );
      assert.equal(proc.status, 0, proc.stderr);
      const parsed = JSON.parse(proc.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.detectedVersion, ver);
      assert.equal(parsed.releaseTag, expectedTag);
      assert.deepEqual(fs.readFileSync(logFile, 'utf8').trim().split('\n'), ['--version']);
    }

    const unknownLog = path.join(tmpDir, 'log-unknown.txt');
    const fakeRc2 = createFakeCli(tmpDir, { stdout: '0.3.0-rc.2', logFile: unknownLog });
    const { dshHome, profileDir, pkgContent, lockContent } = createIsolatedDshHome(tmpDir, 'web');
    const proc = spawnSync(
      process.execPath,
      [PREFLIGHT_SCRIPT, '--resolve-tag', '--dsh-bin', fakeRc2, '--json'],
      { encoding: 'utf8', env: { ...process.env, DSH_HOME: dshHome } },
    );
    assert.equal(proc.status, 1);
    const parsed = JSON.parse(proc.stderr);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.code, 'NO_MATCHING_TAG');
    assert.equal(parsed.releaseTag, null);
    assert.deepEqual(fs.readFileSync(unknownLog, 'utf8').trim().split('\n'), ['--version']);
    assert.equal(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'), pkgContent);
    assert.equal(fs.readFileSync(path.join(profileDir, 'pnpm-lock.yaml'), 'utf8'), lockContent);

    // Direct API check for missing CLI
    const noCli = runTagResolution({
      compatPath: COMPAT_PATH,
      env: { PATH: '', DSH_APP_PATH: path.join(tmpDir, 'missing') },
      platform: 'linux',
    });
    assert.equal(noCli.ok, false);
    assert.equal(noCli.code, 'CLI_NOT_FOUND');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runPreflight recommends historical tags for rc.4/rc.5/0.4.0-rc.1, and recommends null for unknown version', () => {
  const tmpDir = makeTempDir();
  try {
    for (const [ver, expectedTag] of [
      ['0.3.0-rc.4', 'dsh-0.3.0-rc.4'],
      ['0.3.0-rc.5', 'dsh-0.3.0-rc.5'],
      ['0.4.0-rc.1', 'dsh-0.4.0-rc.1'],
    ]) {
      const fakeHistorical = createFakeCli(tmpDir, { stdout: ver });
      const res = runPreflight({ profile: 'web', compatPath: COMPAT_PATH, dshBin: fakeHistorical });
      assert.equal(res.ok, false);
      assert.equal(res.code, 'VERSION_MISMATCH');
      assert.equal(res.recommendedTag, expectedTag);
    }

    const fakeRc2 = createFakeCli(tmpDir, { stdout: '0.3.0-rc.2' });
    const rc2Res = runPreflight({ profile: 'web', compatPath: COMPAT_PATH, dshBin: fakeRc2 });
    assert.equal(rc2Res.ok, false);
    assert.equal(rc2Res.code, 'VERSION_MISMATCH');
    assert.equal(rc2Res.recommendedTag, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
