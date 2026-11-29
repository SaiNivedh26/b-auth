# Set (or add to) one account's cloud credits, from PowerShell. gcloud lives in WSL, so this runs grant-credits.sh there.
#   .\infra\scripts\grant-credits.ps1 someone@gmail.com 20      set the balance to 20
#   .\infra\scripts\grant-credits.ps1 someone@gmail.com +10     add 10
# Set $env:BAUTH_WSL_DISTRO / $env:BAUTH_WSL_USER if gcloud is not in the default WSL distro / user.
param([Parameter(Mandatory = $true)][string]$Account, [Parameter(Mandatory = $true)][string]$Credits)
if ($Account -notmatch '^[A-Za-z0-9@._+-]+$' -or $Credits -notmatch '^\+?\d{1,6}$') { Write-Error "usage: grant-credits.ps1 <email|uid> <20|+10>"; exit 2 }
$distro = if ($env:BAUTH_WSL_DISTRO) { $env:BAUTH_WSL_DISTRO } else { "Ubuntu" }
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$wslRepo = (wsl -d $distro -e wslpath -a ($repo -replace '\\', '/')).Trim()
$cmd = "cd '$wslRepo' && bash infra/scripts/grant-credits.sh '$Account' '$Credits'"
if ($env:BAUTH_WSL_USER) { wsl -d $distro -u $env:BAUTH_WSL_USER -e bash -ic $cmd } else { wsl -d $distro -e bash -ic $cmd }
