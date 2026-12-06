param(
  [ValidateSet('Install','Index','Doctor')][string]$Action = 'Doctor',
  [string]$ProjectRoot = '',
  [string]$NodePath = ''
)
$ErrorActionPreference = 'Stop'
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$toolDirectory = Join-Path $repository 'artifacts/run-tools'
if (-not $NodePath) { $NodePath = (Get-Command node -ErrorAction Stop).Source }
if ($Action -eq 'Install') {
  & npm.cmd install --prefix $toolDirectory --save-exact --ignore-scripts --no-audit --no-fund agent-desktop@1.2.0 '@colbymchenry/codegraph@1.6.2'
  if ($LASTEXITCODE -ne 0) { throw 'Pinned run-tool install failed.' }
}
$desktop = Join-Path $toolDirectory 'node_modules/agent-desktop'
$graph = Join-Path $toolDirectory 'node_modules/@colbymchenry/codegraph'
foreach ($entry in @(@($desktop,'1.2.0'),@($graph,'1.6.2'))) {
  $manifest = Get-Content -Raw -LiteralPath (Join-Path $entry[0] 'package.json') | ConvertFrom-Json
  if ($manifest.version -ne $entry[1]) { throw 'Run-tool version mismatch.' }
}
$native = Join-Path $desktop 'bin/agent-desktop-win32-x64.exe'
$actual = (Get-FileHash -LiteralPath $native -Algorithm SHA256).Hash.ToLowerInvariant()
$expected = (Get-Content -Raw -LiteralPath ($native+'.sha256')).Trim().ToLowerInvariant()
if ($actual -ne $expected) { throw 'agent-desktop bundled checksum mismatch.' }
if ($Action -eq 'Index') {
  if (-not $ProjectRoot) { throw 'Index requires the exact selected worktree root.' }
  $target = (Resolve-Path -LiteralPath $ProjectRoot).Path
  $gitRoot = & git -C $target rev-parse --show-toplevel
  if ($LASTEXITCODE -ne 0 -or [IO.Path]::GetFullPath($gitRoot).TrimEnd('\') -ne $target.TrimEnd('\')) { throw 'Select one exact Git worktree root.' }
  $saved = @{}
  foreach ($name in @('CODEGRAPH_TELEMETRY','DO_NOT_TRACK','CODEGRAPH_NO_DAEMON','CODEGRAPH_DIR')) { $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process') }
  try {
    $env:CODEGRAPH_TELEMETRY='0'; $env:DO_NOT_TRACK='1'; $env:CODEGRAPH_NO_DAEMON='1'; $env:CODEGRAPH_DIR='.codegraph-openceo'
    & $NodePath (Join-Path $graph 'npm-shim.js') init --yes $target
    if ($LASTEXITCODE -ne 0) { throw 'CodeGraph index failed.' }
    & $NodePath (Join-Path $PSScriptRoot 'stamp-run-tool-index.mjs') $target
    if ($LASTEXITCODE -ne 0) { throw 'Index source stamp failed.' }
  } finally { foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name,$saved[$name],'Process') } }
}
Write-Output ('CodeGraph 1.6.2: '+(Join-Path $graph 'npm-shim.js'))
Write-Output ('agent-desktop 1.2.0: '+$native)
Write-Output 'No employee profile, global MCP setting, model or running service was changed.'
