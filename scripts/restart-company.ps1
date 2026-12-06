# Restarts the company from outside the company's process tree.
#
# Employees run as descendants of the bridge (8787). company.mjs stops the
# earlier company with `taskkill /T`, so a start-company.bat launched by an
# employee would be killed together with the tree it belongs to. This script
# hands the start to the Task Scheduler instead: the task runs as the signed-in
# user, interactively (the usual console window appears), with a fresh
# environment, and its parent is the Task Scheduler, not the bridge.
#
# Only on the owner's explicit request. The caller's own run stops once the
# new company starts; check the result from a booked follow-up, not here.
#
#   powershell -NoProfile -File scripts\restart-company.ps1            # restart in 15 s
#   powershell -NoProfile -File scripts\restart-company.ps1 -DryRun    # show only
param(
  [ValidateRange(0, 600)][int]$DelaySeconds = 15,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$bat = Join-Path $repository 'start-company.bat'
if (-not (Test-Path -LiteralPath $bat)) { throw "start-company.bat is missing: $bat" }
$logDirectory = Join-Path $repository 'artifacts/restart'
[IO.Directory]::CreateDirectory($logDirectory) | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$log = Join-Path $logDirectory "restart-$stamp.log"
function Write-Log([string]$text) {
  $line = (Get-Date).ToUniversalTime().ToString('o') + ' ' + $text
  Write-Output $line
  if (-not $DryRun) { Add-Content -LiteralPath $log -Value $line -Encoding UTF8 }
}

Write-Log "restart requested (dry run: $DryRun, delay: $DelaySeconds s, caller pid: $PID)"
foreach ($port in 8787, 5173, 3000, 3443) {
  $holders = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
  if (-not $holders) { Write-Log "port $port : free"; continue }
  foreach ($holder in $holders) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$holder" -ErrorAction SilentlyContinue
    $command = if ($process) { [string]$process.CommandLine } else { '' }
    if ($command.Length -gt 160) { $command = $command.Substring(0, 160) }
    Write-Log "port $port : pid $holder $command"
  }
}

# The launcher waits so the caller can finish its records, notes the start in
# the same log, then runs the usual start-company.bat.
$launcher = Join-Path $logDirectory "launch-$stamp.cmd"
$launcherText = @(
  '@echo off',
  'chcp 65001 > nul',
  "title OpenCEO restart",
  "echo [restart] OpenCEO restarts in $DelaySeconds seconds.",
  "timeout /t $DelaySeconds /nobreak > nul",
  "echo %DATE% %TIME% launcher started start-company.bat>> `"$log`"",
  "call `"$bat`""
) -join "`r`n"
$taskName = "OpenCEO-Restart-$stamp"
Write-Log "task: $taskName -> $launcher -> $bat"
if ($DryRun) {
  Write-Log 'dry run: nothing registered, nothing started'
  exit 0
}
[IO.File]::WriteAllText($launcher, $launcherText + "`r`n", [Text.Encoding]::ASCII)

# Earlier restart tasks that no longer run are removed; one that still runs is
# the current company and is left alone.
Get-ScheduledTask -TaskName 'OpenCEO-Restart-*' -ErrorAction SilentlyContinue |
  Where-Object { $_.State -ne 'Running' } |
  ForEach-Object { Unregister-ScheduledTask -TaskName $_.TaskName -Confirm:$false }

try {
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$launcher`"" -WorkingDirectory $repository
  $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
  # No time limit: the default 72 hours would stop the company with the task.
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings -Description 'OpenCEO restart (scripts/restart-company.ps1). No trigger; started once.' | Out-Null
  Start-ScheduledTask -TaskName $taskName
  Write-Log "started task $taskName (Task Scheduler)"
} catch {
  # Fallback: WMI makes the process a child of WmiPrvSE, outside the bridge tree.
  Write-Log "task scheduler failed: $($_.Exception.Message); falling back to Win32_Process.Create"
  $result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = "cmd.exe /c `"$launcher`""; CurrentDirectory = $repository
  }
  if ($result.ReturnValue -ne 0) { Write-Log "Win32_Process.Create failed: $($result.ReturnValue)"; exit 1 }
  Write-Log "started pid $($result.ProcessId) (Win32_Process.Create)"
}
Write-Log "log: $log"
