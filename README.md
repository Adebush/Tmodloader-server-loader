# tModLoader Server Loader

> 泰拉瑞亚 tModLoader 专用服务器的 Web 管理面板。  
> 工坊模组浏览与一键安装、实时控制台、世界管理、文件管理，一套代码同时适配电脑与手机。  
> **面向所有简幻欢实例**，也适用于任何 Linux / Windows / macOS 主机。

<p>
  <img alt="node" src="https://img.shields.io/badge/Node.js-22.5%2B-3c873a" />
  <img alt="license" src="https://img.shields.io/badge/license-MIT-2563eb" />
  <img alt="tests" src="https://img.shields.io/badge/tests-24%20passed-0f9d58" />
</p>

![仪表盘](docs/assets/dashboard-light.png)

---

## 30 秒安装（推荐，需要终端）

> 如果实例**没有终端**、无法执行命令，直接看下面的 [简幻欢无终端模式](#简幻欢无终端模式只需要文件管理器)。

不需要会 Linux，也不需要知道服务器目录在哪：

```bash
curl -fsSL https://cdn.jsdelivr.net/gh/Adebush/Tmodloader-server-loader@main/install.sh -o install.sh
bash install.sh
```

> 国内网络更推荐上面的 jsDelivr 地址；如果它不可用，可换成
> `https://raw.githubusercontent.com/Adebush/Tmodloader-server-loader/main/install.sh`，
> 或直接 `git clone` 后运行 `bash install.sh`。

安装器会自动：

1. 检查 Node.js（没有就下载独立运行时，**不需要 root**）；
2. 下载面板并安装依赖；
3. **扫描整台机器**，列出所有 tModLoader 安装位置供你选（简幻欢文件管理器只能看 `/root` 也没关系）；
4. 询问端口（填简幻欢积分开通的端口）并生成密码；
5. 可选后台启动，最后打印访问地址与密码。

全自动模式：

```bash
bash install.sh --yes --port 12345
```

其它参数：`--tmod-dir`、`--dir`、`--password`、`--no-start`、`--scan-only`。

装完后如果简幻欢要求填写「启动命令」，填安装器打印的那行，通常是：

```bash
cd /root/tmodloader-panel && ./run.sh
```

`./run.sh` 使用安装时探测到的 Node 绝对路径，不依赖登录 shell 的 PATH；容器重启后由简幻欢守护进程负责拉起。

登录后如果仍未配置服务器，面板会弹出「自动扫描」向导（见下图），点一下即可：

![自动检测](docs/assets/setup-wizard.png)

---

## 项目介绍视频

[![项目介绍视频](video/poster.jpg)](video/tmodloader-server-loader-intro-1080p.mp4)

128 秒，1080p，无旁白。内容依次是：功能演示、优点与不足、AI 编写与维护说明、两种安装方式。

- 文件：[`video/tmodloader-server-loader-intro-1080p.mp4`](video/tmodloader-server-loader-intro-1080p.mp4)（16 MB）
- 封面：[`video/poster.jpg`](video/poster.jpg)
- 画面中的服务器、玩家、模组与日志均为本地演示数据；工坊条目来自 Steam 公开页面。

---

## 简幻欢无终端模式（只需要文件管理器）

如果你的简幻欢实例**没有终端**、无法执行 `curl`/`bash`，用这个模式：

简幻欢点「启动服务器」时会执行实例根目录的 `start.sh`，我们把 `start.sh` 换成一个引导脚本，它会自己把 Node、面板、游戏服一起拉起来，**不需要敲任何命令**。

三步：

1. 下载 [`start-panel.sh`](https://cdn.jsdelivr.net/gh/Adebush/Tmodloader-server-loader@main/start-panel.sh)（或直接复制仓库里的内容），把实例原来的 `start.sh` 重命名为 `start.original.sh`；
2. 上传本仓库的 [`start-panel.sh`](start-panel.sh)，重命名为 `start.sh`（或直接把内容粘贴进原 `start.sh`）；
3. 同目录新建 `panel.env`，写入：

```env
PANEL_PORT=12345
PANEL_PASSWORD=你的密码
TMOD_LAUNCH=dotnet tModLoader.dll -server -config serverconfig.txt
```

然后回控制台点「启动服务器」。首次会下载 Node 与面板（约 1–3 分钟），控制台会打印访问地址和密码。

特点：

- 简幻欢控制台输入的游戏指令（`say`/`save`/`kick`）会**自动转发**给游戏服；
- 面板打不开时自动退回「只启动游戏服务器」，不影响开服；
- 面板端口游戏端口互不影响，`PANEL_PORT` 独立；
- 更新面板只需把 `panel.env` 的 `PANEL_UPDATE` 设为 `1` 重启一次。

完整步骤、离线安装、排错见 **[docs/SIMPFUN_START_SH.md](docs/SIMPFUN_START_SH.md)**。

---

## 目录

- [功能](#功能)
- [界面](#界面)
- [快速开始](#快速开始)
- [配置 tModLoader](#配置-tmodloader)
- [工坊数据链路](#工坊数据链路)
- [搜索：召回与排序](#搜索召回与排序)
- [模组下载通道](#模组下载通道)
- [架构与目录](#架构与目录)
- [简幻欢部署](#简幻欢部署)
- [HTTP API](#http-api)
- [测试](#测试)
- [常见问题](#常见问题)
- [安全建议](#安全建议)
- [免责声明](#免责声明)
- [License](#license)

---

## 功能

### 创意工坊（核心）

- **面板内浏览**：工坊搜索、排序、分页、详情全部在面板里完成，不跳转 Steam 或 tModLoader 官网。
- **完整卡片信息**：名称、作者、简介、缩略图、标签、订阅数、收藏数、更新时间、文件大小、工坊 ID。
- **一键安装 / 一键更新**：安装结果实时进度，任务可在后台继续。
- **整合包**：支持 `.zip`（内含多个 `.tmod`）与单个 `.tmod` 批量导入；也支持按工坊 ID / 链接安装单个模组。
- **中文可搜**：内置常用中英对照别名（灾厄、瑟银、魔法存储、法狗、首领清单……），支持拼音、英文、部分关键词、作者名，并可手动补充别名。
- **按热度排序**：本地索引按订阅数排序，避免 Steam 默认「趋势」把冷门结果顶到前面。

### 零门槛部署

- **一键安装脚本**：自动找 Node、自动扫描 tModLoader、写配置、可选后台启动。
- **无终端启动模式**：用 `start.sh` 引导面板 + 游戏服，适合没有 shell 的游戏面板，控制台输入自动桥接。
- **自定义启动命令**：支持 `mise exec -- dotnet ...` 这类包装命令，兼容各家的 dotnet 安装方式。
- **面板内自动检测**：首次登录弹出向导，扫描 `/root`、`/home`、`/opt`、`/srv`、`/mnt` 等位置，按可用性打分，点选即用。
- 特别适合简幻欢这类「文件管理器只暴露 `/root`」的环境。

### 服务器状态与玩家

- 在线状态、CPU / 内存（进程级）、tModLoader 版本、端口、世界、运行时长、已加载 Mod 数、磁盘占用。
- 在线玩家列表与加入时间；从服务器日志实时解析加入 / 离开事件。

### 控制台

- WebSocket 实时日志（带级别高亮、过滤、自动滚动、指令历史）。
- 直接向服务器 stdin 发送指令：`say`、`save`、`kick`、`time`、`dawn` 等。
- 快捷指令按钮；手机端同样可用。

### 世界管理

- 读取 `.wld` 头部：世界名、种子、大小、难度、版本。
- 创建世界：名称、大小（小 / 中 / 大）、难度（经典 / 专家 / 大师 / 旅行）、世界邪恶、随机或自定义种子，内置特殊种子（醉酒世界、天顶、永恒领域、蜜蜂世界等）。
- 启用 / 重命名 / 删除 / 备份（`.wld` + `.bak` + `.twld` 打包 zip）/ 下载备份。

### 文件管理

- 浏览 tModLoader 根目录、`Mods`、`Worlds`、存档目录、面板备份目录。
- 上传、下载、重命名、删除、新建文件 / 文件夹、在线编辑文本文件（Ctrl/Cmd+S 保存）。
- 路径穿越防护、根目录隔离、文本大小限制。

### 部署

- 单进程、单端口、内置 SQLite，无外部数据库、无构建步骤。
- `PORT` 可配置，绑定 `0.0.0.0`，适配简幻欢的端口分配方式。
- 响应式：桌面侧边栏 / 手机底部导航；浅色白蓝、深色黑蓝，一键切换并记忆。

---

## 界面

| 工坊（深色） | 手机端 |
| --- | --- |
| ![工坊](docs/assets/workshop.png) | ![手机](docs/assets/mobile-workshop.png) |

| 设置（深色） |
| --- |
| ![设置](docs/assets/settings-dark.png) |

---

## 快速开始

### 方式一：一键安装（推荐）

见上方「30 秒安装」。脚本支持交互与 `--yes` 全自动，适用于所有 Linux 发行版与 macOS。

### 方式二：手动安装

#### 环境要求

- **Node.js >= 22.5**（使用内置 `node:sqlite`，无需编译原生模块）
- tModLoader 专用服务器（任意 1.4.4 版本）
- 可选：SteamCMD + 拥有泰拉瑞亚的 Steam 账号（用于工坊下载）

#### 安装

```bash
git clone https://github.com/Adebush/Tmodloader-server-loader.git tmodloader-server-loader
cd tmodloader-server-loader
npm install

cp .env.example .env
# 编辑 .env：至少设置 TMOD_DIR 与 PANEL_PASSWORD

npm start
# 或
./start.sh
```

打开 `http://服务器IP:3000`。

首次启动若未设置 `PANEL_PASSWORD`，面板会生成随机密码：

- 控制台输出一次
- 同时写入 `data/initial-password.txt`（权限 600）

登录后可在「设置 → 面板密码」修改。

### 反向代理（可选）

Nginx 需要放行 WebSocket：

```nginx
location / {
    proxy_pass         http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header   Upgrade $http_upgrade;
    proxy_set_header   Connection "upgrade";
    proxy_set_header   Host $host;
    proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto $scheme;
}
```

---

## 配置 tModLoader

在「设置 → 服务器路径」填写 **tModLoader 安装目录**（包含 `tModLoader.dll` 或 `tModLoaderServer` 的目录），例如：

- 简幻欢 / 宝塔 / VPS：`/home/container/tmodloader`
- 本地 Windows：`C:\tmodloader`
- Docker：`/opt/tmodloader`

面板会自动推导：

| 项目 | 默认位置 |
| --- | --- |
| Mods | `<TMOD_DIR>/Mods` |
| serverconfig.txt | `<TMOD_DIR>/serverconfig.txt` |
| Worlds | `<TMOD_DIR>/Worlds`，否则系统默认存档目录 |

启动方式自动识别：

1. `tModLoaderServer`（Linux 启动脚本）
2. `tModLoaderServer.exe`（Windows）
3. `start-tModLoaderServer.sh`
4. 兜底：`dotnet tModLoader.dll -server`

面板启动服务器时会自动创建缺失的 `serverconfig.txt`，并把控制台 stdin/stdout 接管到 Web 面板。

> 注意：同一端口只能有一个 tModLoader 实例。若容器自带开机启动的服务器进程，请先停用它，改由面板托管。

---

## 工坊数据链路

工坊页面由 Steam 社区服务端渲染（SSR）提供。面板直接解析页面内嵌的 `valve-ssr-data` JSON，取出 `QueryFiles` 的完整结果，**不需要 API Key**：

```
GET https://steamcommunity.com/workshop/browse/?appid=1281930&p=N&searchtext=灾厄
  └─ <script type="application/json" id="valve-ssr-data">
       └─ renderContext.queryData (double-encoded JSON)
            └─ queries[].state.data.results[]   ← 完整元数据
```

每条结果包含：`publishedfileid`、`title`、`short_description`、`preview_url`、`tags`、`subscriptions`、`views`、`favorited`、`time_created`、`time_updated`、`file_size`、作者昵称（来自 `creator_player_link_details`）。

数据源优先级：

1. **官方 Web API** `IPublishedFileService/QueryFiles`（配置了 `STEAM_API_KEY` 时）
2. **社区 SSR 页面**（默认，无需 Key）
3. **`ISteamRemoteStorage/GetPublishedFileDetails`**（按 ID 补全详情，无需 Key）
4. 失败时回退到本地缓存，并在 UI 标注数据来源

### 限流、缓存与降级

| 机制 | 实现 |
| --- | --- |
| 请求串行化 | 全局限速队列，默认 1.1 秒/请求（`STEAM_MIN_GAP_MS`） |
| 重试 | 429 / 5xx / 网络错误重试 2 次，指数退避 |
| 搜索结果缓存 | 进程内 10 分钟 TTL，按 `排序+查询` 键 |
| 元数据缓存 | SQLite 持久化，面板重启不丢；同步任务按页 upsert |
| 详情缓存 | 命中本地则不再请求；`refresh=1` 强制刷新 |
| 降级 | Steam 不可达 → 本地索引照常搜索；安装 → 本地面板提示上传 `.tmod` |
| 增量同步 | 后台任务按页抓取，可在同步期间继续使用面板 |

### 同步索引

首次使用建议同步一次：

- 面板「创意工坊 → 同步索引」，或
- `npm run sync -- --pages 565`

约 1 秒/页，565 页覆盖全部工坊条目；可随时中断，已抓取数据保留。

---

## 搜索：召回与排序

Steam 官方搜索对中文排序很差：实测搜索「灾厄」时，`Calamity Mod` 不在前 30 条，前几条甚至完全无关。因此面板采用 **本地索引 + 自建相关性排序 + Steam 补全召回** 的三段式方案。

### 索引字段

| 字段 | 来源 | 权重 |
| --- | --- | --- |
| `norm` | 标题（归一化：小写、去音调、去标点空格） | 100 |
| `alias_norm` | 别名（内置中英对照 + 用户添加） | 88 |
| `pinyin` | 标题与别名的全拼（`灾厄 → zaie`） | 52 |
| `initials` | 拼音首字母（`灾厄 → ze`） | 40 |
| `author_norm` | 作者 | 38 |
| `tags_norm` | 标签 | 30 |
| `desc_norm` | 简介全文 | 14 |

### 匹配与打分

- 每个 token 对每个字段取最佳匹配：完全相等 `1.0`、前缀 `0.9`、包含 `0.72`。
- 覆盖率加权：命中 token 越全，分数越高。
- **精确标题** +120；**精确别名** +130；标题前缀 +45；三者不叠加。
- 热度只作上限 60 分的平局加权，**永远无法压过真实标题/别名命中**。
- 同分时短标题优先（`Calamity Mod` 排在 `Calamity Mod Music` 前），再按订阅数。

### 召回补全

- 中文别名自动扩展英文关键词：搜索「瑟银」时同时请求 Steam 的 `thorium`。
- 本地命中不足 5 条或最高分偏低时，自动向 Steam 追加召回，然后重新本地打分。
- Steam 已知但本地无法打分的条目以兜底顺序追加，**不会出现「工坊明明有、面板搜不到」**。

### 已覆盖的查询形态

| 查询 | 结果 |
| --- | --- |
| `灾厄` | Calamity Mod 第 1 |
| `Calamity` / `calam` | Calamity Mod 第 1 |
| `zaie`（拼音） | Calamity Mod 第 1 |
| `瑟银` | Thorium Mod 第 1 |
| `魔法存储` | Magic Storage 第 1 |
| `灾厄武器` | 相关武器模组优先，Calamity 本体随后 |
| `作者名` / `部分关键词` | 命中并参与排序 |

测试用例见 [`tests/search.test.js`](tests/search.test.js)，覆盖中英文、拼音、别名、部分词、作者、排序与空结果。

---

## 模组下载通道

工坊条目本质是 Steam UGC，tModLoader 服务器不能直接从社区页面下载。面板按以下顺序尝试：

1. **本地 Steam 工坊缓存**（最快，零配置）
   - `<TMOD_DIR>/steamapps/workshop/content/1281930/<id>`
   - `~/.steam/steam/...`、`~/Steam/...`、`/steam/...`
   - 环境变量 `STEAM_WORKSHOP_DIRS`（多个目录用 `;` 或 `,` 分隔）
2. **自定义下载命令**（`WORKSHOP_DOWNLOAD_CMD`）
   - 占位符：`{id}`、`{appid}`、`{dest}`、`{modsDir}`
   - 命令只需把 `.tmod` 放进 `{dest}` 的任意子目录
3. **SteamCMD**
   - `steamcmd +force_install_dir ... +login <user> <pass> +workshop_download_item 1281930 <id> +quit`
   - **匿名登录无法下载工坊条目**，必须使用拥有泰拉瑞亚的账号
4. **手动上传**
   - `.tmod` 或 `.zip` 整合包，随传随装

安装后会写入 `Mods/enabled.json` 自动启用；可在「已安装」中禁用/启用、重装、删除。

### 检查更新

`已安装 → 检查更新` 会批量拉取已安装条目的 `time_updated`，与安装时记录比对，标出可更新项；支持单个更新与批量更新。

---

## 架构与目录

```
┌─────────────────────────────────────────────────────────────┐
│ 浏览器（原生 ES Modules，无构建）                             │
│ 仪表盘 / 工坊 / 控制台 / 世界 / 文件 / 设置                  │
└───────────────┬─────────────────────────────────────────────┘
                │ HTTP JSON + WebSocket
┌───────────────▼─────────────────────────────────────────────┐
│ Node.js 22.5+ / Express 4                                    │
│  ├─ auth      会话签名、登录限流、scrypt 密码                 │
│  ├─ tmod      子进程管理、日志解析、玩家/版本/端口状态         │
│  ├─ worlds    .wld 头解析、创建、备份、切换                   │
│  ├─ files     根目录隔离文件管理                              │
│  └─ workshop                                              │
│       ├─ steam    SSR/API 抓取、串行限流、重试、详情补全       │
│       ├─ indexer  归一化、拼音、别名、SQLite upsert            │
│       ├─ search   多字段打分、别名扩展、Steam 补全召回         │
│       ├─ installer 缓存/自定义/steamcmd/上传 四条下载通道      │
│       └─ sync     后台分页同步                                │
├─────────────────────────────────────────────────────────────┤
│ SQLite（node:sqlite）：mods / mod_aliases / installs / jobs  │
│ data/：panel.db、backups、uploads、initial-password.txt       │
└───────────────┬─────────────────────────────────────────────┘
                │ spawn + stdin/stdout
┌───────────────▼─────────────────────────────────────────────┐
│ tModLoader 专用服务器（Mods / Worlds / serverconfig.txt）     │
└─────────────────────────────────────────────────────────────┘
```

```
tmodloader-server-loader/
├── server/
│   ├── index.js            # HTTP + WebSocket 入口
│   ├── env.js              # 轻量 .env 读取
│   ├── config.js           # 路径推导、可执行文件探测
│   ├── discover.js         # 扫描整机 tModLoader 安装位置
│   ├── db.js               # SQLite schema、设置读写
│   ├── auth.js             # 会话 / 密码 / 限流
│   ├── tmod.js             # 服务器进程管理
│   ├── worlds.js           # 世界存档
│   ├── jobs.js             # 后台任务
│   ├── logbus.js           # 日志环形缓冲 + 广播
│   ├── routes/             # auth / system / workshop / worlds / files
│   └── workshop/           # steam / indexer / search / installer / sync
├── public/                 # 无构建前端
│   ├── index.html
│   ├── css/app.css
│   └── js/{api,ui,state,app}.js + views/（含 setup.js 首次配置向导）
├── tests/                  # node:test
├── install.sh              # 一键安装器（有终端时）
├── start-panel.sh          # 无终端 start.sh 引导脚本（简幻欢等）
├── dist/panel-runtime.tar.gz  # 预打包运行时（bootstrap 自动下载）
├── scripts/sync-workshop.js
├── docs/
├── .env.example
├── start.sh
└── package.json
```

### 端口与资源

- 面板：默认 `3000`（`PORT`），HTTP + WebSocket 同一端口。
- 工坊同步：纯 HTTP 出站，无额外端口。
- 内存：空载约 60–100 MB；同步 565 页时 SQLite 约 15–30 MB。
- 不需要 Redis、Nginx、PM2 或任何外部服务（反向代理可选）。

---

## 简幻欢部署

本项目**不为某一个实例写死**，所有逻辑都基于环境变量与面板内路径配置，适用于任意简幻欢（含不同节点、不同容器规格）的免费公益服务器。

### 步骤

1. **开通端口**  
   在简幻欢控制台使用积分开通一个新的端口（例如 `12345`）。这个端口给面板用，不要与泰拉瑞亚的 `7777` 冲突。

2. **上传或拉取代码**  
   把本仓库放到容器内任意目录（如 `/home/container/tmodloader-server-loader`），或：

   ```bash
   git clone <your-repo-url>
   cd tmodloader-server-loader
   npm install --omit=dev
   ```

3. **设置环境变量**  
   在简幻欢的「启动命令 / 环境变量」中：

   ```env
   PORT=12345
   HOST=0.0.0.0
   PANEL_PASSWORD=你的强密码
   TMOD_DIR=/home/container/tmodloader
   ```

   启动命令：

   ```bash
   node server/index.js
   ```

   或使用仓库自带脚本：

   ```bash
   ./start.sh
   ```

4. **保持常驻**  
   简幻欢的进程守护会负责重启。面板退出时会优雅停止它托管的 tModLoader 子进程，避免端口占用。

5. **访问**  
   `http://你的实例地址:12345`

6. **首次初始化**  
   - 登录后进入「设置」，确认检测到 tModLoader。  
   - 进入「创意工坊 → 同步索引」，填 `120`（约 1 分钟）或 `565`（全量）。  
   - 若需要工坊一键安装：在「设置 → 工坊下载通道」填写拥有泰拉瑞亚的 Steam 账号，或把 `.tmod` 直接上传。  
   - 进入「世界」创建或启用世界，再回仪表盘启动服务器。

### 简幻欢限制与对应

| 限制 | 本项目的处理 |
| --- | --- |
| 只能用分配的端口 | `PORT` 环境变量，绑定 `0.0.0.0` |
| 免费容器内存小 | 无构建前端、SQLite、单进程；同步可按页暂停 |
| 不允许外部数据库 | 全部数据在 `data/` 本地文件 |
| 进程会被重启 | 任务状态落库；重启后标记中断任务；数据不丢 |
| 无法 root 安装系统包 | 纯 Node 依赖，无原生编译 |
| 端口可能需外网访问 | 面板与游戏端口分离，互不影响 |

> 如果你的容器同时运行着简幻欢自带的 tModLoader 启动项，请先停用它，否则两个进程会争抢 `7777`。面板只负责管理一个服务器实例。

详细部署示例（systemd、Docker、Nginx、Windows）见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)；无终端模式见 [`docs/SIMPFUN_START_SH.md`](docs/SIMPFUN_START_SH.md)。

---

## HTTP API

所有接口除 `/api/health`、`/api/session`、`/api/login` 外均需登录 Cookie。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查 |
| `GET` | `/api/session` | 会话状态 |
| `POST` | `/api/login` | 登录 |
| `POST` | `/api/logout` | 退出 |
| `POST` | `/api/password` | 修改密码 |
| `GET` | `/api/setup/status` | 是否已找到 tModLoader |
| `GET` | `/api/setup/scan` | 扫描本机安装位置（`force=1` 强制刷新） |
| `POST` | `/api/setup/apply` | 验证并保存 tModLoader 目录 |
| `GET` | `/api/status` | 服务器 + 系统 + 磁盘 + 任务 |
| `POST` | `/api/server/start\|stop\|restart` | 服务器生命周期 |
| `GET/PUT` | `/api/server/config` | serverconfig.txt 读写 |
| `GET` | `/api/console/logs` | 日志（`limit`、`since`） |
| `POST` | `/api/console/command` | 发送指令 |
| `DELETE` | `/api/console/logs` | 清空面板日志缓冲 |
| `GET` | `/api/workshop/search` | 搜索（`q`、`sort`、`page`、`live`） |
| `GET` | `/api/workshop/mod/:id` | 模组详情（`refresh=1`） |
| `POST` | `/api/workshop/install` | 安装（返回 job） |
| `POST` | `/api/workshop/update` | 更新（返回 job） |
| `POST` | `/api/workshop/pack` | 上传整合包 |
| `GET` | `/api/workshop/installed` | 已安装列表 |
| `POST` | `/api/workshop/installed/toggle` | 启用/禁用 |
| `DELETE` | `/api/workshop/installed/:file` | 删除 |
| `GET` | `/api/workshop/updates` | 检查更新 |
| `POST` | `/api/workshop/sync` | 同步索引（返回 job） |
| `POST/DELETE` | `/api/workshop/alias` | 添加/删除别名 |
| `GET` | `/api/workshop/stats` | 索引统计 |
| `GET` | `/api/worlds` | 世界与备份列表 |
| `POST` | `/api/worlds` | 创建世界（返回 job） |
| `POST` | `/api/worlds/activate` | 启用世界 |
| `POST` | `/api/worlds/backup` | 备份 |
| `POST` | `/api/worlds/rename` | 重命名 |
| `DELETE` | `/api/worlds/:file` | 删除 |
| `GET` | `/api/files` | 目录列表 |
| `GET` | `/api/files/read` | 读取文本 |
| `PUT` | `/api/files/write` | 写入文本 |
| `POST` | `/api/files/upload` | 上传（multipart） |
| `POST` | `/api/files/mkdir\|rename\|delete` | 目录操作 |
| `GET` | `/api/files/download` | 下载 |
| `GET` | `/api/jobs` | 后台任务 |
| `GET` | `/api/settings` / `PUT` | 面板设置 |
| `WS` | `/ws` | 日志、状态、任务实时推送 |

---

## 测试

```bash
npm test
```

覆盖：

- 搜索：中文名、英文名、部分词、大小写/空格、拼音、拼音扩展、别名、作者、多词、排序、空结果；
- 路径穿越防护；
- `.wld` 头部解析（含中文世界名、种子、大小、难度）；
- 后台任务状态持久化；
- tModLoader 目录扫描与路径校验。

当前结果：**24 passed**。

---

## 常见问题

**Q：搜「灾厄」找不到 Calamity Mod？**  
先确认已同步索引（或开启「深度搜索」）。面板会先查本地索引，本地不足时自动向 Steam 补全，并用别名把中文映射到英文再搜。仍找不到时，可在模组详情里手动添加别名。

**Q：简幻欢没有终端，安装脚本用不了？**  
用「简幻欢无终端模式」：把 `start-panel.sh` 覆盖到实例的 `start.sh`，写一个 `panel.env`，点启动即可。详见 [docs/SIMPFUN_START_SH.md](docs/SIMPFUN_START_SH.md)。面板会自动下载 Node 与本体，控制台输入照常转发给游戏服务器。

**Q：不知道 tModLoader 装在哪 / 文件管理器看不到服务器目录？**  
用一键安装脚本，它会扫描整台机器；已经装好面板的话，首次登录会自动弹出扫描向导，也可以在「设置 → 自动扫描安装位置」或仪表盘「自动检测服务器」里触发。扫描范围包括 `/root`、`/home`、`/opt`、`/srv`、`/mnt`、`/data`、`/workspace` 等，并按是否含 Mods/Worlds、是否可写自动排序。

**Q：安装工坊模组失败，提示没有下载通道？**  
tModLoader 工坊条目需要 Steam 账号下载。任选其一：
1. 在设置里填写拥有泰拉瑞亚的 Steam 账号（SteamCMD）；
2. 配置 `WORKSHOP_DOWNLOAD_CMD` 指向你的下载器；
3. 直接把 `.tmod` 从「整合包」页上传；
4. 如果服务器本机装有 Steam 客户端，订阅一次模组，面板会自动从本地缓存复制。

**Q：面板能启动，但服务器起不来？**  
检查「设置 → 服务器路径」是否检测到可执行文件；查看控制台中的报错；确认 `7777` 未被其他进程占用。

**Q：手机能正常用吗？**  
可以。底部导航、抽屉菜单、卡片单列/双列自适应，触控目标不小于 40px。

**Q：能远程访问吗？**  
可以，但请设置强密码并尽量走 HTTPS 反向代理。面板没有多用户体系，默认单管理员。

**Q：同步会拖慢服务器吗？**  
同步是后台低优先级任务，默认 1.1 秒/请求；面板本身只做 SQLite 写入，不占游戏端口。

**Q：中文世界名/文件名会乱码吗？**  
面板全程 UTF-8，上传文件名会按 UTF-8 还原；Windows 下建议使用 UTF-8 终端。

---

## 安全建议

- 首次登录后立即修改密码；公网部署建议使用 HTTPS。
- 面板拥有服务器目录读写权限，请只暴露给可信网络，或加一层反向代理鉴权。
- 登录接口有 10 次 / 10 分钟限流；会话 Cookie 为 `HttpOnly`、`SameSite=Lax`。
- 文件管理做了根目录隔离与路径穿越防护，但仍建议定期备份 `data/` 与 `Worlds/`。

---

## 免责声明

本项目为**非官方第三方工具**，与 Re-Logic、tModLoader 团队、Valve / Steam、简幻欢及其运营方均无隶属或合作关系。

- 本项目**不包含**泰拉瑞亚游戏本体、tModLoader 程序或任何工坊模组文件；所有模组内容版权归其作者所有。
- 工坊元数据来自 Steam 公开页面与接口，仅用于展示与索引；请遵守 Steam 订户协议与工坊内容许可。
- 使用本面板管理服务器、安装模组、修改存档所产生的任何后果（包括但不限于存档损坏、封禁、数据丢失、服务中断）由使用者自行承担。
- 请遵守你所在服务器的服务条款（包括简幻欢的使用规则）以及游戏 / 平台的相关协议；不要用本工具从事侵权、攻击或其他违法活动。
- 本项目按 MIT 协议「按原样」提供，不附带任何明示或暗示的担保。

---

## License

[MIT](LICENSE)

---

<p align="center">
  <sub>Built for the tModLoader community. 工坊数据感谢 Steam 公开接口。</sub>
</p>
