# MACHUN1-CN

> [!IMPORTANT]
> 国服版已并入统一版 MACHUN1。后续更新和下载请前往[统一版仓库](https://github.com/MAK1MAAaa/MACHUN1)和[统一版 Releases](https://github.com/MAK1MAAaa/MACHUN1/releases)。
>
> 旧国服版 `v1.1.1` 与统一版 `v1.0.0` 使用各自的版本号。旧版 IPA 仍可从[历史 Releases](https://github.com/MAK1MA27/MACHUN1-CN/releases)下载。

MACHUN1-CN 是中二节奏国服落雪成绩工作台，支持本机网页与 iPhone。可以通过落雪 Token 同步或导入 CSV、JSON，并使用 B30/B50 分析、定数表、版本称号进度和图片导出。

内置曲库来自 **2026-12-06** 获取的《中二节奏 2027》落雪国服快照，包含 **1,414 首曲目、5,738 张常规谱面**。BAS、ADV、EXP、MAS 各 1,414 张，ULT 82 张，所有收录谱面均有定数。[曲库快照与来源](src/data/catalog-sources.json)

## 界面预览

### 网页 · BEST 30

![网页端的页眉导航与完整 BEST 30 分表预览](docs/previews/redesign-desktop.png)

### 手机 · 称号

<img src="docs/previews/redesign-mobile.png" width="390" alt="手机端的版本称号进度、达成曲绘和悬浮导航">

截图使用演示成绩。

## 快速开始

使用 **Node.js 24.x** 和 **pnpm 10.15.0**。在项目根目录安装并启动工作台。

```bash
pnpm install --frozen-lockfile
pnpm start
```

服务仅监听本机回环地址。在启动终端按 **Ctrl+C** 停止。[打开本机工作台](http://127.0.0.1:4399/)

## 绑定与导入

打开右上角的「设置」，在「成绩来源」填写落雪的中二节奏个人 API Token，绑定后点击「同步成绩」。也可在同一位置导入落雪成绩 CSV 或个人成绩 JSON，单个文件最大 10 MB。

同步与导入支持 BAS、ADV、EXP、MAS、ULT，保留来源提供的 CLEAR、FC、AJ、AJC 等标记。[使用指南](docs/usage.md#sync) · [落雪个人 API](https://maimai.lxns.net/docs/api/chunithm#个人-api)

## 浏览与导出

网页通过页眉切换板块并打开右侧的「设置」。导航空间充足时横排四项，较窄时变成两行两列。手机点击右下角的「导航」展开选项。

- **BEST 30** 在首屏预览完整分表，点击卡片查看歌曲详情。空位按零计入平均值。B30、AJ B30、候选 20 和 B50 均统计定数 13.0 及以上的 EXP、MAS、ULT。
- **全部成绩** 支持按曲名、别名或 ID 搜索。点击曲名可查看各难度的定数、上线日期和成绩，也可编辑个人别名。
- **定数表** 可查看指定定数或当前等级下的全部定数，支持封面和成绩模式。点击曲绘可打开歌曲详情。
- **称号** 按歌曲初出版本查看 SPIRIT、TRIBUTE、LEGEND 的各难度进度。曲绘按等级分组，组内按定数降序，达成目标后显示绿色覆盖。[称号规则](docs/usage.md#titles)

可导出 B30、AJ B30、B30 + 候选 20、B50 和定数表图片。B30 和 B50 系列图片使用已绑定的落雪昵称。B50 将国服当前版本曲目和旧曲分区统计。[Rating 与导出规则](docs/usage.md#records)

## 本地数据

SQLite 数据库位于 `.machun.local/`。已有数据库会在启动时自动升级，国服曲库收录的历史成绩会按国服定数重新计算 Rating。未收录谱面的旧成绩仍留在原数据库。

在「设置」的「本地数据」中点击「下载封面」，可将落雪曲绘缓存到 `cover-cache/`。再次点击可补下载缺失项。[封面说明](docs/usage.md#cover-cache) · [本机配置与恢复](docs/local.md)

## iPhone 应用

iPhone 版支持 iOS 17 及以上。页面沿用移动网页版，成绩和封面保存在应用沙箱内，落雪 Token 存在 Keychain。

旧国服版的 IPA 未签名，下载后需要自行签名，再安装到设备。[下载旧国服版 IPA](https://github.com/MAK1MA27/MACHUN1-CN/releases/latest/download/MACHUN1-CN-unsigned.ipa) · [IPA 构建与签名](docs/local.md#ios-build)

## 开发

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动开发环境，网页端口 4399，API 端口 4398 |
| `pnpm test` | 运行逻辑和 SQLite 集成测试 |
| `pnpm build` | 运行 TypeScript 检查并构建前端 |
| `pnpm browser:install` | 安装浏览器测试所需的 Chromium |
| `pnpm test:browser` | 在 Chromium 中验证工作台 |
| `pnpm catalog:refresh 24000 2026-12-06` | 从落雪公开 API 刷新指定国服版本的曲库快照 |

前端使用 React、TypeScript 和 Vite，服务端使用 Node.js 内置 SQLite。[曲库维护](docs/usage.md#development)

## 许可证与素材

项目代码采用 [Apache License 2.0](LICENSE)。MACHUN1-CN 与 SEGA CORPORATION、华立科技及落雪无隶属关系。CHUNITHM 商标、曲绘、歌曲及外部数据归各自权利人所有。
