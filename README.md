# Project Continuity

**当前版本 v3.2**

一个面向 Codex 的项目协作与本地长期记忆 Skill。它将详细对话、执行报告和原始证据留在本地，通过特征线索按需找回旧记忆，并根据任务边界组织多 Agent 协作，减少主对话反复携带大量背景材料。

## v3.2 从一句旧线索接回定稿

比如你只记得“风铃册”。先查原话与修订，确认今天应采用的配色，再把制作和审校分给不同工种。未经确认的建议保留在时间线里。主对话按需查看定案、证据和最终交付。

```mermaid
flowchart LR
  A[指定的本地可见对话] --> B[增量归档与缺口核对] --> C[片段特征卡]
  C --> D[关键词或离线语义召回] --> E[适用范围与时间线] --> F[原话及有效要求复核]
  F --> G{能否独立并行}
  G -->|否| H[主 Agent 顺序完成]
  G -->|是且获授权| I[独立工种与资源排程]
  I --> J[验收成果与图片回执] --> K[更新受影响工作]
  K --> I
  H --> L[交接校验]
  J --> L
```

| 任务 | 入口 | 核对什么 |
| --- | --- | --- |
| 续入一段本地对话 | [import-chat](references/importer.md) | 重叠、修订、缺序号、原文位置。导入后由 Agent 提炼特征卡 |
| 分清过去与现在 | [recall、timeline、passage](references/recall-v32.md) | scope、时间、替代链、原话，明确区分提议和已确认候选 |
| 试运行和交接 | [doctor 与交接校验](references/continuity-v2.6.md) | 无效参数提前拒绝，未列入清单的文件默认报错，可另查来源变化 |
| 避免工种抢占同一资源 | [plan](references/planner.md) | 验收后重算就绪任务，分列预测、人工实耗和返工 |
| 临时生图交付 | [image-receipt、image-verify](references/image-workers.md) | PNG 像素、透明度、参考图用途、文件摘要，另做目视验收 |
| 评估新聊天自动行为 | [trigger-eval](references/incremental-workflow.md) | 分开统计加载、读对项目、证据、委派和交付，没有观测时显示未测 |

本地小样本复测中，带“展馆 ”前缀的 15 条查询首位命中从 2 条升至 15 条，8 个精确标题仍全对。另一个虚构画册样本中，12 个目标和 3 个无关问题合计从 11 项升至 15 项通过。模型为本地量化 EmbeddingGemma。结果仅适用于这些样本，不代表其他项目的准确率。安装与更新见 [INSTALL.md](INSTALL.md)。

## v3.0 三种新用法

| 你想完成的事 | 使用方式 | 结果 |
| --- | --- | --- |
| 只记得谈话的大意 | [离线语义检索](references/semantic.md) · `resume --semantic` | 用“给小孩玩的地方”联想到“儿童互动区”，按来源行号核查原文 |
| 决定要不要增加人手 | [多 Agent 调度](references/planner.md) · `plan` | 比较单人和不同并发人数，给出角色、先后顺序、预计耗时和总投入 |
| 看清项目历史和进度 | [可视化面板](references/dashboard.md) · `dashboard` | 双击离线 HTML，查看关联、修订、归档覆盖和委派记录，支持搜索、筛选和跳转 |

例如，同一份导览任务里，图版、展签、音频可独立推进，校对需要三项都完成。按[示例工作量](references/planner.md)，调度器建议主 Agent 加两名 worker，预计耗时从 48 个单位降到 28 个单位，加入交接后总投入从 48 增至 52。这里的数字是计划估值。授权不足、依赖过强或交接成本太高时会建议单人执行，登记冲突时会列出阻碍。

### 在已接入的项目中试用

在 Skill 根目录运行以下命令。使用自己的项目路径，plan.json 参考上方调度示例，HTML 使用尚不存在的文件名。

```powershell
node scripts/memory.mjs semantic-status --project "D:\展览" --details
node scripts/memory.mjs semantic-index --project "D:\展览"
node scripts/memory.mjs resume --project "D:\展览" --semantic --query "给小孩玩的地方"
node scripts/memory.mjs plan --project "D:\展览" --input "D:\计划\plan.json"
node scripts/memory.mjs dashboard --project "D:\展览" --output "D:\计划\项目记忆.html"
```

语义检索需另备本地模型和 Python 推理环境。其余两项可独立使用。默认检索不启动模型，模型不可用时仍可查关键词。面板是导出时的只读快照，更新数据后需重新生成。完整备份包含向量，请保护项目文件。

![v3.0 离线面板中的入场指引与五条直接关联](docs/images/project-continuity-v3.0-dashboard.png)

上图来自虚构展览项目。点击右侧关联卡即可跳转，切换顶栏可查版本、归档和任务。75% 表示 16 行非空归档文本中有 12 行已建卡。

