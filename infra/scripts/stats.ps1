# B-Auth hosted stats from PowerShell. gcloud lives in WSL, so this runs infra/scripts/stats.sh there.
#   .\infra\scripts\stats.ps1            summary + sign-up list
#   .\infra\scripts\stats.ps1 -Brief     summary only (no emails)
# Set $env:BAUTH_WSL_DISTRO / $env:BAUTH_WSL_USER if gcloud is not in the default WSL distro / user.
param([switch]$Brief)
$distro = if ($env:BAUTH_WSL_DISTRO) { $env:BAUTH_WSL_DISTRO } else { "Ubuntu" }
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$wslRepo = (wsl -d $distro -e wslpath -a ($repo -replace '\\', '/')).Trim()
$arg = if ($Brief) { "--brief" } else { "" }
$cmd = "cd '$wslRepo' && bash infra/scripts/stats.sh $arg"
if ($env:BAUTH_WSL_USER) { wsl -d $distro -u $env:BAUTH_WSL_USER -e bash -ic $cmd } else { wsl -d $distro -e bash -ic $cmd }
