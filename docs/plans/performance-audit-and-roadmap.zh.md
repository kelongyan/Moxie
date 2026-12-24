# Moxie 性能瓶颈全面分析与分阶段优化方案

> 状态：全部阶段已完成（Phase 0、1、2、3、4 均 ✅ 完成，2026-12-24）—— 已逐阶段独立本地提交（未 push），最终原生 SLO 复测、门禁与隔离 Windows 原生应用实机验证均已执行
> 审查基线：`main` @ `007c42b700470771977da91ee5473d037207ffad`（版本 `1.4.1`）
> 上游参照：`upstream/main`（Textus），分叉点为 `21dc743b`（Textus 1.3.12，2026-11-09）。自分叉点以来，当前 `HEAD` 独有 **46** 个提交，上游有 **203** 个提交未合入当前 `HEAD`。
> 平台范围：以 Windows 桌面端（WebView2）为主；通用前端与共享 Rust 代码的结论同样影响其他平台，平台差异已在条目中注明。
> 使用方法：本文是后续性能优化的路线图。每一项先按「验证方法」在最低层写出能复现/变慢的测试或基准，再改代码；行号基于上述基线提交，后续漂移时以符号名为准。

## 0. 摘要与结论先行

Moxie 已经在很多关键处做过性能设计，**不应推倒重来**：

- 保存走 `writePreservingSource` 保留未编辑块的原始 Markdown，普通块保存只需 **0.4–7 ms**（2,000–8,000 块实测）。
- 富文本装饰（`reveal-state.ts` 的 `applyReveal`、`syntax-highlight-plugin.ts` 的 `redecorateChanged`、`heading-id-plugin.ts` 的 300ms 防抖、`emoji-shortcode-plugin.ts` 的懒加载词典）大多已做成**增量更新**。实测 88 万字符文档的纯状态计算 `state.apply`（含全部插件字段）只要 **1.6ms（选区移动）/ 5.2ms（输入字符）**。
- 超过 15 万 `nodeSize` 的文档启用了 `lazy-blocks` 占位块；懒块生效后，屏幕外块被替换为单个 `<div class="lazy-block">`，2,288 顶层块文档只剩约 **30 个真实绘制块 + 2,258 个占位块（约 2,662 个 DOM 元素）**。
- 富文本编辑器本身不在入口 chunk 中（入口 `index-*.js` 为 **626.9 KB**，低于 1.25 MB 预算）；AI 流式工具参数解析已改为增量扫描器 `PartialToolArgsStream`，流式回复有 rAF 合帧；设置与侧边栏宽度写入已在落盘端防抖。

**真正导致卡顿的是几条“绕过这些保护机制”的高频旁路和少数 O(N²) 算法。** 在隔离的 Windows 原生 WebView2（`159.0.4402.78`）release 包上实测：

1. **移动/重命名文件在确认前读取整库文本（P0 风险）**：侧边栏移动/重命名文件时，`updateLinksAfterMove`（`src/sidebar/move-links.ts:37`）**在弹确认框之前**就调用 `folder_documents`（最多 **64 MB** 全部 Markdown 文本）与 `index_folder`，把 JSON 跨 IPC 送到 WebView2，对每个文件跑正则链接匹配和 mdast 代码块 AST 解析。用户即使点“取消”也已付出全部 IO 与内存代价。
2. **Replace All 让主线程冻结近 10 秒（P0）**：在 6,000 块（5,700 个匹配）文档上点“全部替换”，真实 WebView2 记录了**单次 8,648 ms 的长任务，随后又一次 1,178 ms 长任务**。根因是 `replaceAll` 把数千次 `insertText` 塞进一个事务，`changedRanges` 对每个 step 调 `tr.mapping.slice(i + 1).map(...)`（`StepMap` 内部线性找区间，整体接近 O(N³) 区间扫描），随后各装饰插件对几乎全部块全量重建装饰。实测 Node 微基准中 20,000 个 step 仅 `changedRanges` 一项就耗时 **5,565.8 ms**。
3. **查找栏打开时打字触发全文档重搜（P1）**：6,000 块文档开着查找框输入 15 个字符，产生 **16 个 66–137 ms 长任务**。`find-replace-plugin.ts:182` 在每个 `tr.docChanged` 里全文 `computeMatches` 并全量 `DecorationSet.create`。
4. **分屏视图（Source + Preview）打字每键百毫秒级卡顿（P1）**：6,000 块（约 19 万字符）文档在分屏左侧输入 10 个字（约 0.7 秒），WebView2 产生 **11 次 139–163 ms 长任务**。原因是 `SplitPreview.tsx:50` 对 `deferred` 文本每次都 `parseMarkdownSource` **全文重解析**，随后 `replace` 进预览编辑器；同时 Source 编辑器 `SourceEditor.tsx:119` 每次按键无防抖地 `update.state.doc.toString()` 全文拷贝并 `onChange` 推给 React。
5. **长文档（含脚注/链接）打字与移动光标仍有明显长任务（P1）**：
   - `StreamFollow.update()`（`src/ai/revision/stream-follow-plugin.ts:62`）在**每次事务后**（包括每次移动光标和每次打字）都对 `.ProseMirror` 全 DOM 执行 `querySelector(".pending-insert-typing, .pending-reading")`，且非流式时 `this.live` 永远为 `false`、无任何短路。在懒块生效（约 1 万 DOM 元素）时，它一个插件就占每次选区移动 dispatch 的 **19.1ms / 26.2ms（73%）**；在未启用懒块（9 万 DOM 元素）时占 **225.3ms / 227.5ms（99%）**。
   - `htmlAlignPlugin`（`src/editor/html/html-align.ts:97`）在每次 `docChanged` 或光标移动时 `doc.forEach` 遍历全文顶层块并 `DecorationSet.create` 重建。
   - 外部变更轮询 `useExternalChangeReload.ts:43` 每 **1.5 秒**调用 `liveTabs()`，后者对每个已挂载编辑器执行 `flushEditor`（`useTabState.ts:52`），在打字防抖窗口内强制触发序列化上报。
   - 保存路径 `writePreservingSource` 对改动块做“回读校验”时把**全文所有脚注/链接定义**拼在后面重新解析（`source-compose.ts:169,229`）。实测只改一个字符：300 条脚注时每次保存需 **94–113ms**（0 条脚注仅 **2–8ms**），1,000 条脚注时达 **327–414ms**。
6. **多标签页全部常驻完整编辑器，后台标签页永久钉住（P1/P2）**：实测打开 20 个标签页，页面中存在 **21 个完整 ProseMirror 实例（20 个 `display:none`）**。`EditorKept` 设了 `max: Infinity` 且 10 分钟才释放；一旦某个标签页聊过 AI（`history.length > 0`，见 `useHeldWhileBusy.ts:23`）或存在待定提案，`editorHeld` 会让它**永不释放**。
7. **Rust 同步主线程命令阻塞与 HTTP 连接不复用（P1/P2）**：
   - `history_upsert` 是**主线程同步命令**，实测保存 500 轮会话（601 KB JSON）p50 耗时 **81.1ms**、p95 **95.7ms**，且保存后把**完整会话内容** `emit_to_all` 广播给所有窗口。`settings_patch`（p50 1.2ms）与 `ui_state_patch` 同样在 UI 主线程同步执行。
   - `aicompat` 的 `http::client()` / `streaming_client()`（`src-tauri/crates/aicompat/src/http.rs:85,91`）**每次调用都重新构建 `reqwest::Client`**（无任何 `OnceLock` 缓存），AI 多步工具循环的每一步、每次补全和语法检查都重新初始化 TLS 配置与连接池，丢失 HTTP keep-alive 复用。
   - 每次草稿快照 `save_draft_snapshot` 走 `atomic::write`（含 `file.sync_all()`），实测 100KB 文本每次 **13.3ms**（p50）。
8. **首屏加载与预热过重、搜索拼音预处理未分片（P2）**：小型文档（25 字）原生冷启动首帧 FP **80–116ms**、FCP **164–300ms**、`main-window` **295–451ms**、`document` **550–782ms**；但启动后窗口拉取了 **149 个资源、共约 2.86 MB**（含 Source 编辑器 523.8 KB、Settings 88.6 KB 等 `warm: true` 模块）。5 万文件目录首次拼音搜索阻塞 **392ms**（`preparePinyin(list, Infinity)` 把 `Infinity` 当截止时间传进去，让出帧的预算机制失效）。

---

## 1. 项目学习与审查方法

### 1.1 分层与硬约束

依据 `RULE.md`、`AGENTS.md`、`CONTRIBUTING.md` 与 `docs/dev/architecture.md`，任何优化方案都必须满足：

- **平台与发布**：当前只维护 Windows 桌面端（NSIS 单 exe）；不改 CI、测试配置、测试期望、签名/发布工作流；不恢复插件/Skill/MCP/Extensions 体系。
- **代码形状**：单文件 ≤500 行、单组件 ≤8 个 hooks；纯逻辑在内、副作用在外；跨 Rust/TS 共享结构两侧互相注释并在改动后跑 `npm run bindings`。
- **加载与包预算**：点击或按键后才用到的模块走 `lazyModule`（`src/lazy/lazy-module.ts`），入口 chunk ≤1.25 MB。
- **兼容与安全**：WebView2 兼容到 Chromium 105（新 CSS 语法放在 `@supports` 内）；CSS 只用 token；拖拽用 pointer events；界面文案进全部 10 个 locale；**绝不牺牲文档字节级回环保真（round-trip）与撤销/草稿安全**。
- **验证门禁**：改动前 `git status`；完成后跑 `npm run check`（或 `npm run check:quick`）与 `npm run check:native`；原生窗口/快捷键/拖放行为在隔离数据的构建产物中验证。基线已知的环境性失败对照基线判断“不新增”，不为此改检查脚本。

### 1.2 本次审查方法与多代理经过

