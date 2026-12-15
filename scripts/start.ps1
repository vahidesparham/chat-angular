$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
$oldPath = $env:Path
$analytics = $env:NG_CLI_ANALYTICS
try {
    if (Test-Path -LiteralPath '.tools/node_modules/.bin/node.cmd') {
        $nodeDir = (Resolve-Path '.tools/node_modules/node-win-x64/bin').Path
        $npmDir = (Resolve-Path '.tools/node_modules/.bin').Path
        $env:Path = "$nodeDir;$npmDir;" + $env:Path
    }
    $env:NG_CLI_ANALYTICS = 'false'
    if ((node -p "process.versions.node.split('.')[0]") -ne '16') {
        throw 'Use the Node 16 environment documented in README.md.'
    }
    if (-not (Test-Path -LiteralPath 'node_modules/@angular/cli/bin/ng.js')) {
        npm.cmd ci
        if ($LASTEXITCODE) { throw 'Dependency installation failed.' }
    }
    npm.cmd start
    if ($LASTEXITCODE) { throw 'Unable to start the demo.' }
} finally {
    $env:Path = $oldPath
    $env:NG_CLI_ANALYTICS = $analytics
    Pop-Location
}
