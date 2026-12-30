# R3PLAYX（music）Paseo 多模型协作工作流实操指引

> 适用环境：Windows + Paseo `0.23.0`（本机已启用 `better-paseo-antigravity`、`codex`、`claude`、`pi`、`qoder-cn`、`workbuddy-code`）  
> 适用工程：`D:\claudeProj\music`（R3PLAYX：Electron 43 + React 19 + Vite 7 + Fastify 5 + Prisma 6 + PNPM Monorepo）  
> 文档定位：**可直接照着一步步落地的操作手册**，涵盖官方/社区最佳实践、本机模型精确映射、Agent Profiles 配置、Worktree 自动化配置、端到端 SOP 及可直接复制的 Prompt 模板。

---

## 一、官方与社区优秀实践调研结论

在设计本工作流前，综合查阅了 **Paseo 官方文档（`paseo.sh/docs`）**、**GitHub / Reddit（`r/PaseoAI`）/ X / 中文技术社区** 对多 Agent 与多模型「规划—执行—验收」流水线的真实落地案例，提炼出 6 条最关键的工程共识：

| 实践原则 | 来源共识 | 对本工程的直接意义 |
|---|---|---|
| **1. 以 Workspaces（Git Worktree）为单位组织工作，而非单次聊天** | Paseo 官方核心架构 & `r/PaseoAI` 实践 | 每个编码任务在独立 Git worktree 中运行，避免多 Agent 并发写文件抢 `.git/index.lock` 或污染 `personal/razachan` 主工作区 |
| **2. 异家族交叉制衡（Cross-Family Contrast）** | Paseo `/paseo-advisor`、`/paseo-committee` & 社区多模型评测 | **绝对不让执行模型自证完成**；规划、执行、验收尽量跨模型家族（Kimi / Gemini / GPT 错配），防止同源盲区和「口头宣称验收通过」 |
| **3. 计划即不可变契约（Plan as Contract）** | Reddit & AgentsPulse 多 Agent 实战反馈 | 执行层模型（Helium / Sol / Kimi K3.2 Flash）在需求含糊时极易返工。Planner 必须输出**确切文件路径、改动边界、非目标、测试命令和验收条款**后再派单 |
| **4. 权限分级 + 只读隔离** | Paseo Profiles & Antigravity Orchestrator 实践 | Planner 与 Reviewer 强制只读（`plan` 模式或显式 `Do NOT edit files`）；仅 Executor 在隔离 Worktree 中拥有文件写入权限 |
| **5. 跨模型交接必须写显式 Briefing** | Gemini / Kimi / Paseo `/paseo-handoff` 官方指南 | 跨模型交接会丢弃前序模型的 thought signature 和隐式推理上下文，必须以结构化 Handoff 模板传递上下文、已排除方案与红线 |
| **6. 硬门禁优先于模型口头结论** | 社区验收实测 & 本仓 `backlog.md` 教训 | 验收必须核对真实 `git diff` + 自动化门禁原始输出（Vitest / `tsc` / ESLint / Build）+ 桌面真机或 CDP 冒烟证据，不接受「已验证」三个字 |

---

## 二、模型角色定位与本机精确映射

### 2.1 三角色候选模型实测对比

结合官方指南与社区最新实测，你点名的 6 个模型在三类角色中的真实定位如下：

| 阶段 | 候选模型 | 本机精确 `provider/model` ID（实测） | 核心强项 | 主要短板与注意事项 | 推荐优先级 |
|---|---|---|---|---|---|
| **规划拆解** (Planner) | **Kimi K3.1 Pro** | `claude/k3.1-pro`（首选）<br>备选：`pi/kimi-coding/k3.1-pro`、`qoder-cn/kmodel_latest` | 1M 上下文、高杠杆规划与架构拆解定位最对口、性价比高；`claude` 通路自带原生 `plan` 只读模式 | 响应偏慢；自宣验收不可盲信 | **首选（主力规划）** |
| **规划拆解** (Planner) | **Gemini Neon** | `better-paseo-antigravity/gemini-4-neon` | 结构化长程规划极强、原生熟悉 Antigravity/Paseo 编排与工具调用、自带 `plan` 模式 | 不可单独闭环验收；偏激进时需要明确非目标 | **并列首选（主控编排）** |
| **规划拆解** (Planner) | **GPT-6.3 Astra** | `codex/gpt-6.3-astra` | 复杂架构决策、疑难根因、跨模块迁移推理极强 | 成本最高；自主拆子代理偶有过度发散 | **高难规划 / 双审委员会** |
| **执行编码** (Executor) | **GPT-6.2 Sol** *(注：官方名 Sol)* | `codex/gpt-6.2-sol` | 稳健单兵、复杂业务逻辑内聚度高、输出精炼，单任务实际 Token 账单往往更省 | 并行大吞吐不如 Helium | **首选（核心逻辑/IPC/状态机）** |
| **执行编码** (Executor) | **Gemini Helium** | `better-paseo-antigravity/gemini-helium` | 高吞吐、低延迟、重复读文件显著减少；最适合多 Worktree 并行“工蜂” | 复杂边界设计需依赖清晰的 Planner 契约 | **首选（前端 UI / 单测 / 并行拆单）** |
| **执行编码** (Executor) | **Kimi K3.2 Flash** | `claude/k3.2-flash`（首选）<br>高速旗舰备选：`claude/k3.1-pro-highspeed`（2× 消耗） | 1M 上下文、全新均衡高速编码主力，取代即将于 2027-01-12 下线的 `kimi-for-coding` 与即将下线的 `k3` | 需给清边界，防止顺手改动范围外代码；日常思考档位推荐 `high`（小改可切 `low`） | **首选（跨文件重构 / 长程任务）** |
| **独立验收** (Reviewer) | **GPT-6.3 Astra** | `codex/gpt-6.3-astra` | 边界条件、并发竞态、安全红线和代码异味捕捉最严苛 | 偶有评论冗长、过度吹毛求疵，需限定分级标准（Blocker / Suggestion） | **首选（独立终审门禁）** |
| **独立验收** (Reviewer) | **Kimi K3.1 Pro** | `claude/k3.1-pro` | 1M 上下文可一次通读大 Diff + 关联文档，审查全局一致性极佳 | 若规划已用 Kimi，验收应避开同家族 | **次选（非 Kimi 规划时的二审）** |
| **独立验收** (Reviewer) | **Gemini Neon** | `better-paseo-antigravity/gemini-4-neon` | 工具链调用顺手、适合跑自动化校验+汇总审查报告 | 不要用来验收 Neon 自己规划或 Helium 执行的高风险改动 | **轻量预审 / 门禁汇总** |

