# Publie « DG-Dev Gestion » en un seul .exe autonome (sans .NET installé sur la machine cible).
#
#   Utilisation :  .\publish.ps1
#
# Résultat : bin\Release\net8.0-windows\win-x64\publish\SuiviTemps.exe (~150 Mo).
# Cet .exe fonctionne seul (double-clic). Les données restent dans %APPDATA%\SuiviTemps.

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

Write-Host "Nettoyage..." -ForegroundColor Cyan
dotnet clean -c Release | Out-Null

Write-Host "Publication (win-x64, autonome, fichier unique)..." -ForegroundColor Cyan
dotnet publish -c Release `
    -r win-x64 `
    --self-contained true `
    -p:PublishSingleFile=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:EnableCompressionInSingleFile=true `
    -p:DebugType=none `
    -p:DebugSymbols=false

$exe = Join-Path $PSScriptRoot 'bin\Release\net8.0-windows\win-x64\publish\SuiviTemps.exe'
if (Test-Path -LiteralPath $exe) {
    $mo = [math]::Round((Get-Item -LiteralPath $exe).Length / 1MB, 1)
    Write-Host ""
    Write-Host "OK -> $exe  ($mo Mo)" -ForegroundColor Green
    Write-Host "Double-clique cet .exe pour lancer l'appli, ou passe-le a installer.iss pour creer l'installeur." -ForegroundColor Green
} else {
    Write-Host "Echec : l'exe n'a pas ete trouve." -ForegroundColor Red
    exit 1
}
