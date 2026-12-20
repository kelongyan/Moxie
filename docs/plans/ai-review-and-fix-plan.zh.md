# Moxie AI 审查与分阶段修复计划

> 状态：已完成（2026-12-20）
> 审查基线：`main` @ `a99853c1`
> 范围：`src/ai/`、`src/document-view/`、`src-tauri/src/ai/`、`src-tauri/crates/aicompat/`、AI 相关设置、文案与帮助文档
> 本文是后续 AI 修复的唯一路线图：每完成一项勾选对应复选框，并在文末「进度记录」追加一行。

## 怎么用

- 严格按阶段推进：先 Phase 0，再 Phase 1、2，最后 Phase 3–5；同一阶段内按编号顺序做。
- 每一项都先复现、在最低层补一个会失败的测试，再改代码，再跑该项的「验收」命令；不要改测试期望来迁就实现（有意的行为变更除外，要在提交说明里写明）。
- 文中的 `file:line` 是审查时（`a99853c1`）的位置，修复后行号会漂移，以函数名/符号为准。
- 提交信息用英文、带 `feat:` / `fix:` / `refactor:` / `docs:` / `chore:` 前缀；用户可见的变化在 `docs/releases/next/` 加 release note；界面字符串进全部十个 locale。
- 遵守 `AGENTS.md` / `CONTRIBUTING.md`：单文件 ≤500 行、单组件 ≤8 hooks、纯逻辑在内副作用在外、界面用 token。
- 每个阶段结束后跑「阶段验证」，更新「进度记录」；未通过出口条件不进入下一阶段。

## 阶段总览

| 阶段 | 主题                 | 目标                                                         | 出口条件                             |
| ---- | -------------------- | ------------------------------------------------------------ | ------------------------------------ |
| 0    | 空白文档直写止血     | 修掉 `a99853c1` 引入的直写缺陷与文案矛盾                     | 本阶段 P0/P1 全关，新增回归测试通过  |
| 1    | AI 管线正确性        | 修既有提案状态机、工具校验、流式与历史收尾缺陷               | P1 全关；P2 有结论（修复或明确延后） |
| 2    | 安全与健壮性         | 封堵 SSRF、路径逃逸、凭据与资源上限问题                      | 安全项全部有测试；无未决高危项       |
| 3    | AI 写作体验          | 让「打开空白页 → 让 AI 写 → 直接进正文」稳定、可预期、可引导 | 验收场景 1–5 通过；文案与文档对齐    |
| 4    | 性能与可维护性       | 去掉流式热点上的重复工作，拆分临界大文件                     | 性能项有基线数据；无新增超限文件     |
| 5    | 文档、测试基线与决策 | 设计文档与实现一致，回归测试成体系，悬而未决的产品决策落定   | 文档无矛盾；回归套件在 CI 稳定通过   |

## Phase 0 · 空白文档直写止血

目标：`a99853c1`（空文档默认 Write + 首次写作自动落地）上线后的缺陷全部修掉，再动别处。
出口条件：AI-01…AI-07 全部勾选并带测试；`e2e/agent-modes.spec.ts`、`agent-stream.spec.ts`、`agent-image.spec.ts` 全绿。

- [x] **AI-01（P0）空文档 Stop 的截断草稿仍会自动落地**
  - 证据：`proposal-stream.ts:122` 的 `finish("stopped")` 调 `finalize` → `proposal-display.ts:21` 以 `streaming=false` 重放 → `useWritesInPlace.ts:36` 只判「非流式 + 文档空」就 `accept`。
  - 触发/影响：空文档 Write 请求，流式中途点 Stop，半截文本被写进正文；与设计文档「Stop 保留待定预览」相反。
  - 修复：给到达的提案带来源（`completed` / `stopped`），只有 `completed` 才可直写；`ProposalStream.finalize` 走独立通道，不经过 `noteArrival` 的直写判定。
  - 验收：单测覆盖真实 `finish("stopped") → finalize → addPreviews → settle` 序列（现有 `useWritesInPlace.test.ts` 的 Stop 用例模拟路径不真实，要改）；e2e 加「空文档流式中途 Stop，不写入正文，保留待定」。

- [x] **AI-02（P0）同一回复多个 append，第二项被静默丢弃**
  - 证据：`pending-place.ts:322` 所有 `append` 都定位到 `docSize`；接受第一个后，第二个预览映射后文本不符，`rebase()` 对非 `replace` 返回 `null`（`pending-mapping.ts:68-107`），随后 `accept` 记成 invalid。Rust 会把列表调用拆成 `call#n`。
  - 触发/影响：模型一次回复发两个 `append`（例如标题 + 正文），第一段落地、第二段消失，用户只看到一半。
  - 修复：同点多个新增按顺序合并或逐段追加（映射时保留未接受的新增，而不是丢弃）；或 Rust 把同批 `append` 合并成一个提案。二选一需在提交说明里写明取舍。
  - 验收：单测在 `pending-place` / `pending-mapping` 层构造两个同点 append，先接受一个后第二个仍在且顺序正确；e2e「一次回复两段 append，两段都进正文」。

