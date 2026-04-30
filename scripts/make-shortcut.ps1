# Creates the "Campaign Planner.lnk" shortcut and stamps it with the
# System.AppUserModel.ID property so Windows groups the pinned shortcut and
# the running run.bat console under the same taskbar identity. WScript.Shell
# alone cannot set AppUserModelID — that needs the IShellLink + IPropertyStore
# COM path, which is what this script does.

param(
  [Parameter(Mandatory = $true)][string]$ShortcutPath,
  [Parameter(Mandatory = $true)][string]$TargetPath,
  [Parameter(Mandatory = $true)][string]$WorkingDirectory,
  [Parameter(Mandatory = $true)][string]$IconPath,
  [Parameter(Mandatory = $true)][string]$AppId
)

$ErrorActionPreference = 'Stop'

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($ShortcutPath)
# Route through conhost.exe instead of cmd directly. On Windows 11, the
# default-terminal setting otherwise hands shortcut-launched consoles to
# Windows Terminal, which owns the taskbar entry and ignores WM_SETICON
# on the inner cmd window. `conhost.exe cmd.exe /c <bat>` bypasses WT
# delegation and gives us a console window we can icon-stamp.
$conhost = Join-Path $env:WINDIR 'System32\conhost.exe'
$cmd     = Join-Path $env:WINDIR 'System32\cmd.exe'
$sc.TargetPath = $conhost
$sc.Arguments  = "`"$cmd`" /c `"$TargetPath`""
$sc.WorkingDirectory = $WorkingDirectory
$sc.IconLocation = $IconPath
$sc.Description = 'Campaign Planner'
$sc.WindowStyle = 1
$sc.Save()

$src = @'
using System;
using System.Runtime.InteropServices;

namespace CpShortcut {
  [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
  public class CShellLink { }

  [ComImport, Guid("000214F9-0000-0000-C000-000000000046"),
   InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellLinkW {
    void _0(); void _1(); void _2(); void _3(); void _4(); void _5();
    void _6(); void _7(); void _8(); void _9(); void _10(); void _11();
    void _12(); void _13(); void _14(); void _15(); void _16(); void _17();
    void _18(); void _19();
  }

  [ComImport, Guid("0000010b-0000-0000-C000-000000000046"),
   InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPersistFile {
    void GetClassID(out Guid pClassID);
    [PreserveSig] int IsDirty();
    void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
    void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName,
             [MarshalAs(UnmanagedType.Bool)] bool fRemember);
    void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
    void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
  }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),
   InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPropertyStore {
    void GetCount(out uint cProps);
    void GetAt(uint iProp, out PropertyKey pkey);
    void GetValue(ref PropertyKey key, out PropVariant pv);
    void SetValue(ref PropertyKey key, ref PropVariant pv);
    void Commit();
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct PropertyKey {
    public Guid fmtid;
    public uint pid;
    public PropertyKey(Guid fmtid, uint pid) { this.fmtid = fmtid; this.pid = pid; }
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct PropVariant {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public IntPtr pwszVal;
  }

  public static class Native {
    [DllImport("ole32.dll", PreserveSig = false)]
    public static extern void PropVariantClear(ref PropVariant pv);
  }

  public static class Setter {
    public static void Apply(string lnkPath, string appId) {
      var link = (IShellLinkW)(new CShellLink());
      var pf = (IPersistFile)link;
      // STGM_READWRITE = 2; opening with STGM_READ (0) makes the later
      // IPersistFile.Save() raise STG_E_ACCESSDENIED.
      pf.Load(lnkPath, 2);

      var store = (IPropertyStore)link;
      // PKEY_AppUserModel_ID = {9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}, pid 5
      var key = new PropertyKey(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5);
      var pv = new PropVariant();
      pv.vt = 31; // VT_LPWSTR
      pv.pwszVal = Marshal.StringToCoTaskMemUni(appId);
      try {
        store.SetValue(ref key, ref pv);
        store.Commit();
      } finally {
        Native.PropVariantClear(ref pv);
      }

      pf.Save(lnkPath, true);
      Marshal.ReleaseComObject(store);
      Marshal.ReleaseComObject(pf);
      Marshal.ReleaseComObject(link);
    }
  }
}
'@

try {
  Add-Type -TypeDefinition $src -Language CSharp -ErrorAction Stop
  [CpShortcut.Setter]::Apply($ShortcutPath, $AppId)
  Write-Host "Shortcut created with AppUserModelID '$AppId'."
} catch {
  Write-Host "Shortcut created, but AppUserModelID could not be stamped: $($_.Exception.Message)"
  Write-Host "Pinning will still work; the running window may show as a separate icon."
}
