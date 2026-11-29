param(
    [Parameter(Mandatory = $true)][string]$Evidence,
    [Parameter(Mandatory = $true)][string]$Sdk,
    [Parameter(Mandatory = $true)][string]$Jdk
)
$ErrorActionPreference = 'Stop'
$Evidence = (Resolve-Path -LiteralPath $Evidence).Path
$app = Join-Path $Evidence 'contador.html'
if (!(Test-Path -LiteralPath $app -PathType Leaf)) { throw 'Falta contador.html generado en el AVD' }
$project = Split-Path -Parent $PSScriptRoot
$source = Join-Path $project 'tests/android-webview'
$buildTools = Join-Path $Sdk 'build-tools/36.0.0'
$android = Join-Path $Sdk 'platforms/android-37.0/android.jar'
$adb = Join-Path $Sdk 'platform-tools/adb.exe'
$port = 15457
if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw 'El puerto ADB de pruebas está ocupado' }
$build = Join-Path $env:TEMP ('termuxoc-webview-'+[Guid]::NewGuid().ToString('N'))
$classes = Join-Path $build 'classes'
$dex = Join-Path $build 'dex'
New-Item -ItemType Directory -Path $classes,$dex | Out-Null
$env:JAVA_HOME = $Jdk
function Run($Tool, [string[]]$Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Falló $Tool ($LASTEXITCODE)" }
}
Run (Join-Path $Jdk 'bin/javac.exe') @('-source','8','-target','8','-encoding','UTF-8','-classpath',$android,'-d',$classes,(Join-Path $source 'CounterCheck.java'))
$compiled = @(Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class' | ForEach-Object { $_.FullName })
Run (Join-Path $buildTools 'd8.bat') (@('--lib',$android,'--min-api','23','--output',$dex) + $compiled)
$unsigned = Join-Path $build 'unsigned.apk'
$aligned = Join-Path $build 'aligned.apk'
$apk = Join-Path $build 'contador-ensayo.apk'
Run (Join-Path $buildTools 'aapt2.exe') @('link','--manifest',(Join-Path $source 'AndroidManifest.xml'),'-I',$android,'--min-sdk-version','23','--target-sdk-version','35','-o',$unsigned)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$package = [IO.Compression.ZipFile]::Open($unsigned, [IO.Compression.ZipArchiveMode]::Update)
try {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($package,(Join-Path $dex 'classes.dex'),'classes.dex') | Out-Null
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($package,$app,'assets/contador.html') | Out-Null
} finally { $package.Dispose() }
Run (Join-Path $buildTools 'zipalign.exe') @('-f','4',$unsigned,$aligned)
$key = Join-Path $build 'prueba.p12'
$pass = [Guid]::NewGuid().ToString('N')
Run (Join-Path $Jdk 'bin/keytool.exe') @('-genkeypair','-keystore',$key,'-storepass',$pass,'-keypass',$pass,'-alias','ensayo','-keyalg','RSA','-keysize','2048','-validity','7','-dname','CN=Prueba local TermuxOC')
Run (Join-Path $buildTools 'apksigner.bat') @('sign','--ks',$key,'--ks-pass',"pass:$pass",'--out',$apk,$aligned)
$permissions = & (Join-Path $buildTools 'aapt2.exe') dump permissions $apk
if ($LASTEXITCODE -ne 0 -or ($permissions -match 'uses-permission')) { throw 'El APK de ensayo debe carecer de permisos Android' }

Run $adb @('-P',"$port",'start-server')
$target = @('-P',"$port",'-s','127.0.0.1:5575')
$installed = $false
try {
    Run $adb @('-P',"$port",'connect','127.0.0.1:5575')
    $avd = & $adb @target shell getprop ro.boot.qemu.avd_name
    if ($avd -ne 'TermuxOC_Lab') { throw 'ADB no apunta a TermuxOC_Lab' }
    $existing = & $adb @target shell pm path dev.termuxoc.countercheck
    if ($existing -match '^package:') { throw 'Ya existe una app con el identificador del ensayo' }
    Run $adb ($target + @('install','--no-streaming',$apk))
    $installed = $true
    Run $adb ($target + @('shell','am','start','-W','-n','dev.termuxoc.countercheck/.CounterCheck'))
    $appPid = & $adb @target shell pidof dev.termuxoc.countercheck
    if ($LASTEXITCODE -ne 0 -or $appPid -notmatch '^\d+$') { throw 'No se pudo verificar el proceso de esta corrida' }
    $deadline = (Get-Date).AddSeconds(30)
    $result = $null
    do {
        $result = & $adb @target logcat -d "--pid=$appPid" -s 'TermuxOCCounter:I' '*:S' | Select-String 'TermuxOCCounter: (PASS|FAIL)' | Select-Object -Last 1
        if ($result) { break }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    if (!$result -or $result.Line -notmatch 'PASS 5/5') { throw "WebView no aprobó el ensayo. $result" }
    $hash = (Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash.ToLower()
    @("sha256=$hash", $result.Line) | Set-Content -LiteralPath (Join-Path $Evidence 'webview.txt') -Encoding utf8
    node -e 'const {execFileSync}=require("node:child_process"); require("node:fs").writeFileSync(process.argv[2],execFileSync(process.argv[1],["-P","15457","-s","127.0.0.1:5575","exec-out","screencap","-p"],{maxBuffer:8388608}));' $adb (Join-Path $Evidence 'app-android.png')
    if ($LASTEXITCODE -ne 0) { throw 'Falló la captura del AVD' }
    Write-Output $result.Line
} finally {
    if ($installed) { & $adb @target uninstall dev.termuxoc.countercheck }
    & $adb -P $port kill-server
}
