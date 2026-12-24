# 单击保持渲染（不露源码）全局修复交接

> 状态：代码已修改，尚未提交；相关测试已通过。
> 日期：2026-12-23
> 分支：`main`（本地工作树）
> 关联发布说明：`docs/releases/next/click-keeps-rendered.md`

## 用户反馈

`docs/plans/image-click-source-handoff.zh.md` 修完图片后，用户发现行内代码
（例如 `` `requirements.txt` ``）单击仍然立即露出反引号，要求全局扫描同类问题并统一修复。

期望语义（与 Typora 富文本视图一致）：

- **单击 / 鼠标拖选 / Shift+点击**已渲染的富文本内容：保持渲染外观，不露出 Markdown / HTML 源码。
- **明确编辑**才露出源码：双击、键盘移动/选择、输入文字，或进入源码模式。

## 根因

1. 所有 “光标处显示源码” 的插件都读 `revealSelection(state)`（`src/editor/pointer-hold.ts`）。
   它原本返回真实选区，单击落下的光标立刻算 “触碰” 节点，于是行内代码、粗体/斜体、
   行内/块公式、链接、wikilink、注释/脚注/颜色高亮、callout、mermaid、原始 HTML 等全部
   单击即露源码。
2. 多个渲染 widget（公式、mermaid/chart、note embed、obsidian 图片嵌入、原始 HTML 片段、
   details、callout 徽标、emoji）在 `mousedown` 时直接把光标放进隐藏源码
   （`caretToSourceOnClick` 或手写监听），同样造成单击露源码。

## 已实施修复

### 全局闸门（`src/editor/pointer-hold.ts`）

- `pointer-hold` 插件状态扩展为 `{ held, quiet }`：
  - `held`：鼠标按下时的选区及当时是否正在显示源码；拖动期间保持按下前的显示状态。
  - `quiet`：为 true 时 `revealSelection` 返回 `NOWHERE`，所有 reveal 插件统一不显示源码。
- `quiet` 的更新规则：
  - 指针（`tr.getMeta("pointer")`）造成的**折叠光标**选择 → `quiet = true`（单击静默）。
- 鼠标产生的选区（`tr.getMeta("pointer")` 且按下时 `MouseEvent.detail === 1`，含单击、拖选多行、Shift+点击）→ `quiet = true`（保持渲染，不露源码）。
- 双击/三击选词（`MouseEvent.detail >= 2`）、键盘选择、程序性选择 → `quiet = false`（显示源码）。
  - 用户实际修改文档（`transactionSource(tr) === "user"`，即使事务没带选区变化）→
    `quiet = false`（输入即进入编辑，例如在行内代码里打字会露出反引号）。
  - 组合输入（`tr.getMeta("composition")`）期间不变，避免 IME 过程中露源码导致文字位移。
  - 在**已显示源码**的同一行内节点 / 代码块 / 公式块内单击 → 保持显示
    （`pointerKeepsSource`），方便在已展开的链接 URL、公式源码里定位光标。
- `pointer` meta 补全：`margin-click-plugin`、`inline-source-plugin.clickOutsideBrackets`、
  `toc-plugin` 的指针跳转事务也带 `pointer` meta，避免点边距/目录时误露源码。

### 渲染 widget 单击语义（`src/editor/reveal-state.ts` 的 `caretToSourceOnClick`）

- 单击：保持渲染，光标放到节点之后（`widgetPos`），事务带 `pointer` meta。
- 双击：光标进入源码末尾（`widgetPos - 1`），露出源码编辑。
- 新增 `modifiersShowSource` 参数：原始 HTML 片段保留 Alt/Ctrl/Meta + 单击直接显示源码。
- 统一接入：`math-preview-plugin`（行内/块公式）、`mermaid-plugin`（mermaid/chart）、
  `note-embed-plugin`、`obsidian-embed-preview`（图片嵌入）、`raw-html-preview-plugin`
  （原始 HTML 片段、图片、内联 SVG）、`details-fold`（details 头部）、`github-alert-plugin`
  （callout 徽标：单击把光标放到正文开头，双击把光标放到标记行显示 `[!NOTE]`）。
