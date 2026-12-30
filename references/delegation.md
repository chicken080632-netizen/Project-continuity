# 按工种委派与成果回传

角色由交付物决定，不建立固定虚拟团队。例如展览任务可拆为内容研究、空间视觉与交付成本；软件任务可拆为接口、界面与校验；影视任务可拆为剧本、分镜与资产。按需使用相关 skill，不将所有专业手册载入主对话。

## 任务契约

每个 worker 收到以下最少信息，可落盘至 `.project-memory/tasks/<task-id>/brief.md`：

```text
目标/工种：
验收条件：
已确认约束及来源：
输入绝对路径及需读取的范围：
独占写入目录/文件：
共享接口及前置依赖：
允许工具、外部处理范围及本任务预算：
输出：成果路径 + report.md；最终回传 <=500 汉字
禁止修改：规范记忆、其他 worker 文件；不得自行扩展任务或委派
```

独立任务并行；依赖任务先确定接口或顺序执行。遵守宿主并发上限。共享文件系统下分配独占写域或 worktree，主 agent 顺序集成。优先无历史继承；worker 从指定路径自行取证，不要求父 agent 粘贴大量资料。不支持隔离时说明实际行为。

用户新约束到达时及时转发给相关 worker，取消失效工作，保留旧产物与被替代状态。超出预算、缺权限或工具失败时如实返回，不自主循环重试。

涉及可变要求时按 [反馈与修订协议](feedback-revisions.md) 使用task-pin固定来源，简报/回传附任务ID及修订号。集成前执行task-check；新要求导致旧任务失效时使用新ID固定新修订，不接受迟到的旧成果。

## 回传格式

```text
状态：完成/部分完成/阻塞/取消
成果：绝对路径（图片另需可展示产物）
验证：实际操作和结果；未验证范围
阻碍/需要主 agent 决定：
详细报告：绝对路径
记忆候选：如有，附来源与状态
```

不回传长日志、完整资料、全部候选图或提示词；不能为了简短隐瞒缺陷。主 agent 检查真实文件、接口与验收证据，有矛盾再打开报告相关部分。

宿主支持时关闭完成的临时 worker；关闭不抹除回传上下文，也不删除成果。无关闭工具时停止给它新工作。主 agent 维护规范记忆，worker 只写独占任务目录。主对话简述角色和成果，不逐条播报内部消息。

能力参考（2026-11-05核对）：[官方 Subagents 文档](https://learn.chatgpt.com/docs/agent-configuration/subagents)、[官方 Build skills 文档](https://learn.chatgpt.com/docs/build-skills)。实际可用工具与当前宿主约束优先，不将 API 功能假定为桌面端已开放功能。

## 可追溯的委派（v2.7）

### v2.9 的下发前检查

1. task-pin 后用 delegation-record 登记 planned。dependencies 填上游任务 ID，独立任务用空数组。可以提前计划，不能形成循环。写入范围不可覆盖自身固定输入、上游写域、项目规则、规范记忆或任务元数据。可用独占的 `.project-memory/tasks/<任务ID>/out`。
2. **调用原生工具之前**运行 `node scripts/memory.mjs delegation-check --project <项目> --task <任务ID>`。检查 ok 为真且 state 为 planned，方可下发。blockers 会标明缺失、未验收或已变更的上游及间接依赖。依赖的实际输入文件也应纳入本任务 pin。
3. 工具成功后记录 spawned，脚本此时与 accepted 前均复核依赖。如果下发后条件改变，停止相关工作，记录真实情况和关闭原因，另建新修订。delegation-check 只反映检查时刻的文件和登记情况，不能调用、监控或取消宿主进程。
4. doctor 包含 delegation-health，核对事件顺序、修订、执行者、验收清单和已验收任务的依赖。历史异常需回查记录，不能将完整性通过视为已完成内容验收。

主 Agent 顺序写入记录。先 pin，再用以下入口检查和记录：

    node scripts/memory.mjs delegation-record --project <项目> --task <任务ID> --input <事件JSON>
    node scripts/memory.mjs delegation-status --project <项目> --task <任务ID>

每条事件都有 stage 和 revision。修订必须与 pin 一致。

| 阶段 | 附加字段与前提 |
| --- | --- |
| planned | role、reason、acceptance、writePaths、dependencies。路径使用项目相对路径与正斜杠，拒绝与仍活动的已登记分支重叠。 |
| spawned | agent 为原生工具返回的标识。dispatch 默认 spawn，复用已有 Worker 时在成功下发后填写 follow-up。 |
| returned | agent 必须与下发记录一致，result 简述实际交付。 |
| accepted | 可选 actual 记录实耗与返工。 先核对内容并 task-bind，再提供 review。CLI 检查 task-verify 和产物是否在计划范围内。 |
| closed | 可选 actual 记录已发生的成本。 用 reason 说明未执行、取消、阻塞或被新修订替代。保留历史文件。 |

状态事件保存在任务目录的 delegation 子目录。日常只读 delegation-status 返回的阶段、修订和事件数，复核时才加 --details。记录由协调者写入，CLI 无法独立证明宿主调用，也不能阻止 Worker 实际写入范围之外的文件。共享工作区由一名协调者顺序登记，重叠检查不充当并发锁。收到变更后用 impact 查直接引用，核对间接依赖，先 pin 新任务再派发，过期成果拒收。
