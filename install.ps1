# Copies the skill into a Claude Code skills directory.
#   ./install.ps1                  -> ~/.claude/skills/rpgmaker-mz   (all projects)
#   ./install.ps1 C:\path\to\game  -> C:\path\to\game\.claude\skills\rpgmaker-mz
param([string]$Project = "")

$ErrorActionPreference = "Stop"
$source = Join-Path $PSScriptRoot "skills\rpgmaker-mz"
if ($Project -ne "") {
    $dest = Join-Path $Project ".claude\skills\rpgmaker-mz"
} else {
    $dest = Join-Path $HOME ".claude\skills\rpgmaker-mz"
}
New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
Copy-Item -Recurse $source $dest
Write-Host "Installed rpgmaker-mz skill to $dest"
Write-Host "CLI: node `"$dest\scripts\rmmz.mjs`" help"
