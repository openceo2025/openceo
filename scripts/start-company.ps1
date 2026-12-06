param([switch]$WithChild)
$ErrorActionPreference = 'Stop'
# Codex/PowerShell 7 may pass a module path that omits Windows PowerShell's built-in modules.
$systemModules = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/Modules'
$env:PSModulePath = $systemModules + ';' + $env:PSModulePath
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$nodeCandidates = @(
  $env:OPENCEO_NODE,
  (Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'),
  (Get-Command node.exe -ErrorAction SilentlyContinue).Source
)
$selectedNode = $null
foreach ($candidate in $nodeCandidates) {
  if (-not $candidate -or -not (Test-Path -LiteralPath $candidate)) { continue }
  $value = & $candidate -p 'process.versions.node'
  if ($LASTEXITCODE -eq 0 -and [version]$value -ge [version]'24.19.0') { $selectedNode=$candidate; break }
}
if (-not $selectedNode) { throw 'Node >=24.19.0 is required.' }
$corepackCandidates = @(
  (Join-Path ([IO.Path]::GetDirectoryName($selectedNode)) 'node_modules/corepack/dist/corepack.js'),
  (Join-Path $env:ProgramFiles 'nodejs/node_modules/corepack/dist/corepack.js')
)
$corepackScript = $corepackCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $corepackScript) { throw 'Corepack is missing.' }
$shimDirectory = Join-Path $repository 'artifacts/runtime-shims'
[IO.Directory]::CreateDirectory($shimDirectory) | Out-Null
$wrapper = '@"'+$selectedNode+'" "'+$corepackScript+'" %*'+"`r`n"
[IO.File]::WriteAllText((Join-Path $shimDirectory 'corepack.cmd'),$wrapper,[Text.Encoding]::ASCII)
$env:PATH=$shimDirectory+';'+[IO.Path]::GetDirectoryName($selectedNode)+';'+$env:PATH
Push-Location -LiteralPath $repository
try {
  & $selectedNode $corepackScript enable --install-directory node_modules/.corepack-bin pnpm
  if ($LASTEXITCODE -ne 0) { throw 'Local pnpm setup failed.' }
  $arguments=@('pnpm','run','company')
  if($WithChild){$arguments+='--with-child'}
  & $selectedNode $corepackScript @arguments
  if($LASTEXITCODE -ne 0){throw 'Company stopped with an error; inspect the output above.'}
} finally { Pop-Location }
