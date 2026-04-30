# Sets the calling console window's taskbar icon to icon.ico, and tags the
# process with an AppUserModelID so Windows groups its taskbar entry under
# the same identity as the "Campaign Planner.lnk" shortcut. Without both,
# clicking the pinned shortcut spawns cmd.exe and the taskbar shows cmd's
# default icon — right-click -> Pin to taskbar then pins cmd, not us.
#
# Called from run.bat once at startup. Failures are non-fatal — if WinAPI
# isn't reachable for some reason, we log and continue (the planner still runs).

param([Parameter(Mandatory = $true)][string]$IconPath)

$ErrorActionPreference = 'Continue'

if (-not (Test-Path -LiteralPath $IconPath)) {
  Write-Host "[icon] $IconPath not found, skipping taskbar icon setup."
  return
}

$src = @'
using System;
using System.Runtime.InteropServices;

public static class CpIcon {
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern IntPtr LoadImage(IntPtr hinst, string lpszName, uint uType,
    int cxDesired, int cyDesired, uint fuLoad);

  [DllImport("user32.dll")]
  public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

  [DllImport("kernel32.dll")]
  public static extern IntPtr GetConsoleWindow();

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  public static extern void SetCurrentProcessExplicitAppUserModelID(string appID);

  public const uint IMAGE_ICON = 1;
  public const uint LR_LOADFROMFILE = 0x10;
  public const uint LR_DEFAULTSIZE  = 0x40;
  public const uint WM_SETICON = 0x80;
  public const int ICON_SMALL = 0;
  public const int ICON_BIG = 1;
}
'@

try {
  Add-Type -TypeDefinition $src -Language CSharp -ErrorAction Stop
} catch {
  Write-Host "[icon] Add-Type failed: $($_.Exception.Message)"
  return
}

try {
  [CpIcon]::SetCurrentProcessExplicitAppUserModelID('CampaignPlanner.App')
} catch {
  Write-Host "[icon] SetCurrentProcessExplicitAppUserModelID failed: $($_.Exception.Message)"
}

$hwnd = [CpIcon]::GetConsoleWindow()
if ($hwnd -eq [IntPtr]::Zero) {
  Write-Host "[icon] No console window handle (running detached?), skipping icon."
  return
}

$flags = [CpIcon]::LR_LOADFROMFILE -bor [CpIcon]::LR_DEFAULTSIZE
$hSmall = [CpIcon]::LoadImage([IntPtr]::Zero, $IconPath, [CpIcon]::IMAGE_ICON, 16, 16, $flags)
$hBig   = [CpIcon]::LoadImage([IntPtr]::Zero, $IconPath, [CpIcon]::IMAGE_ICON, 32, 32, $flags)

if ($hSmall -ne [IntPtr]::Zero) {
  [void][CpIcon]::SendMessage($hwnd, [CpIcon]::WM_SETICON, [IntPtr][CpIcon]::ICON_SMALL, $hSmall)
}
if ($hBig -ne [IntPtr]::Zero) {
  [void][CpIcon]::SendMessage($hwnd, [CpIcon]::WM_SETICON, [IntPtr][CpIcon]::ICON_BIG, $hBig)
}