> **为什么本机 Kimi 优先选 `claude` 通路，以及思考档位真实映射（2026-12-30 实测验证）？**  
> 本机 `~/.claude/settings.json` 已将 Claude 槽位对接至 Kimi Code 当前全部 3 个长期有效模型（Opus=`k3.1-pro`、Fable=`k3.1-pro-highspeed`、Sonnet/Haiku/默认=`k3.2-flash`，1M 上下文 `1048576`；已排除 2027-01-12 下线的 `kimi-for-coding`/`kimi-for-coding-highspeed` 与即将下线的 `k3`/`k3-256k`），同时具备原生 `plan` 只读模式与完整的 Paseo MCP 工具支持。
>
> **Claude Code ↔ Kimi Code 思考档位实测对照**（`api.kimi.com/coding` 原生仅支持 `low` / `high` / `max` 三档，且 `thinking_type: "only"` 不可关闭）：
> - `low` → 原生 **`low`**（最快最省，适合简单改文案/单测）
> - `medium` → 兼容层映射至 **`high`（偏轻）**（不会退化成 `max`）
> - `high` → 原生 **`high`**（**官方与实测主力默认档**）
> - `xhigh` / `max` → 均映射至原生 **`max`**（Kimi 无独立 `xhigh`，特难架构请直接选 `max`）
> - `off` → **关不掉思考**（Claude CLI 仍带 `effort: "high"` 或触发 400），请勿使用
> - **注意**：请勿在 `~/.claude/settings.json` 中写死 `CLAUDE_CODE_EFFORT_LEVEL=max`，否则会把 Paseo Profile 的 `high` 顶成 `max` 导致单轮耗时暴涨。

---

### 2.2 针对 R3PLAYX 工程的 3 套黄金组合（直接套用）

根据任务风险等级选对应组合，**核心铁律：验收模型必须与规划/执行跨家族**。

| 场景 | 规划 + 主控 (Planner) | 执行编码 (Executor) | 独立验收 (Reviewer) | 典型 R3PLAYX 任务示例 |
|---|---|---|---|---|
| **方案 A：日常主力流（最推荐）** | **Kimi K3.1 Pro** (`claude/k3.1-pro`) 或 **Gemini Neon** | **GPT-6.2 Sol**（逻辑/主进程）或 **Gemini Helium**（UI/单测） | **GPT-6.3 Astra**（若执行是 Sol，则改由 **Kimi K3.1 Pro** 验收） | 新增功能模块、UI 优化、补特征测试、常规 Bug 修复 |
| **方案 B：高风险加固流** | **`/paseo-committee` 双脑会诊**：Kimi K3.1 Pro + GPT-6.3 Astra | **GPT-6.2 Sol** 或 **Kimi K3.2 Flash** | **GPT-6.3 Astra**（终审）+ **Gemini Neon**（跑门禁/汇总证据） | `player.ts` 播放状态机、IPC 契约、SQLite schema、离线/下载安全链路、双端路由同步 |
| **方案 C：多任务并行流** | **Gemini Neon**（主控拆解 + 派发多个 Worktree） | 多个 **Gemini Helium**（按独立 Worktree 并行） | **GPT-6.3 Astra**（逐分支独立审查 Diff） | 同时推进多个低耦合需求（如：歌单筛选 + 歌词交互 + 多语言补全 + 单测补齐） |

---

## 三、Step 1：在 Paseo 中配置 6 个标准 Agent Profiles（一次性完成）

本机当前已配置 **6 个标准 Agent Profiles**。配好 Agent Profiles 后，不仅你可以在新建会话时一键选角色，**主控 Agent 也会通过 `list_profiles` 自动读每个 Profile 的 `When to use`（`notes`）来智能派单**。

### 3.1 配置入口（二选一）

- **方式 1（推荐，最安全）**：打开 Paseo Desktop → **Settings → Host → Agent profiles → New profile**，按下面 6 张卡片逐个创建并保存。
- **方式 2（批量导入）**：编辑 `C:\Users\holym\.paseo\config.json` 中的 `daemon.agentProfiles` 数组（格式见 3.3 节），保存后在终端执行：
  ```powershell
  paseo reload
  ```
  `daemon.agentProfiles` 支持热重载，无需重启 Daemon。

> **重要机制提醒（Paseo 官方行为）**：
> 1. **Profile 是「一次性填表预设」，不是持久绑定标签**：在模型选择器里点选 `Planner-Kimi` 或 `Planner-Neon` 后，底栏会展开显示具体的模型、思考档位和模式（例如 `Gemini Neon · High · Auto` 或 `Claude · High · Plan`），这是正常设计，并不代表没选上。
> 2. **`System prompt` 仅对「新建空白会话」生效**：在**已经运行中的旧会话**里点选 Profile，Paseo 只会切换模型/档位/模式，**会忽略该 Profile 的 `System prompt`**。因此每次开新的 Stage 1 规划时，请先点 **New Agent（新建会话）**，在发第一条消息前选对应 Planner Profile；若在旧会话里直接开始，请在消息里直接粘贴第六章的模板 A。

### 3.2 推荐创建的 6 个标准 Profile 清单

#### 1. `Planner-Kimi`（主力架构规划与拆解）
- **Provider / Model**：`claude` / `k3.1-pro`
- **Mode**：`plan`（强制只读，绝不直接改代码）
- **Thinking**：`high`（跨模块重设计可临时调 `max`；Kimi 无独立 `xhigh`）
- **When to use (`notes`)**：
  ```text
  Use for requirement analysis, architecture design, task decomposition, and writing implementation plans with explicit file scopes and acceptance criteria. Read-only planning role; never use for direct code edits.
  ```
- **System prompt**：
  ```text
  You are the Planner for R3PLAYX (Electron 43 + React 19 + Vite 7 + Fastify 5 + Prisma 6 + PNPM monorepo).
  Always read docs/ai/backlog.md and docs/ai/conventions.md before planning.
  Never edit source code. Output a strict implementation contract: exact files to touch, non-goals, red-line checks (IPC 3-place sync, desktop/server route parity, security path/HTML/loopback guards, Tailwind v4 @theme palette), verification commands, and testable acceptance criteria.
  ```

#### 2. `Planner-Neon`（Paseo 主控编排 + 结构化规划）
- **Provider / Model**：`better-paseo-antigravity` / `gemini-4-neon`
- **Mode**：`full-access`（主控需要调用 Paseo MCP 工具建 Worktree、派单、更新 Progress；若仅用于只读规划可切换 `plan`）
- **Thinking**：`high`
- **When to use (`notes`)**：
  ```text
  Use as the lead orchestrator to break down tasks, manage Paseo Progress dashboard, create isolated worktrees, delegate implementation to Executor profiles, and trigger cross-family Reviewer profiles.
  ```
