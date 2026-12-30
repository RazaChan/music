# 任务契约：桌面端音频缓存容量上限与自动 LRU 淘汰（v2 · 已吸收 Planner-Kimi 独立复核）

> 创建：2026-12-29 · 修订：2026-12-30（已纳入 `Planner-Kimi` 复核并完成 Ticket 01 / Ticket 02 / 终审加固与合流）  
> 状态：**已完成并合流至 `personal/razachan`**（合流提交 `9a61219` + 终审加固与文档回填，待人工确认后推送；详见 [`docs/ai/backlog.md`](../backlog.md) §51）  
> 需求来源：[`docs/product/vision-design-and-roadmap.md`](../../product/vision-design-and-roadmap.md) §6 阶段 2 & [`docs/ai/backlog.md`](../backlog.md) §13  
> 基线分支：`refs/heads/personal/razachan`（`95f63a3`）

---

## 1. 目标、口径与非目标（Non-goals）

### 目标与明确口径
1. **桌面端配置音频缓存容量上限**：
   - 预设档位严格收口为白名单：`null`（不限制）与 `[512, 1024, 2048, 4096, 8192]`（单位 MB，换算公式 `limitBytes = limitMB * 1024 * 1024`）。
   - 持久化在桌面端 `electron-store`（`audioCacheLimitMB: number | null`，默认 `null`）。
   - **`Get` / `Set` / `prune` 三条路径均强制调用 `normalizeAudioCacheLimitMB()`**：任何非预设数、数字字符串、`0`、负数、`NaN`、`Infinity` 或损坏值统一回落 `null`（安全默认：宁可不自动删，绝不因脏配置误清缓存）。
2. **容量统计口径（Best-Effort 软上限）**：
   - **LRU 裁剪对象**：仅限 `audio_cache` 根目录下的**直接普通文件**（`readdir(..., { withFileTypes: true })` 且 `dirent.isFile()`，不递归、不跟随符号链接），且文件名通过 `resolveCacheAudioPath` 白名单校验的已完成音频文件（`eligibleBytes`）。
   - **UI 显示大小**：`GetAudioCacheSize` 与 `SetAudioCacheLimit` 返回的 `cacheSize` 仍保持既有 `getDirectorySize` 实际目录占用；因正在写入的 `*.download` 临时文件、刚落盘受保护文件、活动流式读取文件或 Windows `EBUSY/EPERM` 锁定文件，实际目录大小允许暂时超过上限。
3. **统一一致性与并发协调**：
   - `setAudio` 的网络写入流可并行，且每次写入使用**唯一临时文件名**（如 `${id}-${randomUUID()}.download`），消除同 `id` 并发写入互相截断的既有竞态；
   - **单一异步串行协调器**保护以下临界区：`setAudio` 的「rename → DB upsert → prune」、`SetAudioCacheLimit` 的「normalize → store.set → prune(explicitLimitMB) → dirSize」、以及 `ClearAudioCache` 的「按目录边界删除 → 精准清理 DB 行」；
   - **Clear 线性化语义**：通过单调递增代际号（`clearGeneration`），凡早于 `ClearAudioCache` 开始的 `setAudio` 写入在进入 finalize 阶段时若发现代际过期，直接放弃落盘并清理自身临时文件，确保 Clear 返回后旧写入不会“死灰复燃”。
4. **物理文件级精确 LRU 与活动读取保护**：
   - 修正 `cache.getAudio()` 原按 `id` 级更新/删除全曲所有档位的问题：新增按物理文件键 `(id, bitRate, format)` 触碰 `queriedAt` 与删除行的 DB 方法，保证「同一曲目多物理文件」不会互相污染访问时间或误删有效档位；
   - `cache.ts` 维护 `activeAudioReads: Map<string, number>`（fileName 级引用计数）：`getAudio` 校验存在后先增加租约并在 stream `close`/`error` 时释放（同时正确处理 `createReadStream` 错误避免未捕获异常），LRU 淘汰跳过所有 `activeAudioReads > 0` 的活动文件。
   - **暂停边界说明（显式约定）**：首版仅保护**正在进行的流式读取（active stream lease）**与**刚落盘文件（`protectedFileName`）**，暂不引入渲染端常驻 pin IPC；若曲目长时间暂停期间被调低上限淘汰，后续恢复走既有播放失败恢复/重载链。
