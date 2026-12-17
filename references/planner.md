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
- 每批挑选依赖已完成的工作，按自身加最长下游链的估时排序。并行时主 Agent 优先承担主责项。主线和候选 worker 工作量都要大于单次开销。批耗时为最长工作加所有交接开销。逐一尝试不同并发上限，取达标且预计耗时最短的方案，同耗时选峰值人数更少者。按批估算可能保守，无法保证全局最优。
- `totalAgents` 包含主 Agent，`workers` 为同时需要的 worker 峰值。`roles` 对应工种，`batches` 给出先后顺序。`cost` 的 serial、elapsed、handoff、effort、savedPct 分别是单人耗时、预计耗时、交接总量、总投入、预计节省百分比。以上均为估算，不能用于核算实际账单。加 `--details` 可查看各并发上限的比较与写域冲突。

## 从建议到执行

遇到既有任务 ID 或 planned、spawned、returned 写域占用，返回 `ok:false` 和 `mode:"blocked"`，暂停整个建议，默认列出前三项。先核实登记，调整 ID 或范围后重算。损坏的登记可能直接报错。计划不锁定资源，也无法发现未登记的占用。实际下发前仍须按[协作协议](delegation.md)固定输入、登记、复核依赖、授权及宿主名额。主 Agent 先完成的依赖要落实为可核验输入，不能把未登记的工作线 ID 当成已验收任务。
