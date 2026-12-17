param(
    [Parameter(Mandatory)]
    [string]$PackagePath,
    [string]$InstallDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) '1\ArtwayWhatsapp'),
    [switch]$ApplyOnExit
)

$ErrorActionPreference = 'Stop'
$install = (Resolve-Path -LiteralPath $InstallDirectory).Path
$exe = Join-Path $install 'ArtwayWhatsapp.exe'
$resources = Join-Path $install 'resources'
$current = Join-Path $resources 'app.asar'
$package = (Resolve-Path -LiteralPath $PackagePath).Path
if (!(Test-Path -LiteralPath $exe -PathType Leaf) -or !(Test-Path -LiteralPath $current -PathType Leaf)) {
    throw "ArtwayWhatsapp installation is incomplete: $install"
}

if (!$ApplyOnExit) {
    $updateId = [guid]::NewGuid().ToString('N')
    $pending = Join-Path $resources "app.asar.pending-$updateId"
    Copy-Item -LiteralPath $package -Destination $pending
    if ((Get-FileHash -LiteralPath $pending).Hash -ne (Get-FileHash -LiteralPath $package).Hash) {
        throw 'The staged package failed its hash check.'
    }
    $shell = (Get-Process -Id $PID).Path
    $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -PackagePath `"$pending`" -InstallDirectory `"$install`" -ApplyOnExit"
    $worker = Start-Process -FilePath $shell -ArgumentList $arguments -WindowStyle Hidden -PassThru
    [pscustomobject]@{ WorkerId = $worker.Id; Pending = $pending; Log = "$pending.log" }
    return
}

if ((Split-Path -Parent $package) -ne $resources -or (Split-Path -Leaf $package) -notlike 'app.asar.pending-*') {
    throw 'The update must be staged inside the installation resources directory.'
}
$log = "$package.log"
$backup = "$current.backup-$((Split-Path -Leaf $package).Split('-')[-1])"
$lock = $null
try {
    $lock = [IO.File]::Open((Join-Path $resources 'local-update.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    Add-Content -LiteralPath $log -Value 'Waiting for ArtwayWhatsapp to exit.'
    while ($true) {
        $running = @(Get-Process -Name ArtwayWhatsapp -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })
        if ($running.Count -gt 0) {
            Start-Sleep -Milliseconds 100
            continue
        }
        try {
            [IO.File]::Replace($package, $current, $backup)
            break
        } catch [IO.IOException] {
            # A Chromium child may still be releasing its file handles.
            if (!(Test-Path -LiteralPath $package -PathType Leaf)) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
    Add-Content -LiteralPath $log -Value "Applied. Backup: $backup"
} catch {
    Add-Content -LiteralPath $log -Value "Update failed: $($_.Exception.Message)"
    throw
} finally {
    if ($lock) { $lock.Dispose() }
}