5. **设置保存与裁剪结果解耦（Windows `EBUSY/EPERM` 友好）**：
   - `SetAudioCacheLimit` 写入 `store` 成功后**不再因裁剪部分失败而 reject**：返回结构 `{ limitMB: number | null; cacheSize: string; pruneComplete: boolean; failedCount: number }`；
   - 裁剪单文件 `unlink` 规则：成功或 `ENOENT`（已不存在）才删除对应物理文件的 DB 行；遇 `EBUSY` / `EPERM` / `EACCES` 等锁定错误时**保留 DB 行**、计入 `failedCount` 与实际剩余字节数；
   - 后台 `setAudio` 触发的裁剪独立 `try/catch` 仅记日志，绝不把已成功缓存的上传接口变成 500；
   - `ClearAudioCache` 同样不再无视删除失败直接 `truncate` 全表：仅对成功删除或 `ENOENT` 的文件清行，全部成功时才 `truncate + vacuum`。
6. **仅桌面端展示**：Web 端（无 `window.ipcRenderer`）不渲染缓存与上限区块；页面大小在挂载、显式清空与调整上限操作后重新计算展示（不引入定时轮询）。

### 非目标（严格禁止越界）
- **绝不触碰显式下载目录（`userData/downloads`）与 `downloadedItems`**；
- **不改 `packages/server` 端**（本次不改变外部 HTTP 音频 DTO 形状，按桌面优先原则 server 端保持不变）；
- **不做按天数 TTL 过期、不做后台周期扫描定时器、不新增渲染端播放 pin IPC**；
- **不顺手修复 `desktop` 或 `web` 历史 ESLint / TS 遗留债**。

---

## 2. 子任务拆解与模型分工

> **依赖关系**：Ticket 01 落地 `shared` IPC 契约 + `desktop` 主进程引擎与集成测试；Ticket 02 基于 Ticket 01 验收产物实现 `web` 设置页 UI、i18n 与组件测试。  
> **动态额度提示**：执行前主控将读取 `list_profiles` 实时余量；Ticket 01 首选 `Exec-Sol`（若 Codex 5h 额度紧张则切 `Exec-KimiCode`，同时验收自动对应切跨家族 `Reviewer-Astra` 或 `Planner-Kimi`）。

