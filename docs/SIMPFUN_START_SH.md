# 简幻欢无终端安装：start.sh 模式

> 适用场景：简幻欢（simpfun）等游戏面板**不能打开终端、不能执行 bash/curl 命令**，但可以在「文件」里上传/编辑文件。
> 不需要敲任何命令，全部操作都在网页文件管理器里完成。

---

## 它是怎么工作的

简幻欢的 tModLoader 实例在点「启动服务器」时，会执行实例根目录的 **`start.sh`**。控制台只是这个进程的输入输出窗口，不是 shell。

所以这个方案把 `start.sh` 换成我们的引导脚本：

```
简幻欢「启动服务器」
  └─ start.sh（本项目的引导脚本）
       ├─ 下载 / 复用 Node.js 运行时
       ├─ 下载 / 复用面板（tmod-panel/）
       ├─ 启动面板（网页，监听 PANEL_PORT）
       │    └─ 面板启动并托管 dotnet tModLoader.dll
       └─ 把简幻欢控制台的输入转发给游戏服务器
```

效果：

- 游戏服务器照常运行，控制台输入 `say`、`save`、`kick` 等指令仍然有效（会自动转发）。
- 网页面板可以管理工坊、世界、文件、控制台。
- 面板启动失败时，脚本会自动退回「只启动游戏服务器」，不会把服务器搞挂。
- 点简幻欢的「停止服务器」，会先保存并关闭游戏，再退出面板。

**前提：需要两个端口**——一个游戏端口（实例自带），一个面板端口（用积分在简幻欢再开一个）。两个端口不能相同。

---

## 方案 A：只替换 start.sh（推荐，文件最少）

### 1. 备份原来的启动脚本

打开简幻欢 →「文件」→ 实例根目录（能看到 `tModLoader.dll`、`Mods`、`Worlds` 的那一层）。

找到 `start.sh`：

- 方法一：勾选它，点「重命名」为 `start.original.sh`；
- 方法二：点开 `start.sh`，把里面的内容复制到本地记事本保存。

### 2. 覆盖 start.sh

把本仓库根目录的 [`start-panel.sh`](../start-panel.sh) 下载到手机/电脑，然后：

- 文件管理 → 上传 → 选择 `start-panel.sh`；
- 上传后把它重命名为 `start.sh`；
- 如果面板不允许重命名，也可以直接点开原来的 `start.sh`，全选删除，粘贴 `start-panel.sh` 的全部内容，保存。

> `start-panel.sh` 就是完整的启动脚本，可以原样使用。

### 3. 新建 panel.env

在同一目录点「新建文件」，文件名 `panel.env`，内容：

```env
PANEL_PORT=12345
PANEL_PASSWORD=换成你的密码
TMOD_LAUNCH=dotnet tModLoader.dll -server -config serverconfig.txt
PANEL_DISABLE=0
PANEL_UPDATE=0
```

把 `12345` 改成你在简幻欢开通的**面板端口**。密码可留空（会自动生成并打印在控制台）。

如果原来的 `start.sh` 带有额外参数（例如 `-modpath /home/container/Mods -tmlsavedirectory /home/container`），把那一整行抄到 `TMOD_LAUNCH` 里：

```env
TMOD_LAUNCH=dotnet tModLoader.dll -server -config serverconfig.txt -modpath /home/container/Mods -tmlsavedirectory /home/container
```

`panel.env` 是 shell 语法，也支持写 `export`、引用变量：

```env
TMOD_LAUNCH=dotnet tModLoader.dll -server -config serverconfig.txt -modpath $PWD/Mods -tmlsavedirectory $PWD
```

### 4. 启动

回「终端」点「启动服务器」。

第一次启动会依次下载 Node 与面板（约 1–3 分钟），控制台会看到：

```
[tml-panel] 下载 Node 运行时（https://npmmirror.com/mirrors/node）...
[tml-panel] 下载面板文件...
[tml-panel] 启动面板: http://0.0.0.0:12345
[tml-panel] 管理员密码: xxxxxxxxxxxxxxxx
...
[panel] panel listening on 0.0.0.0:12345
[tmod] Server started
```

