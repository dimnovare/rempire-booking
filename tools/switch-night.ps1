#!/usr/bin/env pwsh
<#
.SYNOPSIS
  The Altegio part of the switch night (docs/switch-night.md), in one command:
  convert the two exports, dry-run the import, import for real after a typed
  YES, optionally the reviews, and on a rehearsal take the import out again.

.DESCRIPTION
  Dim runs it in his own terminal from the repository's root. It asks for the
  production database's public address in a hidden prompt and keeps it in
  this process only: Claude never sees it, and it is gone when the script
  ends. The exports hold real clients: they stay in a folder outside the
  repository (the tools refuse a path inside it), and so do the reports
  this script writes next to them.

  The folder holds Altegio's two exports as Altegio names them («Клиенты*.xls»
  and «Отчет_по_записям*.xls»), or as clients.xls and visits.xls, and
  lengths.json: how long each coming visit is in Altegio, which the export
  does not say (import-altegio.mjs, --lengths; no client in it).

.EXAMPLE
  ./tools/switch-night.ps1 -ExportDir C:\…\Rempire\booking-night-2027-01-02 -Python C:\…\xlvenv\Scripts\python.exe -SslCaFile C:\…\railway-ca.pem

.EXAMPLE
  ./tools/switch-night.ps1 -ExportDir <folder> -Rehearsal     # import, check, then undo
#>
param(
  [Parameter(Mandatory)] [string] $ExportDir,
  # The first day whose visits come over, on the salon's clock.
  [string] $From = "2027-01-03",
  # A Python with xlrd 2 (python -m pip install xlrd==2.0.1).
  [string] $Python = "python",
  # The reviews file (scripts/import-reviews.ts), imported with whole names.
  [string] $Reviews = "",
  # Import, let the checks happen, then take the import out again.
  [switch] $Rehearsal,
  # Railway's CA certificate (PEM file): the connection is then verified.
  [string] $SslCaFile = "",
  # Only when the CA file is not at hand: encrypted but not verified.
  [switch] $SslNoVerify
)
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $repo
# node prints UTF-8: without this the Cyrillic of the reports comes out garbled, on the screen and in the files (29.12).
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Ask-Yes($question) {
  $a = Read-Host "$question Type YES to go on"
  if ($a -cne "YES") { throw "Stopped: «$a» is not YES. Nothing more was done." }
}

# 1. The folder and the files
$dir = (Resolve-Path $ExportDir).Path
if ($dir.StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) { throw "The export folder is inside the repository; move it outside: the repository is public." }
function Find-Export($patterns) {
  foreach ($p in $patterns) {
    $f = Get-ChildItem -LiteralPath $dir -File -Filter $p | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($f) { return $f.FullName }
  }
  return $null
}
$clientsXls = Find-Export @("clients.xls", "Клиенты*.xls")
$visitsXls = Find-Export @("visits.xls", "Отчет_по_записям*.xls", "Отчёт_по_записям*.xls")
if (-not $clientsXls) { throw "No clients export in $dir (clients.xls or «Клиенты*.xls»)." }
if (-not $visitsXls) { throw "No visits export in $dir (visits.xls or «Отчет_по_записям*.xls»)." }
$lengthsJson = Find-Export @("lengths.json")
$lengths = if ($lengthsJson) { @("--lengths", $lengthsJson) } else { @() }
Step "Files"
Write-Host "  clients: $(Split-Path $clientsXls -Leaf)"
Write-Host "  visits:  $(Split-Path $visitsXls -Leaf)"
if ($lengthsJson) { Write-Host "  lengths: $(Split-Path $lengthsJson -Leaf), written $((Get-Item -LiteralPath $lengthsJson).LastWriteTime.ToString('dd.MM HH:mm'))" }
else { Write-Host "  lengths: NO lengths.json. A visit made longer in Altegio will come in as long as its services are, and the rest of its time will be open for others." -ForegroundColor Yellow }
Write-Host "  visits from $From on"

