<#
    build-deploy.ps1 - build the Oversight Blogs API and package it for the server.

    Output (default C:\Users\ONE BY ONE\Desktop\anas\deploy):
        Oversight-Blogs-API-<date>.zip          deploy.ps1 + files\ (the published app)
        DEPLOY-Oversight-Blogs-API-<date>.bat   double-click on the server
        ROLLBACK-Oversight-Blogs-API-<date>.bat puts back the previous version
        README-Oversight-Blogs-API-<date>.txt   steps for the server

    Usage (from the repository root):
        powershell -ExecutionPolicy Bypass -File api\build-deploy.ps1
#>
param(
    [string]$OutDir = "C:\Users\ONE BY ONE\Desktop\anas\deploy",
    [string]$Date   = (Get-Date -Format "yyyy-MM-dd")
)
$ErrorActionPreference = "Stop"

$root    = $PSScriptRoot
$project = Join-Path $root "Oversight.Blogs.Api\Oversight.Blogs.Api.csproj"
$name    = "Oversight-Blogs-API-$Date"
$zipName = "$name.zip"
$stage   = Join-Path ([IO.Path]::GetTempPath()) "oversight-blogs-api-stage"

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path (Join-Path $stage "files") -Force | Out-Null

Write-Host "Publishing (Release, net6.0)..."
& dotnet publish $project -c Release -o (Join-Path $stage "files") --nologo -v q
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }

# Never ship machine-specific settings.
Get-ChildItem (Join-Path $stage "files") -Filter "appsettings.*.json" | Remove-Item -Force
Copy-Item (Join-Path $root "deploy\deploy.ps1") $stage

New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$zip = Join-Path $OutDir $zipName
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip
Remove-Item $stage -Recurse -Force

function Write-FromTemplate([string]$template, [string]$target, [hashtable]$values) {
    $text = Get-Content (Join-Path $root "deploy\$template") -Raw
    foreach ($k in $values.Keys) { $text = $text.Replace("{{$k}}", $values[$k]) }
    # .bat files must be plain ASCII with Windows line endings.
    $text = ($text -replace "`r?`n", "`r`n")
    [IO.File]::WriteAllText((Join-Path $OutDir $target), $text, [Text.Encoding]::ASCII)
}

$common = @{ DATE = $Date; ZIP = $zipName; NAME = $name }
Write-FromTemplate "DEPLOY.bat.template" "DEPLOY-$name.bat" ($common + @{ ACTION_TITLE = "deploy"; EXTRA_ARGS = "" })
Write-FromTemplate "DEPLOY.bat.template" "ROLLBACK-$name.bat" ($common + @{ ACTION_TITLE = "rollback"; EXTRA_ARGS = "-Rollback" })
Write-FromTemplate "README.txt.template" "README-$name.txt" $common

Write-Host ""
Write-Host "Done. Files in $OutDir :" -ForegroundColor Green
Get-ChildItem $OutDir -Filter "*$name*" | ForEach-Object { "  {0,-48} {1,10:N0} bytes" -f $_.Name, $_.Length }
