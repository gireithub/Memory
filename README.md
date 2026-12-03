# 数字桩记忆训练系统（110 × 2）

以本地私有 [`数字桩.md`](./数字桩.md)（110 个数字 `0～9` & `00～99` × 中文桩 & 英文 Major System 两套编码）为**本地私有数据源**，打造的跨端交互式记忆训练 PWA（版本与 [`package.json`](./package.json) 同步）。支持 **Mac 桌面端全键盘快刷** 与 **iPhone 17 主屏幕 `100dvh` 全屏离线使用**，**代码与私有词库彻底解耦**（`数字桩.md`、`sync.json`、`sync-core.json`、`sync-media.json` 与 `backups/` 均不上传 GitHub，也不打包进公开网页），并通过 **SyncBundleV2 双文件物理分离协议** + **私有 GitHub Gist 无感云同步**（支持 `ETag 304` 零流量跳过）或 Mac 本地异步桥接实现跨端词库、进度、笔记与配图的无冲突私有同步。

---

## 一、核心设计与四阶记忆闭环

数字桩的核心目标不是“慢慢想出来”，而是把「数字 ↔ 图像」练成 **1.5 秒内的条件反射**。工具按认知规律设计了完整四阶闭环，全程采用**纯粹「翻面自评」交互**（零打字阻力，精准记录从出题到大脑浮现画面翻面的毫秒级耗时）：

1. **① 规则热身（Warmup）**
   - Major System `0～9` 辅音速查表与双向快闪（数字 → 辅音 / 辅音 → 数字 / 双辅音组合解码，如 `n-m → 23`）。
2. **② 分组学习 + FSRS-5 间隔重复闪卡（Flashcard）**
   - 按 11 组（`0～9`、`00～09`、…、`90～99`）渐进建桩，内置 `ts-fsrs` v5 间隔重复调度。
   - **双语独立切换 + 双向训练**：支持「中文」「英文 Major System」「双语联觉」与「正向（数字→桩）」「反向（桩→数字）」「双向混合」，每个 `数字 × 体系 × 方向` 独立追踪调度状态。
3. **③ 条件反射竞速 + `00～99` 反应时热力图（Speed & Heatmap）**
   - 极速二选一翻面流，单轮输出中位反应时、P90 反应时、秒出率与最慢 Top 10 桩，支持一键对 Top 10 或全部红/橙慢桩发起专项轰炸。
   - 矩阵热力图基于 `O(1)` 预建日志索引瞬时渲染，按 5 级实时显色：**条件反射绿（≤1.5s）** / **基本熟练黄（1.5～3.0s）** / **思考较慢橙（>3.0s）** / **易忘弱桩红** / **未学灰**。
4. **④ 长数字串实战（Digit Practice）**
   - 支持随机 8/12/20/40 位数字、内置圆周率 π 前 100 位小数、自定义数字（手机号/日期等）。
   - 自动两位拆桩（奇数长度末位自动落到 `0～9` 单位数桩），提供「拆桩编故事 → 盲测逐段回忆 → 复盘并把卡壳数字一键标为弱桩」闭环。

