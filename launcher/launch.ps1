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
        try {
            $culture = [System.Globalization.CultureInfo]::GetCultureInfo('ja-JP')
            [System.Threading.Thread]::CurrentThread.CurrentCulture = $culture
            [System.Threading.Thread]::CurrentThread.CurrentUICulture = $culture
            Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class K { [DllImport("kernel32.dll")] public static extern bool SetThreadLocale(uint lcid); }' -ErrorAction SilentlyContinue
            [void][K]::SetThreadLocale(0x0411)
        } catch {
        }
        $dir = $LinkDir
        if (-not $dir) { $dir = [Environment]::GetFolderPath('Desktop') }
        $lnk = Join-Path $dir '解読工房.lnk'
        $shell = New-Object -ComObject WScript.Shell
        $sc = $shell.CreateShortcut($lnk)
        $sc.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $sc.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $self + '"'
        $sc.WorkingDirectory = $root
        $sc.IconLocation = $ico + ',0'
        $sc.WindowStyle = 7
        $sc.Description = '解読工房'
        $sc.Save()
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
