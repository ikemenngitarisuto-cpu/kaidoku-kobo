[CmdletBinding(PositionalBinding = $false)]
param(
    [switch]$Shortcut,
    [string]$LinkDir,
    [switch]$PrintUrl,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Rest
)

$ErrorActionPreference = 'Stop'

function Say([string]$Message) {
    if ($PrintUrl) {
        Write-Output $Message
        return
    }
    try {
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show($Message) | Out-Null
    } catch {
        Write-Output $Message
    }
}

function ConvertTo-FileUrl([string]$Path) {
    $p = $Path.Replace('\', '/')
    if ($p.StartsWith('/')) { $p = $p.Substring(1) }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($p)
    $sb = New-Object System.Text.StringBuilder
    foreach ($b in $bytes) {
        $c = [char]$b
        $allowed = ($c -ge '0' -and $c -le '9') -or ($c -ge 'A' -and $c -le 'Z') -or ($c -ge 'a' -and $c -le 'z') -or $c -eq '-' -or $c -eq '.' -or $c -eq '_' -or $c -eq '~' -or $c -eq '/' -or $c -eq ':'
        if ($allowed) {
            [void]$sb.Append($c)
        } else {
            [void]$sb.Append('%' + $b.ToString('X2'))
        }
    }
    return 'file:///' + $sb.ToString()
}

function Find-Browser {
    $regPaths = @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe'
    )
    foreach ($rp in $regPaths) {
        try {
            if (Test-Path $rp) {
                $v = (Get-ItemProperty -LiteralPath $rp).'(default)'
                if ($v) {
                    $expanded = [Environment]::ExpandEnvironmentVariables([string]$v)
                    if (Test-Path $expanded) { return $expanded }
                }
            }
        } catch {
        }
    }
    $chromeDirs = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)
    foreach ($d in $chromeDirs) {
        if (-not $d) { continue }
        $p = Join-Path $d 'Google\Chrome\Application\chrome.exe'
        if (Test-Path $p) { return $p }
    }
    $edgeDirs = @(${env:ProgramFiles(x86)}, $env:ProgramFiles)
    foreach ($d in $edgeDirs) {
        if (-not $d) { continue }
        $p = Join-Path $d 'Microsoft\Edge\Application\msedge.exe'
        if (Test-Path $p) { return $p }
    }
    return $null
}

$root = Split-Path $PSScriptRoot -Parent
$html = Join-Path $root '解読工房.html'
$ico = Join-Path $root '解読工房.ico'
$self = Join-Path $PSScriptRoot 'launch.ps1'

try {
    if (-not (Test-Path $html)) {
        Say ("解読工房.html が見つかりませんでした。" + "`n" + "場所: " + $html)
        exit 1
    }
    $url = ConvertTo-FileUrl $html
    if ($Shortcut) {
        $dir = $LinkDir
        if (-not $dir) { $dir = [Environment]::GetFolderPath('Desktop') }
        $lnk = Join-Path $dir '解読工房.lnk'
        $target = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $self + '"'
        Add-Type -TypeDefinition '
using System;
using System.Runtime.InteropServices;
using System.Text;
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
public interface IShellLinkW {
  int GetPath([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, out IntPtr ppidl, uint fFlags);
  int GetIDList(out IntPtr ppidl);
  int SetIDList(IntPtr pidl);
  int GetDescription([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
  int SetDescription(string pszName);
  int GetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
  int SetWorkingDirectory(string pszDir);
  int GetArguments([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
  int SetArguments(string pszArgs);
  int GetHotkey(out short pWHotkey);
  int SetHotkey(short wHotkey);
  int GetShowCmd(out int piShowCmd);
  int SetShowCmd(int iShowCmd);
  int GetIconLocation([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
  int SetIconLocation(string pszIconPath, int iIcon);
  int SetRelativePath(string pszPathRel, uint dwReserved);
  int Resolve(IntPtr hwnd, uint fFlags);
  int SetPath(string pszFile);
}
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
public interface IPersistFileW {
  int GetClassID(out Guid pClassID);
  int IsDirty();
  int Load(string pszFileName, uint dwMode);
  int Save(string pszFileName, bool fRemember);
  int SaveCompleted(string pszFileName, IntPtr pStg);
  int GetCurFile(out string ppszFileName);
}
public static class LnkWrite {
  private static object _keep;
  public static void Create(string lnkPath, string target, string arguments, string workDir, string iconPath, int showCmd, string description) {
    var t = Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046"));
    object obj = Activator.CreateInstance(t);
    _keep = obj;
    var link = (IShellLinkW)obj;
    link.SetPath(target);
    link.SetArguments(arguments);
    link.SetWorkingDirectory(workDir);
    link.SetIconLocation(iconPath, 0);
    link.SetShowCmd(showCmd);
    link.SetDescription(description);
    var pf = (IPersistFileW)obj;
    pf.Save(lnkPath, true);
  }
}
'
        [LnkWrite]::Create($lnk, $target, $arguments, $root, $ico, 7, '解読工房')
        Say ("ショートカットを作りました。" + "`n" + $lnk)
        exit 0
    }
    if ($PrintUrl) {
        Write-Output $url
        exit 0
    }
    $browser = Find-Browser
    if (-not $browser) {
        Say 'Chrome も Edge も見つかりませんでした。解読工房.html を Chrome か Edge にドラッグして開いてください。'
        exit 1
    }
    Start-Process -FilePath $browser -ArgumentList "--app=$url"
    exit 0
} catch {
    Say ("うまく起動できませんでした。解読工房.html を Chrome か Edge にドラッグして開いてください。" + "`n" + "原因: " + $_.Exception.Message)
    exit 1
}
