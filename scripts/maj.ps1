# MAJ : ferme l'application si elle est ouverte, reconstruit le .exe (installateur + version dézippée), puis relance l'app.
# Utilisation : powershell -ExecutionPolicy Bypass -File scripts\maj.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$unpacked = Join-Path $root 'dist\win-unpacked'
$exe = Join-Path $unpacked 'Réception Hôtel.exe'
$devElectron = Join-Path $root 'node_modules\electron'

# 1. Fermer l'app (version .exe ou version lancée avec « npm start »)
$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.Path -and ($_.Path.StartsWith($unpacked, 'OrdinalIgnoreCase') -or $_.Path.StartsWith($devElectron, 'OrdinalIgnoreCase'))
}
if ($procs) {
  Write-Host "Fermeture de l'application..."
  $procs | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }
  Start-Sleep -Seconds 2
  Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Path -and ($_.Path.StartsWith($unpacked, 'OrdinalIgnoreCase') -or $_.Path.StartsWith($devElectron, 'OrdinalIgnoreCase'))
  } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
} else {
  Write-Host "L'application n'était pas ouverte."
}

# 2. Reconstruire le .exe
Write-Host 'Construction du .exe...'
npm run dist
if ($LASTEXITCODE -ne 0) { throw "La construction a échoué (code $LASTEXITCODE)." }

# 3. Relancer l'app
if (-not (Test-Path $exe)) { throw "Introuvable : $exe" }
Write-Host 'Relance de l''application...'
Start-Process -FilePath $exe -WorkingDirectory $unpacked
Write-Host 'MAJ terminée.'
