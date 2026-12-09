# Saves the GitHub token publish-to-site.ps1 uses to ask the site to rebuild, encrypted so only this Windows account can read it.
#   powershell -ExecutionPolicy Bypass -File deploy\host\set-dispatch-token.ps1          (or -Remove)
param([switch]$Remove)
$ErrorActionPreference = "Stop"

$repo = "thomasedisonpapers/thomasedisonpapers.github.io"
$path = Join-Path $HOME "edison-site\github-dispatch.token"
if ($Remove) {
    Remove-Item -LiteralPath $path -ErrorAction SilentlyContinue
    Write-Host "Removed. The site now rebuilds only on its own schedule."
    exit 0
}

$secure = Read-Host "Paste the fine-grained GitHub token for $repo (Contents: Read and write)" -AsSecureString
if ($secure.Length -eq 0) { throw "No token entered; nothing was saved." }
$token = (New-Object System.Net.NetworkCredential("", $secure)).Password
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$headers = @{ Authorization = "Bearer $token"; Accept = "application/vnd.github+json"; "User-Agent" = "edison-site-publish" }
try { $info = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo" -Headers $headers -TimeoutSec 30 }
catch { throw "GitHub refused the token ($($_.Exception.Message)); nothing was saved." }
# Sending a repository_dispatch needs write access to the repository's contents.
if (-not $info.permissions.push) { throw "The token can read $repo but not write to it; give it Contents: Read and write. Nothing was saved." }

New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null
$secure | ConvertFrom-SecureString | Set-Content -LiteralPath $path -Encoding ASCII
Write-Host "Saved. The next publish that changes the dataset asks the site to rebuild." -ForegroundColor Green
