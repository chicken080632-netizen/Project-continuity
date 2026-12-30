# 按任务估算人数与工种

主 Agent 从用户目标、交付物和验收要求提取工作线，先核实授权、宿主能力与剩余并发。用同一时间单位估算各线工作量和交接成本。工具只读本地计划与登记状态，不调用模型、不创建任务、不派发、不写记忆。输入中的授权值是调用者对当前条件的声明，不能替代实际授权。

## 示例

新项目可在初始化前运行 plan，不会创建 .project-memory。已有项目会同时检查登记冲突。

将下面的 JSON 保存为项目外的 `plan.json`。这里假设主 Agent 也能承担一条生产线，另有两个空闲 worker 名额。

```json
{
  "task": "制作展览导览样稿，统一校对图文与音频",
  "authorized": true,
  "hostSupportsAgents": true,
  "maxWorkers": 2,
  "handoffCost": 2,
  "minSavingsPct": 15,
  "streams": [
    {"id":"art","role":"图版设计","effort":12,"writePaths":["out/art"],"dependencies":[]},
    {"id":"text","role":"展签撰写","complexity":"large","writePaths":["out/text"],"dependencies":[]},
    {"id":"audio","role":"音频剪辑","effort":12,"writePaths":["out/audio"],"dependencies":[]},
    {"id":"qa","role":"主编校对","mainOnly":true,"effort":12,"writePaths":["out/review.md"],"dependencies":["art","text","audio"]}
  ]
}
```

在 Skill 根目录执行，替换为实际项目和输入文件路径。

```powershell
node scripts/memory.mjs plan --project "D:\展览" --input "D:\计划\plan.json" --details
```

假设项目没有登记冲突，建议共 3 人，主 Agent 负责图版，两名 worker 分别负责展签和音频。第一批预计 12 + 2 × 2 = 16，验收完再由主 Agent 校对 12。单人耗时 48，增加一名 worker 耗时 38，增加两名耗时 28。预计缩短 41.7%，总投入升至 52。若音频依赖展签，必须将 `text` 写进音频的 `dependencies` 再算。

## 填写与解释

- `task` 为用户目标。主 Agent 自行判断需要哪些工种，脚本只根据结构化信息计算。未确认 `authorized` 或 `hostSupportsAgents` 时默认 false。`maxWorkers` 是扣除已有占用后的可用 worker 数，0–64，默认 0，不含主 Agent。任何一项不具备都按单人规划。
- `streams` 限 1–64 条。新 ID 用小写字母或数字开头，允许下划线与连字符，最多 80 字符。每条填 `role`，再选 `effort` 正整数或 `complexity` 的 small、medium、large，分别折算 2、6、12。优先使用按实际项目估算的数值。`dependencies` 默认空，仅引用本计划中的 ID，未知依赖或循环会报错。
- `writePaths` 必填，列出项目内独占文件或目录，用正斜杠，不用通配符。检查父子路径及忽略大小写后的重叠，重叠各方都留给主 Agent 顺序处理。空数组表示只读，也留给主 Agent。需要委派只读调研时可为成果报告划出实际独占目录。`mainOnly:true` 指定主责。禁止写入项目规则与规范记忆，允许独占的 `.project-memory/tasks/<id>/out`。
- `handoffCost` 是每个委派任务额外的交接与验收时间，默认 2。工作量和开销上限均为 1000000，开销可为 0。`minSavingsPct` 默认 15，限整数 0–100。只有严格缩短耗时且达到节省门槛才推荐并行。
- `resources` 是独占资源名数组，例如 `["GPU-1","剪辑台"]`，每条最多 32 个名称，每个 1–120 字符，不带首尾空格。同名忽略大小写，按完整名称比较，共享任一项就错开执行。写域规则独立生效。资源仅在本计划内计算，外部任务需手动扣除占用。
- `totalAgents` 包含主 Agent，`workers` 为同时需要的 worker 峰值。`roles` 对应工种。`cost` 的 serial、elapsed、handoff、effort、savedPct 分别是可排程工作单人耗时、预计耗时、交接总量、总投入、预计节省百分比。加 `--details` 可查看各并发上限的比较、写域冲突和独占资源冲突。