### Ticket 01：主进程 LRU 淘汰引擎、一致性协调器、配置与 IPC
- **推荐执行 Profile**：`Exec-Sol`（备选 `Exec-KimiCode`）
- **独立验收 Profile**：与执行跨家族——`Exec-Sol` → **`Planner-Kimi`**；`Exec-KimiCode` → **`Reviewer-Astra`**
- **Worktree 分支**：`feat/audio-cache-lru-desktop`（基于 `refs/heads/personal/razachan`）
- **精确文件范围**：
  - `[NEW]` `packages/desktop/main/utils/audioCacheEviction.ts`
    - 导出 `AUDIO_CACHE_LIMIT_PRESETS_MB = [512, 1024, 2048, 4096, 8192] as const` 与类型 `AudioCacheLimitMB = (typeof AUDIO_CACHE_LIMIT_PRESETS_MB)[number] | null`
    - 导出 `normalizeAudioCacheLimitMB(value: unknown): AudioCacheLimitMB`（严格白名单校验，仅接受 `null` 或五个预设整数）
    - 导出 `audioCacheLimitMBToBytes(limitMB: AudioCacheLimitMB): number | null`（`limitMB === null ? null : limitMB * 1024 * 1024`）
    - 导出 `parseCacheAudioFileName(fileName: string): { id: number; bitRate: number; format: string } | null`（基于 `resolveCacheAudioPath` 同一白名单格式解析）
    - 导出纯函数 `planAudioCacheEviction(input)`：
      - 输入：`{ limitBytes: number | null, files: Array<{ fileName: string; sizeBytes: number }>, rows: Array<{ id: number; level: string; bitRate: number; format: string; queriedAt: number }>, protectedFileNames?: Iterable<string> }`
      - 规则：
        1. `limitBytes === null` 直接返回空删除集；
        2. 过滤非白名单文件；忽略无效 `sizeBytes`（非有限/负数）；
        3. 合法物理文件实体的总字节数 `<= limitBytes` 时返回空集；
        4. `protectedFileNames` 集合（含刚落盘文件与活动流文件）永不入选删除列表；
        5. 先淘汰**孤儿文件**（无任何合法 DB 行映射至该 `fileName`），按 `fileName ASC` 稳定排序；
        6. 再对有关联行的物理文件聚合 `max(queriedAt)`（非法/NaN 时间戳按 `0` 兜底，防不稳定排序），按 `maxQueriedAt ASC, fileName ASC` 依次淘汰，直至剩余 eligible 字节数 `<= limitBytes` 或无可删非保护文件；
        7. 输出 `candidates: Array<{ fileName: string; sizeBytes: number; rows: Array<{ id: number; level: string }> }>` 与 `plannedRemainingBytes`（由执行器根据实际 unlink 结果计算最终 `remainingBytes` / `pruneComplete` / `failedCount`）。
    - 导出可注入依赖的执行器 `executeAudioCachePrune(deps)`（注入 `userDataPath`、`limitMB`、`protectedFileNames`、`fs`、`db`、`resolvePath`），扫描目录使用 `readdir({ withFileTypes: true })` 仅取 `dirent.isFile()`，每次 `unlink` 前再次走 `resolveCacheAudioPath`，区分 `ENOENT`（清理行）vs `EBUSY/EPERM/EACCES`（保留行并计数），返回 `{ limitMB, deletedFiles, failedFiles, failedCount, pruneComplete, eligibleRemainingBytes }`。
  - `[MOD]` `packages/desktop/main/store.ts`：新增 `audioCacheLimitMB: number | null`（默认 `null`）。
  - `[MOD]` `packages/desktop/main/db.ts`：新增 3 个精确方法：
    - `deleteAudio(id: number, level: string)`
    - `touchAudioFile(id: number, bitRate: number, format: string, queriedAt: number)`
    - `deleteAudioFileRows(id: number, bitRate: number, format: string)`
  - `[MOD]` `packages/desktop/main/cache.ts`：
    - 引入串行异步协调队列（保护 `finalize(rename+upsert+prune)`、`setLimit+prune`、`clearAudioCache`）与 `clearGeneration` 代际号；
    - `setAudio` 使用 `${id}-${randomUUID()}.download` 唯一临时文件名；finalize 入队检查代际未过期后 rename → upsert → 在独立 `try/catch` 中执行 `pruneAudioCache`（传入刚落盘的 `fileName` 与活动读取集合）；
    - `getAudio` 改为通过 `parseCacheAudioFileName` 调用 `db.touchAudioFile` / `db.deleteAudioFileRows`（不再按 `id` 误删/误刷其他档位），并维护 `activeAudioReads` lease（stream `close`/`error` 时释放）；
    - 提供 `getAudioCacheLimit()`（读并 normalize）、`setAudioCacheLimit(limitMB)`（入队：normalize → `store.set` → 以显式 `limitMB` 执行裁剪 → 重算 `getDirectorySize` 并返回 `{ limitMB, cacheSize, pruneComplete, failedCount }`）、`clearAudioCache()`（入队：递增 `clearGeneration` → 仅删除 `audio_cache` 目录直接普通文件 → 对成功/ENOENT 清理 DB 行，零失败时 `truncate + vacuum`）。
  - `[MOD]` `packages/shared/IpcChannels.ts`（**三处同步**）：
    - `GetAudioCacheLimit`: Params `void`, Returns `number | null`
    - `SetAudioCacheLimit`: Params `{ limitMB: number | null }`, Returns `{ limitMB: number | null; cacheSize: string; pruneComplete: boolean; failedCount: number }`
  - `[MOD]` `packages/desktop/main/ipcMain.ts`：
    - 注册 `GetAudioCacheLimit` 和 `SetAudioCacheLimit`（显式类型标注返回 `Promise<IpcChannelsReturns[...]>`）；
    - `ClearAudioCache` 改为委托 `cache.clearAudioCache()` 统一纳入协调器。
  - `[NEW]` `packages/desktop/test/audioCacheEviction.test.ts`（纯算法 + 边界）：
    1. `normalizeAudioCacheLimitMB` 全边界（`null`、5 预设、字符串、0、负数、非预设 1/513、`NaN`/`Infinity`）；
    2. 未超限 / `null` 不删、按 `queriedAt ASC` + `fileName ASC` 稳定淘汰、非法时间戳与零字节文件确定性处理；
    3. 优先清孤儿文件、忽略 `*.download` 与非白名单路径；
    4. 同一物理文件对应多 `(id, level)` 行只计一次字节、取最大 `queriedAt`、淘汰同删全部关联行；
    5. `protectedFileNames`（含刚落盘超大文件与活动读取文件）绝不被删。
  - `[NEW]` `packages/desktop/test/audioCachePruneExecutor.test.ts`（真实临时目录 + fake DB 集成测试）：
    1. 真实磁盘创建多个缓存文件 + 孤儿文件 + `.download` + 子目录，验证仅删白名单普通文件、DB 行精准删除；
    2. 注入 `ENOENT`（清理对应行）与 Windows 风格 `EBUSY`/`EPERM`（保留对应行、`pruneComplete: false`、`failedCount: 1`）；
    3. 同 `id` 两个不同物理文件时，仅触碰/删除目标文件关联行，不波及另一档位；
    4. 模拟 `setAudio` / `setLimit` / `clearAudioCache` 并发交错，验证线性化与无旧写入回魂。