## v2.9 从旧线索接回当前工作

例如，项目从“山岚计划”改为“桥西夜游”，最终定名“河港灯会”。只记得最早的名字时，用 `resume --query "山岚计划"` 即可沿已确认的替代关系找回最终名称。若有多个后续版本或证据失效，会标记待复核。普通 `recall` 仍保留旧方案供追溯。

| 日常场景 | 新用法 | 处理方式 |
| --- | --- | --- |
| 用旧名称继续工作 | `recall --follow` | 根据 matchedVia 追查原命中卡，核对新卡原文 |
| 长任务挤占简报 | `resume --budget 300` | 为有效要求和下一步分别留出空间，clipped 列出省略内容 |
| 准备派发任务 | `delegation-check` | 检查本任务修订、上游验收和间接依赖，阻塞时列出任务与原因 |
| 排查交接缺口 | `doctor` | 检查委派记录，提示旧 INDEX 中过时的初始说明 |
| 迁移本地记忆 | `backup-verify` 和 `restore` | 复核完整清单，恢复到新目录，另报外部证据缺口 |

v2.8 项目无需重建记忆卡。旧备份没有文件清单，需按[迁移说明](INSTALL.md)手动复核。Skill 入口从 4,130 缩至 2,252 个字符，专用操作细节移入对应协议。字符数不能直接换算为模型费用。

## v2.8 的精简输出

日常用 `resume --query "你的任务"` 生成接续简报，默认最多 1,200 字符，再按需核对相关原文。可用 `--budget 600` 等参数调整简报长度。

| 场景 | v2.8 默认结果 | 查看完整记录 |
| --- | --- | --- |
| 检索记忆 `recall` | 返回匹配卡片、来源、状态和反馈计数 | 加 `--details` 查看反馈处理历史 |
| 查询委派 `delegation-status` | 返回阶段、修订和事件数 | 加 `--details` 查看全部事件 |

按同一组测试数据，单张卡包含 50 条反馈时，默认输出由 10,862 降至 1,133 字符，约减少 90%。三个任务的状态查询从约 950–1,050 降至 85–87 字符。这里比较的是输出字符数，实际 token 用量因模型和宿主而异。

已有脚本如果读取 `feedback.processing`、`feedback.recent` 或 `events`，请在对应命令中加上 `--details`。下方全景图沿用 v2.5，展示九个基础模块。


## 九大功能全景

![Project Continuity v2.5 九大功能全景](docs/images/project-continuity-v2.5-overview.png)

从项目接入、记忆唤回到协作交付，再通过反馈与完整性检查持续维护。箭头表示推荐阅读顺序，并非每项任务都必须执行所有环节。

| 功能 | 作用 |
| --- | --- |
| 项目接入 | 初始化项目记忆、检查入口和已有约定 |
| 特征唤回 | 通过关键词、别名、实体与情境找回相关记忆 |
| 原文与有效要求 | 核对来源、保留历史，并区分当前要求与旧方案 |
| 主 Agent 协调 | 解释需求、决定分工、整合成果和维护规范记忆 |
| 专业执行 Agent | 独占任务范围、详细报告落盘、简短回传；支持临时生图协议 |
| 修订与交付验收 | 固定需求修订，绑定成果文件与哈希，识别过期任务 |
| 反馈纠错闭环 | 保存评价和纠正依据、关联记忆卡，并用原查询复检 |
| 增量记忆维护 | 定位待建卡范围、去重，记录已检查但无需建卡的片段 |
| 完整性与恢复 | 隔离损坏记录、统一体检、核验来源并备份恢复 |

协作和生图依赖宿主工具及授权。Skill 不保证自动加载或完整捕获聊天。任务哈希检查不能替代成果内容验收。

## 核心能力

### 特征线索优先的记忆

以有独立含义的对话片段建立记忆卡，提取关键词、别名、人物/地点/物件与情境线索，记录原文位置、引文和状态。例如，原文讨论“猫、宫殿、水墨”，卡片可补充“猫咪、墨绘”等别名，帮助后续通过不同叫法找回讨论。

恢复顺序是：**特征线索 → 少量记忆卡 → 核对原文 → 按需读取事件记录**。“目标、完成、验证、下一步”保留为执行辅助，不是创建记忆的前提。旧方案可以被找回，但会显示其替代关系，不能直接当作当前有效要求。

### 按工种组织多 Agent

主 Agent 负责需求、接口、整合、验收和规范记忆；独立执行任务按交付物拆分给专业子 Agent。Worker 接收最少必要背景，写入独占目录，详细报告落盘，最终简短回传成果路径与验证结果。简单或强依赖任务保持单 Agent。

