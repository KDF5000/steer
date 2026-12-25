#!/usr/bin/env bash
set -euo pipefail

# One-command zero-dependency installer/upgrader for a Steer multi-machine pool node.
# Installs Docker, relay-node (with embedded sandbox proxy), relay-shim, and steer-task image.
# Works on fresh machines with NO local steer repo, NO Go, and NO Docker pre-installed.
#
# Usage:
#   curl -fsSL http://<steer-host>/api/v1/pool-node/install.sh | \
#     STEER_BUNDLE_URL="http://<steer-host>/api/v1/pool-node" \
#     STEER_PROXY_HMAC_SECRET="<shared-secret>" \
#     bash -s -- --provider all

PROVIDER="all"
BUNDLE_URL="${STEER_BUNDLE_URL:-}"
BUNDLE_DIR=""
DATA_DIR="${RELAY_PROXY_DATA_DIR:-$HOME/.local/share/relay/sandbox-proxy}"
IMAGE="steer-task:latest"
HMAC_SECRET="${STEER_PROXY_HMAC_SECRET:-${RELAY_PROXY_HMAC_SECRET:-}}"

while (($#)); do
  case "$1" in
    --provider) PROVIDER="$2"; shift 2 ;;
    --bundle-url) BUNDLE_URL="$2"; shift 2 ;;
    --bundle-dir) BUNDLE_DIR="$2"; shift 2 ;;
    --data-dir) DATA_DIR="$2"; shift 2 ;;
    --image) IMAGE="$2"; shift 2 ;;
    --hmac-secret) HMAC_SECRET="$2"; shift 2 ;;
    --warm) shift ;; # deprecated no-op: repos are fetched on demand per session
    -h|--help)
      sed -n '4,13p' "$0"
      exit 0
      ;;
    *) echo "Unknown arg: $1" >&2; exit 2 ;;
  esac
done

BIN_DIR="$HOME/.local/bin"
NVM_BINS="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | paste -sd: - || true)"
export PATH="$BIN_DIR:$HOME/bin:/usr/local/bin:$HOME/.local/node/bin${NVM_BINS:+:$NVM_BINS}:$PATH"
RELAY_CFG="$HOME/.config/relay/node.json"
mkdir -p "$BIN_DIR" "$DATA_DIR"

run_root() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    echo "ERROR: root/sudo required to run: $*" >&2
    return 1
  fi
}

echo "[1/5] Checking Docker ..."
SANDBOX_NETWORK=""
ADDED_DOCKER_GROUP="false"
ensure_docker_iptables_compat() {
  local iptables_bin=""
  iptables_bin="$(command -v iptables 2>/dev/null || true)"
  if [[ -z "$iptables_bin" && -x /sbin/iptables ]]; then
    iptables_bin="/sbin/iptables"
  elif [[ -z "$iptables_bin" && -x /usr/sbin/iptables ]]; then
    iptables_bin="/usr/sbin/iptables"
  fi
  if [[ -n "$iptables_bin" ]]; then
    run_root /sbin/modprobe iptable_nat >/dev/null 2>&1 || run_root modprobe iptable_nat >/dev/null 2>&1 || true
    if ! run_root "$iptables_bin" -t nat -L -n >/dev/null 2>&1; then
      echo "  Kernel lacks iptables nat table; configuring /etc/docker/daemon.json with iptables=false ..."
      SANDBOX_NETWORK="host"
      run_root mkdir -p /etc/docker
      run_root chmod 0755 /etc/docker
      run_root python3 - <<'PY'
import json, os
p = "/etc/docker/daemon.json"
cfg = {}
if os.path.exists(p):
    try:
        with open(p) as f:
            cfg = json.load(f)
    except Exception:
        cfg = {}
cfg["iptables"] = False
with open(p, "w") as f:
    json.dump(cfg, f, indent=2)
    f.write("\n")
os.chmod(p, 0o644)
PY
    fi
  fi
}

