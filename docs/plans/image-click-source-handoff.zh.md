# 图片单击露出源码问题交接

> 状态：代码已修复，尚未提交；最新 Windows 安装包已重新生成。
> 日期：2026-12-23
> 分支：`main`（本地工作树）
> 关联发布说明：`docs/releases/next/image-click-source.md`

## 用户反馈与现象

在富文本编辑器中，插入的图片单击后会从图片预览切换成源码，用户期望的行为与 Typora 一致：单击保持图片预览，只有明确进入编辑时才显示源码。

这次需要特别区分三种“图片”，因为它们的渲染路径不同：

1. 普通 Markdown 图片：`![alt](path)` 或 Moxie 保存的 `<img ...>` 图片节点。
2. Obsidian 图片嵌入：`![[path.png]]`，由 `obsidian-embed-preview` 渲染。
3. 原始 HTML 块中的图片：例如 README 里常见的

   ```html
   <div align="center">
     <img src="pic/framework.png" alt="Framework" width="100%" />
   </div>
   ```

本次真正复现的是第 3 种。之前只修了第 2 种，因此用户安装后仍反馈“无效”。

## 根因

### 原始 HTML 图片块

`src/editor/html/raw-html-preview-plugin.ts` 的 `fragmentWidget` 会把整块 HTML 交给
`caretToSourceOnClick`。块内文字如果能与源码一一匹配，`htmlTextEditing` 会进入原地编辑；
但图片没有文本节点，`htmlTextEditing` 返回 `null`，普通单击于是落入
`caretToSourceOnClick`，把光标移到隐藏的 HTML 源码上，预览立刻切换为源码。

### Obsidian 图片嵌入

`src/editor/images/obsidian-embed-preview.ts` 的 `embedWidget` 原本也调用
`caretToSourceOnClick`；同时 `embedReveal` 用整个节点范围判断是否显示源码，图片边界上的
光标也会被算作“在源码上”。单击图片因此必然露出 `![[...]]`。

普通 Markdown 图片节点本身没有这个单击行为：点击后是 `NodeSelection`，保持图片显示。

## 已实施修复

### 原始 HTML 预览

- 在 `raw-html-preview-plugin.ts` 增加 `isPicture`，识别
  `img:not(.html-svg)`。
- 普通左键单击和右键单击图片时跳过 `caretToSourceOnClick`，保留 HTML 预览。
- 带 Alt/Ctrl/Meta 的左键点击仍可显示源码；双击图片也可进入 HTML 源码编辑。
- `img.html-svg`（内联 SVG 的图片表示）保持原有行为，不纳入本次图片规则；原有
  “单击内联 SVG 显示源码”的测试继续通过。
- 原始 HTML 中可编辑文字的单击原地编辑逻辑未改。

### Obsidian 图片嵌入

- 普通左键单击图片改为把光标放在图片后，不再把光标送入源码。
- `embedReveal` 只在光标真正进入嵌入内容内部时显示 `![[...]]`，边界上的光标保持预览。
- 双击图片进入源码编辑。

### 测试与文档

- `e2e/html-svg.spec.ts`：新增原始 HTML 图片块回归用例，使用与真实 README 相同的
  `<div align="center"><img ... width="100%"></div>` 结构。
- `e2e/obsidian-embed.spec.ts`：断言单击保持图片、双击显示 `![[...]]` 源码。
- `e2e/markdown-keys.spec.ts`：补充普通 Markdown 图片单击不显示源码的回归用例。
- `docs/releases/next/image-click-source.md`：记录面向用户的修复说明。

## 行为矩阵

| 图片形态                          | 单击                   | 双击            | 进入源码编辑                   |
| --------------------------------- | ---------------------- | --------------- | ------------------------------ |
| 普通 Markdown 图片 `![alt](path)` | 保持图片，选中图片节点 | 打开图片查看器  | Source Mode 或现有图片编辑流程 |
| Obsidian 图片嵌入 `![[path.png]]` | 保持图片，光标在图片后 | 显示 `![[...]]` | 双击                           |
| 原始 HTML 块中的 `<img>`          | 保持 HTML 预览         | 显示 HTML 源码  | 双击，或 Alt/Ctrl/Meta 单击    |
| 原始 HTML 中的 `img.html-svg`     | 保持原有行为，显示源码 | 原有行为        | 原有行为                       |
| 原始 HTML 中可匹配的文字          | 原地编辑文字           | 原有行为        | 原有行为                       |

## 验证记录

- `npm run check:quick`：通过；1976 项通过，110 项跳过。
- `npx playwright test e2e/html-svg.spec.ts e2e/obsidian-embed.spec.ts e2e/markdown-keys.spec.ts e2e/image-menu.spec.ts --project=chromium --workers=1`：26 项通过。
- 相关图片套件 `e2e/image-align.spec.ts`、`e2e/image-width.spec.ts`：12 项通过。
- `pwsh scripts/build-windows.ps1 -CopyToDesktop`：成功。
- 最新桌面安装包：`%USERPROFILE%\Desktop\Moxie_1.4.1_x64-setup.exe`
  - 大小：9,100,441 bytes
  - SHA-256：`5b3543a98efd9369d57682de6801622d573e8e59e732875b900e738f5bf2e256`

说明：自动化验证在 Chromium 的 Vite 页面完成；按项目安全规则没有运行已安装的
Moxie 做桌面自动化测试。交付前应在安装包里手工打开含原始 HTML 图片块的 README，
确认单击预览、双击源码编辑。

## 审核重点

1. 确认产品语义：单击保持预览，双击（以及原始 HTML 图片的 Alt/Ctrl/Meta 单击）
   显示源码；如果产品希望用悬停工具条提供显式“源码”按钮，可以在本次基础上再扩展。
2. 重点检查 `fragmentWidget` 与 `caretToSourceOnClick` 的事件顺序，确保普通左键、
   右键、Alt/Ctrl/Meta 点击、内联 SVG 和 `<summary>` 行为不互相影响。
3. 检查 `embedReveal` 的 `touches(pos + 1, to - 1)` 边界条件；鼠标单击/拖选产生的选区
   现已统一由 `pointer-hold` 的 `quiet` 闸门保持隐藏源码（双击或键盘选择仍显示）。
4. 当前工作树还包含之前任务留下的未提交改动（标题标记、菜单重构、Markdown 文件图标等），
   不要把所有 diff 当成同一个修复提交。审核和提交时按文件拆分：
   - 本次图片单击修复：`src/editor/html/raw-html-preview-plugin.ts`、
     `src/editor/images/obsidian-embed-preview.ts`、`e2e/html-svg.spec.ts`、
     `e2e/obsidian-embed.spec.ts`、`e2e/markdown-keys.spec.ts`、
     `docs/releases/next/image-click-source.md`
   - 之前的标题、菜单和图标改动是独立任务，仍需单独审查。
5. 尚未执行 commit 或 push；需要用户明确授权后再提交推送。

## 快速复核命令

```powershell
npx playwright test e2e/html-svg.spec.ts e2e/obsidian-embed.spec.ts e2e/markdown-keys.spec.ts e2e/image-menu.spec.ts --project=chromium --workers=1
npm run check:quick
```