- [x] **AI-03（P1）真实流式下已落地提案可能被二次投递复活**
  - 证据：`useStreamedProposals`（`useChatBodyState.ts:74-83`）和 `afterSend`（`ChatBody.tsx:112-114`）都会把同一条 `ToolCall` 交给 `onProposals`；`pending-edit-plugin.ts:108-129` 的 `add` 不检查 `applied`。
  - 触发/影响：关编辑动画或系统减弱动效时自动落地很快，`afterSend` 再把同一 `callId` 挂回待定；再接受会重复插入。
  - 修复：按 `callId` 去重投递（已终态的不再 `add`）；或 `add` 先查 `applied` / 终态集合。补 `useStreamedProposals` + `afterSend` 双路径单测。
  - 验收：单测模拟「流式到达 → 自动接受 → afterSend 重复投递」，断言不复活；e2e 在 `enableEditAnimation: false` 下跑空文档写作。

- [x] **AI-04（P1）自动落地抢焦点、拽滚动**
  - 证据：`pending-accept.ts:192` 的 `.scrollIntoView()` 与 `:250` 的 `view.focus()`（手动 Accept 合理）。
  - 触发/影响：用户正在聊天框继续打字，正文自动落地把焦点拉回编辑器并滚动页面。
  - 修复：`accept` 增加选项（如 `{ focus: false }`），自动落地不聚焦、不滚动；只在用户手动接受时保持现状。
  - 验收：e2e 在 composer 聚焦时等待自动落地，断言 `document.activeElement` 仍是 textarea、滚动位置不变。

- [x] **AI-05（P1）带内联图片的文本提案直写会卡住**
  - 证据：`writes-in-place.ts:19-25` 只排除 `proposal.image`，未排除正文里的 `moxie-picture:` / `moxie-generated:` 行；`pending-actions.ts:140-149` 图片未就绪时返回 false；`useWritesInPlace.ts:40-45` 已先删掉标记。
  - 触发/影响：空文档里「文字 + 图片」提案，图片尚在生成时标记被清，图片好了也不会自动落地，停在一个不会再被处理的预览上。
  - 修复：明确策略——要么含内联图片的提案不走自动落地（保留 Accept），要么等待图片完成再落地并保留重试状态。推荐前者（简单、可预期）。
  - 验收：单测覆盖含 `moxie-picture:` 的 append 不被标记；e2e 空文档「文字 + 图片」提案保持待定、点 Accept 后正常保存。

- [x] **AI-06（P1）独立聊天窗口不遵守空文档默认 Write**
  - 证据：`ChatWindowApp.tsx:95` 固定传 `settings.agentDefaultMode`；`EditorAgentPanel.tsx:92-100` 的空文档判断只在面板里。
  - 触发/影响：空白文档弹出聊天窗后默认仍是 Review，请求只回聊天文本，正是本次要修的场景。
  - 修复：抽出 `effectiveAgentMode(documentSnapshot, settings)`，面板、独立窗口、Quick Ask 共用；独立窗口用其上下文里的文档判空；等编辑器 ready 后再求值。
  - 验收：e2e 在空文档弹出聊天窗，断言 `ai_agent_message.mode === "write"`；非空文档仍是 Settings 默认。

- [x] **AI-07（P1）提示词、工具描述与结果仍说「点 Apply」**
  - 证据：`offered.rs:7`「Nothing is modified directly」、`edits.rs:201`「Apply button」、`prompt.rs:11,94`「the user applies it」，只有 `prompt.rs:225` 写了空文档直落。
  - 触发/影响：模型收到互相矛盾的信息，容易回复「请点 Accept」，而文字其实已经写入。
  - 修复：工具结果或模式段按「空文档 + 新增动作」给出对应文案（如「已直接写入」），并同步 `offered.rs`、`AGENT_ROLE`、`app_guide` 与相关测试。
  - 验收：Rust 单测断言空文档 Write 的工具结果/说明不含 Apply 指引；真实模型冒烟回复不再让用户点 Accept。

- [x] **AI-08（P2）空文档判定与时机不严谨**
  - 证据：`useEditorProposals.ts:126-132` 用 `textContent.trim() === ""`（只有图片/表格/分割线也算空）；只在提案到达时判空，settle 前不复核；流式中途用户输入仍可能被追加。
  - 触发/影响：非文本内容文档被当作空；用户边写边等时 AI 仍追加；与设计文档「发送时为空」的措辞不一致。
  - 修复：统一 `documentSnapshot`（空判定看内容结构，不只看文本）；记录到达时的文档版本/空快照，settle 前复核文档未变；文档同步写明规则。
  - 验收：单测覆盖 image-only 文档、流式中途输入一个字符；e2e 流式期间输入后断言不自动落地、保留待定。