docker_ready() {
  docker info >/dev/null 2>&1 || (command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1)
}
if command -v docker >/dev/null 2>&1 && ! docker_ready; then
  ensure_docker_iptables_compat
  run_root systemctl enable --now docker >/dev/null 2>&1 || run_root service docker start >/dev/null 2>&1 || true
fi
if ! command -v docker >/dev/null 2>&1 || ! docker_ready; then
  echo "  Docker not found or not healthy; installing Docker automatically ..."
  ensure_docker_iptables_compat
  if command -v apt-get >/dev/null 2>&1; then
    run_root dpkg --configure -a >/dev/null 2>&1 || true
    if run_root docker info >/dev/null 2>&1; then
      echo "  Recovered existing Docker installation."
    else
      run_root apt-get update -y
      if ! run_root apt-get install -y docker.io 2>/dev/null; then
        echo "  Adding Docker CE apt repository (TUNA mirror) ..."
        if dpkg -l docker-ce 2>/dev/null | grep -qE '^i[^i]'; then
          echo "  Removing half-configured docker-ce package before upgrading ..."
          run_root dpkg --remove --force-remove-reinstreq docker-ce 2>/dev/null || true
        fi
        run_root apt-get install -y ca-certificates curl gnupg lsb-release apt-transport-https || true
        CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME:-$(lsb_release -cs 2>/dev/null || echo stretch)}")"
        DISTRO="$(. /etc/os-release && echo "${ID:-debian}")"
        run_root mkdir -p /etc/apt/keyrings
        curl -fsSL "https://mirrors.tuna.tsinghua.edu.cn/docker-ce/linux/${DISTRO}/gpg" \
          | run_root gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
        run_root chmod a+r /etc/apt/keyrings/docker.gpg
        echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://mirrors.tuna.tsinghua.edu.cn/docker-ce/linux/${DISTRO} ${CODENAME} stable" \
          | run_root tee /etc/apt/sources.list.d/docker.list >/dev/null
        run_root apt-get update -y
        run_root apt-get install -y docker-ce docker-ce-cli containerd.io
      fi
    fi
  elif command -v dnf >/dev/null 2>&1; then
    run_root dnf install -y docker
  elif command -v yum >/dev/null 2>&1; then
    run_root yum install -y docker
  else
    echo "ERROR: unsupported package manager; please install Docker manually." >&2
    exit 1
  fi
  run_root systemctl enable --now docker >/dev/null 2>&1 || run_root service docker start || true
fi

DOCKER_CMD=(docker)
if ! docker info >/dev/null 2>&1; then
  if [[ "$(id -u)" -ne 0 ]]; then
    echo "  Adding $USER to docker group ..."
    run_root usermod -aG docker "$USER" || true
    ADDED_DOCKER_GROUP="true"
  fi
  if docker info >/dev/null 2>&1; then
    DOCKER_CMD=(docker)
  elif command -v sudo >/dev/null 2>&1 && sudo docker info >/dev/null 2>&1; then
    DOCKER_CMD=(sudo docker)
  else
    echo "ERROR: Docker daemon is not accessible. Run 'sudo usermod -aG docker $USER' and re-login." >&2
    exit 1
  fi
fi
echo "  Docker ready: $("${DOCKER_CMD[@]}" info --format '{{.ServerVersion}}')"

echo "[2/5] Installing relay-node (with embedded sandbox proxy) & relay-shim to $BIN_DIR ..."
for bin in relay-node relay-shim; do
  if [[ -n "$BUNDLE_DIR" && -x "$BUNDLE_DIR/dist/$bin" ]]; then
    install -m 0755 "$BUNDLE_DIR/dist/$bin" "$BIN_DIR/$bin.new"
    mv -f "$BIN_DIR/$bin.new" "$BIN_DIR/$bin"
  elif [[ -n "$BUNDLE_URL" ]]; then
    echo "  Downloading $bin from $BUNDLE_URL/dist/$bin ..."
    curl -fsSL -o "$BIN_DIR/$bin.new" "${BUNDLE_URL%/}/dist/$bin"
    chmod 0755 "$BIN_DIR/$bin.new"
    mv -f "$BIN_DIR/$bin.new" "$BIN_DIR/$bin"
  elif [[ ! -x "$BIN_DIR/$bin" ]]; then
    echo "ERROR: specify STEER_BUNDLE_URL or --bundle-dir to install $bin" >&2
    exit 1
  fi