### 架构亮点与性能特性
- **Zustand 四领域 Store + 路由按需懒加载**：状态按领域拆分为 `usePegStore` / `useProgressStore` / `useSyncStore` / `useUiStore`，搭配独立叶组件计时器 `<LiveElapsedTimer />`、`O(1)` 掌握度索引（`buildCardLogIndex` / `updateCardLogIndex`）、`React.lazy` 分视图按需加载与 `ErrorBoundary` 隔离自救。
- **SyncBundleV2 双文件物理分离（100% 兼容 V1 无损迁移）**：核心学习进度（`sync.json` / Gist `memory-peg-sync.json`）与重型配图资产（`sync-media.json` / Gist `memory-peg-media.json`）物理拆分，仅在配图哈希变更时才读写传输媒体文件；新增 `progressResetAt` 全局重置水位线，根治清空进度后跨端同步复活的问题。
- **统一串行 SyncCoordinator + 多标签页协同**：单队列互斥引擎按序调度 Mac 本地同步与 GitHub Gist 同步，支持 Gist `ETag` (`If-None-Match` 304) 零流量跳过、超时重试、`pagehide` 轻量 `beacon` 直写保底与 `BroadcastChannel` 多标签页状态同步。
- **异步非阻塞本地桥接 (`server/localBridgePlugin.ts`)**：全量 `node:fs/promises` 异步原子写入，内置 `backups/` 元数据内存缓存（按 `mtimeMs + size` 命中），支持一键恢复历史完好快照。
- **美式发音 TTS & Major System 实时校验**：集成浏览器 Web Speech API，英文/双语翻面自动朗读；英文单词自动高亮有效辅音字母并实时校验辅音编码合规性。
- **个人画面笔记 & 压缩配图**：支持为每个桩撰写生动画面联想、上传或直接 `Cmd+V` 粘贴配图（Canvas 自动压缩至 ≤400px / ~35KB，按需独立同步，翻面固定 `16:10` 占位框零布局抖动）。
- **每日 10 题自适应闯关模式**：首页「路线」置顶每日闯关清单，按体系与掌握进度智能编排：
  - **Major 规则热身**仅出现在英文 Major System 体系（英文已学 `<30` 桩保留 3 关，`≥30` 桩自动收敛为 1 关「双辅音解码」开机热身），中文与双语直入桩词训练零重复；
  - **FSRS 闪卡 + 反射竞速**：新学 10 题 + 到期复习每 10 题切关 + 正/反向竞速与易混桩对抗辨析；
  - **阶梯式数字串实战**：前期仅用已学单位数/两位桩拼短串（绝不混入未学数字），已学 `≥10` 两位桩解锁满 20 位随机串，`≥50` 两位桩解锁圆周率 π 20 位；
  - 点击导航栏「训练」自动直达当前体系下一未完成闯关，同体系通关后自动提示并顺延轮转至下一体系（`zh → en → both`），三套体系全部通关后回到路线总览页。
- **学习记录与复盘**：内置独立「记录」页，展示连续打卡天数、近 91 天打卡热力图、有效训练时长、分体系错题本、高密度等宽复习流水以及支持跨端同步的「每日复盘笔记」。
- **多端 GFS 分层备份与时间点恢复**：Mac 端在 `backups/` 对 `sync.json` 采用 5 层 GFS + 安全保险箱自动留存（`recent` ≥10 分钟节流留 12 份、`daily` 14 天、`weekly` 8 周、`monthly` 12 个月、`safety` 手动与自动安全快照各留 10 份，且 `corrupted-*.json` 留 5 份；此外配图数量减少或写回 `数字桩.md` 前亦在 `backups/safety/` 分别留存最多 5 份安全快照）；浏览器 / iPhone IndexedDB v4 采用元数据与核心载荷分离存储（不含配图），同步维护轻量 GFS（`recent` 6 份、`daily` 14 天、`weekly` 4 周、`monthly` 6 个月、`safety` 5 份）。检测到 `sync.json` 损坏或误操作时可一键回滚，开启 Gist 自动云同步时回滚将同步覆盖云端防止旧态回流。
- **智能语义化版本号**：以 `package.json` 为单一版本源，通过 `start.sh 2` 发布更新时自动对比工作区版本与 `HEAD`——若本次已手动调整版本号（如 `0.2.3 → 1.0.0`）则直接沿用不重复递增，后续日常发布自动递增修订号（默认 `patch`，也支持 `start.sh 2 minor` / `start.sh 2 major`）。

### 稳健 21 天学习计划（通关标准：110 桩正确率 ≥ 95% 且中位反应时 ≤ 1.5s）

| 阶段 | 天数 | 每日主线任务 | 阶段目标 |
| :--- | :---: | :--- | :--- |
| **规则启蒙** | Day 1 | 刷 3 分钟 Major System 辅音热身 + 新学 `0～9` 单位数桩 | 辅音速记热身正确率 ≥ 95% |
| **建桩筑基** | Day 2～11 | 每天新学 1 组（10 桩：`00～09` → `90～99`）+ 清空 FSRS 到期复习 | 110 桩正向全部点亮 |
| **反向提速** | Day 12～16 | 开启反向训练（桩 → 数字）+ 竞速体检消灭红/橙慢桩 + 弱桩加图/替换 | 110 桩正向正确率 ≥ 95%，中位 ≤ 1.8s |
| **实战双语** | Day 17～21 | 长数字串 & π 拆桩盲测 + 启动第二套体系 + 第 21 天全量验收 | **首选体系通关（≥95% 且 ≤1.5s）** |