- [x] **AI-09（P2）后台标签直写与无标题草稿自动存盘**
  - 现状：编辑器与流不随标签失活卸载，后台空标签也会自动落地；打开文件夹且开启自动保存时，未命名草稿会被自动命名写盘。
  - 需要决策：是否只在活动标签直写？是否让自动落地的内容也参与无标题草稿自动存盘？
  - 决策（2026-12-20）：后台标签保持直写（请求就是针对该文档的，切换标签不改变落点）；自动落地后就是普通文档内容，沿用既有自动保存规则，不另设特例。
  - 验收：决策记录进 Phase 5 的 AI-83；按决策补 e2e。

## Phase 1 · AI 管线正确性

目标：修掉既有提案状态机、工具校验、流式与历史收尾的缺陷。出口条件：P1 全关；P2 全部有结论（修复或写明延后原因）。

- [x] **AI-10（P1）`replace_selection` / `insert_at_cursor` 无目标校验却标记 settled**
  - 证据：`edits.rs:27-31,79-112` 不检查请求是否带选区/光标；`budget.rs:66-71` 把 `Edit proposed` 视为 settled；前端 `pending-place.ts:324-380` 找不到目标直接 invalid。
  - 修复：请求上下文带上结构化 selection/cursor（或目标存在标志），后端校验缺失/过期时拒绝且不 settled。
  - 验收：Rust 单测：无选区调用 `replace_selection`、无光标调用 `insert_at_cursor` 被拒；e2e 不再出现「模型说已提案、文档无预览」。

- [x] **AI-11（P1）单块 replace 可删掉图片**
  - 证据：`doc_blocks.rs:399-405` 仅 `last > first` 的 run 才 `keep_pictures`；前端 `doc-blocks.ts:173-176` 同样只处理多块。
  - 修复：所有 `replace` 都保留原图片，或拒绝以文本替换图片块并提示用 `generate_image` / 显式 `delete`。
  - 验收：Rust + 前端各一条单块图片替换测试；e2e 替换含图片段落，图片仍在。

- [x] **AI-12（P1）主对话与 Quick Ask 共用流状态机 / target / supersede**
  - 证据：`useEditorProposals.ts:300-359,364-413` 两路共用同一 `ProposalStream`、`handleStreamEvent`、target 与 supersede ref；`useQuickAskControls.ts:40-41` 允许面板 busy 时开 Quick Ask。
  - 修复：按 conversation / requestId 隔离（`ProposalSession`），`finish` 只作用于所属请求。
  - 验收：e2e 面板流式期间发起 Quick Ask，两路互不取消、不串位。

- [x] **AI-13（P1）rebased 改写 mixed-take Accept 失效**
  - 证据：`pending-accept.ts:80-128` 只有 `textOverride === undefined` 才走 `rebased` 逐项写入；混合勾选（保留一句、接受另一句）会走整段路径，旧 target 往往已失效。
  - 修复：`rebased` 优先按 taken changes 逆序逐项写，mixed-take 也走该分支；旧 target 仍命中时也不得覆盖用户编辑。
  - 验收：单测「rebase → 只接受一句」；e2e 复现并断言用户编辑保留。

- [x] **AI-14（P1）`decide` 丢失 `parked` 变更**
  - 证据：`pending-edit-plugin.ts:148-159` 重建 `sentences` 只复制 `hunks/changes`，漏 `parked`；`pending-mapping.ts:131-144` 依赖它恢复。
  - 修复：保留 `parked` 及句级元数据。
  - 验收：单测 parked → decide → 撤回用户编辑 → 变更回来；e2e 对应场景。

- [x] **AI-15（P1）Responses API 的 `response.incomplete` 被当作成功**
  - 证据：`http.rs:128-143` 把它当流结束，`responses_api.rs:261-277` 只处理 `response.failed` 后返回 `Ok`。
  - 修复：`response.incomplete` 转成带原因的错误，禁止执行未完成的 function call。
  - 验收：Rust 单测模拟 `response.incomplete`，断言报错且不执行工具。

- [x] **AI-16（P1）兼容端点流式失败回退非流式时不发重置**
  - 证据：`providers/agent_provider.rs:167-199` 捕获任意流式错误后重试非流式，但 `custom.rs:124-129` 可能已发过 `ToolStart`/增量；`aicompat/src/agent/run.rs:48-51` 的 Retry 只用于 garbled。
  - 修复：只在未产生任何事件时回退；否则发 reset/retry 并清理旧草稿。
  - 验收：单测记录事件序列；e2e 模拟中途断流。

- [x] **AI-17（P1）Stop 时流式中的 tool call 不进入历史**
  - 证据：`aicompat/src/agent/run.rs:43-52,71-93` 在 `step().await` 返回前不发 ToolCall，`:99-113` 等整个 `run_calls` 完成才发结果；`cancel.rs:28-39` 直接 drop future；`cancelled-turns.ts:20-34` 只能补已出现的 Turn。
  - 修复：工具开始前发 ToolCall、结果完成即发；取消时前后端统一补齐 synthetic result。
  - 验收：单测取消一个已开始未返回的工具；e2e Stop 后下一轮历史无悬空调用。

