# Builds a signed Capicorte release for Windows, ready for GitHub.
#
#   .\apps\web\scripts\release.ps1            builds the files in .\release
#   .\apps\web\scripts\release.ps1 -Publish   also creates the release on GitHub
#
# The version comes from apps\web\src-tauri\tauri.conf.json. Raise it first.
# Installed apps only accept updates signed with the private key below.
param(
	[string]$PrivateKey = "$env:USERPROFILE\.capicorte\update-key.private",
	[string]$Repo = 'lalisars1/capicorte',
	[string]$Notes = '',
	# Folder with the files that the Linux workflow on GitHub made
	[string]$Linux = '',
	[switch]$Publish
)
$ErrorActionPreference = 'Stop'
$web = Split-Path $PSScriptRoot -Parent
$root = Split-Path (Split-Path $web -Parent) -Parent
$tauri = Join-Path $web 'src-tauri'
$utf8 = New-Object Text.UTF8Encoding $false

function Assert-Success([string]$step) {
	if ($LASTEXITCODE -ne 0) { throw "$step failed with exit code $LASTEXITCODE" }
}

if ($Linux -and -not (Test-Path (Join-Path $Linux 'capicorte-linux-x64'))) { throw "No Linux app in: $Linux" }
if (-not (Test-Path $PrivateKey)) { throw "Private key not found: $PrivateKey" }
$version = (Get-Content (Join-Path $tauri 'tauri.conf.json') -Raw | ConvertFrom-Json).version
$name = "Capicorte-v$version-windows-x64"
$out = Join-Path $root "release\v$version"
if (Test-Path $out) { throw "Already built: $out. Raise the version or remove that folder." }

bun run --cwd $web build:desktop:web
Assert-Success 'Web build'

# Keeps the name of the Windows user out of the executable
$separator = [char]0x1f
$env:CARGO_ENCODED_RUSTFLAGS = @(
	"--remap-path-prefix=$env:USERPROFILE=home"
	"--remap-path-prefix=$root=capicorte"
	"--remap-path-prefix=$env:USERPROFILE\.cargo=cargo"
) -join $separator
$target = Join-Path $tauri 'target\package'
cargo build --release --manifest-path (Join-Path $tauri 'Cargo.toml') --target-dir $target
Assert-Success 'App build'
Remove-Item Env:\CARGO_ENCODED_RUSTFLAGS
cargo build --release --manifest-path (Join-Path $web 'release-tool\Cargo.toml')
Assert-Success 'Signing tool build'

$folder = Join-Path $out $name
New-Item -ItemType Directory -Force $folder | Out-Null
$exe = Join-Path $out 'Capicorte.exe'
Copy-Item (Join-Path $target 'release\capicorte.exe') $exe
Copy-Item $exe $folder
Copy-Item (Join-Path $root 'LICENSE') (Join-Path $folder 'LICENSE.txt')
$readme = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'release-readme.txt'))
$readme = $readme.Replace('{{version}}', $version) -replace "`r?`n", "`r`n"
[IO.File]::WriteAllText((Join-Path $folder 'LEIA-ME.txt'), $readme, (New-Object Text.UTF8Encoding $true))
node (Join-Path $PSScriptRoot 'licenses.cjs') (Join-Path $folder 'LICENCAS-DE-TERCEIROS.txt')
Assert-Success 'License list'

$zip = Join-Path $out "$name.zip"
Compress-Archive -Path $folder -DestinationPath $zip -CompressionLevel Optimal
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
[IO.File]::WriteAllText("$zip.sha256", "$hash  $name.zip`n", $utf8)

$signature = & (Join-Path $web 'release-tool\target\release\release-tool.exe') sign $PrivateKey $exe $version
Assert-Success 'Signing'
$manifest = @{ version = $version; signature = ($signature -join "`n") }
if ($Linux) {
	$package = "Capicorte-v$version-linux-x64.tar.gz"
	foreach ($file in 'capicorte-linux-x64', $package, "$package.sha256") { Copy-Item (Join-Path $Linux $file) $out }
	# The word in the comment keeps the apps of the two systems apart
	$signature = & (Join-Path $web 'release-tool\target\release\release-tool.exe') sign $PrivateKey (Join-Path $out 'capicorte-linux-x64') "linux $version"
	Assert-Success 'Signing for Linux'
	$manifest.signature_linux = $signature -join "`n"
}
[IO.File]::WriteAllText((Join-Path $out 'latest.json'), ($manifest | ConvertTo-Json), $utf8)
"Built: $out"

if ($Publish) {
	$files = $zip, "$zip.sha256", $exe, (Join-Path $out 'latest.json')
	if ($Linux) { $files += 'capicorte-linux-x64', $package, "$package.sha256" | ForEach-Object { Join-Path $out $_ } }
	gh release create "v$version" @files --repo $Repo --title "Capicorte $version" --notes $Notes
	Assert-Success 'Publishing'
}