浏览器打开 `http://你的实例IP:面板端口`，用控制台打印的密码登录。

密码也会写入实例根目录的 `面板登录信息.txt`。

---

## 方案 B：预上传面板包（网络慢 / 下载失败时）

如果实例访问 jsDelivr / npmmirror 很慢，可以让面板文件走上传：

1. 在能上网的设备下载 [`dist/panel-runtime.tar.gz`](../dist/panel-runtime.tar.gz)（约 1.1 MB）。
2. 简幻欢「文件」→ 上传到实例根目录。
3. 勾选压缩包 → 右下角「解压」→ 得到 `tmod-panel/` 文件夹。
4. 按方案 A 替换 `start.sh`、新建 `panel.env`。
5. 启动。脚本检测到 `tmod-panel/server/index.js` 已存在，就不会再下载面板。

Node 仍然需要联网下载；如果实例完全没有外网，需要自行上传 Node 运行时到 `tmod-panel/runtime/`（目录结构同官方 `node-v24.x-linux-x64` 解压后的 `bin/node`）。

---

## 日常使用

| 需求 | 做法 |
| --- | --- |
| 看游戏日志 | 简幻欢「终端」；面板「控制台」也可以 |
| 发游戏指令 | 简幻欢控制台直接输入，自动转发；或在网页面板发 |
| 停游戏但保留面板 | 网页面板 → 仪表盘 →「停止服务器」 |
| 完全停止 | 简幻欢「停止服务器」 |
| 更新面板 | `panel.env` 里 `PANEL_UPDATE=1`，启动一次后改回 `0` |
| 临时关闭面板 | `panel.env` 里 `PANEL_DISABLE=1`，只启动游戏 |
| 改面板端口 | 修改 `panel.env` 的 `PANEL_PORT`，重启实例 |
| 找回密码 | `面板登录信息.txt`，或在面板设置里改 |

---

## 常见问题

**Q：启动后访问不了面板？**
1. 确认简幻欢里确实开通了面板端口，且 `PANEL_PORT` 和它一致；
2. 面板端口不能等于游戏端口（`7777` 或实例分配的端口）；
3. 看控制台是否有 `panel listening on 0.0.0.0:...`；
4. 免费实例有时需要重新点一次「启动服务器」让端口映射生效。

**Q：游戏起来了，但面板没起来？**
脚本会自动退回直接启动游戏。控制台会打印原因，常见是 Node 下载失败或端口被占用。可先用方案 B 预上传面板包。

**Q：控制台输入指令没反应？**
确认 `panel.env` 没有设置 `PANEL_DISABLE=1`；面板模式下输入会带 `[command]` 日志。若面板启动失败退回了直连模式，控制台也能正常输给游戏。

**Q：之前用终端装过面板（install.sh），现在改用 start.sh 模式？**
先停掉旧面板（运行 `停` 脚本或结束对应 node 进程），否则 start.sh 检测到端口已被旧面板占用会直接退出，游戏不会启动。两种模式不要同时开。

**Q：原来的 `mise use -g dotnet@8.0` 还要吗？**
脚本会自动执行一次（如果系统里有 `mise`）。没有 `mise` 但 `tModLoaderServer` 可直接运行时，把 `TMOD_LAUNCH` 改成 `./tModLoaderServer -config serverconfig.txt`。

**Q：`PANEL_PORT` 填 3000 行不行？**
只有简幻欢把这个端口映射到公网时才能访问。请填积分开通的那个端口。

**Q：会不会影响存档/模组？**
不会。脚本只新增 `tmod-panel/`、`panel.env`、`面板登录信息.txt`，并替换 `start.sh`；`Mods/`、`Worlds/`、`serverconfig.txt` 不动。建议先备份 `start.sh` 与 `Worlds/`。

---

## 安全提醒

- 面板拥有服务器目录读写权限，密码请设置强密码，不要用默认值。
- 面板端口暴露公网时，建议只在可信网络使用；简幻欢若支持访问白名单可一并开启。
- `panel.env` 与 `面板登录信息.txt` 含密码，不要发到公开群聊或截图。
