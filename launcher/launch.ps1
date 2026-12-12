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
            if (Test-Path -LiteralPath $rp) {
                $v = (Get-ItemProperty -LiteralPath $rp).'(default)'
                if ($v) {
                    $expanded = [Environment]::ExpandEnvironmentVariables([string]$v).Trim('"')
                    if (Test-Path -LiteralPath $expanded) { return $expanded }
                }
            }
        } catch {
        }
    }
    $chromeDirs = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)
    foreach ($d in $chromeDirs) {
        if (-not $d) { continue }
        $p = Join-Path $d 'Google\Chrome\Application\chrome.exe'
        if (Test-Path -LiteralPath $p) { return $p }
    }
    $edgeDirs = @(${env:ProgramFiles(x86)}, $env:ProgramFiles)
    foreach ($d in $edgeDirs) {
        if (-not $d) { continue }
        $p = Join-Path $d 'Microsoft\Edge\Application\msedge.exe'
        if (Test-Path -LiteralPath $p) { return $p }
    }
    return $null
}

$root = Split-Path $PSScriptRoot -Parent
$html = Join-Path $root '解読工房.html'
$ico = Join-Path $root '解読工房.ico'
$self = Join-Path $PSScriptRoot 'launch.ps1'

try {
    if (-not (Test-Path -LiteralPath $html)) {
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
  [PreserveSig] int GetPath([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, out IntPtr ppidl, uint fFlags);
  [PreserveSig] int GetIDList(out IntPtr ppidl);
  [PreserveSig] int SetIDList(IntPtr pidl);
  [PreserveSig] int GetDescription([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
  [PreserveSig] int SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
  [PreserveSig] int GetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
  [PreserveSig] int SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
  [PreserveSig] int GetArguments([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
  [PreserveSig] int SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
  [PreserveSig] int GetHotkey(out short pWHotkey);
  [PreserveSig] int SetHotkey(short wHotkey);
  [PreserveSig] int GetShowCmd(out int piShowCmd);
  [PreserveSig] int SetShowCmd(int iShowCmd);
  [PreserveSig] int GetIconLocation([MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
  [PreserveSig] int SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
  [PreserveSig] int SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
  [PreserveSig] int Resolve(IntPtr hwnd, uint fFlags);
  [PreserveSig] int SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
}
[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
public interface IPersistFileW {
  [PreserveSig] int GetClassID(out Guid pClassID);
  [PreserveSig] int IsDirty();
  [PreserveSig] int Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
  [PreserveSig] int Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
  [PreserveSig] int SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, IntPtr pStg);
  [PreserveSig] int GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
}
public static class LnkWrite {
  private static object _keep;
  private static void Check(int hr) {
    if (hr < 0) Marshal.ThrowExceptionForHR(hr);
  }
  public static void Create(string lnkPath, string target, string arguments, string workDir, string iconPath, int showCmd, string description) {
    var t = Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046"));
    object obj = Activator.CreateInstance(t);
    _keep = obj;
    var link = (IShellLinkW)obj;
    Check(link.SetPath(target));
    Check(link.SetArguments(arguments));
    Check(link.SetWorkingDirectory(workDir));
    Check(link.SetIconLocation(iconPath, 0));
    Check(link.SetShowCmd(showCmd));
    Check(link.SetDescription(description));
    var pf = (IPersistFileW)obj;
    Check(pf.Save(lnkPath, true));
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
