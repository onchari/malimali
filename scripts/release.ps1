param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^\d+\.\d+$')]
  [string]$ReleaseVersion,

  [Parameter(Mandatory = $true)]
  [ValidatePattern('^\d{4}\.\d{2}\.\d{2}\.\d+$')]
  [string]$CacheVersion
)

$root = Split-Path -Parent $PSScriptRoot
$databasePath = Join-Path $root 'core\database.js'
$indexPath = Join-Path $root 'index.html'
$swPath = Join-Path $root 'sw.js'
$versionPath = Join-Path $root 'version.json'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$assetVersion = $CacheVersion -replace '^(\d{4})\.(\d{2})\.(\d{2})\.(\d+)$', '$1$2$3.$4'

function Update-TextFile([string]$Path, [string]$Pattern, [string]$Replacement) {
  $text = [IO.File]::ReadAllText($Path)
  if (-not [regex]::IsMatch($text, $Pattern)) {
    throw "Expected version marker was not found in $Path"
  }
  $updated = [regex]::Replace($text, $Pattern, $Replacement, 1)
  [IO.File]::WriteAllText($Path, $updated, $utf8NoBom)
}

Update-TextFile $databasePath 'const APP_VERSION = "[^"]+";' "const APP_VERSION = `"$ReleaseVersion`";"
Update-TextFile $swPath 'const CACHE_VERSION = "[^"]+";' "const CACHE_VERSION = `"$CacheVersion`";"
Update-TextFile $indexPath '\?v=\d{8}\.\d+' "?v=$assetVersion"
Update-TextFile $swPath '\?v=\d{8}\.\d+' "?v=$assetVersion"
Update-TextFile $versionPath '("version"\s*:\s*)"[^"]+"' "`$1`"$ReleaseVersion`""

Write-Host "Release version updated to $ReleaseVersion"
Write-Host "Service-worker cache version updated to $CacheVersion"