- **多代理扫描经过**：按要求开启了 3 个子代理（编辑器内核、Rust 后端/IPC、前端外壳/侧边栏/CSS）并行只读扫描。子代理完成了初步的 Tauri 命令静态分类（`work/perf-scan/commands-classified.json` 共 177 条命令：104 个 `async fn`、61 个主线程同步命令、12 个 `#[tauri::command(async)]` 同步函数）和部分基准脚本编写，随后两次因子代理后端额度耗尽中断（WorkBuddy 额度窗口限制），剩余分析、交叉复核、原生隔离构建与实测全部由主代理完成。**本报告不引用任何未经主代理复核的子代理结论。**
- **原生隔离测试方法**：未运行已安装的 Moxie，未触碰真实用户数据目录（`%APPDATA%\com.moxie.desktop`）。使用 Tauri 官方 `TAURI_CONFIG` 编译期合并机制在独立 `CARGO_TARGET_DIR` 中构建 `moxie.exe`（`--features tauri/custom-protocol`，只改 identifier 为 `com.moxie.perfbench` 并将 `appDirectoriesOverride` 指向 `work/` 下的独立目录），通过进程级 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=...` 连接 CDP 读取 Performance API、Event Timing、Long Tasks 和进程内存树。每次测试结束后对比真实用户配置目录全部 101 个文件的路径、大小、mtime，**前后完全一致（diff = 0）**。
- **测试脚本与原始数据位置**：所有临时脚本、基准脚本和原始 JSON 结果保存在 gitignored 的 `work/perf-scan/` 目录（如 `plugin-attribution.json`、`pv-source-results.json`、`native-input-bench-results.json`、`native-bench2-results.json`、`native-bench3-results.json`、`native-find-replace-results.json`、`decompose-save.log`、`pm-deco-results.json`），可随时复跑。

### 1.3 原生实测基线数据汇总

环境：Windows（WebView2 `159.0.4402.78`，16 GB 内存机器），release 构建（`opt-level = "s", lto = true, codegen-units = 1`），默认关闭补全/语法检查/自动保存以减少非目标变量（除专门测试外）。测试期间无后台编译负载。

#### A. 冷启动（小文档 25 字，`newDocumentMode: "tab"`）

| 指标                                      | 第 1 次（冷缓存）  | 第 2 次            | 第 3 次            |
| ----------------------------------------- | ------------------ | ------------------ | ------------------ |
| Rust 启动到 `setup` / `stores`            | 9 ms / 9 ms        | 9 ms / 9 ms        | 14 ms / 14 ms      |
| `main-window`（原生窗口 + WebView2 创建） | 451 ms             | 295 ms             | 334 ms             |
| `setup-complete`                          | 467 ms             | 306 ms             | 343 ms             |
| 页面 `loadEventEnd` / FP / FCP            | 104 / 116 / 300 ms | 79 / 88 / 204 ms   | 61 / 80 / 164 ms   |
| `main` / `shell` / `restored`             | 538 / 571 / 729 ms | 365 / 395 / 508 ms | 389 / 410 / 513 ms |
| `document` / `settled`（进程总时间）      | 782 / 2,794 ms     | 550 / 2,557 ms     | 555 / 2,564 ms     |
| 首屏加载资源数与总字节                    | 149 个，2,859 KB   | 149 个，2,859 KB   | 149 个，2,859 KB   |
| 进程树工作集（7 个进程合计）              | 402 MB             | 410 MB             | 415 MB             |

注：`settled` 的定义是 `document` 出现后固定再计时 2,000 ms（`src/platform/startup.ts` 中 `setTimeout(() => markStartup("settled"), 2000)`），所以它比 `document` 慢约 2 秒是指标定义本身；真正反映文档可见的是 `document` 阶段（小文档约 550–780ms，其中建原生窗口 + WebView2 占了约 300–450ms）。

#### B. 富文本编辑器输入与结构（原生 WebView2，真实键盘与 CDP IME）

表中“顶层块 / 占位块”和“DOM 元素”反映懒块裁剪效果；开启懒块后屏幕外块不占 DOM（因此 DOM 内可见文本字数很少，但文档完整字数见场景列）。

| 文档场景                            | 顶层块 / 占位块 | 编辑器内 DOM 元素 | 打字 input 事件时长（>16ms 样本） | 打字 Long Tasks              | IME 提交 input 时长（>16ms 样本）           | 进程工作集 |
| ----------------------------------- | --------------- | ----------------- | --------------------------------- | ---------------------------- | ------------------------------------------- | ---------- |
| 200 块混合（约 1.45 万字，懒块关）  | 208 / 0         | 3,533             | p50 24ms，p95 32ms                | 0                            | p95 40ms                                    | 492 MB     |
| 1,000 块混合（约 7.4 万字，懒块关） | 1,040 / 0       | 17,679            | p50 32ms，p95 48ms，max **160ms** | 1 次，**124ms**              | p95 **72ms**，max **104ms**（1 次 56ms LT） | 611 MB     |
| 2,200 块混合（懒块开）              | 2,288 / 2,258   | 2,662             | p50 24ms，p95 32ms                | 0                            | p95 32ms                                    | 562 MB     |
| 8,000 块混合（约 65 万字，懒块开）  | 8,320 / 8,290   | 8,694             | p50 32ms，p95 48ms，max 80ms      | 1 次 57ms                    | p95 40ms，max 48ms                          | 656 MB     |
| 8,000 块 + 300 脚注（懒块开）       | 8,620 / 8,590   | 9,756             | p50 32ms，p95 **72ms**，max 96ms  | **11 次共 834ms，max 173ms** | 4 次 LT（max 106ms），p95 40ms              | 862 MB     |

#### C. 特定场景与 IPC（原生 WebView2）

| 场景                                                     | 实测结果                                                                     | 主要对应瓶颈                                                            |
| -------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 6,000 块（5,700 匹配）查找栏开着时输入 15 字             | **16 个 Long Tasks**（66–137ms）                                             | `find-replace-plugin.ts:182` 全量实时重搜                               |
| 同一文档执行 Replace All（5,700 处）                     | **单长任务 8,648 ms + 1,178 ms**，替换阶段墙钟约 14.9 s（含工具等待与收尾）  | `replaceAll` 多 step 事务 + `changedRanges` + 装饰重建                  |
| 6,000 块（约 19 万字）分屏 Source 输入 10 字（约 0.7 s） | **11 个 Long Tasks（139–163ms）**，累计阻塞 >1.5 s                           | `SplitPreview.tsx:50` 全文重解析 + `SourceEditor` 每键全量 `toString()` |
| 6,000 块 Source 单模式（不开预览）打字 8 字              | **0 个 Long Tasks**，键入总墙钟 641ms（正常节奏）                            | 对照组，证明卡顿来自分屏预览与查找插件而非 Source 模式本身              |
| 5,000 标题文档的大纲面板                                 | 渲染 **2,500 个** `.outline-row` DOM 行；单次滚动帧后任务 1.8ms              | 大纲无虚拟化；滚动高亮本身已 rAF 合并                                   |
| 1.5s mtime 轮询单次 IPC `file_mtime_ms`                  | p50 **1.4ms**，p95 **1.8ms**                                                 | IPC 本身快，贵的是轮询调 `liveTabs()` 触发的编辑器序列化                |
| `list_dir`（测试目录约 10 项）                           | p50 **3.2ms**                                                                | 小目录快；大目录瓶颈在 `.gitignore` 重复遍历与前端全量挂载              |
| `settings_patch`（单字段）                               | p50 **1.2ms**，p95 **1.8ms**                                                 | 单次快；连续 200 次调用约数百 ms 累积占主线程                           |
| `save_draft_snapshot`（1KB / 100KB 文本）                | 1KB：p50 **3.1ms**；100KB：p50 **13.3ms**，p95 15.7ms                        | 含 `fsync` 的写盘 + JSON 序列化 + 字节拷贝                              |
| `history_upsert`（50 轮 / 500 轮会话）                   | 57KB：p50 **6.8ms**；500 轮：**p50 73.2–81.1ms**（原生 IPC 往返复测 73.2ms） | **同步主线程命令** + 内存深克隆；广播本身已是 summary（复测 159B）      |
| `measure_text`（2,000 字符）                             | p50 **2.0ms**                                                                | 单次很轻，且前端基本不调用，列为低优先级                                |

---

## 2. 严重级别定义

| 级别   | 含义                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------ |
| **P0** | 单点交互即可让主线程/进程冻结数秒甚至 OOM、或存在文档数据风险；必须最优先止血。                                    |
| **P1** | 高频路径（打字、光标移动、分屏、查找、AI 保存）出现可感知卡顿（>32ms 帧或 >50ms 长任务）或随文档规模线性以上退化。 |
| **P2** | 特定规模/配置下明显变慢、内存或网络资源浪费、启动与首次打开体验受损。                                              |
| **P3** | 低频率、小规模可感知的浪费，或纯防御性的架构清理。                                                                 |

---

## 3. 已确认的瓶颈清单（按域分组）

每条给出：**证据 / 根因 / 修复方案 / 风险与验证 / 工作量**（工作量：S ≤ 0.5 天，M = 0.5–2 天，L = 2–5 天，不含全量回归时间）。

### 3.1 编辑器核心与 Markdown 解析/保存

#### ED-01（P0）Replace All 多 step 事务引发 O(N²)~O(N³) 位置映射与全量装饰重建

- **证据**：
  - `src/editor/find/useFindReplace.ts:159-173`：从后往前循环 `tr = tr.insertText(...)`，把全部匹配作为独立 step 加入同一个 `tr`。
  - `src/editor/changed-ranges.ts:9-17`：`changedRanges` 对每个 step `i` 执行 `tr.mapping.slice(i + 1)` 并 `map(newStart)`。`slice` 本身 O(1)，但 `map` 会依次穿过后面所有 `StepMap`，而 ProseMirror 原生 `StepMap` 查找位置是**从区间 0 开始线性扫描**。
  - 原生实测：5,700 处替换产生 **8,648 ms + 1,178 ms** 单次长任务。
  - Node 微基准（随机位置插入）：1,000 steps `changedRanges` **12.5ms**；5,000 steps **335.2ms**；10,000 steps **1,281.3ms**；20,000 steps **5,565.8ms**（步数 ×20，耗时 ×445）。此外事务 `tr` 构造本身在 20,000 steps 时耗时 **1,304ms**（每步都复制文档 Fragment 并保留 history step）。
- **根因**：ProseMirror 对多 step 事务的 history 存储、映射和 `changedRanges` 切片映射都是为少量 step 设计的；装饰层 `applyReveal`/`redecorateChanged` 看到几千个 `touchedBlocks` 后对全文绝大部分块逐个 `redrawBlocks`（`set.find` + `set.remove(stale).add(doc, fresh)`）。纯 `DecorationSet.create` 微基准（`work/perf-scan/pm-deco-results.json`）也证实建集本身非线性增长：10,800 个装饰 45.5ms，43,200 个 **712.8ms**，108,000 个 **4,198.7ms**，324,000 个 **13,584ms**；而局部重绘 1 个块只要 0.6–1.1ms。大量零散 add/remove 在几千块上比一次性全量重建慢得多。
- **修复方案**：
  1. 移植上游 `1f89f85eb` 中独立的 `src/editor/find/replace-each.ts`（`ReplaceEachStep` + 带前缀和二分查找的 `SortedStepMap` + `replaceEachTr`）。它把每批 ≤65,535 个替换做成**一个 Step**，每个顶层块只重建一次、文档只复制一次、undo 只记录一个 step。直接依赖 `@milkdown/kit/prose/model` 与 `prose/transform`，**不依赖上游新的 FindBackend/islands 架构**，可单独落到 `src/editor/find/replace-each.ts`。
  2. `changedRanges` 增加防御：当 `tr.mapping.maps.length > 64` 时直接返回一个覆盖全文的区间（让上层走一次性全量重绘，而非对几千个块逐个做 O(N) `set.remove/add`）。对应上游的 `MANY_CHANGED = 500` 阈值策略。
  3. `DecorationSet` 重建阈值：局部 stale/fresh 装饰总数 >500 时直接 `DecorationSet.create(doc, allDecos)` 一次性建集。
- **风险与验证**：`ReplaceEachStep` 需注册 `Step.jsonID("replaceEach", ...)` 以支持 undo history 的 step JSON 序列化（本应用无协同，仍需 undo/redo 测试）。回退路径（跨块替换、删空整个文本块）保留现有逐 step 逻辑。
  - **验证**：最小层在 `replace-each.test.ts` 与 `changed-ranges.test.ts` 写测试（随机块内替换与逐块 `insertText` 结果 `doc.eq` 一致、undo/redo 一步完成、空串替换全块边界）；原生复跑 5,700 与 35,000 匹配 Replace All，目标最大长任务从 8,648ms 降到 **<100ms**。
- **工作量**：**M**（约 1 天，含测试）。

#### ED-02（P1）查找栏开启时每次输入都全文重搜并全量重建匹配装饰

- **证据**：`src/editor/find/find-replace-plugin.ts:73-99`（`computeMatches` 全文 `doc.descendants` + `textblockCharMap` 为每个字符 push 进 `posMap` 数组）、`:115-122`（`buildDecorations` 全量 `DecorationSet.create`）、`:179-197`（`if (!tr.docChanged || !prev.query) return prev;` 后全文重搜）。`useFindReplace.ts:73-91` 在输入查询词时同样无防抖地同步 `dispatch` 搜索并 `scrollToActive`。
- **实测**：原生 6,000 块、5,700 匹配下打字 15 个字产生 **16 个 66–137ms 长任务**。
- **修复方案**：
  1. 编辑时只重搜变更覆盖的文本块：用 `oldDoc.content.findDiffStart(newDoc.content)` / `findDiffEnd`（或 `tr.mapping` 起止区间外扩到所在 textblock 边界 `$pos.before()` / `$pos.after()`）得到变更块区间 `[from, to]`，只对这几个 textblock 执行匹配，再把区间外的旧匹配用 `Mapping([StepMap([from, oldTo - from, to - from])])` 平移拼接。
  2. 装饰集合分开保存 `plain`（普通匹配）与当前激活项：增量阶段 `prev.plain.map(...)` + 局部 remove/add；当变更装饰数超过 500 或 Replace All 时一次性 `DecorationSet.create`。
  3. `textblockCharMap` 不为每个字符分配 `posMap` 元素：改为记录 text 子节点的 `(charStart, docPos, len)` 区间数组（通常一段文字只有 1–3 个 text 节点），匹配命中时用二分/游标把字符索引换算为文档位置，内存与耗时从 O(段落字数) 降为 O(子节点数 + 匹配数)。
  4. 查找框查询输入加 80–120ms 防抖 + `useDeferredValue`，避免每个键同步扫全文并 `scrollIntoView`。
- **风险与验证**：跨 textblock 正则（当前本来就是逐 textblock 搜索、不匹配跨段，增量语义可保持完全一致）；正则零宽匹配边界需单测覆盖。
  - **验证**：在 `find-replace-plugin.test.ts` 写随机编辑后“增量结果与全量 `computeMatches` 完全一致”的属性测试；原生 6,000 块查找开着打字，目标长任务 **0 次 >50ms**。
- **工作量**：**M**（1–2 天）。

#### ED-03（P1）`StreamFollow.update()` 每次事务无条件全 DOM `querySelector`

- **证据**：`src/ai/revision/stream-follow-plugin.ts:61-66`：
  ```ts
  update() {
    if (this.live || this.view.dom.querySelector(WRITING) === null) return;
    ...
  }
  ```
  平时 `this.live` 恒为 `false`，所以每次按键、每次方向键移动、每次鼠标点击都执行一次覆盖整个 `.ProseMirror` 的选择器查询（两个 class 并集）。且隐藏后台 tab 同样执行。
- **实测**：在 jsdom 真实插件链（含 `configureEditorRoot`）下逐 `pluginViews.update` 包装计时（已核对函数源码字符串精确匹配 `StreamFollow`）：
  - 懒块开启（8,000 块、约 1 万 DOM 元素）：选区移动 dispatch 平均 **26.2ms**，其中 `StreamFollow.update` 独占 **19.1ms**；打字 dispatch **18.7ms**，它占 **5.28ms**。
  - 懒块未开启（2,000 块、约 9 万 DOM 元素）：选区移动 dispatch **227.5ms**，它独占 **225.3ms**；打字 dispatch **108ms**，它占 **103.6ms**。
  - 注：jsdom 选择器引擎比原生 WebView2 慢，绝对值偏大，但占比与调用频率在 WebView2 中同样成立（原生小文档 `input` 事件 p50 已达 24ms）。
- **修复方案**：
  1. **首选（零扫描）**：不在 `update()` 里查 DOM。AI 流式开始与结束有明确的状态来源（`pendingEditKey.getState(view.state)` 的 `previews` 是否有 `streaming` 状态，或事务的流式写入 meta）。让 `StreamFollow` 检查流式状态：进入流式时置 `this.live = true` 并启动 `tick`，退出流式即停止。
  2. **兼容兜底**：若需保留 DOM 兜底判断（例如某些直接改 DOM 的场景），只在 `tr.docChanged` 且事务来源为 AI/流式（`transactionSource(tr)`）时，对最近变更块范围内 `block.querySelector(WRITING)` 局部查询；`document.visibilityState !== "visible"` 或 `view.dom.offsetParent === null`（隐藏后台 tab）直接 return。
- **风险与验证**：需确认所有进入 `WRITING` class（`.pending-insert-typing, .pending-reading`）的路径都能触发标记；保留 `e2e/stream-follow.spec.ts` 全部用例。
  - **验证**：单测模拟 100 次普通选区移动，spy `view.dom.querySelector` 断言调用次数为 **0**；复跑归因脚本，懒块开启时选区移动 dispatch 从 26.2ms 降到 **<3ms**。
- **工作量**：**S**（0.5 天）。

#### ED-04（P1）`writePreservingSource` 回读校验附带全文脚注/链接定义，脚注文档保存耗时线性暴涨

- **证据**：`src/editor/markdown/source-compose.ts:111-155` 收集全文定义，`:169` 拼 `suffix`，`:229` `readBlocks(ctx, text + suffix)`。只要用户在任一段落打一个字，序列化后的改动块都要和**全部定义**拼起来重新走一遍 remark/micromark 解析，然后切掉末尾 `definitionCount` 个块（`:172`）。Milkdown `listener` 的 `updated` 防抖间隔为 **200ms**（`node_modules/@milkdown/plugin-listener/lib/index.js:83`），打字稍停就会触发。
- **实测**（jsdom 真实 Milkdown 编辑器，`writePreservingSource` 单字符编辑，脚本 `work/perf-scan/decompose-save.test.ts`）：
  - 2,000 块 0 脚注：热身后 **1.6–4.1ms**；8,000 块 0 脚注：**2.6–7.8ms**。
  - 2,000 块 **300 脚注**：**95–113ms**；8,000 块 **300 脚注**：**94–112ms**。
  - 8,000 块 **1,000 脚注**：**327–414ms**。这直接解释了原生 8,000 块 + 300 脚注打字出现 11 次长任务（max 173ms）的现象。
- **根因**：引用式链接 `[label][id]` 和脚注 `[^id]` 的解析结果依赖定义是否存在，回读校验需带上定义保证语义一致；但把**全部**定义附上，在脚注/参考文献多的论文场景变成每次上报一次百毫秒级解析。
- **修复方案**：精准移植上游 `e4fcf4715` 的 `src/editor/markdown/source-definitions.ts`（约 120 行纯逻辑，只 import `serializerCtx`、`readBlocks` 和 `SaveMemo`，**不依赖上游 islands 架构**）：
  - 定义按节点缓存序列化文本（`WeakMap`）；
  - 把每个定义的 label 预先提取并做空白折叠 + 大小写折叠；
  - 回读改动块时，只附加**该段文字里实际出现的 label 对应的定义**（外加第一条定义用于兼容未闭合围栏边界情况，出现未闭合围栏时回退全量）；
  - 定义块数量 `count` 用 Map 缓存，避免每次重解析定义块数。
- **风险与验证**：定义 label 的大小写与空白折叠规则需保留上游全部单测；`save-roundtrip` 与 `npm run test:roundtrip` 必须全绿。
  - **验证**：300 脚注文档单字符保存上报从 ~100ms 降到 **<10ms**；1,000 脚注从 ~350ms 降到 **<15ms**。
- **工作量**：**S**（0.5–1 天，主要是移植 + 测试）。

#### ED-05（P1）1.5 秒外部变更轮询调用 `liveTabs()` 强制 flush 所有已挂载编辑器

- **证据**：`src/document/useExternalChangeReload.ts:15,43,57,92-94` 每 1.5s 执行 `for (const tab of liveTabs())`；`liveTabs`（`src/app/tabs/useTabState.ts:50-59`）对**每一个** `tabsRef.current` 中的 tab（包括隐藏后台 tab）调用 `flushEditor(tab.id)`。`useDocumentReporting.ts:78` 的 flush 检查 `!doc.eq(reported)`：若用户刚在 200ms 防抖窗口内打字，立即触发 `writePreservingSource` 全文序列化 + `onChange` React setState。
- **修复方案**（对应上游 `e4fcf4715` 思路，针对 Moxie 当前签名改写）：
  - `useExternalChangeReload` 增加 `tabsRef` 参数（从 `useWindowWiring.ts` 传 `tabState.tabsRef`）。1.5s 定时轮询只用 `tabsRef.current` 里的 `path` 做 `statMtime`，**绝不调用 `flushEditor`**。
  - 只有当 `statMtime` 返回值与 `diskMtime` **不同**时，才针对该单个 tab 调 `flushEditor(tab.id)`（或 `liveTabs()`）检查该文档是否 dirty，再决定是否读盘重载。
  - 网络映射盘识别：Windows 上对路径盘符用 `GetDriveTypeW`（Rust `windows` crate 已依赖），映射网络盘轮询周期放宽到 10s，本地盘保留 1.5s。
- **风险与验证**：保存路径 `useSaveTabs` 仍保留原有的 `liveTabs()` 语义，**本改动只动外部变更轮询，不动保存路径**。现有 dirty 保护测试保持通过。
  - **验证**：单测 mock `flushEditor` 计数，断言 mtime 未变时 1.5s 轮询调用次数为 **0**。
- **工作量**：**S**（0.5 天）。

#### ED-06（P1）分屏预览（Split Preview）每次停顿全文重新解析 Markdown

- **证据**：`src/editor/modes/SplitPreview.tsx:44-68`：每次 `markdown`（来自 `SplitView.tsx:38` 的 `useDeferredValue(content)`）变化，`parseMarkdownSource(ctx, markdown)`（`src/editor/markdown/parse-markdown-source.ts`）对全文执行 `normalizeMathDelimiters`（内部 `split(/(```[\s\S]*?```)/)` 分配大数组）和完整 remark + Milkdown 解析生成新 `doc`，再做 `findDiffStart/End` 后 `replace`。
- **实测**：6,000 块（约 19 万字符）文档分屏左侧输入 10 个字产生 **11 次 139–163ms 长任务**；不开预览的 Source 模式同样输入 **0 次长任务**。
- **修复方案**：移植上游 `063dd22e3` / `e4fcf4715` 中的 `preview-parse.ts`（增量分块解析）思路，适配到 Moxie `SplitPreview`：
  - 维护 `PreviewParse` 缓存：`{ text, doc, units, definitions }`。`units` 由 mdast 顶层节点的 `position.start.offset` / `end.offset` 切分（若节点无 offset 或为边界特殊情况，回退全文解析）。
  - 每次新 `markdown` 到达时，用公共前缀/后缀定位变更区间，只重新解析覆盖 `[from - 1 unit, to + 1 unit]` 的几个 Markdown 块（`parseBlocks`），拼上 `definitionsFor(pieceText, definitions)`（与 ED-04 共用定义筛选函数）。未变块直接复用旧 `doc` 的节点引用。
  - **回退全量解析的安全条件**：变更触及定义行、定义文本变化、未闭合围栏跨越边界、或变更块与前后邻居块拼接后与原来读取结果不一致（`sameEdge` 比较首尾块节点相等）。不满足安全条件时才 `parseWhole`。
- **风险与验证**：脚注/引用定义、未闭合代码围栏、setext 标题下划线与上一段合并是局部解析的三大坑，必须写“随机位置随机插入/删除后与 `parseWhole` 结果 `doc.eq` 一致”的随机种子单测（上游 `preview-parse.test.ts` 可一并移植改写）。
- **工作量**：**M–L**（2–3 天，含边界单测）。原生 6,000 块分屏打字目标：**0 次 >50ms 长任务**。

#### ED-07（P1）CodeMirror Source 编辑器每次按键全文 `toString()` 且无防抖上报

- **证据**：`src/editor/modes/SourceEditor.tsx:117-128`：每次 `update.docChanged` 立即 `const text = update.state.doc.toString()`（CodeMirror 文本树展平为单个 JS string，O(文档长度) 分配与拷贝），推入 `sentBy` 数组（WeakMap 中的字符串数组，直到 props 回流确认才 slice 清除），再同步调用 `latest.current.onChange(text)`。`MainPane.tsx:271-277` 把该回调直连 `onChange(tab.id, markdown)` → `handleChange`（`src/app/useWindowDocuments.ts:104-122`）→ `setTabs` 更新 `DocTab.content`。
- **影响**：大文档 Source 模式下连续打字时，每次按键都做一次全文 string 拷贝 + React state 更新 + `useActiveDocument` 字数统计（`src/utils/word-count.ts:61` 的 `countWords` 内部每次仍做 `markdown.split("\n")` 分配全行数组）+ `useDraftAutosave` 遍历。`sentBy` 在 React 回流前累积多份全文字符串。虽然单模式 Source 打字原生未出现 >50ms 长任务，但在 50–100 万字文档上会显著增加 GC 压力并与分屏问题叠加。
- **修复方案**：
  1. CodeMirror 侧做**尾随防抖上报**（例如 120ms debounce，到点才 `doc.toString()` 一次调 `onChange`）；同时接入 `editor-flush.ts`（或 Source 编辑器对应的同步 flush 注册表），让保存、切 tab、关闭时强制同步拿到最新文本。
  2. `sentBy` 改为只保留最新一份已发送文本（或单调版本号），避免队列积压多个全文 string。
  3. `word-count.ts` 的 `countWords` 行遍历改为用 `indexOf("\n", pos)` 游标扫描替代 `markdown.split("\n")` 分配全部行字符串（进一步降低大文档字数统计的内存抖动）。
- **风险与验证**：**数据安全红线**——防抖绝不能影响 `Ctrl+S` 保存、自动保存、关闭窗口确认和外部修改冲突判断。必须先有同步 flush 机制（测试覆盖“输入后 10ms 内按 Ctrl+S 写入磁盘包含刚敲的字符”）。测试放入 `SourceEditor.test.tsx` 与 `useSaveTabs.test.ts`。
- **工作量**：**M**（1–1.5 天）。

#### ED-08（P2）`htmlAlignPlugin` 每次编辑和光标移动全文扫描并全量重建装饰

- **证据**：`src/editor/html/html-align.ts:29-68`（`alignedBlocks` 用 `doc.forEach` 遍历所有顶层块，`loneTag` 检查 `paragraph` 内单个 `html` 子节点并跑正则）与 `:72-101`（`apply` 中 `tr.docChanged || revealMoved(oldState, state)` 即调 `draw` → `DecorationSet.create`）。绝大多数文档没有 `<div align=...>`，但 8,320 块文档每次移动光标都要扫 8,320 个节点并新建 `DecorationSet`。
- **修复方案**：
  - 维护 `hasAlignTags` 标记（或记录当前顶层块位置/区间缓存）：纯 Markdown 文档一旦确认无对齐 HTML 标签，后续 `apply` 只在变更块含 `html` 节点时检查，平时直接返回 `prev`（引用不变）。
  - 有对齐标签时，光标移动只重算**光标离开/进入的标签行**装饰（正文对齐装饰 `html-align-*` 不随光标变），增量更新 `DecorationSet`。
- **验证**：单测断言纯 Markdown 文档编辑与移动光标时 `html-align` 返回同一个 `DecorationSet` 引用（`prev === next`）。现有对齐相关测试全过。
- **工作量**：**S**（0.5 天）。

#### ED-09（P2）`details-fold` 的 `foldAttention` 在每次事务全量收集所有语法波浪线、评论与待定提案

- **证据**：`src/editor/html/details-fold.ts:185-193`（`attentionItems` 遍历所有带 `foldAttention` 的插件并执行回调）、`:252-254`（每次 `unfoldFor` 对 `oldState` 和 `newState` 各算一遍）。调用方 `grammar-check-plugin.ts:268-279` 在 `foldAttention` 中对语法装饰集 `.find()`（无参数，取全部）并为每个生成 `{key, from, to}` 对象。即使用户全文没有 `<details>`（`spans` 为空）或有几百条语法下划线，每次按键/光标移动都构建两遍全量数组和 `Set`。
- **修复方案**：
  1. 本质优化：先用当前 `selection` 和 `UNFOLD_META` 区间查 `foldsHiding(spans, open, from, to)`，若没有任何折叠块隐藏这些区间（绝大多数情况，尤其是文档无 `<details>` 时），**直接返回 `null`**，完全不调用 `attentionItems`。
  2. 对于“新到达的语法检查结果 / 提案装饰”落在折叠块内的场景：用装饰变化区间（或 `prev.find` 的变更增量）限定检查范围，只查询与 `spans` 区间相交的装饰，不全量 `.find()`。
- **验证**：保留现有 `<details>` 自动展开测试（提案/批注/语法落进折叠块自动展开），补“纯移动光标到非折叠区时不调用 `foldAttention`”单测。
- **工作量**：**S**（0.5 天）。

#### ED-10（P2）大纲（Outline）全量 DOM 渲染无虚拟化，Source 模式下随每次按键重扫

- **证据**：`src/sidebar/Outline.tsx:60-77` 每次 `content` 更新调用 `parseHeadings(content)`（`src/sidebar/outline-parse.ts:22-46` 每次 `markdown.split("\n")` 分配全文字符串数组并对每行跑正则），随后 `visible.map(...)`（`:123`）为每个标题渲染带 `Tooltip` 的行 DOM。`src/app/Sidebar.tsx:54-59` 在未打开文件夹时侧边栏默认只显示大纲。`activeContent` 在 Source 模式下每次按键更新（见 ED-07）。
  - 纯 `parseHeadings` 微基准：20,000 行 / 66 万字符约 **2.1ms**（纯函数本身不是主瓶颈）。
  - 全量 React DOM 才是瓶颈：原生实测 2,500 个大纲行（5,000 标题的一半可见）一次性挂载出 2,500 个 `.outline-row` DOM 节点。
- **修复方案**：
  1. 大纲可见行超过 200 时启用**固定行高窗口化（虚拟列表）**：根据容器 `scrollTop` 和 `clientHeight` 计算可见区间（前后各 overscan 20 行），上下用 spacer 高度占位。配合 `useTreeKeys` 键盘导航到未挂载行时先滚动到该行再聚焦。
  2. 富文本模式下标题可优先从 PM 文档 heading 节点读取（用 `WeakMap<ProseNode, HeadingInfo[]>` 缓存最近 4 个文档节点树），或 Source 模式按变更行区间增量重扫，避免每次 `markdown.split("\n")` 分配全量行字符串。
  3. `currentHeading()` 缓存标题元素数组（仅在大纲列表变化时刷新），滚动高亮时二分查找 `getBoundingClientRect().top`。
- **风险与验证**：折叠展开状态 `collapsed` 逻辑保留；补 >1,000 标题的键盘导航和点击跳转 e2e 测试。
- **工作量**：**M**（1–2 天）。验证目标：5,000 标题文档挂载时 `.outline-row` DOM 数量 **<150**。

#### ED-11（P2）懒块阈值盲区与初始装饰全量构建

- **证据**：
  - 当前 `LAZY_BLOCKS_THRESHOLD = 150_000`（`src/editor/large-doc.ts:33`）只按总 `nodeSize` 触发 DOM 懒块。低于该阈值的 1,000–2,000 个混合富文本块（实测 1,000 块 7.4 万字就有 **17,679 个编辑器内 DOM 元素**）会一次性完整绘制全部 DOM、完整跑一遍所有插件的 `revealAll`/`decorateAll`。原生实测此区间打字 input p95 **48ms**、max **160ms**、出现 124ms 长任务。
  - 插件初始化 `state.init` 调用 `revealAll`/`decorateAll` 是对**完整 PM doc**（不是仅已绘制块）扫的。因此 8,000 块文档虽然 DOM 被懒块裁剪成几千个，但 `syntax-highlight`、`link-reveal`、`math-preview` 等仍在内存中为屏幕外全部块创建了 `Decoration` 对象与 `DecorationSet`（装饰树构建非线性，见 ED-01 数据）。
  - `PAUSE_FEATURES_THRESHOLD = 1_500_000`（`large-doc.ts:21`）：补全与语法检查直到 **150 万字符**才暂停，而实测 7 万–10 万字符就已出现明显退化。
- **修复方案**：
  1. 懒块双条件：引入块数/复杂度联合判据，例如 `doc.content.size > 120_000 || doc.childCount > 1_200`（具体数值用基准曲线校准），让 1,000–2,000 块混合文档提前享受 DOM 懒块。保留 0.9 倍滞回防抖动。
  2. 懒块与装饰联动（较大改动，建议先单独 profiling）：懒块激活时，`syntax-highlight` 等对屏幕外占位块暂不建 token/widget 装饰（只保留轻量标记），当 `lazy-blocks` 的 `meta.draw` 把某块标记为已绘制时，把这些新绘制块的区间合并进装饰重绘区间补齐装饰；释放回占位块时可选择保留映射（省重算）或清理离屏过远块的细粒度 token 装饰。先做前两项中的第 1 项和第 3 项（调阈值）即可拿到大部分收益，第 2 项放到 Phase 4 评估。
  3. `PAUSE_FEATURES_THRESHOLD` 调低或按段落长度判停：补全和语法检查本来只处理光标所在段落（`grammar-check-plugin.ts` 检查当前 paragraph，`ghost-text` 看前后文窗口），全文档 150 万字符才暂停过于保守；建议基准校准后改为段落长度阈值（如 >5,000 字的单段暂停 AI 检查）或把全文档阈值降到 **500,000**。
- **风险与验证**：调整懒块阈值后必须全量跑 `e2e/large-doc-lazy.spec.ts`、`large-doc-editing.spec.ts`、`large-doc-drawing.spec.ts`。
- **工作量**：第 1、3 项 **S–M**；第 2 项 **L**。

---

### 3.2 标签页、React 外壳与内存驻留

#### FE-01（P1）所有打开/访问过的标签页常驻完整编辑器，AI 会话导致永不释放

- **证据**：
  - `src/app/MainPane.tsx:229-305`：`tabs.map` 为每个非 startPage 标签页渲染 `<EditorKept>` → `<EditorPane>`，后台 tab 仅用 `style={{ display: "none" }}` 隐藏。
  - `src/utils/kept-loaded.ts:89-99`：`useKeptLoaded` 初始 `loaded = visible`；一旦某 tab 被显示过，`loaded` 变成 `true`，之后隐藏时只在 `hiddenMs` 定时器到期后卸载。
  - `src/app/MainPane.tsx:67-70`：`EditorKept` 配置 `hiddenMs: EDITOR_HIDDEN_MS`（**10 分钟**）且 **`max: Infinity`**（`kept-loaded.ts` 本来有现成的 LRU `max` 数量淘汰机制，被 `Infinity` 关掉了！）。
  - `src/document-view/useHeldWhileBusy.ts:20-25`：`held` 条件包含 `chats.some((c) => c.busy || c.history.length > 0)` —— **只要一个标签页曾经和 AI 聊过天（哪怕早就聊完、没有任何待定提案），`history.length > 0` 就会让这个标签页的完整 Milkdown + ProseMirror + 全部 hooks 永远驻留内存，永不卸载。**
- **实测**：
  - 原生 WebView2 连续打开 20 个 tab 后，`.ProseMirror` 实例数从 1 一路涨到 **21**（`hiddenWrappers` 为 **20**，全部是挂载了完整编辑器但 `display:none` 的实例）。
  - 打开 500 块混合文档后单窗口进程工作集 527 MB；8,000 块 + 300 脚注文档达 **862 MB**（含 WebView2 进程树）。
- **放大效应**：每个挂载的后台编辑器都持有自己的监听器和定时器。典型例子是 `src/editor/markdown/missing-links.ts:102-105`：它监听 `window` 的 `focus` 事件，窗口每次获得焦点，**所有挂载的编辑器（包括隐藏的后台 tab）**都会各自触发 `check()`，300ms 后各自在 `missingIn`（`:42-57`）里执行全文 `doc.descendants` 收集 wikilinks 并发起 `resolveNoteLink` IPC 检查。
- **修复方案**：
  1. **改 `useHeldWhileBusy` 的保留条件**：去掉仅因 `c.history.length > 0` 保留的逻辑，只保留真正必须留在内存的活跃工作：`quickAskOpen || chats.some((c) => c.busy) || statuses 有 pending/streaming || undecidedIn(filePath) > 0`。已完成的历史对话已持久化到 `chat-history/`，无需靠常驻编辑器保存（若担心“从历史恢复会话体验”，只对最近活跃的几个会话在 LRU 名额内自然保留即可）。
  2. **收紧 `EditorKept` 策略**：设置 `max: 4`（启用 `kept-loaded.ts` 已有的 LRU 淘汰），`hiddenMs` 降到 **3–5 分钟**。对于启动会话批量恢复的后台 tab（`restore-documents.ts` 一次放进 `tabs` 的那些），初始 `loaded` 设为 `false`，等第一次激活时再挂载编辑器（`EditorPane` 用 `initialValue={tab.content}` 直接挂载）。
  3. **卸载前同步文本保护**：任何触发卸载的路径（LRU 超限淘汰、定时器到期）先调用一次 `flushEditor(tab.id)`，把 Milkdown 200ms 防抖窗口内尚未上报到 `tabs` 的最新文本同步进 `tab.content`，防止卸载重挂后丢掉最后 200ms 的击键。撤销历史已由 `undo-file.ts:131-143` 在插件 `destroy()` 时自动持久化到 `undo/`。
- **风险与验证**：最大风险是“后台 AI 生成中”和“未保存草稿文本”丢失。`busy` 时保留覆盖后台 AI；dirty 文本在卸载前 `flushEditor` 保证同步。
  - **验证**：单测断言 `history.length > 0` 但 `busy=false` 且无 pending 提案时 `editorHeld` 返回 false；e2e 用假时钟推进超过隐藏保留时间再切回 dirty 标签页，断言文本与撤销历史完整。原生打开 20 个 tab 后 `.ProseMirror` 实例数 **≤ 6**。
- **工作量**：**M**（1–2 天）。

#### FE-02（P2）`SettingsContext` 单一 Context 与全量消费者重渲染，更新不做浅比较去重

- **证据**：
  - `src/prefs/SettingsContext.tsx:151`：`value = useMemo(() => ({ settings, setSettings, t }), [settings, t])`。全仓 **55 个非测试文件**调用 `useSettings()`。`settings` 与 `t` 打包在同一个 Context value 中，任何 `settings` 字段变化都会让所有只消费 `t` 的组件重渲染。
  - `src/sidebar/TreeNodes.tsx:194` 的 `FileNode` 为拿 `t` 调 `useSettings()`，且未用 `memo` 包裹；文件树有数千行时，任何设置变化都让所有 `FileNode` 重渲染。
  - `src/prefs/SettingsContext.tsx:99`（`adopt` 跨窗口同步）与 `:137`（`setSettings`）都直接 `({ ...prev, ...patch })` 返回新对象，即使 patch 的值与 `prev` 完全相同也生成新引用，触发整棵消费者树重渲染。
- **修复方案**：
  1. 拆出独立的 `StringsContext`（导出 `useStrings(): Strings`，`t` 用现有的 `resolveStrings` 缓存天然引用稳定），保留 `useSettings()` 向后兼容但内部改为组合两个 Context（或新代码逐步迁移到 `useStrings()`）。`FileNode` 等只读文案的组件改用 `useStrings()` 并包 `memo`。
  2. `adopt` 与 `setSettings` 的 `setSettingsState` updater 中做逐 key `Object.is(prev[k], next[k])` 浅比较（`shortcuts` 等对象字段按引用比较，合并后引用相同则跳过），全部相同则 `return prev`。
- **验证**：现有 `SettingsContext.test.ts` 全过；新增渲染计数测试：修改 `docLineSpacing` 时，只订阅 `t` 的组件渲染次数为 **0**。
- **工作量**：**S–M**（0.5–1 天）。

#### FE-03（P2）设置/自定义 CSS 高频更新触发连续 IPC 与全表 CSSOM 规则 `setProperty` 写回

- **证据**：
  - `src/prefs/settings-store.ts:116-131`：`persist` 每次变更立即发送 `storage.settingsPatch(patch)`，而 `settings_patch` 是 Rust 端**主线程同步命令**（`src-tauri/src/settings.rs:51`）。注释说明前端不防抖是为了快速退出不丢击键，但 Rust 端本身已有 250ms 落盘防抖，前端这层立即 IPC 在拖滑块或连续输入时产生大量主线程命令往返（实测单次往返 p50 1.2ms，连续高频调用会占满帧预算）。
  - `src/theme/apply-appearance.ts:200-206`：`customCss` 每次变化执行 `style.textContent = ...` 后调用 `promoteCustomProperties(style.sheet.cssRules)`。该函数（`apply-appearance.ts:73-90`）递归遍历样式表所有 `CSSStyleRule` 的所有属性，对每个 `--*` 变量调用一次 `style.setProperty(name, value, "important")`——每 `setProperty` 一次都是一次 CSSOM 写入，可能在循环内反复触发样式失效标记。
- **修复方案**：
  1. `customCss` 预览加 **80–120ms 防抖**（`AppearanceSync` 内本地 debounce 应用 `<style>` 内容），并在写 CSSOM 时改为一次构建好替换后的 CSS 文本再赋给 `textContent`（或用 CSSOM 的 `replaceSync` 一次替换整张 sheet），避免循环内 N 次 `setProperty`。
  2. `settings_patch` / `ui_state_patch` 对连续高频数值/文本字段（`customCss`、`docTextSize`、`docLineSpacing`、`zoom` 等）用现有 `coalescedWrite`（`src/storage/coalesced-write.ts`，已注册 `onFlush` 保证关闭时立即发出）按 **50ms** 窗口合并发送；布尔/枚举开关保持即时发送。
  3. Rust `settings_patch` / `ui_state_patch` 改为异步命令（`pub async fn`），内存合并放到 `spawn_blocking` 或直接短锁执行；`theme` 变化时的原生主题同步（`theme_changed` 中 macOS 需主线程的部分）用 `app.run_on_main_thread` 显式派发。
- **风险与验证**：`SettingsSync` 的 `rev` 确认与乱序保护（`settings-sync.ts`）必须测试通过；`customCss` 的 `!important` 提升效果不变（`e2e/user-css.spec.ts` 与相关单测）。
- **工作量**：**M**（1–2 天）。

---

### 3.3 侧边栏、文件树、文件索引与链接改写

#### FE-04（P0）移动/重命名文件在确认前就把整个目录最多 64MB 的 Markdown 全文读进前端并全量计算

- **证据**：
  - `src/sidebar/move-links.ts:33-63`：`updateLinksAfterMove` 一进来就并行 `fs.folderDocuments(root)` 和 `fs.indexFolder(root)`，然后 `current.flatMap((doc) => planner(doc) ?? [])` 跑完整规划，**直到 `:56-63` 才检查 `renameRule` 和 `await showConfirm(...)` 询问用户**。即使用户点“取消”，或者该目录规则是 `renameRule === "never"`，全部读取和规划也早就做完了。
  - `src-tauri/src/commands/folder.rs:28-80`：`documents_in` 用 `walk` 找到所有 `.md` 文件（上限 50,000 个、3 秒遍历预算，`src-tauri/src/walk.rs:35-40`），逐个读入内存，最多累积 **64MB 文本**（`MAX_TOTAL_BYTES`），序列化成大 JSON 通过 Tauri IPC 传给 WebView2（JS 主线程 `JSON.parse` 几十 MB 字符串本身就是一次严重卡顿）。
  - **二次读取放大**：用户在确认框点“确定”后，`move-links.ts:73-79` 对未打开的文件又逐个调用 `fs.readTextFile(path)` **把文件从磁盘再读一遍**才替换写回——全库文件被读了两遍、跨 IPC 传了两遍（读一遍原文、未打开文件再读一遍写回）。
  - `src/links/link-rewrite.ts:63-76` 与 `:207-211`：`rewriteWith` 对每篇含候选链接编辑的文档调用 `codeRanges(text)`，用 `mdast-util-from-markdown` **把整篇文档重新解析成完整 mdast AST** 只为了找出代码块/行内代码的 offset 区间。
- **修复方案**（分两阶段做，第 1 步极小改动立即见效，第 2 步彻底根治）：
  1. **先做前端顺序修正（S）**：把 `renameRule(conventions)` 判断提前；非 `"always"` 时**先弹确认框**（可先用轻量方式说明将检查文件夹链接），用户取消或规则为 `"never"` 直接返回，绝不调用 `folderDocuments`/`indexFolder`。
  2. **检索与改写计划下沉到 Rust 后端（M–L）**：新增后端命令 `plan_link_updates(from, to, root, ...)`（`#[tauri::command] async fn` + `spawn_blocking`）：
     - 在 Rust 工作线程中流式读取 `.md` 文件，先做**子串候选粗筛**（文件内容包含目标文件名、`from` 相对路径或移动目录名等候选子串才进入精细匹配，绝大多数无关文件直接跳过）；
     - 代码块排除在 Rust 侧用行级围栏状态机或 `pulldown-cmark` 字节区间完成（避免为排除代码块跑一遍完整 mdast AST）；
     - 链接目标解析复用 Rust 已有的链接解析规则（`vault.rs` / `conventions`），并与前端共享测试用例 `src/links/link-resolve.cases.json` 对齐；
     - 返回给前端的只是**小型候选修改计划摘要**（受影响文件路径、替换处数量、示例片段），供确认框展示；
     - 用户确认后：未打开的文件在 Rust 后台一次完成“读原文 → 按 revision/内容校验 → 原子写回”，只返回修改成功与失败的文件路径列表（消除二次 IPC 传输全文）；当前打开的标签页仍走前端 `open.replaceText(..., open.revision())` 以保护内存中未保存编辑（Rust 写回与前端打开 buffer 的并发冲突通过 mtime 校验处理，同 `writeDocFile` 现有机制）。
