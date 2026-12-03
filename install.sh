#!/usr/bin/env bash
# tModLoader Server Loader - one-command installer
#
#   bash install.sh
#
# Finds Node (or downloads a private runtime), installs the panel, scans the
# machine for tModLoader, writes .env and optionally starts the service.
#
# Non-interactive:
#   bash install.sh --yes --port 3000 --tmod-dir /root/tmodloader --no-start
#
set -Eeuo pipefail

REPO="Adebush/Tmodloader-server-loader"
BRANCH="main"
DEFAULT_PORT="3000"

DIR=""
PORT=""
PASSWORD=""
TMOD_DIR=""
YES=0
NO_START=0
SCAN_ONLY=0
SOURCE_DIR=""
GENERATED_PASSWORD=0

# Some minimal containers start without HOME under `set -u`.
if [ -z "${HOME:-}" ]; then
  HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || true)"
  [ -n "$HOME" ] || HOME="/root"
  export HOME
fi

if [ -t 1 ]; then
  BOLD=$'\033[1m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; RED=$'\033[31m'; BLUE=$'\033[34m'; NC=$'\033[0m'
else
  BOLD=''; GREEN=''; YELLOW=''; RED=''; BLUE=''; NC=''
fi

info() { printf '%s\n' "${BLUE}==>${NC} $*"; }
ok()   { printf '%s\n' "${GREEN}✔${NC} $*"; }
warn() { printf '%s\n' "${YELLOW}!${NC} $*"; }
die()  { printf '%s\n' "${RED}✖ $*${NC}" >&2; exit 1; }

usage() {
  cat <<'EOF'
tModLoader Server Loader 安装器

用法:
  bash install.sh [选项]

选项:
  --dir PATH         面板安装目录（默认 /root/tmodloader-panel，不可写时用 ~/tmodloader-panel）
  --port PORT        面板端口（简幻欢请填写积分开通的端口）
  --password PW      管理员密码（默认自动生成）
  --tmod-dir PATH    直接指定 tModLoader 目录，跳过扫描
  --source DIR       从本地目录安装（默认自动识别当前仓库 / 从 GitHub 下载）
  --yes, -y          全自动，使用默认值
  --no-start         安装完成后不启动
  --scan-only        只扫描 tModLoader 位置并退出
  -h, --help         显示帮助

示例:
  bash install.sh --yes --port 12345
  bash install.sh --scan-only
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; shift 2 ;;
    --password) PASSWORD="${2:-}"; shift 2 ;;
    --tmod-dir) TMOD_DIR="${2:-}"; shift 2 ;;
    --source) SOURCE_DIR="${2:-}"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --no-start) NO_START=1; shift ;;
    --scan-only) SCAN_ONLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数: $1（用 --help 查看用法）" ;;
  esac
done

ask() { # prompt, default
  local prompt="$1" def="${2:-}" reply=""
  if [ "$YES" = "1" ] || [ ! -t 0 ]; then
    printf '%s' "$def"
    return 0
  fi
  printf '%s' "$prompt" >&2
  read -r reply || reply=""
  printf '%s' "${reply:-$def}"
}

have() { command -v "$1" >/dev/null 2>&1; }

# --------------------------------------------------------------------- basics
[ "$(uname -s)" = "Linux" ] || [ "$(uname -s)" = "Darwin" ] || die "此脚本支持 Linux / macOS。Windows 请参考 docs/DEPLOYMENT.md"

if [ -z "$DIR" ]; then
  if [ "$(id -u)" = "0" ] && [ -w /root ]; then
    DIR="/root/tmodloader-panel"
  else
    DIR="$HOME/tmodloader-panel"
  fi
fi
DIR="${DIR%/}"

info "面板目录: ${BOLD}$DIR${NC}"