### Ticket 02：设置页桌面音频缓存上限 UI、i18n 与单元测试
- **推荐执行 Profile**：`Exec-Helium`
- **独立验收 Profile**：`Reviewer-Astra`
- **Worktree 分支**：`feat/audio-cache-lru-web`（基于 Ticket 01 验收合入后的提交）
- **精确文件范围**：
  - `[MOD]` `packages/web/pages/Settings/General.tsx`：
    - 在仅桌面端渲染的 `Cache()` 区块新增「音频缓存上限」`Option` + `Select`（复用 `Controls.tsx` 原有 `Select<string>`：`onChange={(value) => ...}` 传字符串而非 DOM event，不修改 `Controls.tsx`；测试钩子 `data-testid='settings-audio-cache-limit'` 放在 `General.tsx` 的原生包裹元素上）；
    - 字符串映射：`'unlimited'` ↔ `null`，`'512'`/`'1024'`/`'2048'`/`'4096'`/`'8192'` ↔ 预设数字；
    - 挂载时用 `Promise.allSettled` 并行调用 `GetAudioCacheSize` 与 `GetAudioCacheLimit`（加 unmount 守卫）；
    - 切换上限时：维护 `pending` 态或递增请求序号 `requestSeqRef` 防快速连续切换乱序覆盖；调用 `SetAudioCacheLimit` 后：
      - 若成功且 `pruneComplete === true`：更新上限与 `cacheSize`，`toast.success(t('settings.audio-cache-limit-updated'))`；
      - 若成功但 `pruneComplete === false`：仍更新已持久化的新上限与实际 `cacheSize`（**不回滚选中值**），弹出提示 `toast(t('settings.audio-cache-limit-partial'))`（或警告样式）；
      - 若 IPC 调用本身抛错（未落盘）：保持原选中值并 `toast.error(t('settings.audio-cache-limit-update-failed'))`。
  - `[MOD]` `packages/web/i18n/locales/zh-cn.json` & `packages/web/i18n/locales/en-us.json`：
    - 新增 key：`settings.audio-cache-limit`、`settings.audio-cache-limit-unlimited`、`settings.audio-cache-limit-updated`、`settings.audio-cache-limit-partial`、`settings.audio-cache-limit-update-failed`。
  - `[NEW]` `packages/web/test/components/SettingsCache.test.tsx`：
    - 显式 `afterEach(cleanup)`、恢复 `window.ipcRenderer`、i18n mock 同时兼容函数调用与模板标签（``t`...` ``）；
    - 覆盖 5 个场景：① Web 端（无 `ipcRenderer`）不渲染 `settings-cache`；② 桌面端正确回显初始大小与上限；③ 切换上限成功刷新大小并 `toast.success`；④ `pruneComplete: false` 保留新选中值并提示部分未清理；⑤ IPC 失败回滚原选项 + 快速连续切换响应乱序不覆盖最新结果。