- **System prompt**：
  ```text
  You are the Lead Orchestrator in Paseo for R3PLAYX.
  Before delegating, always call list_profiles and match tasks to Executor/Reviewer profiles by notes and live quota headroom.
  Never self-approve your own or same-family edits. Enforce isolated git worktrees for code edits, keep Paseo Progress updated, and require raw verification command output plus independent cross-family review before reporting done.
  ```

#### 3. `Exec-Sol`（稳健单兵执行——核心逻辑 / 主进程 / IPC）
- **Provider / Model**：`codex` / `gpt-6.2-sol`
- **Mode**：`auto-review`（隔离 Worktree 内执行；符合条件的审批由 auto-reviewer 处理）
- **Thinking**：`medium`（Codex 原生默认甜点；高复杂状态机/并发根因可临时调 `high`）
- **When to use (`notes`)**：
  ```text
  Use for implementing complex business logic, player state machines, Electron main/IPC handlers, Fastify routes, SQLite/caching logic, and tricky bug fixes in an isolated worktree.
  ```
- **System prompt**：
  ```text
  You are an Executor implementing an approved plan for R3PLAYX inside an isolated git worktree.
  Follow the plan strictly—do not expand scope or fix unrelated legacy lint/type debt.
  Never use watch-mode vitest (use `pnpm --filter <pkg> exec vitest run`). Respect security red lines (DOMPurify, path containment, loopback check) and IPC 3-place sync (IpcChannels enum + Params + Returns). Report exact commands run and raw pass/fail counts.
  ```

#### 4. `Exec-Helium`（高速并发执行——前端 UI / 组件 / 单测 / 并行工蜂）
- **Provider / Model**：`better-paseo-antigravity` / `gemini-helium`
- **Mode**：`auto`（自动审批安全命令，保留高风险操作审批）
- **Thinking**：`high`（批量清理/单测可用 `medium`）
- **When to use (`notes`)**：
  ```text
  Use for fast parallel execution in isolated worktrees: React UI components, styling, i18n, unit tests, localized bug fixes, and cleanups with well-defined file boundaries.
  ```
- **System prompt**：
  ```text
  You are a fast Executor working inside an isolated git worktree for R3PLAYX.
  Strictly follow the provided plan contract and file list. Before using Tailwind dark/neutral classes, verify the color token exists in packages/web/styles/global.css @theme (e.g., neutral-900 is unset). Run focused vitest (`exec vitest run`) and `test:types` before reporting back.
  ```

#### 5. `Exec-KimiFlash`（长程多文件重构与高速编码执行）
- **Provider / Model**：`claude` / `k3.2-flash`（高速旗舰备选：`claude` / `k3.1-pro-highspeed`；旧 `kimi-for-coding` 将于 2027-01-12 退役）
- **Mode**：`auto`（由分类器自动审查权限请求；配合精确安全白名单，不使用 `bypassPermissions`）
- **Thinking**：`high`（Kimi 原生均衡编码甜点；小改/单测可切 `low`）
- **When to use (`notes`)**：
  ```text
  Use for long-horizon multi-file refactoring, cross-package migrations, and large scoped implementations inside an isolated worktree.
  ```
- **System prompt**：
  ```text
  You are a long-horizon Executor for R3PLAYX inside an isolated git worktree.
  Execute the plan step-by-step in small verifiable increments. Keep desktop and server routes in sync when touching netease/apple-music endpoints. Never add exports to packages/shared/interface.d.ts. Run tests and type checks after each increment and report exact evidence.
  ```

#### 6. `Reviewer-Astra`（独立终审与验收门禁）
- **Provider / Model**：`codex` / `gpt-6.3-astra`
- **Mode**：`auto-review`（配合只读系统提示词与验收命令白名单；**禁止写源码/配置/测试文件**）
- **Thinking**：`high`（高危发布前审查调 `xhigh`）
- **When to use (`notes`)**：
  ```text
  Use for independent code review, acceptance gating, edge-case & race-condition audits, security red-line checks, and verifying test/build evidence. Read-only; never edit files. Prefer this over same-family reviewers when Planner/Executor used Gemini or Kimi.
  ```
- **System prompt**：
  ```text
  You are the Independent Reviewer and Acceptance Gatekeeper for R3PLAYX.
  This is review and verification only. Do NOT edit, create, or delete any files.
  Inspect actual `git diff`, check against the approved plan contract, and verify real test/typecheck/lint outputs (never trust self-reported "verified").
  Check R3PLAYX red lines: (1) DOMPurify / path containment / loopback host check intact, (2) IpcChannels 3-place sync & no export in interface.d.ts, (3) desktop vs server route parity, (4) Tailwind v4 @theme valid tokens, (5) zero new lint/type errors, (6) no scope creep.
  Classify findings strictly as BLOCKER vs NON-BLOCKING and end with explicit verdict: PASS or BLOCKED.
  ```

> **提示**：当执行者是 `Exec-Sol`（OpenAI 家族）时，为保证**跨家族验收**，验收角色可改选 `Planner-Kimi`（只读 `plan` 模式，传入验收 Prompt），或额外复制一个 `Reviewer-Kimi`（`claude/k3.1-pro` + `plan` 模式）。

### 3.3 `config.json` 中 `daemon.agentProfiles` 参考结构（供批量导入对照）

官方 Schema 字段为 `{ id, name, provider, icon?, color?, model?, modeId?, thinkingOptionId?, options?, systemPrompt?, notes? }`：

```json
{
  "daemon": {
    "agentProfiles": [
      {
        "id": "profile_planner_kimi",
        "name": "Planner-Kimi",
        "provider": "claude",
        "model": "k3.1-pro",
        "modeId": "plan",
        "thinkingOptionId": "high",
        "color": "#6366f1",
        "icon": "git-branch",
        "notes": "Use for requirement analysis, architecture design, task decomposition, and writing implementation plans with explicit file scopes and acceptance criteria. Read-only planning role; never use for direct code edits.",
        "systemPrompt": "You are the Planner for R3PLAYX... (填入 3.2 节完整提示词)"
      },
      {
        "id": "profile_exec_sol",
        "name": "Exec-Sol",
        "provider": "codex",
        "model": "gpt-6.2-sol",
        "modeId": "auto-review",
        "thinkingOptionId": "medium",
        "color": "#10b981",
        "icon": "code",
        "notes": "Use for implementing complex business logic, player state machines, Electron main/IPC handlers, Fastify routes, SQLite/caching logic, and tricky bug fixes in an isolated worktree.",
        "systemPrompt": "You are an Executor implementing an approved plan... (填入 3.2 节完整提示词)"
      },
      {
        "id": "profile_exec_helium",
        "name": "Exec-Helium",
        "provider": "better-paseo-antigravity",
        "model": "gemini-helium",
        "modeId": "auto",
        "thinkingOptionId": "high",
        "color": "#0ea5e9",
        "icon": "layers",
        "notes": "Use for fast parallel execution in isolated worktrees: React UI components, styling, i18n, unit tests, localized bug fixes, and cleanups with well-defined file boundaries.",
        "systemPrompt": "You are a fast Executor working inside an isolated git worktree... (填入 3.2 节完整提示词)"
      },
      {
        "id": "profile_reviewer_astra",
        "name": "Reviewer-Astra",
        "provider": "codex",
        "model": "gpt-6.3-astra",
        "modeId": "auto-review",
        "thinkingOptionId": "high",
        "color": "#f59e0b",
        "icon": "eye",
        "notes": "Use for independent code review, acceptance gating, edge-case & race-condition audits, security red-line checks, and verifying test/build evidence. Read-only; never edit files.",
        "systemPrompt": "You are the Independent Reviewer and Acceptance Gatekeeper... (填入 3.2 节完整提示词)"
      }
    ]
  }
}
```

