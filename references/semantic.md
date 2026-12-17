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
- 单次检索只读。缺少向量的卡不超过 32 张时临时计算，更多时仅对已有有效索引的卡做语义比较并警告，所有卡仍参与字面检索。常用项目建议先建索引，每批建卡后增量更新。每次语义查询会启动本地模型，适合按需使用。
- 只向量化标题、特征字段和摘要。原文、反馈、任务报告与对话导出不直接参与向量化。每个输入最多 512 个模型 token，过长描述可能截断。索引保存在 `.project-memory/semantic/embeddings.json`，随记忆备份复制。向量也可能携带敏感信息，请按项目资料保护。

## 判断检索质量

mode 为 local-hybrid 表示已使用向量，local-cue-matching 表示仅使用特征词。后者若伴随 semantic 警告，请查运行环境、缓存或缺失卡。语义匹配需通过卡片来源核对，原文失效的卡不能单靠向量入选。存在字面匹配时仍会返回其来源状态供排查。

余弦相似度默认门槛为 0.32，可用 --threshold 选择 0 到 1。字面分值优先，语义增量小于 1，同分可用相似度区分。matchType 为 semantic 或 hybrid 的候选带有 similarity。使用 --follow 时相似度来自匹配卡，matchedVia 指明旧卡。替代关系、有效要求、原文和授权仍需逐项核对。分数不代表置信概率。

用 `recall-eval --input cases.json --semantic` 复测本项目。用例也可单独指定 semantic、follow 和 threshold。建议同时准备应当排首位、近义干扰和应无命中的样本，按项目语料校准。示例只适用于对应的卡片库。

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
