# XSXB Animation Director

一个本地运行的浏览器动画导演台：把你有权使用的免费动作素材交给 Agent 载入，在动作库中预览，拖入时间轴、调速和非破坏修剪，最后导出 MP4 或透明八方向 PNG 序列。

## 项目边界

- 仓库只发布工具代码，不附带任何 GLB、FBX、动作库、角色模型或商店素材。
- 素材下载、依赖安装、格式转换、manifest 登记和运行验证交给用户自己的 Agent。
- 用户可以提供自己的 3D 模型，让 Agent 通过多轮聊天调整骨架映射、蒙皮、接地和道具挂点。换皮不承诺一次成功。
- 换皮完成后，可以从 WebApp 一键导出八方向动画。

## 截图

![无素材启动与 Agent 载入提示](docs/images/01-empty-library.png)

![动作拖入时间轴并进行非破坏修剪](docs/images/02-timeline-trim.png)

![批量选择动作并导出透明八方向序列](docs/images/03-eight-direction-export.png)

## 交给 Agent 启动

克隆仓库后，不需要自己研究 Node.js、构建命令或转换工具。把仓库交给你的 Agent，并发送：

> 请安装并启动 XSXB Animation Director。检查缺失依赖，运行测试和构建；不要下载或提交任何动作素材。

项目附带 [AGENTS.md](AGENTS.md)，Agent 会从中读取安装、素材导入和验收规则。

## 免费动作素材来源

### Itch.io：提供直接链接

- [Universal Animation Library — Quaternius](https://quaternius.itch.io/universal-animation-library)（免费 Standard 版，CC0）
- [Universal Animation Library 2 — Quaternius](https://quaternius.itch.io/universal-animation-library-2)（免费 Standard 版，CC0）
- [KayKit Character Animations — Kay Lousberg](https://kaylousberg.itch.io/kaykit-character-animations)（免费版，CC0）

下载前仍应查看来源页的当前许可证与版本说明。

### Unity Asset Store：只列名称

- `Human Melee Animations FREE` — Kevin Iglesias
- `RPG Animations Pack FREE` — DoubleL
- `Free Sword Animation` — EEJANAI Team

Unity Asset Store 下载内容不属于本仓库，也不得通过本仓库重新分发。

## 下载后如何载入 WebApp

### Itch.io 或普通压缩包

把下载文件路径告诉 Agent：

> 我已经下载了 `<素材包名称>`，文件位于 `<下载文件路径>`。请检查许可证和文件结构，将动作转换并载入 XSXB Animation Director。保留作者、包名和源文件记录，完成后验证预览、拖入时间轴、修剪和视频导出。不要提交原始或转换后的素材。

### Unity Asset Store

先在自己的 Unity 账号中获取并下载素材，然后告诉 Agent 包名及所在 Unity 工程：

> 我已经在 Unity 工程 `<工程路径>` 中下载了 `<完整包名>`。请定位该包，提取可用模型和动作，转换后载入 XSXB Animation Director，并完成浏览器验证。不要把 Asset Store 文件提交到仓库。

Agent 会把浏览器使用的本地产物写入被 Git 忽略的 `public/local-assets/`，并生成 `public/local-assets/animation-packs.json`。具体格式见 [本地素材包规范](docs/asset-pack-manifest.md)。

## 用自己的模型换皮

把模型交给 Agent：

> 请把当前动作迁移到 `<我的模型路径>`。允许通过多轮调整骨架映射、蒙皮、接地和道具挂点，不要求第一次成功。每轮都在 WebApp 中验证预览和时间轴；确认稳定后再验证 MP4 与八方向导出。

模型、贴图、校准数据和导出结果都保留在用户本地，不进入开源仓库。

## 功能

- 动作库预览，以及拖入时间轴后才正式添加；
- 时间轴片段重排、调速、复制、删除和非破坏修剪；
- 镜头、画布比例、背景、像素化和三渲二预览；
- H.264 MP4 导出；
- 多动作透明八方向 PNG 序列及 `manifest.json` 导出；
- 骨架姿势与蒙皮权重校准，用于多轮换皮调整。

## 开发与验证

这些命令主要供 Agent 和贡献者使用：

```powershell
npm ci
npm test
npm run build
npm run assets:validate
npm run release:check
```

## 许可证

工具源代码使用 [MIT License](LICENSE)。第三方依赖见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。MIT 不覆盖用户下载的动作、模型、贴图、Unity Asset Store 内容或其他第三方素材。