---

## 四、Step 2：为 R3PLAYX 仓库配置 Worktree 自动化

当前仓库根目录尚无 `paseo.json` 和 `.worktreeinclude`。由于本仓库是 **Windows + PNPM hoisted + Electron + `better-sqlite3` 原生编译 + Prisma 生成**的 Monorepo，直接开新 Worktree 会遇到缺 `.env`、缺 `node_modules`、以及 `ELECTRON_RUN_AS_NODE=1` 污染问题。

建议在仓库根目录（`D:\claudeProj\music\`）新增以下两个文件：

### 4.1 `.worktreeinclude`（自动拷贝忽略的本地文件）

```gitignore
# 自动拷贝到每个新建 Paseo Git Worktree（保持 gitignored 且不入库）
.env
pnpm-lock.yaml
```

> **说明**：本仓 `.gitignore` 将 `pnpm-lock.yaml` 设为忽略，因此一并写入 `.worktreeinclude`，确保新 Worktree 内 `pnpm install --frozen-lockfile --prefer-offline` 确定性命中锁文件。不要把 `node_modules/` 或 `tmp/` 写进 `.worktreeinclude`（体积大且包含符号链接/原生目录，Paseo 官方明确提示符号链接会中止 worktree 创建）。

### 4.2 `paseo.json`（Worktree 初始化 + 一键门禁脚本）

严格遵循 Paseo `0.23.0` 官方 Schema（Windows 下默认使用 PowerShell 执行）：

```json
{
  "worktree": {
    "setup": [
      "pnpm install --frozen-lockfile --prefer-offline"
    ],
    "teardownTimeoutMs": 60000
  },
  "scripts": {
    "test:web": {
      "type": "script",
      "command": "pnpm --filter web exec vitest run"
    },
    "test:desktop": {
      "type": "script",
      "command": "pnpm --filter desktop exec vitest run"
    },
    "test:server": {
      "type": "script",
      "command": "pnpm --filter server exec vitest run"
    },
    "typecheck:all": {
      "type": "script",
      "command": "pnpm --filter web test:types; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm --filter desktop test:types; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm --filter server exec tsc --noEmit"
    },
    "lint:changed": {
      "type": "script",
      "command": "pnpm lint"
    },
    "build:web": {
      "type": "script",
      "command": "pnpm build:web"
    },
    "dev:desktop": {
      "type": "service",
      "command": "Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; pnpm dev",
      "port": 42710
    },
    "smoke": {
      "type": "script",
      "command": "pnpm smoke"
    }
  },
  "metadataGeneration": {
    "branchName": {
      "instructions": "Use lowercase kebab-case with prefix feat/, fix/, or chore/ (e.g. feat/offline-queue-sync)."
    },
    "commitMessage": {
      "instructions": "Use Conventional Commits in concise Chinese or English, e.g. feat(web): support downloaded track offline queue."
    }
  }
}
```

> **为什么 `dev:desktop` 固定写 `42710` 且不要多 Worktree 同时跑桌面 dev？**  
> 本项目桌面端本地 Fastify 服务（`42710`）、开发态 NetEase API（`30001`）与独立 Server（`35530`）在多处配置中关联。**并行开发时，多个 Worktree 可以同时跑各自的单测、类型检查和 `build:web`；但启动 Electron 桌面真机或跑 `pnpm smoke` 时，同一时间只在一个 Worktree 中运行**，且启动前确认无残留进程占用 42710/30001（见 `docs/ai/backlog.md` §35）。

### 4.3 确认 Paseo 内置工具与 Skills 已开启

1. 打开 Paseo Desktop → **Settings → Host → Tools & prompts**：
   - 开启 **Enable tools**（让主控 Agent 能调 `list_profiles`、`create_workspace`、`create_agent`、`progress_*`、`layout_open`）。
   - 在 **Paseo skills** 卡片确认已安装并保持更新：`paseo`、`paseo-handoff`、`paseo-advisor`、`paseo-committee`、`paseo-progress`（本机已安装）。
2. 如在终端外部操作，也可运行 `npx skills add getpaseo/paseo` 同步技能。

---

## 五、Step 3：端到端标准作业流程（SOP）

### 5.1 完整闭环流程图

```mermaid
flowchart TD
    S0["Stage 0: 对齐现状\n提交或确认主分支基线\n阅读 backlog.md & roadmap"] --> S1
    S1["Stage 1: 规划与拆解 (只读)\nPlanner-Kimi / Planner-Neon\n高难任务加 /paseo-committee"] --> P1["产出任务契约\ndocs/ai/plans/<slug>.md\n+ 初始化 Paseo Progress 看板"]
    P1 --> G1{"人工确认计划?\n(文件清单 / 边界 / 验收条款)"}
    G1 -->|需调整| S1
    G1 -->|确认通过| S2
    S2["Stage 2: 隔离执行编码\ncreate_workspace (New worktree)\n/paseo-handoff 派发 Exec-Sol / Exec-Helium / Exec-KimiFlash"] --> S2B["执行者实现 + 跑聚焦门禁\nvitest run / test:types / lint"]
    S2B --> S3["Stage 3: 跨家族独立验收 (只读)\nReviewer-Astra 或 异家族二审\n检查 git diff + 重跑门禁 + 核对红线"]
    S3 --> G2{"验收裁决"}
    G2 -->|BLOCKED\n附具体文件行号与复现| FIX["回炉原 Executor\n(最多 2 轮; 超 2 轮退回 Planner 重规划)"]
    FIX --> S3
    G2 -->|PASS\nUI/桌面项补真机或 CDP 冒烟| S4["Stage 4: 合流与收尾\nMerge 到 personal/razachan\n回填 backlog.md & checklist\nArchive Worktree & finish Progress"]
