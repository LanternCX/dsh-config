$ErrorActionPreference = 'Stop'

[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

$title = if ($env:DSH_NOTIFY_TITLE) { $env:DSH_NOTIFY_TITLE } else { 'DeepSeek Harness' }
$subtitle = if ($env:DSH_NOTIFY_SUBTITLE) { $env:DSH_NOTIFY_SUBTITLE } else { '' }
$body = if ($env:DSH_NOTIFY_BODY) { $env:DSH_NOTIFY_BODY } else { $title }
$iconPath = if ($env:DSH_NOTIFY_ICON) { $env:DSH_NOTIFY_ICON } else { '' }
$aumid = if ($env:DSH_NOTIFY_AUMID) { $env:DSH_NOTIFY_AUMID } else { 'DeepSeek.Harness.WebNotify' }
$silent = $env:DSH_NOTIFY_SILENT -eq '1'
$tag = if ($env:DSH_NOTIFY_TAG) { $env:DSH_NOTIFY_TAG } else { '' }
$actionUrl = if ($env:DSH_NOTIFY_URL) { $env:DSH_NOTIFY_URL } else { '' }

$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$toast = $xml.CreateElement('toast')

$hasActionUrl = $false
if ($actionUrl -match '^https?://') {
  $toast.SetAttribute('activationType', 'protocol')
  $toast.SetAttribute('launch', $actionUrl)
  $hasActionUrl = $true
}
[void]$xml.AppendChild($toast)

$visual = $xml.CreateElement('visual')
[void]$toast.AppendChild($visual)

$binding = $xml.CreateElement('binding')
$binding.SetAttribute('template', 'ToastGeneric')
[void]$visual.AppendChild($binding)

$usedIcon = $false
if ($iconPath -and (Test-Path -LiteralPath $iconPath)) {
  $iconUri = ([System.Uri]$iconPath).AbsoluteUri
  $img = $xml.CreateElement('image')
  $img.SetAttribute('placement', 'appLogoOverride')
  $img.SetAttribute('hint-crop', 'circle')
  $img.SetAttribute('src', $iconUri)
  [void]$binding.AppendChild($img)
  $usedIcon = $true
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
if ($tag) {
  $notification.Tag = $tag.Substring(0, [Math]::Min(16, $tag.Length))
  $notification.Group = 'dsh'
}

$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid)
$notifier.Show($notification)

$result = @{
  ok = $true
  aumid = $aumid
  usedIcon = $usedIcon
  hasActionUrl = $hasActionUrl
} | ConvertTo-Json -Compress

Write-Output $result