done

echo "[3/5] Installing zero-credential task container image $IMAGE ..."
if ! "${DOCKER_CMD[@]}" image inspect "$IMAGE" >/dev/null 2>&1; then
  LOADED_PREBUILT="false"
  if [[ -n "$BUNDLE_DIR" && -f "$BUNDLE_DIR/dist/steer-task.tar.gz" ]]; then
    echo "  Loading prebuilt $IMAGE from $BUNDLE_DIR/dist/steer-task.tar.gz ..."
    if gzip -dc "$BUNDLE_DIR/dist/steer-task.tar.gz" | "${DOCKER_CMD[@]}" load; then
      LOADED_PREBUILT="true"
    fi
  elif [[ -n "$BUNDLE_URL" ]]; then
    echo "  Downloading prebuilt $IMAGE from $BUNDLE_URL/dist/steer-task.tar.gz ..."
    if curl -fsSL "${BUNDLE_URL%/}/dist/steer-task.tar.gz" | gzip -dc | "${DOCKER_CMD[@]}" load; then
      LOADED_PREBUILT="true"
    fi
  fi
  if [[ "$LOADED_PREBUILT" != "true" ]]; then
    echo "  Prebuilt image unavailable; building $IMAGE locally ..."
    BUILD_TMP="$(mktemp -d)"
    trap 'rm -rf "$BUILD_TMP"' EXIT
    cp -p "$BIN_DIR/relay-shim" "$BUILD_TMP/relay-shim"
    BASE_IMG="docker.1ms.run/library/node:22-bookworm-slim"
    if ! "${DOCKER_CMD[@]}" pull "$BASE_IMG" >/dev/null 2>&1; then
      BASE_IMG="docker.m.daocloud.io/library/node:22-bookworm-slim"
      if ! "${DOCKER_CMD[@]}" pull "$BASE_IMG" >/dev/null 2>&1; then
        BASE_IMG="node:22-bookworm-slim"
      fi
    fi
    cat > "$BUILD_TMP/Dockerfile" <<DOCKERFILE