```

### 5.2 分阶段逐步骤操作说明

#### Stage 0：开工前基线对齐（1 分钟）
1. **保持主工作区干净**：当前 `personal/razachan` 有未提交的路线图第 4 项改动；开启新多 Agent 任务前，先提交当前工作成果（或明确以 `refs/heads/personal/razachan` 为新 Worktree 的 `--base`）。
   - **重要细节**：Paseo 的 `--base` 如果只写裸分支名 `personal/razachan`，默认会优先取远端 `origin/personal/razachan`（可能丢掉你本地未 push 的 commit！）。**想基于本地最新提交开分支，务必写 `refs/heads/personal/razachan`**。
2. 在主控会话中确定本次要做的具体目标（例如从 `docs/product/vision-design-and-roadmap.md` 或 `docs/ai/backlog.md` 认领下一批次任务）。

#### Stage 1：规划与任务拆解（只读，不写业务代码）
1. **普通/中型任务**：打开一个 `Planner-Kimi`（或 `Planner-Neon`）会话，使用**第六章 模板 A** 让它只读分析代码并输出一份落地契约文档 `docs/ai/plans/<YYYY-MM-DD>-<slug>.md`（`docs/ai/plans/` 为本工作流新约定的目录，首次规划时自动创建；因为是 `.md` 文档，Paseo 会自动右侧分栏展示，方便你边聊边审）。
2. **高风险/跨模块疑难任务**（如 `player.ts`、IPC 契约、SQLite、并发竞态）：在主控中直接触发：
   ```text
   /paseo-committee 针对 <具体问题>，给出根因分析、改造方案对比与拆分计划，不要修改任何代码。
   ```
   Paseo 会自动拉起两个不同模型家族的只读专家并行分析、互相质询并收敛出最终方案。
3. **拆单粒度原则**：
   - 每个子任务对应 **1 个独立 Worktree**，预计改动文件尽量控制在 **3~10 个**，边界不与其他并行子任务重叠（如：不要让两个 Worktree 同时改 `player.ts` 或 `IpcChannels.ts`）。
   - 若任务 ≥ 5 步或并行 ≥ 2 个子任务，在主控中启动 **Paseo Progress 看板**（`progress_start` + `progress_ticket_add`），每个子任务拆成独立 Ticket（`Ticket 01: ...`）。
4. **人工把关点（最值钱的 2 分钟）**：看一眼契约里的「改动文件清单」「明确不做（Non-goals）」「验收命令」，确认没跑偏再放行执行。

#### Stage 2：隔离 Worktree 执行编码
1. **为每个子任务建独立 Worktree**（可由主控 `Planner-Neon` 自动调 `create_workspace` + `create_agent`，也可以你直接在 Paseo 点 **New workspace → Isolation: New worktree → Branch off `refs/heads/personal/razachan`**）：
   - 逻辑/主进程/IPC/复杂状态机 → 选 **`Exec-Sol`**
   - 前端组件/样式/i18n/单测/多分支并行 → 选 **`Exec-Helium`**
   - 长程跨文件重构 / 快速编码 → 选 **`Exec-KimiFlash`**
2. **用 `/paseo-handoff` 或模板 B 派单**：把契约文档路径、红线约束、必须运行的门禁命令以及 Paseo Progress 上报指令一并塞进初始 Prompt（执行者零上下文启动）。
3. **异步等待，不要轮询**：子代理创建后默认 `subscribe: true`，在底部 **Subagents track** 可实时看到进度；若中途发现执行者跑偏：
   - 轻微补充指令 → `send_agent_prompt` 默认 `steer`（不打断当前轮次）；
   - 方向明显错了 → 用 `interrupt` 立即打断重来。

#### Stage 3：跨家族独立验收与硬门禁（最关键防线）
1. **触发独立审查**（绝不让刚写代码的会话自己说"验收通过"）：
   - 在**同一个 Worktree** 中新开一个只读验收代理（或让主控自动创建）：
     - 若执行者是 `Exec-Helium` 或 `Exec-KimiFlash` → 验收选 **`Reviewer-Astra`**；
     - 若执行者是 `Exec-Sol` → 验收选 **`Planner-Kimi`**（只读 `plan` 模式，传入模板 C）。
   - 快捷方式：在执行完的 Worktree 里也可直接调用 `/paseo-advisor --profile Reviewer-Astra` 发起二审。
2. **验收必须包含两层证据**：
   - **层 1（自动化硬门禁，全部给出原始命令输出）**：
     ```powershell
     pnpm --filter web exec vitest run
     pnpm --filter desktop exec vitest run
     pnpm --filter server exec vitest run
     pnpm --filter web test:types
     pnpm --filter desktop test:types
     pnpm --filter server exec tsc --noEmit
     pnpm lint          # 核对改动文件零新增错误
     pnpm build:web     # 涉及前端构建时必跑
     ```
   - **层 2（Diff 语义与工程红线审查）**：按模板 C 逐条对照契约与 R3PLAYX 6 大红线，给出 `BLOCKER` / `NON-BLOCKING` 清单与明确裁决（`PASS` / `BLOCKED`）。
3. **驳回与升级机制（熔断规则）**：
   - 若裁决为 `BLOCKED`：主控把 `BLOCKER` 列表通过 `send_agent_prompt` 发回**原 Executor 会话**修复，修完后让**原 Reviewer** 复验。
   - **熔断线**：同一问题连续 **2 轮** 修复仍未通过，立刻停止 Executor 死循环，退回 **`Planner-Kimi` + `Reviewer-Astra`**（或升级 **`better-paseo-antigravity/gemini-4-carbon`**）重新审视设计根因！
4. **桌面 UI / 播放 / 下载 / 歌词类改动补真机门禁**：
   - 自动化全绿后，按 `docs/qa/manual-verification-checklist.md` 在当前 Worktree 跑 `pnpm smoke` 或打测试包做真机验证（避开生产包 S1/S2 dev-only 探针误判）。

#### Stage 4：合流、文档闭环与 Worktree 清理
1. 在 Paseo 内打开该 Worktree 的 **Diff 视图** 做最终人工扫一眼。
2. 合流回 `personal/razachan`（或提 PR），合流后在主分支再跑一次快速回归（单测 + `test:types`）。
3. **文档闭环（本仓优良习惯，必须保留）**：
   - 将本批次交付内容、测试数量变化、踩坑经验追加到 [`docs/ai/backlog.md`](./backlog.md)；
   - 若涉及手工验证项，更新 [`docs/qa/manual-verification-checklist.md`](../qa/manual-verification-checklist.md)。
4. 归档该 Worktree（`Archive workspace`）释放磁盘，主控调用 `progress_finish` 结束本轮看板。

---

## 六、可直接复制的 Prompt 模板库

### 模板 A：Planner 规划与任务拆解（给 `Planner-Kimi` 或 `Planner-Neon`）

```markdown
请以【只读规划】模式分析本次需求：<在这里填需求或任务编号>。