具备适当工具与授权时，可使用临时生图 Worker，将参考材料和提示词过程尽量留在执行侧，主对话展示最终图片与必要状态；图片工具无法跨 Agent 使用时明确降级。

### 本地保存与增量维护

- 原文归档：保留导入字节、来源、覆盖范围、大小和 SHA-256。
- 入口体检：发现缺失或过旧的项目入口，提供修复建议。
- 增量建卡：定位归档中尚未被卡片覆盖的行范围，由 Agent 按语义提取特征。
- 重复检测：等价卡片跳过，同 ID 内容冲突拒绝覆盖。
- 来源核验：提示卡片来源变化或丢失，区分建议、确认及被替代记录。
- 本地备份：复制记忆目录及项目规则，检查复制前后的文件清单与哈希。

## 安装

将本仓库内容放入名为 `project-continuity` 的文件夹，并安装到当前账号的 Skill 目录：

```text
设置了 CODEX_HOME：<CODEX_HOME>/skills/project-continuity/
默认位置：~/.codex/skills/project-continuity/
```

目标目录中应直接包含 `SKILL.md`、`scripts/`、`references/` 等，避免重复嵌套文件夹。已有版本先备份并比较自定义内容。按客户端支持的方式重新加载 Skill，必要时新开聊天。

脚本推荐 **Node.js 18+**，无第三方 npm 依赖。旧 Python 初始化器保留兼容。可选语义功能另需[本地推理环境](references/semantic.md)。

## 快速开始

在目标项目聊天中输入：

> 使用 $project-continuity 接入当前项目，检查已有规则与记忆。先按特征线索恢复相关原文，再继续当前任务；适合独立交付的工作按需安排子 Agent。

手动初始化（把路径替换为实际安装目录与项目路径）：

```bash
node /path/to/project-continuity/scripts/memory.mjs init --project /path/to/project --dry-run
node /path/to/project-continuity/scripts/memory.mjs init --project /path/to/project
```

Windows 路径包含空格时，请给路径加双引号。初始化只创建缺失模板、追加缺失入口，不覆盖已有项目记忆；旧入口需要读取后做最小修改。

## 常用命令

以下命令均运行本仓库的 `scripts/memory.mjs`：

| 命令 | 用途 |
| --- | --- |
| `doctor --project <项目>` | 只读检查项目入口、核心文件和卡片来源，返回修复建议 |
| `archive --project <项目> --input <文件> --kind excerpt --source "来源" --coverage "范围及缺口"` | 保存原始导出、对话片段或报告 |
| `coverage --project <项目>` | 查看归档中尚未建卡的行范围及失效来源 |
| `remember --project <项目> --input <cards.json>` | 校验并保存 Agent 提取的记忆卡，跳过等价重复 |
| `recall --project <项目> --query "猫咪 墨绘" --limit 5` | 按特征和别名检索候选记忆 |
| `recall --project <项目> --query "色彩" --current-only` | 过滤被替代的卡片；仍须核对当前要求与来源 |
| `search --project <项目> --query "关键词"` | 原文字面检索，作为无卡片命中时的后备 |
| `verify --project <项目>` | 检查归档原文完整性 |
| `cue-verify --project <项目>` | 检查记忆卡与原文定位 |
| `backup --project <项目> --output <不存在的备份目录>` | 备份本地记忆及项目 AGENTS.md |
| `backup-verify --project <备份目录>` | 复核清单及全部文件，检查是否新增、丢失或改变 |
| `restore --project <备份目录> --output <新目录> --dry-run` | 预览恢复，去掉 --dry-run 后执行，检查 doctorOk |
| `delegation-check --project <项目> --task <任务ID>` | 调用原生 Agent 前检查修订与上游依赖 |
| `delegation-health --project <项目>` | 检查委派事件和已验收任务依赖 |

`remember` 接收单张卡或卡片数组，格式见[特征唤回协议](references/cue-memory.md)。`archive` 的 kind 支持 `transcript`、`excerpt`、`summary` 和 `report`。

## 项目记忆结构

```text
项目目录/
├── AGENTS.md
└── .project-memory/
    ├── INDEX.md             检索入口及少量主题导航
    ├── current.md           当前执行状态
    ├── requirements.md      有效要求
    ├── decisions.md         决策及变更依据
    ├── preferences.md       偏好与适用范围
    ├── cues/                分片存储的特征记忆卡
    ├── archive/             原始记录及元数据
    ├── semantic/            可选的向量索引
    └── tasks/               Worker 简报、报告与成果
```

新聊天或迁移后，明确提供项目路径，先读 INDEX 并按话题执行 recall。换机器/账号时需要携带项目记忆及相关成果；仅复制 Skill 不会复制项目历史。

## 能力边界