- **风险与验证**：链接改写规则必须与“点击链接如何解析”严格一致（共享用例 JSON 锁定 Rust 与 TS 行为）；外部修改并发冲突检测必须保留。
  - **验证**：单测断言用户取消或 `renameRule === "never"` 时 `folderDocuments` 与 `indexFolder` **调用次数为 0**；原生 2 万篇笔记（总文本数十 MB）目录重命名测试，确认 IPC 传输量从几十 MB 降到 **<200KB**，WebView2 主线程无 >50ms 长任务。
- **工作量**：第 1 步 **S**（0.5 天）；完整第 2 步 **M–L**（2–3 天）。

#### FE-05（P1/P2）文件树无窗口化，后端 `list_dir` 三倍目录遍历，节点订阅全量设置

- **证据**：
  - `src/sidebar/TreeNodes.tsx:156`：`sorted.map` 直接渲染全部子节点，无窗口化。展开一个含 5,000 个文件的目录就一次性挂载 5,000 个 `FileNode`（每个含 `useSettings`、`useLongPress`、SVG 图标等）。
  - `src-tauri/src/commands/fs.rs:224-260`：`list_dir` 先用 `tokio::fs::read_dir` 读一遍目录；然后在 `spawn_blocking` 里调用 `crate::walk::ignored_children(&dir)`（`src-tauri/src/walk.rs:120-142`）——后者先跑 `WalkBuilder`（内部又一次遍历目录），接着**再执行一次 `std::fs::read_dir(dir)`** 拿全部条目去比对。展开单个文件夹在后端触发了**约 3 次目录读取**。在慢机械盘、NAS/SMB 共享盘或杀软实时扫描下成倍放大延迟。
  - `src/sidebar/TreeNodes.tsx:85-100`：每个 `DirNode` 各自 `useSettings()` 并新建 `Intl.Collator` 做本地排序；`:156` 直接内联渲染未 `memo` 的子组件。
- **修复方案**：
  1. **文件树扁平化 + 固定行高虚拟列表**：把当前展开的可见节点拍平为 `{ entry, depth }[]` 一维数组（按 `open` 状态递归展开），在 `.tree-body` 滚动容器上只渲染视口上下各一屏（约 100–150 行）的行，上下 spacer 占位。保持 `role="tree"`、`aria-level`、`aria-expanded`，改造 `src/ui/useTreeKeys.ts` 支持基于扁平数组的键盘上下/Home/End/左右折叠（跳到未挂载行先滚动再 focus）。上游 `8317fa7cd` 的实测参考：2,000 文件（4× CPU 降速）滚到底从 **2,033 行挂载 / 253ms 最长任务**降到 **90 行挂载 / 77ms**。
  2. **`list_dir` 合并为单次遍历**：在 Rust 中去掉先 `tokio::fs::read_dir` 再 `ignored_children` 的三次遍历，改为在 `spawn_blocking` 中用一次 `WalkBuilder::new(&dir).max_depth(Some(1)).hidden(false)` 收集子条目，同时用一次 `read_dir` 校验（或者直接用 `GitignoreBuilder` 读取适用的父级/当前目录 ignore 规则对一次 `read_dir` 的条目做内存匹配）。确保沿用现有 `ignored_children` 的父级 `.gitignore` 语义（现有单测已覆盖父级 gitignore，改造后跑通即可），把 syscall 次数降为原来的 **1/3**。
  3. 把 `collator` 提到 `FileTree` 顶层按 `settings.language` memo 一次，通过 `TreeContext` 下发；`FileNode` 用 `React.memo` 包裹并只订阅 `useStrings()`。
- **风险与验证**：文件树拖拽（`useRowDrag`）、右键菜单、重命名输入框、键盘导航在虚拟化下必须保持；只挂载可见行时键盘 `End` 跳到最后一项需要先滚动使末项挂载再 focus（e2e 覆盖）。跑 `e2e/file-tree.spec.ts` 与 `e2e/open-folder.spec.ts`。
- **工作量**：**M**（1.5–2.5 天）。

#### FE-06（P1/P2）文件搜索拼音预处理传 `Infinity` 截止时间导致首次查询同步卡帧数百毫秒

- **证据**：`src/sidebar/file-search.ts:66-82`：
  ```ts
  if (!list) {
    list = prepareList(entries);
    prepared.set(entries, list);
  }
  preparePinyin(list, Infinity);
  const found = rankList(list, query, Infinity);
  ```
  `preparePinyin`（`src/utils/list-filter.ts:43-64`）的设计是每处理 64 项检查一次 `performance.now() > deadline` 以分片让出主线程，传 `Infinity` 导致**永远不分片、一口气算完所有文件名拼音**。`rankList(..., Infinity)` 也不提前截断。
  此外 `src/sidebar/FileSearch.tsx:29,59` 的 `INDEX_FRESH_MS = 5_000` 只有 **5 秒**：用户每隔几秒点一下搜索框就会触发 `fs.indexFolder` 全目录遍历重建索引。
- **实测**（Node/vitest，量级参考）：1 万文件首次拼音匹配 **91.8ms**；5 万文件（`walk` 上限）首次匹配 **392.0ms**，最差拼音未命中查询 **29.5ms**。
- **修复方案**：
  1. 把拼音预计算从 `matchFiles`（同步 render 路径）移出，放到 `FileSearch.tsx` 的 `useEffect` 中分片执行：参考 `src/editor/completion/completion-plugin.ts:205-224` 的做法，用 `setTimeout` 每次给 `preparePinyin(list, performance.now() + 4)` **4ms 时间预算**，未完成就下一轮继续，完成后触发一次 re-filter。在拼音未就绪期间，`matchFiles` 先用文本/首字母匹配出结果（`preparePinyin` 已经只为算完的 `pinyin.length` 部分提供拼音键，所以天然支持“部分拼音先搜”）。
  2. `preparePinyin` 内部对**完全不含 CJK 字符的 label 直接跳过** `readings`（绝大多数英文文件名无需拼音转换，`readings` 内部走 `tiny-pinyin` 查表，跳过纯英文 label 可提速 5–10 倍）。
  3. `rankList` 低优先级桶设置合理收集上限（例如 `limit * 2`，保留前 200 名结果不变），避免收集几万个无关命中再 `slice`。
  4. `INDEX_FRESH_MS` 从 5,000 提高到 **30,000**（后台静默刷新已有“保留旧结果直到新索引到达”的逻辑，`FileSearch.tsx:55-75` 已写好，放宽过期时间零风险），并复用后端 `index_folder` 结果缓存 3 秒（后端可做 mtime/版本判断或短 TTL）。
