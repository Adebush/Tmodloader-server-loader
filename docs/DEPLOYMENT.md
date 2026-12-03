# 部署指南

本文面向所有支持的运行环境：简幻欢（任意实例）、普通 Linux VPS、Windows、Docker。
面板本身只需要 **一个进程 + 一个端口 + 一个可写的 data 目录**。

---

## 0. 准备清单

| 项目 | 要求 |
| --- | --- |
| Node.js | >= 22.5（推荐 24 LTS） |
| tModLoader | 已安装的专用服务器目录 |
| 端口 | 1 个给面板（如 3000 或简幻欢分配的端口） |
| 磁盘 | 面板约 100 MB + 工坊缓存（全量约 30 MB） |
| 内存 | 空载 60–100 MB |

> 不要用 `npm install` 之外的构建步骤；前端是原生 ES Modules，无需打包。

---

## 1. 简幻欢（通用，适用于所有实例）

### 1.0 没有终端？用 start.sh 模式

如果实例没有终端、无法执行命令，见 **[SIMPFUN_START_SH.md](SIMPFUN_START_SH.md)**：替换根目录 `start.sh` + 新建 `panel.env`，点「启动服务器」即可，不需要任何命令。

### 1.1 有终端：一键安装

在简幻欢的**终端 / 命令执行**里运行：

```bash
curl -fsSL https://cdn.jsdelivr.net/gh/Adebush/Tmodloader-server-loader@main/install.sh -o install.sh
bash install.sh
```

脚本会扫描整个容器（不只 `/root`）寻找 tModLoader，按分数列出候选目录，选一个即可；同时会询问端口并生成密码。完成后打印访问地址、密码和启停命令。

如果简幻欢要求填写「启动命令」，填：

```bash
cd /root/tmodloader-panel && ./run.sh
```

（安装器会打印实际目录；`run.sh` 使用安装时找到的 Node 绝对路径，不依赖 PATH。）

全自动（适合已经知道端口和目录）：

```bash
bash install.sh --yes --port 12345 --tmod-dir /home/container/tmodloader
```

如果只想先看看服务器在哪：

```bash
bash install.sh --scan-only
```

> 安装器只在用户目录写入，不需要 root；Node 缺失时会下载官方独立运行时到面板目录下的 `runtime/`。

### 1.2 手动安装：开通端口

1. 打开简幻欢实例控制台。
2. 使用积分开通一个新的**网络端口**，记下端口号（例如 `12345`）。
3. 该端口只给面板使用；泰拉瑞亚游戏端口（默认 `7777`）保持不变。

### 1.3 上传代码

任选一种：

```bash
# A. 实例支持 Git
git clone <your-repo-url> /home/container/tmodloader-server-loader
cd /home/container/tmodloader-server-loader
npm install --omit=dev

# B. 本地打包上传后解压
unzip tmodloader-server-loader.zip -d /home/container/
```

### 1.4 配置环境变量

在简幻欢的「启动命令 / 环境变量」中填写：

```env
PORT=12345
HOST=0.0.0.0
PANEL_PASSWORD=请改成强密码
TMOD_DIR=/home/container/tmodloader
```

> `TMOD_DIR` 指向包含 `tModLoader.dll` 或 `tModLoaderServer` 的目录。
> 不确定时先启动面板，在「设置」页查看自动检测结果。

### 1.5 启动命令

```bash
cd /home/container/tmodloader-server-loader && ./start.sh
```

或者：

```bash
node server/index.js
```

`start.sh` 会检查 Node 版本、缺依赖时自动安装，然后前台运行面板（适合被守护进程托管）。

### 1.6 首次初始化

1. 浏览器访问 `http://实例地址:12345`。
2. 输入首次密码（控制台输出或 `data/initial-password.txt`）。
3. 「设置」确认 tModLoader 路径与启动方式。
4. 「创意工坊 → 同步索引」填 `120` 或 `565`，等待完成。
5. 「世界」创建或启用一个世界。
6. 「仪表盘 → 启动」。

### 1.7 与自带启动项冲突

若简幻欢容器里已有开机启动的 tModLoader：

- 在启动项里**停用**它；
- 由面板统一启动/停止，避免两个进程抢 `7777`。

面板在收到 `SIGTERM/SIGINT` 时会优雅停止它托管的服务器子进程。

---

## 2. Linux VPS（systemd）

```bash
sudo useradd -r -m -d /opt/tmodloader-panel tmlpanel
sudo -u tmlpanel git clone <repo> /opt/tmodloader-panel/app
cd /opt/tmodloader-panel/app
sudo -u tmlpanel npm install --omit=dev
sudo -u tmlpanel cp .env.example .env
sudo -u tmlpanel nano .env
```

`/etc/systemd/system/tml-panel.service`：