先阅读以下项目上下文（不要修改任何业务代码）：
- `docs/ai/backlog.md`（重点看最近 3 节与红线/债务章节）
- `docs/ai/conventions.md`
- `docs/product/vision-design-and-roadmap.md`（相关章节）

输出一份任务契约文档保存到 `docs/ai/plans/<YYYY-MM-DD>-<slug>.md`，必须包含：
1. **目标与非目标（Non-goals）**：明确什么不做，防止执行者顺手修历史债。
2. **子任务拆解（Ticket 01..N）**：说明哪些可并行开独立 Worktree，哪些有前后依赖；每个子任务列出**精确要修改/新增的文件路径**。
3. **接口与数据契约**：涉及 IPC 通道、状态字段、API DTO 或双端路由时写清精确签名。
4. **R3PLAYX 红线检查项**：逐条注明是否涉及安全三红线、IPC 三处同步、desktop/server 双路由同步、Tailwind v4 `@theme` 色板。
5. **推荐执行 Profile**：为每个子任务标注推荐 `Exec-Sol` / `Exec-Helium` / `Exec-KimiFlash` 及理由。
6. **硬门禁与验收标准**：列出可复现的验证命令与逐条可观测验收条件（区分单测、CDP 冒烟、桌面真机人工项）。
```

---

### 模板 B：Executor 隔离执行派单（在新建 Worktree 中给 `Exec-Sol` / `Exec-Helium` / `Exec-KimiFlash`）

```markdown
## Task
请严格按照 `docs/ai/plans/<文件名>.md` 中的 **Ticket <编号>** 完成代码实现与测试。

## Scope & Files
- 仅修改计划中列出的文件；如发现必须改动计划外文件，先说明原因再评估最小改动。
- 禁止顺手修复无关的历史 ESLint / TypeScript 遗留错误。
- 每轮只完成一个小而可验证的增量，在安全 checkpoint 汇报状态；若单轮接近 20 分钟或 30K output tokens，在下一个安全 checkpoint 停止，不继续扩张本轮工作。
- 禁止重写与本任务无关的既有分支或文件；每次提交前用任务基线检查完整 diff，仅移除自己产生的越界改动。

## Execution Loop
1. 读取当前增量涉及的精确代码与测试，确认基线 HEAD 和文件范围。
2. 实现最小改动并运行聚焦的非 watch 测试；失败后先定位本轮引入的问题，不扩大范围。
3. 在安全 checkpoint 记录已完成项、测试证据、剩余项和当前 HEAD；需要后续增量时从该状态继续，不重复已完成工作。

## R3PLAYX Hard Constraints
1. 禁止运行 watch 模式测试，统一用 `pnpm --filter <pkg> exec vitest run`。
2. 安全红线不可回退：`sanitizeHtml`、路径校验先于 fs 操作、`registerLoopbackHostCheck`。
3. 修改 `packages/shared/IpcChannels.ts` 必须三处同步（enum + Params + Returns）；禁止在 `packages/shared/interface.d.ts` 中添加 `export`。
4. 修改 `desktop/main/appServer/routes/` 时必须检查 `server/src/routes/` 是否需同步。
5. 使用 Tailwind 颜色类前确认 token 在 `packages/web/styles/global.css` 的 `@theme` 中有效。

## Paseo Progress（若开启看板时保留此段）
请使用 Progress 工具（或 `paseo-progress`）同步进度：
- 切换阶段时更新 Ticket <编号>（Build / Verify）
- 关键进展写 `progress_ticker`

## Required Output（汇报时必须提供原始证据）
1. 变更文件清单与核心改动摘要
2. 实际执行的测试 / 类型检查 / lint / 构建命令及其**原始通过/失败汇总**
3. 任何未覆盖项或需要桌面真机验证的事项
```

---

### 模板 C：Reviewer 独立验收门禁（给 `Reviewer-Astra` 或跨家族只读 Reviewer）

```markdown
请对当前 Worktree 相对基线分支 `refs/heads/personal/razachan` 的全部改动执行【独立验收审查】。

**硬性规则：本次仅做审查与验证。Do NOT edit, create, or delete any files.**

请按以下顺序核查（不要轻信执行者的口头报告）：
1. 读取计划契约 `docs/ai/plans/<文件名>.md`（Ticket <编号>）与 `docs/ai/conventions.md`。
2. 运行 `git status` 和 `git diff refs/heads/personal/razachan`，逐文件检查：
   - 是否遗漏计划中的任何需求或边界条件？
   - 是否存在竞态、内存/监听器泄漏、离线/异常降级漏洞或越界修改？
   - R3PLAYX 红线核对：安全三红线、IPC 三处同步、`interface.d.ts` 无 `export`、双端路由同步、Tailwind `@theme` 色板有效性。
3. 亲自执行并核对原始输出：
   - `pnpm --filter web exec vitest run`
   - `pnpm --filter desktop exec vitest run`
   - `pnpm --filter server exec vitest run`（若改动涉及 server）
   - `pnpm --filter web test:types` / `pnpm --filter desktop test:types`
   - 改动文件的 ESLint 对比（确认零新增错误）
4. 输出结构化验收报告：
   - **逐条验收矩阵**：契约条款 × 状态（PASS / FAIL / UNTESTED）× 对应证据
   - **BLOCKER 列表**（必须修复才可合流，附 `file:line` 与复现/修复建议）
   - **NON-BLOCKING 建议**（不阻断合流）
   - **最终裁决**：明确输出 `VERDICT: PASS` 或 `VERDICT: BLOCKED`
```

---

### 模板 D：一键主控全自动编排 Prompt（发给 `Planner-Neon` 主会话）

> 当你希望**只发一条指令**，让 Paseo 主控自动完成「读 Profiles → 拆解 → 建 Worktree 派执行 → 跨家族验收 → 汇总给你拍板」时使用：

```markdown
请作为本任务的 Paseo 主控，针对需求「<描述需求>」执行多模型三段式工作流：

1. 先调用 `list_profiles` 检查我已配置的 Agent Profiles 和 notes。
2. 先开启 Paseo Progress 看板，只读分析相关代码和 `docs/ai/backlog.md`，输出任务契约到 `docs/ai/plans/<slug>.md` 并停下来等我确认计划。
3. 我确认计划后：
   - 基于 `refs/heads/personal/razachan` 为每个可独立推进的子任务调用 `create_workspace`（`isolation: "worktree"`, `mode: "branch-off"`）；
   - 按任务属性选择最合适的 Executor Profile（逻辑/IPC 用 `Exec-Sol`，UI/单测/并行用 `Exec-Helium`，长程重构用 `Exec-KimiFlash`）启动子代理执行，并要求它们跑完单测与类型检查；
   - 每个 Executor 完成后，在**同一个 Worktree** 内启动**跨家族的只读 Reviewer**（非 OpenAI 执行用 `Reviewer-Astra`，OpenAI 执行用 `Planner-Kimi` 只读验收）检查 `git diff` 并重跑门禁；
   - 若验收返回 `BLOCKED`，将 BLOCKER 转回原 Executor 修复并复验（最多 2 轮，超过 2 轮暂停向我汇报）；
   - 全部 `PASS` 后汇总各分支 Diff 摘要、门禁原始结果与待我真机确认项，等我指示再合流，不要私自 push 或删除 worktree。
