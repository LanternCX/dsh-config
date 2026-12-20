$ErrorActionPreference = 'Stop'

[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

$title = if ($env:DSH_NOTIFY_TITLE) { $env:DSH_NOTIFY_TITLE } else { 'DeepSeek Harness' }
$body = if ($env:DSH_NOTIFY_BODY) { $env:DSH_NOTIFY_BODY } else { $title }
$icon = if ($env:DSH_NOTIFY_ICON) { $env:DSH_NOTIFY_ICON } else { '' }
$aumid = if ($env:DSH_NOTIFY_AUMID) { $env:DSH_NOTIFY_AUMID } else { 'DeepSeek.Harness.WebNotify' }
$tag = if ($env:DSH_NOTIFY_TAG) { $env:DSH_NOTIFY_TAG } else { '' }
$url = if ($env:DSH_NOTIFY_URL) { $env:DSH_NOTIFY_URL } else { '' }

$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$toast = $xml.CreateElement('toast')
if ($url -match '^https?://') {
  $toast.SetAttribute('activationType', 'protocol')
  $toast.SetAttribute('launch', $url)
}
[void]$xml.AppendChild($toast)

$visual = $xml.CreateElement('visual')
$binding = $xml.CreateElement('binding')
$binding.SetAttribute('template', 'ToastGeneric')
[void]$toast.AppendChild($visual)
[void]$visual.AppendChild($binding)

if ($icon -and (Test-Path -LiteralPath $icon)) {
  $img = $xml.CreateElement('image')
  $img.SetAttribute('placement', 'appLogoOverride')
  $img.SetAttribute('hint-crop', 'circle')
  $img.SetAttribute('src', ([System.Uri]$icon).AbsoluteUri)
  [void]$binding.AppendChild($img)
}

foreach ($line in @($title, $body)) {
  $node = $xml.CreateElement('text')
  [void]$node.AppendChild($xml.CreateTextNode($line))
  [void]$binding.AppendChild($node)
}

$audio = $xml.CreateElement('audio')
$audio.SetAttribute('src', 'ms-winsoundevent:Notification.Default')
[void]$toast.AppendChild($audio)

$note = [Windows.UI.Notifications.ToastNotification]::new($xml)
if ($tag) { $note.Tag = $tag.Substring(0, [Math]::Min(16, $tag.Length)); $note.Group = 'dsh' }
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid).Show($note)
