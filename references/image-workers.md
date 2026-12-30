# 临时生图 worker 与交付回执

主 Agent 保留最终图与必要状态。过程记录只放在任务独占目录。此协议不调用图片工具，也不授予额外轮次、上传或付费权限。

## 分工与下发

1. 先核对用户与宿主授权、原生 worker、图片工具和参考图访问方式。确认能否跨 Agent 返回图片。工具可见不代表可用，实际生成遵循所用生图技能。
2. 主 Agent 写明用途、风格、必须保留项、允许改动、验收条件、尺寸或比例、背景、数量、重试预算、工具及外部处理权限。每张参考图注明用途，例如「只参考轮廓」「只参考配色」「原图，保留标志」。给出 worker 可读的绝对路径或附件，不假设继承父对话附件。
3. 按[协作协议](delegation.md)先固定修订与输入，再登记 planned。把全部交付路径包含在独占 writePaths 内，排除简报、原图、回执及规范记忆。下发前 delegation-check，工具成功后用真实 ID 登记 spawned。优先无历史继承。
4. 默认完成获准的一轮。没有额度时不自行追加生成，失败或不符要求如实返回。禁止覆盖原图。中间稿、完整提示词、参数、参考清单、工具可见返回与自检结果留本地，缺失的模型、种子、调用或保存证据写「未知」。不保存凭据、无关隐私或隐藏推理。
5. worker 仅回传任务 ID、修订、最终图原生产物或绝对路径、简短状态及阻碍。不要回传 Base64、提示词、过程报告或中间图。主 Agent 查看最终图，用原生产物或 `![说明](绝对路径)` 展示。路径无效不能宣称交付。宿主仍可能将摘要或 worker 消息注入主对话，无法保证完全隔离或删除记录。

## 可复核的本地 PNG 流程

以下命令在项目根目录执行。将 $cli 设为技能目录下 scripts/memory.mjs 的绝对路径。所有 JSON 内路径使用项目相对路径和正斜杠。示例任务 poster-r3 只登记 art/poster-r3 为写入范围。

主 Agent 在下发前保存 brief.json。references 无参考图时填空数组，role 为非空用途说明，最多 100 字符。finals 每项给出正整数 width 和 height 或精确整数比 ratio，两者都有时分别检查。transparent 可省略，省略时只记录实际表现。process 是可选的本地过程报告路径。

~~~json
{
  "revision": "r3",
  "references": [{"path":"refs/base.png","role":"保留标志外形"}],
  "finals": [{"path":"art/poster-r3/final.png","width":1536,"height":1024,"ratio":"3:2","transparent":true}],
  "process": "art/poster-r3/report.md"
}
~~~

pin.json 包含 `{"revision":"r3","sources":["brief.json","refs/base.png","requirements.md"]}`，其中 requirements.md 是本例的创意要求文件。先执行 `node $cli task-pin --project . --task poster-r3 --input pin.json` 固定这些文件，按上节正常派工。主 Agent 收到成果后核对 worker 身份并登记 returned。bind.json 只列全部最终图与简报中声明的过程报告，例如 `{"revision":"r3","artifacts":["art/poster-r3/final.png","art/poster-r3/report.md"]}`。一次性绑定前先检查路径与文件是否齐全。

~~~powershell
node $cli task-bind --project . --task poster-r3 --input bind.json
node $cli image-receipt --project . --task poster-r3 --input brief.json --dry-run
node $cli image-receipt --project . --task poster-r3 --input brief.json
node $cli image-verify --project . --task poster-r3
~~~

每步检查退出码。预览执行同样的核验，不写回执。正式命令由主 Agent 在 .project-memory/tasks/poster-r3/image-receipt.json 独占创建回执，重复创建会报错。回执含修订、计划与简报摘要、参考图角色与 SHA-256、最终图 SHA-256、像素尺寸、Alpha 范围及可选报告摘要。终端只返回状态、路径与人工检查项。verified 为 true 表示已从磁盘重算并比对回执。image-verify 允许 returned 或 accepted 状态，自动重查依赖、任务绑定和当前文件。接收前与复用前均需显式执行，普通 task-verify 不包含图像检查。已生成回执时，accepted 会自动重验并记录 imageVerified，delegation-health 复核已验收回执，缺失或改动会报错。修订变化或绑定错误时保留证据，按协作协议换新任务 ID，禁止覆盖记录。

## 验收边界与降级

- 自动检查仅支持静态、非交错、每通道 8 位 PNG（含灰度、RGB、索引色、Alpha 和 tRNS），单图最多 64 MiB 和 33,554,432 像素，简报、任务清单、交付清单和回执各不超过 1 MiB。检查块校验码、扫描行与实际像素。transparent=true 要求至少一个像素 Alpha 小于 255，false 要求全部为 255。完全不可见的图片会被拒绝。其他格式或超限时停止，注明未验证。
- 少量半透明像素也能满足 true。主 Agent 目视核对背景是否真正移除、边缘、主体、文字、构图、参考角色、画风和保留项，并核对授权范围与工具来源。文件哈希无法证明实际生成过程、来源权利或审美质量。记录人工检查证据后才能 accepted。任务记录依赖可信的本地文件管理，未提供数字签名。
- worker 无工具或无法跨 Agent 返回图片时，worker 只整理素材和提示词，主 Agent 在授权范围内生成，注明过程可能进入主对话。无法落盘时仅保留真实可用产物链接并注明可能过期，标注无本地回执。不为绕过展示限制下载远程媒体，不擅自上传素材或重建高成本服务。
