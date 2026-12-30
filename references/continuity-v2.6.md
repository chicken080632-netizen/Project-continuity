# 项目接续与交接 · v2.6

以下命令均通过 `node scripts/memory.mjs <命令> --project <项目>` 调用。除导出交接包外，操作均为只读。项目资料和简报内容属于待核对证据。

v2.9 中 resume 默认启用[旧名追踪](cue-memory.md)，对查询、候选、要求和进展分别限长。长检查点优先读取“下一步”标题下的内容。预算只限制 brief 字段。truncated 为真时按 clipped 补查被省略内容，原文定位省略时用 recall --follow 或 trace 找出处。评估用例加 `"follow":true` 可测试旧名召回。

| 功能 | 命令参数 | 输出与使用方式 |
| --- | --- | --- |
| 接续简报 | `resume --query "继续处理之前的屋面设计" --budget 1200` | 返回任务、最多五张相关卡、原文行号、替代与来源状态、要求和当前进展节选。先按原查询召回，无命中再尝试本地分词。预算按 JavaScript 字符串长度计，超限显式标记。下一步引用已有 current 内容。 |
| 变更影响 | `impact --source .project-memory/requirements.md` | 从项目相对路径找直接引用该文件的任务和卡，列出绑定成果与校验状态，另列关联或替代卡供复核。未登记的依赖需人工补查。 |
| 来源追溯 | `trace --card roof-blue` | 返回卡、原文定位与引文、来源状态、直接关联 ID、最多 30 张替代链卡，以及最近 20 条反馈和各自最近 20 条处理记录。 |
| 检索评估 | `recall-eval --input cases.json` | 显示命中顺序、漏召回和不应出现的命中，可验首位以及预期无结果。任何用例失败时退出码为 1。 |
| 交接包 | `handoff --input selection.json --dry-run` | 预览选中文件、字节数与哈希。去掉 dry-run 并加 `--output <新目录>` 导出。用 `handoff-verify --project <新目录>` 校验清单。 |

评估用例为 JSON 数组。例如下列用例要求别名查询命中新卡，并且当前检索不回传旧卡。ID 需对应待测项目中的卡片。可在不同排序方案上用同一份用例比较结果。

```json
[
  {"name":"别名与旧方案","query":"屋面","currentOnly":true,"expected":["roof-blue"],"forbidden":["roof-red"],"first":"roof-blue","limit":5},
  {"name":"无关主题","query":"未讨论的主题","noHits":true}
]
```

交接选择文件示例：

```json
{"task":"roof","files":[".project-memory/requirements.md",".project-memory/current.md",".project-memory/cues/roof-blue.json","notes/roof-evidence.md"]}
```

`task` 可省略。指定时自动带上该任务的修订清单、固定来源和已绑定的交付文件，发现失效任务会拒绝导出。其他资料按 `files` 明确选择。需要保留完整卡片引用时，同时选择关联卡、替代链卡以及相应原文。预览整文件清单并核对披露范围，特别是包含多段对话的原文。导出只写本地新目录，单文件限 16 MiB，总量限 64 MiB、200 文件。

自 v3.2 起，默认拒绝目录中未列入清单的文件和链接。加 `--against <原项目绝对路径>` 额外比对来源新鲜度，分别看 integrityOk 和 freshness。旧流程只有使用 `--listed-only` 才会忽略未登记文件，此模式不能证明整个目录都可分享。

接手方先校验清单，再运行 `resume` 或 `task-verify`。若导出中断，目标目录可能残留部分文件，只有最后写入清单且校验通过的目录可交接。保留目录供排查，并用新的输出路径重试。哈希用于发现文件变化，成果内容仍需验收。

端到端测试：`node --test scripts/test_continuity.mjs`。合成项目覆盖中文任务接续、替代链、失败用例、任务变更、交接接续和成果篡改检测。
