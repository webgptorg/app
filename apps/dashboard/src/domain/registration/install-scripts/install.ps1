# Windows PowerShell 5.1 and PowerShell 7. The dashboard supplies the release, never the pairing code.
# Windows PowerShell and Git Bash both call this script with PTBK_LINK in the environment.
# A truncated download cannot run this enclosing script block. Throwing leaves the caller's console open.
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $version = '__PTBK_VERSION__'
    $code = $env:PTBK_LINK
    Remove-Item -LiteralPath Env:PTBK_LINK -ErrorAction SilentlyContinue
    if ($code -cnotmatch '\A[a-z2-7]{25}[aeimquy4]\z') { throw 'Set PTBK_LINK to the pairing code shown in Promptbook App.' }
    $link = '__PTBK_ORIGIN__/link#' + $code
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    # An x86 PowerShell on 64-bit Windows reports the native architecture in PROCESSOR_ARCHITEW6432.
    $arch = $env:PROCESSOR_ARCHITEW6432
    if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
    # SHA-256 from nodejs.org/dist/v24.22.3/SHASUMS256.txt and the Git for Windows v2.56.1.windows.1 release.
    switch ($arch) {
        'AMD64' {
            $nodeArch = 'x64'; $gitArch = '64-bit'
            $nodeHash = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'
            $gitHash = '4a92850b6e917da4fd010669b614b55dccf5b0ec333a534cc4be4700dfefdafd'
        }
        'ARM64' {
            $nodeArch = 'arm64'; $gitArch = 'arm64'
            $nodeHash = 'b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14'
            $gitHash = '96571e442e90523a90e5fd8661b4c4e43bc192910f3c6db938816e6955b4cc8c'
        }
        default { throw 'The Windows terminal installer supports x64 and ARM64.' }
    }
    $nodeName = "node-v24.22.3-win-$nodeArch"
    $gitName = "MinGit-2.56.1-$gitArch"
    $root = Join-Path $env:LOCALAPPDATA 'Promptbook\terminal'
    $tools = Join-Path $root 'tools'
    $cliRoot = Join-Path $root 'cli'
    $bin = Join-Path $root 'bin'
    $entry = 'node_modules\ptbk\bin\ptbk.js'
    $npmEntry = 'node_modules\npm\bin\npm-cli.js'

    function Get-ProgramVersion($program, [string[]]$arguments) {
        # Redirected native stderr on Windows PowerShell must not terminate a probe of a broken tool.
        $ErrorActionPreference = 'Continue'
        try {
            $outputLines = @(& $program @arguments 2>$null)
            if ($LASTEXITCODE -eq 0 -and $outputLines.Count -eq 1) { return ([string]$outputLines[0]).Trim() }
        } catch { return }
    }

    function Test-NodeRuntime($node, $npm) {
        if (-not $node -or -not $npm -or -not [IO.File]::Exists($npm)) { return $false }
        $reported = Get-ProgramVersion $node @('--version')
        if ($reported -notmatch '^v(\d+)\.(\d+)\.\d+$') { return $false }
        $major = [int]$Matches[1]; $minor = [int]$Matches[2]
        if ($major -lt 24 -and -not ($major -eq 22 -and $minor -ge 13)) { return $false }
        return (Get-ProgramVersion $node @($npm, '--version')) -match '^[1-9]\d+\.\d+\.\d+$'
    }

    function Test-CliVersion($directory) {
        $file = Join-Path $directory $entry
        return [IO.File]::Exists($file) -and (Get-ProgramVersion $node @($file, '--version')) -ceq $version
    }

    function Publish-Directory($staged, $target, $previous) {
        if ([IO.Directory]::Exists($target)) { [IO.Directory]::Move($target, $previous) }
        try { [IO.Directory]::Move($staged, $target) }
        catch {
            if ([IO.Directory]::Exists($previous)) { [IO.Directory]::Move($previous, $target) }
            throw
        }
    }

    function Install-Archive($name, $url, $hash, $inner, [scriptblock]$ready) {
        $target = Join-Path $tools $name
        if ([IO.Directory]::Exists($target) -and (& $ready $target)) { return }
        Write-Host "Downloading $name..."
        $zip = Join-Path $work "$name.zip"
        # Windows PowerShell 5.1 expands wildcards in Invoke-WebRequest -OutFile even in real user profile names.
        $download = New-Object System.Net.WebClient
        try { $download.DownloadFile($url, $zip) } finally { $download.Dispose() }
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $hash) { throw "Checksum mismatch for $name." }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        # Keep the extraction path short for .NET Framework's handling of long npm package paths.
        $unpacked = Join-Path $work 'x'
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $unpacked)
        if ($inner) { $unpacked = Join-Path $unpacked $inner }
        if (-not (& $ready $unpacked)) { throw "The verified $name archive did not provide working tools." }
        Publish-Directory $unpacked $target (Join-Path $work "$name.previous")
    }

    function Add-PathEntries([string]$old, [string[]]$directories) {
        $sep = [IO.Path]::PathSeparator
        $existing = @($old.Split($sep) | Where-Object { $_ -and $directories -notcontains $_ })
        return (@($directories) + $existing) -join $sep
    }

    # Windows PowerShell interprets brackets in New-Item's junction target as wildcards.
    # Give cmd.exe a literal working directory and expand a quoted target from its own environment.
    function New-ManagedLauncherJunction([string] $Directory, [string] $Name, [string] $Target) {
        if ($Name -cnotin @('node', 'cli')) { throw 'Unknown Promptbook launcher junction name.' }
        $start = New-Object Diagnostics.ProcessStartInfo
        $start.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
        $start.Arguments = '/d /v:off /s /c "mklink /J "' + $Name + '" "%PTBK_LAUNCHER_JUNCTION_TARGET%""'
        $start.WorkingDirectory = $Directory
        $start.EnvironmentVariables['PTBK_LAUNCHER_JUNCTION_TARGET'] = $Target
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $process = [Diagnostics.Process]::Start($start)
        try {
            $output = $process.StandardOutput.ReadToEnd()
            $problem = $process.StandardError.ReadToEnd()
            $process.WaitForExit()
            if ($process.ExitCode -ne 0) {
                $detail = if ($problem.Trim()) { $problem.Trim() } else { $output.Trim() }
                throw "Could not link the managed Promptbook $Name directory (exit $($process.ExitCode)): $detail"
            }
        } finally { $process.Dispose() }
    }

    # The Promptbook EXE installer publishes the same target layout under terminal/install.lock.
    # One ASCII target id selects immutable junctions, so both launchers resolve exactly the same CLI and Node.
    # Relative launcher paths preserve Unicode profiles, independently of cmd.exe's current code page.
    function Publish-ManagedPtbkLauncher([string] $Root, [string] $NodePath, [string] $Prefix) {
        $bin = Join-Path $Root 'bin'
        $launchers = Join-Path $Root 'launchers'
        [IO.Directory]::CreateDirectory($bin) | Out-Null
        [IO.Directory]::CreateDirectory($launchers) | Out-Null
        $nodeDirectory = [IO.Path]::GetDirectoryName($NodePath)
        $sha = [Security.Cryptography.SHA256]::Create()
        try { $id = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes("$nodeDirectory`n$Prefix"))).Replace('-', '').ToLowerInvariant() }
        finally { $sha.Dispose() }
        $target = Join-Path $launchers $id
        if (-not [IO.Directory]::Exists($target)) {
            $staging = Join-Path $launchers ('.' + [IO.Path]::GetRandomFileName())
            [IO.Directory]::CreateDirectory($staging) | Out-Null
            try {
                New-ManagedLauncherJunction $staging 'node' $nodeDirectory
                New-ManagedLauncherJunction $staging 'cli' $Prefix
                [IO.Directory]::Move($staging, $target)
            } finally {
                if ([IO.Directory]::Exists($staging)) {
                    foreach ($name in @('node', 'cli')) {
                        $link = Join-Path $staging $name
                        if ([IO.Directory]::Exists($link)) { [IO.Directory]::Delete($link) }
                    }
                    [IO.Directory]::Delete($staging)
                }
            }
        }
        $cmd = @'
