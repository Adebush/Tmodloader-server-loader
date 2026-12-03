#!/usr/bin/env bash
# ============================================================================
# tModLoader Server Loader - 简幻欢 / 无终端一键启动脚本
#
# 用法（不需要控制台、不需要敲命令）：
#   1. 用文件管理把本文件内容覆盖到实例根目录的 start.sh（建议先备份原文件）
#   2. 在同目录新建 panel.env，设置 PANEL_PORT 为你在简幻欢开通的面板端口
#   3. 回控制台点「启动服务器」
#
# 脚本会自己完成后台准备：
#   - 下载 Node.js 运行时（npmmirror 优先，官方源兜底）
#   - 下载面板本体（jsDelivr 优先，GitHub 兜底）
#   - 启动面板，并由面板启动 tModLoader
#   - 把简幻欢控制台输入转发给游戏服务器（say/kick/save 等照常可用）
#   - 面板失败时自动退回直接启动游戏服务器，保证开服不受影响
# ============================================================================
set -uo pipefail

cd "$(dirname "$0")" || exit 1
ROOT="$(pwd)"
# Keep the host console readable for the panel: background commands would
# otherwise get /dev/null as stdin in non-interactive shells.
exec 9<&0 2>/dev/null || true
PANEL_DIR="$ROOT/tmod-panel"
ENV_FILE="$ROOT/panel.env"
REPO="Adebush/Tmodloader-server-loader"
BRANCH="main"
RUNTIME_VERSION="1.1.0"

log() { printf '[tml-panel] %s\n' "$*"; }

# ------------------------------------------------------------------ defaults
PANEL_PORT="${PANEL_PORT:-3000}"
PANEL_PASSWORD="${PANEL_PASSWORD:-}"
TMOD_LAUNCH="${TMOD_LAUNCH:-}"
PANEL_DISABLE="${PANEL_DISABLE:-0}"
PANEL_UPDATE="${PANEL_UPDATE:-0}"
PANEL_FORCE_NODE_DOWNLOAD="${PANEL_FORCE_NODE_DOWNLOAD:-0}"

if [ -f "$ENV_FILE" ]; then
  set +u
  # shellcheck disable=SC1090
  . "$ENV_FILE" 2>/dev/null || log "panel.env 格式有误，使用默认值"
  set -u
else
  if [ -f "$ROOT/tModLoader.dll" ]; then
    DEF_LAUNCH="dotnet tModLoader.dll -server -config serverconfig.txt"
  elif [ -x "$ROOT/tModLoaderServer" ]; then
    DEF_LAUNCH="./tModLoaderServer -config serverconfig.txt"
  else
    DEF_LAUNCH="dotnet tModLoader.dll -server -config serverconfig.txt"
  fi
  cat > "$ENV_FILE" <<ENVEOF
# 面板端口：简幻欢里用积分开通的那个端口（不要和游戏端口相同）
PANEL_PORT=3000
# 面板密码；留空则自动生成并打印在控制台
PANEL_PASSWORD=
# 游戏启动命令；如果原来的 start.sh 有 -modpath / -tmlsavedirectory 等参数，请抄到这里
TMOD_LAUNCH=$DEF_LAUNCH
# 临时关闭面板（1=只启动游戏）
PANEL_DISABLE=0
# 强制重新下载面板文件（更新面板时设为 1，启动一次后再改回 0）
PANEL_UPDATE=0
ENVEOF
  log "已创建 panel.env，请把 PANEL_PORT 改成你的面板端口后重启"
fi

PANEL_PORT="${PANEL_PORT:-3000}"
PANEL_PASSWORD="${PANEL_PASSWORD:-}"
TMOD_LAUNCH="${TMOD_LAUNCH:-}"
PANEL_DISABLE="${PANEL_DISABLE:-0}"
PANEL_UPDATE="${PANEL_UPDATE:-0}"
PANEL_FORCE_NODE_DOWNLOAD="${PANEL_FORCE_NODE_DOWNLOAD:-0}"

case "$PANEL_PORT" in
  ''|*[!0-9]*) PANEL_PORT=3000 ;;
