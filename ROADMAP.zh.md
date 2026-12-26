# 路线图

[English](ROADMAP.md)

这里记录 Moxie 正在做的事，和之后可能做的方向。不写日期是故意的：这是一个单人维护的 Windows 分支，东西做好了再发。

## Moxie 是什么

Moxie 是 CatVinci Studio 的 [Textus](https://github.com/CatVinci-Studio/Textus) 的分支，只维护 Windows 平台：一个 NSIS 安装包，更新时优先走 Gitee，GitHub 兜底。AI 功能、写作规则引擎和下面提到的性能工作都是这个分支自己的。

## 最近完成

- **性能专项**：查找与全部替换、批量编辑、保存往返、启动预热、编辑器内存与长文档光标，均按[性能计划](docs/plans/performance-audit-and-roadmap.zh.md)里的 SLO 实测过。
- **仅 Windows 的发布流程**：更新器优先读 Gitee，失败回落 GitHub，每个安装包按 SHA-256 sidecar 校验；没有更新源/通道选择，也没有 tag 触发的自动发布（见 [releasing.md](docs/dev/releasing.md)）。
- **界面打磨**：窗口栏一行容纳标签页，界面只随界面缩放走，内置主题加入了 Primer。
- **AI 论文代理、十种语言的写作规则、记忆、真实评测框架**：承接自上游并已加固。

## 以后可能做的

都不是承诺；需要出现时再做。

- **更深的 Windows 集成**：按文件记住窗口位置，最近文档跳转列表。
- **更强的项目工具**：AI 的文件工具能像侧栏一样读目录大纲和反向链接。
- **主题格式 v2**：带审核清单的共享主题清单格式，替代现在松散的 CSS 导入。

## 想帮忙？

欢迎 fork 和 PR——先读 [CONTRIBUTING.md](CONTRIBUTING.md) 和 [AGENTS.md](AGENTS.md)。issue 提到 [kelongyan/Moxie](https://github.com/kelongyan/Moxie/issues)。