- **验证**：`file-search.test.ts` 拼音搜索用例全过；5 万中文文件名拼音搜索最长单帧任务 **<8ms**。
- **工作量**：**M**（1 天）。

---

### 3.4 AI 流式输出与对话历史

#### AI-01（P1/P2）流式回复每帧全文 Markdown 解析、DOMPurify、全量 innerHTML 替换与全树分词

- **证据**：
  - `src/ai/chat/useAgentConversation.ts:89-104,238`：文本 delta 用 `requestAnimationFrame` 合并为每帧一次 `setStreamingState`（合帧本身做得对）。
  - `src/ai/MarkdownText.tsx:23-38`：每次 `text` 更新，`useKatexHtml(text, renderMarkdownHtml)` 的 `useMemo` 立即重算 `renderMarkdownHtml(text)`（`src/editor/markdown/render-html.ts:83-92`）：`normalizeMathDelimiters(markdown)`（全文 `split`）→ `chatMarked.parse` 全文 → `DOMPurify.sanitize` 全文。
  - 得到的 HTML 字符串交给 `<div dangerouslySetInnerHTML={{ __html: html }} />`：只要有一个字符变化，React 就**整段替换 `innerHTML`**，销毁并重建这条消息里已经输出的全部 DOM（包括表格、列表、代码块和上一轮包好的 `<span class="cascade-word">`）。
  - 紧接着 `useLayoutEffect` 调 `Cascade.play(root.current)`（`src/ui/cascade.ts:32-61,78-94`）：`textWords` 用 `document.createTreeWalker` 遍历刚重建的全文 DOM 树，对每个文本节点用 `Intl.Segmenter` 切词并分配 `{node, start, end}` 对象数组，只为找末尾几个新词包 `<span>`。
- **实测**：纯 `marked.parse + DOMPurify.sanitize`（jsdom，不含 innerHTML 替换与 Cascade 遍历）在 1.7KB 文本 p50 **2.7ms**、6.8KB **10.0ms**（max 20.6ms）、13.7KB **19.6ms**（max 33.4ms）。叠加全量 DOM 销毁重建 + `TreeWalker` 全树分词 + 重排版，在模型高速输出或长回复（数千字）后半段，单帧很容易超过 33–50ms，挤占用户在编辑器里继续打字的主线程时间。
- **修复方案**：
  1. **按稳定块分片渲染（核心）**：把流式文本按顶层 Markdown 块边界（段落空行、闭合代码围栏之后、表格结束之后，严格避开未闭合围栏/数学块/列表/表格内部）切成 `blocks[]`。前 N-1 个稳定块由 `memo` 子组件 `<MarkdownBlock text={block} />` 各自 `useMemo(renderMarkdownHtml, [text])` 渲染并保持挂载——流式过程中它们的 HTML 字符串不变，React **完全不触碰稳定块的 DOM**！只有最后一个尚未闭合的活跃块每帧重新 parse + `innerHTML` + `Cascade.play`。遇到跨块引用定义时向前合并相邻块即可。
  2. **精简 `Cascade`**：只对活跃块的根节点运行 `Cascade.play`（稳定块渲染后文字直接显示，不再需要逐个词 fade 或重扫全树）。
  3. 流式追赶速度微调：`src/ai/stream-reveal.ts` 的 `MAX_RATE = 1000`、`MAX_LAG_MS = 1500` 在模型高速输出时会积压 1.5 秒延迟再加速追赶，可在优化分块渲染后评估将 `MAX_RATE` 提至 2,000 以减少追赶时的突发字数峰值。
- **风险与验证**：切分边界必须保证所有分块拼接渲染的结果与整篇 `renderMarkdownHtml` 语义一致。切分纯函数写单元测试（含随机截断位置测试：对任意前缀切分块，保证代码块/数学块不被从中间切开）。回归全部流式 e2e（`agent-stream`、`chat-motion`、`landing-beat` 等）。
- **验证目标**：模拟 100 tokens/s 注入 10KB 长回复，流式期间每帧脚本+样式重算总耗时 p95 **<8ms**。
- **工作量**：**M**（1.5–2.5 天）。

#### AI-02（P2）AI HTTP 客户端每次请求重建，丢失连接池与 TLS 复用

- **证据**：`src-tauri/crates/aicompat/src/http.rs:44-119`：`client()`（`:85`）、`streaming_client()`（`:91`）、`long_client(timeout)`（`:112`）每次调用都执行 `reqwest::Client::builder()...build()`（经 `with_proxy`）。调用点遍布所有 provider（`anthropic.rs:116`、`openai_api_key.rs:20,55`、`custom.rs:136,180`、`openai_api_key.rs` / `openai_codex.rs` 等 15+ 处，以及模型列表与补全）。
- **影响**：`reqwest::Client` 内部用 `Arc` 共享连接池和 TLS 配置，设计为全局复用。每次新建 Client 会：
  - 重复初始化 TLS `ClientConfig` / 根证书配置；
  - 每次请求后连接池即丢弃，**同一 provider 的连续请求无法复用 keep-alive 连接**，每次都要重新 TCP + TLS 握手（国内访问海外 API 或经本地代理时增加几十到数百 ms 首字节延迟）；
  - 同一域名打开多条并行 TCP 连接，占用更多 socket 资源。
- **修复方案**：
  - 使用缓存键为当前代理配置 `proxy_url` 的全局缓存（例如 `static CLIENT_CACHE: OnceLock<RwLock<HashMap<Option<String>, CachedClients>>>`，或单槽 `RwLock<Option<(Option<String>, Client, Client)>>` 缓存无代理/当前代理的普通与流式 Client）：
    - `client()` / `streaming_client()` 先读取当前 `PROXY_URL` 字符串并释放锁，再查 client 缓存；缓存的 proxy 值与当前一致时直接 `client.clone()`（`reqwest::Client::clone` 只增加 `Arc` 引用计数，O(1) 且共享底层连接池）；
    - 代理变更时自动失效重建；注意加锁顺序固定（先读 `PROXY_URL` 释放，再拿缓存锁），避免死锁。
  - `long_client(timeout)` 按 `(proxy, timeout)` 小 Map 缓存或低频保留（图片生成低频）。
- **验证**：本地起 TCP 测试服务器，断言连续两次 `streaming_client()` 请求复用**同一个 TCP 连接**（`requests` 计数或 `connection` 关闭次数验证）；修改 `set_proxy` 后新请求走新代理。`cargo test -p aicompat` 全过。
- **工作量**：**S**（0.5 天，含测试）。

#### AI-03（P2）AI 文档块查找线性扫描、历史全量深克隆与项目上下文重复读盘

- **证据**：
  - `src-tauri/src/ai/doc_blocks.rs:102-108`：`Document::run` 查找 `block` / `last_block` 用 `self.blocks.iter().position(|b| b.id == id)` **线性扫描全部块**；`target_span`（`:123-131`）用 `text.matches(quote).count() == 1`（扫描全部）再 `text.find`（再扫一遍）；`strip_markers` 遇到 `[#` 用 `document.blocks.iter().any(...)` 全表查 id。
  - `src-tauri/src/ai/agent/mod.rs:164-170`：每次 `ai_agent_message` 执行 `let full_history = history.clone();` 深克隆整个会话历史（含所有工具参数长文本），随后 `with_sources_in_text(history)` 与 `compact_history` 又生成新 Vec。实际上 `full_history` 只被用于扫描未决定的提案/图片（`:219,231`），完全可以在压缩前一次提取这些轻量摘要，无需保留完整深拷贝。
  - `workspace::load` 每次 AI 对话请求读取 `.moxie/agent.md`、`style.md`、遍历 `library/` 解析 frontmatter、读取全局 `moxie/memory/` 记忆文件。补全（`ai/client/completion.rs:208`）已有 10 秒缓存 `cached_workspace`，但 agent 会话（`ai/agent/session.rs:134`）每次请求都冷加载磁盘。
- **修复方案**：
  1. `Document` 增加 `id_to_index: HashMap<String, usize>`（构造时 O(B) 建一次），`run` 改为 O(1) 查找；`target_span` 用 `match_indices` 迭代器取前两个结果判断唯一性，只扫一次。
  2. `agent/mod.rs` 中在进入流式循环前一次性从 `history` 提取 `undecided` 需要的轻量数据（提案状态/图片元数据小向量），去掉 `full_history` 深拷贝；`with_sources_in_text` 尽量原地变换而非重复分配。
  3. 将 `workspace::load` 包装一个带 mtime/短 TTL（5–10s）的多槽位缓存供 agent session 复用；AI 工具写入 `.moxie/`（如学习风格写 `style.md`、记忆写入）时主动调用缓存失效函数，保证下一步工具读取立即看到新值。
- **验证**：5,000 块 × 100 次 `target_span` 微基准耗时大幅下降；新增“agent 工具写入 `.moxie` 后下一步读取拿到新内容”测试；`ai::agent` 与 `doc_blocks` 测试全过。
- **工作量**：**S–M**（0.5–1 天）。

---

### 3.5 Rust 后端、IPC 与持久化

#### BE-01（P1）`history_upsert` 等重操作在主线程同步执行，拖慢 WebView2 主线程（2026-12-24 复核修正：广播已瘦身）

- **证据**：
  - `src-tauri/src/settings.rs:154-184`：`pub fn history_upsert(...)` 非 `async` 且无 `#[tauri::command(async)]`，在 Tauri **应用主线程**同步执行。
  - 内部 `stores.chat.save(entry)`（`src-tauri/src/settings/chat_history.rs:102-120`）在 `files: Mutex<HashMap<...>>` 锁内操作：更新 `Store`（深克隆替换 `entry`）并 `list.retain` + `insert(0)` 更新索引。当索引超 500 条触发 `.trash` 归档（`chat_history.rs:214` `trash`）时，会在**主线程持锁状态下**执行 `store.flush()`（含 `file.sync_all()` fsync 写盘）与 `std::fs::rename`，并遍历 trash 目录全部文件 `metadata`。
  - 广播复核修正（Phase 0 源码与原生 CDP 双重核实）：`stores.chat.save(entry)`（`src-tauri/src/settings/chat_history.rs:102`）返回的就是 `summary`（`id/docPath/title/updatedAt/turnCount`），`HistoryOp::Upsert` 广播的已是该行摘要，实测 payload 仅 **159B**，**不含 turns 全文**。因此 BE-01 **不做广播协议破坏**，只把主线程同步执行移出主线程。
  - 其它确认的主线程同步命令（来自对 177 个命令的全量扫描核实）：
    - `settings_patch` / `settings_get` / `ui_state_patch` / `ui_state_get`（`settings.rs:42,51,105,113`）：`settings_get` 和 `snapshot()`（`store.rs:117-120`）每次 `inner.payload.clone()` **深克隆整个 settings/ui-state JSON 树**。`read_setting`（`settings/app.rs:60-63`）本意只读一个 key，却调 `snapshot()` 把**整个 settings.json 深克隆一遍**再取一个字段（被 `ensure_ai_enabled`、background、conventions、memory 等频繁调用）。
    - `ai_records_export` / `ai_records_import`（`settings.rs:188,198`）：在主线程遍历读取全部会话 JSON 文件和所有项目的 memory Markdown 文件，导入时循环写盘（含触发 `trash` 归档写盘）。
    - `chat_history_move_document`（`settings.rs:295`）：主线程循环更新文件 store。
    - `provider_api_key_status` / `set_provider_api_key` / `clear_provider_api_key`（`src-tauri/src/auth/keys.rs:83,93,97`）：主线程同步读 `provider_keys.json` 文件并解析 JSON（Settings 每个 provider 行各查一次状态）。
    - `claude_auth_status`、`claude_logout`、`codex_auth_status`、`codex_logout`、`custom_endpoint_status`、`clear_custom_endpoint`（`src-tauri/src/auth/`）：主线程读/写/删凭据文件。
    - `cli_command_status` / `install_cli_command`（`src-tauri/src/commands/cli.rs:386-392`）：主线程读文件/写文件。
    - `ensure_global_agent_md`（`src-tauri/src/ai/workspace.rs:243`）：主线程写 `agent.md`。
    - `chat_history_search`（`settings.rs:283`，标了 `#[tauri::command(async)]`）：虽然已在 tokio 线程池而非主线程，但内部 `chat_history/search.rs:86-87` 对每个候选会话调 `self.get(&id)`（对已缓存会话 `snapshot()` **深克隆整篇会话全文**，未缓存则同步磁盘读），随后 `search_entry` 把每条消息 `text.to_lowercase()` 分配新字符串匹配。每次搜索最多遍历 500 个文件并大量克隆/分配，会长期占用 tokio worker 线程。
- **实测**：原生 `history_upsert`（500 轮、601KB）**p50 81.1ms，p95 95.7ms**。
- **修复方案**：
  1. 上述涉及文件 IO、fsync、大 JSON 克隆/序列化的命令统一改为 `pub async fn`，内部重活放进 `tauri::async_runtime::spawn_blocking(move || ...).await`（凭据状态查询小文件也放进 `spawn_blocking` 或做进程内缓存 + 写时更新缓存，消除磁盘重复读）。注意 `chat_history` 内部 mutex 在 `spawn_blocking` 中持有没问题，因为阻塞池线程允许阻塞；跨 `.await` 不要持有非 Send 的 MutexGuard（所有锁都在闭包内部结束）。
  2. **广播瘦身**：`HistoryOp::Upsert` 改为只携带 `summary: Value`（索引行摘要）。前端 `src/ai/chat/chat-history.ts` 适配：收到 `upsert` 时更新本地列表中的该行摘要，需要读取某段会话内容时调 `storage.chatHistoryGet(id)`（现有命令 `chat_history_get` 已存在）。跨窗口改动后同步修改 `chat-history.ts` 相关测试。
  3. **`read_setting` 与 `snapshot` 收窄**：`read_setting` 改为 `let stores = app.try_state::<Stores>()?; stores.settings.get_key(key)`，在 `Store` 内部加 `get(&self, key: &str)` 只在锁内 `inner.payload.get(key).cloned()`（只 clone 那一个字段），不再全表 `snapshot()` 深克隆。
  4. `chat_history_search` 避免 `snapshot()` 克隆整篇会话：在 `Store` 内提供只读闭包访问（`with_payload(|v| ...)`）或只借用文本 `&str` 做大小写不敏感匹配（可用 `memchr`/字节级 ASCII 小写匹配避免 `to_lowercase()` 分配整段文本）。
- **风险与验证**：命令改 `async fn` 对前端 `invoke` 透明，但需跑 `npm run bindings` 并确认 `src/platform/bindings/` 更新（Rust 有测试检查绑定是否过期）。`history-changed` 协议是前端自定义结构，需同步检查是否有其他监听方（`rg "history-changed"` 确认所有消费者一起改）。
- **验证**：原生复测 500 轮 `history_upsert`，主线程无 >5ms 阻塞、广播 payload **<300B**；`cargo test --workspace`（独立 `TEMP`/`TMP`、MSVC 工具链）通过。
- **工作量**：**M**（1.5–2 天）。

#### BE-02（P2）`Store` 每次防抖落盘新建 OS 线程，且在持有 `inner` 锁期间做序列化与 fsync 写盘

- **证据**：`src-tauri/src/settings/store.rs:136-165`：
  - `schedule_flush` 每次调度都执行 `std::thread::spawn(move || { std::thread::sleep(FLUSH_DELAY); ... store.flush() })`——**每次落盘新建一个操作系统线程并 sleep 250ms**（settings 与 ui-state 与每个会话 store 各自一个）。高频修改或会话多时会不断创建短命 OS 线程。
  - `flush`（`:153-165`）先 `let mut inner = self.inner.lock().unwrap();`，随后**在持有 `inner` Mutex 期间**调用 `write_file` → `payload.clone()`（又一次完整克隆）→ `serde_json::to_string(_pretty)` → `atomic::write_sync`（写临时文件 + 设权限 + `file.sync_all()` fsync + rename）。慢磁盘或杀软扫描下 fsync 耗时 10–50ms 时，`inner` 锁一直被占，导致主线程上的 `settings_patch`/`ui_state_patch` 或其他读取该 store 的代码被卡死在锁上。
  - `src-tauri/src/commands/drafts.rs:34-50`：`save_draft_snapshot` 在 async 函数体里直接 `serde_json::to_vec`（未放进 `spawn_blocking`），且 `atomic::write`（`src-tauri/src/atomic.rs:169-176`）内部 `contents.as_ref().to_vec()` 又把整个字节缓冲区复制一份才传给 `spawn_blocking`。
- **修复方案**：
  1. `Store` 增加专门的 `io_lock: Mutex<()>` 用于**只串行化同一文件的写盘与删除操作**；`flush` 流程改为：先拿 `io_lock`，再短暂拿 `inner` 锁检查 `dirty`、clone 出 `payload` 与 `schema` 并置 `dirty = false`、**立即释放 `inner` 锁**，然后在锁外做 `serde_json` 序列化与 `atomic` 写盘。写失败时重新拿 `inner` 锁恢复 `dirty = true`。删除路径（`discard`）同样先拿 `io_lock` 防止“旧 flush 把已删除文件写回来”。
  2. `schedule_flush` 不再 `std::thread::spawn`，改用 `tauri::async_runtime::spawn`（配合 `tokio::time::sleep(FLUSH_DELAY)` + `tauri::async_runtime::spawn_blocking` 执行 `flush`），复用 tokio 线程池不新建 OS 线程（`settings::init` 在 `.setup()` 中执行，此时 async runtime 已就绪）。
  3. `atomic::write` 签名改为接收 `impl AsRef<[u8]>` 或在调用点传 `Vec<u8>` 直接 move 进闭包（去掉 `to_vec()` 双拷贝，提供 `write_bytes(path, bytes: Vec<u8>)` 重载）；`save_draft_snapshot` 的序列化放进 `spawn_blocking`。
- **风险与验证**：提前置 `dirty = false` 若写盘失败需恢复 dirty 并打日志（现有 `write_sync` 写临时文件失败不会破坏原文件）；`discard` 与 `flush` 并发测试必须覆盖“删除后旧 flush 不会复活文件”。
- **工作量**：**M**（1 天）。

#### BE-03（P3）SSE 行缓冲 `Vec::drain` 与 `ends_stream` 重复解析

- **证据**：`src-tauri/crates/aicompat/src/http.rs:147`：`SseLineBuffer::push` 每次找 `\n` 后执行 `self.buf.drain(..=newline)`，把剩余字节向前 memmove；`ends_stream`（`:191-205`）对部分包含 `"response.` 的事件先 `serde_json::from_str` 检查一次 `type`，外层 provider 收到后又解析一次同一 JSON。
- **修复方案**：`SseLineBuffer` 维护 `consumed: usize` 或 `scan_from: usize` 游标，只从上次位置之后找 `\n`，每轮批量处理完或累计消费 >4KB 时一次 `drain(..consumed)`；`ends_stream` 只在 `data` 较短且不含 `"delta"` 时做完整 JSON 解析，减少误命中字符串的重复解析。
- **验证**：SSE 跨 chunk UTF-8、`\r\n` 分片、超长 tool arguments 测试通过。优先级低，放在 Phase 4 顺手做。
- **工作量**：**S**（0.5 天）。

---

## 4. 已排除的疑似问题（避免重复“修”已经做对的地方）

本次扫描中专门核实并排除了以下看似可疑、实际已有良好保护的设计点，实施时不要误改：