---

## 3. R3PLAYX 红线检查清单

| 红线项 | 适用范围 | 具体约束 |
|---|---|---|
| **安全路径收敛（自动 LRU）** | `audioCacheEviction.ts` / `prune` | 仅限 `audio_cache` 直接普通文件（`dirent.isFile()`，不跟符号链接），所有自动淘汰删除前必须通过 `resolveCacheAudioPath` 白名单校验，绝不删 `*.download` 或目录外文件 |
| **安全路径收敛（显式 Clear）** | `cache.clearAudioCache` | 允许清理 `audio_cache` 直接普通子项（含临时 `.download`），与写入串行，不跟随目录/符号链接，不越出 `audio_cache` 目录 |
| **IPC 三处同步** | `packages/shared/IpcChannels.ts` | `IpcChannels` 枚举、`IpcChannelsParams`、`IpcChannelsReturns` 同步新增 `GetAudioCacheLimit`、`SetAudioCacheLimit` |
| **`interface.d.ts` 禁 `export`** | 全局 | 本次不修改 `packages/shared/interface.d.ts` |
| **Desktop / Server 路由** | 全局 | 本次不改 `netease/*` 或 `apple-music/*` 外部 DTO，server 端按桌面优先原则保持不变 |
| **Tailwind v4 `@theme`** | `General.tsx` | 复用 `Settings/Controls.tsx` 既有组件，不引入未定义色阶 |
| **零新增 Lint / Type 错误** | 三端 | 三端 `test:types` 保持 0 error；`pnpm lint` 记录输出并核对改动文件相对 HEAD 零新增错误 |

---

## 4. 硬门禁与验收标准

### 自动化门禁命令（Reviewer 必须亲自执行并附原始汇总）
```powershell
pnpm --filter web exec vitest run
pnpm --filter desktop exec vitest run
pnpm --filter server test
pnpm --filter web test:types
pnpm --filter desktop test:types
pnpm --filter server exec tsc --noEmit
pnpm --filter desktop build
pnpm build:web
pnpm lint   # 核对改动文件相对 HEAD 零新增错误（不越界修历史债）
```

### 逐条可观测验收标准
1. **桌面设置持久化与三路校验**：设置 → 通用 → 缓存展示「音频缓存上限」，默认「不限制」，切 `512 MB` 重启保持；手工向配置写入非法值时 `Get`/`prune` 安全回落 `null`。
2. **调低上限立即裁剪与失败不矛盾**：超限时调低上限，可删除的白名单缓存按「孤儿优先 → `queriedAt ASC`」裁剪并同步删除对应 DB 行，页面更新为重算后的目录大小；若某文件被占用导致 `EBUSY/EPERM`，设置仍保存、该文件 DB 行保留、界面显示部分清理警告。
3. **新缓存入库与活动播放保护**：`setAudio` 落盘后自动裁剪不删自身且不影响上传 200；正在流式读取的缓存文件受 `activeAudioReads` 保护不被淘汰；同 `id` 多物理文件时仅刷新/清理被命中的物理文件行。
4. **并发线性化**：`setAudio`、`SetAudioCacheLimit`、`ClearAudioCache` 并发触发不产生脏行或 Clear 后旧写入回魂；前端快速连续切换不发生旧响应覆盖新选中值。
5. **Web 端与下载目录隔离**：无 `ipcRenderer` 时不渲染缓存区块；任何缓存裁剪对 `userData/downloads` 与 `downloadedItems` 零影响。