### 桌面端快捷流（移动端触屏自动隐藏键帽提示）
- `Space`：翻面核对；翻面后再按 `Space` 直接判「想起来了 / 过关 / 回忆正确」
- `1`：翻面后判「没想起 / 卡壳」并加入队尾重练（弹窗打开时自动屏蔽快捷键防误触）
- `R`：重播当前英文单词美式发音
- `N`：快速弹出当前数字桩的笔记/配图/弱桩编辑窗（`Esc` 关闭）

---

## 二、Mac 本地一键启动与同步菜单

在任意终端目录直接输入下面一行命令，即可进入交互菜单（**直接回车默认选 `1` 启动项目，输入 `2` 自动校验并同步到 GitHub**）：

```bash
~/Downloads/Code/Memory/start.sh
```

也支持直接传参跳过菜单：
- `~/Downloads/Code/Memory/start.sh 1`（或 `start`）：启动本地服务并打开浏览器
- `~/Downloads/Code/Memory/start.sh 2`（或 `sync [patch|minor|major|none]`）：运行 `typecheck` + `test` → 智能递增版本号 → 隐私护栏校验 → 自动提交并推送到 GitHub

`start.sh` 特性说明：
- 自动定位到项目目录，不依赖当前所在路径；自动兼容加载 `fnm` / `nvm` / Homebrew Node 环境。
- 首次运行若缺少 `node_modules` 会自动执行 `npm install`。
- 通过无终端快捷键/脚本工具调用时自动默认执行 `1`（启动本地项目），不会卡在交互等待。
- 如果 `5173` 端口已在运行，不报错冲突，直接打开 `http://localhost:5173/`。
- 默认开启 `--host`，同 Wi-Fi 下 iPhone 17 也可直接用局域网 IP 访问；如需换端口可运行 `PORT=5174 ~/Downloads/Code/Memory/start.sh`。

Mac 本地打开 `http://localhost:5173/` 会自动识别为 **Mac 本地直连模式（默认开启自动保存）**：
- 打开页面或切回标签页时自动从 `~/Downloads/Code/Memory/sync.json`（及按需 `sync-media.json`）拉取合并最新进度；
- 刷卡、写笔记、传配图、改设置后防抖 1.5 秒自动原子合并写回，页面切后台或关闭时通过轻量 `beacon` 模式保底落盘，侧边栏静默显示保存状态（设置页可关闭/开启）；
- 修改桩词并保存时自动安全校验（110 条完整性）并直接写回项目根目录的 [`数字桩.md`](./数字桩.md)。

（如需手动启动，也可在项目目录运行 `npm install && npm run dev`。）

---

## 三、一步步部署到 GitHub Pages（推荐给 iPhone 17 随时离线使用）

iOS 要求 PWA 必须通过 **HTTPS** 才能添加到主屏幕并启用离线缓存。按以下 5 步即可免费发布到 GitHub Pages：

### 第 1 步：在 GitHub 网页新建空仓库
1. 打开 <https://github.com/new> 登录你的 GitHub 账号。
2. **Repository name** 填 `Memory`（或其他英文名）。
3. **可见性**：免费 GitHub 账号选 **Public**（GitHub Pages 免费支持公开仓库；你的私有词库 `数字桩.md` 以及个人复习记录、笔记、配图 `sync.json` / `sync-media.json` / `backups/` 均已在 `.gitignore` 中忽略，且构建时不会打包进网页 JS，不会泄露到公开仓库或网页）；GitHub Pro 账号也可选 **Private**。
4. **不要勾选** "Add a README file"、".gitignore" 或 "license"，直接点 **Create repository**。
5. 复制创建后的仓库地址（如 `https://github.com/你的用户名/Memory.git` 或 SSH 地址 `git@github.com:你的用户名/Memory.git`）。

