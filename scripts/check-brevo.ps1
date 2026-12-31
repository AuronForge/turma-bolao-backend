[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$null = Get-Command node -ErrorAction Stop
$tbSecret = Read-Host 'Chave de API Brevo (entrada oculta)' -AsSecureString
$tbSecretPointer = [IntPtr]::Zero
$tbPreviousKey = [Environment]::GetEnvironmentVariable('BREVO_API_KEY', 'Process')
$tbCheckExitCode = 1
try {
    $tbSecretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($tbSecret)
    $env:BREVO_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tbSecretPointer)
    & node (Join-Path $PSScriptRoot 'check-brevo.mjs')
    $tbCheckExitCode = $LASTEXITCODE
}
finally {
    [Environment]::SetEnvironmentVariable('BREVO_API_KEY', $tbPreviousKey, 'Process')
    if ($tbSecretPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tbSecretPointer)
    }
    $tbSecret.Dispose()
    $tbPreviousKey = $null
}
exit $tbCheckExitCode
