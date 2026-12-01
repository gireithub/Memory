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
      # shellcheck disable=SC1091
      . "$HOME/.nvm/nvm.sh"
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

  # 如果服务已在运行，直接打开默认浏览器
  if lsof -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1; then
    echo "✅ 数字桩训练服务已在运行：${URL}"
    open "$URL"
    exit 0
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
  if git -c core.quotepath=false ls-files --error-unmatch "数字桩.md" >/dev/null 2>&1 \
    || git -c core.quotepath=false ls-files --error-unmatch "sync.json" >/dev/null 2>&1; then
    echo "🛑 安全拦截：检测到隐私文件（数字桩.md 或 sync.json）处于 Git 跟踪/暂存状态，已中止操作！"
    exit 1
  fi
}

sync_to_github() {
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
  branch="$(git symbolic-ref --short HEAD 2>/dev/null || echo main)"

  echo "🔍 正在检查工作区变更（分支：${branch}）..."
  local status_output
  status_output="$(git -c core.quotepath=false status --short)"

  local has_remote_branch=0
  if git ls-remote --exit-code --heads origin "$branch" >/dev/null 2>&1; then
    has_remote_branch=1
    git fetch origin "$branch" --quiet || true
  fi

  local ahead_count=0
  local behind_count=0
  if [ "$has_remote_branch" -eq 1 ]; then
    ahead_count="$(git rev-list --count "origin/${branch}..HEAD" 2>/dev/null || echo 0)"
    behind_count="$(git rev-list --count "HEAD..origin/${branch}" 2>/dev/null || echo 0)"
  fi

  if [ -z "$status_output" ] && [ "$ahead_count" -eq 0 ]; then
    if [ "$behind_count" -gt 0 ]; then
      echo "⬇️  本地无新改动，远端有 ${behind_count} 条更新，正在同步拉取..."
      git pull --rebase origin "$branch"
      echo "✅ 已同步到 GitHub 最新版本。"
    else
      echo "✅ 工作区干净且与 GitHub（origin/${branch}）已完全同步，无需提交。"
    fi
    exit 0
  fi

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

    echo "📦 正在暂存变更（数字桩.md、sync.json 等隐私/本地文件由 .gitignore 自动忽略）..."
    git add -A
    assert_no_private_files_tracked

    if ! git diff --cached --quiet; then
      local staged_files file_count first_file second_file timestamp commit_msg
      staged_files="$(git -c core.quotepath=false diff --cached --name-only)"
      file_count="$(printf '%s\n' "$staged_files" | sed '/^$/d' | wc -l | tr -d ' ')"
      first_file="$(printf '%s\n' "$staged_files" | sed -n '1p')"
      second_file="$(printf '%s\n' "$staged_files" | sed -n '2p')"
      timestamp="$(date '+%Y-%m-%d %H:%M')"

      if [ "$file_count" -eq 1 ]; then
        commit_msg="chore: sync ${first_file} (${timestamp})"
      elif [ "$file_count" -eq 2 ]; then
        commit_msg="chore: sync ${first_file}, ${second_file} (${timestamp})"
      else
        commit_msg="chore: sync ${first_file} 等 ${file_count} 个文件 (${timestamp})"
      fi

      echo "✍️  自动提交：${commit_msg}"
      git commit -m "$commit_msg"
    fi
  else
    echo "📤 工作区无新修改，但有 ${ahead_count} 个未推送提交，直接同步到 GitHub..."
  fi

  assert_no_private_files_tracked

  if [ "$has_remote_branch" -eq 1 ]; then
    echo "⬇️  正在拉取并变基远端更新（git pull --rebase origin ${branch}）..."
    git pull --rebase origin "$branch"
  fi

  echo "⬆️  正在推送到 GitHub（origin/${branch}）..."
  git push -u origin "$branch"

  echo ""
  echo "✅ 已成功同步到 GitHub（分支：${branch}）！"
  print_github_links "$origin_url"
}

show_usage() {
  echo "用法：$(basename "$0") [1|start|2|sync]"
  echo "  1 / start  启动本地开发服务并打开浏览器（默认）"
  echo "  2 / sync   自动校验并同步项目代码与词库到 GitHub"
}

ACTION=""
if [ $# -gt 0 ]; then
  case "$1" in
    1|start|dev)
      ACTION="1"
      ;;
    2|sync|push|github)
      ACTION="2"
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
  echo "  2) 同步到 GitHub（校验 + 自动提交推送）"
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
  sync_to_github
fi
