$ErrorActionPreference = 'Stop'

$aumid = if ($env:DSH_NOTIFY_AUMID) { $env:DSH_NOTIFY_AUMID } else { 'DeepSeek.Harness.WebNotify' }
$appName = if ($env:DSH_NOTIFY_APP_NAME) { $env:DSH_NOTIFY_APP_NAME } else { 'DeepSeek Harness' }
$shortcutIconPath = if ($env:DSH_NOTIFY_SHORTCUT_ICON) {
  $env:DSH_NOTIFY_SHORTCUT_ICON
} elseif ($env:DSH_NOTIFY_ICON) {
  $env:DSH_NOTIFY_ICON
} else {
  ''
}
$targetExe = if ($env:DSH_NOTIFY_TARGET_EXE) {
  $env:DSH_NOTIFY_TARGET_EXE
} else {
  "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
}
$shortcutPath = if ($env:DSH_NOTIFY_SHORTCUT_PATH) {
  $env:DSH_NOTIFY_SHORTCUT_PATH
} else {
  Join-Path ([Environment]::GetFolderPath('Programs')) 'DeepSeek Harness Notifier.lnk'
}

$regPath = "HKCU:\Software\Classes\AppUserModelId\$aumid"
$registryOk = $false
$shortcutAumidSet = $false
$errors = New-Object System.Collections.Generic.List[string]

# 1. Register HKCU AppUserModelId so Windows Action Center / ToastNotificationManager
#    recognizes the plugin-owned app identity and DSH icon without admin privileges.
try {
  if (-not (Test-Path -LiteralPath $regPath)) {
    [void](New-Item -Path $regPath -Force)
  }
  Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value $appName -Type String
  Set-ItemProperty -Path $regPath -Name 'IconBackgroundColor' -Value 'FF1A1A1A' -Type String
  if ($shortcutIconPath -and (Test-Path -LiteralPath $shortcutIconPath)) {
    Set-ItemProperty -Path $regPath -Name 'IconUri' -Value $shortcutIconPath -Type String
  }
  $registryOk = $true
} catch {
  $registryOk = $false
  $errors.Add("HKCU AppUserModelId registration failed: $($_.Exception.Message)")
}

# 2. Create/update Start Menu shortcut stamped with System.AppUserModel.ID.
try {
  $shortcutDir = Split-Path -Parent $shortcutPath
  if ($shortcutDir -and -not (Test-Path -LiteralPath $shortcutDir)) {
    [void](New-Item -ItemType Directory -Path $shortcutDir -Force)
  }

  $wsh = New-Object -ComObject WScript.Shell
  $shortcut = $wsh.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $targetExe
  $shortcut.Description = "$appName Task Completion Notifications"
  $shortcut.WindowStyle = 7
  if ($shortcutIconPath -and (Test-Path -LiteralPath $shortcutIconPath) -and ($shortcutIconPath.EndsWith('.ico') -or $shortcutIconPath.EndsWith('.exe'))) {
    $shortcut.IconLocation = "$shortcutIconPath,0"
  }
  $shortcut.Save()

  $csCode = @'
using System;
using System.Runtime.InteropServices;

public static class DshShortcutAumid {
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PROPERTYKEY {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct PROPVARIANT {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pointerValue;
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class CShellLink {}

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010B-0000-0000-C000-000000000046")]
    private interface IPersistFile {
        void GetClassID(out Guid pClassID);
        [PreserveSig] int IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
        void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
        void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
        void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    private interface IPropertyStore {
        void GetCount(out uint cProps);
        void GetAt(uint iProp, out PROPERTYKEY pkey);
        void GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        void SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        void Commit();
    }

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PROPVARIANT pvar);

    public static void SetAumid(string shortcutPath, string aumid) {
        var link = new CShellLink();
        var file = (IPersistFile)link;
        file.Load(shortcutPath, 2); // STGM_READWRITE
        var store = (IPropertyStore)link;
        var key = new PROPERTYKEY {
            fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),
            pid = 5 // System.AppUserModel.ID
        };
        var pv = new PROPVARIANT {
            vt = 31, // VT_LPWSTR
            pointerValue = Marshal.StringToCoTaskMemUni(aumid)
        };
        try {
            store.SetValue(ref key, ref pv);
            store.Commit();
            file.Save(shortcutPath, true);
        } finally {
            PropVariantClear(ref pv);
        }
    }
}
'@
  if (-not ('DshShortcutAumid' -as [type])) {
    Add-Type -TypeDefinition $csCode -Language CSharp
  }
  [DshShortcutAumid]::SetAumid($shortcutPath, $aumid)
  $shortcutAumidSet = $true
} catch {
  $shortcutAumidSet = $false
  $errors.Add("Start Menu shortcut AUMID setup failed: $($_.Exception.Message)")
}

$overallOk = ($registryOk -and $shortcutAumidSet)
$errorText = if ($errors.Count -gt 0) { $errors -join '; ' } else { $null }

$result = @{
  ok = $overallOk
  registryOk = $registryOk
  shortcutAumidSet = $shortcutAumidSet
  aumid = $aumid
  registryPath = $regPath
  shortcutPath = $shortcutPath
  iconPath = $shortcutIconPath
  error = $errorText
} | ConvertTo-Json -Compress

Write-Output $result