- `emoji-shortcode-plugin`：单击把光标放到短代码之后、emoji 保持；双击把光标放进短代码并显示源码。
- `enclosure`（`md_span`、`md_code_span`、`math_inline`、`math_block`）、`link-reveal`、
  `wikilink-reveal`、`inline-syntax-plugin` 等无需逐个改动，统一由全局闸门控制。
- `mermaid-plugin` 与 `note-embed-plugin` 的 `touches` 改为内容边界（`from + 1` 到 `to - 1`），
  光标停在节点外侧边界时不再算 “在源码上”。

## 行为矩阵

| 内容                                             | 单击                                        | 双击                                | 键盘 / 拖选        | 输入文字         | 源码模式 |
| ------------------------------------------------ | ------------------------------------------- | ----------------------------------- | ------------------ | ---------------- | -------- |
| 行内代码 `` `x` ``、粗体/斜体/删除线/高亮/上下标 | 保持渲染，光标在内容内；拖选保持渲染        | 选词并露出定界符                    | 露出定界符         | 露出定界符       | 原文     |
| 行内 / 块公式                                    | 保持 KaTeX 渲染，光标在公式后；拖选保持渲染 | 露出 `$…$` / `$$…$$` 并显示浮动预览 | 露出源码           | 露出源码         | 原文     |
| 链接 / wikilink                                  | 保持渲染，光标在文字内；拖选保持渲染        | 选词并露出 Markdown                 | 露出 Markdown      | 露出 Markdown    | 原文     |
| emoji 短代码                                     | 保持 emoji，光标在短代码后                  | 露出 `:shortcode:`                  | 露出短代码         | 露出短代码       | 原文     |
| callout                                          | 保持样式，光标在正文开头                    | 露出 `[!NOTE]` 标记行               | 光标到标记行时露出 | 正文输入不露标记 | 原文     |
| mermaid / chart                                  | 保持图表，光标在块后                        | 露出源码                            | 光标进入块内时露出 | —                | 原文     |
| 原始 HTML 片段 / 图片 / 内联 SVG / details       | 保持渲染（可原地编辑文字）                  | 露出源码；Alt/Ctrl/Meta + 单击也可  | 光标进入时露出     | 原地编辑或露出   | 原文     |
| note embed / obsidian 图片嵌入                   | 保持卡片/图片，光标在节点后                 | 露出 `![[…]]`                       | 光标进入内容时露出 | —                | 原文     |
| 注释 `%%…%%`、脚注、颜色高亮、块 ID              | 保持折叠/渲染                               | 选词并露出源码                      | 露出源码           | 露出源码         | 原文     |
| 标题 `#`                                         | 始终不显示（原有改动）                      | 始终不显示                          | 始终不显示         | 始终不显示       | 原文     |

## 涉及文件

核心：

- `src/editor/pointer-hold.ts`
- `src/editor/reveal-state.ts`
- `src/editor/math/math-preview-plugin.ts`
- `src/editor/mermaid-plugin.ts`
- `src/editor/embeds/note-embed-plugin.ts`
- `src/editor/images/obsidian-embed-preview.ts`
- `src/editor/html/raw-html-preview-plugin.ts`
- `src/editor/html/html-align.ts`（`<div align=center>` 标签行改读 `revealSelection`）
- `src/editor/markdown/github-alert-plugin.ts`
- `src/editor/emoji/emoji-shortcode-plugin.ts`
- `src/editor/keys/margin-click-plugin.ts`
- `src/editor/keys/inline-source-plugin.ts`
- `src/editor/markdown/toc-plugin.ts`
- `src/editor/marks/enclosure.ts`（仅注释）

测试：