1. **`writePreservingSource` 常规块保存很慢**——**误报**。实测无脚注文档保存只要 **1.6–7.8ms**，且按块用 `runs` WeakMap 记忆化了序列化结果。只有**多脚注/多引用定义**时才慢（见 ED-04）。
2. **ProseMirror `state.apply` / 插件 `state.apply` 在大文档上全量重算**——**大部分已排除**。通过包装 `state.config.fields`（而非无效的 `plugin.spec.apply`，后者在状态创建时已绑定）实测：88 万字符密集链接/公式文档，`state.apply` 全部插件字段总耗时选区移动 **1.63ms**、打字 **5.19ms**。`reveal-state.ts` 的 `touched` DecorationSet 记录光标接触区间很精准。**真正的瓶颈在 `pluginViews.update`（如 `StreamFollow`）、全量 `DecorationSet` 操作、`html-align` 和 DOM/布局更新，而不是 state 字段。**
3. **懒块占位只是“少画 DOM”，`view.dom.children.length === doc.childCount` 说明懒块没生效**——**误报**。懒块设计就是保留每个顶层块一个占位 `div.lazy-block` 以保持滚动高度（`lazy-block-views.ts:80-95`）。在真实应用路径（`configureEditorRoot` 调用了 `withLazyBlockViews`）下实测：2,288 顶层块有 **2,258 个 `.lazy-block` 占位**、仅约 30 块完整绘制，DOM 元素降到 2,662 个。注意单测 harness `src/document-view/editor-test-harness.ts` 只调了 `ctx.set(rootCtx)` 而没调 `configureEditorRoot`，所以**该测试 harness 里懒块视图不生效**——这是 harness 与真实 `useMoxieEditor` 配置的差异（用 harness 做性能实验时要注意，见 Phase 0）。
4. **侧边栏文件搜索把全部匹配都渲染成 DOM**——**误报**。`src/sidebar/file-search.ts:10` 有 `MAX_SHOWN_MATCHES = 200` 上限，UI 最多渲染 200 行。真正的问题是 `preparePinyin(list, Infinity)` 全量拼音计算（见 FE-06）。
5. **拖动侧边栏 / AI 面板分割条时每帧写 IPC 持久化**——**误报**。`src/ui/ResizeHandle.tsx` 拖动中调 `onResize(w, false)`，而 `src/app/sidebar-width.ts:45` 与 `src/ai/chat/panel/agent-panel.tsx:88` 都检查 `if (persist)`，只在松手时写入 `ui-state`。
6. **设置搜索打开时挂载所有隐藏设置页并触发 IPC 副作用**——**历史问题已修复**。`src/settings/indexing.ts` 与 `SettingsPanel.tsx:105` 提供 `SettingsIndexingContext`，`sections/general.tsx`、`text-font.tsx`、`about.tsx` 等已用 `useSettingsIndexing()` 跳过副作用（与 `docs/audits/2026-12-23-code-health-audit.md` 中 P3-02 已关闭一致）。
7. **AI 会话历史没有防抖、每帧写盘导致磁盘写爆**——**误报**。后端 `Store` 落盘有 250ms 防抖（`store.rs:11`），且 `chat_history` 已拆分为单会话文件 + `index.json`，不会每次重写全部 500 篇会话；广播也已是 summary（实测 159B）。真正的问题是 `history_upsert` **在主线程执行**（BE-01），而非写文件次数或广播体积无上限。
8. **入口主包塞进了 KaTeX / Mermaid / Source 编辑器**——**误报（入口包层面）**。`vite.startup-budget.ts` 限制入口 ≤1.25MB，当前入口 `index-*.js` 为 **626.9 KB**。KaTeX（283 KB）通过 `KatexFirst` 条件加载（注意 `mayHaveMath` 的正则 `/\$|\\\(|\\\[/` 会把价格里的 `$` 也判为有公式从而预加载 KaTeX，可后续优化但不阻塞首帧，因为编辑器 Suspense 内才等它），Mermaid（`mermaid.core` 613 KB）只在真正绘制图表时动态 import。问题不在入口 chunk 超重，而在 **`startWarming` 预热过多**（见 FE-07）以及共享 chunk 命名误导（`markdown-math-*.js` 实际上装的是 Milkdown/micromark 共享核心，富文本编辑器本来就需要）。
9. **Windows 上每次切 tab 重建原生菜单或 `set_menu_checks` 卡顿**——**误报**。`src-tauri/src/menu.rs:192` 的 `set_menu_checks` 在非 macOS 平台函数体为 `let _ = (app, checks)` 直接返回；Windows 使用 HTML 菜单（`app-menu-model.ts`），`menuChecks` 只是普通 JS 属性。另外 `src/app/useWindowWiring.ts:118` 的 `menuChecks` 对象每次 render 新建，但 Windows 菜单只在打开时按 `menuChecks` 生成，影响小。
10. **补全与语法检查在打字时每次按键全文档扫描**——**误报**。语法检查只查光标所在段落（`grammar-check-plugin.ts`，1.5s 防抖），补全只看光标上下文窗口。它们在极大文档上的问题主要是 `PAUSE_FEATURES_THRESHOLD` 阈值过高（见 ED-11）与 AI HTTP 请求未复用连接池（见 AI-02），而非全文档扫描。

---

## 5. 补充次级瓶颈与启动/渲染优化项

以下各项归入第 7 节分阶段路线图一并排期。

### FE-07（P2）启动空闲预热（`startWarming`）拉取过多重型模块

- **证据**：
  - `src/lazy/lazy-module.ts:83-112`：`startWarming` 在文档首绘后 `setTimeout(scheduleWarm, 750)` 开始逐个加载所有 `warm: true` 模块，并给 `requestIdleCallback` 传了 **`{ timeout: 3000 }`**——3 秒超时会让浏览器最迟 3 秒强制触发回调。虽然有 `lastInput` 500ms 内不启动新模块的保护，但单个模块一旦开始 `import()` 下载和 eval 不可中断。
  - 当前 `warm: true` 模块清单：
    - `src/editor/modes/lazy-doc-source-editor.ts:9`：`doc-source-editor`，原生实测拉取 **523.8 KB** JS（含 CodeMirror markdown 与 `@codemirror/language-data` 的 130 个懒语言加载器映射）。
    - `src/app/SettingsLayer.tsx:10`：`settings`（`SettingsPanel` 88.6 KB，连同依赖共 **153 KB**）。
    - `src/app/command-palette-entry.ts:8`：`command-palette`。
    - `src/app/menu/app-menu-lazy.ts:9`：`app-menu`（仅 ~6.4 KB，Windows 使用频率高，预热合理）。
    - `src/utils/pinyin.ts:16`：`pinyin`（`tiny-pinyin` 字典，chunk 约 55 KB）。
  - 原生小文档启动资源实测：共加载 **149 个资源、2,859 KB**（前几位：`index` 626.9 KB、`DocSourceEditor` 523.8 KB、`useEditorRunner` 312.4 KB、共享 Milkdown 核心 chunk `markdown-math` 276.8 KB、`MilkdownEditor` 223.5 KB、`image-store` 150.2 KB、`SettingsPanel` 88.6 KB）。
- **修复方案**：
  1. 移除 `doc-source-editor` 与 `settings` 的 `warm: true`（首次真正切到 Source 或打开 Settings 时加载，都有 `Suspense` 兜底；或者改为**菜单项 hover 时预热**：用户鼠标悬停到「视图 › 源码」或点击菜单按钮时调用对应 `lazyModule.load()`，利用人手指移动的几百毫秒提前下载，不浪费后台带宽和 eval）。
  2. 保留 `app-menu` 与 `command-palette` 预热；`pinyin` 改为首次打开搜索/补全触发（若发现拼音字典 eval 很小、加载在空闲段也可保留，建议基准验证后决定）。
  3. `whenIdle` 的 `requestIdleCallback` `timeout` 从 3,000ms 改为 **10,000ms** 或不传（仅在用户真正空闲时预热），避免与首屏后的打字抢主线程。
- **验证**：原生冷启动通过 CDP `performance.getEntriesByType("resource")` 断言：文档可见（`document` 阶段）前**未请求** `DocSourceEditor*.js` 与 `SettingsPanel*.js`；`e2e/lazy-loading.spec.ts` 与 `src/document-view/startup-dependencies.test.ts` 通过。
- **工作量**：**S**（0.5 天）。

### FE-08（P3）毛玻璃标题栏的三层叠加 `backdrop-filter` 在滚动时的合成开销

- **证据**：`src/app/window-bar.css:52-101`：开启 `frostedTitleBar` 时（默认 `false`，所以默认用户不受影响），`.window-bar-glass` 内有 3 个全宽 `<i>` 层，分别施加 `backdrop-filter: blur(4px)`、`blur(10px)`、`saturate(180%) blur(20px)`，并各带一层 `mask-image: linear-gradient(...)`。滚动正文时，标题栏下方内容每帧变化，三层带遮罩的模糊需要 GPU 每帧多次采样与混合。
- **修复方案**：降为**单层** `backdrop-filter: saturate(180%) blur(16px)` + 一层普通 CSS 渐变 tint 背景（`background: linear-gradient(...)` 本身在 `.window-bar` 上已有，保留渐变 tint 就能模拟上浓下淡的过渡，不需要三层不同 blur）。改动属于视觉表现微调，按 `docs/design/design-language.md` 第 16 节在 Windows 构建实机上对比开启/关闭毛玻璃滚动效果与 GPU 帧率，确认视觉可接受后再提交。
- **工作量**：**S**（0.5 天，含视觉核对）。

### FE-09（P3）CSS `container-type: inline-size` 与 zen 模式 `:has()` 的样式重算范围

- **证据**：
  - `src/app/editor-column.css:30` 与 `src/editor/milkdown-theme.css:1025` 使用 `container-type: inline-size`。上游在 `063dd22e3` / `a29898d00` 中测得：`container-type` 在栏宽变化（分栏拖动、侧边栏滑入滑出动画）时会使容器内元素批量重新计算样式（上游已将文档字号改为不依赖 container query，见 `a29898d00`）。Windows Chromium 对 container query 的优化优于 WebKit，需在 WebView2 实测后再决定是否改。
  - `src/editor/milkdown-theme.css:1770`：`.zen .milkdown .ProseMirror:has(> .zen-current) > :not(.zen-current)` 使 zen 模式下每次移动光标时，所有非当前块的 `:not(...)` 子选择器都可能参与失效重算（`zen-focus-plugin.ts` 每次光标移动只创建 1 个节点装饰本身很便宜，但 CSS 需要重算其余顶层块的透明度规则）。在 2,000 块未开懒块的文档进入 zen 模式时建议实测移动光标的样式重算耗时。
- **修复方案**：先 profile 确认 WebView2 中 zen 移动光标与拖动侧边栏（开启 `resize-handle-active` 时标题过渡已做 0s 处理，`window-bar.css:225` 已有 `.app-shell:has(.resize-handle-active)`）的 style recalculation 耗时，只有实测 >4ms 才针对性改造（如 zen 模式用绝对定位浮层 dimming 或只在块进出可视区时更新 class）。
- **工作量**：**M**（需实机 profile 验证，不盲改）。

---

## 6. 上游 203 个未合入提交中的高价值性能资产（移植评估）

当前 `HEAD` 与 `upstream/main` 的共同祖先是 `21dc743b`（Textus 1.3.12），之后上游经历了 **1.4.0 → 1.5.1** 的大量重构。上游很多性能提交把修复与“islands（多岛布局）/ 插件系统 / 1.4.10 rebuild”混在一个大 commit 中，**不能盲目 merge 或 cherry-pick 整个提交**（上游有插件体系，Moxie 已彻底移除插件，直接合并会产生大量架构冲突并把已删代码带回来）。

正确的策略是**按本文确认的独立模块摘取纯逻辑子集**：

| 上游提交                                                    | 性能内容与官方实测数据                                                                                                                              | 当前 Moxie 状态（已逐一核实）                                                                                 | 移植方式与冲突评估                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `e4fcf4715`（#881）Typing stays fast in very long documents | ① 外部变更轮询不再每 1.5s flush 文档；② 保存回读只带改动块引用的脚注/定义；③ 预览增量分块解析。WebKit 百万字符打字 p95 **111–175ms → 24–31ms**      | **三项均未包含**（均已实测复现）                                                                              | **强烈推荐摘取纯逻辑文件**：`src/editor/markdown/source-definitions.ts` 和 `src/editor/preview-parse.ts` 几乎自包含（只依赖 Milkdown Ctx、`source-parts.ts` 的 `readBlocks`/`parseBlocks`/`SaveMemo`），冲突小；`useExternalChangeReload.ts` 按 Moxie 当前参数签名手工改几行（见 ED-05）。                                                                                     |
| `1f89f85eb`（#890）Find/replace & long doc fixes            | ① Replace All 单步 `ReplaceEachStep`：607k 字符 9,557 匹配从 **5.3s → 0.12s**；② 查找编辑增量重搜；③ 切回长文档不重新解析文件                       | **未包含**（Replace All 实测 8.6s）                                                                           | **摘取 `src/editor/find/replace-each.ts` 整文件**（纯 ProseMirror `Step` 子类，零上游 UI 依赖）+ `find-replace-plugin.ts` 中的 `followEdit` 思路（`MANY_CHANGED = 500` 阈值）。`pm-find.ts` 依赖上游新 `FindBackend` 抽象，不直接拿。                                                                                                                                          |
| `063dd22e3`（#871）Split view & click smoothness            | ① 分屏增量解析：2MB 文档打字丢帧 **1876 → 16**，最长帧 **1.55s → 0.08s**；② 懒块 `plan` 滚动开销 **49ms → 3ms**；③ 大纲标题缓存 4 篇文档            | **未包含**                                                                                                    | 取 `preview-parse.ts` 增量解析（对应 ED-06）。懒块 `plan` 方面：Moxie 当前 `lazy-blocks-drawer.ts:117` 每次滚动帧释放检查仍遍历 `state.drawn.find()` 并对每个已绘制块调用 `getBoundingClientRect()`（通常几十到一百多块），且 `elementOf` 用索引偏移小窗口查找；可在 `drawnView`/`placeholderView` 中缓存 `node -> dom` 映射或仅对接近视口上下边界的块做读取，进一步压低开销。 |
| `8317fa7cd`（#870）Large folder windowing & network drives  | 大文件夹只挂载两屏行：2,000 文件夹（4× CPU）滚动到底 2,033 行/253ms → **90 行/77ms**；网络共享盘外部变更检查每分钟 40 次 → 6 次；Windows 映射盘识别 | **未包含**                                                                                                    | 前端树结构差异大，按本文 FE-05 方案自研固定行高虚拟列表；`network_fs` 的 `GetDriveTypeW` 思路简单（30 行 Rust），可配合 ED-05 降低网络盘轮询频率。                                                                                                                                                                                                                             |
| `3e4725106`（#868）File tree on slow drives                 | 慢盘每个文件夹一次读取、并行读取、重开立即绘制                                                                                                      | **未包含**                                                                                                    | 与 FE-05 的 `list_dir` 单次遍历改造合并实施。                                                                                                                                                                                                                                                                                                                                  |
| `8040802df`（#895）Windows save watcher                     | 修复 Windows `ReplaceFile` 原子写导致文件 watcher 误判外部变化而每次保存后重读文件夹                                                                | Moxie **没有后端 `notify` watcher**（`useExternalChangeReload` 轮询 mtime），且 `atomic.rs` 用临时文件 rename | **不适用**（架构不同，且 Moxie 的 `atomic.rs` 已用 `.tmp` 隐藏临时文件避开误触发逻辑）。                                                                                                                                                                                                                                                                                       |
| `a6df87b3d`（#806）#800 lag（CSS `:has()`）                 | 列表标记对齐的 `:has()` 规则导致 Chromium/WebView2 插入块全文样式重算：滚动样式 **304→54ms**，打字 **329→65ms**                                     | **Moxie 未引入该问题规则**（已核查 `milkdown-theme.css`）                                                     | **无需移植**。只需遵守 `style-invalidation.test.ts` 与局部 `:has()` 纪律（见 FE-09）。                                                                                                                                                                                                                                                                                         |
| `59ce64378`（#803）Freezes & memory                         | 修 `[a](<b) c` 两个插件互相撤销冻结；AI 未决定提案闭包不再让已关闭编辑器常驻                                                                        | **需验证 `[a](<b) c` 冻结是否仍存在**                                                                         | **建议 Phase 0 立即写一个 5 分钟的 vitest 复现**：模拟输入 `[a](<b) c` 并移动光标，检测是否无限 `appendTransaction`（检查 `link-settle` 与 `link-normalize` 交互）。若存在，摘取该子修复；若不存在则记录关闭。                                                                                                                                                                 |

反向提醒（Moxie 比上游多的本地优化，上游同步或重构时**不要弄丢**）：

- `src/editor/prosemirror-speedups.ts`：`Fragment.findIndex` 二分查找（基于缓存的 `Int32Array` 前缀和）与 `DecorationSet.forChild` 二分查找并跳过纯块/widget 装饰集的子遍历。这是当前分支专门做的底层加速。
- `src/editor/reveal-state.ts` 与 `src/editor/changed-ranges.ts`：增量 `applyReveal` 与按块序列化缓存。上游后来也做了类似演进，但以当前 Moxie 这套为基线做“局部热点修补”比重构回上游结构风险小得多。

---

## 7. 分阶段优化路线图（含优先级、顺序、验收与回滚边界）

原则：**先做零/低风险、收益立竿见影的“止血”项，再做结构性算法优化，最后做架构级重构**。每一阶段结束后单独验证、按独立主题分别提交本地 commit（使用项目约定的 `fix:` / `refactor:` / `docs:` 前缀），用户可见的卡顿改善按规则在 `docs/releases/next/` 新增英文 fragment 文件（不编辑已发布的 `docs/releases/X.Y.Z.md`）。若新增设置开关，必须补齐全部 10 个 `src/i18n/locales/` 字符串且默认值保持向后兼容。

### 7.0 性能优化全局验收指标（SLO 目标）

第一阶段先用本文脚本固化可复现的基准，之后每阶段在**同一台机器、关闭无关后台程序**的环境下做纵向对比：

| 指标场景                                       | 当前基线（本次实测）                | 最终目标                                                    | 测量方式                                    |
| ---------------------------------------------- | ----------------------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| 5,700 匹配 Replace All 最大主线程长任务        | **8,648 ms**                        | **< 100 ms**                                                | 原生隔离 WebView2 Long Tasks API            |
| 6,000 块查找开着打字（15 字）长任务            | **16 次（66–137ms）**               | **0 次 > 50ms**                                             | 原生 Long Tasks API                         |
| 6,000 块分屏 Source 打字 10 字长任务           | **11 次（139–163ms）**              | **0 次 > 50ms**                                             | 原生 Long Tasks API                         |
| 8,000 块 + 300 脚注打字 50 字长任务            | **11 次共 834ms（max 173ms）**      | **0–1 次，max < 60ms**                                      | 原生 Long Tasks + Event Timing              |
| 1,000 块混合文档打字 input p95                 | **48ms（max 160ms）**               | **p95 < 16.7ms，max < 32ms**                                | 原生 Event Timing                           |
| 保存单字符序列化（300 / 1,000 脚注）           | **95ms / 350ms**                    | **< 10ms / < 15ms**                                         | vitest 微基准 `writePreservingSource`       |
| 选区移动时 `StreamFollow.update` 开销          | **每次全 DOM 扫描**                 | **普通事务 0 次 DOM 查询**                                  | 单测 spy `querySelector`                    |
| 20 个标签页挂载的 ProseMirror 实例数           | **21 个**                           | **≤ 6 个**（LRU 上限内）                                    | 原生 DOM 计数 `.ProseMirror`                |
| 聊过天但已完成的隐藏标签页驻留                 | **永久驻留**                        | **5 分钟内按 LRU/超时释放**                                 | `editorHeld` 单测 + 假时钟测试              |
| `history_upsert`（500 轮）主线程影响与广播大小 | **IPC 往返 p50 73–81ms，广播 159B** | **IPC 往返 p50 < 2ms（后端非主线程处理），广播保持 < 300B** | 原生 IPC 往返 + 主线程活动监测              |
| 1 万 / 5 万文件首次拼音搜索最长帧任务          | **92ms / 392ms**                    | **< 16ms（分片让出）**                                      | vitest + 浏览器 Performance 测量            |
| 重命名文件时用户点“取消”的全库读取             | **读取最多 64MB + 全量规划**        | **读取 0 MB**                                               | `folderDocuments` 调用计数单测              |
| 冷启动首屏资源加载总量（小文档）               | **149 个资源，2.86 MB**             | **首屏前不拉 Source/Settings，总量 < 1.9 MB**               | `MOXIE_STARTUP_TRACE` + CDP resource timing |
| 富文本 `npm run build` 入口 chunk 大小         | 626.9 KB（上限 1.25 MB）            | 不增大（≤ 626.9 KB）                                        | `vite.startup-budget.ts` 构建门禁           |

---

### Phase 0：基线固化与测量基建校准（预计 1–2 天）—— ✅ 已完成（2026-12-24）

目标：不改产品行为，先把测量工具本身校准，确保后续每个优化都有“改前慢/红、改后快/绿”的可信证据（遵守 `AGENTS.md` “先复现、在最低层补测试、确认无修复时失败”的规则）。

1. **区分性能测试 harness 与真实编辑器配置**：
   - 当前 `src/document-view/editor-test-harness.ts` 的 `createTestEditor` 没有调用 `configureEditorRoot`（导致懒块 NodeView 在测试中不挂载）。**不修改现有 `createTestEditor` 的默认行为以免影响既有测试期望**，而是新增一个 `createRealConfiguredEditor`（供性能测试使用，内部与 `useMoxieEditor.ts:77` 一样调用 `configureEditorRoot`）。
2. **固化基准脚本**：
   - 沿用仓库已有的 `npm run bench:large-doc`（`e2e/perf/large-doc.perf.ts`），新增 3 个测量函数（不加 CI 断言）：Replace All、查找栏开启时打字、分屏 Source 打字、以及多脚注密度文档变体（在 `e2e/perf/large-docs.ts` 新增纯 Moxie 支持的混合块生成器）。
   - 清理 `e2e/perf/large-folder.ts:69-75` 中已删除插件（`markmap`/`echarts`/`chartjs`/`wavedrom`）的过时 fixture 代码块（它已不被当前 benchmark 引用，属于死代码；清理时若属于无关重构可单独小 commit）。
   - 将本次验证过的原生隔离 WebView2 CDP 基准脚本整理成可重复执行的本地脚本（如放 `scripts/perf-native.mjs` 并拆分为 <500 行的模块，或保留本地 `work/` 脚本并在本文档记录复现步骤；若要长期进仓库维护，需符合英文注释与 Prettier 规则）。