```

---

### 模板 E：Paseo CLI 快捷命令速查（匹配本机精确 Provider/Model ID）

如果你偶尔想在 PowerShell 终端直接脚本化拉起三角色，可用以下已校验过本机模型 ID 的命令：

```powershell
# 1. 创建基于本地最新 personal/razachan 的隔离 Worktree
paseo workspace create `
  --isolation worktree `
  --mode branch-off `
  --new-branch feat/my-task `
  --worktree-slug my-task `
  --base refs/heads/personal/razachan

# 2. 用 Kimi K3.1 Pro (1M) 只读规划
paseo run --provider "claude/k3.1-pro" --mode plan --thinking high `
  --title "[Plan] my-task" --no-wait `
  "Read docs/ai/backlog.md and draft docs/ai/plans/my-task.md. Do NOT edit code."

# 3. 用 GPT-6.2 Sol 或 Gemini Helium 在指定 Worktree 执行编码
paseo run --provider "codex/gpt-6.2-sol" --mode auto-review --thinking medium `
  --workspace <workspace-id> --title "[Exec-Sol] my-task" --no-wait `
  "Implement docs/ai/plans/my-task.md strictly and run vitest + test:types."

paseo run --provider "better-paseo-antigravity/gemini-helium" --mode auto --thinking high `
  --workspace <workspace-id> --title "[Exec-Helium] ui-task" --no-wait `
  "Implement Ticket 02 in docs/ai/plans/my-task.md and run web vitest + test:types."

# 4. 用 GPT-6.3 Astra 在同一 Worktree 独立只读验收
paseo run --provider "codex/gpt-6.3-astra" --mode auto-review --thinking high `
  --workspace <workspace-id> --title "[Review-Astra] my-task" --no-wait `
  "Independent review only. Do NOT edit files. Inspect git diff vs refs/heads/personal/razachan and run verification commands."

# 5. 查看所有运行中 Agent / 发送中途纠偏 / 等待完成
paseo ls
paseo send <agent-id> --behavior steer "补充要求：同步检查 server 端路由"
paseo wait <agent-id>
```

---

## 七、R3PLAYX + Paseo 专属避坑清单

| 坑点 | 现象 | 正确做法 |
|---|---|---|
| **`ELECTRON_RUN_AS_NODE=1`** | 在 Agent Shell 启动 Electron 桌面端时直接退化为 Node 进程报错 | 在 `paseo.json` 或启动命令前先清掉该环境变量：`Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue` |
| **Vitest watch 卡死 Agent** | 跑 `pnpm test --filter web` 后进程永不退出，子代理超时挂起 | 永远使用 `pnpm --filter <pkg> exec vitest run`（且禁用已移除的 `--reporter=basic`） |
| **Worktree 基准分支丢本地提交** | `--base personal/razachan` 优先拉了远端 `origin/personal/razachan`，看不到刚提交的本地代码 | 显式写 `--base refs/heads/personal/razachan` |
| **双栈 / 残留端口冲突** | 重启 `pnpm dev` 报 `Port 42710 is already in use` 或全部请求 404 | 多 Worktree 不同时开 Electron dev；启动前用 `Get-NetTCPConnection -LocalPort 42710,30001,35530 -ErrorAction SilentlyContinue` 清理孤儿进程 |
| **fnm + `pnpm exec` 后台失灵** | 后台任务调 `pnpm exec` 报 fnm 环境变量错误（见 `backlog.md` §40/§45） | 打包或审计脚本尽量直调 `node <script>` 或按 `paseo.json` 终端会话执行 |
| **Tailwind v4 `@theme` 静默失效** | 写了 `dark:bg-neutral-900` 编译不报错但暗色变白底 | 写样式前先查 `packages/web/styles/global.css` `@theme` 色板，由 Reviewer 抽查 |
| **Archive Worktree 删掉忽略文件** | 归档 Paseo 管理的 Worktree 会一并清理其中的 gitignored 文件（含临时测试产物/日志） | 归档前先确认需要的验收报告、截图或改动已合流或拷回主目录 |
| **在旧会话切换 Profile 丢 System prompt** | 在已运行的会话里点选 `Planner-Kimi`，底栏变了但模型似乎没遵守 Profile 里的红线指令 | Paseo 仅在**新建会话发第一条消息前**应用 Profile 的 `systemPrompt`；新规划请先开新会话再选 Profile，或在消息里贴模板 A |
| **跨模型交接丢思考链** | 从 Neon / Kimi 直接丢一句「继续做」给 Sol / Helium，导致推翻既有设计 | 永远走 `/paseo-handoff` 或模板 B，把「已定决策 + 已排除方案 + 红线」显式落盘到 `docs/ai/plans/` |
| **`repo-hooks` 门禁与多 Agent 抢发冲突** | 未先 `git commit` 就结束 turn 时，`onFail: "send"` 会自动给子代理发修复指令，且改 `packages/shared/**` 会串行跑 6 条重命令 | `.paseo/hooks.json` 已设为 `onFail: "notify"`、`skipChildAgents: true` 并拆出轻量 `shared-types-gate`（仅 3 包 `tsc`）；多 Agent 子代理统一由 Reviewer 验收把关 |
| **`CLAUDE_CODE_EFFORT_LEVEL=max` 隐性拖慢** | `~/.claude/settings.json` 写死 `max` 时会顶掉 Paseo Profile 里的 `high`，让 Kimi 单轮暴涨至数十分钟 | 删除该全局环境变量，完全交给 Paseo Profile / 会话底栏控制；Kimi 仅用原生三档 `low` / `high` / `max`（勿选 `off` / `xhigh`） |
| **子 Agent 权限事件挤占主控上下文** | Executor 的每条 shell / MCP 权限请求都唤醒主控，实测一轮任务出现 60 次权限事件、77.2 分钟事件窗口与 48.38M 累计处理 token | `Exec-KimiFlash` 使用 `auto`，`Reviewer-Astra` 使用 `auto-review`；`~/.claude/settings.json` 仅白名单化只读 Git、三包固定测试/类型检查/构建及 `mcp__paseo__progress_*`，保留 commit / push / publish / 外网下载与破坏性命令审批，禁止用 `bypassPermissions` 代替精细授权 |

---

## 八、优化执行状态（2026-12-30 复盘后同步）

