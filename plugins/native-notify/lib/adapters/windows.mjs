// Windows native system notification adapter.
// Priority order (capability-probed, zero external npm dependencies):
//   1. PowerShell WinRT ToastNotificationManager (Windows 10/11 modern native toast,
//      supports DSH appLogoOverride icon & clean XML layout)
//   2. PowerShell WinForms NotifyIcon balloon fallback (older Windows / restricted WinRT)
//
// Security: scripts are passed via `-EncodedCommand` (UTF-16LE Base64) and all
// dynamic notification text is passed strictly through process environment variables
// (never interpolated into PowerShell code).

import { execFile as nodeExecFile } from 'node:child_process';
import { existsSync as nodeExistsSync } from 'node:fs';
import { promisify } from 'node:util';
import {
  DEFAULT_COMMAND_TIMEOUT_MS,
  DSH_APP_NAME,
  sanitizeNotificationPayload,
} from '../protocol.mjs';

const defaultExecFileAsync = promisify(nodeExecFile);

// Built-in Windows PowerShell AUMID guarantees WinRT Toast delivery even when
// DeepSeek Harness Desktop has not registered a Start Menu shortcut / AUMID.
export const FALLBACK_POWERSHELL_AUMID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

const WINRT_TOAST_SCRIPT = `
$ErrorActionPreference = 'Stop'
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

$title = $env:DSH_NOTIFY_TITLE
$subtitle = $env:DSH_NOTIFY_SUBTITLE
$body = $env:DSH_NOTIFY_BODY
$iconPath = $env:DSH_NOTIFY_ICON
$aumid = $env:DSH_NOTIFY_AUMID
$silent = $env:DSH_NOTIFY_SILENT -eq '1'

$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$toast = $xml.CreateElement('toast')
[void]$xml.AppendChild($toast)

$visual = $xml.CreateElement('visual')
[void]$toast.AppendChild($visual)

$binding = $xml.CreateElement('binding')
$binding.SetAttribute('template', 'ToastGeneric')
[void]$visual.AppendChild($binding)

if ($iconPath -and (Test-Path -LiteralPath $iconPath)) {
  $iconUri = ([System.Uri]$iconPath).AbsoluteUri
  $img = $xml.CreateElement('image')
  $img.SetAttribute('placement', 'appLogoOverride')
  $img.SetAttribute('hint-crop', 'circle')
  $img.SetAttribute('src', $iconUri)
  [void]$binding.AppendChild($img)
}

$titleNode = $xml.CreateElement('text')
[void]$titleNode.AppendChild($xml.CreateTextNode($title))
[void]$binding.AppendChild($titleNode)

if ($subtitle) {
  $subNode = $xml.CreateElement('text')
  [void]$subNode.AppendChild($xml.CreateTextNode($subtitle))
  [void]$binding.AppendChild($subNode)
}

if ($body) {
  $bodyNode = $xml.CreateElement('text')
  [void]$bodyNode.AppendChild($xml.CreateTextNode($body))
  [void]$binding.AppendChild($bodyNode)
}

$audio = $xml.CreateElement('audio')
if ($silent) {
  $audio.SetAttribute('silent', 'true')
} else {
  $audio.SetAttribute('src', 'ms-winsoundevent:Notification.Default')
}
[void]$toast.AppendChild($audio)

$notification = [Windows.UI.Notifications.ToastNotification]::new($xml)
if ($env:DSH_NOTIFY_TAG) {
  $notification.Tag = $env:DSH_NOTIFY_TAG.Substring(0, [Math]::Min(16, $env:DSH_NOTIFY_TAG.Length))
  $notification.Group = 'dsh'
}
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid)
$notifier.Show($notification)
`.trim();