# 2. Excel → rows
Step "Converting the exports"
& $Python -c "import xlrd" 2>$null
if ($LASTEXITCODE -ne 0) { throw "This Python has no xlrd: $Python -m pip install xlrd==2.0.1" }
$clientsJson = Join-Path $dir "clients.json"
$visitsJson = Join-Path $dir "visits.json"
& $Python -I tools/altegio-xls-to-json.py $clientsXls $clientsJson; if ($LASTEXITCODE -ne 0) { throw "Converting the clients failed." }
& $Python -I tools/altegio-xls-to-json.py $visitsXls $visitsJson; if ($LASTEXITCODE -ne 0) { throw "Converting the visits failed." }

# 3. The production database, for this process only
Step "Production database"
$url = Read-Host "Paste production's DATABASE_URL (Railway → Postgres → Connect → public URL); it is not shown" -MaskInput
if ($url -notmatch '^postgres(ql)?://') { throw "That does not look like a postgres:// address." }
$env:DATABASE_URL = $url
if ($SslCaFile) { $env:DATABASE_SSL_CA = Get-Content -Raw -LiteralPath $SslCaFile }
elseif ($SslNoVerify) { $env:DATABASE_SSL_NO_VERIFY = "1" }
else { throw "Give -SslCaFile <Railway CA .pem> (or, only if it is not at hand, -SslNoVerify)." }
$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
try {
  # 4. Dry run
  Step "Dry run (nothing is written)"
  $dry = Join-Path $dir "import-dryrun-$stamp.txt"
  node tools/import-altegio.mjs import --clients $clientsJson --visits $visitsJson @lengths --from $From --dry-run 2>&1 | Tee-Object -FilePath $dry
  if ($LASTEXITCODE -ne 0) { throw "The dry run stopped (report: $dry). Fix what it lists and run again." }
  Write-Host ""
  Write-Host "Check: clients read = Altegio's client count; visits imported ≈ Altegio's count from $From; unknown barbers and services = 0." -ForegroundColor Yellow
  Ask-Yes "Import for real?"

  # 5. The import
  Step "Import"
  $real = Join-Path $dir "import-$stamp.txt"
  node tools/import-altegio.mjs import --clients $clientsJson --visits $visitsJson @lengths --from $From 2>&1 | Tee-Object -FilePath $real
  if ($LASTEXITCODE -ne 0) { throw "The import stopped (report: $real). Look with: node tools/import-altegio.mjs undo --dry-run" }
  Write-Host ""
  Write-Host "Enter by hand in the admin what the report lists under «enter by hand» and «blocked time»." -ForegroundColor Yellow

  # 6. Reviews
  if ($Reviews) {
    Step "Reviews (whole names)"
    npm run import:reviews -- $Reviews --dry-run; if ($LASTEXITCODE -ne 0) { throw "The reviews dry run stopped." }
    Ask-Yes "Import the reviews?"
    npm run import:reviews -- $Reviews --no-mask; if ($LASTEXITCODE -ne 0) { throw "The reviews import stopped." }
  }

  # 7. Rehearsal: out again
  if ($Rehearsal) {
    Step "Rehearsal: check now, then the import comes out again"
    Write-Host "Compare the counts and 20 random visits with Altegio. Do it before the first imported visit is within the reminder lead (2 hours)." -ForegroundColor Yellow
    Ask-Yes "Take the import out again?"
    node tools/import-altegio.mjs undo --dry-run
    node tools/import-altegio.mjs undo --yes-remove-import
    if ($LASTEXITCODE -ne 0) { throw "undo refused; read its message." }
  }
  Step "Done. Reports are in $dir"
}
finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:DATABASE_SSL_NO_VERIFY -ErrorAction SilentlyContinue
  Remove-Item Env:DATABASE_SSL_CA -ErrorAction SilentlyContinue
}
