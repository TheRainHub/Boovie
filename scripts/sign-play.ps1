# Run npm run android:play beforehand, without signing credentials in the environment.
param([string]$Vault = (Join-Path $HOME '.android\boowie-upload'))
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$store = (Resolve-Path -LiteralPath (Join-Path $Vault 'boowie-upload.p12')).Path
foreach ($name in @('BOOWIE_STORE_FILE','BOOWIE_STORE_PASSWORD','BOOWIE_KEY_PASSWORD','BOOWIE_KEY_ALIAS')) {
    if (Test-Path "Env:$name") { throw "Signing environment already configured. Run Gradle directly or use a clean shell." }
}
Push-Location $root
try {
    & .\android\gradlew.bat -p android :app:bundleRelease --max-workers=2 --console=plain
    if ($LASTEXITCODE) { throw 'Release build failed' }
} finally {
    Pop-Location
}
# Keep the password out of the build process. The JDK writer puts META-INF first for streaming verification.
$unsigned = Join-Path $root 'android\app\build\outputs\bundle\release\app-release.aab'
$bundle = Join-Path $root 'android\app\build\outputs\bundle\release\boowie-signed.aab'
$password = Get-Content -LiteralPath (Join-Path $Vault 'password.dpapi') | ConvertTo-SecureString
try {
    $env:BOOWIE_STORE_PASSWORD = [System.Net.NetworkCredential]::new('', $password).Password
    & jarsigner.exe -keystore $store -storetype PKCS12 -storepass:env BOOWIE_STORE_PASSWORD -signedjar $bundle $unsigned boowie-upload
    if ($LASTEXITCODE) { throw 'Signing failed' }
} finally {
    Remove-Item Env:BOOWIE_STORE_PASSWORD -ErrorAction SilentlyContinue
    $password.Dispose()
}
& jarsigner.exe -verify $bundle
if ($LASTEXITCODE) { throw 'Invalid bundle signature' }
$issued = & keytool.exe '-J-Duser.language=en' -printcert -jarfile $bundle
$fingerprint = & keytool.exe '-J-Duser.language=en' -printcert -file (Join-Path $Vault 'boowie-upload.pem') |
    Select-String 'SHA256:' | Select-Object -First 1
if (!$fingerprint -or !($issued -match [regex]::Escape($fingerprint.Line.Trim()))) { throw 'Signing certificate mismatch' }
Write-Output "Verified $bundle"
Write-Output $fingerprint.Line.Trim()
