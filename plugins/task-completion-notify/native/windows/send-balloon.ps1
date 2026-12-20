$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$notify = New-Object System.Windows.Forms.NotifyIcon
$iconPath = if ($env:DSH_NOTIFY_ICON) { $env:DSH_NOTIFY_ICON } else { '' }
$usedIcon = $false

if ($iconPath -and (Test-Path -LiteralPath $iconPath) -and $iconPath.EndsWith('.ico')) {
  $notify.Icon = New-Object System.Drawing.Icon($iconPath)
  $usedIcon = $true
} else {
  $notify.Icon = [System.Drawing.SystemIcons]::Information
}

$notify.Visible = $true
$title = if ($env:DSH_NOTIFY_TITLE) { $env:DSH_NOTIFY_TITLE } else { 'DeepSeek Harness' }
$body = if ($env:DSH_NOTIFY_BODY) { $env:DSH_NOTIFY_BODY } else { $title }
$notify.ShowBalloonTip(5000, $title, $body, [System.Windows.Forms.ToolTipIcon]::Info)
Start-Sleep -Milliseconds 1500
$notify.Dispose()

$result = @{
  ok = $true
  provider = 'windows-winforms-balloon'
  usedIcon = $usedIcon
} | ConvertTo-Json -Compress

Write-Output $result
