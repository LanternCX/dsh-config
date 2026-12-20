$ErrorActionPreference = 'Stop'

$aumid = if ($env:DSH_NOTIFY_AUMID) { $env:DSH_NOTIFY_AUMID } else { 'DeepSeek.Harness.WebNotify' }
$appName = if ($env:DSH_NOTIFY_APP_NAME) { $env:DSH_NOTIFY_APP_NAME } else { 'DeepSeek Harness' }
$icon = if ($env:DSH_NOTIFY_ICON) { $env:DSH_NOTIFY_ICON } else { '' }
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'DeepSeek Harness Notifier.lnk'
$regPath = "HKCU:\Software\Classes\AppUserModelId\$aumid"

if (-not (Test-Path -LiteralPath $regPath)) { [void](New-Item -Path $regPath -Force) }
Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value $appName -Type String
Set-ItemProperty -Path $regPath -Name 'IconBackgroundColor' -Value 'FF1A1A1A' -Type String
if ($icon -and (Test-Path -LiteralPath $icon)) {
  Set-ItemProperty -Path $regPath -Name 'IconUri' -Value $icon -Type String
}

$dir = Split-Path -Parent $shortcutPath
if ($dir -and -not (Test-Path -LiteralPath $dir)) { [void](New-Item -ItemType Directory -Path $dir -Force) }
$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($shortcutPath)
$sc.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$sc.WindowStyle = 7
if ($icon -and (Test-Path -LiteralPath $icon) -and $icon.EndsWith('.ico')) { $sc.IconLocation = "$icon,0" }
$sc.Save()

$cs = @'
using System;
using System.Runtime.InteropServices;
public static class DshAumid {
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct PK { public Guid f; public uint p; }
  [StructLayout(LayoutKind.Explicit)] struct PV { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr ptr; }
  [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class Link {}
  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010B-0000-0000-C000-000000000046")]
  interface IPF { void G(out Guid g); [PreserveSig] int D(); void Load([MarshalAs(UnmanagedType.LPWStr)] string f, uint m); void Save([MarshalAs(UnmanagedType.LPWStr)] string f, [MarshalAs(UnmanagedType.Bool)] bool r); }
  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
  interface IPS { void C(out uint c); void A(uint i, out PK k); void V(ref PK k, out PV v); void SetValue(ref PK k, ref PV v); void Commit(); }
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PV v);
  public static void Set(string path, string aumid) {
    var l = new Link(); var f = (IPF)l; f.Load(path, 2);
    var s = (IPS)l; var k = new PK { f = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), p = 5 };
    var v = new PV { vt = 31, ptr = Marshal.StringToCoTaskMemUni(aumid) };
    try { s.SetValue(ref k, ref v); s.Commit(); f.Save(path, true); } finally { PropVariantClear(ref v); }
  }
}
'@
if (-not ('DshAumid' -as [type])) { Add-Type -TypeDefinition $cs -Language CSharp }
[DshAumid]::Set($shortcutPath, $aumid)