FROM ${BASE_IMG}
RUN sed -i 's|http://deb.debian.org|https://mirrors.tuna.tsinghua.edu.cn|g; s|http://security.debian.org|https://mirrors.tuna.tsinghua.edu.cn|g' /etc/apt/sources.list.d/debian.sources \\
 && apt-get update && apt-get install -y --no-install-recommends \\
      bubblewrap ca-certificates git ripgrep jq curl python3 \\
    && rm -rf /var/lib/apt/lists/*
COPY relay-shim /usr/local/bin/relay-shim
RUN chmod 0755 /usr/local/bin/relay-shim \\
 && ln -s /usr/local/bin/relay-shim /usr/local/bin/bytedcli \\
 && ln -s /usr/local/bin/relay-shim /usr/local/bin/codebase \\
 && ln -s /usr/local/bin/relay-shim /usr/local/bin/lark-cli \\
 && ln -s /usr/local/bin/relay-shim /usr/local/bin/orthrus-cli \\
 && ln -s /usr/local/bin/relay-shim /usr/local/bin/ssh
ENV RELAY_PROXY_SOCK=/run/relay/proxy.sock
DOCKERFILE
    "${DOCKER_CMD[@]}" build -t "$IMAGE" "$BUILD_TMP"
  fi
fi

# Older prebuilt or already-installed images lack Trae's Linux sandbox launcher.
if ! "${DOCKER_CMD[@]}" run --rm --network none --entrypoint /bin/sh "$IMAGE" \
  -c 'command -v bwrap >/dev/null'; then
  echo "  Installing bubblewrap in $IMAGE ..."
  "${DOCKER_CMD[@]}" build -t "$IMAGE" - <<DOCKERFILE
FROM ${IMAGE}
RUN sed -i 's|http://mirrors.tuna.tsinghua.edu.cn|https://mirrors.tuna.tsinghua.edu.cn|g' /etc/apt/sources.list.d/debian.sources \\
    && apt-get update && apt-get install -y --no-install-recommends bubblewrap \\
    && rm -rf /var/lib/apt/lists/*
DOCKERFILE
fi

echo "[4/5] Cleaning up legacy standalone steer-proxy service (if any) ..."
if systemctl --user list-unit-files steer-proxy.service >/dev/null 2>&1; then
  systemctl --user disable --now steer-proxy.service >/dev/null 2>&1 || true
fi
rm -f "$HOME/.config/systemd/user/steer-proxy.service" "$BIN_DIR/steer-proxy" "$BIN_DIR/steer-shim"
systemctl --user daemon-reload >/dev/null 2>&1 || true

echo "[5/5] Configuring embedded sandbox proxy & Docker sandbox in $RELAY_CFG ..."
if [[ ! -f "$RELAY_CFG" ]]; then
  echo "WARNING: $RELAY_CFG not found; enroll relay-node first from Steer UI, then re-run this script." >&2
  exit 0
fi

cp -p "$RELAY_CFG" "$RELAY_CFG.backup.$(date +%Y%m%d%H%M%S)"
python3 - <<PY
import json, os, shutil

cfg_path = "$RELAY_CFG"
provider = "$PROVIDER"
image = "$IMAGE"
data_dir = os.path.realpath("$DATA_DIR")
sock_path = os.path.join(data_dir, "run", "proxy.sock")
hmac_secret = "$HMAC_SECRET"
bundle_url = "$BUNDLE_URL".rstrip("/")
challenge_url = ""
vault_url = ""
if bundle_url.endswith("/pool-node"):
    challenge_url = bundle_url[:-len("/pool-node")] + "/sandbox-challenges"
    vault_url = bundle_url[:-len("/pool-node")] + "/sandbox-vault"
elif bundle_url:
    challenge_url = bundle_url + "/../sandbox-challenges"
    vault_url = bundle_url + "/../sandbox-vault"
sandbox_network = "$SANDBOX_NETWORK"

with open(cfg_path) as f:
    cfg = json.load(f)

existing_proxy = cfg.get("proxy") or {}
tools = dict(existing_proxy.get("tools") or {})
bytedcli_path = shutil.which("bytedcli")
if bytedcli_path:
    bytedcli_env = {
        "BYTEDCLI_PROFILE": "{{.User.BytedCLIProfile}}",
        "KRB5CCNAME": "FILE:/dev/null"
    }
    # If bytedcli is a Node script installed via nvm, ensure its Node bin dir is in PATH.
    real_bytedcli = os.path.realpath(bytedcli_path)
    node_candidates = [os.path.dirname(bytedcli_path)]
    if os.path.islink(bytedcli_path):
        link_target = os.readlink(bytedcli_path)
        if not os.path.isabs(link_target):
            link_target = os.path.join(os.path.dirname(bytedcli_path), link_target)
        node_candidates.append(os.path.dirname(link_target))
    cur_dir = os.path.dirname(real_bytedcli)
    for _ in range(8):
        if not cur_dir or cur_dir == "/":
            break
        node_candidates.append(cur_dir)
        node_candidates.append(os.path.join(cur_dir, "bin"))
        parent_dir = os.path.dirname(cur_dir)
        if parent_dir == cur_dir:
            break
        cur_dir = parent_dir
    for candidate_dir in node_candidates:
        if os.path.isfile(os.path.join(candidate_dir, "node")):
            base_path = os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin")
            if candidate_dir not in base_path.split(":"):
                bytedcli_env["PATH"] = candidate_dir + ":" + base_path
            else:
                bytedcli_env["PATH"] = base_path
            break
    if "bytedcli" not in tools:
        tools["bytedcli"] = {
            "bin": bytedcli_path,
            "env": bytedcli_env,
            "unset_env": ["SSH_AUTH_SOCK"],
            "require_approval": ["codebase mr merge*", "tce deploy*"],
            "timeout_sec": 60,
            "shared_files": {
                "~/.local/share/bytedcli/data/plugin-lock.json": "~/.local/share/bytedcli/profiles/{{.User.BytedCLIProfile}}/data/plugin-lock.json"
            },
            "auth": {
                "provider": "bytedcli",
                "check_cmd": ["--json", "auth", "status"],
                "begin_cmd": ["--json", "auth", "login", "--begin"],
                "complete_cmd": ["--json", "auth", "login", "--complete"],
                "vault_dir": "~/.local/share/bytedcli/profiles/{{.User.BytedCLIProfile}}",
                "title": "ByteCloud 身份授权",
                "summary": "请点击下方按钮完成本人 ByteCloud 授权，授权后自动继续执行并在所有 Pool 节点间同步。"
            }
        }
    else:
        tools["bytedcli"].setdefault("shared_files", {})["~/.local/share/bytedcli/data/plugin-lock.json"] = "~/.local/share/bytedcli/profiles/{{.User.BytedCLIProfile}}/data/plugin-lock.json"
        if "PATH" in bytedcli_env:
            tools["bytedcli"].setdefault("env", {})["PATH"] = bytedcli_env["PATH"]
lark_path = shutil.which("lark-cli")
if lark_path and "lark-cli" not in tools:
    tools["lark-cli"] = {
        "bin": lark_path,
        "env": {"HOME": "{{.User.LarkHome}}"},
        "timeout_sec": 60,
        "auth": {
            "provider": "lark-cli",
            "check_cmd": ["auth", "status"],
            "begin_cmd": ["auth", "login"],
            "vault_dir": "{{.User.LarkHome}}",
            "title": "飞书 CLI 身份授权",
            "summary": "请点击下方按钮完成飞书 CLI 授权。"
        }
    }
orthrus_path = shutil.which("orthrus-cli")
if orthrus_path and "orthrus-cli" not in tools:
    tools["orthrus-cli"] = {
        "bin": orthrus_path,
        "env": {"KRB5CCNAME": "{{.User.KRB5CCName}}"},
        "unset_env": ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"],
        "require_approval": ["demand*", "apply*", "admin*"],
        "timeout_sec": 30
    }
ssh_path = shutil.which("ssh")
if ssh_path:
    host_user = os.environ.get("USER") or ""
    existing_ssh = tools.get("ssh") or {}
    existing_policy = dict(existing_ssh.get("ssh_policy") or {})
    existing_policy.setdefault("enabled", True)
    existing_policy.setdefault("require_auth_tool", "bytedcli")
    if host_user and not existing_policy.get("default_jump_user"):
        existing_policy["default_jump_user"] = host_user
    existing_policy.setdefault("require_approval_write", True)
    tools["ssh"] = {
        "bin": ssh_path,
        "timeout_sec": existing_ssh.get("timeout_sec", 60),
        "ssh_policy": existing_policy
    }

cfg["proxy"] = {
    "socket_path": sock_path,
    "data_dir": data_dir,
    "bytedcli_bin": shutil.which("bytedcli") or existing_proxy.get("bytedcli_bin", ""),
    "git_bin": shutil.which("git") or "/usr/bin/git",
    "perm_cache_sec": existing_proxy.get("perm_cache_sec", 300),
    "hmac_secret": hmac_secret or existing_proxy.get("hmac_secret", ""),
    "challenge_url": challenge_url or existing_proxy.get("challenge_url", ""),
    "vault_url": vault_url or existing_proxy.get("vault_url", ""),
    "tools": tools,
    "repos": existing_proxy.get("repos") or []
}

patched = 0
for rt in cfg.get("runtimes", []):
    rt_provider = (rt.get("provider") or rt.get("kind") or "").lower()
    if provider != "all" and rt_provider != provider.lower():
        continue
    extra_mounts = []
    cmd = rt.get("command") or ""
    resolved_cmd = shutil.which(cmd) if cmd else None
    trae_share = os.path.expanduser("~/.local/share/traex")
    trae_current_bin = os.path.join(trae_share, "current", "traex")
    if rt_provider == "trae" and resolved_cmd and os.path.isfile(trae_current_bin):
        # Mount ~/.local/share/traex and resolve through current/ so traex auto-updates
        # (e.g. 0.217 -> 0.218) never leave stale hardcoded version paths in node.json.
        real_share = os.path.realpath(trae_share)
        extra_mounts.append("{0}:{0}:ro".format(real_share))
        if trae_share != real_share:
            extra_mounts.append("{0}:{1}:ro".format(real_share, trae_share))
        extra_mounts.append("{0}:{1}:ro".format(trae_current_bin, resolved_cmd))
        trae_current_host = os.path.join(trae_share, "current", "traex-code-mode-host")
        if os.path.isfile(trae_current_host):
            cmd_dir = os.path.dirname(resolved_cmd)
            extra_mounts.append("{0}:{1}:ro".format(trae_current_host, os.path.join(cmd_dir, "traex-code-mode-host")))
    elif resolved_cmd:
        real_cmd = os.path.realpath(resolved_cmd)
        extra_mounts.append("{0}:{0}:ro".format(real_cmd))
        if resolved_cmd != real_cmd:
            extra_mounts.append("{0}:{1}:ro".format(real_cmd, resolved_cmd))
        real_dir = os.path.dirname(real_cmd)
        cmd_dir = os.path.dirname(resolved_cmd)
        code_mode_host = os.path.join(real_dir, "traex-code-mode-host")
        if os.path.isfile(code_mode_host):
            extra_mounts.append("{0}:{0}:ro".format(code_mode_host))
            sibling_dst = os.path.join(cmd_dir, "traex-code-mode-host")
            if sibling_dst != code_mode_host:
                extra_mounts.append("{0}:{1}:ro".format(code_mode_host, sibling_dst))
    if rt_provider == "trae":
        trae_dir = os.path.expanduser("~/.trae")
        if os.path.isdir(trae_dir):
            extra_mounts.append("{0}:/tmp/.trae:rw".format(os.path.realpath(trae_dir)))
    rt["sandbox"] = {
        "mode": "docker",
        "only_pool_mode": True,
        "image": image,
        "proxy_sock": sock_path,
        "extra_mounts": extra_mounts,
        "idle_stop": "12h",
        "idle_remove": "168h"
    }
    if sandbox_network:
        rt["sandbox"]["network"] = sandbox_network
    elif os.path.exists("/etc/docker/daemon.json"):
        try:
            with open("/etc/docker/daemon.json") as df:
                dcfg = json.load(df)
            if dcfg.get("iptables") is False:
                rt["sandbox"]["network"] = "host"
        except Exception:
            pass
    patched += 1

with open(cfg_path, "w") as f:
    json.dump(cfg, f, indent=2)
    f.write("\n")
os.chmod(cfg_path, 0o600)
print("Configured embedded proxy and patched {0} runtime(s) in {1}".format(patched, cfg_path))
PY

if [[ "$ADDED_DOCKER_GROUP" == "true" ]]; then
  echo "  Refreshing systemd user session groups so relay-node can access docker.sock ..."
  run_root systemctl restart "user@$(id -u).service" >/dev/null 2>&1 || true
fi

if systemctl --user restart relay-node.service >/dev/null 2>&1; then
  systemctl --user --no-pager status relay-node.service | head -n 20
else
  echo "Please restart relay-node manually if not managed by systemd --user."
fi