# --------------------------------------------------------- tModLoader scanning
scan_tmod() {
  local roots=() root depth
  roots+=("$HOME")
  [ "$HOME" != "/root" ] && roots+=("/root")
  roots+=(/home /opt /srv /mnt /media /data /workspace /app /var/lib /tmp)
  roots+=(/)

  for root in "${roots[@]}"; do
    [ -d "$root" ] || continue
    depth=4
    [ "$root" = "/" ] && depth=3
    find "$root" -maxdepth "$depth" \
      \( -name proc -o -name sys -o -name dev -o -name node_modules -o -name .git -o -name workshop \) -prune -o \
      \( -name 'tModLoader.dll' -o -name 'tModLoaderServer' -o -name 'tModLoaderServer.exe' -o -name 'start-tModLoaderServer.sh' \) \
      -print 2>/dev/null || true
  done | sed 's#/[^/]*$##' | awk '!seen[$0]++' | head -30
}

score_dir() {
  local dir="$1" score=0
  [ -f "$dir/tModLoader.dll" ] && score=$((score + 60))
  [ -f "$dir/tModLoaderServer" ] && score=$((score + 50))
  [ -f "$dir/tModLoaderServer.exe" ] && score=$((score + 50))
  [ -f "$dir/start-tModLoaderServer.sh" ] && score=$((score + 40))
  [ -d "$dir/Mods" ] && score=$((score + 6))
  [ -d "$dir/Worlds" ] && score=$((score + 5))
  [ -f "$dir/serverconfig.txt" ] && score=$((score + 4))
  case "$dir" in /root/*|/home/*|/opt/*|/srv/*|/data/*|"$HOME"/*) score=$((score + 8)) ;; esac
  printf '%s' "$score"
}

scan_and_choose() {
  local found=() sorted=() line dir score i choice
  info "正在扫描 tModLoader 安装位置（可能需要几秒）..."
  while IFS= read -r line; do
    [ -n "$line" ] && [ -d "$line" ] && found+=("$line")
  done < <(scan_tmod)

  if [ "${#found[@]}" -eq 0 ]; then
    warn "没有自动找到 tModLoader。"
    if [ "$YES" = "1" ] || [ ! -t 0 ]; then
      TMOD_DIR=""
      return 0
    fi
    printf '  请输入 tModLoader 目录（包含 tModLoader.dll 或 tModLoaderServer），可留空稍后设置:\n  > '
    read -r TMOD_DIR || TMOD_DIR=""
    return 0
  fi

  while IFS= read -r line; do sorted+=("$line"); done < <(
    for dir in "${found[@]}"; do printf '%s\t%s\n' "$(score_dir "$dir")" "$dir"; done | sort -rn | cut -f2-
  )

  printf '\n找到以下候选目录：\n'
  i=1
  for dir in "${sorted[@]}"; do
    printf '  %s%d)%s %s\n' "$BOLD" "$i" "$NC" "$dir"
    i=$((i + 1))
  done
  printf '\n'

  if [ "$YES" = "1" ]; then
    TMOD_DIR="${sorted[0]}"
    ok "自动选择: $TMOD_DIR"
    return 0
  fi

  printf '选择编号（默认 1，直接回车）: '
  read -r choice || choice=""
  choice="${choice:-1}"
  if ! [[ "$choice" =~ ^[0-9]+$ ]] || [ "$choice" -lt 1 ] || [ "$choice" -gt "${#sorted[@]}" ]; then
    warn "编号无效，使用第 1 个"
    choice=1
  fi
  TMOD_DIR="${sorted[$((choice - 1))]}"
}

if [ "$SCAN_ONLY" = "1" ]; then
  info "扫描 tModLoader..."
  while IFS= read -r line; do
    [ -n "$line" ] && printf '%s  (score %s)\n' "$line" "$(score_dir "$line")"
  done < <(scan_tmod)
  exit 0
fi

# ----------------------------------------------------------------------- Node
node_ok() {
  have "$1" || return 1
  "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)' 2>/dev/null
}

NODE_BIN=""
if have node && node_ok "$(command -v node)"; then
  NODE_BIN="$(command -v node)"
  ok "Node: $($NODE_BIN -v) ($NODE_BIN)"
elif [ -x "$DIR/runtime/bin/node" ] && node_ok "$DIR/runtime/bin/node"; then
  NODE_BIN="$DIR/runtime/bin/node"
  ok "Node: $($NODE_BIN -v) (本地运行时)"
else
  warn "未找到 Node.js >= 22.5，准备下载独立运行时（不需要 root）"
  have curl || have wget || die "需要 curl 或 wget 才能下载 Node.js"
  case "$(uname -m)" in
    x86_64|amd64) NARCH="x64" ;;
    aarch64|arm64) NARCH="arm64" ;;
    *) die "不支持的 CPU 架构: $(uname -m)" ;;
  esac
  OS="linux"
  [ "$(uname -s)" = "Darwin" ] && OS="darwin"
  if [ "$OS" = "linux" ] && ldd --version 2>&1 | grep -qi musl; then
    warn "检测到 musl（Alpine）。Node 官方构建依赖 glibc，可能无法运行；建议用 apk add nodejs npm"
  fi
  fetch() { # url, out
    if have curl; then curl -fsSL "$1" -o "$2"; else wget -qO "$2" "$1"; fi
  }
  TMPNODE="$(mktemp -d)"
  fetch "https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt" "$TMPNODE/SHASUMS256.txt" || die "下载 Node 版本信息失败，请检查网络"
  LINE="$(grep "node-v.*-${OS}-${NARCH}.tar.xz" "$TMPNODE/SHASUMS256.txt" | head -1 || true)"
  [ -n "$LINE" ] || die "没有找到 ${OS}-${NARCH} 的 Node 构建"
  FILE="$(printf '%s' "$LINE" | awk '{print $2}')"
  info "下载 $FILE ..."
  fetch "https://nodejs.org/dist/latest-v24.x/$FILE" "$TMPNODE/$FILE" || die "下载 Node 失败"
  ( cd "$TMPNODE" && printf '%s\n' "$LINE" | sha256sum -c - >/dev/null ) || die "Node 校验失败"
  mkdir -p "$DIR/runtime"
  tar -xJf "$TMPNODE/$FILE" -C "$DIR/runtime" --strip-components=1 || die "解压 Node 失败"
  rm -rf "$TMPNODE"
  NODE_BIN="$DIR/runtime/bin/node"
  node_ok "$NODE_BIN" || die "下载的 Node 无法运行（可能是 musl 系统）"
  ok "独立 Node 已安装: $($NODE_BIN -v)"
fi

export PATH="$(dirname "$NODE_BIN"):$PATH"

# -------------------------------------------------------------------- source
SCRIPT_SOURCE=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  CANDIDATE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  [ -f "$CANDIDATE/server/index.js" ] && SCRIPT_SOURCE="$CANDIDATE"
fi
[ -n "$SOURCE_DIR" ] && SCRIPT_SOURCE="$SOURCE_DIR"

if [ ! -f "$SCRIPT_SOURCE/server/index.js" ] && [ -f "$DIR/server/index.js" ] && [ -z "$SOURCE_DIR" ]; then
  SCRIPT_SOURCE="$DIR"
fi

copy_panel() {
  local src="$1"
  mkdir -p "$DIR"
  if [ "$src" = "$DIR" ]; then return 0; fi
  info "复制面板文件到 $DIR ..."
  if have rsync; then
    rsync -a --delete \
      --exclude 'data' --exclude '.env' --exclude 'node_modules' --exclude '.git' \
      --exclude '*.log' --exclude 'panel.pid' --exclude 'runtime' \
      --exclude 'start-bg.sh' --exclude 'stop.sh' --exclude '登录信息.txt' \
      "$src"/ "$DIR"/
  else
    ( cd "$src" && tar -cf - \
        --exclude='./data' --exclude='./.env' --exclude='./node_modules' --exclude='./.git' \
        --exclude='*.log' --exclude='./runtime' . ) | ( mkdir -p "$DIR" && cd "$DIR" && tar -xf - )
  fi
}

if [ -n "$SCRIPT_SOURCE" ] && [ -f "$SCRIPT_SOURCE/server/index.js" ]; then
  copy_panel "$SCRIPT_SOURCE"
else
  info "下载面板源码..."
  TMPDL="$(mktemp -d)"
  have curl || have wget || die "需要 curl 或 wget"
  if have curl; then
    curl -fsSL "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" -o "$TMPDL/panel.tar.gz" \
      || die "下载失败，请检查网络或改用 git clone 后运行 ./install.sh"
  else
    wget -qO "$TMPDL/panel.tar.gz" "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" \
      || die "下载失败，请检查网络"
  fi
  tar -xzf "$TMPDL/panel.tar.gz" -C "$TMPDL"
  SRC="$(find "$TMPDL" -maxdepth 1 -mindepth 1 -type d | head -1)"
  [ -f "$SRC/server/index.js" ] || die "下载包内容异常"
  copy_panel "$SRC"
  rm -rf "$TMPDL"
fi
ok "面板文件就绪"

# --------------------------------------------------------------- dependencies
info "安装依赖（首次约 1 分钟）..."
cd "$DIR"
if ! npm install --omit=dev --no-audit --no-fund >/tmp/tml-panel-npm.log 2>&1; then
  if [ -n "$SCRIPT_SOURCE" ] && [ -d "$SCRIPT_SOURCE/node_modules" ]; then
    warn "npm 安装失败，改为复制本地依赖"
    cp -a "$SCRIPT_SOURCE/node_modules" "$DIR/" || true
  else
    tail -20 /tmp/tml-panel-npm.log >&2
    die "npm install 失败"
  fi
fi
ok "依赖安装完成"

# ------------------------------------------------------------------ configure
if [ -z "$TMOD_DIR" ]; then
  scan_and_choose
fi
if [ -n "$TMOD_DIR" ] && [ ! -d "$TMOD_DIR" ]; then
  warn "目录不存在: $TMOD_DIR（稍后可在面板设置里修改）"
  TMOD_DIR=""
fi
[ -n "$TMOD_DIR" ] && ok "tModLoader: $TMOD_DIR"

if [ -z "$PORT" ] && [ -f "$DIR/.env" ]; then
  PORT="$(grep -E '^PORT=' "$DIR/.env" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
fi
if [ -z "$PORT" ]; then
  if [ "$YES" = "1" ] || [ ! -t 0 ]; then
    PORT="$DEFAULT_PORT"
  else
    printf '\n面板端口（简幻欢请填写积分开通的端口，直接回车用 %s）: ' "$DEFAULT_PORT" >&2
    read -r PORT || PORT=""
    PORT="${PORT:-$DEFAULT_PORT}"
  fi
fi
[[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "端口无效: $PORT"

if [ -z "$PASSWORD" ] && [ -f "$DIR/.env" ]; then
  PASSWORD="$(grep -E '^PANEL_PASSWORD=' "$DIR/.env" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
fi
if [ -z "$PASSWORD" ]; then
  PASSWORD="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n' | cut -c1-16)"
  GENERATED_PASSWORD=1
fi

set_env() { # key value
  local key="$1" value="$2" file="$DIR/.env"
  touch "$file"
  if grep -qE "^${key}=" "$file" 2>/dev/null; then
    awk -v k="$key" -v v="$value" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' "$file" > "$file.tmp"
    mv "$file.tmp" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

set_env PORT "$PORT"
set_env HOST "0.0.0.0"
set_env PANEL_PASSWORD "$PASSWORD"
set_env TMOD_DIR "$TMOD_DIR"
chmod 600 "$DIR/.env"
ok "配置已写入 $DIR/.env"

# ------------------------------------------------------------------ launchers
cat > "$DIR/stop.sh" <<'EOF'
#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
if [ -f panel.pid ] && kill "$(cat panel.pid)" 2>/dev/null; then
  rm -f panel.pid
  echo "面板已停止"
else
  echo "没有找到正在运行的面板进程"
fi
EOF
chmod +x "$DIR/stop.sh"

cat > "$DIR/run.sh" <<EOF
#!/usr/bin/env bash
cd "\$(dirname "\$0")" || exit 1
exec "$NODE_BIN" server/index.js
EOF
chmod +x "$DIR/run.sh"

cat > "$DIR/start-bg.sh" <<EOF
#!/usr/bin/env bash
cd "\$(dirname "\$0")" || exit 1
if [ -f panel.pid ] && kill -0 "\$(cat panel.pid)" 2>/dev/null; then
  echo "面板已在运行 (PID \$(cat panel.pid))"
  exit 0
fi
nohup "$NODE_BIN" server/index.js >> panel.log 2>&1 &
echo \$! > panel.pid
echo "面板已后台启动，日志: panel.log"
EOF
chmod +x "$DIR/start-bg.sh"

cat > "$DIR/登录信息.txt" <<EOF
tModLoader Server Loader
=======================
访问地址: http://<你的实例地址>:${PORT}
本地地址: http://127.0.0.1:${PORT}
管理员密码: ${PASSWORD}
安装目录: ${DIR}
tModLoader: ${TMOD_DIR:-未配置（登录后在面板里设置）}

开机自启(前台): cd ${DIR} && ./run.sh
手动后台: ./start-bg.sh
停止: ./stop.sh
日志: tail -f ${DIR}/panel.log
EOF
chmod 600 "$DIR/登录信息.txt"

# --------------------------------------------------------------------- start
start_now=1
if [ "$NO_START" = "1" ]; then
  start_now=0
elif [ "$YES" = "0" ] && [ -t 0 ]; then
  printf '\n现在后台启动面板？[Y/n] ' >&2
  read -r ans || ans=""
  case "$ans" in n|N|no|NO) start_now=0 ;; esac
fi

port_busy() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") >/dev/null 2>&1 || return 1
  exec 3>&- 2>/dev/null || true
  return 0
}

STARTED=0
if [ "$start_now" = "1" ]; then
  if port_busy "$PORT"; then
    warn "端口 $PORT 已被占用，跳过自动启动。请修改 .env 的 PORT 或先停止占用进程。"
  else
    info "启动面板..."
    ( cd "$DIR" && nohup "$NODE_BIN" server/index.js >> "$DIR/panel.log" 2>&1 & echo $! > "$DIR/panel.pid" )
    if have curl; then
      for _ in $(seq 1 40); do
        sleep 0.5
        if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
          STARTED=1
          break
        fi
      done
    else
      sleep 3
      STARTED=1
    fi
    if [ "$STARTED" = "1" ]; then
      ok "面板已启动 (PID $(cat "$DIR/panel.pid"))"
    else
      warn "启动后 20 秒内未通过健康检查，请查看 tail -f $DIR/panel.log"
    fi
  fi
fi

printf '\n%s\n' "${BOLD}================ 安装完成 ================${NC}"
printf '  面板地址   %shttp://<实例地址>:%s%s\n' "$BLUE" "$PORT" "$NC"
printf '  管理员密码 %s%s%s\n' "$BOLD" "$PASSWORD" "$NC"
printf '  安装目录   %s\n' "$DIR"
printf '  tModLoader %s\n' "${TMOD_DIR:-未配置（登录后可在面板里自动检测）}"
printf '  开机自启   cd %s && ./run.sh  （填到简幻欢启动命令）\n' "$DIR"
printf '  手动后台   ./start-bg.sh    停止: ./stop.sh\n'
printf '  查看日志   tail -f %s/panel.log\n' "$DIR"
printf '%s\n\n' "${BOLD}==========================================${NC}"
if [ "$GENERATED_PASSWORD" = "1" ]; then
  warn "密码已自动生成，也保存在 $DIR/登录信息.txt（请妥善保管并尽快修改）"
fi
if [ "$STARTED" = "0" ] && [ "$NO_START" = "0" ]; then
  printf '手动启动: cd %s && ./start-bg.sh\n\n' "$DIR"
fi
printf '浏览器打开后，若面板没有自动找到服务器，点击「自动检测服务器」即可。\n'