### 第 2 步：在 Mac 终端把项目推送到 GitHub
```bash
cd ~/Downloads/Code/Memory

# 若本机首次使用 Git，先配置身份（已配置可跳过这两行）
git config --global user.name "你的名字"
git config --global user.email "你的GitHub邮箱"

# 初始化仓库并首次提交（node_modules、dist、sync.json、sync-media.json 会被自动忽略）
git init
git branch -M main
git add .
git commit -m "feat: 初始化数字桩记忆训练 PWA"

# 关联远程仓库并推送（替换为第 1 步复制的地址）
git remote add origin https://github.com/你的用户名/Memory.git
git push -u origin main
```
> 若 HTTPS 推送要求输入密码，请使用 GitHub Personal Access Token（勾选 `repo` 与 `workflow` 权限），或改用 SSH 密钥地址。

### 第 3 步：开启 GitHub Pages
1. 打开你的 GitHub 仓库 → 点击顶部 **Settings** → 左侧栏选择 **Pages**。
2. 在 **Build and deployment → Source** 下拉框中选择 **GitHub Actions**（不要选 "Deploy from a branch"）。

### 第 4 步：等待自动构建并获取 HTTPS 地址
1. 点击仓库顶部 **Actions** 标签页，查看工作流 **Deploy PWA to GitHub Pages**（对应 [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)）。
2. 若开启 Pages 前已完成推送且未自动触发，点进工作流后点击右上角 **Run workflow** 手动触发一次。
3. 约 1 分钟变绿 ✅ 后，即可获得专属 HTTPS 网址：`https://你的用户名.github.io/Memory/`。

### 第 5 步：在 iPhone 17 上安装为离线 App 并导入私有词库
1. 用 **iPhone 17 自带 Safari**（勿用微信内置浏览器）打开 `https://你的用户名.github.io/Memory/`。
2. 点击底部 **分享** → 下滑选择 **添加到主屏幕** → 点 **添加**。
3. 从桌面图标启动，首次打开会看到 **「导入你的私有数字桩词库」** 引导页：点 **导入 `sync.json`（推荐）**（可在 Mac 设置页导出「含配图完整单文件」）或直接导入 `数字桩.md`；若已在 Mac 配置私有 GitHub Gist 云同步，也可进入后在设置页填写同一 Token 自动拉取。导入一次后永久保存在本机离线使用（飞行模式亦可正常刷卡）。

### 后续更新词库或代码
- **更新代码**：运行 `~/Downloads/Code/Memory/start.sh` 并选择 **`2`**（或直接运行 `~/Downloads/Code/Memory/start.sh 2`），脚本会自动跑测试、校验未包含隐私文件、智能更新版本号并推送到 GitHub。
  - GitHub Actions 会在约 1 分钟内自动重新构建并发布到 GitHub Pages，**无需手动构建或部署**。
  - 部署完成后，**iPhone 17** 联网打开主屏幕 App 时顶部会自动弹出 **「发现新版本 · 立即更新」** 横幅（也可在「同步 → 系统与数据」页查看版本与构建时间并点击 **「检查应用更新」**），点一下即可刷新生效，无需删除重装桌面图标。
- **更新私有词库（`数字桩.md`）**：因为 `数字桩.md`、`sync.json` 与 `sync-media.json` 均不上传 GitHub，在 Mac 修改 `数字桩.md`（或在 App 词库页修改后自动写回）会自动写入本地 `sync.json` 并随私有 GitHub Gist 自动推送；iPhone 联网打开会自动拉取新版词库（也可在「同步」页手动导入 `sync.json` 或在「词库」页导入 `数字桩.md`）。

---

## 四、Mac 与 iPhone 17 跨端无冲突同步（SyncBundleV2）

项目当前位于本地目录 `~/Downloads/Code/Memory`，默认本地同步文件保存在项目根目录：

```text
~/Downloads/Code/Memory/sync.json         # 核心进度、笔记、设置与媒体哈希索引（轻量）
~/Downloads/Code/Memory/sync-media.json   # 配图资产包（仅在配图变更时按需读写）
```

