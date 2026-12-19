# glstage

[![CI](https://github.com/LeeJUNhao791/glstage/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/LeeJUNhao791/glstage/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/LeeJUNhao791/glstage?include_prereleases)](https://github.com/LeeJUNhao791/glstage/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

用固定的无头 Chromium 和 Three.js 场景渲染本地自包含 GLB，输出 7 个方向的 PNG、JSON 结果和可离线打开的 HTML 报告。

当前为 `0.1.0-preview.2` 预览版，不使用模型 API、付费服务或 LLM。[English](README.md)

![glstage 本地 CLI 边界、固定无头 Chromium + Three.js 场景、7 视图离线报告结构与三态退出码示意图](docs/assets/glstage-demo.svg)

*示意图：展示 CLI 流程、固定场景条件、离线报告目录结构与三态退出码（非实机渲染截图）。*

![glstage 0.1.0-preview.2 15 秒离线命令行演示：版本信封、UNC 路径拦截、缺少 Chromium rev 1255 的诚实边界及 glstage-diff 合成报告对比](docs/assets/glstage-demo.gif)

*15 秒离线命令行回放由本地 `0.1.0-preview.2` 真实运行输出渲染生成（步骤 5 使用合成 `report.json` 夹具；当前环境缺少 `chromium_headless_shell-1255`，未进行实时 WebGL 截图）。完整脱敏逐字记录见 [glstage-demo-transcript.txt](docs/assets/glstage-demo-transcript.txt)。*

## 安装和运行

需要 Node.js 22 及以上。从源码运行：

```sh
npm ci
npm run install:browser
node bin/glstage.js ./model.glb --out ./model-report
```

从尚未发布的安装包运行：

```sh
npm install /path/to/glstage-0.1.0-preview.2.tgz
npx playwright install chromium --only-shell
npx glstage ./model.glb --out ./model-report
```

安装浏览器需要联网；实际渲染只访问本次运行的本地服务、包内解码器和输入资产。CLI 不会自动下载浏览器。Linux 需安装系统依赖，可执行 `npx playwright install --with-deps chromium --only-shell`。可通过 `PLAYWRIGHT_BROWSERS_PATH` 指定浏览器保存位置，安装和运行时保持一致。

输出目录须为新目录或空目录。输入不被修改。标准输出始终为同一结构的 JSON；`--help` 和 `--version` 也返回 JSON。输出目录不可写时，错误仍通过标准输出返回。

## 结果含义

| 退出码 | 状态 | 含义 |
| --- | --- | --- |
| 0 | `pass` | 本次限定范围内加载和 7 个视图完成，未捕获错误。 |
| 1 | `fail` | 确认的内容、加载器、解码器或渲染错误。 |
| 2 | `unable` | 输入不支持、浏览器/WebGL 不可用、超时、读写失败等，无法得出内容结论。 |

目录中包含 `report.json`、`report.html` 和 `views/*.png`。HTML 无远程脚本、字体、样式或图片，保留相对位置即可离线查看。报告记录输入前后 SHA-256、工具/Node/系统/Chromium/Three.js 版本、浏览器可执行文件路径与哈希、renderer/vendor、启动配置、请求记录、控制台/页面/加载错误，以及截图哈希。

### 离线 7 视图 PR 对比（`glstage-diff`）

无需启动 Chromium，即可离线对比两个已有的 `glstage` 报告目录：

```sh
node bin/glstage-diff.js ./before-report ./after-report --out ./diff-report
# 或安装后执行：
npx glstage-diff ./before-report ./after-report --out ./diff-report
```

`glstage-diff` 对输入目录严格只读，对 `--out` 仅允许新建目录，并沿用与 `glstage` 相同的本地路径 / UNC 校验。输出确定性、无主机路径泄漏的 `diff.json` 与可直接粘贴到 GitHub PR 的 `pr-comment.md`，对比状态、Draco/KTX2 解码状态、错误与警告计数、全部 7 个视图 PNG 的 SHA-256 与像素统计变化，并在 `after` 报告存在解码、Meshopt、空几何或视觉风险提示时生成结构化 `repair_hints`。

两份报告都有视图时，工具版本、记录的渲染环境与固定场景设置必须一致；身份信息缺失或不一致会在创建输出前返回 `2 / unable`。没有视图的加载失败报告仍可对比状态与解码恢复情况。PNG 哈希变化只说明字节不同，不能据此认定视觉缺陷。

Draco 单独记录**网格**解码，KTX2 单独记录**纹理**加载/转码；声明扩展不等于实际完成解码。错误来自真实加载路径，本地解码器资源不可用归为环境问题。

## 固定条件与限制

- 锁定 Playwright `1.65.2` 和 Three.js `0.187.0`，使用配套 Chromium 和明确指定的 SwiftShader 软件渲染。**不代表物理 GPU 兼容性验证**。
- 640×640、设备缩放 1、sRGB、`#eeeeee` 背景、固定半球/主/补光、45°透视相机，按场景边界统一取景。
- 前后左右上下及等轴视角。glTF Y 轴向上，正面为 +Z；停在初始姿态。资产自带灯光与相机不用于报告场景。
- 仅支持本地 glTF 2.0 `.glb`，buffer/image 必须自包含。允许嵌入 `data:`，不允许外部文件和 URL。暂不支持 Meshopt 压缩，最大输入 128 MiB。
- 输入和输出路径均在资产/报告文件读写前拒绝显式 UNC 共享，包括正斜杠、反斜杠和扩展 UNC 写法。保留普通本地盘符及本地 `\\?\E:\...` 盘符路径；不识别映射网络盘，也不提供完整的符号链接文件系统隔离，请选择真正的本地路径。
- 不支持的必需扩展返回 `unable`；未知可选扩展提示风险。此工具不代替完整 glTF 结构验证器。
- 无基线的像素统计仅为风险提示，黑色、无纹理、透明或低对比材质不会仅因外观统计而失败。没有可渲染几何的场景属于内容失败。
- `pass` 不保证作者预期外观、全部 shader/材质问题、动画播放、真实尺寸、其他引擎/浏览器、移动设备或硬件驱动表现。场景没有环境贴图，反射/透射材质可能与作者预期展示不同。
- 浏览器网络被限制到单次运行的本地源与嵌入资源，服务只暴露允许的包内资源和资产字节。预览版不提供面向恶意资产的安全隔离能力。

[真实 GLB 试用案例与复现步骤](docs/real-asset-trial.zh-CN.md)。

## 开发

```sh
npm test
npm pack
```

测试执行真实 Chromium，覆盖黑色无纹理模型、损坏输入、不支持资源/扩展、浏览器缺失，以及真实 Draco/KTX2 加载路径的损坏二进制。测试 fixture 为合成数据，不能代表真实资产覆盖率。外部验证包保留真实来源资产及许可，npm 包不附带模型。

源码采用 MIT；依赖保留各自许可。参与贡献与安全边界说明见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [SECURITY.md](SECURITY.md)。