@echo off
setlocal DisableDelayedExpansion
set "selection="
set /p "selection=" < "%~dp0ptbk-target"
if not defined selection goto unavailable
setlocal EnableDelayedExpansion
set "other=!selection!"
for %%H in (0 1 2 3 4 5 6 7 8 9 a b c d e f) do set "other=!other:%%H=!"
if defined other goto unavailable
if "!selection:~63,1!"=="" goto unavailable
if not "!selection:~64,1!"=="" goto unavailable
endlocal
set "target=%~dp0..\launchers\%selection%"
set "PATH=%target%\node;%PATH%"
"%target%\node\node.exe" "%target%\cli\node_modules\ptbk\bin\ptbk.js" %*
exit /b %ERRORLEVEL%
:unavailable
>&2 echo Promptbook's Windows launcher selection is unavailable. Run the Promptbook installer again.
exit /b 1
'@
        $bash = @'
#!/usr/bin/env bash
basedir=$(cd -- "$(dirname -- "$0")" && pwd) || exit 1
if ! IFS= read -r selection < "$basedir/ptbk-target" || [[ ! $selection =~ ^[0-9a-f]{64}$ ]]; then
    printf '%s\n' "Promptbook's Windows launcher selection is unavailable. Run the Promptbook installer again." >&2
    exit 1
