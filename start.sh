#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-5173}"
URL="http://localhost:${PORT}/"

cd "$PROJECT_DIR"

ensure_node_env() {
  # 兼容非交互式终端（如快捷键/脚本工具启动）加载 Homebrew / fnm / nvm 环境
  if ! command -v npm >/dev/null 2>&1; then
    export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/share/fnm:$HOME/.fnm:$PATH"
    if command -v fnm >/dev/null 2>&1; then
      eval "$(fnm env)"
    elif [ -s "$HOME/.nvm/nvm.sh" ]; then
      # nvm.sh 内部存在未初始化变量与非零返回判断，加载时临时关闭 -eu
      set +eu
      # shellcheck disable=SC1091
      . "$HOME/.nvm/nvm.sh"
      set -eu
    fi
  fi

  if ! command -v npm >/dev/null 2>&1; then
    echo "❌ 未找到 npm，请先安装 Node.js。"
    exit 1
  fi

  # 首次运行自动安装依赖
  if [ ! -d "$PROJECT_DIR/node_modules" ]; then
    echo "📦 首次运行，正在安装依赖..."
    npm install
  fi
}

start_project() {
  ensure_node_env

  # 如果端口已被占用，探测是否为本项目的本地桥接服务
  if lsof -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1; then
    local bridge_probe=""
    if command -v curl >/dev/null 2>&1; then
      bridge_probe="$(curl -fsS --max-time 1 "http://localhost:${PORT}/api/local/status" 2>/dev/null || true)"
    fi
    if printf '%s' "$bridge_probe" | grep -q '"available":true'; then
      echo "✅ 数字桩训练服务已在运行：${URL}"
      open "$URL"
      exit 0
    fi
    echo "❌ 端口 ${PORT} 已被其他进程占用，请关闭占用进程或使用 PORT=5174 $(basename "$0") 更换端口。"
    exit 1
  fi

  echo "🚀 正在启动数字桩记忆训练系统：${URL}"
  echo "💡 按 Ctrl + C 可停止服务"
  exec npx vite --host --port "$PORT" --strictPort --open
}

