# Invoice to Stock: installer for Windows 10 and 11. It needs Docker Desktop and nothing else.
#
#   irm https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.ps1 | iex
#
# To pass options, save the script first, or use the form below:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.ps1))) -Lan
#   .\install.ps1 -Domain stock.example.com
#
# Options:
#   -Lan              let phones and other computers on the same network connect (plain http; trusted networks only)
#   -Domain NAME      serve https://NAME with a certificate that renews by itself (NAME must already point here)
#   -Dir FOLDER       where to keep the files (default: %USERPROFILE%\invoice-to-stock)
  -Port NUMBER      the port to open in the browser (default: 3000)
#   -Port NUMBER      the port to open in the browser (default: 3000)
#   -Version TAG      install a specific release instead of the latest
#   -NoStart          set everything up but do not start it
#   -Help             show this text
#
# Running it again updates the installation and keeps your data and settings.
# Everything it does is visible below: it writes a few files into one folder and runs "docker compose" there.

# The whole installer is one function that is called on the last line, so a download that stops halfway runs nothing.
function Install-InvoiceToStock {
    param([string[]]$Arguments = @(), [string]$ScriptRoot = '')

    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'   # the progress bar makes downloads in Windows PowerShell very slow
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

    function Say($Text = '') { Write-Host $Text }
    function Step($Text) { Write-Host '==> ' -NoNewline -ForegroundColor Cyan; Write-Host $Text -ForegroundColor White }
    function Ok($Text) { Write-Host '+ ' -NoNewline -ForegroundColor Green; Write-Host $Text }
    function Warn($Text) { Write-Host "! $Text" -ForegroundColor Yellow }
    function Stop-Install($Text) { throw [System.InvalidOperationException]::new($Text) }

    # Runs docker and returns its exit code. Output goes to the window, or is thrown away with -Quiet.
    # (A native program that writes progress to stderr must not be treated as a failure by PowerShell.)
    function Invoke-Docker {
        param([string[]]$DockerArgs, [switch]$Quiet)
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            if ($Quiet) { & docker @DockerArgs *> $null } else { & docker @DockerArgs | Out-Host }
            return $LASTEXITCODE
        }
        finally { $ErrorActionPreference = $previous }
    }
    # Runs docker and returns what it printed, as text.
    function Get-DockerText {
        param([string[]]$DockerArgs)
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try { return ((& docker @DockerArgs 2>$null | Out-String)) }
        finally { $ErrorActionPreference = $previous }
    }

    function Write-Utf8 {   # UTF-8 without a byte-order mark, and Unix line endings, which Docker Compose reads best
        param([string]$Path, [string]$Text)
        [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
    }

    try {
        # ---- Options ---------------------------------------------------------------------------------------------
        $repo = if ($env:ITS_REPO) { $env:ITS_REPO } else { 'YOUR_USERNAME/invoice-to-stock' }
        $ref = if ($env:ITS_REF) { $env:ITS_REF } else { 'main' }
        $image = $env:ITS_IMAGE
        $dir = if ($env:ITS_DIR) { $env:ITS_DIR } else { Join-Path $HOME 'invoice-to-stock' }
        $version = if ($env:ITS_VERSION) { $env:ITS_VERSION } else { 'latest' }
        $sourceDir = $env:ITS_SOURCE
        $domain = ''
        $portOption = ''
        $lan = $false
        $start = $true

        # Accepts -Lan and --lan alike, so the same words work in both installers.
        $i = 0
        while ($i -lt $Arguments.Count) {
            $name = ([string]$Arguments[$i]).TrimStart('-').ToLowerInvariant()
            $hasValue = ($i + 1) -lt $Arguments.Count
            switch ($name) {
                'lan' { $lan = $true }
                'nostart' { $start = $false }
                'no-start' { $start = $false }
                'help' { Show-Help; return }
                'h' { Show-Help; return }
                'domain' { if (-not $hasValue) { Stop-Install 'Domain needs a name, for example -Domain stock.example.com' }; $i++; $domain = [string]$Arguments[$i] }
                'dir' { if (-not $hasValue) { Stop-Install 'Dir needs a folder' }; $i++; $dir = [string]$Arguments[$i] }
                'port' { if (-not $hasValue) { Stop-Install 'Port needs a number, for example -Port 8080' }; $i++; $portOption = [string]$Arguments[$i] }
                'version' { if (-not $hasValue) { Stop-Install 'Version needs a release, for example -Version 1.0.0' }; $i++; $version = [string]$Arguments[$i] }
                default { Stop-Install "Unknown option: $($Arguments[$i]) (use -Help to see them)" }
            }
            $i++
        }

        if ($domain) {
            if ($lan) { Stop-Install 'Choose one: -Lan (a private network) or -Domain (the internet).' }
            if ($domain -notmatch '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$' -or $domain -notmatch '\.') {
                Stop-Install "'$domain' is not a valid domain name. Use a full name like stock.example.com, without https:// or a path."
            }
        }
        if ($portOption -and (($portOption -notmatch '^[0-9]+$') -or [int]$portOption -lt 1 -or [int]$portOption -gt 65535)) { Stop-Install "'$portOption' is not a port number (1 to 65535)." }
        if ($version -notmatch '^[A-Za-z0-9._-]+$') { Stop-Install "'$version' is not a valid version." }
        $tag = $version -replace '^v', ''
        if ($version -ne 'latest') { $ref = "v$tag" }
        if (-not $image) { $image = "ghcr.io/$($repo.ToLowerInvariant()):$tag" }

        # ---- Checks ----------------------------------------------------------------------------------------------
        Step 'Checking Docker'
        if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
            Say 'Docker is not installed. Install Docker Desktop first, then run this command again:'
            Say '  https://www.docker.com/products/docker-desktop/'
            Say '  (or, in a terminal:  winget install -e --id Docker.DockerDesktop )'
            return
        }
        if ((Invoke-Docker -DockerArgs @('compose', 'version') -Quiet) -ne 0) {
            Stop-Install 'Docker is installed but not its Compose plugin. Update Docker Desktop and try again.'
        }
        if ((Invoke-Docker -DockerArgs @('info') -Quiet) -ne 0) {
            Stop-Install 'Docker is not running. Open Docker Desktop, wait until it says it is running, then try again.'
        }
        Ok 'Docker is ready'

        # ---- Files -----------------------------------------------------------------------------------------------
        Step "Setting up $dir"
        New-Item -ItemType Directory -Force -Path (Join-Path $dir 'deploy'), (Join-Path $dir 'backups') | Out-Null

        # Use the files next to this script when it was run from a copy of the project; otherwise download them.
        if (-not $sourceDir -and $ScriptRoot -and (Test-Path (Join-Path $ScriptRoot 'docker-compose.yml')) -and (Test-Path (Join-Path $ScriptRoot 'deploy/backup.sh'))) {
            $sourceDir = $ScriptRoot
        }
        $files = @('docker-compose.yml', 'deploy/Caddyfile', 'deploy/backup.sh', 'deploy/restore.sh')
        foreach ($file in $files) {
            $target = Join-Path $dir $file
            $partial = "$target.part"
            if ($sourceDir) {
                Copy-Item -LiteralPath (Join-Path $sourceDir $file) -Destination $partial -Force
            }
            else {
                try { Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/$repo/$ref/$file" -OutFile $partial }
                catch {
                    Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue
                    Stop-Install "Could not download $file from GitHub (is '$repo' at '$ref' correct, and are you online?)"
                }
            }
            Move-Item -LiteralPath $partial -Destination $target -Force
        }
        Ok 'Files are in place'

        # ---- Settings (.env) -------------------------------------------------------------------------------------
        $envFile = Join-Path $dir '.env'
        function Get-Setting([string]$Key) {
            if (-not (Test-Path $envFile)) { return '' }
            $line = [System.IO.File]::ReadAllLines($envFile) | Where-Object { $_ -like "$Key=*" } | Select-Object -Last 1
            if ($line) { return $line.Substring($Key.Length + 1) }
            return ''
        }
        # Sets KEY=value in the .env file, adding the line when it is missing. Everything else in the file is kept.
        function Set-Setting([string]$Key, [string]$Value) {
            $lines = New-Object System.Collections.Generic.List[string]
            $found = $false
            foreach ($line in [System.IO.File]::ReadAllLines($envFile)) {
                if ($line -like "$Key=*") { $lines.Add("$Key=$Value"); $found = $true } else { $lines.Add($line) }
            }
            if (-not $found) { $lines.Add("$Key=$Value") }
            Write-Utf8 $envFile (($lines -join "`n") + "`n")
        }
        function New-Password {
            $bytes = New-Object byte[] 24
            $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
            try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
            return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
        }

        $fresh = -not (Test-Path $envFile)
        if ($fresh) {
            Write-Utf8 $envFile ("# Settings for Invoice to Stock, created by install.ps1. You can edit this file; then run `"docker compose up -d`" here.`n" +
                "# Every available setting is explained in docs/self-hosting.md.`n" +
                "POSTGRES_PASSWORD=$(New-Password)`n")
            Ok 'Created a settings file with a generated database password'
        }
        else {
            Ok 'Keeping your existing settings'
        }
        Set-Setting 'APP_IMAGE' $image

        if ($portOption) { Set-Setting 'APP_PORT' $portOption }

        if ($domain) {
            Set-Setting 'BIND_ADDRESS' '127.0.0.1'
            Set-Setting 'SITE_ADDRESS' $domain
            Set-Setting 'PUBLIC_URL' "https://$domain"
            Set-Setting 'TRUST_PROXY' 'true'
            Set-Setting 'COMPOSE_PROFILES' 'https'
            Set-Setting 'LAN_URL' ''
            Ok "HTTPS is on for $domain"
        }
        elseif ($lan) {
            Set-Setting 'BIND_ADDRESS' '0.0.0.0'
            Set-Setting 'COMPOSE_PROFILES' ''
            Set-Setting 'PUBLIC_URL' ''
            Set-Setting 'TRUST_PROXY' 'false'
            $ip = ''
            try {
                $config = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
                if ($config) { $ip = [string]$config.IPv4Address[0].IPAddress }
            }
            catch { $ip = '' }
            $lanPort = Get-Setting 'APP_PORT'
            if (-not $lanPort) { $lanPort = '3000' }
            if ($ip) { Set-Setting 'LAN_URL' "http://${ip}:$lanPort" }
            else {
                Set-Setting 'LAN_URL' ''
                Warn "Could not work out this computer's address on the network. Phones can still connect; Settings shows what to type."
            }
            Ok 'Phones and computers on the same network can connect'
        }
        elseif ($fresh) {
            Set-Setting 'BIND_ADDRESS' '127.0.0.1'
        }

        # What the settings say now (also right when this is an update that was given no options).
        $port = Get-Setting 'APP_PORT'
        if (-not $port) { $port = '3000' }
        $domain = ''
        if ((Get-Setting 'COMPOSE_PROFILES').Split(',') -contains 'https') { $domain = Get-Setting 'SITE_ADDRESS' }
        $lanMode = (-not $domain) -and ((Get-Setting 'BIND_ADDRESS') -eq '0.0.0.0')
        $lanAddress = if ($lanMode) { Get-Setting 'LAN_URL' } else { '' }

        if (-not $start) {
            Say ''
            Say "Everything is set up in $dir. Start it with:  cd `"$dir`"; docker compose up -d"
            return
        }

        # ---- Start -----------------------------------------------------------------------------------------------
        Push-Location $dir
        try {
            # An update replaces the app, so save the data first.
            $running = Get-DockerText -DockerArgs @('compose', 'ps', '--status', 'running', '--services')
            if (($running -split "\r?\n") -contains 'db') {
                Step 'Saving a backup before updating'
                if ((Invoke-Docker -DockerArgs @('compose', 'run', '--rm', '-T', 'backup')) -ne 0) {
                    Warn 'The backup did not work. Your data is untouched; continuing with the update.'
                }
            }

            if (-not $env:ITS_NO_PULL) {
                Step 'Downloading the app (a minute or two the first time)'
                if ((Invoke-Docker -DockerArgs @('compose', 'pull', '--quiet')) -ne 0) {
                    Stop-Install "Could not download the app image $image. Check your internet connection. If the project was just published, make sure its package is public."
                }
            }

            Step 'Starting'
            if ((Invoke-Docker -DockerArgs @('compose', 'up', '-d', '--remove-orphans')) -ne 0) {
                Stop-Install "Docker could not start it. The message above says why; a common reason is that port $port (or 80 and 443 with -Domain) is already used by another program."
            }

            Step 'Waiting for it to be ready'
            $ready = $false
            for ($attempt = 0; $attempt -lt 60; $attempt++) {
                try {
                    $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 3
                    if ($response.StatusCode -eq 200) { $ready = $true; break }
                }
                catch { }
                Start-Sleep -Seconds 2
            }
            if (-not $ready) {
                Invoke-Docker -DockerArgs @('compose', 'logs', '--tail', '30', 'app') | Out-Null
                Stop-Install "The app did not start within two minutes. The last log lines are above; 'docker compose logs app' shows more."
            }
            Ok 'It is running'

            # The first-run code is printed in the app's log, and only exists until the first account is created.
            $code = ''
            for ($attempt = 0; $attempt -lt 5 -and -not $code; $attempt++) {
                $found = [regex]::Matches((Get-DockerText -DockerArgs @('compose', 'logs', 'app')), '[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}')
                if ($found.Count -gt 0) { $code = $found[$found.Count - 1].Value } else { Start-Sleep -Seconds 1 }
            }
        }
        finally { Pop-Location }

        # ---- Result ----------------------------------------------------------------------------------------------
        Say ''
        Write-Host 'Invoice to Stock is ready.' -ForegroundColor Green
        Say ''
        if ($domain) {
            Say "  Open:   https://$domain"
            Say '          (the first visit can take a minute while the certificate is issued)'
        }
        else {
            Say "  Open:   http://localhost:$port"
            if ($lanAddress) { Say "  Phones: $lanAddress  (same wifi; Settings > Connect your phone shows a QR code)" }
            elseif ($lanMode) { Say '  Phones: Settings > Connect your phone shows the address to type' }
        }
        if ($code) { Say "  Setup code: $code  (asked once, on the first visit, to create your account)" }
        else { Say '  Sign in with your account. (No setup code: an account already exists.)' }
        Say ''
        Say "  Files:   $dir"
        Say "  Backup:  cd `"$dir`"; docker compose run --rm backup"
        Say '  Update:  run the install command again'
        Say "  Stop:    cd `"$dir`"; docker compose stop"
        Say ''
        if ($lanMode) {
            Warn "If Windows asks whether to let Docker through the firewall, choose 'Private networks'."
            Warn "On a plain-http network address the phone's live scanner is switched off by the browser; 'Take a photo' still works."
            Warn 'Only use -Lan on a network you trust. For use away from the shop, install with -Domain instead.'
        }
    }
    catch [System.InvalidOperationException] {
        Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
        $global:LASTEXITCODE = 1
    }
}

function Show-Help {
    Write-Host @'
Invoice to Stock installer (Windows). Needs Docker Desktop.

  irm https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.ps1 | iex
  & ([scriptblock]::Create((irm https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.ps1))) -Lan

Options:
  -Lan              let phones and other computers on the same network connect (plain http; trusted networks only)
  -Domain NAME      serve https://NAME with a certificate that renews by itself (NAME must already point here)
  -Dir FOLDER       where to keep the files (default: %USERPROFILE%\invoice-to-stock)
  -Version TAG      install a specific release instead of the latest
  -NoStart          set everything up but do not start it
  -Help             show this text

Running it again updates the installation and keeps your data and settings.
'@
}

Install-InvoiceToStock -Arguments $args -ScriptRoot $PSScriptRoot