fi
target="$basedir/../launchers/$selection"
export PATH="$target/node:$PATH"
entry="$target/cli/node_modules/ptbk/bin/ptbk.js"
# Git Bash can disable MSYS argument conversion. Node still needs a native Windows entry path.
if command -v cygpath >/dev/null 2>&1; then
    entry=$(cygpath -aw -- "$entry") || exit 1
fi
exec "$target/node/node.exe" "$entry" "$@"
'@
        $files = [ordered]@{
            'ptbk.cmd' = ($cmd -replace '\r?\n', "`r`n") + "`r`n"
            'ptbk' = ($bash -replace '\r?\n', "`n") + "`n"
            'ptbk-target' = "$id`n"
        }
        # The target pointer is last: the launchers can keep reading the old selection until the new one is complete.
        foreach ($name in $files.Keys) {
            $path = Join-Path $bin $name
            if ([IO.File]::Exists($path) -and [IO.File]::ReadAllText($path) -ceq $files[$name]) { continue }
            $candidate = Join-Path $bin ('.' + [IO.Path]::GetRandomFileName())
            $backup = $candidate + '.previous'
            [IO.File]::WriteAllText($candidate, $files[$name], [Text.Encoding]::ASCII)
            try {
                if ([IO.File]::Exists($path)) { [IO.File]::Replace($candidate, $path, $backup) }
                else { [IO.File]::Move($candidate, $path) }
            } finally {
                if ([IO.File]::Exists($candidate)) { [IO.File]::Delete($candidate) }
                if ([IO.File]::Exists($backup)) { [IO.File]::Delete($backup) }
            }
        }
    }

    function Get-ManagedPtbkTargetDirectory([string] $part) {
        $selectionFile = Join-Path $bin 'ptbk-target'
        if (-not [IO.File]::Exists($selectionFile)) { return }
        $selection = [IO.File]::ReadAllText($selectionFile).Trim()
        if ($selection -cnotmatch '\A[0-9a-f]{64}\z') { return }
        $junction = Get-Item -LiteralPath (Join-Path $root "launchers\$selection\$part") -ErrorAction SilentlyContinue
        if ($junction) { return ($junction.Target | Select-Object -First 1) }
    }

    foreach ($directory in @($tools, $cliRoot, $bin)) { [IO.Directory]::CreateDirectory($directory) | Out-Null }
    # Concurrent pastes, including from different Windows sessions, share the install, never the pairing link.
    $lockPath = Join-Path $root 'install.lock'
    $deadline = [DateTime]::UtcNow.AddMinutes(10)
    while ($true) {
        try {
            $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
            break
        } catch [IO.IOException] {
            if ([DateTime]::UtcNow -ge $deadline) { throw }
            Start-Sleep -Milliseconds 500
        }
    }
    $work = Join-Path $root ('.' + [IO.Path]::GetRandomFileName())
    $originalPath = $env:PATH
    try {
        [IO.Directory]::CreateDirectory($work) | Out-Null
        $privateDirs = @()
        Write-Host 'Checking Git, Node.js and npm...'
        $git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $git -or (Get-ProgramVersion $git.Source @('--version')) -notmatch '^git version ') {
            Install-Archive $gitName "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.1/$gitName.zip" $gitHash '' {
                param($directory)
                (Get-ProgramVersion (Join-Path $directory 'cmd\git.exe') @('--version')) -match '^git version '
            }
            $gitDir = Join-Path (Join-Path $tools $gitName) 'cmd'
        } else {
            $gitDir = Split-Path -LiteralPath $git.Source
            # Git Bash can expose all of MinGW's bin. Persist Git for Windows' smaller cmd entry point instead.
            if ((Split-Path -Leaf $gitDir) -eq 'bin') {
                $gitRoot = Split-Path -LiteralPath $gitDir
                if ((Split-Path -Leaf $gitRoot) -match '^mingw(32|64|arm64)$') { $gitRoot = Split-Path -LiteralPath $gitRoot }
                $gitCmd = Join-Path $gitRoot 'cmd'
                $candidate = Join-Path $gitCmd 'git.exe'
                if ([IO.File]::Exists($candidate) -and (Get-ProgramVersion $candidate @('--version')) -match '^git version ') { $gitDir = $gitCmd }
            }
        }
        # Repeated setup from another shell keeps the last verified runtime, even if its PATH offers a different Node.
        $managedNode = Get-ManagedPtbkTargetDirectory 'node'
        $node = if ($managedNode) { Join-Path $managedNode 'node.exe' }
        $npm = if ($managedNode) { Join-Path $managedNode $npmEntry }
        if (-not (Test-NodeRuntime $node $npm)) {
            $systemNode = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
            $node = if ($systemNode) { $systemNode.Source }
            $npm = if ($node) { Join-Path (Split-Path -LiteralPath $node) $npmEntry }
            if ($node -and -not [IO.File]::Exists($npm)) {
                $npmShim = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($npmShim) { $npm = Join-Path (Split-Path -LiteralPath $npmShim.Source) $npmEntry }
            }
        }
        if (-not (Test-NodeRuntime $node $npm)) {
            Install-Archive $nodeName "https://nodejs.org/dist/v24.22.3/$nodeName.zip" $nodeHash $nodeName {
                param($directory)
                Test-NodeRuntime (Join-Path $directory 'node.exe') (Join-Path $directory $npmEntry)
            }
            $nodeDir = Join-Path $tools $nodeName
            $node = Join-Path $nodeDir 'node.exe'
            $npm = Join-Path $nodeDir $npmEntry
        } else { $nodeDir = Split-Path -LiteralPath $node }
        if ($nodeDir -eq (Join-Path $tools $nodeName)) { $privateDirs += $nodeDir }
        $runtimeDirs = @($nodeDir, $gitDir)
        $env:PATH = Add-PathEntries $originalPath $runtimeDirs

        # A matching install can come from the EXE or this script. Preserve older prefixes used by existing projects.
        $prefix = Get-ManagedPtbkTargetDirectory 'cli'
        $installed = $prefix -and (Test-CliVersion $prefix)
        if (-not $installed) {
            foreach ($name in @($version, "$version.retry")) {
                $prefix = Join-Path $cliRoot $name
                $installed = Test-CliVersion $prefix
                if ($installed -or -not [IO.Directory]::Exists($prefix)) { break }
            }
        }
        if (-not $installed) {
            Write-Host "Installing Promptbook $version..."
            $stage = Join-Path $work 'package'
            [IO.Directory]::CreateDirectory($stage) | Out-Null
            [IO.File]::WriteAllText((Join-Path $stage 'package.json'), '{"private":true}')
            # Invoke npm with Node so shell execution policies and cmd.exe quoting do not apply to user paths.
            & $node $npm install --global=false --save-exact --prefix $stage --registry=https://registry.npmjs.org/ --no-audit --no-fund "ptbk@$version"
            if ($LASTEXITCODE -ne 0) { throw "npm could not install ptbk@$version (exit $LASTEXITCODE)." }
            if (-not (Test-CliVersion $stage)) { throw 'Promptbook version mismatch. Pairing stopped.' }
            Publish-Directory $stage $prefix (Join-Path $work 'previous-cli')
        }
        $cli = Join-Path $prefix $entry
        Publish-ManagedPtbkLauncher $root $node $prefix
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
        # A Git found only in the calling Bash must also be available after opening a fresh Windows terminal.
        if ("$machinePath;$userPath".Split([IO.Path]::PathSeparator) -notcontains $gitDir) { $privateDirs += $gitDir }
        $paths = @($bin) + $privateDirs
        $updated = Add-PathEntries $userPath $paths
        if ($updated -cne $userPath) { [Environment]::SetEnvironmentVariable('Path', $updated, 'User') }
        $env:PATH = Add-PathEntries $originalPath (@($bin) + $runtimeDirs)
    } catch {
        $env:PATH = $originalPath
        throw
    } finally {
        Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
        $lock.Dispose()
    }

    Write-Host 'Connecting the project...'
    if ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected -and -not [Console]::IsOutputRedirected) {
        & $node $cli init --prepare-only --link $link
    } else { $link | & $node $cli init --prepare-only --link-stdin }
    if ($LASTEXITCODE -ne 0) { throw "Promptbook pairing failed (exit $LASTEXITCODE)." }
}
