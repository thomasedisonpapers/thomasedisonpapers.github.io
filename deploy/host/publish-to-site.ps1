# Publishes every drafted and exported folder of the review platform to the public dataset, then uploads what changed.
# Run by the EdisonSitePublish task; it only reads the review platform's database, images and exports.
#   powershell -ExecutionPolicy Bypass -File deploy\host\publish-to-site.ps1
$ErrorActionPreference = "Stop"
# Windows PowerShell 5.1 may not offer TLS 1.2, which GitHub and Hugging Face require.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Pipeline = Join-Path $HOME "edison-pipeline"
# A worktree of edison-pipeline at the publisher's commit, so the review server's own checkout never changes.
$Publisher = Join-Path $HOME "edison-publisher"
$Archive = Join-Path $HOME "edison-archive"
$Work = Join-Path $HOME "edison-site"
$Dataset = Join-Path $Work "dataset"
$Folders = Join-Path $Work "folders.txt"
$SiteUrl = "https://thomasedisonpapers.github.io"
$SiteRepo = "thomasedisonpapers/thomasedisonpapers.github.io"
$DatasetRepo = "thomasedisonpapers/edison-papers"
$GitHubApi = "https://api.github.com"
# Saved by set-dispatch-token.ps1, encrypted so only this Windows account can read it.
$DispatchToken = Join-Path $Work "github-dispatch.token"
New-Item -ItemType Directory -Force (Join-Path $Work "logs") | Out-Null
$Log = Join-Path $Work ("logs\publish-" + (Get-Date -Format "yyyy-MM-dd") + ".log")

function Write-Log([string]$Text) { "$(Get-Date -Format s) $Text" | Add-Content -Path $Log -Encoding UTF8 }

# Keep argument boundaries for paths containing spaces and use the program's exit code to detect failure.
function Invoke-Step([string]$Name, [string]$Exe, [string[]]$Arguments, [int[]]$Warnings = @()) {
    Write-Log $Name
    if (-not (Test-Path -LiteralPath $Exe -PathType Leaf)) { throw "$Exe not found" }
    & {
        $ErrorActionPreference = "Continue"
        & $Exe @Arguments 2>&1
    } | ForEach-Object { $_.ToString() } | Add-Content -LiteralPath $Log -Encoding UTF8
    if ($Warnings -contains $LASTEXITCODE) { Write-Log "WARNING: $Name finished incomplete (exit code $LASTEXITCODE); see above"; return }
    if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE" }
}

# The dataset's current commit, or "" when Hugging Face cannot say.
function Get-DatasetRevision {
    try { return [string](Invoke-RestMethod -Uri "https://huggingface.co/api/datasets/$DatasetRepo" -TimeoutSec 30).sha }
    catch { Write-Log "could not read the dataset's revision: $($_.Exception.Message)"; return "" }
}