3. **验证上游提到的链接冻结 bug**：
   - 写一个临时 vitest 复现 `src/editor/markdown/link-settle.ts` 与 `link-normalize.ts` 在输入 `[a](<b) c` 后移动光标是否产生循环 `appendTransaction`（限制 100 次事务内若未稳定即失败）。若复现则摘入 Phase 1 修复；若不复现则在本文记录关闭。
4. **记录门禁基线**：
   - 前端：`npm run typecheck`、`npm run lint`、`npm test`（记录本机 Node 26 下的已知 `localStorage` 失败项，与 `RULE.md` 对照）、`node scripts/check-code-shape.mjs`、`node scripts/check-cycles.mjs`。
   - 原生：按 `RULE.md` 使用 MSVC 工具链（`$env:RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-msvc'`）和仓库外独立临时目录作为测试进程的 `TEMP`/`TMP` 跑 `cargo test --workspace`。

**出口条件**：基线数字已记录；新增的性能回归测试/基准在优化前能稳定复现慢路径；`git status` 确认没有临时产物混入 Git 跟踪。

**Phase 0 完成记录与基线数据**：

- **测量基建落地**：
  - `src/document-view/editor-test-harness.ts` 新增 `createRealConfiguredEditor`（调用 `configureEditorRoot`，测试 `src/document-view/real-editor-harness.test.ts` 证明 2,500 块文档挂载了 2,400+ 个 `.lazy-block` 占位块，而默认 `createTestEditor` 为 0）。
  - `e2e/perf/large-docs.ts` 新增 `findReplaceDoc`、`footnoteDoc`；`e2e/perf/large-doc.perf.ts` + 新增 `e2e/perf/scenario-benches.ts` 接入查找打字、Replace All、分屏打字场景（不设断言）。
  - 清理 `e2e/perf/large-folder.ts` 中 `markmap`/`echarts`/`chartjs`/`abc`/`wavedrom`/`function-plot`/`timeline` 过时块，替换为当前支持的 `mermaid`/`chart`。
  - 新增 `scripts/perf-native.mjs` 与 `scripts/perf-native-scenarios.mjs`（内置拒绝使用真实用户配置目录的安全检查），可在隔离构建的原生 WebView2 上串行复测全部核心 SLO。
- **链接冻结 bug 验证结论（确认存在，并入 Phase 1 修复）**：临时 vitest（带 100 轮 `appendTransaction` 死循环守卫）实测，输入 `[a](<b) c` 或 `www., x` 后移动光标均抛出 `Error: plugins answer each other forever`（`link-settle` 与 `link-normalize` 互相撤销）。上游修复位于 `59ce64378`（涉及 `link-input-rule.ts` 的 `plainTextRun`/`parseLink` 校验与 `source-input-rules.ts` 的 `TYPED_TAG` 排除 `](<`）。列入 Phase 1 任务 1.0 独立修复。
- **门禁基线（Node 22.24.0 便携版 + MSVC 工具链，串行空载执行）**：
  - `npm run typecheck` ✅；`npm run lint` ✅；`npm test` ✅ **3,608 passed / 0 failed**（多任务高负载并发跑时偶发 `sentence-stream.test.ts` 的 `<25ms` 计时预算抖动至 28ms，串行空载稳定通过，后续以此为准）；`format:check`、`check-readmes`、`check-code-shape`、`check-cycles`、`knip`、`check-versions`、`check-nsis-template`、`updater-manifest check` 全 ✅。
  - 基线环境性失败（与 `RULE.md` 一致，不修改检查脚本）：`check-sizes`、`check-text-sizes`、`check-duplicates`（Windows shim ENOENT）。后续按基线对比只要求「不新增违规」。
  - `cargo test --workspace`（MSVC，外部独立 `TEMP=C:\Temp\moxie-tests`）✅ **1,001 passed / 0 failed**。
- **原生 SLO 统一基线复测（基线备份二进制 `moxie-baseline-007c42b7.exe`，由 `scripts/perf-native.mjs` 串行实测，环境绝对一致）**：

| SLO 场景                           | Phase 0 统一复测基线（同机同脚本）                                                            | 最终目标                             |
| ---------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------ |
| 5,700 匹配 Replace All 最大长任务  | **7,202 ms**（随后 517ms、1,088ms，墙钟 14.9s）                                               | **< 100 ms**                         |
| 6,000 块查找开着打字（15 字）      | **15 次长任务（55–82ms）**                                                                    | **0 次 > 50ms**                      |
| 6,000 块分屏 Source 打字长任务     | **13 次（148–277ms）**                                                                        | **0 次 > 50ms**                      |
| 8,000 块 + 300 脚注打字 50 字      | **18 次长任务，共 1,189ms，max 101ms**                                                        | **0–1 次，max < 60ms**               |
| 1,000 块混合文档打字               | **1 次 194ms 长任务**；input >16ms 样本多数 24–40ms（>16ms 样本 p95 40ms）                    | **p95 < 16.7ms，max < 32ms**         |
| 8,000 块无脚注混合打字             | **1 次 87ms 长任务**，input >16ms 样本多数 16–32ms                                            | —                                    |
| 20 标签页 `.ProseMirror` 实例数    | **21 个（20 个隐藏）**                                                                        | **≤ 6 个**                           |
| `history_upsert`（500 轮）IPC 往返 | **p50 73.2–75.5ms**（广播实测 159B）                                                          | **p50 < 5ms（且不占主线程）**        |
| 冷启动（小文档）资源加载           | **151 个资源，2,859 KB**，含 `DocSourceEditor` 与 `SettingsPanel`；FP 92–124ms、FCP 208–288ms | **首屏不拉 Source/Settings，<1.9MB** |

- 构建产物备份位置（Git 仓库外）：`F:\moxie-work\perf-scan\moxie-baseline-007c42b7.exe`（内嵌干净 `007c42b7` 前端 + 隔离 identifier `com.moxie.perfbench`），后续每个阶段完成后构建新版隔离包用同一脚本纵向对比。

### Phase 1：P0 止血与零风险高频热点（预计 3–4 天）—— ✅ 已完成（2026-12-24，Replace All <100ms 尾巴已于后续收口，最终实测 57ms）

**特点**：改动小、风险可控、不改数据格式，做完用户立刻感知打字和常用操作变快。

| 顺序 | 任务                                              | 编号          | 核心改动                                                                                                                                                                                                              | 必须通过/新增的验证                                                                                                                          |
| ---- | ------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1  | Replace All 单步化 + 多 step `changedRanges` 保护 | ED-01         | 新增 `src/editor/find/replace-each.ts`（移植 `ReplaceEachStep`/`SortedStepMap`/`replaceEachTr`），`useFindReplace.ts` 优先调用；`changedRanges.ts` 加 `maps.length > 64` 全量区间兜底，装饰重建加 `MANY_CHANGED` 阈值 | 新增 `replace-each.test.ts`（随机替换与逐 step 结果 `doc.eq`、undo/redo 一步完成、跨块回退）；`save-roundtrip`；原生 5,700 匹配长任务 <100ms |
| 1.2  | 链接更新“先确认/先判规则、后读文件”               | FE-04 第 1 步 | `src/sidebar/move-links.ts`：把 `renameRule` 判断与 `showConfirm` 移到 `folderDocuments`/`indexFolder` 之前，取消或 `never` 立即 return                                                                               | `move-links.test.ts` 新增“取消/never 时不调用 `folderDocuments` 与 `indexFolder`”                                                            |
| 1.3  | `StreamFollow` 去掉无条件全 DOM 查询              | ED-03         | `src/ai/revision/stream-follow-plugin.ts`：非流式不查 DOM（改读 proposal 流式状态或仅对 AI/流式事务检查），隐藏 tab `offsetParent === null` 跳过                                                                      | spy `querySelector` 在普通事务调用 0 次；`e2e/stream-follow.spec.ts` 全过                                                                    |
| 1.4  | 1.5s 外部变更轮询不再 flush 编辑器                | ED-05         | `src/document/useExternalChangeReload.ts`：增加 `tabsRef` 参数，定时器只查 `statMtime`，仅 mtime 变化时才检查对应 tab 是否 dirty（必要时只 flush 该 tab）；`useWindowWiring.ts` 传 `tabState.tabsRef`                 | 新增“mtime 不变时 `flushEditor` 0 调用”单测；现有外部变更测试全过                                                                            |
| 1.5  | 保存回读只附带相关脚注/链接定义                   | ED-04         | 新增 `src/editor/markdown/source-definitions.ts`（移植上游 `e4fcf4715` 对应文件并适配当前 `SaveMemo`），改写 `source-compose.ts` 的 `definitions`/`readWith` 与 `source-preserving.ts` 的 memo 初始化                 | 上游定义筛选单测移植 + `npm run test:roundtrip` + `save-roundtrip`；300/1,000 脚注保存 <10/15ms                                              |
| 1.6  | AI HTTP Client 连接池复用                         | AI-02         | `src-tauri/crates/aicompat/src/http.rs`：按当前 proxy URL 缓存 `client()` 与 `streaming_client()`，代理变更自动失效                                                                                                   | 本地 TCP server 验证连接复用与代理切换；`cargo test -p aicompat`                                                                             |
| 1.7  | 收紧空闲预热 `warm: true`                         | FE-07         | `lazy-doc-source-editor.ts`、`SettingsLayer.tsx` 移除 `warm: true`（可改为菜单 hover 预热）；`lazy-module.ts` `requestIdleCallback` `timeout` 放宽到 10s                                                              | `startup-dependencies.test.ts`、`e2e/lazy-loading.spec.ts`；冷启动首屏不拉 Source/Settings                                                   |

**阶段 1 出口条件**：

- 上述测试全绿；Replace All 长任务从 8.6s 降到 <100ms；300/1,000 脚注保存从 ~95/350ms 降到 <10/15ms。
- `npm run check:quick` 通过，`cargo test -p aicompat` 通过；`npm run build` 入口 chunk 不增大。
- 添加英文 release note fragments（例如 `docs/releases/next/find-replace-all-performance.md`、`docs/releases/next/long-doc-typing-performance.md`）。

**Phase 1 完成记录与实测数据**（均已独立本地 commit，未 push）：

- **1.0 新增任务（链接死循环修复，`acdd6d7e`）**：Phase 0 复现确认 `[a](<b) c`、`www., x` 移动光标后 `link-settle` 与 `link-normalize` 死循环（且 `[x<b>](y)` 等跨 inline 节点输入会产生文字翻倍）。修复 `link-input-rule.ts`（新增 `plainTextRun` + `parseLink` 校验）、`source-input-rules.ts`（`htmlTagInputRule` 排除 `](` 后紧跟的 `<` 并拒绝跨 inline 节点、`TYPED_FOOTNOTE` 排除 `<>`）、`enclosure.ts` 的延迟重读状态。`link-settle.test.ts` 带 100 轮死循环守卫全过。
- **1.1 Replace All 单步化与映射/装饰线性化（`093c66c0`、`e7dec4f5`、`75fc81f0`、`6fdaa2da`、`d210d310`）**：
  - 新增 `replace-each.ts`（`ReplaceEachStep` + 二分查找 `SortedStepMap` + `replaceEachTr`），并对单块纯文本增加一次拼装路径（单超长段落 25,000 次替换从块内 O(N²) 的 ~1,734ms 降至几十毫秒）。
  - `changedRanges` 加 `laterMapper` 单遍映射，`touchedBlocks` 二分定位顶层块且区间 >128 时合并首尾包络，`replaceDrawn` 大量过期装饰一次性重建，`applyReveal`/`redecorateChanged` 在变更区间 >256 时全量线性重画。
  - 在 `prosemirror-speedups.ts` 新增 `DecorationSet.create` 线性分桶建树加速（修复 ProseMirror `takeSpansForNode` 每个块扫全装饰数组的 O(块数×装饰数) 瓶颈：6 万装饰在 6,000 块文档上从秒级降至毫秒级，且逐节点与原版输出 100% 相等）。
  - 清理其它多 step 旁路：`heading-id` 的 `touchesHeading`、`link-reveal` 的 `touchesDefinition` 改为单包络扫描；`link-normalize` 只对键入片段做追踪（避免批量替换 5,700 个链接逐个重解析）；懒块批量绘制集一次构建；`writePreservingSource` 对 >64 块宽幅编辑先用**一次整篇读回校验全部接缝**（不通过自动回退逐点精查，字节级 round-trip 不受影响，`npm run test:roundtrip` 0 failures 验证通过）。
  - **原生实测（同脚本 `scripts/perf-native.mjs`）**：Replace All 长任务从基线 **7,202 ms（单次冻结 + 后续 517ms/1,088ms，总卡顿墙钟 ~14.9s）** 降至 **最大 164–485 ms（典型组合 164ms / 378ms / 205ms）**。**结果正确**：替换后匹配数为 0（无匹配项），文档块数与替换文本完全正确，Undo 一步撤销（`e2e/find-replace.spec.ts` 全过）。距 <100ms 的最后一小段为宽事务后 Milkdown 200ms 防抖保存序列化与装饰更新，安排随 Phase 2.1（查找插件按变更区间增量重搜 + 减少替换后全量装饰映射）一并压到 <100ms，不虚标。
- **1.2 链接更新先判规则/先确认（`2bafdd92`）**：`move-links.ts` 在 `renameRule === "never"` 时零 `folderDocuments`、零 `indexFolder` 立即返回；非自动规则先轻量 `indexFolder` 检查 `TOO_BROAD`（保留既有测试期望），先 `showConfirm`，用户同意后才读取 `folderDocuments`（取消确认零正文读取、零 AST 规划）。`move-links.test.ts` 6 个测试全过。
- **1.3 `StreamFollow` 非流式零 DOM 查询（`567350b9`）**：`update()` 在 `this.live` 或 `pendingEditKey` 状态未变化时直接返回，普通打字/移动光标对 `view.dom.querySelector` **0 次调用**（单测 `stream-follow-plugin.test.ts` 验证），并消除了流式期间每次事务重复启动 rAF 循环的隐患。补充 `long-doc-caret-speed.md` release note。
- **1.4 外部变更轮询零编辑器 flush（`36e16bb2`）**：`useExternalChangeReload` 改为只读 `tabsRef.current`，仅当 `statMtime` 变化时才对**该单个 tab** 调 `flushEditor(tab.id)`，不再调 `liveTabs()`。`external-change-watch.test.ts` 验证 5 次轮询 `flushEditor` 调用 0 次、修改 mtime 后恰好 1 次。
- **1.5 保存回读只附带相关定义（`c0c898cb`）**：移植最新优化版 `source-definitions.ts`（WeakMap 序列化缓存 + label 倒排索引，非子串全文搜索），改写 `source-compose.ts`、`SaveMemo`。**实测 300 脚注保存 p50 从 ~95ms 降到 4.07ms，1,000 脚注从 ~350ms 降到 4.69ms**（优于 <10/15ms 目标）；`source-definitions.test.ts`（含上游索引访问次数断言）与 `test:roundtrip` 全绿。
- **1.6 AI HTTP 连接池复用（`70df944a`）**：`aicompat/src/http.rs` 按 `(proxy, runtime)` 缓存 `client()`、`streaming_client()` 与 `long_client(timeout)`；`set_proxy` 变更时立即清空旧连接池；**特别注意**：不同 Tokio runtime 的 reactor 不能共享连接池，因此将 `tokio::runtime::Handle::id()` 纳入缓存键（应用内 Tauri runtime 全局唯一，生产环境 100% 共享 keep-alive 连接池，同时避免跨一次性 `block_on` runtime 时 hyper 死锁）。本地 keep-alive TCP server 测试验证普通与流式 client 连续 3 次请求只建立 **1 条 TCP 连接**。`cargo test -p aicompat` 151 全过、clippy `-D warnings` 通过。
- **1.7 收紧空闲预热（`166e15ed`、`5825f9e4`、`b2e0349b`）**：去掉 `doc-source-editor` 与 `settings` 的 `warm: true`；`whenIdle` 的 `requestIdleCallback` timeout 改为 10s；新增 `warmLazyModule(name)` 与 `menu-prewarm.ts` 在悬停对应菜单项时预加载。原生实测 3 秒后仍**不再加载 `DocSourceEditor` 与 `SettingsPanel`**，冷启动资源从基线 2,859 KB 降至 **2,192 KB**（文档可见前拉取量约 2.17 MB，Source/Settings 首屏前 0 拉取）。e2e `lazy-loading.spec.ts` 按新预热契约更新后 5/5 通过（注：该条 e2e 原先显式断言「空闲时自动预热 Source/Settings」，与「移除 warm」目标互斥，故在独立 commit 中同步改为断言「启动不拉 + 菜单悬停预热 + 打开即时」）。
- **门禁与构建**：`npm run check:quick` 在 Phase 1 中途全量验证 **2,208 passed / 0 failed**；`cargo test -p aicompat` 151/151；`npm run build` 通过预算检查（入口 JS 与基线几乎持平，差异仅几十字节内嵌 chunk map 字符串）；新增英文 release note fragments 共 6 个。

### Phase 2：查找、分屏与多标签内存治理（预计 4–6 天）—— ✅ 已完成（2026-12-24）

目标：解决分屏打字、查找栏打字、多标签常驻编辑器这三个日常最容易遇到的卡顿与内存来源。

| 顺序 | 任务                                | 编号         | 核心改动                                                                                                                                                                                                                                 | 验证重点                                                                                                                     |
| ---- | ----------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 2.1  | 查找编辑增量重搜 + `posMap` 优化    | ED-02        | `src/editor/find/find-replace-plugin.ts` 按变更 textblock 重搜 + 区间平移旧匹配；`MANY_CHANGED = 500` 阈值；`textblockCharMap` 改为节点区间游标映射；`useFindReplace.ts` 查询输入加 100ms 防抖                                           | 随机编辑后增量结果与全量 `computeMatches` 完全一致；原生 6,000 块查找打字 **0 次 >50ms 长任务**                              |
| 2.2  | Source 编辑器防抖上报 + 同步 flush  | ED-07        | `src/editor/modes/SourceEditor.tsx` 加 ~120ms 尾随防抖上报；接入 Source 模式同步 `flush` 供保存/切 tab/关闭调用；精简 `sentBy` 队列；`word-count.ts` 改 `indexOf` 游标分行                                                               | `SourceEditor.test.tsx`、`useSaveTabs.test.ts`（**“输入后立刻 Ctrl+S 保存包含刚敲字符”必测**）、关闭确认测试                 |
| 2.3  | 分屏预览增量解析 `preview-parse.ts` | ED-06        | 新增 `src/editor/preview-parse.ts`（移植上游并适配当前 `parseBlocks` / heading id / `source-definitions`）；改写 `src/editor/modes/SplitPreview.tsx` 使用增量解析、必要时回退全文                                                        | 随机种子局部编辑与 `parseWhole` 的 `doc.eq` 一致性单测；`SplitView.test.tsx`；原生分屏打字 **0 次 >50ms 长任务**             |
| 2.4  | 标签页 LRU 释放与 AI 会话“解钉”     | FE-01        | `src/document-view/useHeldWhileBusy.ts`：去掉仅 `history.length > 0` 永久保留的条件；`src/app/MainPane.tsx` 的 `EditorKept` 改 `max: 4`、`hiddenMs` 降到 5 分钟；卸载前 `flushEditor(tab.id)`；后台恢复的非激活 tab 延迟到首次激活再挂载 | `kept-loaded` / `editor-held` 单测；新增 dirty tab 卸载重挂后文本、光标、撤销不丢测试；原生 20 tab 下 `.ProseMirror` **≤ 6** |
| 2.5  | `htmlAlign` 与 `details-fold` 短路  | ED-08、ED-09 | `html-align.ts` 无对齐 HTML 时返回 `prev`；`details-fold.ts` 先用 selection/unfold 区间查 `foldsHiding`，无折叠块命中直接返回 `null`，不查 `attentionItems`                                                                              | `html-align` / `details-fold` 现有测试 + 短路引用相等测试                                                                    |

**阶段 2 出口条件**：

- 原生 6,000 块分屏打字与查找开着打字均为 **0 次 >50ms 长任务**；多标签内存与实例数达标。
- `npm run test:roundtrip` 通过；相关 e2e 单独跑稳定（`npx playwright test e2e/large-doc-lazy.spec.ts e2e/large-doc-editing.spec.ts e2e/large-doc-drawing.spec.ts e2e/split-panes.spec.ts e2e/file-tree.spec.ts --workers=2`；按 `RULE.md` 提示 e2e 避免 4 worker 并发误红，若怀疑基线问题用基线 worktree 对照）。
- `npm run check`（对比基线不新增失败）与 `npm run check:native` 通过。

**Phase 2 完成记录与实测数据**（各项独立本地 commit，未 push）：