## 从时间线看下游何时开始

每次有工作完成，立刻释放对应人员和资源，检查下游依赖。排程器分别尝试优先主责、最长依赖链、较长或较短工作、较长下游链等主线选择，worker 优先接最长依赖链上工作量大于交接成本的工作。逐一比较不同并发上限，达标后取最短耗时，平局优先人数少、交接少的方案。启发式搜索不保证全局最优。

`timeline` 的 lane 为 0 时表示主 Agent，正数表示可重复使用的 worker 槽位。start、end 为相对时刻。为避免高估收益，每次新开 worker 工作的交接与验收成本合并前置，此时其他在途工作也暂停，所以 end − start 可能大于 effort。兼容字段 `batches` 记录每次新开的工作，main 为 null 表示主线仍在忙，duration 是到下次开工或计划结束的时间，不要求同批一起结束。

例如用下列内容替换上例的 `streams`，并设 `maxWorkers:1`。

```json
[
  {"id":"a","role":"原稿","effort":10,"writePaths":["out/a"]},
  {"id":"b","role":"校对","effort":10,"writePaths":["out/b"],"dependencies":["a"]},
  {"id":"c","role":"独立录音","effort":20,"writePaths":["out/c"],"resources":["录音棚"]}
]
```

预计前 2 个时间单位用于交接，主线在 2–12 做 a，12–22 做 b，worker 在 2–22 做 c。预计总耗时 22。当前只有 a、c 就绪，b 的预计开始时间不能充当 a 的验收凭证。

## 读取登记并重算

- 首次规划使用新 ID。复用既有登记时，在对应工作线填写 `"revision":"r1"` 等真实版本，ID、版本、工种、写域和依赖须与登记一致。未提供版本的已占用 ID、已关闭登记、登记不符、其他活动写域重叠，或计划写入范围覆盖本次复用的验收成果，都会暂停整份建议，返回 `ok:false` 和 `mode:"blocked"`。默认列前三项冲突。损坏登记可能直接报错。
- 运行相同命令重新读取状态。`accepted` 只收录已登记验收且通过 delegation-check 的工作，包括固定输入、交付物和上游复核。`ready` 只表示当前依赖就绪，仍需按时间线错开独占资源。`blocked` 列出原因及尚待验收的直接依赖。planned 复核固定输入后可进入预测，spawned、returned 保留资源，暂停自身与下游，避免重复派发。
- 顶层可填 `"changed":["a"]` 标记要求变化。`affected` 包括显式变更、验证失效项及其所有下游，均暂停复核。已登记任务发生变化时保留旧记录，用新 ID 固定修订输入，更新依赖后重算。仅等待计划内未来验收的工作仍参与预测。`partial:true` 表明耗时只覆盖尚可安排的分支。全部已验收时返回 `complete`，没有可排工作且存在暂停时返回 `blocked`。
- 实际下发前按[协作协议](delegation.md)固定输入、登记、复核依赖、授权与宿主名额。主 Agent 完成的依赖应落实为可核验输入。计划不会监听变化、锁定资源、派发任务或写入验收。

## 可选的实耗记录

单条工作线可带 `"actual":{"elapsed":12,"rework":3}`，表示人工提供的累计实耗 12，其中返工耗时 3。elapsed 为 0–1000000000 的整数，rework 可省略，填写时须在 0 到 elapsed 之间。所有工作线使用相同单位。输出 actual 单列填报条数 count、各线耗时相加 elapsedSum、填了返工的条数 reworkCount 及返工耗时总和 reworkSum。未填报时 actual 为 null，全部未填返工时 reworkSum 为 null。并行线相加会重复计算同一时段，不能用于推算项目自然耗时或实际提速。可在 delegation-record 的 accepted 或 closed 事件中附相同结构的 actual。重算复用已验收工作时从登记自动取值，显式填报与原值冲突会报错。关闭的任务不复用，可通过 delegation-status --details 复盘。单位由项目统一，填报不会改变估时和验收状态。
