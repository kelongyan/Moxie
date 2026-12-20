# Moxie AI 发版冒烟矩阵

本文是 AI 发版前的固定检查表。自动项随代码提交执行；带「人工/凭据」的项必须在
发版前由有权限的人执行，并在发布记录里写明日期、模型和结果。

## 自动基线

```powershell
npm run typecheck
npx vitest run src/ai/chat src/ai/revision src/document-view
npx playwright test e2e/agent-writes-in-place.spec.ts e2e/agent-modes.spec.ts `
  e2e/agent-stream.spec.ts e2e/chat-history.spec.ts e2e/paper-writer.spec.ts `
  e2e/a11y.spec.ts --ignore-snapshots
$env:RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-msvc'
cargo test -p aicompat
cargo test --lib -- ai::
cargo clippy --workspace --all-targets -- -D warnings
```

2026-12-20 基线结果：前端核心单测 830 通过（127 skipped；连同 i18n/教程 1049 通过），相关 e2e 54 通过；
`aicompat` 145 通过，Rust `ai::` 559 通过（27 ignored），Clippy 与代码形状检查通过。

## 真实 provider 矩阵

每个 release 至少覆盖一个已连接的真实 provider；有图片或研究功能变更时再覆盖对应能力。

| Provider / 模型                     | 空白 Write 直写 | 已有文本 Write 提议 |  Review   | Research  | Stop / Retry | 图片或联网 |
| ----------------------------------- | :-------------: | :-----------------: | :-------: | :-------: | :----------: | :--------: |
| OpenAI / 当前默认模型               |    人工/凭据    |      人工/凭据      | 人工/凭据 | 人工/凭据 |  人工/凭据   |   按能力   |
| Anthropic / 当前默认模型            |    人工/凭据    |      人工/凭据      | 人工/凭据 | 人工/凭据 |  人工/凭据   |   按能力   |
| 自定义 OpenAI-compatible 或本地模型 |    人工/凭据    |      人工/凭据      | 人工/凭据 | 人工/凭据 |  人工/凭据   |   按能力   |

每格记录：provider、模型、成功/失败、错误摘要、截图或会话标题。真实 provider 调用可能
产生费用，必须先取得明确授权；没有凭据时不得用假结果勾选。

## 动效、语言与原生窗口

- 编辑动画打开：空白首写、已有文本改写、Stop、Accept/Reject 各一次；确认无 review bar
  闪现，焦点留在输入框。
- 编辑动画关闭：重复同一组，确认文本仍可见且不需要等待动画。
- 系统减弱动效打开：重复同一组，确认无打字机、无强制滚动，结果一次出现。
- 十种界面语言：抽查空面板启动器、Write/Review 提示、关闭确认、停止/错误播报、Project &
  memory 和 Settings 分组路径。
- Windows 原生：独立聊天窗口的打开/关闭/置顶/跟随标签、焦点、IME、原生文件对话框和
  无标题草稿自动保存；浏览器不能替代这些检查。

## 当前记录

- 2026-12-20：自动基线通过（见上）；真实 provider、动效人工和 Windows 原生人工项尚未执行，
  需要发版前补跑。