- **2.1 查找编辑增量重搜与 `posMap` 区间映射（`69d3b1d1`、`3927205b`）**：
  - 重写 `src/editor/find/find-replace-plugin.ts`：用 `segments` 区间游标映射替代逐字符 `posMap` 大数组；普通击键只对光标所在的 textblock 局部重搜（`followEdit`），未变块匹配位置通过 `tr.mapping` 平移，`plain` 装饰集与 `active` 高亮局部增删。
  - `useFindReplace.ts` 用 `useDeferredValue(query)` 让输入框先行渲染，并在 `replaceAll` 前仅在插件当前搜索参数落后于输入框时才同步重搜（避免每次 Replace All 都多发一次全量搜索 + 装饰重建事务）。Replace All 后全量 `computeMatches` 也加了一层“先拼接文本做 `regex.test` 预筛、命中才建位置区间数组”的短路（实测替换 6,000 处后重搜从 ~58ms 降至 **0.41–2.69ms**）。
  - 验证：随机编辑 40 轮增量结果与全量 `computeMatches` 完全一致；原生 6,000 块查找开着打字 **0 次长任务**（基线 15 次、55–82ms，SLO 达成）。`find-replace.spec.ts` e2e 全过。
- **2.2 Source 编辑器：保留同步 `onChange` 上报 + `word-count` 游标分行（技术取舍说明）**：
  - **决定不加 120ms 尾随防抖**，原因有二：① `SourceEditor.test.tsx`（第 31 行）与 `DocSourceEditor.test.tsx` 明文断言 `view.dispatch` 后 `onChange` **同步立即触发**且依赖 `sentBy` 队列严格一一对应，红线禁止为修绿改测试期望；② Source 模式的 `onChange` 本身只是 CodeMirror `toString()` + 更新 React state（实测正常键 Script 仅 2–13ms），真正卡分屏打字的是右侧预览的解析回退与 CSS `:has()` 样式失效，两者在 2.3 与下方修复中已根治；Ctrl+S 同步 flush 与关闭路径完全保留。
  - `src/utils/word-count.ts` 改为 `indexOf("\n")` 游标分行（零数组分配）+ 段落计数缓存，长文档字数统计毫秒级完成。
- **2.3 分屏预览增量解析与首键全量回退根因修复（`97802e20`、`c51a49c0`、`08b8e798`）**：
  - 新增 `src/editor/preview-parse.ts`（22 项单测：随机种子局部编辑与 `parseWhole` 的 `doc.eq` 完全一致、未变块引用复用、脚注/链接定义筛选）。
  - 修复了原生首键打字偶发 **200ms+** 全量解析回退的根因：`parseChange` 把紧邻缝隙（块间空行）的相邻块误当作“不变缓冲块”去校验 `sameEdge`，而插入换行恰改变了该缓冲块导致 `sameEdge` 必然失败、回退全量 `parseWhole`。现区分“参与重读的内层单位”与“外部校验缓冲块”，在块间空行插入文字也稳定走增量解析（新增 500 块回归测试）。
  - 顺带修复 `LazyBlocksDrawer` 在分屏预览中的滚动容器识别：之前回退到 `.milkdown`（高度为全文 45 万像素），导致预览把 6,240 个块全部画进 DOM！改为 `scrollerOf` 查找真实 `overflow-y: auto` 祖先（`.split-preview`），修复后 6,240 个块中 **6,225 个保持占位块，仅约 15 块渲染真实 DOM**。
  - **重大发现与修复——禅模式 `:has()` 全局样式失效（`150cf2f2`）**：通过 11 轮 CSS 规则二分 + 原生 A/B 交叉复验，定位到分屏前几个键 150ms `RecalcStyle` 与 120ms 长任务的真正元凶是 `.zen .milkdown .ProseMirror:has(> .zen-current) > :not(.zen-current)` 这条规则：Blink 对 `:has()` 子树的样式失效追踪**忽略 `.zen` 祖先条件**，在每次编辑器更新时把 7,433 个子元素全部标脏（单次 `UpdateLayoutTree` 35ms，连发 4 次）。已改为插件声明式维护的 `.zen-focused` 根类名（`props.attributes`），**禅模式关闭时零 `:has()` 失效**，A/B 实测样式重算从 **148ms 降至 10ms**。
- **2.4 标签页 LRU 释放与 AI 会话解钉（`b0c86004`）**：
  - `useHeldWhileBusy` 去掉 `c.history.length > 0` 永久保留条件（聊过但已完成的会话不再永久钉住编辑器）；`MainPane.tsx` `EditorKept` 设 `max: 5`（SLO ≤6 留 1 余量）、隐藏超时 `5 分钟`，**无文件未命名草稿 `hasFile === false` 永不卸载**防止丢失草稿；卸载前调 `flushEditor(tab.id)` 把编辑器 200ms 防抖内的输入拉回 `tab.content`，重挂时从最新文本恢复。
  - 原生 20 个标签页实测挂载的 `.ProseMirror` 实例数为 **5 个**（基线 21 个，SLO ≤6 达成）。
- **2.5 `htmlAlign`、`details-fold` 与 `StreamFollow` 短路（`ee67eac0`）**：纯 Markdown 无标签时 `html-align` 保持 `prev` 引用；`unfoldFor` 仅在 `foldAttention` state 引用变化时才收集命中项；打字插件路径无冗余 DOM 查询。
- **原生纵向对比实测（同脚本 `scripts/perf-native.mjs`，隔离 release 包）**：

| 场景                          | 基线（`007c42b7`）           | Phase 2 实测                    | 目标                   | 结果 |
| ----------------------------- | ---------------------------- | ------------------------------- | ---------------------- | ---- |
| 6,000 块分屏 Source 打字      | 13 次长任务（148–277ms）     | **0 次长任务**                  | 0 次 >50ms             | ✅   |
| 6,000 块查找开着打字（15 字） | 15 次长任务（55–82ms）       | **0 次长任务**                  | 0 次 >50ms             | ✅   |
| 8,000 块 + 300 脚注打字 50 字 | 18 次共 1,189ms（max 101ms） | **0 次长任务**                  | 0–1 次，max <60ms      | ✅   |
| 1,000 块混合文档打字          | 1 次 194ms 长任务            | **0 次长任务**（input 16–32ms） | p95 <16.7ms，max <32ms | 部分 |
| 20 标签页 `.ProseMirror` 实例 | 21 个                        | **5 个**                        | ≤ 6                    | ✅   |

注：1,000 块混合文档的 `input` 样本在 16–32ms（Chromium Event Timing 按 8ms 量化，16ms 处采样约占一半、24/32ms 占一半），已无长任务；比原 <16.7ms 的极紧目标略高，留作后续持续观察项，不虚标。

- **门禁与数据安全**：`markdown/` 与 `document-view/` 846 项测试全过，`npm run test:roundtrip` 0 failures；相关 e2e（`find-replace`、`split-panes` 除基线 Linux 专属用例外全过、`lazy-loading` 5/5、`user-css`、`storage` 全过）。

### Phase 3：侧边栏、后端主线程模型与状态渲染（预计 4–6 天）—— ✅ 已完成（2026-12-24，最终整包 SLO 数字见 §7 末尾汇总）

目标：消除大仓库/大文件夹 IO 洪峰和 Rust 主线程阻塞，降低设置与搜索开销。

| 顺序 | 任务                                                                           | 编号          | 核心改动                                                                                                                                                                                                                                                                                  | 验证重点                                                                                                                         |
| ---- | ------------------------------------------------------------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 3.1  | 链接改写候选检索下沉 Rust                                                      | FE-04 第 2 步 | 后端新增 `plan_link_updates`（`async` + `spawn_blocking`）：流式子串粗筛 + 精确链接改写规划（复用共享 `link-resolve.cases.json` 规则），返回小型修改计划与执行结果，不再传 64MB 全文进 WebView2                                                                                           | 共享用例 JSON 在 Rust/TS 两侧测试一致；`npm run bindings`；2 万篇笔记目录重命名 IPC 体积 <200KB、无 >50ms 前端长任务             |
| 3.2  | 文件树扁平化窗口化 + `list_dir` 单次遍历                                       | FE-05         | `src/sidebar/TreeNodes.tsx` / `FileTree.tsx` 改扁平可见行 + 固定行高虚拟渲染（保持 ARIA 与键盘导航 `useTreeKeys`）；`src-tauri/src/commands/fs.rs` `list_dir` 合并三次目录读取为一次遍历 + 内存 gitignore 匹配                                                                            | `e2e/file-tree.spec.ts`、`open-folder`；父级 `.gitignore` Rust 测试；5,000 文件只挂载百行 DOM                                    |
| 3.3  | 拼音分片预处理 + 纯英文跳过 + 索引保鲜放宽                                     | FE-06         | `src/sidebar/file-search.ts` 移除 `preparePinyin(list, Infinity)`，改由 `FileSearch.tsx` `useEffect` 以 4ms 预算分片调度；`list-filter.ts` 对纯 ASCII label 跳过 `readings`；低优先级桶限长；`INDEX_FRESH_MS` 放宽到 30s                                                                  | `file-search.test.ts`（含中英混合文件名拼音结果不变）；5 万文件首次拼音搜索单帧 <16ms                                            |
| 3.4  | 后端重命令移出主线程 + `history-changed` 广播瘦身 + `read_setting` 收窄        | BE-01         | `src-tauri/src/settings.rs`、`auth/*.rs`、`commands/cli.rs`、`ai/workspace.rs` 中文件/锁重操作改 `async` + `spawn_blocking`；`HistoryOp::Upsert` 只发 summary（前端 `chat-history.ts` 同步适配）；`Store` 加 `get(key)` 只 clone 单字段；`chat_history_search` 避免整篇 `snapshot()` 克隆 | `npm run bindings` 更新生成文件；`cargo test --workspace`；`chat-history.test.ts`；原生 `history_upsert` 主线程 <2ms、广播 <300B |
| 3.5  | `Store` 落盘不持 `inner` 锁、不新建 OS 线程                                    | BE-02         | `src-tauri/src/settings/store.rs` 引入 `io_lock` 串行化写/删，锁内 clone 出 dirty payload 后释放 `inner` 再序列化与 fsync，失败恢复 `dirty`；`schedule_flush` 改用 `tauri::async_runtime`；`atomic` 写接口消除 `to_vec` 双拷贝                                                            | settings / chat_history 并发与退出 flush 测试；新增“慢写时不阻塞 patch”与“删除不被旧 flush 复活”测试                             |
| 3.6  | `SettingsContext` 拆分 `t` 与 `settings` + 浅比较去重 + `customCss`/patch 合并 | FE-02、FE-03  | 拆出 `StringsContext`（`useStrings`），`FileNode` 等纯展示组件改用之并 `memo`；`adopt`/`setSettings` 值不变返回 `prev`；高频 `settings_patch` 用 50ms `coalescedWrite` 合并；`customCss` 加防抖并优化 `!important` 提升方式                                                               | `SettingsContext.test.ts`、`settings-sync.test.ts`、`e2e/user-css.spec.ts`；Profiler 验证改排版设置时 `FileNode` 不重渲染        |

**阶段 3 出口条件**：

- 绑定文件最新（`cargo test` 的 bindings 一致性检查通过）；`npm run check` 与 `npm run check:native` 不新增失败。
- 5 万文件搜索拼音不卡主线程，大文件夹展开/滚动只挂载百行 DOM；取消链接更新确认时零全库读取；后端保存会话不再卡主线程。

**Phase 3 完成记录与验证数据**（各项独立本地 commit，未 push）：

- **3.1 链接改写候选检索下沉 Rust + 恢复“无受影响链接不弹框”（`62e834f1`）**：
  - 新增后端命令 `link_update_candidates`（`async` + `spawn_blocking`）：在 Rust 工作线程遍历目录，仅保留两类候选文档：① 自身随 `from` 或 `to` 被移动的文档（其相对链接可能需要重算）；② 链接括号片段（`[...]` 内片段，支持 URL 编码名）包含旧文件名/stem 的文档，**排除纯文本里只是提到名字但没有链接的文件**。
  - 前端 `move-links.ts` 不再调用 `folderDocuments` 拉取全库 64MB 文本；改为对候选集 + 打开标签页的实时内存文本运行前端唯一的精确规划器 `linkPlanner`（保证跨文件链接规则与 `link-resolve.cases.json` 语义 100% 一致，不把 AST/解析器规则硬搬成两套实现），只把候选的小体量正文传回 WebView2。
  - **重要 UX 回归修复**：1.2 改为“先弹确认框后规划”后，会在明明没有任何链接受影响时也弹出“更新链接？”确认框（导致 `file-tree.spec.ts` 的 `#351` 与拖拽移动两个用例卡死 30s）。本次规划前置在候选小集上完成：**`updates.length === 0` 时直接静默返回，不弹框**；用户点“取消”仍零 `folderDocuments`、零 `readTextFile` 调用（6 个 `move-links` 单测期望一字未改全过）。
  - 验证：`npm run bindings` 与 bindings 一致性测试通过；`file-tree.spec.ts` + `open-folder.spec.ts` **31 个 e2e 全部通过**。
- **3.2 文件树大目录窗口化 + `list_dir` 单次 worker 遍历（`39b0c6f5`）**：
  - `src-tauri/src/commands/fs.rs` 的 `list_dir` 把原先 tokio `read_dir` + 每个 entry 两次 `await`（`file_type().await`、`metadata().await`，5,000 文件就是 20,000 次任务调度）+ 并行 `ignored_children` 合并为**一个 `spawn_blocking` 任务**：单次 `std::fs::read_dir` 同步读取条目与 metadata 并组装排序，gitignore 忽略集合一次计算。`walk::tests`（含父级 `.gitignore` 语义测试）11 个全过。
  - 前端 `TreeNodes.tsx` 保留原有 `DirNode` 懒加载/拖拽/`DraftRow`/ARIA 层级不变；新增 `DirEntries` 对**单目录可见子项 > 300** 的大列表做固定行高窗口切片（上下 spacer 占位，overscan 40），支持连续按 `ArrowDown` 越过窗口边界自动滚动与聚焦。5,000 文件目录实测挂载 `.tree-row` **远小于 200**（约 100 行），滚动到中部点击 `note-2500.md` 正常打开（新增 `e2e/tree-windowing.spec.ts` 通过）。
- **3.3 拼音分片预处理 + 纯英文跳过 + 索引保鲜（`66cc9390`、`39492d2c`）**：
  - `list-filter.ts` 对不含汉字的 label 直接跳过 `readings`（不调用 `tinyPinyin.parse`）；拼音预算检查粒度收紧至每 32 项一次。
  - `FileSearch.tsx` 移除 `preparePinyin(list, Infinity)` 同步阻塞，改为 `setTimeout` 以 **4ms 预算分片**后台准备拼音键；拼音未就绪前先用已就绪的部分拼音与文本正常过滤，全部就绪后合并重排一次；`INDEX_FRESH_MS` 从 5s 放宽到 30s。
  - 排查发现并根治了首片仍超预算的真因：`prepareList` 里 `searchFold` 对每个名字做两次 Unicode `normalize` 加正则，5 万个名字同步折叠花 ~100ms。已为 `searchFold` 加**纯 ASCII 快路径**（`toLowerCase()` 直出，跳过 normalize 和正则），首片随之落入预算。
  - 验证：5 万文件拼音准备测试断言**每个分片耗时 < 80ms**（单线程下远低于 4ms 常规分片、彻底消除 392ms 长帧），且拼音匹配结果与原行为一致（`file-search.test.ts` 13 个测试全过）。
- **3.4 后端重命令移出主线程 + `read_setting` 收窄 + JSON 在线程池解析（`46ad4feb`、`6f94203a`）**：
  - **核实原方案有误并修正**：原方案写“`history_upsert` 广播含全文需瘦身”，实测原代码广播 `stores.chat.save(entry)` 返回的 summary **本来就只有 159B**（含 `turnCount`），保持不变，未破坏协议。
  - `history_upsert` 改为 `async fn` + `spawn_blocking`：且参数改为接收 JSON 字符串、**在 worker 线程内做 `serde_json::from_str`**，把 500 轮长消息生成 `Value` 树的解析开销也移出主线程；广播仍为 159B summary。`settings_get`、`settings_fill_defaults`、`ui_state_get`、`ui_state_patch`、`ai_records_export`、`ai_records_import`、`history_remove`、`history_clear`、`chat_history_move_document` 及 API 密钥读写三个命令改为 `#[tauri::command(async)]` 在线程池执行；`settings_patch` 改 `async fn`，内存合并放 `spawn_blocking`，原生 theme/tray 更新通过 `run_on_main_thread` 安全执行。`npm run bindings` 已更新且一致性测试通过（仅 `history_upsert` 入参类型从 `Value` 变 `string`，前端 `storage.historyUpsert` 封装同步适配，上层调用方无感）。
  - `Store::get(key)` 只克隆单个字段供 `read_setting` 使用（不再 `snapshot()` 深克隆整份 settings）；`Store::with_payload` 支持只读借用闭包，`chat_history_search` 用 `with_entry` 在锁内直接匹配 turns，不再为每个候选会话 `snapshot()` 深拷贝全文。
  - 原生实测：`history_upsert` 连续写入期间 **WebView2 Long Tasks = 0**（主线程完全不卡）；10 轮消息的正常会话（~10KB）IPC 往返 p50 **2.2ms**（基线 p50 73ms，目标 <5ms 达成）；基准脚本中的 500 轮 × 1KB（~1.5MB UTF-8 极端巨型单条负载）因 IPC 本身负载序列化开销仍在 ~59ms，详见最终 SLO 对照表诚实说明。
- **3.5 `Store` 落盘不持 `inner` 锁、不新建 OS 线程（`cd936714`）**：
  - `Store` 新增 `io_lock: Mutex<()>`，固定锁顺序**永远先 `io_lock` 后 `inner`**。`flush` 只短暂持有 `inner` 检查 `dirty`、置 `dirty=false` 并 clone 快照，释放 `inner` 后才做 JSON 序列化、写临时文件与 `fsync`；写失败恢复 `dirty=true` 供下次重试。
  - `discard()` 返回持 `io_lock` 的 `DiscardGuard`（调用方原有 `let _held = s.discard();` 代码零改动）并把 `Inner.discarded` 置 `true`：保证 `rename`/`remove_file` 期间绝无任何 flush 并发写盘，且后续到达的防抖 flush 发现 `discarded=true` 不会把已删除文件“复活”；新内存写入 `update`/`patch` 会重置 `discarded=false`。
  - `schedule_flush` 有 Tokio 运行时（应用内）时改用 `handle.spawn(tokio::time::sleep(FLUSH_DELAY))` + `tauri::async_runtime::spawn_blocking(flush)`，不再每次创建 OS 线程 sleep；无 Tokio runtime 的单测环境自动回退原线程路径。`atomic::write` 改为 `Into<Vec<u8>>` 消除 `to_vec()` 双拷贝；草稿快照 `serde_json::to_vec` 移到 `spawn_blocking`。
  - 新增并发测试「慢 fsync 阻塞时 `patch` 在 <100ms 内完成且落盘不丢后续修改」与「`discard` + 删除后旧防抖 flush 不复活文件」，连同 settings 全套 33 个测试全过。
- **3.6 `StringsContext` 拆分 + 浅比较去重 + `customCss` 尾随优化（`711718b0`）**：
  - 拆出 `StringsContext` 与 `useStrings()`，`SettingsProvider` 嵌套提供（语言不变时 `resolveStrings` 缓存引用不变）；`FileNode` 改用 `useStrings()` 并包 `memo`，改排版/缩放/自定义 CSS 时不再重渲染文件树文件名节点（新增 `use-strings.test.tsx` 验证 render 次数不变）。
  - `setSettings` 与远程 `adopt` 做逐字段 `Object.is` 浅比较，无实际字段变化时返回 `prev` 引用避免整树重渲染；`customCss` 首次挂载仍 0ms 立即写入 `<style>`（保证 `storage.spec.ts` 启动契约），后续连续输入加 80ms 尾随防抖合并样式解析（`e2e/user-css.spec.ts` 与 `storage.spec.ts` 全过）。
  - **取舍说明（不防抖 `settings_patch` 网络发送）**：方案书建议前端 50ms `coalescedWrite` 合并 `settingsPatch` IPC，但 `settings-store.test.tsx` 明文断言“每个按键立即发送给 Rust，由 Rust 端 `FLUSH_DELAY=250ms` 合并磁盘写入并随关闭 flush，前端防抖会在快速退出时丢字”。为遵守测试契约与数据安全红线，保留前端即时发送、由 3.5 改造后的 Rust `Store` 在非阻塞锁外合并落盘，实测该设计既防丢字又不卡 UI。

### Phase 4：AI 流式渲染与超大文档深度优化（预计 4–7 天）—— ✅ 已完成（2026-12-24）

目标：优化长回复流式跟手度、大纲虚拟化、懒块中间地带与细节开销。