### 为什么不会冲突、不卡顿也不互相覆盖？
- **物理分离 + 按需传输**：日常刷卡仅读写数 KB 的核心包；`mediaIndex` 仅记录每个桩配图的短哈希与删除墓碑（`deleted: true`），配图未变时完全跳过 `sync-media.json` / `memory-peg-media.json` 的磁盘与网络传输。
- **复习记录（`reviewLogs`）与全局重置水位线（`progressResetAt`）**：复习记录采用不可变事件日志，按集合并集 + 时间序确定性重放 FSRS-5 状态；清空进度会写入 CRDT `progressResetAt` 水位线，防止旧端数据同步后“复活”。
- **个人笔记 / 弱桩 / 设置与撤回墓碑**：单桩修改（`overrides`，含笔记、弱桩标记与还原默认墓碑）、设置（`settings`）按记录级 `updatedAt` 时间戳 LWW 保留最新修改；配图哈希与删除墓碑由独立的 `mediaIndex` + `sync-media.json` 管理；撤回复习（`deletedReviewLogIds`）与清空进度（`progressResetAt`）均带同步墓碑防止跨端复活。
- **隐私保护**：`数字桩.md`、`sync.json`、`sync-core.json`、`sync-media.json`、`sync *.json`、`backups/` 与 `.env*` 等均已列入 `.gitignore` 与 `start.sh` 防误传护栏，且不会打进前端构建包，不会随 `git push` 上传到 GitHub 公开仓库。

### 日常同步方式
- **方式一（推荐）：私有 GitHub Gist 无感自动云同步**
  1. 在 GitHub 生成仅勾选 `gist` 权限的 Personal Access Token（Classic）。
  2. 在 Mac 与 iPhone App「同步 → 云同步与备份」页各粘贴一次并点 **保存配置并立即云同步**，系统会自动绑定仅本人可见的 Secret Gist（`memory-peg-sync.json` + 按需 `memory-peg-media.json`）。
  3. 之后打开/切回通过 `ETag` (`If-None-Match`) 检测远端变化（无变化 304 零流量跳过），刷卡/改词/写笔记 3 秒防抖自动紧凑 JSON 推送，完全免手动导文件。
- **方式二：Mac 本地双文件自动保存 + 可选 iCloud Drive 路径**
  - **Mac 端**：默认已开启**自动保存与同步**，自动读写 `~/Downloads/Code/Memory/sync.json` + `sync-media.json`，并在 `backups/` 保留分层历史快照。
  - **手动跨端导入导出**：设置页提供「导出含配图完整单文件（iPhone 推荐）」与「导出仅进度轻量核心包」两种选项，导入时自动兼容 V1 与 V2 格式。
  - **如需继续通过 iCloud Drive 同步**：可在 Mac App「同步」页将同步文件路径改为 iCloud Drive 下的路径（例如 `~/Library/Mobile Documents/com~apple~CloudDocs/Memory/sync.json`）。

---

## 五、项目结构与常用开发命令

```text
Memory/
├── 数字桩.md                      # 110×2 单一数据源（本地私有，.gitignore 忽略）
├── sync.json / sync-media.json   # V2 核心进度与配图资产包（本地生成，.gitignore 忽略）
├── start.sh                      # Mac 一键启动与智能版本递增发布脚本
├── vite.config.ts                # Vite + PWA 构建配置
├── server/
│   ├── localBridgePlugin.ts      # 异步 fs/promises 本地桥接中间件 + 备份索引缓存
│   └── localBridgePlugin.test.ts # 真实 Node HTTP 桥接集成测试
├── .github/workflows/
│   └── deploy.yml                # GitHub Pages 自动测试与部署工作流
└── src/
    ├── types/                    # V1/V2 协议与领域类型定义
    ├── core/                     # 解析器、Major 校验、FSRS-5 O(1) 索引、IndexedDB v4、V2 同步与 Gist 引擎、TTS、拆桩、21 天课程
    ├── stores/                   # Zustand 4 领域 Store（usePegStore / useProgressStore / useSyncStore / useUiStore）
    ├── services/                 # SyncCoordinator 串行同步引擎 + bootstrap 运行时初始化
    ├── hooks/                    # 弹窗感知桌面端快捷键 Hook（useTrainingShortcuts）
    ├── components/               # ErrorBoundary、LiveElapsedTimer、TrackDirectionBar、PegDetailModal 等公共组件
    └── features/                 # 路线驾驶舱 / 四阶 100dvh 训练 / 热力图 / 高密度词库与记录 / 三段式设置中心
```

常用验证命令：

```bash
npm run typecheck   # TypeScript 严格类型检查
npm test            # 运行全部 Vitest 单元测试与本地桥接集成测试
npm run build       # 构建生产包与 PWA Service Worker
```