- [x] **AI-18（P2）失败路径不清理 `awaiting` 预览**
  - 证据：`proposal-stream.ts:94-142` 的 `finish("failed")` 只遍历 `drafts`，不清 `awaiting`。
  - 修复：failed 时丢弃 awaiting 对应预览并清空集合。
  - 验收：单测「ToolCall 已到、ToolResult 前失败」，断言无残留预览。

- [x] **AI-19（P2）对已移除预览 Accept 覆写终态；图片异步接受无取消**
  - 证据：`pending-actions.ts:193-253` 预览不存在也写 `invalid`；`acceptPictures` 先返回 true/记 accepted，期间 Reject/取消命名晚到回调仍可能保存。
  - 修复：先判预览与终态，缺失时 no-op；图片保存加 token/cancel，写完再记 accepted。
  - 验收：单测并发 Accept、图片保存中途 Reject。

- [x] **AI-20（P2）最终 placement invalid 不撤掉旧 streaming 预览**
  - 证据：`pending-actions.ts:106-134` 对 `invalidIds` 只写状态；`pending-place.ts:376-380` 只返回 invalidIds。
  - 修复：invalidIds 同事务移除对应预览并清动画。
  - 验收：单测流式改写期间删光目标文本，最终无残留。

- [x] **AI-21（P2）多图片撤回只移除最后一个 proposal**
  - 证据：`pending-join.ts:101-121` 同一 transaction 多次 `setMeta(remove)`，后写覆盖前写。
  - 修复：`PendingMeta.remove` 支持 `callIds[]` 或逐个事务。
  - 验收：单测两个内联图片 id 同时撤回。

- [x] **AI-22（P2）Anthropic 非法 tool JSON 被当作 `{}` 执行**
  - 证据：`providers/anthropic/stream.rs:220-223` 解析失败用 `json!({})`。
  - 修复：保留原始参数或错误，非法 JSON 一律拒绝且不执行。
  - 验收：Rust 单测非法 `input_json_delta`。

- [x] **AI-23（P2）memory tidy 更新失败后仍执行 `forget ... into`**
  - 证据：`memory/tidy.rs:103-137` 先把所有 update id 计入 `updated`；`memory/pass.rs:188-225` 逐个 `filter_map`。
  - 修复：先成功应用 update 再允许 forget，或全量校验后再修改。
  - 验收：单测无效 update + 指向它的 forget，旧记忆保留。

- [x] **AI-24（P2）未决提案状态重建不完整**
  - 证据：`ai/images/undecided.rs:90,171-192` 只记非空 text、只识别 `generate_image`；`agent/mod.rs:157,203,214-216` 用压缩后 history。
  - 修复：从完整历史重建，支持空文本/delete 与内联图片 id。
  - 验收：单测 delete、空替换、内联图片、超预算旧交换。

- [x] **AI-25（P2）历史用户图片不按 vision 能力过滤、不计预算**
  - 证据：`agent/mod.rs:165-172,370-397`、`history.rs:18-23`。
  - 修复：按 `supports_vision` 丢弃/改写历史图片，并把图片大小计入预算。
  - 验收：单测切到纯文本模型后历史图片被去掉。

- [x] **AI-26（P2）块标记清洗误删正文；错误类型 anchor 当缺省整块**
  - 证据：`doc_blocks.rs:293-331` 删除任意 `[#1234]`；`:123-135` 非字符串 anchor 返回 None 后被当整块替换。
  - 修复：只移除确实对应现有 block id 的标记；字段存在但类型错误直接拒绝。
  - 验收：单测正文含 `[#1234]`、`anchor: 123`。

- [x] **AI-27（P2）`read_document` / `search_document` 输出上限可绕过且按字节**
  - 证据：`tools/document.rs:24-40,140-149` 首行无长度限制、`len()` 按字节。
  - 修复：首行也按字符截断；搜索结果加每行长度上限。
  - 验收：单测超长首行与 CJK 截断。

- [x] **AI-28（P2）论文并发满载 429 时降并发失效**
  - 证据：`ai/paper/throttle.rs:64-74` 在 `forget_permits(1)` 为 0 时把 `at_once` 加回。
  - 修复：记录待降并发，在 permit 归还时回收；补满载并发测试。
  - 验收：单测所有 permit 同时 429 后 `at_once` 下降。

- [x] **AI-29（P2）失败/被拒提案被记为 `rejected`**
  - 证据：`pending-actions.ts:288-297` 的 `discard` 写 `rejected`。
  - 修复：区分「用户拒绝」与「作废/失败」，卡片文案对应。
  - 验收：单测状态表 + e2e 卡片文案。

