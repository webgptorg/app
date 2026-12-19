# Native smoke for a disposable Windows runner. Fetch real prerequisites and the real published CLI.
# Intercept only the last CLI handoff so a successful test cannot register a project with any dashboard.
param([ValidateSet('powershell', 'git-bash')] [string] $FirstShell = 'powershell')
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -ne 'Desktop' -or $PSVersionTable.PSVersion.Minor -ne 1) { throw 'Run in Windows PowerShell 5.1.' }
$version = '0.119.0-139'
$origin = 'https://install.example.test'
$code = 'a' * 26
$template = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\src\domain\registration\install-scripts\install.ps1'))
$rendered = $template.Replace('__PTBK_VERSION__', $version).Replace('__PTBK_ORIGIN__', $origin)
function Invoke-RestMethod($Uri) {
    if ($Uri -ne "$origin/install.ps1") { throw "Unexpected script: $Uri" }
    $rendered
}
$before = [Environment]::GetEnvironmentVariable('Path', 'User')
$bash = Join-Path $env:ProgramFiles 'Git\bin\bash.exe'
if (-not [IO.File]::Exists($bash)) { throw 'Git Bash is required on the test runner.' }
$testDir = Join-Path ([IO.Path]::GetTempPath()) ('ptbk test [01] & ' + [char]0x17D + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($testDir) | Out-Null
try {
    $env:LOCALAPPDATA = $testDir
    $cleanPath = "$env:SystemRoot\system32;$PSHOME"
    $env:PATH = $cleanPath
    if (Get-Command git.exe,node.exe,npm.cmd,ptbk.cmd -ErrorAction SilentlyContinue) { throw 'Expected a clean terminal.' }
    $env:PTBK_TEST_RECORD = Join-Path $testDir 'pair.json'
    $env:PTBK_TEST_SERVED_SCRIPT = Join-Path $testDir 'served.ps1'
    [IO.File]::WriteAllText($env:PTBK_TEST_SERVED_SCRIPT, $rendered)
    $env:PTBK_TEST_CODE = $code
    $env:MSYS2_PATH_TYPE = 'inherit'
    $env:MSYS2_ARG_CONV_EXCL = '*'
    $preload = Join-Path $testDir 'record-pair.cjs'
    [IO.File]::WriteAllText($preload, @'
if (require('node:path').basename(process.argv[1] || '') === 'ptbk.js' && process.argv[2] === 'init') {
    const fs = require('node:fs');
    if (process.env.PTBK_LINK || !process.argv.includes('--link-stdin')) process.exit(17);
    fs.writeFileSync(process.env.PTBK_TEST_RECORD, JSON.stringify({
        args: process.argv.slice(2), link: fs.readFileSync(0, 'utf8').trim(), cli: process.argv[1]
    }));
    process.exit(0);
}
if (process.env.PTBK_TEST_LAUNCHER && process.argv[2] === '--version') {
    const fs = require('node:fs');
    fs.writeFileSync(process.env.PTBK_TEST_LAUNCHER, JSON.stringify({
        node: fs.realpathSync(process.execPath), cli: fs.realpathSync(process.argv[1])
    }));
}
'@)
    $env:NODE_OPTIONS = '--require="' + $preload.Replace('\', '/') + '"'
    $bashSetup = Join-Path $testDir 'install-from-bash.sh'
    $bashScript = @'
PTBK_LINK="$PTBK_TEST_CODE" powershell.exe -NoProfile -Command '
function Invoke-RestMethod { param($Uri, $ErrorAction)
    if ($Uri -ne "https://install.example.test/install.ps1") { throw "Unexpected installer URL" }
    [IO.File]::ReadAllText($env:PTBK_TEST_SERVED_SCRIPT)
}
iex (irm https://install.example.test/install.ps1 -ErrorAction Stop)'
'@
    [IO.File]::WriteAllText($bashSetup, ($bashScript -replace '\r?\n', "`n") + "`n")
    $otherShell = if ($FirstShell -eq 'powershell') { 'git-bash' } else { 'powershell' }
    foreach ($shell in @($FirstShell, $otherShell)) {
        if ([IO.File]::Exists($env:PTBK_TEST_RECORD)) { [IO.File]::Delete($env:PTBK_TEST_RECORD) }
        if ($shell -eq 'powershell') {
            $env:PTBK_LINK = $code; irm https://install.example.test/install.ps1 | iex
        } else {
            & $bash --login $bashSetup
            if ($LASTEXITCODE -ne 0) { throw 'Installation from Git Bash failed.' }
        }
        $record = [IO.File]::ReadAllText($env:PTBK_TEST_RECORD) | ConvertFrom-Json
        if (($record.args -join ' ') -ne 'init --prepare-only --link-stdin' -or $record.link -cne "$origin/link#$code") { throw 'Incorrect handoff.' }
        $expected = Join-Path $testDir "Promptbook\terminal\cli\$version\node_modules\ptbk\bin\ptbk.js"
        if ($record.cli -ne $expected) { throw 'Used a CLI outside the selected installation.' }
        # A child PowerShell cannot change the waiting parent shell's PATH. Rebuild the environment a new shell sees.
        $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        $env:PATH = "$cleanPath;$machinePath;$userPath"
        $env:PTBK_TEST_LAUNCHER = Join-Path $testDir 'cmd-launcher.json'
        if ((& ptbk.cmd --version) -cne $version -or $LASTEXITCODE -ne 0) { throw 'PowerShell launcher version mismatch.' }
        $cmdLaunch = [IO.File]::ReadAllText($env:PTBK_TEST_LAUNCHER)
        $env:PTBK_TEST_LAUNCHER = Join-Path $testDir 'bash-launcher.json'
        if ((& $bash --login -c 'ptbk --version') -cne $version -or $LASTEXITCODE -ne 0) { throw 'Git Bash launcher version mismatch.' }
        $bashLaunch = [IO.File]::ReadAllText($env:PTBK_TEST_LAUNCHER)
        Remove-Item -LiteralPath Env:PTBK_TEST_LAUNCHER
        if ($cmdLaunch -cne $bashLaunch) { throw 'The Windows shells selected different Node.js or CLI paths.' }
        if ((& git.exe --version) -notmatch '^git version ' -or $LASTEXITCODE -ne 0) { throw 'Git unavailable.' }
        $selectedNode = ($cmdLaunch | ConvertFrom-Json).node
        if ((& $selectedNode --version) -notmatch '^v24\.' -or $LASTEXITCODE -ne 0) { throw 'Selected Node.js unavailable.' }
    }
    $bin = Join-Path $testDir 'Promptbook\terminal\bin'
    $saved = [Environment]::GetEnvironmentVariable('Path', 'User').Split(';')
    if (@($saved | Where-Object { $_ -eq $bin }).Count -ne 1) { throw 'User PATH is missing or duplicates the launcher.' }
    Write-Host "Both Windows shells installed or reused ptbk $version and handed off the test link, starting in $FirstShell."
} finally {
    [Environment]::SetEnvironmentVariable('Path', $before, 'User')
    Remove-Item -LiteralPath $testDir -Recurse -Force -ErrorAction SilentlyContinue
}