esac
if [ "$PANEL_PORT" -lt 1 ] || [ "$PANEL_PORT" -gt 65535 ]; then
  log "PANEL_PORT 无效，使用默认 3000"
  PANEL_PORT=3000
fi

if [ -z "$TMOD_LAUNCH" ]; then
  if [ -f "$ROOT/tModLoader.dll" ]; then
    TMOD_LAUNCH="dotnet tModLoader.dll -server -config serverconfig.txt"
  elif [ -x "$ROOT/tModLoaderServer" ]; then
    TMOD_LAUNCH="./tModLoaderServer -config serverconfig.txt"
  else
    TMOD_LAUNCH="dotnet tModLoader.dll -server -config serverconfig.txt"
  fi
fi

# ------------------------------------------------------------------- helpers
have() { command -v "$1" >/dev/null 2>&1; }

if have curl; then
  fetch() { curl -fsSL -L --connect-timeout 12 --max-time 600 -o "$2" "$1"; }
elif have wget; then
  fetch() { wget -q -O "$2" --timeout=600 "$1"; }
else
  log "缺少 curl/wget，无法准备面板；将直接启动游戏服务器"
fi

extract_node() { # tarball
  mkdir -p "$PANEL_DIR/runtime"
  if tar -xzf "$1" -C "$PANEL_DIR/runtime" --strip-components=1 2>/dev/null; then
    return 0
  fi
  tar -xzf "$1" -C "$PANEL_DIR/runtime" 2>/dev/null || return 1
  NODEDIR="$(find "$PANEL_DIR/runtime" -maxdepth 1 -type d -name 'node-v*' | head -1)"
  [ -n "$NODEDIR" ] || return 1
  ( shopt -s dotglob 2>/dev/null; mv "$NODEDIR"/* "$PANEL_DIR/runtime"/ 2>/dev/null ) || true
  rmdir "$NODEDIR" 2>/dev/null || true
  return 0
}

node_ok() {
  [ -x "$1" ] || return 1
  "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)' 2>/dev/null
}

direct_launch() {
  log "直接启动游戏服务器：$TMOD_LAUNCH"
  if have bash; then
    exec bash -lc "$TMOD_LAUNCH"
  else
    exec sh -c "$TMOD_LAUNCH"
  fi
}

# ---------------------------------------------------------------------- Node
NODE_BIN=""
if [ "$PANEL_FORCE_NODE_DOWNLOAD" != "1" ] && have node && node_ok "$(command -v node)"; then
  NODE_BIN="$(command -v node)"
  log "使用系统 Node: $("$NODE_BIN" -v)"
elif node_ok "$PANEL_DIR/runtime/bin/node"; then
  NODE_BIN="$PANEL_DIR/runtime/bin/node"
  log "使用本地 Node: $("$NODE_BIN" -v)"
else
  case "$(uname -m)" in
    x86_64|amd64) NARCH="x64" ;;
    aarch64|arm64) NARCH="arm64" ;;
    *) NARCH="" ;;
  esac
  OS="linux"
  [ "$(uname -s)" = "Darwin" ] && OS="darwin"
  if [ -n "$NARCH" ] && { have curl || have wget; }; then
    mkdir -p "$PANEL_DIR/runtime"
    for MIRROR in "https://npmmirror.com/mirrors/node" "https://nodejs.org/dist"; do
      log "下载 Node 运行时（$MIRROR）..."
      if fetch "$MIRROR/latest-v24.x/SHASUMS256.txt" "$PANEL_DIR/runtime/SHASUMS256.txt" 2>/dev/null; then
        LINE="$(grep -E "node-v.*-${OS}-${NARCH}\.tar\.gz$" "$PANEL_DIR/runtime/SHASUMS256.txt" | head -1 || true)"
        FILE="$(printf '%s' "$LINE" | awk '{print $2}')"
        if [ -n "$FILE" ] && fetch "$MIRROR/latest-v24.x/$FILE" "$PANEL_DIR/runtime/$FILE"; then
          VERIFIED=1
          if have sha256sum; then
            ( cd "$PANEL_DIR/runtime" && printf '%s\n' "$LINE" | sha256sum -c - >/dev/null 2>&1 ) || VERIFIED=0
          elif have shasum; then
            ( cd "$PANEL_DIR/runtime" && printf '%s\n' "$LINE" | shasum -a 256 -c - >/dev/null 2>&1 ) || VERIFIED=0
          else
            log "缺少 sha256 校验工具，跳过校验"
          fi
          if [ "$VERIFIED" = "1" ]; then
            if extract_node "$PANEL_DIR/runtime/$FILE"; then
              rm -f "$PANEL_DIR/runtime/$FILE" "$PANEL_DIR/runtime/SHASUMS256.txt"
              if node_ok "$PANEL_DIR/runtime/bin/node"; then
                NODE_BIN="$PANEL_DIR/runtime/bin/node"
                log "Node 就绪: $("$NODE_BIN" -v)"
                break
              fi
            fi
          else
            log "Node 校验失败，尝试下一个源"
          fi
        fi
      fi
    done
  fi
fi

# --------------------------------------------------------- dotnet / mise glue
if have mise; then
  log "mise: 安装/启用 dotnet 8.0（首次较慢）..."
  mise use -g dotnet@8.0 >/dev/null 2>&1 || log "mise dotnet 安装失败，继续尝试"
fi
if ! have dotnet && have mise; then
  TMOD_LAUNCH="mise exec -- $TMOD_LAUNCH"
fi

# ---------------------------------------------------------------- panel files
ensure_panel() {
  if [ "$PANEL_UPDATE" = "1" ]; then
    rm -rf "$PANEL_DIR/server" "$PANEL_DIR/public" "$PANEL_DIR/node_modules"
  fi
  if [ -f "$PANEL_DIR/server/index.js" ] && [ -d "$PANEL_DIR/node_modules" ]; then
    return 0
  fi
  log "下载面板文件..."
  TMP="$(mktemp -d 2>/dev/null || echo /tmp/tml-panel-dl)"
  mkdir -p "$TMP"
  for URL in \
    "https://cdn.jsdelivr.net/gh/$REPO@$BRANCH/dist/panel-runtime-${RUNTIME_VERSION}.tar.gz" \
    "https://raw.githubusercontent.com/$REPO/$BRANCH/dist/panel-runtime-${RUNTIME_VERSION}.tar.gz" \
    "https://github.com/$REPO/raw/$BRANCH/dist/panel-runtime-${RUNTIME_VERSION}.tar.gz" \
    "https://cdn.jsdelivr.net/gh/$REPO@$BRANCH/dist/panel-runtime.tar.gz"; do
    if fetch "$URL" "$TMP/panel-runtime.tar.gz" 2>/dev/null; then
      if tar -xzf "$TMP/panel-runtime.tar.gz" -C "$ROOT" 2>/dev/null && [ -f "$PANEL_DIR/server/index.js" ]; then
        log "面板下载完成"
        rm -rf "$TMP"
        return 0
      fi
    fi
  done

  # 最后兜底：拉源码 + npm install
  log "预编译包下载失败，尝试源码安装..."
  for URL in \
    "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" \
    "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz"; do
    if fetch "$URL" "$TMP/src.tar.gz" 2>/dev/null; then
      mkdir -p "$TMP/src"
      if tar -xzf "$TMP/src.tar.gz" -C "$TMP/src" 2>/dev/null; then
        SRC="$(find "$TMP/src" -maxdepth 1 -mindepth 1 -type d | head -1)"
        mkdir -p "$PANEL_DIR"
        cp -a "$SRC/server" "$SRC/public" "$SRC/package.json" "$SRC/package-lock.json" "$PANEL_DIR/" 2>/dev/null
        if ( cd "$PANEL_DIR" && npm install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com >/dev/null 2>&1 ); then
          rm -rf "$TMP"
          return 0
        fi
      fi
    fi
  done
  rm -rf "$TMP"
  return 1
}

# ------------------------------------------------------------------- password
if [ -z "$PANEL_PASSWORD" ]; then
  PANEL_PASSWORD="$(od -An -N12 -tx1 /dev/urandom 2>/dev/null | tr -d ' \n')"
  [ -n "$PANEL_PASSWORD" ] || PANEL_PASSWORD="panel-$(date +%s)"
fi

write_info() {
  cat > "$ROOT/面板登录信息.txt" <<INFOEOF
tModLoader Server Loader
访问地址: http://<实例IP>:$PANEL_PORT
管理员密码: $PANEL_PASSWORD
面板目录: $PANEL_DIR
游戏命令: $TMOD_LAUNCH
INFOEOF
  chmod 600 "$ROOT/面板登录信息.txt" 2>/dev/null || true
}

# --------------------------------------------------------------- sanity checks
if [ "$PANEL_DISABLE" = "1" ]; then
  log "PANEL_DISABLE=1，仅启动游戏服务器"
  direct_launch
fi

if ! node_ok "$NODE_BIN"; then
  log "Node 运行时不可用，面板无法启动；直接启动游戏服务器"
  direct_launch
fi

port_owner_is_panel() {
  if have curl; then
    curl -fsS --max-time 3 "http://127.0.0.1:$PANEL_PORT/api/health" 2>/dev/null | grep -q '"ok":true'
    return $?
  fi
  return 1
}

if port_owner_is_panel; then
  log "面板已在运行（端口 $PANEL_PORT），本脚本退出；如需重启请先在简幻欢停止实例"
  exit 0
fi

if ! ensure_panel; then
  log "面板下载失败，直接启动游戏服务器（面板不影响开服）"
  direct_launch
fi

# -------------------------------------------------------------------- run it
write_info >/dev/null 2>&1 || true

export PANEL_PORT="$PANEL_PORT"
export HOST="0.0.0.0"
export DATA_DIR="$PANEL_DIR/data"
export TMOD_DIR="$ROOT"
export TMOD_LAUNCH_CMD="$TMOD_LAUNCH"
export PANEL_PASSWORD="$PANEL_PASSWORD"
export AUTO_START="1"
export PANEL_TEE="1"
export PANEL_CONSOLE_BRIDGE="1"
export NODE_ENV="production"

cat > "$PANEL_DIR/.env" <<DOTENV
PANEL_PORT=$PANEL_PORT
HOST=0.0.0.0
PANEL_PASSWORD=$PANEL_PASSWORD
TMOD_DIR=$ROOT
TMOD_LAUNCH_CMD=$TMOD_LAUNCH
DOTENV
chmod 600 "$PANEL_DIR/.env" 2>/dev/null || true

log "启动面板: http://0.0.0.0:$PANEL_PORT"
log "管理员密码: $PANEL_PASSWORD"
log "面板会自动启动 tModLoader；控制台输入会转发给服务器"

cd "$PANEL_DIR" || direct_launch
if [ -r /dev/fd/9 ]; then
  "$NODE_BIN" server/index.js <&9 &
else
  "$NODE_BIN" server/index.js &
fi
PANEL_PID=$!

term_handler() {
  log "收到停止信号，正在关闭面板与服务器..."
  kill -TERM "$PANEL_PID" 2>/dev/null || true
  wait "$PANEL_PID" 2>/dev/null || true
  exit 0
}
trap term_handler TERM INT

# Give the panel time to bind; if it dies immediately, keep the game alive.
HEALTHY=0
I=0
while [ "$I" -lt 30 ]; do
  I=$((I + 1))
  sleep 0.5
  if ! kill -0 "$PANEL_PID" 2>/dev/null; then
    break
  fi
  if have curl; then
    if curl -fsS --max-time 2 "http://127.0.0.1:$PANEL_PORT/api/health" >/dev/null 2>&1; then
      HEALTHY=1
      break
    fi
  else
    HEALTHY=1
    break
  fi
done

if [ "$HEALTHY" = "1" ]; then
  log "面板已就绪，游戏服务器由面板托管"
  wait "$PANEL_PID"
  EXIT_CODE=$?
  log "面板进程退出（code=$EXIT_CODE）"
  exit "$EXIT_CODE"
fi

kill -TERM "$PANEL_PID" 2>/dev/null || true
wait "$PANEL_PID" 2>/dev/null || true
log "面板未能就绪，回退为直接启动游戏服务器"
direct_launch
