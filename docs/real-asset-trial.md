# Real GLB trial

[中文](real-asset-trial.zh-CN.md)

Installed glstage `0.1.0-preview.1` rendered three sourced GLBs with seven PNG views each. A Beautiful Game exercised both compression paths. Coffeemat exercised the unsupported Meshopt path.

## Reproduce on Windows

Start in an empty directory with PowerShell 7 and Node.js 22 or newer. The setup downloads the release package, its npm dependencies, Chromium and four pinned GLBs. Rendering uses local input and loopback.

```powershell
$ErrorActionPreference = 'Stop'
$tgz = 'glstage-0.1.0-preview.1.tgz'
$release = 'https://github.com/LeeJUNhao791/glstage/releases/download/v0.1.0-preview.1'
curl.exe -fLsS "$release/$tgz" -o $tgz
if ((Get-FileHash $tgz -Algorithm SHA256).Hash -ne 'a491fc1b65cb24b5cec155065d1a0640ff70abc6cb0b9b503cb09a5df78de6da') { throw 'Package hash mismatch' }
npm install "./$tgz"
if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location).Path 'browsers'
npx playwright install chromium --only-shell
if ($LASTEXITCODE -ne 0) { throw 'Chromium install failed' }

$k = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models'
$t = 'https://raw.githubusercontent.com/mrdoob/three.js/9bf6d406a111e04d3cd7bb0bf772e5f575842420/examples'
$cases = @(
  @('ABeautifulGame', "$k/ABeautifulGame/glTF-Binary-KTX-ETC1S-Draco/ABeautifulGame.glb", 'd950162d41e0064be9dfac0c09d80c7a23719a37af37f08cd79385b8af0af0c1', 0),
  @('Fox', "$k/Fox/glTF-Binary/Fox.glb", 'd97044e701822bac5a62696459b27d7b375aada5de8574ed4362edbba94771f7', 0),
  @('Lantern', "$k/Lantern/glTF-Binary/Lantern.glb", 'a79458c4b02d695187a952f23a63b8bf278e7bc3d316a3c2a314f2d6974181f1', 0),
  @('Coffeemat', "$t/models/gltf/coffeemat.glb", '2cf091a8a32da5fc495f64beb02b1155fc57c0c9d3ef871ebce67981dedddf69', 2)
)
foreach ($case in $cases) {
  $name, $url, $sha256, $expected = $case
  $model = "$name.glb"
  curl.exe -fLsS $url -o $model
  if ((Get-FileHash $model -Algorithm SHA256).Hash -ne $sha256) { throw "$name hash mismatch" }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  & .\node_modules\.bin\glstage.cmd $model --out "$name-report" 1> "$name.stdout.json" 2> "$name.stderr.log"
  $exit = $LASTEXITCODE
  $sw.Stop()
  "$name exit=$exit elapsedMs=$($sw.Elapsed.TotalMilliseconds)"
  if ($exit -ne $expected) { throw "$name returned unexpected exit $exit" }
  $report = Get-Content "$name-report/report.json" -Raw | ConvertFrom-Json
  if ($report.input.sha256Before -ne $sha256 -or $report.input.sha256After -ne $sha256) { throw "$name input changed" }
}
```

Compare each stdout JSON with its `report.json`. Keep `report.html` next to `views/` and open it offline. A successful report displays seven 640×640 views.

## Observed results

The table records the first run for each asset on Windows x64 with Node.js `22.14.0`, Playwright `1.65.2`, Chromium `159.0.8154.6` (revision `1255`) and Three.js `0.187.0` under ANGLE/SwiftShader. The wall times include startup, rendering and report writes.

| Sample | Exit | Wall time (ms) | PNG views | Draco calls | KTX2 calls |
| --- | ---: | ---: | ---: | --- | --- |
| A Beautiful Game | 0 | 49,998.7609 | 7 | `8/8` | `33/33` |
| Fox | 0 | 8,774.2836 | 7 | `not-used` | `not-used` |
| Lantern | 0 | 3,773.554 | 7 | `not-used` | `not-used` |
| Coffeemat | 2 | 367.4031 | 0 | `not-used` | `not-used` |

A Beautiful Game declared both extensions as required. Its GLB had 15 Draco-tagged primitives referencing eight distinct buffer views, and 33 distinct embedded KTX2 image payloads. The runtime separately recorded 8 completed Draco mesh calls and 33 completed KTX2 texture calls. Both decoder WASM requests returned HTTP 200 on loopback. Coffeemat returned `unable` before Chromium launch because it requires `EXT_meshopt_compression`.

The trial covers fixed lighting, seven views and the initial pose in Chromium software rendering. Physical GPUs, animation playback, author-intended appearance, general format conformance and repeatable timing are outside the evidence from these runs.

## Asset credits

- **A Beautiful Game** — © 2020 ASWF / MaterialX Project (original model), © 2022 Ed Mackey (glTF conversion), CC BY 4.0. [Upstream credits](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/ABeautifulGame/README.md), [license](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/ABeautifulGame/LICENSE.md).
- **Fox** — PixelMannen (model, CC0 1.0), © 2014 tomkranis (rigging and animation), © 2017 @AsoboStudio and @scurest (glTF conversion). Rigging, animation and conversion are CC BY 4.0. [Upstream credits](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Fox/README.md), [license](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Fox/LICENSE.md).
- **Lantern** — © 2017 Microsoft / sbtron (initial version), CC0 1.0. This run uses the ordinary GLB. [Upstream credits](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Lantern/README.md), [license](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Lantern/LICENSE.md).
- **Coffeemat** — Roman Red, CC BY 4.0. This run uses the existing gltfpack export from Three.js. [Three.js demo source](https://github.com/mrdoob/three.js/blob/9bf6d406a111e04d3cd7bb0bf772e5f575842420/examples/webgl_loader_gltf_compressed.html), [creator and license metadata](https://api.sketchfab.com/v3/models/7fb196a40a6e4697aad9ca2f75c8b33d).