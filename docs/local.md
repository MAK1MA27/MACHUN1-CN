# 本机运行

工作台和 API 只监听本机回环地址。使用 Node.js 24.x 和 pnpm 10.15.0，在项目根目录运行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm start
```

首次启动会创建 `.machun.local/machun1.sqlite` 并加载内置国服曲库。停止服务时，在启动终端按 **Ctrl+C**。[打开本机工作台](http://127.0.0.1:4399/)

展开「成绩来源」，填写落雪个人 API Token 并绑定。之后点击「同步成绩」即可复用绑定。[绑定与导入指南](usage.md#sync)

## 可选配置

在项目根目录的 `.env` 中填写配置，终端环境变量优先。修改后重启本机服务。[配置模板](../.env.example)

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `MACHUN_PORT` | `start` 为 4399，`preview` 为 4400 | 本机服务端口 |
| `MACHUN_DATA_DIR` | `.machun.local` | SQLite 与旧版迁移副本的保存位置。相对路径以项目根目录为基准 |

<a id="restore-data"></a>

## 恢复旧成绩与备份

- **已有 SQLite**。继续使用原数据目录。曲库内的旧成绩按国服定数计算，曲库外的旧记录仍保存在原数据库。
- **旧 MySQL 工作区**。在旧版导出备份，在工作台的「本地数据」中选择「导入备份」。导入使用当前曲库匹配谱面，并替换当前工作台的成绩与个人别名。
- **旧版浏览器存储**。在原浏览器打开原先的本机地址，工作台会尝试一次性导入曲库内的旧成绩与个人别名，并保留原副本。
- **旧版落雪绑定**。如果数据目录中已有早期版本的绑定文件，首次读取来源时会将落雪绑定迁入 SQLite。

「导出备份」保存工作台内的成绩与个人别名。需要一并保留曲库外的历史成绩、绑定和导出昵称时，先停止服务，再复制整个数据目录。数据目录包含落雪 Token，请妥善保管。

## 开发与验证

```bash
pnpm dev
pnpm test
pnpm build
```

`pnpm dev` 的网页端口为 4399，API 端口为 4398。网页通过 Vite 代理访问 API。构建后可用 `pnpm preview` 在本机预览，默认端口为 4400。

浏览器验证使用 Playwright Chromium。执行 `pnpm browser:install` 后运行 `pnpm test:browser`。

<a id="ios-build"></a>

## 构建 iPhone 应用

在安装了 Xcode 的 Mac 上，安装项目依赖后在项目根目录执行以下命令。应用最低支持 iOS 17。

```bash
pnpm ios:ipa
```

输出为 `release/ios/MACHUN1-CN-unsigned.ipa`。真机安装需要 Apple 签名和与 `com.mak1ma.machun1cn` 匹配的描述文件。已有 Xcode 导出配置时，可让脚本归档并导出签名包。

```bash
MACHUN_IOS_DEVELOPMENT_TEAM=YOUR_TEAM_ID \
MACHUN_IOS_EXPORT_OPTIONS=/path/to/ExportOptions.plist \
pnpm ios:ipa
```

签名包输出为 `release/ios/MACHUN1-CN.ipa`。运行 `pnpm ios:simulator` 可构建模拟器应用。

iPhone 版内置曲库并独立保存成绩。落雪同步和远程曲绘需要联网，下载后的封面可离线使用。导入时通过系统文件选择器打开 CSV 或 JSON，备份可保存到「文件」，图片也可通过系统分享。