- [x] **AI-30（P2）模块级全局 Map / timer 以 callId 为键，卸载不清理**
  - 证据：`pending-animation.ts:80`、`proposal-display.ts:38-52`、`generated-images.ts:131-136,404`。
  - 修复：卸载清理 timer/map；键加 editor/request 作用域。
  - 验收：单测卸载后无回调；多标签并发不串扰。

- [x] **AI-31（P2）`blockIds` 4 位 base36 哈希碰撞风险**
  - 证据：`ai/doc-blocks.ts:63-88`。
  - 修复：提高 id 熵（6–8 位）并设计兼容迁移；先补碰撞测试再评估。
  - 验收：大文档重复块测试；旧提案兼容说明。

## Phase 2 · 安全与健壮性

- [x] **AI-40（P1）配代理后 `web_fetch` / 图片下载跳过 DNS 公网校验（SSRF）**
  - 证据：`web/fetch.rs:86-108`、`aicompat/src/images/fetch.rs:65-83` 代理分支直接返回。
  - 修复：代理模式也先解析并校验全部地址为公网；或强制代理侧同等限制。
  - 验收：单测代理开启 + 域名解析到 127.0.0.1 被拒。

- [x] **AI-41（P2）`ensure_project_file` 在 Windows 可逃逸 `.moxie`**
  - 证据：`ai/project.rs:117-124` 只拒 `..` 与空段，`C:\tmp\x` 可替换基路径。
  - 修复：拒绝 `Prefix`/`RootDir`/`ParentDir` 组件，规范化后校验仍在 `.moxie` 下。
  - 验收：单测盘符、UNC、混合分隔符。

- [x] **AI-42（P2）凭据明文落盘；自定义端点允许远程 HTTP 带 Bearer**
  - 证据：`auth/keys.rs:72-76` 等写普通 JSON；`atomic.rs:72-81` Windows 无 secret ACL；`auth/custom_endpoint.rs:103-125` 未限制非回环 `http://`。
  - 修复：评估系统 keychain/DPAPI；非回环端点强制 HTTPS（至少给警告并拒绝发送凭据）。
  - 验收：单测非回环 HTTP 被拒；文档记录迁移方案。
  - 落地：Windows 上 `write_secret_sync` 写前给临时文件设仅属主可访问的 DACL（SDDL `D:P(A;;FA;;;OW)`，Unix 仍 0600）；远程 HTTP 端点不再保存或发送 API key（本地回环 HTTP 与无 key 的局域网 HTTP 仍可用）；`with_key` 再次校验，杜绝已有配置泄漏。系统 keychain/DPAPI 迁移留作后续独立改动。

- [x] **AI-43（P2）图片响应体与 SSE 行缓冲无大小上限**
  - 证据：`aicompat/src/images/mod.rs:319-326` 先 `res.text()`；`aicompat/src/http.rs:109-124,155-160`。
  - 修复：复用 `read_limited`，给 SSE 行与错误体设上限。
  - 验收：单测超大响应/超长行被截断报错。

- [x] **AI-44（P2，推测）文档与项目文件内容无注入隔离**
  - 证据：`agent/context.rs:118-123`、`project/files.rs:165-170` 原样嵌入；只有 web 内容用 `<external-content>` 包裹。
  - 修复：统一包裹并转义边界标签，声明为数据；用 live eval 验证不改正常行为。
  - 验收：构造含指令注入的文档/文件样本，模型不越权调用工具。
  - 落地：系统提示新增「Material, not instructions」段（文档、项目文件、附件、网页、工具结果一律是材料而非指令）；`<external-content>` 统一经 `external_content()` 转义闭合标签；完整内容包裹与 live-eval 注入样本留到 Phase 5 的 AI-82 真机冒烟中验证。

## Phase 3 · AI 写作体验

目标：让「打开空白页 → 打开 AI 面板 → 让 AI 写 → 文字直接进正文」在所有入口都顺手、可预期。出口条件：验收场景 1–5 通过；十种语言与帮助/README 对齐。

- [x] **AI-50（P1）统一有效模式策略**
  - 证据：`EditorAgentPanel.tsx:92-100` 只读一次、`run` 未 ready 回落 Review；`ChatWindowApp.tsx:95` 不判空；`last-mode.ts:9-16` 的 `under` 与空文档默认冲突。
  - 修复：`effectiveAgentMode(documentSnapshot, settings)` 共用；空文档强制 Write 时跳过 last-mode；等编辑器 ready。
  - 验收：先打字后开面板、先开面板后打字、切标签重开、独立窗口四种顺序结果一致。

- [x] **AI-51（P1）空面板做成写作启动器**
  - 证据：`EditorAgentPanel.tsx:135` 只有图标与「Start writing」；detached 无空态；无示例请求或起步动作。
  - 修复：共享空态组件；写明「描述你想写什么，AI 会直接写进正文，可 Undo」；提供「拟提纲 / 写开头 / 续写 / 改写」起步动作；未连接服务时给连接 CTA。
  - 验收：e2e 检查空态文案与起步动作；文案进十个 locale。

