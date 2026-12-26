# Run in an interactive Windows terminal. keytool prompts for a NEW password for the backup.
param(
    [Parameter(Mandatory = $true)][string]$Destination,
    [string]$Vault = (Join-Path $HOME '.android\boowie-upload')
)
$ErrorActionPreference = 'Stop'
if (!( [System.IO.Path]::IsPathRooted($Destination) )) { throw 'Use an absolute .p12 path on a backup drive.' }
$file = [System.IO.Path]::GetFullPath($Destination)
$repo = [System.IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)) + '\'
if (!$file.EndsWith('.p12') -or $file.StartsWith($repo,[StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $file)) {
    throw 'Choose a new .p12 file outside this repository.'
}
$store = (Resolve-Path -LiteralPath (Join-Path $Vault 'boowie-upload.p12')).Path
$password = Get-Content -LiteralPath (Join-Path $Vault 'password.dpapi') | ConvertTo-SecureString
try {
    $env:BOOWIE_BACKUP_SOURCE_PASS = [System.Net.NetworkCredential]::new('', $password).Password
    & keytool.exe -importkeystore -srckeystore $store -srcstoretype PKCS12 -srcalias boowie-upload -srcstorepass:env BOOWIE_BACKUP_SOURCE_PASS -destkeystore $file -deststoretype PKCS12 -destalias boowie-upload
    if ($LASTEXITCODE) { throw 'Backup failed' }
} finally {
    Remove-Item Env:BOOWIE_BACKUP_SOURCE_PASS -ErrorAction SilentlyContinue
    $password.Dispose()
}
Write-Output 'Verify the backup by entering the new password again.'
& keytool.exe -list -keystore $file -alias boowie-upload
if ($LASTEXITCODE) { throw 'Unable to verify backup' }
