<#
    deploy.ps1 - install or update the Oversight Blogs API on the Oversight server.

    Run through DEPLOY-Oversight-Blogs-API-<date>.bat (which unpacks the zip and
    asks for Administrator rights). Safe to run again: every step checks what is
    already there.

    What it does:
      1. Checks IIS, the ASP.NET Core Module and the .NET 6 runtime
      2. Creates the IIS app pool  'OversightBlogsApi'  (No Managed Code)
      3. Creates the SQL Server database  'oversight-blogs'  on localhost\MSSQLSERVER01
         and lets the app pool read/write it (it cannot change the schema)
      4. Backs up the current app folder, then copies the new files
         (appsettings.Production.json and uploaded images are never touched)
      5. First install only: writes appsettings.Production.json with a new random
         sign-in key, and asks for the GitHub token used to refresh the website
      6. Creates/updates the database tables (migrations)
      7. First install only: creates the dashboard admin account and shows its password ONCE
      8. Creates the IIS site 'Oversight-Blogs-API'
            http://api.oversight-sa.com   (port 80, for the domain + HTTPS certificate)
            http://<server>:8090          (for testing by IP)
      9. Starts it and checks /health. If the check fails it restores the backup.

    The Inspectex database and the Inspectex IIS sites are NOT touched.

    Switches:
      -Rollback             put back the most recent backup
      -ResetAdminPassword   give an admin account a new password (prints it once)
      -SetGitHubToken       replace the GitHub token in appsettings.Production.json
#>
param(
    [string]$SourceDir   = (Join-Path $PSScriptRoot "files"),
    [string]$SqlInstance = "localhost\MSSQLSERVER01",
    [string]$Database    = "oversight-blogs",
    [string]$AppPath     = "C:\inetpub\Oversight\BlogsApi",
    [string]$DataPath    = "C:\inetpub\Oversight\BlogsApi-data",
    [string]$BackupRoot  = "C:\inetpub\Oversight\_backups",
    [string]$SiteName    = "Oversight-Blogs-API",
    [string]$PoolName    = "OversightBlogsApi",
    [string]$HostName    = "api.oversight-sa.com",
    [int]   $TestPort    = 8090,
    [string]$AdminEmail  = "",
    [switch]$Rollback,
    [switch]$ResetAdminPassword,
    [switch]$SetGitHubToken
)

# "Continue": in Windows PowerShell 5.1, "Stop" turns any text a native tool
# (appcmd, icacls, robocopy) writes to stderr into a fatal error. Every step that
# matters is checked explicitly instead.
$ErrorActionPreference = "Continue"
$appcmd = Join-Path $env:windir "System32\inetsrv\appcmd.exe"
$dotnet = Join-Path $env:ProgramFiles "dotnet\dotnet.exe"
$dll    = Join-Path $AppPath "Oversight.Blogs.Api.dll"
$prodSettings = Join-Path $AppPath "appsettings.Production.json"
$poolIdentity = "IIS AppPool\$PoolName"

function Say ($m, $c = "Gray") { Write-Host $m -ForegroundColor $c }
function Ok  ($m) { Write-Host "  [OK] $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Die ($m) { Write-Host "  [X]  $m" -ForegroundColor Red; try { Stop-Transcript | Out-Null } catch {}; exit 1 }

$log = Join-Path ([Environment]::GetFolderPath("Desktop")) ("oversight-blogs-api-log-{0:yyyy-MM-dd_HH-mm-ss}.txt" -f (Get-Date))
try { Start-Transcript -Path $log | Out-Null } catch {}

Say "==================================================================" Cyan
Say "  OVERSIGHT BLOGS API - deploy" Cyan
Say "==================================================================" Cyan

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Die "Please run as Administrator." }
if (-not (Test-Path $appcmd)) { Die "appcmd.exe not found - IIS does not appear to be installed." }

# ------------------------------------------------------------------ helpers

function Invoke-Sql([string]$db, [string]$sql) {
    $cs = "Server=$SqlInstance;Database=$db;Integrated Security=SSPI;Encrypt=False;TrustServerCertificate=True;Connect Timeout=20"
    $conn = New-Object System.Data.SqlClient.SqlConnection $cs
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandText = $sql
        $cmd.CommandTimeout = 120
        [void]$cmd.ExecuteNonQuery()
    } finally { $conn.Dispose() }
}

function New-RandomString([int]$length, [string]$alphabet) {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] $length
    $rng.GetBytes($bytes)
    -join ($bytes | ForEach-Object { $alphabet[$_ % $alphabet.Length] })
}

function New-Password { New-RandomString 16 "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789" }