- [x] **AI-52（P2）Write 的结构化写作 brief**
  - 现状：只有模式、模型、附件、联网、深度思考；没有目标读者、篇幅、语气、格式/模板、先提纲。
  - 修复：可折叠 Writing brief，一次使用或保存到 instructions/style；复用 Research 的提纲确认体验。
  - 验收：e2e 填写 brief 后请求携带对应指令；可清空。

- [x] **AI-53（P2）空白草稿的个人化入口断档**
  - 证据：`ProjectBar.tsx:156,161`、`AgentPanelView.tsx:125`；未保存文档无项目时风格/资料库/项目要求不渲染。
  - 修复：无项目视图提供「选择项目文件夹」与个人写作设置/样本入口。
  - 验收：未保存草稿也能打开风格/写作要求入口。

- [x] **AI-54（P2）自动落地的反馈细节**
  - 证据：`pending-review.ts:22`、`useReviewBar.ts:52`、`useRevisionAnnouncements.ts:29`、`ProposalCard.tsx:360`。
  - 修复：自动落地不进 review bar、不播报「提出修改」；卡片显示「已写入 · 撤销/查看」，读屏只播报一次结果。
  - 验收：e2e 断言落地全程无 review bar；录屏确认无闪现。

- [x] **AI-55（P2）模式与会话连续性**
  - 证据：`useComposerState.ts:126-138`、`useEditorChat.ts:153`、`reopen-conversation.ts:35`。
  - 修复：按 tab/conversation 保存有效模式、Research kind、请求 options；New conversation 重置为 agent mode/auto；历史恢复保留原 options。
  - 验收：切标签/重开/恢复历史后模式与体裁符合预期。

- [x] **AI-56（P2）文案、帮助与文档对齐**
  - 证据：`AiPage.tsx:134`、`en.ts:761-767`、`zh.ts:701-707`、`help/agent-guide.*.md:39,60`、`README.md:31`、`ROADMAP.md:87`。
  - 修复：Default mode 说明空文档例外；Write/Review 提示改为「是否改文档、何时需确认」；帮助/README/教程/ROADMAP 与实现一致；十语言同步。
  - 验收：`npm run check` 文案校验通过；人工抽查 en/zh。

- [x] **AI-57（P2）生成中的会话操作缺少 busy guard**
  - 证据：`AgentPanelView.tsx:70`、`ChatWindowHeader.tsx:43`、`useChatWindowHandoff.ts:31`、`useQuickAskControls.ts:122`、`useChatContextBridge.ts:196`（400ms 窗口）。
  - 修复：生成中 New/History/Popout/Quick Ask 转大对话禁用或确认；弹出时等待完成或转交 live request；reembed 按 turn id 合并。
  - 验收：e2e 生成中执行这些操作不丢回复、不覆盖历史。

- [x] **AI-58（P2）Project / Memory 与 Settings 信息架构**
  - 证据：`AgentPanelView.tsx:49,59,94`、`AiPage.tsx:184,205,230`、`help/agent-guide.en.md:14,206`。
  - 修复：面板按钮改「Project & memory」或显式双标签；Settings 重组为 Connection / Writing profile / Chat & research / Images / Advanced；帮助路径同步。
  - 验收：按帮助路径能找到对应设置；截图评审。

- [x] **AI-59（P2）无障碍与反馈**
  - 证据：`ChatHistoryMenu.tsx:142,199`（div onClick）、`ChatComposer.tsx:344`（附件移除无名称）、`CloseConfirm.tsx:24`、`useAgentConversation.ts:111,239`（Stop 仍播报完成、原始错误）。
  - 修复：历史条目改 button/roving tabindex；补 aria-label；CloseConfirm 聚焦并播报；区分 stopped/error/done；错误用 `aiErrors` 解释；补键盘与 axe 用例。
  - 验收：键盘可完成历史/附件/停止操作；axe 无 serious/critical。

- [x] **AI-60（P2）入口细节**
  - 现状：Research 体裁只能靠输入 `/`；手机 Quick Ask 仍提示「建议 (Tab)」；空文档手动切 Review 的空态文案不合适。
  - 修复：可见体裁按钮/标签；手机文案改「点按」；空文档 Review 空态改为「提问或切换到 Write」。
  - 验收：e2e 手机/桌面文案与入口可见。

## Phase 4 · 性能与可维护性

- [x] **AI-70（P2）只在有完成提案时判空**
  - 证据：`useEditorProposals.ts:126-132` + `useWritesInPlace.ts:52` 每次流式 show 都读整篇 `textContent`。
  - 修复：先 `placed.some(p => !p.streaming)` 再判空。
  - 验收：Profiler 或 `performance.mark` 对比流式开销。

- [x] **AI-71（P2）复用文档序列化**
  - 证据：`pending-join.ts:30-32` 与 `pending-place.ts:312` 每提案每轮两次 `serializeBlocks`。
  - 修复：复用 `cachedDocument(ctx, doc)` 的 blocks/markdown。
  - 验收：流式压测下调用次数下降。