- `src/editor/pointer-hold.test.ts`（闸门单测：单击隐藏、输入显示、已显示源码内点击保持、点击外部隐藏）
- `src/editor/emoji/emoji-shortcode-plugin.test.ts`（单击/双击 emoji）
- `e2e/click-keeps-rendered.spec.ts`（新增：公式、callout、emoji、图表）
- `e2e/markdown-keys.spec.ts`（新增行内代码、粗体单击用例）
- `e2e/link-reveal.spec.ts`、`e2e/wikilink.spec.ts`、`e2e/html-svg.spec.ts`、
  `e2e/writing.spec.ts`、`e2e/shots/website/website-shots.spec.ts`（按新语义更新）

文档：

- `docs/releases/next/click-keeps-rendered.md`
- 本文档

## 验证记录

- `npx tsc --noEmit`：通过。
- `npx vitest run`（全量）：3573 passed / 5 failed；5 个失败为
  `src/app/start-project.test.ts`、`src/app/useSaveTabs.test.ts`、`src/ui/spacing-grid.test.ts`
  的既有失败，已在干净 HEAD worktree（`.tmp/base-check`）复现同样失败，与本次改动无关。
- Playwright（`--project=chromium --workers=1/2`）：
  - `e2e/link-reveal.spec.ts`：7 passed
  - `e2e/obsidian-embed.spec.ts`：1 passed
  - `e2e/click-keeps-rendered.spec.ts`：4 passed
  - `e2e/markdown-keys.spec.ts`：13 passed
  - `e2e/html-svg.spec.ts`、`e2e/wikilink.spec.ts`、`e2e/details-fold.spec.ts`：22 passed
  - `e2e/writing.spec.ts`、`e2e/katex-on-demand.spec.ts`：43 passed
  - `link-click`、`link-open-file`、`typed-links`、`autopair`、`bold-code`、`color-swatch`、
    `select-popover`、`read-only`、`heading-link`、`html-anchor`：28 passed
  - 完整 chromium e2e（`--workers=2`）：647 passed / 19 failed。19 个失败中：
    - `e2e/memory.spec.ts:35` 因本次单击语义变化失败，已改为单击保持注释、双击露源码，重跑通过；
    - `e2e/visual.spec.ts` 7 项为 Windows 无视觉基线（`*-win32.png` 不存在），属环境性；
    - 其余 11 项（`code-block` 复制按钮、`comment-stream`、`composer-footer`、`mode-model-picker`、
      `paste` 3 项、`phone-quickask`、`revision-views`、`split-panes` 的 Linux 用例、`web-search`）
      均已在干净 HEAD worktree 复现同样失败，与本次改动无关。
- `npm run check:quick`：typecheck、eslint、prettier 全部通过；相关 vitest 1 项失败为
  `src/app/useSaveTabs.test.ts` 的既有失败（HEAD 同样失败）。
- `npx tsc --noEmit`：通过。
- `pwsh scripts/build-windows.ps1 -CopyToDesktop`（`RUSTUP_TOOLCHAIN` 为 MSVC 工具链）：成功。
  - 桌面安装包：`C:\Users\Administrator\Desktop\Moxie_1.4.1_x64-setup.exe`
  - 大小：9,095,121 bytes
  - SHA-256：`32e59368e2c8ff9d181b91a13a1a25d5cede528fb649ffe852adb6bf40b6411b`
  - 同名 `.sha256` sidecar 已复制到桌面，内容与安装包实际哈希一致。

## 注意事项

1. 尚未 commit / push。当前工作树还包含上一批未提交改动（标题标记、菜单重构、
   Markdown 文件图标、图片单击修复等），提交时需按文件拆分，不要混为一个 commit。
2. 按项目安全规则没有运行已安装的 Moxie 做桌面自动化测试；自动化验证在 Chromium 的
   Vite 页面完成。交付前建议在 Windows 构建里手工确认行内代码、公式、链接的单击/双击。
3. 组合输入（IME）期间不触发露源码；IME 提交后的最后一次事务仍带 `composition` meta，
   因此提交后反引号等保持隐藏，下一次普通输入或键盘移动/双击才会露出。
4. 在已展开源码的同一行内节点内点击保持展开；点到节点外再点回来则恢复单击静默。
