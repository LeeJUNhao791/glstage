# 真实 GLB 试用

[English](real-asset-trial.md)

安装版 glstage `0.1.0-preview.1` 用三个公开来源的模型各生成了七张 PNG。A Beautiful Game 实际走通了两种压缩路径，Coffeemat 验证了遇到暂未支持的必需 Meshopt 扩展时的退出行为。

## 在 Windows 复现

用 PowerShell 7 和 Node.js 22 或更新版本，在空目录中运行以下命令。准备阶段下载发布包、npm 依赖、Chromium 和四个已固定版本的 GLB。渲染阶段访问本地输入和回环服务。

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

核对每次运行的 stdout JSON 和 `report.json`。保持 `report.html` 与 `views/` 的相对位置，即可离线打开报告。成功报告包含七张 640×640 视角图。

## 实测结果

下表记录每个资产的首次试用结果。环境为 Windows x64、Node.js `22.14.0`、Playwright `1.65.2`、Chromium `159.0.8154.6`（revision `1255`）、Three.js `0.187.0` 和 ANGLE/SwiftShader。进程耗时含启动、渲染和报告写入。

| 模型 | 退出码 | 进程耗时（ms） | PNG 视角 | Draco 调用 | KTX2 调用 |
| --- | ---: | ---: | ---: | --- | --- |
| A Beautiful Game | 0 | 49,998.7609 | 7 | `8/8` | `33/33` |
| Fox | 0 | 8,774.2836 | 7 | `not-used` | `not-used` |
| Lantern | 0 | 3,773.554 | 7 | `not-used` | `not-used` |
| Coffeemat | 2 | 367.4031 | 0 | `not-used` | `not-used` |

A Beautiful Game 将两种扩展均声明为必需，GLB 中有 15 个带 Draco 扩展的图元，引用 8 个不同的 buffer view，另有 33 个不同的 KTX2 图像载荷。运行时单独记录了 8 次 Draco 网格解码成功和 33 次 KTX2 纹理调用成功，两个解码器 WASM 均经回环请求返回 HTTP 200。Coffeemat 需要 `EXT_meshopt_compression`，在启动 Chromium 前返回 `unable`。

本轮验证覆盖 Chromium 软件渲染下的固定灯光、七个视角和初始姿态。物理 GPU、动画播放、作者预期外观、通用格式符合性及耗时稳定性都超出本次证据覆盖范围。

## 资产署名

- **A Beautiful Game** — © 2020 ASWF / MaterialX Project（原模型）、© 2022 Ed Mackey（glTF 转换），CC BY 4.0。[上游署名](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/ABeautifulGame/README.md)、[许可](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/ABeautifulGame/LICENSE.md)。
- **Fox** — PixelMannen（模型，CC0 1.0）、© 2014 tomkranis（绑定和动画）、© 2017 @AsoboStudio 和 @scurest（glTF 转换）。绑定、动画和转换使用 CC BY 4.0。[上游署名](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Fox/README.md)、[许可](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Fox/LICENSE.md)。
- **Lantern** — © 2017 Microsoft / sbtron（初始版本），CC0 1.0。本次使用普通 GLB。[上游署名](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Lantern/README.md)、[许可](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Lantern/LICENSE.md)。
- **Coffeemat** — Roman Red，CC BY 4.0。本次使用 Three.js 上游已由 gltfpack 导出的版本。[Three.js 示例源码](https://github.com/mrdoob/three.js/blob/9bf6d406a111e04d3cd7bb0bf772e5f575842420/examples/webgl_loader_gltf_compressed.html)、[作者和许可元数据](https://api.sketchfab.com/v3/models/7fb196a40a6e4697aad9ca2f75c8b33d)。