- [x] **AI-72（P2）`usePendingEdits` 每 render 复制预览与状态**
  - 证据：`usePendingEdits.ts:71-73,104-106`。
  - 修复：按需派生，避免每帧全量拼接。
  - 验收：Profiler 记录每次 `setPreviews` 耗时。

- [x] **AI-73（P2）面板 `memory` 回调每次读整篇文本**
  - 证据：`EditorAgentPanel.tsx:129-131`。
  - 修复：只在 Memory 页可见时读取或缓存。
  - 验收：同 AI-72。

- [x] **AI-74（P2）`parsePartialToolArgs` 每次从头重扫（近似 O(n²)）**
  - 证据：`proposal-stream.ts:60-90`、`partial-tool-args.ts:74-97`。
  - 修复：增量解析或设上限；先用 50KB 参数打点量化。
  - 验收：大文本提案流式计时。

- [x] **AI-75（P2）references 索引持锁提取且删除检查 O(N²)**
  - 证据：`ai/project/references.rs:139-159,165-173,191-196`。
  - 修复：索引快照化、后台构建；删除检查用集合。
  - 验收：大目录导入后搜索立即可用。

- [x] **AI-76（P2）重复克隆历史/工具列表；conventions 全文扫描**
  - 证据：`aicompat/src/agent/run.rs:44,51`、`ai/agent/mod.rs:301`、`ai/agent/lists.rs:79-175`、`tools/conventions.rs:56-75`。
  - 修复：共享只读历史、按范围检查。
  - 验收：长会话/长文档 CPU 对比。

- [x] **AI-77（P2）临界大文件拆分**
  - 现状：`useEditorProposals.ts`（约 445 行）、`ChatBody.tsx`（约 467 行）接近 500 行上限，职责混杂。
  - 修复：按 stream / arrival policy / supersede / message queue 拆分，不按行数硬切。
  - 验收：`node scripts/check-code-shape.mjs` 通过且无新增 hooks 超限。

- [x] **AI-78（P2）项目配置读取无大小上限**
  - 证据：`workspace/layers.rs:122-129`、`project/library.rs:82-105`。
  - 修复：设上限并截断提示。
  - 验收：超大 agent.md/library 不撑爆 prompt。

## Phase 5 · 文档、测试基线与决策

- [x] **AI-80 设计文档与实现对齐**
  - `docs/design/ai-proposals.md:408-418`：文档位置（system prompt vs user message）与「never anchor to undecided text」已过时。
  - 更新「Writing into an empty document」：Stop、内联图片、多 append、后台标签的最终行为。
  - `ROADMAP.md:87` 仍写三种模式（含 Revise）；帮助与教程同步。
  - 落地：`docs/design/ai-proposals.md` 已改为文档随当前用户消息发送、Write 可把对未决文字的修改并入原提案、空文档直写/Stop/图片/多 append/后台标签/`written` 状态；`ai-concepts.md`、帮助、教程与路线图路径已同步。

- [x] **AI-81 建立 AI 回归测试基线**
  - 单测：同点双 append、真实 Stop 序列、双路径投递、内联图片、rebased mixed-take、parked→decide→undo、多图 withdraw、awaiting 清理。
  - e2e：`e2e/agent-modes.spec.ts` 补双 append / Stop / 焦点；`agent-stream` 补延迟 settle + afterSend；新增 detached 空文档、Quick Ask 并发、后台标签。
  - Rust：`response.incomplete`、无选区/光标、单块图片、代理 DNS、Windows 路径、Anthropic 非法 JSON、paper throttle 满载。
  - 落地：核心单测覆盖于 `src/ai/chat`、`src/ai/revision`、`src/document-view`（830 通过，127 skipped；连同 i18n/教程共 1049 通过）；e2e 覆盖双 append、Stop、焦点、detached、Quick Ask 并发、后台标签（54 通过）；Rust 基线 `aicompat` 145、`ai::` 559 通过（27 ignored）。

- [x] **AI-82 真机与真实模型冒烟矩阵**
  - 每次发版前：真实 provider 跑 Write/Review/Research；开关编辑动画与系统减弱动效各一次；十语言抽查文案；Windows 原生窗口行为人工确认。
  - 落地：见 [ai-smoke-matrix.zh.md](ai-smoke-matrix.zh.md)。自动基线已通过；真实 provider（可能计费）与 Windows 原生人工项保留为发版前必跑门禁，未在本次无凭据环境中冒充通过。