print_github_links() {
  local origin_url="$1"
  local cleaned owner repo

  cleaned="${origin_url%.git}"
  owner=""
  repo=""

  if [[ "$cleaned" =~ ^https?://github\.com/([^/]+)/([^/]+)$ ]]; then
    owner="${BASH_REMATCH[1]}"
    repo="${BASH_REMATCH[2]}"
  elif [[ "$cleaned" =~ ^git@github\.com:([^/]+)/([^/]+)$ ]]; then
    owner="${BASH_REMATCH[1]}"
    repo="${BASH_REMATCH[2]}"
  elif [[ "$cleaned" =~ ^ssh://git@github\.com/([^/]+)/([^/]+)$ ]]; then
    owner="${BASH_REMATCH[1]}"
    repo="${BASH_REMATCH[2]}"
  fi

  if [ -n "$owner" ] && [ -n "$repo" ]; then
    local lower_owner
    lower_owner="$(printf '%s' "$owner" | tr '[:upper:]' '[:lower:]')"
    echo "📦 GitHub Actions 自动部署进度（约 1 分钟完成）："
    echo "   https://github.com/${owner}/${repo}/actions"
    echo "📱 iPhone 17 / GitHub Pages 访问地址："
    echo "   https://${lower_owner}.github.io/${repo}/"
    echo "💡 部署变绿后，iPhone 联网打开 App 顶部会出现「发现新版本 · 立即更新」提示（也可在设置页点「检查应用更新」）。"
  fi
}

assert_no_private_files_tracked() {
  local private_regex='(^|/)(数字桩\.md|sync\.json|sync-core\.json|sync-media.*\.json|sync .*\.json|.*\.tmp-.*|文本\.txt|\.env(\..*)?)$|^(backups|data)/'
  local tracked_hits staged_hits untracked_hits
  tracked_hits="$(git -c core.quotepath=false ls-files 2>/dev/null | grep -E "$private_regex" || true)"
  staged_hits="$(git -c core.quotepath=false diff --cached --name-only 2>/dev/null | grep -E "$private_regex" || true)"
  untracked_hits="$(git -c core.quotepath=false ls-files --others --exclude-standard 2>/dev/null | grep -E "$private_regex" || true)"

  if [ -n "$tracked_hits" ] || [ -n "$staged_hits" ] || [ -n "$untracked_hits" ]; then
    echo "🛑 安全拦截：检测到隐私文件处于 Git 跟踪、暂存或未忽略状态，已中止操作！"
    printf '%s\n%s\n%s\n' "$tracked_hits" "$staged_hits" "$untracked_hits" | sed '/^$/d' | sort -u | sed 's/^/   - /'
    return 1
  fi
  return 0
}

read_working_package_version() {
  node -e '
    const fs = require("fs");
    try {
      const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
      const v = typeof pkg.version === "string" ? pkg.version.trim() : "";
      process.stdout.write(v || "1.0.0");
    } catch {
      process.stdout.write("1.0.0");
    }
  '
}

read_head_package_version() {
  local head_pkg
  head_pkg="$(git show HEAD:package.json 2>/dev/null || true)"
  if [ -z "$head_pkg" ]; then
    return 0
  fi
  printf '%s' "$head_pkg" | node -e '
    const fs = require("fs");
    try {
      const raw = fs.readFileSync(0, "utf8");
      const pkg = JSON.parse(raw);
      const v = typeof pkg.version === "string" ? pkg.version.trim() : "";
      process.stdout.write(v);
    } catch {
      // Ignore invalid HEAD package.json
    }
  '
}

sync_lockfile_version() {
  local target_version="$1"
  node -e '
    const fs = require("fs");
    const next = process.argv[1];
    if (!next || !fs.existsSync("package-lock.json")) process.exit(0);
    const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
    let changed = false;
    if (lock.version !== next) {
      lock.version = next;
      changed = true;
    }
    if (lock.packages && lock.packages[""] && lock.packages[""].version !== next) {
      lock.packages[""].version = next;
      changed = true;
    }
    if (changed) {
      fs.writeFileSync("package-lock.json", JSON.stringify(lock, null, 2) + "\n", "utf8");
    }
  ' "$target_version"
}

bump_project_version() {
  local level="${1:-patch}"
  node -e '
    const fs = require("fs");
    const level = process.argv[1] || "patch";
    const pkgPath = "package.json";
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const rawVersion = String(pkg.version || "1.0.0").replace(/[-+].*$/, "");
    const parts = rawVersion.split(".").map((n) => parseInt(n, 10) || 0);
    while (parts.length < 3) parts.push(0);
    if (level === "major") {
      parts[0] += 1; parts[1] = 0; parts[2] = 0;
    } else if (level === "minor") {
      parts[1] += 1; parts[2] = 0;
    } else {
      parts[2] += 1;
    }
    const next = parts.join(".");
    pkg.version = next;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
    if (fs.existsSync("package-lock.json")) {
      const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
      lock.version = next;
      if (lock.packages && lock.packages[""]) lock.packages[""].version = next;
      fs.writeFileSync("package-lock.json", JSON.stringify(lock, null, 2) + "\n", "utf8");
    }
    process.stdout.write(next);
  ' "$level"
}

sync_to_github() {
  local bump_level="${1:-patch}"

  if ! command -v git >/dev/null 2>&1; then
    echo "❌ 未找到 git，请先安装 Git。"
    exit 1
  fi

  if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "❌ 当前目录不是 Git 仓库，请先按 README.md 完成 git init 与远程仓库关联。"
    exit 1
  fi

  local origin_url
  if ! origin_url="$(git remote get-url origin 2>/dev/null)"; then
    echo "❌ 未配置远程仓库 origin，请先执行：git remote add origin <你的仓库地址>"
    exit 1
  fi

  local branch
  if ! branch="$(git symbolic-ref --short HEAD 2>/dev/null)" || [ -z "$branch" ]; then
    echo "❌ 当前处于 Detached HEAD（游离提交状态），请先切换到具体分支（如 git checkout main）后再同步。"
    exit 1
  fi

  echo "🔍 正在检查工作区变更（分支：${branch}）..."
  assert_no_private_files_tracked || exit 1

  local status_output
  status_output="$(git -c core.quotepath=false status --short)"

  local has_remote_branch=0
  local ls_remote_rc=0
  git ls-remote --exit-code --heads origin "$branch" >/dev/null 2>&1 || ls_remote_rc=$?
  if [ "$ls_remote_rc" -eq 0 ]; then
    has_remote_branch=1
    git fetch origin "$branch" --quiet || true
  elif [ "$ls_remote_rc" -eq 2 ]; then
    has_remote_branch=0
  else
    echo "❌ 无法连接远程仓库 origin（git ls-remote 失败），请检查网络或 Git 鉴权。"
    exit 1
  fi

  local ahead_count=0
  local behind_count=0
  if [ "$has_remote_branch" -eq 1 ]; then
    ahead_count="$(git rev-list --count "origin/${branch}..HEAD" 2>/dev/null || echo 0)"
    behind_count="$(git rev-list --count "HEAD..origin/${branch}" 2>/dev/null || echo 0)"
  fi

  if [ "$has_remote_branch" -eq 1 ] && [ -z "$status_output" ] && [ "$ahead_count" -eq 0 ]; then
    if [ "$behind_count" -gt 0 ]; then
      echo "⬇️  本地无新改动，远端有 ${behind_count} 条更新，正在同步拉取..."
      git pull --rebase origin "$branch"
      echo "✅ 已同步到 GitHub 最新版本。"
    else
      echo "✅ 工作区干净且与 GitHub（origin/${branch}）已完全同步，无需提交。"
    fi
    exit 0
  fi

  if [ "$has_remote_branch" -eq 0 ] && [ -z "$status_output" ] && ! git rev-parse --verify HEAD >/dev/null 2>&1; then
    echo "❌ 仓库尚无任何提交且工作区为空，无需同步。"
    exit 0
  fi

  local bumped_version=""
  local auto_bumped=0
  if [ -n "$status_output" ]; then
    echo "📝 检测到以下文件变更："
    printf '%s\n' "$status_output"
    echo ""

    ensure_node_env
    echo "🧪 正在运行类型检查与单元测试（npm run typecheck && npm test）..."
    if ! (npm run typecheck && npm test); then
      echo "❌ 校验未通过，已中止提交与推送，请先修复上述错误。"
      exit 1
    fi

    if [ "$bump_level" != "none" ]; then
      local head_version working_version
      head_version="$(read_head_package_version)"
      working_version="$(read_working_package_version)"
      if [ -n "$head_version" ] && [ -n "$working_version" ] && [ "$working_version" != "$head_version" ]; then
        bumped_version="$working_version"
        sync_lockfile_version "$working_version"
        echo "🏷️  检测到工作区已变更版本号（v${head_version} → v${working_version}），沿用当前版本不重复递增"
      else
        bumped_version="$(bump_project_version "$bump_level")"
        auto_bumped=1
        echo "🏷️  自动递增版本号至：v${bumped_version}"
      fi
    fi

    echo "📦 正在暂存变更（数字桩.md、sync.json、sync-core.json、sync-media.json、backups/ 等隐私文件由 .gitignore 自动忽略）..."
    git add -A
    if ! assert_no_private_files_tracked; then
      git reset --quiet || true
      if [ "$auto_bumped" -eq 1 ]; then
        git checkout -- package.json package-lock.json 2>/dev/null || true
      fi
      exit 1
    fi

    if ! git diff --cached --quiet; then
      local staged_files file_count first_file second_file timestamp commit_msg version_tag
      staged_files="$(git -c core.quotepath=false diff --cached --name-only)"
      file_count="$(printf '%s\n' "$staged_files" | sed '/^$/d' | wc -l | tr -d ' ')"
      first_file="$(printf '%s\n' "$staged_files" | sed -n '1p')"
      second_file="$(printf '%s\n' "$staged_files" | sed -n '2p')"
      timestamp="$(date '+%Y-%m-%d %H:%M')"

      if [ -n "$bumped_version" ]; then
        version_tag="(v${bumped_version})"
      else
        version_tag=""
      fi

      if [ "$file_count" -eq 1 ]; then
        commit_msg="chore${version_tag}: sync ${first_file} (${timestamp})"
      elif [ "$file_count" -eq 2 ]; then
        commit_msg="chore${version_tag}: sync ${first_file}, ${second_file} (${timestamp})"
      else
        commit_msg="chore${version_tag}: sync ${first_file} 等 ${file_count} 个文件 (${timestamp})"
      fi

      echo "✍️  自动提交：${commit_msg}"
      git commit -m "$commit_msg"
    fi
  else
    if [ "$has_remote_branch" -eq 0 ]; then
      echo "📤 远端尚无分支 ${branch}，将推送本地已有提交到 GitHub..."
    else
      echo "📤 工作区无新修改，但有 ${ahead_count} 个未推送提交，直接同步到 GitHub..."
    fi
  fi

  assert_no_private_files_tracked || exit 1

  if [ "$has_remote_branch" -eq 1 ]; then
    local pre_rebase_head
    pre_rebase_head="$(git rev-parse HEAD)"
    echo "⬇️  正在拉取并变基远端更新（git pull --rebase origin ${branch}）..."
    if ! git pull --rebase origin "$branch"; then
      echo "⚠️  变基合并冲突，已自动中止 rebase 以保持仓库干净，请手动解决远端差异后重试。"
      git rebase --abort 2>/dev/null || true
      exit 1
    fi
    if [ "$(git rev-parse HEAD)" != "$pre_rebase_head" ] && [ "$behind_count" -gt 0 ]; then
      ensure_node_env
      echo "🧪 变基合入了远端更新，正在重跑类型检查与单元测试..."
      if ! (npm run typecheck && npm test); then
        echo "❌ 变基后校验未通过，已中止推送。"
        exit 1
      fi
    fi
  fi

  echo "⬆️  正在推送到 GitHub（origin/${branch}）..."
  git push -u origin "$branch"

  echo ""
  if [ -n "$bumped_version" ]; then
    echo "✅ 已成功同步 v${bumped_version} 到 GitHub（分支：${branch}）！"
  else
    echo "✅ 已成功同步到 GitHub（分支：${branch}）！"
  fi
  if [ "$branch" = "main" ]; then
    print_github_links "$origin_url"
  fi
}

show_usage() {
  echo "用法：$(basename "$0") [1|start|2|sync] [patch|minor|major|none]"
  echo "  1 / start          启动本地开发服务并打开浏览器（默认）"
  echo "  2 / sync [level]   自动校验、递增版本号（默认 patch）并同步到 GitHub"
}

ACTION=""
BUMP_LEVEL="patch"
if [ $# -gt 0 ]; then
  case "$1" in
    1|start|dev)
      ACTION="1"
      ;;
    2|sync|push|github)
      ACTION="2"
      if [ $# -gt 1 ]; then
        case "$2" in
          patch|minor|major|none) BUMP_LEVEL="$2" ;;
          *)
            echo "❌ 无效版本号递增级别：$2（可选：patch / minor / major / none）"
            exit 1
            ;;
        esac
      fi
      ;;
    -h|--help)
      show_usage
      exit 0
      ;;
    *)
      echo "❌ 未知参数：$1"
      show_usage
      exit 1
      ;;
  esac
elif [ -t 0 ]; then
  echo "=========================================="
  echo "  数字桩记忆训练系统 (Memory)"
  echo "=========================================="
  echo "  1) 启动项目（默认，直接回车）"
  echo "  2) 同步到 GitHub（校验 + 自动升版本 + 推送）"
  echo "=========================================="
  printf "请选择 [1/2] (默认 1): "
  read -r choice || choice=""
  choice="${choice:-1}"
  case "$choice" in
    1) ACTION="1" ;;
    2) ACTION="2" ;;
    *)
      echo "❌ 无效选择：${choice}，请输入 1 或 2。"
      exit 1
      ;;
  esac
else
  # 非交互式环境（如快捷键/脚本启动）默认直接启动项目
  ACTION="1"
fi

if [ "$ACTION" = "1" ]; then
  start_project
else
  sync_to_github "$BUMP_LEVEL"
fi