const WINFORMS_BALLOON_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$notify = New-Object System.Windows.Forms.NotifyIcon
$iconPath = $env:DSH_NOTIFY_ICON
if ($iconPath -and (Test-Path -LiteralPath $iconPath) -and $iconPath.EndsWith('.ico')) {
  $notify.Icon = New-Object System.Drawing.Icon($iconPath)
} else {
  $notify.Icon = [System.Drawing.SystemIcons]::Information
}
$notify.Visible = $true
$title = $env:DSH_NOTIFY_TITLE
$body = $env:DSH_NOTIFY_BODY
$notify.ShowBalloonTip(5000, $title, $body, [System.Windows.Forms.ToolTipIcon]::Info)
Start-Sleep -Milliseconds 1500
$notify.Dispose()
`.trim();

export function encodePowerShellCommand(script) {
  return Buffer.from(String(script), 'utf16le').toString('base64');
}

export function findWindowsPowerShell(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const env = options.env || process.env;
  const systemRoot = env?.SystemRoot || env?.WINDIR || 'C:\\Windows';
  const programFiles = env?.ProgramFiles || 'C:\\Program Files';

  const candidates = [
    `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    `${programFiles}\\PowerShell\\7\\pwsh.exe`,
  ];

  const pathEnv = typeof env?.PATH === 'string' ? env.PATH : typeof env?.Path === 'string' ? env.Path : '';
  for (const dir of pathEnv.split(';')) {
    if (!dir) continue;
    const base = dir.replace(/[\\/]+$/, '');
    candidates.push(`${base}\\powershell.exe`, `${base}\\pwsh.exe`);
  }

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible directories.
    }
  }
  return null;
}

export function probeWindowsProviders(options = {}) {
  const psPath = findWindowsPowerShell(options);
  if (!psPath) return [];

  return [
    {
      id: 'windows-winrt-toast',
      command: psPath,
      supportsCustomIcon: true,
      supportsBundleSender: false,
      supportsActionUrl: false,
    },
    {
      id: 'windows-winforms-balloon',
      command: psPath,
      supportsCustomIcon: false,
      supportsBundleSender: false,
      supportsActionUrl: false,
    },
  ];
}

export function buildWindowsPowerShellInvocation(providerId, payload, options = {}) {
  const clean = sanitizeNotificationPayload(payload);
  const script =
    providerId === 'windows-winforms-balloon' ? WINFORMS_BALLOON_SCRIPT : WINRT_TOAST_SCRIPT;
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-EncodedCommand',
    encodePowerShellCommand(script),
  ];

  const env = {
    ...(options.baseEnv || process.env),
    DSH_NOTIFY_TITLE: clean.title || DSH_APP_NAME,
    DSH_NOTIFY_SUBTITLE: clean.subtitle || '',
    DSH_NOTIFY_BODY: clean.body || clean.title || DSH_APP_NAME,
    DSH_NOTIFY_ICON: options.iconPath || '',
    DSH_NOTIFY_AUMID: options.aumid || FALLBACK_POWERSHELL_AUMID,
    DSH_NOTIFY_SILENT: clean.silent ? '1' : '0',
    DSH_NOTIFY_TAG: clean.tag || '',
  };

  return { args, env };
}

export async function sendWindowsNotification(payload, options = {}) {
  const execFileAsync = options.execFileAsync || defaultExecFileAsync;
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  const providers = options.providers || probeWindowsProviders(options);
  const iconPath = options.iconPath || null;
  const aumid = options.aumid || FALLBACK_POWERSHELL_AUMID;

  if (!providers.length) {
    return {
      ok: false,
      provider: null,
      error: 'no Windows notification provider available',
    };
  }

  const errors = [];
  for (const provider of providers) {
    const { args, env } = buildWindowsPowerShellInvocation(provider.id, payload, {
      baseEnv: options.env,
      iconPath,
      aumid,
    });
    try {
      await execFileAsync(provider.command, args, {
        timeout: timeoutMs,
        windowsHide: true,
        env,
      });
      return {
        ok: true,
        provider: provider.id,
        usedIcon: Boolean(provider.supportsCustomIcon && iconPath),
      };
    } catch (err) {
      errors.push(`${provider.id}: ${err?.message || String(err)}`);
    }
  }

  return {
    ok: false,
    provider: providers[providers.length - 1]?.id || null,
    error: errors.join('; ') || 'Windows notification failed',
  };
}