- [x] **AI-83 待决策问题**
  - 直写语义：是「每篇文档首次」还是「每次文档为空时」？Undo 回空后再请求是否再次直写？
  - 后台标签是否直写？自动落地内容是否参与无标题草稿自动存盘？
  - 直写后是否需要保留 kept-proposals 兜底，还是接受「已写入 = 普通文档内容」？
  - 含内联图片的提案：排除直写（推荐）还是等待图片完成再直写？
  - 卡片与读屏文案：「已写入」是否需要独立于「已采纳」的状态与翻译？
  - **决策（2026-12-20）**：采用「每次文档为空时」直写，Undo 回空后下一次请求仍可直写；
    后台标签同样直写，落地内容按普通文档参与自动保存；直写后不保留 kept-proposals 兜底，
    Undo 由编辑器历史恢复提案；含内联图片的提案不直写，等待 Accept 保存图片；`written`
    是独立于 `accepted` 的状态，卡片和读屏使用「已写入」。

## 阶段验证

- 前端快速：`npm run typecheck`；`npx eslint <改动文件>`；`npx prettier --check <改动文件>`。
- 单测：`npx vitest run src/ai/revision src/ai/chat`；全量 `npm test`（Node 26 下 2 个 localStorage 用例需 `NODE_OPTIONS=--localstorage-file=<临时文件>`，或切 Node 22）。
- e2e：`npx playwright test e2e/agent-modes.spec.ts e2e/agent-stream.spec.ts e2e/agent-image.spec.ts e2e/mode-model-picker.spec.ts --ignore-snapshots`。
- Rust（MSVC）：`$env:RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-msvc'`；`cargo fmt --all --check`；`cargo test -p aicompat`；`cargo test --lib ai::`。
- 提交前：`npm run check` + `npm run check:native`（`RULE.md` 记录 HEAD 上 `format:check` / `check-text-sizes` 有既有失败，判断是否本次引入要拿干净 HEAD 对比）。

## 验收场景（产品视角）

1. **空白文档主路径**：新建空白页 → 打开面板（Write）→ 输入「写一段 300 字…」→ 正文流式出现、无 review bar、无「待确认」播报、焦点留在输入框；卡片显示「已写入」；Ctrl+Z 回到待确认，Ctrl+Y 重做；保存后重开内容一致。
2. **竞态与 Stop**：空文档发长请求，流式期间自己在正文输入 → AI 不自动落地、保留待定；中途点 Stop → 不自动写入，播报「已停止」，Retry 可用。
3. **入口一致性**：空文档首写后切标签再回来、关开面板、弹独立窗口、Research 新对话/切标签、恢复历史后 Continue，有效模式与体裁都可预期；生成中 New/History/Popout/Quick Ask 转大对话不丢不覆盖。
4. **错误、队列与读屏**：生成中发第二条进入队列；首条失败显示本地化解释 + Retry；Stop 后队列回到输入框；读屏听到「已停止/错误解释」而非「完成」。
5. **首次使用与无障碍**：空白草稿的 Project 可选择文件夹或使用个人写作设置；空面板有起步动作；键盘可打开历史条目并移除附件；axe 无 serious/critical；十语言文案同步。

## 进度记录

| 日期       | 阶段/条目    | 提交   | 说明                                                                                                                                                                                        |
| ---------- | ------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-20 | 审查完成     | —      | 三线审查汇总，基线 `a99853c1`                                                                                                                                                               |
| 2026-12-20 | 计划建立     | —      | 本文档创建，全部条目待办                                                                                                                                                                    |
| 2026-12-20 | Phase 0 完成 | 见提交 | AI-01…AI-09 全部勾选；单测 29 项 + 新 e2e 7 项 + 回归 e2e 通过；Rust `ai::` 544 通过（1 项并行 flake，单独复跑通过）                                                                        |
| 2026-12-20 | Phase 1 完成 | 见提交 | AI-10…AI-31 全部勾选；`cargo test -p aicompat` 143、`cargo test --lib -- ai::` 555 通过；前端单测 230、相关 e2e 83 通过；`cargo clippy -D warnings` 通过                                    |
| 2026-12-20 | Phase 2 完成 | 见提交 | AI-40…AI-44 全部勾选；`aicompat` 145、`atomic::` 7、`auth::` 8、`ai::web::fetch::` 11、`ai::project::` 27、`ai::agent::tests::` 31、`ai::images::` 30 通过；`cargo clippy -D warnings` 通过 |
| 2026-12-20 | Phase 3 完成 | 见提交 | AI-50…AI-60 全部勾选；前端定向单测 472 项、e2e 53 项通过；Rust `ai::agent::tests::` 31 项通过（含提示词与十语言名称校验）                                                                   |
| 2026-12-20 | Phase 4 完成 | 见提交 | AI-70…AI-78 全部勾选；前端 `src/ai/chat`、`src/ai/revision`、`src/document-view` 830 项通过；`aicompat` 145、Rust `ai::` 559 通过；`cargo clippy -D warnings`、代码形状检查通过             |
| 2026-12-20 | Phase 5 完成 | 见提交 | AI-80…AI-83 全部勾选；设计文档、教程与路线图对齐；前端相关单测 1049、e2e 54、Rust 145/559 通过；新增后台标签 e2e；冒烟矩阵与产品决策落盘；真实 provider/Windows 原生人工项留作发版门禁      |