# Asks GitHub to rebuild the site now, because its schedule runs only about twice a day in practice.
function Request-SiteRebuild([string]$Before, [string]$After) {
    if (-not $After -or $After -eq $Before) { Write-Log "the dataset did not change; no site rebuild needed"; return }
    if (-not (Test-Path -LiteralPath $DispatchToken -PathType Leaf)) {
        Write-Log "no GitHub token saved (deploy\host\set-dispatch-token.ps1); the site's schedule will pick this up"
        return
    }
    try {
        $secure = (Get-Content -LiteralPath $DispatchToken -Raw).Trim() | ConvertTo-SecureString
        $token = (New-Object System.Net.NetworkCredential("", $secure)).Password
        $headers = @{ Authorization = "Bearer $token"; Accept = "application/vnd.github+json"; "User-Agent" = "edison-site-publish" }
        Invoke-RestMethod -Method Post -Uri "$GitHubApi/repos/$SiteRepo/dispatches" -Headers $headers -TimeoutSec 30 `
            -ContentType "application/json" -Body '{"event_type":"archive-published"}' | Out-Null
        Write-Log "asked the site to rebuild"
    } catch {
        Write-Log "WARNING: could not ask the site to rebuild, so its schedule will pick this up: $($_.Exception.Message)"
    }
}

# publish's code for "written, but some documents or PDFs left out", which must not hold back everything else.
$PublishIncomplete = 3

# One run at a time: the first publish of every folder takes far longer than the schedule's interval.
$lock = New-Object System.Threading.Mutex($false, "Global\EdisonSitePublish")
$acquired = $false
try {
    try { $acquired = $lock.WaitOne(0) }
    catch [System.Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Log "the previous run is still going; skipped"; exit 0 }
    Set-Location $Pipeline
    $python = Join-Path $Pipeline ".venv\Scripts\python.exe"
    $env:PYTHONPATH = Join-Path $Publisher "src"
    Invoke-Step "listing every folder with a draft" $python @("-m", "edison_pipeline.cli", "public-folders",
        "--db", "data/extraction.db", "--out", $Folders)
    Invoke-Step "publishing" $python @("-m", "edison_pipeline.cli", "publish", "--db", "data/extraction.db",
        "--bucket-uri", "file://./data/bucket", "--out", $Dataset, "--folders", $Folders,
        "--exports", "data/exports/new", "--site-url", $SiteUrl) @($PublishIncomplete)
    $preserveMissing = @()
    if ($LASTEXITCODE -eq $PublishIncomplete) { $preserveMissing = @("--preserve-missing-documents") }
    Invoke-Step "publishing account books and notebooks" $python @("-m", "edison_pipeline.cli", "publish-volumes", "--db", "data/extraction.db",
        "--bucket-uri", "file://./data/bucket", "--out", $Dataset)
    $env:PYTHONPATH = $null
    $archivePython = Join-Path $Archive ".venv\Scripts\python.exe"
    $embed = Join-Path $Archive "builder\embed.py"
    $store = Join-Path $Dataset "embeddings"
    $upload = Join-Path $Archive "builder\upload.py"
    $mirror = Join-Path $Archive "builder\mirror_scans.py"
    Invoke-Step "reconciling cached scans before upload" $archivePython @($mirror, "--dataset", $Dataset, "--prune-only")
    $revisionBefore = Get-DatasetRevision
    # Publish records independently if embedding fails so withdrawals never wait for the model.
    $uploadModel = "arctic-embed-s"
    $recordsUploaded = $false
    try {
        Invoke-Step "planning embeddings" $archivePython (@($embed, "plan", "--dataset", $Dataset, "--store", $store,
            "--model", "arctic-embed-s", "--scope", "transcribed", "--collections", "accounts,notebooks") + $preserveMissing)
        $todo = Join-Path $store "arctic-embed-s\todo"
        if (Test-Path -LiteralPath (Join-Path $todo "chunk-00001.jsonl") -PathType Leaf) {
            # A large backfill can outlast the publish interval, so make the records visible before encoding.
            Invoke-Step "uploading records before embedding backfill" $archivePython (@($upload, "--dataset", $Dataset,
                "--embedding-model", "none") + $preserveMissing)
            $recordsUploaded = $true
        }
        Invoke-Step "encoding new passages" $archivePython @($embed, "encode", "--store", $store, "--model", "arctic-embed-s",
            "--backend", "onnx", "--batch", "16")
        Invoke-Step "collecting embeddings" $archivePython @($embed, "collect", "--store", $store, "--model", "arctic-embed-s")
        Invoke-Step "finding related documents" $archivePython @($embed, "related", "--store", $store, "--model", "arctic-embed-s")
    } catch {
        Write-Log "embedding skipped this run: $_"
        $uploadModel = "none"
    }
    try {
        if (-not $recordsUploaded -or $uploadModel -ne "none") {
            Invoke-Step "uploading" $archivePython (@($upload, "--dataset", $Dataset, "--embedding-model", $uploadModel) + $preserveMissing)
        }
        Request-SiteRebuild $revisionBefore (Get-DatasetRevision)
    } finally {
        # Rebuild missing cache files even when the upload was refused because too many scans would be removed.
        try {
            Invoke-Step "mirroring account-book scans" $archivePython @($mirror, "--dataset", $Dataset,
                "--contact", "$SiteUrl/about.html", "--minutes", "8")
        } catch {
            Write-Log "mirroring skipped this run: $_"
        }
    }
    Write-Log "done"
} catch {
    Write-Log "FAILED: $_"
    exit 1
} finally {
    if ($acquired) { $lock.ReleaseMutex() }
    $lock.Dispose()
}