```ini
[Unit]
Description=tModLoader Server Loader
After=network.target

[Service]
Type=simple
User=tmlpanel
WorkingDirectory=/opt/tmodloader-panel/app
EnvironmentFile=/opt/tmodloader-panel/app/.env
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now tml-panel
journalctl -u tml-panel -f
```

> 如果 tModLoader 以另一个用户运行，请确保面板用户对该目录有读写权限，或把面板与服务器放在同一用户下。

---

## 3. Windows

```powershell
git clone <repo> C:\tmodloader-panel
cd C:\tmodloader-panel
npm install --omit=dev
copy .env.example .env
notepad .env
node server\index.js
```

开机自启可选：

- 任务计划程序 → 创建基本任务 → 启动程序 `node`，参数 `server\index.js`，起始于 `C:\tmodloader-panel`。
- 或用 NSSM 注册为服务。

Windows 下 tModLoader 默认存档目录为 `%USERPROFILE%\Documents\My Games\Terraria\tModLoader`，面板会自动识别。

---

## 4. Docker

面板镜像只需要 Node；tModLoader 需要 .NET 运行时。推荐把两者放在同一容器或同一卷：

```dockerfile
FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl unzip libicu-dev \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .

ENV PORT=3000 HOST=0.0.0.0 TMOD_DIR=/tmodloader
VOLUME ["/app/data", "/tmodloader"]
EXPOSE 3000
CMD ["node", "server/index.js"]
```

```bash
docker build -t tml-panel .
docker run -d --name tml-panel \
  -p 3000:3000 \
  -e PANEL_PASSWORD='change-me' \
  -v /srv/tmodloader:/tmodloader \
  -v /srv/tml-panel-data:/app/data \
  tml-panel
```

> 容器内运行 tModLoader 需要额外安装 .NET 运行时，并把 `TMOD_DIR` 指向挂载的服务器目录。
> 也可以只把面板跑在容器里，tModLoader 跑在宿主机（此时面板无法直接管理进程，只能管理文件与工坊下载）。

---

## 5. Nginx 反向代理与 HTTPS

```nginx
server {
    listen 443 ssl http2;
    server_name panel.example.com;

    ssl_certificate     /etc/letsencrypt/live/panel.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/panel.example.com/privkey.pem;

    client_max_body_size 600m;

    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade $http_upgrade;
        proxy_set_header   Connection "upgrade";
        proxy_set_header   Host $host;
        proxy_set_header   X-Real-IP $remote_addr;
        proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 600s;
    }
}
```

WebSocket 不配置会退化为 10 秒轮询，功能仍然可用，只是日志不实时。

---

## 6. 升级

```bash
cd /path/to/panel
./stop.sh 2>/dev/null || true
git pull
npm install --omit=dev
# 重启面板进程
```

`data/`（数据库、备份、上传）不会被动到。升级前建议备份：

```bash
tar czf panel-data-$(date +%F).tgz data/
```

---

## 7. 数据与备份

| 路径 | 内容 | 是否必须备份 |
| --- | --- | --- |
| `data/panel.db` | 设置、工坊索引、安装记录、任务 | 建议 |
| `data/backups/` | 世界备份 zip | 建议 |
| `data/uploads/` | 上传临时文件 | 否 |
| `<TMOD_DIR>/Worlds/` | 世界存档 | **必须** |
| `<TMOD_DIR>/Mods/` | 已安装模组 | 建议 |

恢复：停面板 → 覆盖对应目录 → 启动。

---

## 8. 排错

| 现象 | 排查 |
| --- | --- |
| `node:sqlite` not found | Node < 22.5，升级 Node |
| 面板 502 / 连接失败 | 进程是否常驻、端口是否绑定 `0.0.0.0` |
| WebSocket 一直「轮询模式」 | 反向代理未放行 Upgrade |
| 启动服务器报 `tModLoader not found` | 设置页路径错误，或缺少 `dotnet` |
| 工坊安装报 `steamcmd` 错误 | 需要拥有泰拉瑞亚的 Steam 账号；或改用上传 |
| 世界创建卡住 | 查看控制台日志；确认 `-autocreate` 未被其他配置覆盖 |
| 中文文件名乱码 | 使用 UTF-8 终端；Linux 设置 `LANG=C.UTF-8` |
| 端口被占用 | `ss -ltnp \| grep 7777`，停止旧进程 |

---

## 9. 性能建议

- 首次同步 565 页耗时约 10 分钟；之后设置「自动同步间隔 360 分钟 / 每次 40 页」即可保持新鲜。
- 免费容器内存紧张时，把同步页数降到 20–40，避免长事务。
- 世界备份包含 `.wld`、`.bak`、`.twld`，大世界约 30–60 MB，定期清理旧备份。
