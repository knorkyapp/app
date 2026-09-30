#!/usr/bin/env pwsh
# Runs the two-device sync test (src-tauri/tests/sync_two_devices.rs) against
# the running compose stack, and always puts the stack back as it was.
#
#   pwsh scripts/e2e-sync.ps1
#
#   0. Recreates powersync from docker-compose.yml alone first, in case an
#      earlier run was killed before it could clean up.
#   1. Points PowerSync's key set at the test's in-process API
#      (docker/e2e/compose.e2e.yml) — powersync only, no other service.
#   2. Runs the test with SYNC_E2E=1 and the compose `knorky` database.
#   3. Recreates powersync from docker-compose.yml alone, even when the test
#      fails or is interrupted.
#
# Needs: the stack up (`docker compose up -d`), and
# POSTGRES_PASSWORD in the repo's .env. The password is never printed.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$base = Join-Path $root 'docker-compose.yml'
$override = Join-Path $root 'docker/e2e/compose.e2e.yml'
$powersync = 'http://127.0.0.1:8090/probes/readiness'

function Read-DotEnv([string]$path) {
    $values = @{}
    foreach ($line in Get-Content $path) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
            $values[$Matches[1]] = $Matches[2].Trim('"').Trim("'")
        }
    }
    $values
}

function Wait-PowerSync {
    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $deadline) {
        try {
            $answer = Invoke-WebRequest -Uri $powersync -TimeoutSec 2 -SkipHttpErrorCheck
            if ($answer.StatusCode -eq 200) { return }
        } catch {
            # Not listening yet.
        }
        Start-Sleep -Milliseconds 500
    }
    docker compose -f $base logs --tail 40 powersync
    throw "PowerSync did not become ready within 60 s"
}

$envFile = Join-Path $root '.env'
if (-not (Test-Path $envFile)) { throw "no .env at ${envFile}: POSTGRES_PASSWORD is read from it" }
$dotenv = Read-DotEnv $envFile
if (-not $dotenv['POSTGRES_PASSWORD']) { throw 'POSTGRES_PASSWORD is not set in .env' }
$user = if ($dotenv['POSTGRES_USER']) { $dotenv['POSTGRES_USER'] } else { 'knorky' }
$password = [uri]::EscapeDataString($dotenv['POSTGRES_PASSWORD'])

$exitCode = 1
$setJobs = $false
Push-Location $root
try {
    Write-Host '==> PowerSync: docker-compose.yml alone (pre-flight)'
    docker compose -f $base up -d --no-deps powersync
    if ($LASTEXITCODE -ne 0) { throw 'could not recreate powersync from docker-compose.yml' }

    Write-Host '==> PowerSync: trusting the test API (docker/e2e/compose.e2e.yml)'
    docker compose -f $base -f $override up -d --no-deps powersync
    if ($LASTEXITCODE -ne 0) { throw 'could not apply the e2e override to powersync' }
    Wait-PowerSync

    $env:SYNC_E2E = '1'
    $env:SYNC_E2E_DATABASE_URL = "postgres://${user}:${password}@127.0.0.1:5432/knorky"
    # A fully parallel build of src-tauri can exhaust memory on smaller machines.
    if (-not $env:CARGO_BUILD_JOBS) {
        $env:CARGO_BUILD_JOBS = '2'
        $setJobs = $true
    }

    Write-Host '==> cargo test --test sync_two_devices'
    cargo test --manifest-path (Join-Path $root 'src-tauri/Cargo.toml') --test sync_two_devices -- --ignored --nocapture
    $exitCode = $LASTEXITCODE
} finally {
    Remove-Item Env:SYNC_E2E_DATABASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:SYNC_E2E -ErrorAction SilentlyContinue
    if ($setJobs) { Remove-Item Env:CARGO_BUILD_JOBS -ErrorAction SilentlyContinue }
    Write-Host '==> PowerSync: back to docker-compose.yml alone'
    docker compose -f $base up -d --no-deps powersync
    if ($LASTEXITCODE -ne 0) {
        Write-Warning 'could not restore powersync: run `docker compose up -d --no-deps powersync` by hand'
        $exitCode = if ($exitCode -eq 0) { 1 } else { $exitCode }
    } else {
        Wait-PowerSync
    }
    Pop-Location
}
exit $exitCode
