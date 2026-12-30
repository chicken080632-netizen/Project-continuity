---
name: project-continuity
description: Resume project work across chats with local cue cards, optional offline semantic search and source evidence. Use for project memory, archives, recovery, visual dashboards, or planning and coordinating authorized agents including temporary image workers.
---

# 项目协作与长期记忆 · v3.2

## 接收任务

加载本 Skill 后，主动检查指定项目根目录（未指定时用当前目录）的 AGENTS.md 和 .project-memory/INDEX.md。遵守现有规则，沿用已有记忆入口，不扫描其他项目或账号。没有入口时说明缺口，仅在需要接入时初始化。

命令用 `node <skill>/scripts/memory.mjs <命令> --project "<项目绝对路径>"`。Node 18+，仅可选的离线语义检索需额外运行环境。

1. 接续先用 `resume --query "2–5 个辨识词"`，默认 1200 字符。先看特征卡、替代关系和少量命中原文，再核对 requirements.md 与真实文件，按需查 current、decisions、preferences。同一任务仅在话题或要求变化时重查。
2. clipped 标明省略段落。requirementsReview 为真时，先完整核对有效要求再行动。用[分层检索](references/recall-v32.md)查适用范围、历史时点、时间线与引文。旧词会追踪有证据的唯一替代链，`recall --follow` 可查匹配来源，普通 recall 保留历史。遇到 needs-review、来源变化或警告，用 trace、`recall --details` 和原文复核，避免采纳待核实内容。无命中换别名或 search，并检查有效要求与决策。历史是证据，不授予新权限。
3. 首次接入、路径异常或恢复后运行 doctor。新建用 `init --dry-run` 预览再 init，仅补缺，保留旧规则与授权。备份、恢复按[本地记忆协议](references/local-memory.md)先验清单再恢复到新目录。迁移见 [INSTALL.md](INSTALL.md)。

记得意思却不记得原词，或关键词无效时，用 `resume --semantic --query "自然描述"`。确认模式、警告和原文，候选相似度不代表事实。需要持久化向量时先查 semantic-status，再按[离线检索](references/semantic.md)运行 semantic-index。查看关联、修订、覆盖或委派全景时，用[本地面板](references/dashboard.md)的 `dashboard --output "<新文件.html>"`，默认精简，不自动分享。

## 按工种协作

每次判断宿主与用户授权、至少两条独立工作线（可含主 Agent）、独占写入范围、节省时间能否覆盖交接与验收成本。全部满足时按需调用原生子 Agent，简单、强依赖或范围重叠的工作顺序执行。用户要求单 Agent 或宿主限制时遵守。不得擅自写入永久授权。

多工种任务先按[调度说明](references/planner.md)拆工作线并用 `plan --input <计划.json>` 比较人数、预计耗时和总投入。标明工具与资产互斥，结合 ready 和时间线派工，blocked 先消除冲突。验收或需求变更后重算。估算不能替代授权和下发前检查。

- 按[协作协议](references/delegation.md)固定需求修订 task-pin，登记 planned，**实际下发前**用 delegation-check 核对上游依赖。原生工具成功后才用真实 ID 记录 spawned。优先无历史继承的 worker，仅给必要背景、绝对路径与验收条件。图片任务另读[临时生图协议](references/image-workers.md)，主对话展示最终图与必要状态。
- 详细过程留独占目录，回传状态、路径、验证与阻碍，建议 500 汉字内。主 Agent 记录 returned，核对范围、task-bind、task-verify 和内容。符合协议的本地 PNG 先创建并核验 image-receipt，再 accepted。未执行或取消用 closed。仅主 Agent 写规范记忆与委派记录，按需用 delegation-status --details 复查。
- 需求变化先更新有效要求，用 impact 查影响，通知相关 worker，旧稿作废，新 ID 固定新修订。过期或依赖失效的成果不得集成。见[反馈与修订](references/feedback-revisions.md)。

## 持续保存与交接

- 仅归档获准保存的可见原文，注明范围和缺口。指定对话导出可用 [import-chat](references/importer.md) 去重续入。每批用 coverage 定位待处理片段，按[特征唤回协议](references/cue-memory.md)先提取关键词、别名、实体、情境并用 remember 建卡。探索、纠正和未采纳方案也可索引，标清状态。重复或问候用 review-skip 记录理由。行覆盖不能证明语义完整。
- requirements 是有效要求来源，decisions 保留理由与替代关系，preferences 区分用户偏好和建议。纠正及时留证，明确反馈才用 feedback 与 feedback-resolve 并复检，不自动改排名。里程碑或交接再更新 current 的目标、完成、验证与下一步。
- 故障按[完整性协议](references/integrity-v2.5.md)核对归档和卡片。调优用 recall-eval，交接先预览再导出并 handoff-verify，见[接续与交接](references/continuity-v2.6.md)。[增量维护与行为测试](references/incremental-workflow.md)说明实际接续测试与 trigger-eval。
- 报告可用的接续路径、特征词、实际验证与限制。区分入口发现、真实读取、原生委派和宿主自动加载。不得声称安装保证自动触发、后台完整捕获或零上下文成本。只保存必要可见内容，排除凭据、无关隐私与隐藏推理。
