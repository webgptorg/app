#Requires -Version 5.1
# Run from a trusted checkout using a current GitHub CLI signed in as an app administrator.
# Give the separate fine-grained tag token Contents: write on webgptorg/app only.
# Reads a local .env as data. Never pass secret values as command-line arguments.
param([string]$EnvFile = (Join-Path $PSScriptRoot '../.env'))

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repository = 'github.com/webgptorg/app'
$environmentName = 'ui-staging'

function Get-StagingData([string]$Path) {
    $result = gh api --hostname github.com "repos/webgptorg/app/$Path"
    if ($LASTEXITCODE -ne 0) { throw "Cannot verify $Path on GitHub." }
    return ($result | ConvertFrom-Json)
}

function Assert-StagingEnvironment {
    $path = "environments/$environmentName"
    $policy = (Get-StagingData $path).deployment_branch_policy
    $rules = Get-StagingData "$path/deployment-branch-policies"
    if ($policy.custom_branch_policies -ne $true -or $policy.protected_branches -ne $false -or
        $rules.total_count -ne 1 -or $rules.branch_policies.Count -ne 1 -or
        $rules.branch_policies[0].name -cne 'main' -or $rules.branch_policies[0].type -cne 'branch') {
        throw 'Restrict ui-staging to the main branch only, with no tag rules.'
    }
}

function Set-StagingAuto([string]$Value) {
    gh variable set UI_STAGING_AUTO --repo $repository --body $Value
    if ($LASTEXITCODE -ne 0) { throw "Cannot set UI_STAGING_AUTO to $Value." }
}

function Set-StagingCredentials {
    $fields = [ordered]@{
        UI_STAGING_RELEASE_KEY = 'UI_RELEASE_KEY'
        UI_STAGING_R2_ACCESS_KEY_ID = 'R2_ACCESS_KEY_ID'
        UI_STAGING_R2_SECRET_ACCESS_KEY = 'R2_SECRET_ACCESS_KEY'
        UI_STAGING_TAG_TOKEN = ''
    }
    $values = @{}
    if (Test-Path -LiteralPath $EnvFile -PathType Leaf) {
        foreach ($line in Get-Content -LiteralPath $EnvFile -Encoding UTF8) {
            if ($line -cnotmatch '^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$') { continue }
            $name = $Matches[1]
            if ($name -cnotin $fields.Keys -and $name -cnotin $fields.Values) { continue }
            if ($values.ContainsKey($name)) { throw "Duplicate $name in the .env file." }
            $value = $Matches[2] -replace '\s+#.*$', ''
            if ($value -cmatch '^("|'')(.*)\1$') { $value = $Matches[2] }
            $values[$name] = $value
        }
    }

    foreach ($name in $fields.Keys) {
        if (!$values[$name]) { $values[$name] = $values[$fields[$name]] }
        if (!$values[$name]) {
            $inputValue = Read-Host -Prompt $name -AsSecureString
            try { $values[$name] = [System.Net.NetworkCredential]::new('', $inputValue).Password }
            finally { $inputValue.Dispose() }
        }
        if ($values[$name] -cnotmatch '^[A-Za-z0-9+/=_-]{1,256}$') { throw "Missing or invalid $name." }
    }
    if ($values.UI_STAGING_TAG_TOKEN -cnotmatch '^github_pat_[A-Za-z0-9_]+$') {
        throw 'Use a fine-grained GitHub token for UI_STAGING_TAG_TOKEN.'
    }

    # Prevent a production or unrelated seed from being uploaded, even when using the UI_RELEASE_KEY alias.
    $keyCheck = @'
const fs = require('node:fs');
const crypto = require('node:crypto');
const policy = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const input = fs.readFileSync(0, 'utf8').trim();
const seed = Buffer.from(input, 'base64url');
if (seed.length !== 32 || seed.toString('base64url') !== input) process.exit(1);
const key = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
const privateKey = crypto.createPrivateKey({ key, type: 'pkcs8', format: 'der' });
const id = crypto.createPublicKey(privateKey).export({ format: 'jwk' }).x;
if (policy.profile !== 'staging' || !policy.releaseKeys.some(k => k.publicKey === id)) process.exit(1);
'@
    $policyFile = Join-Path $PSScriptRoot '../apps/engine-ui/release/trust-policy.staging.json'
    $values.UI_STAGING_RELEASE_KEY | node -e $keyCheck $policyFile
    if ($LASTEXITCODE -ne 0) { throw 'Expected a 32-byte base64url seed trusted by the staging policy.' }

    Assert-StagingEnvironment
    Set-StagingAuto 'false'
    foreach ($name in $fields.Keys) {
        $values[$name] | gh secret set $name --env $environmentName --repo $repository
        if ($LASTEXITCODE -ne 0) { throw "Failed to write $name. Automatic releases remain disabled." }
    }
}

function Invoke-StagingRun([string]$DryRun) {
    # Never infer the run ID from the last run: another maintainer may dispatch at the same time.
    $url = gh workflow run ui-staging.yml --repo $repository --ref main -f "dry_run=$DryRun"
    if ($LASTEXITCODE -ne 0 -or !$url -or $url -cnotmatch '^https://github\.com/webgptorg/app/actions/runs/([0-9]+)$') {
        throw 'No exact workflow run URL returned. Check Actions and update the GitHub CLI.'
    }
    $runPath = "actions/runs/$($Matches[1])"
    Write-Host "Waiting for dry_run=$DryRun at $url"
    $deadline = [DateTime]::UtcNow.AddHours(4)
    do {
        if ([DateTime]::UtcNow -gt $deadline) { throw "Timed out waiting for $url" }
        Start-Sleep -Seconds 15
        $run = Get-StagingData $runPath
    } until ($run.status -eq 'completed')

    $jobs = (Get-StagingData "$runPath/jobs").jobs
    $passed = @($jobs | Where-Object { $_.name -ceq 'publish' -and $_.conclusion -eq 'success' })
    if ($run.event -ne 'workflow_dispatch' -or $run.head_branch -cne 'main' -or
        $run.path -cne '.github/workflows/ui-staging.yml' -or $run.conclusion -ne 'success' -or $passed.Count -ne 1) {
        throw "The staging publish job did not pass. Check $url"
    }
    return $run.head_sha
}

Assert-StagingEnvironment
Set-StagingCredentials
$testedCommit = Invoke-StagingRun 'true'
Assert-StagingEnvironment
if ((Get-StagingData 'git/ref/heads/main').object.sha -cne $testedCommit) {
    throw 'main changed during verification. Run setup again on the current revision.'
}

Set-StagingAuto 'true'
try {
    $publishedCommit = Invoke-StagingRun 'false'
    Write-Host "Automatic UI staging enabled. Verified release from $publishedCommit."
} catch {
    Set-StagingAuto 'false'
    throw
}