function Invoke-App([string[]]$arguments, [hashtable]$envVars = @{}) {
    $env:ASPNETCORE_ENVIRONMENT = "Production"
    foreach ($k in $envVars.Keys) { Set-Item -Path "env:$k" -Value $envVars[$k] }
    Push-Location $AppPath
    try {
        & $dotnet $dll @arguments | Out-Host
        return $LASTEXITCODE
    } finally {
        Pop-Location
        foreach ($k in $envVars.Keys) { Remove-Item -Path "env:$k" -ErrorAction SilentlyContinue }
    }
}

# Printed straight to the console so the password never lands in the log file.
function Show-Secret([string]$title, [string]$line1, [string]$line2) {
    [Console]::ForegroundColor = "Yellow"
    [Console]::WriteLine("")
    [Console]::WriteLine("  ================================================================")
    [Console]::WriteLine("   $title")
    [Console]::WriteLine("   $line1")
    [Console]::WriteLine("   $line2")
    [Console]::WriteLine("   WRITE IT DOWN NOW - it is not saved anywhere and not shown again.")
    [Console]::WriteLine("   Change it after signing in: Dashboard -> Settings.")
    [Console]::WriteLine("  ================================================================")
    [Console]::WriteLine("")
    [Console]::ResetColor()
}

function Read-Secret([string]$prompt) {
    $secure = Read-Host -Prompt $prompt -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Set-GitHubToken([string]$token) {
    $json = Get-Content $prodSettings -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    if (-not $json.GitHub) { $json | Add-Member -NotePropertyName GitHub -NotePropertyValue ([pscustomobject]@{ Token = "" }) }
    $json.GitHub.Token = $token
    $json | ConvertTo-Json -Depth 10 | Set-Content -Path $prodSettings -Encoding UTF8 -ErrorAction Stop
}

function Test-Health {
    for ($i = 0; $i -lt 15; $i++) {
        try {
            $r = Invoke-WebRequest -Uri "http://localhost:$TestPort/health" -UseBasicParsing -TimeoutSec 10
            if ($r.StatusCode -eq 200) { return $true }
        } catch { Start-Sleep -Seconds 2 }
    }
    return $false
}

function Stop-Pool  { & $appcmd stop  apppool /apppool.name:"$PoolName" 2>$null | Out-Null; Start-Sleep -Seconds 2 }
function Start-Pool { & $appcmd start apppool /apppool.name:"$PoolName" 2>$null | Out-Null; & $appcmd start site /site.name:"$SiteName" 2>$null | Out-Null }

function Restore-Backup([string]$from) {
    Say "`nRestoring $from ..." Yellow
    Stop-Pool
    & robocopy $from $AppPath /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    Start-Pool
}

# ------------------------------------------------------------ rollback mode

if ($Rollback) {
    $latest = Get-ChildItem $BackupRoot -Directory -Filter "BlogsApi-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) { Die "No backup found in $BackupRoot." }
    Restore-Backup $latest.FullName
    if (Test-Health) { Ok "Rolled back to $($latest.Name) and the API answers." } else { Warn "Rolled back to $($latest.Name), but /health does not answer yet." }
    try { Stop-Transcript | Out-Null } catch {}
    exit 0
}

# ------------------------------------------------------ admin-password mode

if ($ResetAdminPassword) {
    if (-not (Test-Path $dll)) { Die "The API is not installed yet. Run the normal deploy first." }
    if (-not $AdminEmail) { $AdminEmail = Read-Host "Email of the dashboard account to reset" }
    $pw = New-Password
    if ((Invoke-App @("create-admin", $AdminEmail) @{ OVERSIGHT_ADMIN_PASSWORD = $pw }) -ne 0) { Die "Could not set the password." }
    Show-Secret "New dashboard password" "Email   : $AdminEmail" "Password: $pw"
    try { Stop-Transcript | Out-Null } catch {}
    exit 0
}

if ($SetGitHubToken) {
    if (-not (Test-Path $prodSettings)) { Die "The API is not installed yet. Run the normal deploy first." }
    Set-GitHubToken (Read-Secret "Paste the GitHub token (input is hidden)")
    Stop-Pool; Start-Pool
    Ok "GitHub token saved and the API restarted."
    try { Stop-Transcript | Out-Null } catch {}
    exit 0
}

# ------------------------------------------------------------------ checks

Say "`n1) Checking the server"
if (-not (Test-Path (Join-Path $SourceDir "Oversight.Blogs.Api.dll"))) { Die "Oversight.Blogs.Api.dll not found in $SourceDir - unexpected package layout." }
if (& $appcmd list module /name:AspNetCoreModuleV2 2>$null) { Ok "ASP.NET Core Module v2 is registered" }
else { Die "ASP.NET Core Module v2 is missing. Install the .NET 6 Hosting Bundle, then run this again." }
if (-not (Test-Path $dotnet)) { Die "dotnet.exe not found at $dotnet. Install the .NET 6 Hosting Bundle." }
$runtimes = & $dotnet --list-runtimes
if (-not ($runtimes -match "Microsoft\.AspNetCore\.App 6\.")) { Die "ASP.NET Core 6 runtime not found. Install the .NET 6 Hosting Bundle." }
Ok "ASP.NET Core 6 runtime found"

if (-not (& $appcmd list site /name:"$SiteName" 2>$null)) {
    $sites = & $appcmd list site
    $clash = $sites | Where-Object { $_ -match ":$($TestPort):" -or $_ -match ":80:$([regex]::Escape($HostName))[,)]" }
    if ($clash) { Die "Another IIS site already uses port $TestPort or host $($HostName):`n       $($clash -join "`n       ")`n       Run again with -TestPort <free port>." }
    Ok "Port $TestPort and host $HostName are free in IIS"
}

# ---------------------------------------------------------------- app pool

Say "`n2) IIS app pool"
$isNewPool = -not (& $appcmd list apppool /name:"$PoolName" 2>$null)
if ($isNewPool) { & $appcmd add apppool /name:"$PoolName" | Out-Null; Ok "Created app pool '$PoolName'" }
else { Ok "App pool '$PoolName' exists" }
& $appcmd set apppool /apppool.name:"$PoolName" /managedRuntimeVersion:"" | Out-Null
& $appcmd set apppool /apppool.name:"$PoolName" /startMode:AlwaysRunning | Out-Null

# ---------------------------------------------------------------- database

Say "`n3) Database '$Database' on $SqlInstance"
try {
    Invoke-Sql "master" "IF DB_ID(N'$Database') IS NULL CREATE DATABASE [$Database];"
    Ok "Database is there"
    Invoke-Sql "master" "IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'$poolIdentity') CREATE LOGIN [$poolIdentity] FROM WINDOWS;"
    Invoke-Sql $Database @"
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$poolIdentity') CREATE USER [$poolIdentity] FOR LOGIN [$poolIdentity];
ALTER ROLE db_datareader ADD MEMBER [$poolIdentity];
ALTER ROLE db_datawriter ADD MEMBER [$poolIdentity];
"@
    Ok "App pool can read and write '$Database'"
} catch {
    Die "SQL Server step failed: $($_.Exception.Message)`n       Make sure this Windows account is a SQL Server administrator on $SqlInstance (or pass -SqlInstance)."
}

# ------------------------------------------------------------ backup + copy

Say "`n4) Copying the new version"
$backup = $null
if (Test-Path $dll) {
    $backup = Join-Path $BackupRoot ("BlogsApi-{0:yyyy-MM-dd_HH-mm-ss}" -f (Get-Date))
    New-Item -ItemType Directory -Path $backup -Force -ErrorAction Stop | Out-Null
    # Backups hold appsettings.Production.json (sign-in key, GitHub token):
    # Administrators and SYSTEM only. SIDs, so it works on any Windows language.
    & icacls "$BackupRoot" /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" /T /Q | Out-Null
    & robocopy $AppPath $backup /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    Ok "Backed up the current version to $backup"
}
if (-not $isNewPool) { Stop-Pool }
New-Item -ItemType Directory -Path $AppPath -Force -ErrorAction Stop | Out-Null
& robocopy $SourceDir $AppPath /MIR /XF appsettings.Production.json /XD logs /R:3 /W:3 /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { if ($backup) { Restore-Backup $backup }; Die "Copy failed (robocopy code $LASTEXITCODE)." }
Ok "Files copied to $AppPath"

$uploads = Join-Path $DataPath "uploads"
New-Item -ItemType Directory -Path $uploads -Force -ErrorAction Stop | Out-Null
& icacls "$AppPath" /grant "$($poolIdentity):(OI)(CI)RX" /T /Q | Out-Null
& icacls "$DataPath" /grant "$($poolIdentity):(OI)(CI)M" /T /Q | Out-Null
Ok "Permissions set (uploads go to $uploads)"

# ---------------------------------------------------------------- settings

Say "`n5) Settings"
if (Test-Path $prodSettings) {
    Ok "Keeping the existing appsettings.Production.json"
} else {
    $key = New-RandomString 64 "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
    $settings = [ordered]@{
        ConnectionStrings = [ordered]@{
            BlogsConnection = "Server=$SqlInstance;Database=$Database;Integrated Security=true;MultipleActiveResultSets=true;TrustServerCertificate=True"
        }
        Jwt     = [ordered]@{ SecurityKey = $key }
        Uploads = [ordered]@{ Path = $uploads; PublicBaseUrl = "https://$HostName" }
        Cors    = [ordered]@{ AllowedOrigins = @("https://oversight-sa.com", "https://www.oversight-sa.com") }
        GitHub  = [ordered]@{ Token = "" }
    }
    $settings | ConvertTo-Json -Depth 10 | Set-Content -Path $prodSettings -Encoding UTF8 -ErrorAction Stop
    Ok "Created appsettings.Production.json with a new random sign-in key"

    Say ""
    Say "  The API refreshes the website after every published post. For that it needs" Yellow
    Say "  a GitHub fine-grained token (see README.txt). Paste it now, or press Enter" Yellow
    Say "  to skip and add it later with:  DEPLOY-...bat -SetGitHubToken" Yellow
    $token = Read-Secret "GitHub token (input is hidden, Enter to skip)"
    if ($token) { Set-GitHubToken $token.Trim(); Ok "GitHub token saved" } else { Warn "Skipped - posts will save, but the website will not refresh by itself yet." }
}
# Secrets file: Administrators, SYSTEM and the app pool only.
& icacls "$prodSettings" /inheritance:r /grant:r "*S-1-5-32-544:F" "*S-1-5-18:F" "$($poolIdentity):R" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { Warn "Could not restrict access to appsettings.Production.json (icacls code $LASTEXITCODE)." }

# --------------------------------------------------------------- migrations

Say "`n6) Database tables"
if ((Invoke-App @("migrate")) -ne 0) { if ($backup) { Restore-Backup $backup }; Die "Database update failed - see the messages above." }

# ------------------------------------------------------------ admin account

Say "`n7) Dashboard account"
if ((Invoke-App @("has-admin")) -eq 0) {
    Ok "A dashboard account already exists"
} else {
    if (-not $AdminEmail) { $AdminEmail = Read-Host "Email for the first dashboard account (for example info@oversight-sa.com)" }
    if (-not $AdminEmail) { Die "An email is needed for the first dashboard account." }
    $pw = New-Password
    if ((Invoke-App @("create-admin", $AdminEmail, "Oversight") @{ OVERSIGHT_ADMIN_PASSWORD = $pw }) -ne 0) { Die "Could not create the dashboard account." }
    Show-Secret "Dashboard sign-in  (https://oversight-sa.com/admin/)" "Email   : $AdminEmail" "Password: $pw"
}

# --------------------------------------------------------------------- site

Say "`n8) IIS site"
if (& $appcmd list site /name:"$SiteName" 2>$null) {
    Ok "Site '$SiteName' exists"
} else {
    $out = & $appcmd add site /name:"$SiteName" /physicalPath:"$AppPath" /bindings:"http/*:80:$($HostName),http/*:$($TestPort):" 2>&1
    if ($LASTEXITCODE -ne 0) { Die "Could not create the IIS site: $out" }
    $out = & $appcmd set app /app.name:"$SiteName/" /applicationPool:"$PoolName" 2>&1
    if ($LASTEXITCODE -ne 0) { Die "Could not attach the site to app pool '$PoolName': $out" }
    Ok "Created site '$SiteName' (http://$HostName and port $TestPort)"
}
foreach ($port in @(80, 443, $TestPort)) {
    $fw = "Oversight Blogs API $port"
    if (-not (Get-NetFirewallRule -DisplayName $fw -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -DisplayName $fw -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow | Out-Null
    }
}
Ok "Firewall open for 80, 443 and $TestPort"

# -------------------------------------------------------------------- start

Say "`n9) Starting and checking"
Start-Pool
if (Test-Health) {
    Ok "http://localhost:$TestPort/health answers - database connected"
} else {
    if ($backup) { Restore-Backup $backup; Die "The new version did not start. The previous version was put back." }
    Die "The API did not start. Check the Windows Event Viewer (Application log) for 'IIS AspNetCore Module'."
}

$https = (& $appcmd list site /name:"$SiteName") -match "https/"
Say "`n==================================================================" Green
Say "  OVERSIGHT BLOGS API - DONE" Green
Say "==================================================================" Green
Say "  Test now     : http://37.224.22.17:$TestPort/health"
Say "  Live address : https://$HostName"
if (-not $https) {
    Say ""
    Say "  STILL TO DO (once): HTTPS for $HostName" Yellow
    Say "   1) In the domain's DNS, add an A record:  api  ->  37.224.22.17" Yellow
    Say "   2) Run win-acme on this server and pick site '$SiteName' (see README.txt)." Yellow
    Say "  The website and dashboard can only reach the API over HTTPS." Yellow
}
Say "  Deploy log   : $log"
Say "  API errors   : Event Viewer -> Windows Logs -> Application (source '.NET Runtime' / 'IIS AspNetCore Module V2')"
try { Stop-Transcript | Out-Null } catch {}
exit 0
