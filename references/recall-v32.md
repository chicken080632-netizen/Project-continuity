# 先找特征，再核对原文

以 `--project` 指定的项目目录区分项目，保留目录迁移能力。只在该目录读写卡片与归档。目录内有同名对象时，给卡片标注稳定的 `scope`，例如“实体书/中文版”。文件夹名或卡片名称相同不表示两个项目可以合库。范围是检索条件，不能用于权限隔离。

## 一个例子

某册子起初叫“风铃册”，用户后来更改配色。给新卡写入以下附加字段。基本字段仍按[特征协议](cue-memory.md)提供。

```json
{"scope":"实体书/中文版","revision":"r2","occurredAt":"2025-09-02T18:20:00+08:00","supersedes":["cover-old"]}
```

- scope 和 revision 为最多 160 字的可选字符串。新旧卡使用相同 scope 才能替代，旧卡没有范围时沿用未标注状态。跨范围关系使用 related。
- occurredAt 为带时区的原始时间，createdAt 由脚本在录入时生成。时间未知时留空。旧卡按录入时间排序。以修订号和原文核定替代关系，不能单凭日期推断批准。
- 先读取项目规则和 INDEX。以下示例在 Skill 目录运行，示例卡号换为实际命中项。

```powershell
$project = 'D:\work\book'
node scripts/memory.mjs resume --project $project --query "风铃册"
node scripts/memory.mjs recall --project $project --scope "实体书/中文版" --query "风铃册" --follow --brief
node scripts/memory.mjs timeline --project $project --card cover-old --limit 5
node scripts/memory.mjs passage --project $project --card cover-old --budget 600
node scripts/memory.mjs recall --project $project --query "风铃册" --follow --eligible-only
node scripts/memory.mjs recall --project $project --query "风铃册" --follow --as-of 2025-09-01T20:00:00+08:00
```

## 审核判断

1. resume 默认简报 1200 字符。无卡命中时，在未限定时间与范围的查询中可提示原始归档位置，不会把未建卡内容当成定案。候选很多时，recall --brief 只取精简字段。完整记录和反馈另查 recall --details。
2. timeline 在同一范围内返回锚点附近的卡片和原始状态。passage 重新校验来源、引文和摘要哈希，原文变动则停止。budget 取 100 至 16000，过长时返回节选。引用前核对上下文和真实文件。
3. --follow 仅沿唯一且有证据的替代关系回溯到新卡。--current-only 兼容旧用法，可能包含提议。--eligible-only 仅保留已确认、证据未变且无已识别冲突的有效候选。遇到 needs-review 先检查来源与分支。工具不能判定用户是否另有未记录的更正。
4. --as-of 按事件时间筛选卡片，缺失时用录入时间。它不能复原当时的文件系统，也无法从一次导入推断当时已知的信息。resume 的有效要求和进展始终取当前文件。历史授权不沿用。
5. 在 requirements.md 中将禁止项或前置条件独立成行，可标 [MUST] 或 [BLOCK]。简报空间不足时优先展示显式约束。requirementsReview 为真时先核对完整文件，缺失或无法核实时暂停受影响的操作。自动提取可能漏掉隐含条件。

## 操作与体检

支持 --dry-run 的写入命令为 init、archive、import-chat、backup、restore、handoff、dashboard、semantic-index 和 image-receipt。其他命令收到该开关即退出。禁止拼错或重复参数。具体必需参数见各命令协议。

doctor 的 coreOk 汇总入口、归档、导入记录、卡片与任务等核心检查。损坏的可选向量索引单列在 health.semantic，整体 ok 会为假。关闭任务的历史文件变化见 task-health 的 historical。active 任务失效仍会阻止验收。模型可用性需另查 semantic-status --details。