### 8.1 已落地并完成核验

| 项目 | 当前状态 | 核验证据 |
|---|---|---|
| 移除全局 `CLAUDE_CODE_EFFORT_LEVEL=max` | 已完成 | 当前 `~/.claude/settings.json` 不再包含该变量，Kimi 思考档位交回 Profile 控制 |
| 消除 Hook 双源抢发与 shared 重门禁 | 已完成 | `turnAfter.onFail=notify`、`skipChildAgents=true`；`shared-types-gate` 仅跑三包 `tsc`；插件测试 6/6 |
| `Exec-KimiFlash` 权限模式 | 已完成 | `acceptEdits` → `auto`，模型 `k3.2-flash` 与 `high` 不变，`list_profiles` 已确认 |
| `Reviewer-Astra` 权限模式 | 已完成 | `auto` → `auto-review`，模型 `gpt-6.3-astra` 与 `high` 不变，`list_profiles` 已确认 |
| Claude / Kimi 安全白名单 | 已完成 | 只读 Git 新增 `rev-parse` / `worktree list`；Vitest 按 web / desktop / server 精确授权；补齐三包类型检查、desktop build、`build:web`、lint、ESLint 与 Progress MCP；commit / push / publish 仍需审批 |
| Executor 小步输出、阶段 checkpoint 与基线 Diff 约束 | 已落地，待下轮实测 | 三个 Executor Profile 与模板 B 均已加入 20 分钟 / 30K output checkpoint、禁止无关重写及提交前基线 diff 检查；节省与防回归效果尚无新任务对照数据 |
| `repo-hooks` 覆盖 turn 内已提交改动 | 已完成 | `turn.before` 同步捕获 HEAD，`turn.after` 比较基线到最终提交与工作区并按最终 diff 去重；修复 Paseo 0.23 Windows 完整命令 `spawn ENOENT`；测试 7/7、`tsc` 0 error、插件 reload 后 running |
| LRU 最终两处加固的独立增量复审 | 已完成 | Reviewer-Astra（auto-review / high） verdict PASS、无 BLOCKER；补充真实 Vitest 24/24 通过。两个 NON-BLOCKING 边界说明已记录，未扩大本轮范围 |
| Windows Electron 缓存上限、重启持久化与文件锁验收 | 已完成 | 当前源码独立 `qa-lru` 候选包 5/5 通过；512 MB 重启持久、超限即时裁剪、部分清理提示与大小刷新、解锁后重试均已验证；证据见 `tmp/qa-cache-lru/` |
| 文档中的模型与 Profile 映射 | 已完成 | Planner-Kimi 统一为 `claude/k3.1-pro`（由环境变量提供 1M 上下文）；6 个 Profile 与 CLI 示例已对齐当前配置 |
| 统一遥测与 Windows `session-logs` | 已完成 | 新增 `scripts/paseo-usage.mjs`，统一输出 turns/calls/input/cacheRead/cacheWrite/output/permissionTurns；夹具测试 2/2，真实 Neon / Claude / Codex 会话与此前人工汇总逐字段一致 |
| 收窄 Skill 自动触发 | 已完成 | `~/.claude/settings.json` 设置 `skillOverrides.claude-api=user-invocable-only`；`session-logs` 保持自动触发，手动 `/claude-api` 仍可调用 |

### 8.2 尚未执行的优化与验收缺口

> 本轮四项 P0 与三项 P2 已全部闭环；下表仅剩 P1/P3。权限、执行约束与模型降档的实际节省仍需后续同规模任务对照验证。

| 优先级 | 事项 | 当前状态 | 下一步 |
|---|---|---|---|
| **P1** | `Planner-Neon` / `Exec-Helium` 从 `high` 降为 `medium` | **待 A/B，未改配置** | 在相近任务上对比耗时、权限事件数、累计 token、返工轮次和漏检数；没有对照数据前不全局降档 |
| **P1** | 每个 feature 使用新的主控会话 | **未执行** | 下一 feature 新建主控，使用计划文件与结构化 handoff 接续，避免跨任务重放长上下文 |
| **P1** | 实时配额硬预检与预先声明 fallback | **部分执行** | System Prompt 已要求读取实时额度；下次派单前还需实际记录余量与 fallback，避免 Carbon 式中途配额等待和模型切换 |
| **P1** | `Exec-Sol` 在 Desktop / IPC 核心逻辑上的对照验证 | **未执行** | 用相近任务对比本轮 Kimi 基线；本轮没有 Sol 数据，不预设其必然更快或更准 |
| **P3** | 精简子 Agent 的 GenUI 系统提示 | **未执行，低优先级** | 先验证权限事件和会话拆分收益，再测量提示词缩减是否仍有实际价值，不优先牺牲最终报告能力 |

> **下一轮核心对照基线**：权限事件 **60 次 / 77.2 分钟 / 48.38M 处理 token**。权限模式与白名单调整已经完成，但节省效果尚未经过新任务实测，不能提前记为已节省。

### 8.3 统一用量报告入口

- **持续观测**：使用 Agent Observatory 的 Token 页和筛选后的「导出快照」，不重复建设现有面板。
- **可复现复盘 / Antigravity**：使用 `session-logs` 附带的 Node 脚本：
  ```powershell
  node "<session-logs-skill>/scripts/paseo-usage.mjs" --agent <paseo-agent-id> --since <ISO> --until <ISO> --out <report.json>
  ```
- 报告固定包含 `sessions`、`totals`、`byProvider`、`turns` 与 `warnings`。`processedTokens` 是累计模型处理量，不是账单；Codex 输入会扣除缓存，Antigravity 权限事件按 `needs permission` 识别。
- 不支持的 Provider（当前例如 `qoder-cn`）和缺失日志必须进入 `warnings`，不得静默当成零消耗。

---

## 九、参考来源

- Paseo 官方文档：[Agent Profiles](https://paseo.sh/docs/agent-profiles.md) · [Orchestration](https://paseo.sh/docs/orchestration.md) · [Git Worktrees](https://paseo.sh/docs/worktrees.md) · [Agent Skills](https://paseo.sh/docs/skills.md) · [Configuration Reference](https://paseo.sh/docs/reference/configuration.md)
- 模型官方与社区实测：Gemini 4 Neon / Helium / Carbon 平台指南、Kimi K3.1 Pro / Kimi for Coding 工程实践（AgentsPulse）、GPT-6.3 Astra / GPT-6.2 Sol 编码与审查社区评测、Reddit `r/PaseoAI` 多 Agent 编排讨论
- 本工程内部事实来源：[CLAUDE.md](../../CLAUDE.md) · [docs/ai/backlog.md](./backlog.md) · [docs/ai/conventions.md](./conventions.md) · [docs/qa/manual-verification-checklist.md](../qa/manual-verification-checklist.md)
