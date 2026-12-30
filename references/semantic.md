# 离线语义检索

适用于“只记得大意”或换了表述的项目接续。默认检索只使用本地特征词和别名。加 `--semantic` 时，脚本调用本机的 Python 和 EmbeddingGemma ONNX，离线生成 768 维向量。程序不请求推理服务，不下载权重，不读取账号会话。

## 直接使用

以下命令在 Skill 目录执行。把项目路径换成实际目录。

```powershell
node scripts/memory.mjs semantic-status --project "D:\展览" --details
node scripts/memory.mjs semantic-index --project "D:\展览" --dry-run
node scripts/memory.mjs semantic-index --project "D:\展览"
node scripts/memory.mjs resume --project "D:\展览" --query "给小孩玩的地方" --semantic
node scripts/memory.mjs recall --project "D:\展览" --query "给小孩玩的地方" --semantic --follow
```

- semantic-status 检查配置路径与卡片变动。加 --details 实际尝试加载模型并比对已存模型指纹。运行时不可用时，普通 recall 和 resume 照常工作。
- semantic-index 只处理新卡和内容变动的卡，清除已删除卡对应的向量。新索引先写临时文件再替换。单项目上限 30,000 卡且缓存不超过 128 MiB。处理时暂停其他建卡操作，避免多个写入者。索引损坏或模型改变时先保留原文件，再用 --rebuild 重算。
- 单次检索只读。临时计算最多 128 张缺失卡，更多时报告 semanticCoverage.pending，所有符合条件的卡仍参与字面检索。可用 `semantic-index --batch-size 128` 反复补齐，直到 pending 为零。重建只在首批加 --rebuild。索引无变化时不启动推理，不改写文件。此快路径未验证模型是否更换，换模型后先查 semantic-status --details。常用项目建议先建索引，每批建卡后增量更新。每次语义查询会启动本地模型，适合按需使用。
- 只向量化标题、特征字段和摘要。原文、反馈、任务报告与对话导出不直接参与向量化。每个输入最多 512 个模型 token，过长描述可能截断。索引保存在 `.project-memory/semantic/embeddings.json`，随记忆备份复制。向量也可能携带敏感信息，请按项目资料保护。

## 判断检索质量

mode 为 local-hybrid 表示已使用向量，local-cue-matching 表示仅使用特征词。后者若伴随 semantic 警告，请查运行环境、缓存或缺失卡。语义匹配需通过卡片来源核对，原文失效的卡不能单靠向量入选。存在字面匹配时仍会返回其来源状态供排查。

余弦相似度默认门槛为 0.32，可用 --threshold 选择 0 到 1。优先保留特征字段和标题的字面命中。仅在摘要局部出现的词降低权重。遇到仅见于摘要、未见于标题或核心特征的短中文前缀时，尝试原问句与去前缀问句按 2 比 8 合算相似度。启发式规则可能误判，否定、同名对象与专名应核对原文。matchType 为 semantic 或 hybrid 的候选带有 similarity。使用 --follow 时相似度来自匹配卡，matchedVia 指明旧卡。替代关系、有效要求、原文和授权仍需逐项核对。分数不代表置信概率。

用 `recall-eval --input cases.json --semantic` 复测本项目。同范围的普通查询共用一批推理，按 scope 或 asOf 筛选的用例分别计算。可指定 semantic、follow、eligibleOnly 和 threshold。metrics 汇总首位命中、前三命中与反例误命中。guarded 统计带 forbidden 的用例，forbiddenTop1 统计禁选卡排第一的次数，无法测量最终是否被人或 Agent 采纳。limit 小于 3 时仅统计实际返回项。建议同时准备应当排首位、近义干扰和应无命中的样本，按项目语料校准。示例只适用于对应的卡片库。

```json
[
  {"name":"家庭活动","query":"给小孩玩的地方","semantic":true,"first":"kids"},
  {"name":"无关问题","query":"猫的早餐","semantic":true,"noHits":true}
]
```

## 换机器时配置

1. 使用自己有权使用的本地 EmbeddingGemma ONNX 量化模型。已测试的文件布局来自 onnx-community/embeddinggemma-300m-ONNX。模型根目录需包含 tokenizer.json、onnx/model_quantized.onnx 与 onnx/model_quantized.onnx_data。须提供 sentence_embedding 输出。其他模型或不同输出结构需要独立适配。
2. 可使用独立的 Python 3.12 环境安装 numpy、onnxruntime、tokenizers。测试使用 CPU、onnxruntime 1.32.0 和 tokenizers 0.23.3。核心 Node 命令不依赖 Python。模型、解释器和推理依赖不包含在 Skill 压缩包内。
3. 在用户的 `$CODEX_HOME/project-continuity/runtime.json`（默认 `~/.codex/project-continuity/runtime.json`）写入可信的本机绝对路径。也可设置 PC_EMBED_RUNTIME 指向独立配置文件的绝对路径。不要使用来自项目或归档的未知配置。使用独立 Python 环境时一般省略 packages，额外依赖目录才需要它。

```json
{
  "python": "D:/tools/pc-embed/Scripts/python.exe",
  "model": "D:/models/embeddinggemma-300m-ONNX"
}
```

4. 运行 semantic-status --details。若换过权重或分词器，需要在目标项目重新建索引。可直接运行 `node --test scripts/test_semantic.mjs` 做离线端到端验证。未配置时真实模型测试会标记跳过。