- 特征提取由运行中的 Agent 完成。脚本负责保存、校验、词匹配与可选向量召回。未建卡的原文仍需 search 或手工核对，模型不监听聊天。
- 已安装不等于每次聊天都会自动加载。主动读取与委派规则在 Skill 被宿主加载后生效，并始终服从当前用户指令和宿主权限。
- 无法自行恢复不可见、已压缩或未导出的完整聊天，缺失历史须明确登记，不得补写成事实。
- 文件保存在磁盘时不占模型上下文，读取后仍占用；Skill 无法清除已经进入主对话的内容，也不保证多 Agent 一定降低总成本。
- 检索命中和来源哈希不能证明事实仍有效；覆盖行数不等于语义已完整提取。需要核对原文、最新要求与实际产物。
- 不保存凭据，不自动扫描整个账号或其他项目；外部处理与生图沿用用户授权。备份前应暂停其他写入，外部素材和项目其他源文件不在记忆备份范围内。

## 验证

在仓库目录运行：

```bash
node --test "scripts/test*.mjs"
```

v3.0 增加语义回归、调度决策和面板导出测试。真实模型测试需要本地推理配置。Windows 上无链接创建权限时会显式跳过相应测试。

一次本地试验使用 12 张模拟记忆卡，先测 9 条查询，再补充 10 条。启用量化版 EmbeddingGemma 后，15 条换说法的查询均将目标卡排在首位，4 条预期无结果的查询均未命中。部分查询另有次要候选，仍需核对原文。样本仅用于功能验证，不能推算真实项目准确率。

v2.9 新增 14 个回归场景，覆盖跨版本旧名、分叉和损坏证据、短简报、上游变更、缺失事件、备份损坏和隔离恢复。

在一次独立原生 Agent 试用中，模拟项目只给出最初名称，Agent 查到两次改名后的最终名称、颜色、发布限制和下一步，并交回带来源的简报。测试显式指定了 Skill，未验证宿主自动选择、实际生图或大规模检索性能。

## 详细文档

- [Skill 执行规范](SKILL.md)
- [安装与迁移](INSTALL.md)
- [特征记忆与唤回](references/cue-memory.md)
- [入口体检与增量维护](references/incremental-workflow.md)
- [本地归档与备份](references/local-memory.md)
- [多 Agent 协作](references/delegation.md)
- [临时生图 Worker](references/image-workers.md)

## v2.4 更新

- 检索反馈：feedback记录correct/irrelevant/outdated、用户或Agent归因、查询、理由和可核对原文。recall附带同查询反馈及来源状态，不自动改变排名或事实。
- 任务修订：task-pin固定需求来源，task-check在验收前检查变化；协调Agent负责把新要求转发给Worker、标旧稿失效并用新任务ID重做。
- 验证：完整脚本回归新增 scripts/test_feedback_revision.mjs；v2.4共13项通过、1项因系统链接权限跳过。原生Worker测试在旧稿完成后注入测试变更，实际通知并重做；这不是对真实用户中途输入、自动取消进程或多分支并发的一般保证。

协议与命令：[检索反馈与任务修订](references/feedback-revisions.md)。

## v2.5 完善与恢复

- 损坏记录隔离：recall保留有效结果并返回warnings，doctor统一检查入口、归档、卡片、反馈、处理记录与任务。
- 反馈闭环：查询词序归一，feedback-resolve记录待处理后的核对、纠正、无需修改或不采纳事件；纠正须关联实际卡片并重新检索。
- 范围管理：review-skip记录已检查无需建卡的片段及理由，来源变化后自动重新待处理。
- 成果绑定：task-bind/task-verify核对任务修订、来源与成果哈希；严格拒绝空来源和异常任务清单。
- 故障测试：24项中22通过，2项因系统链接权限跳过；包括中断残留、损坏文件、备份恢复、迟到旧分支拒收、新分支通过及不受影响分支继续有效。这些是确定性状态测试，不代表本轮真实多Worker并发已验证。

完整协议、输入格式与六份测试文件的运行命令见 [v2.5完整性协议](references/integrity-v2.5.md)。

## v2.5.1 记忆替代关系校验

仅在替代卡已确认且来源片段未变化时，当前检索才隐藏旧卡。替代证据变化或丢失时，旧卡会标记为 `needs-review`，并列出需复核的替代卡。执行前仍应核对项目当前要求。回归测试 23 项通过，2 项因系统链接权限跳过。


## v2.6 项目接续与交接

新增接续简报、变更影响检查、记忆来源追溯、检索评估和可移植交接包。用法与测试见 [v2.6 接续与交接](references/continuity-v2.6.md)。

## v2.7 多 Agent 协作

统一授权、任务独立性、写入隔离和协作收益的判断顺序。新增 delegation-record 与 delegation-status，记录计划、原生下发、回传、验收或关闭，并检查写入范围及交付修订。详见[协作协议](references/delegation.md)。