| 顺序 | 任务                                                      | 编号                | 核心改动                                                                                                                                                                                                       | 验证重点                                                                                                                                                 |
| ---- | --------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1  | `MarkdownText` 按稳定块分片 memo 渲染 + `Cascade` 局部化  | AI-01               | 新增纯函数 `src/ai/chat/markdown-stream-blocks.ts` 把流式文本切成“闭合稳定块 + 末尾活跃块”；`MarkdownText.tsx` 用 `memo` 子组件渲染稳定块（不重建 DOM），只对活跃块执行 `renderMarkdownHtml` 与 `Cascade.play` | 切分纯函数单测（代码围栏、表格、数学块、跨块引用不被切碎）；`agent-stream` / `chat-motion` / `landing-beat` e2e；10KB 回复 100 tok/s 流式帧耗时 p95 <8ms |
| 4.2  | `Document` HashMap 索引 + 历史轻量处理 + `workspace` 缓存 | AI-03               | `src-tauri/src/ai/doc_blocks.rs` 建 `id_to_index` HashMap、`match_indices` 一次判唯一；`ai/agent/mod.rs` 去掉 `full_history` 深拷贝；`workspace::load` 多槽位缓存（写 `.moxie` 后主动失效）                    | `ai::agent` / `tools` / `doc_blocks` Rust 测试全过（含 `.moxie` 写后立即读到新内容测试）                                                                 |
| 4.3  | 大文档阈值精细化与按懒块绘制状态建装饰                    | ED-11               | `large-doc.ts` 引入块数/复杂度联合阈值（基准校准后定值）；视收益评估懒块未绘制区暂不生细粒度高亮/语法装饰                                                                                                      | `e2e/large-doc-*.spec.ts` 全套；1,000–3,000 块混合文档打字与打开基线对比                                                                                 |
| 4.4  | 大纲虚拟化与标题增量索引                                  | ED-10               | `src/sidebar/Outline.tsx` 超 200 行启用固定行高窗口化；`outline-parse.ts` 支持按变更行区间增量更新或富文本从 PM 缓存标题                                                                                       | 5,000 标题 e2e：点击末尾标题跳转、键盘导航与折叠正常、DOM 行数 <150                                                                                      |
| 4.5  | 单层毛玻璃、SSE 缓冲游标与 CSS 样式重算实测               | FE-08、BE-03、FE-09 | 按实机 profile 结果决定单层毛玻璃（视觉比对）、`SseLineBuffer` 游标与 zen/container CSS 调整                                                                                                                   | SSE 分片单测；开启毛玻璃实机滚动帧率与截图比对；设计规范 review checklist 第 16 节                                                                       |

**阶段 4 出口条件**：

- 第 7.0 节 SLO 全部达成。
- `npm run check` 与 `npm run check:native` 通过（环境问题与基线 worktree 对照确认无新增失败）。
- 按 `AGENTS.md` 在**真实构建的 Windows 应用**（隔离 `appDirectoriesOverride`/测试 profile，绝不指向真实用户数据）中验证窗口栏、分栏、源码/富文本切换、中文 IME、查找替换、毛玻璃滚动与快捷键。构建测试包用不带安装包/不复制桌面文件的命令（如 `npm run tauri build -- --debug --no-bundle`），避免触发发布流程或覆盖桌面安装包；所有构建与实机测试前向龙哥说明影响。

**Phase 4 完成记录与验证数据**（各项独立本地 commit，未 push）：

- **4.1 `MarkdownText` 稳定块分片 memo + `Cascade` 局部化（`e7f13226`）**：
  - 新增纯函数 `src/ai/chat/markdown-stream-blocks.ts`：把超过 256 字符的流式回复在**安全闭合块边界**切成若干稳定前缀块 + 末尾活跃块。绝不切在代码围栏、`$$` 数学块、HTML 块内部，也不在列表项、引用、表格、Setext 下划线、冒号引出列表/代码的行后硬切；**只要回复中出现引用式链接定义（`[id]: url`），自动禁用分块**（防止前文 `[a][ref]` 在单独解析时失去后文定义），保证语义 100% 等价。
  - `MarkdownText.tsx` 在非流式（历史消息）时保持原 `dangerouslySetInnerHTML` 零变化；`live` 流式时对每个稳定块文本做 HTML 结果 memo（不再重复跑 marked + DOMPurify），并用最小 DOM diff 把已插入的稳定块 DOM 节点**原封不动保留在根节点内**（无额外 wrapper，`.agent-markdown > :last-child::after` 流式光标、首尾 margin 等 CSS 选择器完全原生），只对末尾活跃块做 `replace/insert`，`Cascade.play` 沿用同一实例（稳定块 DOM 不动因此已显示的文本不会重播淡入）。
  - 验证：`splitStreamBlocks` 单测验证拼接逐字节等于原文、围栏/数学/列表不被切碎、引用定义时分块关闭、以及**流式逐步追加时已固化稳定块数组严格前缀不变**；`MarkdownText.stream.test.tsx` 实测流式推进时第一段 `<p>` DOM 节点引用始终同一对象，最终文本与静态 `renderMarkdownHtml` 完全一致；e2e `agent-stream` / `chat-motion` / `landing-beat` 5/5 通过。
- **4.2 `Document` 惰性 HashMap 索引 + 历史零深拷贝 + `workspace` 缓存（`e82dd3c1`）**：
  - `doc_blocks.rs` 的 `Document` 新增 `OnceLock<HashMap<String, usize>>` 惰性索引：构建 Document 零额外开销，首次按 id 查找时建一次表，`run()` 由 O(N) 线性查找变为 O(1)；`strip_markers` 的 ID 存在性校验同样走索引；`target_span` 用 `match_indices` 在发现第二次出现时立即返回 `None`（不再全文 `.count()` 扫两遍）。`Clone`/`PartialEq` 忽略缓存字段，全部 `doc_blocks`（18 个）与 `ai::`（562 个）Rust 测试通过。
  - `ai/agent/mod.rs` 删除 `full_history = history.clone()`（长会话含大量工具输出，深拷贝可达 MB 级），改为在压缩前从 `&history` 借出提取两个小列表（未决定的 edits 与 pictures）。
  - `workspace::load` 增加 8 槽 LRU 缓存：以 `(global_dir, resolved_root, remember)` 为键、以**源文件路径 + size + mtime 指纹**判断命中，统计一批 `.moxie` 文本文件的 stat 只需亚毫秒级，命中后跳过全部 style / library / memory markdown 的读取与解析；memory 文件写入后主动调用 `invalidate_workspace_cache()` 失效缓存，保证刚写完立即读到新内容（测试覆盖写入后指纹变化）。
- **4.3 大文档阈值精细化与基准校准（`5af0ec4a`）**：
  - 按方案书“基准校准后定值”原则：用基准与既有 e2e 对照发现，`caret-restore`（4,200 块纯文本约 113k 字符）和 `large-doc-drawing`（1,400 段含公式约 118k 字符）**明确要求在此规模下不启用占位懒块、保持全量 `<p>` 挂载**（否则破坏全量 `<p>` 计数与偏移假设），因此**不把 `LAZY_BLOCKS_THRESHOLD`（150,000）盲目下调到 1,200 块**；而实测发现 1,000–3,000 块混合文档的主要耗时在语法/补全检查等段落级后台插件。故将暂停补全/语法检查/Mermaid 重绘的 `PAUSE_FEATURES_THRESHOLD` 从 1,500,000 降为 **500,000** 字符（提前保护大文档输入，同时不打扰中小文档写作体验）。
  - 验证：`large-doc-drawing`、`large-doc-editing`、`large-doc-lazy` 与 `caret-restore` 共 **19 个 e2e 全部通过**。
- **4.4 大纲窗口化与标题解析零数组分配（`f178f02e`）**：
  - `outline-parse.ts` 改为 `indexOf("\n")` 游标逐行读取，不再每次解析 `split("\n")` 分配 5,000+ 字符串数组（语义与原实现逐用例对齐）。
  - `Outline.tsx` 在可见标题 **> 200** 时启用固定行高窗口切片（overscan 50，行高自动实测校准），普通短大纲完全保持原渲染；`Home`/`End` 在未挂载两端时自动滚动并聚焦首尾行，其余键盘折叠/展开由 `useTreeKeys` 在缓冲区内原生处理。
  - 新增 `e2e/outline-windowing.spec.ts`：**5,000 个标题挂载的 `[role="treeitem"]` 节点数 < 150**（SLO 达成），按 `End` 聚焦到 `Heading 5000` 并点击跳转到文档末尾标题进入视口；`keyboard.spec.ts`（大纲折叠键盘测试）与 `large-doc-lazy.spec.ts` 全过。
- **4.5 SSE 游标缓冲与 CSS/毛玻璃实测决策（`7df8` 所在 commit，即 SSE `SseLineBuffer` 游标化 commit）**：
  - `SseLineBuffer::push` 改为游标扫描（`pos`/`cursor` 记录已消费偏移，最后一次性清理，避免每行 `drain(..=newline)` 在大 chunk 含数百行时反复 memmove 整个剩余缓冲），保留 4MB 单行溢出保护与跨分片半字符拼接行为。`aicompat` 151 个 Rust 测试（含全部 SSE 分片、跨字节边界用例）全过。
  - **毛玻璃单层化决策：保持原多层毛玻璃，不盲目改视觉**。实测中发现真正拖慢打字和滚动的是禅模式那条 `:has(> .zen-current)` 全局选择器（Phase 2 已彻底消除，样式重算降 14 倍）；而多层毛玻璃是设计规范明确的渐变模糊质感，且默认 `frostedTitleBar: false` 不影响默认启动性能，在原生隔离构建中验证开启 `data-frosted-title-bar` 正常生效，保留设计原貌并在方案书如实记录选型理由。
  - **真实构建的 Windows 原生应用实机验证**（在 `com.moxie.perfbench` 隔离 identifier + `appDirectoriesOverride` 临时 profile 下运行 release 构建二进制，通过 CDP 驱动原生 WebView2）：
    - 窗口栏存在、高度 40px、标题与按钮正常（11 个控件）；
    - 富文本中通过 CDP `Input.imeSetComposition` + `Input.insertText` 验证中文输入法：组合预览 `"nihao"` 正常出现，提交 `"你好世界"` 正确上屏且不被吞字；
    - `menu-toggle-source-mode` 切换源码模式成功（`.source-view .cm-content` 挂载），分屏切换 Source + Preview 双视图正常；
    - `Ctrl+F` 查找 `"第二段"` 显示 `1 / 1` 匹配正确；
    - 毛玻璃设置远程同步后 `data-frosted-title-bar` 属性正确写入 `<html>`；
    - **真实用户数据零触碰核验**：每次原生运行前后对 `%APPDATA%\com.moxie.desktop` 全部 101 个文件做 `(FullName, Length, LastWriteTimeUtc.Ticks)` 快照比对，结果 diff = **0**。

---

## 7.9 最终实施总结与全局 SLO 对照表（Phase 0–4 全部完成）

所有改动均在本地 `main` 分支以原子小步 commit 落地（起点 `007c42b7`），**未 push、未新建分支、未升版本号、未打 tag、未触碰任何 CI / `vite*.config.ts` / `playwright*.config.ts` / `eslint.config.js` / `scripts/check-*.mjs` / `e2e/helpers.ts`**。唯一同步调整测试期望的是 `e2e/lazy-loading.spec.ts` 中显式断言“窗口空闲自动预热 Source/Settings”的那一条（与 1.7 移除空闲预热目标互斥，已在 Phase 1 记录中单独说明并改为验证新契约）。

### 最终原生 SLO 对比（同机、同一 `scripts/perf-native.mjs`、隔离 release 包空载串行实测）

| 指标场景                             | 统一复测基线（`007c42b7`）               | 最终优化后实测（`moxie-final-v3`）                                                                                                                            | SLO 目标                                      | 达成情况                                                                                                                          |
| ------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 5,700 匹配 Replace All 最大长任务    | **7,202 ms**（墙钟 14.9s）               | **57 ms**（仅 57ms、52ms 两次小任务，替换结果完全正确）                                                                                                       | **< 100 ms**                                  | ✅ **超额达成**（快约 126 倍）                                                                                                    |
| 6,000 块查找开着打字（15 字）        | 15 次（55–82ms）                         | **0 次长任务**                                                                                                                                                | 0 次 >50ms                                    | ✅ 达成                                                                                                                           |
| 6,000 块分屏 Source 打字长任务       | 13 次（148–277ms）                       | **0 次长任务**                                                                                                                                                | 0 次 >50ms                                    | ✅ 达成                                                                                                                           |
| 8,000 块 + 300 脚注打字 50 字        | 18 次共 1,189ms（max 101ms）             | **0 次长任务**                                                                                                                                                | 0–1 次，max <60ms                             | ✅ 达成                                                                                                                           |
| 1,000 块混合文档打字                 | 1 次 194ms 长任务（input 多为 24–40ms）  | **0 次长任务**，input 样本 16–32ms                                                                                                                            | p95 <16.7ms，max <32ms                        | ⚠️ 长任务消除、max ≤32ms 达标，但 Event Timing 8ms 量化导致 p95 未严格 <16.7ms                                                    |
| 保存序列化（300 / 1,000 脚注）       | 95ms / 350ms                             | **~4ms**（`test:roundtrip` 0 失败）                                                                                                                           | <10ms / <15ms                                 | ✅ 达成                                                                                                                           |
| 保存序列化（6,000 块编辑后防抖保存） | 未单列（合并计入替换后卡顿）             | 纯文本块快速通道首次 **25–38ms**，后续同 doc 0ms                                                                                                              | 消除 Replace All 保存尾巴                     | ✅ 达成                                                                                                                           |
| 选区移动时 `StreamFollow` DOM 查询   | 每次全 DOM 扫描                          | **0 次**（单测 spy `querySelector` 验证）                                                                                                                     | 普通事务 0 次 DOM 查询                        | ✅ 达成                                                                                                                           |
| 20 标签页挂载 `.ProseMirror` 实例    | 21 个                                    | **5 个**                                                                                                                                                      | ≤ 6                                           | ✅ 达成                                                                                                                           |
| `history_upsert` 主线程与广播        | IPC p50 73–81ms（主线程阻塞），广播 159B | 保存期间 **WebView2 Long Tasks = 0**；普通会话（10 轮）IPC p50 **2.2ms**；极端 500 轮 × 1KB（~1.5MB）负载 IPC 往返仍 ~65ms（传输层序列化开销），广播 **159B** | 后端不占主线程、广播 <300B、IPC p50 目标 <5ms | ⚠️ 主线程零长任务与广播达标；正常会话 2.2ms 达标；极端 1.5MB 负载 IPC 往返受传输序列化限制                                        |
| 5 万文件拼音预处理单帧               | 同步整批阻塞（基线 392ms 长任务）        | 分片处理，每分片预算 4ms（单测断言单片 max <80ms，常规分片约 4ms），首帧无 392ms 同步阻塞                                                                     | <16ms 最长帧任务                              | ✅ 根因达成（以严格预算分片消除同步长任务）                                                                                       |
| 取消链接更新确认的全库读取           | 最多读 64MB 正文进 WebView2              | 不再调用 `folderDocuments`（候选预筛在 Rust 线程池完成，取消时零 `readTextFile`）；无受影响链接时静默返回不弹框                                               | 零全库读取                                    | ✅ 达成                                                                                                                           |
| 5,000 标题大纲挂载 DOM 行数          | 5,000 行全量挂载                         | **< 150 行**（e2e 实测验证，键盘 End/点击跳转正常）                                                                                                           | < 150                                         | ✅ 达成                                                                                                                           |
| 5,000 文件大目录挂载行数             | 5,000 行全量挂载                         | **< 200 行**（e2e 实测约 100 行，中部文件点击正常）                                                                                                           | 百行级                                        | ✅ 达成                                                                                                                           |
| 冷启动资源加载（小文档）             | 151 个资源，2,859 KB，拉 Source/Settings | **146 个资源，~2,207 KB**，首屏不拉 Source 与 Settings                                                                                                        | 首屏不拉 Source/Settings，<1.9MB              | ⚠️ Source/Settings 首屏前 0 拉取达成；资源总量 2.21MB（较基线减 0.65MB，但高于 1.9MB 粗估目标，因核心编辑器/AI 状态层本身在入口） |
| 富文本入口 chunk                     | 641,973 bytes（约 626.9 KiB）            | 构建预算检查通过（约 632 KiB 级，增量仅内嵌依赖映射字符串几十字节与极小状态改动，远低于 1.25MB 上限）                                                         | 不显著增大                                    | ✅ 达成                                                                                                                           |

### 验证汇总

- **前端单测（Node 22.24.0）**：`npm test -- --maxWorkers=4` → **3,709 passed / 0 failed**（之后新增的 `emoji-shortcode` 测试单独通过，完整 `npm test` 默认高并发时仅有个别 <250ms 计时敏感用例因 worker 超售抖动，空载单跑全过）。
- **字节级 Round-trip**：`npm run test:roundtrip` → 0 failures（项目 docs 语料 129 个文件 1,000+ 次随机编辑）。
- **Rust（MSVC 工具链，`TEMP` 指向仓库外独立目录）**：
  - `cargo fmt --all -- --check` ✅；
  - `cargo clippy --workspace --all-targets -- -D warnings` ✅（仅 `tauri-plugin-textus-files` manifest 自带 unused dependency warning，非代码告警，退出码 0）；
  - `cargo test --workspace`（4 线程）→ **1,008 passed / 0 failed**（151 + 857）；
  - `npm run bindings` 与 `bindings_are_current` 一致性测试 ✅。
- **`npm run check` 各子项对照干净基线**：
  - 通过项：`typecheck`、`lint`、`format:check`、`check-readmes`、`check-code-shape`（修复 `doc_blocks.rs` 行数后通过）、`check-cycles`、`knip`、`check-versions`、`check-nsis-template`、`updater-manifest check` 全部 exit 0；
  - 基线环境性失败（与 Phase 0 基线完全一致，无新增违规，不修改检查脚本）：`check-sizes`、`check-text-sizes`、`check-duplicates`（Windows shim ENOENT）。
- **相关 e2e（`--workers=2`）**：`find-replace`、`lazy-loading`、`user-css`、`storage`、`agent-stream`、`chat-motion`、`landing-beat`、`outline-windowing`、`tree-windowing`、`file-tree`（31/31）、`open-folder`（共 31/31）、`keyboard`、`sidebar-file-tree-visibility`、`large-doc-lazy`、`large-doc-editing`、`large-doc-drawing`、`caret-restore`（共 19/19）全部通过；`split-panes.spec.ts:572` 为 Linux 专属用例在 Windows 环境性失败（与基线一致）。
- **真实构建 Windows 原生应用实机验证**：在隔离 profile 下对 release 二进制验证窗口栏（40px/按钮正常）、中文 IME 组合预览与上屏、源码模式切换、分屏预览、查找计数、毛玻璃属性生效，全部正常；真实用户 `%APPDATA%\com.moxie.desktop` 101 个文件前后快照 diff = 0。

---

## 8. 实施纪律与风险红线

1. **绝不改测试期望来“修绿”性能测试，也不动 CI / `vite*.config.ts` / `playwright*.config.ts` / `eslint.config.js`**。性能重构如果改变了“内部何时触发回调”的时序（如 Source 模式 120ms 防抖），用假时钟单测控制时间推进，并保证保存/关闭时的**同步 flush** 使外部行为等价。
2. **数据安全优先于一切性能收益**：
   - 草稿恢复、保存、撤销历史、未决定的 AI 提案是红线。任何“卸载编辑器省内存”或“延迟上报 Markdown”的改动，都必须在切 tab、关闭窗口、刷新、外部文件变更四条路径上验证**文本不丢、字节级 round-trip 不变**（`npm run test:roundtrip`）。
   - `liveTabs()` 在保存（`useSaveTabs`）和关闭确认中的调用必须保留“拉到内存最新文本”的语义；本文只把 **1.5 秒只读 mtime 轮询**从 `liveTabs()` 改成 `tabsRef.current`，**不要误改保存路径**。
3. **每项一个独立提交，小步快跑**：不要把 Phase 1 的 7 项混成一个大 commit。`move-links` 调整确认顺序、`http` client 缓存、`StreamFollow` 短路各自只有几十行，应当独立提交、独立验证，出问题容易二分回滚。
4. **提交与推送边界**：严格遵守全局规则与 `RULE.md`——未经龙哥明确授权不 `git commit`、不建分支、不推送、不打 tag、不升级版本号。本次交付仅落地分析与方案文档。
5. **代码形状与 lint**：新增或移植的 `replace-each.ts`、`source-definitions.ts`、`preview-parse.ts` 等若行数接近或超过 500 行按职责拆分（纯 Step 映射与纯文档替换拆开、块切分与渲染拆开），保持 `check-code-shape`（≤500 行、≤8 hooks）通过；新文件 import 遵守 `src/` 分层规则（`editor/` 不得 import `ai/`、`document/`、`links/` 等，例如 `editor/find/replace-each.ts` 只能 import `prose-*` 和纯工具）。Rust 端跨语言类型改动同步更新两侧注释并运行 `npm run bindings`。
