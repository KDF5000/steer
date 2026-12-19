# 持续验证 Skill 协议 v1

Steer 只管理任务和报告，Relay 上的 Agent 获取验证资产并驱动工具。新项目接入时提供声明与确定性报告导出器，平台不识别项目名、SDK 版本、Pool 或工具命令。

## 三种信息必须分开

| 信息     | 来源                                                  | 含义                                                   |
| -------- | ----------------------------------------------------- | ------------------------------------------------------ |
| 能力声明 | Skill 包根目录 `verification.manifest.json`           | 支持哪些能力、阶段、维度和指标；不是自检通过或已经执行 |
| 本轮计划 | Agent 的分析经 Skill 工具保存，导出到 `protocol.plan` | 候选来源、选用理由、阶段分配、覆盖验收                 |
| 执行结果 | 确定性工具导出 `protocol.results`                     | 实际执行实例、状态、维度、采集值；不能从计划合成 PASS  |

静态 slots 不再显示，也不再自动产生 configured 状态。旧 DB/API 字段暂留以兼容历史数据。

## 资产获取与版本

- 套件选择附加 Skill，可以立即预览其声明。包根目录与 `SKILL.md` 同级放声明，文件须为文本 JSON。
- 配置验证仓 Git URL 时，执行节点取得 Profile 指定资产 ref 或远端默认分支；仓库资产优先，附加 Skill 只补充能力。
- 日常验证默认不设置 `verification_asset_ref`：每轮新运行开始时 fetch 远端默认分支（通常为 main），将最新 SHA 记录为本轮资产版本，不复用缓存分支作为最新版。
- 同一轮的执行、续派与恢复沿用开始时记录的 SHA 和已准备源码。`verification_asset_ref` 仅用于明确要求固定版本的复现或对照，不是日常验证的必填配置。
- 控制面不 clone 仓库。仅配置 Git URL 时，在首次回传前显示尚未读取声明，不伪造能力。当前配置预览不是仓库最新版本的证明。
- 每轮报告包含完整 manifest 快照和 `asset_revision`。必须标明实际测试的 commit；有生成代码时还需保留内容哈希、构建证据和对应产物。不能只用基础 commit 冒充修改后的测试资产。
- Agent 根据 diff 补齐缺口，在同一轮执行，保存源码、目录文档及执行证据；当前不自动提交 MR。

## 当前失败处理与资产保留

测试发现问题后保留原始失败、已授权动作及恢复记录，Agent 排查原因并给出证据、
具体修复建议和建议的复测方法。当前不自动修改被测代码、推送分支、创建 MR/PR，
也不自动启动修复、Review 和复测循环；用户另行明确要求时再执行对应操作。
既有 MR 的核验和关联展示继续支持。

补测仍需在本轮完成实际执行。执行通过后，工具将准确源码、Case 文档、有效性及
运行证据打包为 Relay data 产物，回传
`test_assets={status:retained,artifact_name,sha256,base_commit,generated_cases}`。
SHA256 标识实际源码与证据快照，base_commit 只标识基础版本，不冒充修改后提交。
MR 不作为本轮验收前提；缺少必要源码/证据、实际执行失败仍不能 PASS。
历史或人工提交的 `status:submitted,commit,mr_url` 继续兼容。

任务下发的 `verificationPolicy.automaticChangeRequests=false` 和
`failureAction=diagnose_and_recommend` 适用于日常运行和排障；旧版 Skill 的自动发布
步骤须切换为仅保留产物，确定性测试和判定规则保持不变。
自动 MR、自动 Review、自动复测列入[长期待办](roadmap.md)，当前未启用。

## 能力声明

`schema_version = steer.verification.skill.v1`；字段：

| 字段                              | 约束                                                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| id / name / version / description | 非空文本，稳定标识、显示名称、资产协议版本与说明                                                                        |
| capabilities                      | `{id,label,description?}` 数组                                                                                          |
| stages                            | 同上，至少一个阶段；阶段顺序按声明/计划提供                                                                             |
| dimensions                        | 同上，例如 sdk、browser、os；不枚举固定版本值                                                                           |
| metrics                           | `{id,label,description?,unit?,scope?}` 数组；scope 可为 summary / result / both（默认），控制汇总或明细展示；不定义门禁 |
| matrix_dimension                  | 可选，引用 dimensions 中的 ID，决定矩阵列                                                                               |

每类定义最多 128 项，ID 不重复，满足 `[a-z][a-z0-9_.-]{0,63}`。只允许声明数据，不执行声明中的 HTML、JS 或命令。

## 运行报告

沿用 `steer.verification.report.v1` 外层和确定性 `verdict`，添加 `protocol` 对象，也可随原始 execution/verdict 上传独立的 `verification_contract.json`。平台存入 `executionJson.test_protocol`。

`protocol.schema_version = steer.verification.run.v1`：

| 字段                  | 内容                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| manifest              | 本轮实际采用的完整能力声明快照                                                                                                                                     |
| asset_revision        | 实际测试资产版本                                                                                                                                                   |
| plan.summary          | 简短计划说明，不粘贴完整 diff                                                                                                                                      |
| plan.stages           | `{id,reason,case_ids,capability_ids}`；阶段与能力必须已声明，用例必须选中                                                                                          |
| plan.selection        | `{case_id,title?,decision,reason}`；decision 为 selected / excluded / unavailable；必须提供理由                                                                    |
| plan.inventory        | `{source,complete}`；complete 仅对明确来源成立，编译注册表完整不代表上游业务场景全覆盖                                                                             |
| plan.coverage         | `{status,errors}`；status 为 pass / fail / incomplete，由 Skill 的覆盖验收工具产生                                                                                 |
| plan.expected_results | 可选应验矩阵；每项 `{stage_id,case_id,dimensions}`，来源必须是已准备的计划和实际注册能力，不能从回传结果倒推                                                       |
| results               | 真实执行实例数组，见下表                                                                                                                                           |
| metrics               | 汇总指标 `{metric_id: number \| null}`；仅允许已声明指标                                                                                                           |
| windows               | 可选窗口数组 `{id,label,kind,status,elapsed_sec?,minimum_sec?}`；kind 为 observation / action，status 为 passed / failed / incomplete / observed；无实测时省略时长 |
| metric_sources        | 可选 `{metric_id: result.id}`，用于给最大值等单项汇总关联具体执行记录                                                                                              |

每条 result：

| 字段            | 含义                                                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| id              | 本轮唯一执行实例 ID，不能把同一结果复制多份来补齐矩阵                                                                                                                                                                                                        |
| case_id / title | 稳定用例 ID / 显示名，同一用例跨维度和阶段自动聚合                                                                                                                                                                                                           |
| stage_id        | 本轮计划阶段 ID                                                                                                                                                                                                                                              |
| status          | passed / failed / error / skipped / cancelled / running                                                                                                                                                                                                      |
| dimensions      | `{dimension_id: string}`；由实际实例提供，不解析 SDK 专用字符串                                                                                                                                                                                              |
| metrics         | `{metric_id: number \| null}`                                                                                                                                                                                                                                |
| error           | 可选错误文本                                                                                                                                                                                                                                                 |
| evidence        | 可选 `[{window_id,groups:[{label,kind,status,final_status?,checks:[{label,actual,minimum?}]}]}]`。kind 为 role / check；status 为 passed / failed / incomplete / observed；终态可单独声明 passed / failed / incomplete。actual 为窗口实测数，未采集为 null。 |

`manifest.stages[].kind` 可选 `gate` / `workload`，分别归到总览的功能门禁与业务覆盖。不声明时不推断分类。执行组合按阶段、用例和完整维度映射精确匹配；维度顺序无关。不适用的组合不进入分母，缺失和重复结果不能计作通过。动作窗口可以只报观测到的增量，不为没有阈值的动作推算达标。整轮耗时、有效观察窗和独立长稳窗口各自展示。

未采集指标用 null 或省略，不填假零。未记录维度显示“未记录”。SDK 3.0 只需由适配器输出 `dimensions.sdk="3.0"`，平台自动多一列和筛选项；执行器是否真正支持新 SDK、机器映射和 ABI，由适配包负责。

平台验证结构、引用、唯一性、状态及指标类型。要接受 PASS，还需确定性 oracle 通过、覆盖验收通过、每个选中用例和计划阶段都有通过记录、没有非通过执行项。失败或无效报告不推进游标；不覆盖原始 oracle 文件。Dry-run 永远不推进游标。

**完整矩阵及业务正确性仍由 Skill 的确定性覆盖工具验收。** 平台不会把维度笛卡尔积当成必测矩阵：某些用例只支持部分版本/环境。缺失组合、操作完成、恢复和 diff 补测证据，必须在 Skill oracle 中检查，再生成 plan.coverage。跳过实例不能填 passed；获准排除的项目应在 selection 中写明确理由。

## UI 和兼容性

- 配置页预览已导入 Skill 声明；运行详情保留实际版本快照。
- 结果页按声明生成维度筛选和阶段矩阵，缺失的应验组合仍可筛选和下钻。未声明应验矩阵时只展示收到的执行记录，不推算覆盖。工具自定义汇总与执行指标归入诊断，窗口证据单独展示，旧报告不回填。
- 没有 protocol 的历史报告走旧展示；有 protocol 但非法则显示解析错误，不能静默回退成“全通过”。
- 原有执行 JSON 可保留详细 diff、构建、部署和诊断证据。平台只使用明确支持的证据字段，不运行自定义渲染代码。
- 不支持的版本拒绝接受；兼容扩展使用可选字段，破坏性修改升级 schema_version。

可运行示例：[浏览器会话验证](examples/browser-run.json)。这是与存储无关的测试夹具，包含三个浏览器、操作系统维度、请求指标和一个不可执行场景。结构定义与后端校验分别位于 `lib/verification-contract.ts` 和 `server/internal/api/verification_contract.go`；二者使用同一示例回归。

## 接入检查

1. Skill 定义声明，并描述授权范围、生命周期、diff 补测和停止收尾规则。
2. 工具导出计划、真实结果及覆盖结论，Agent 原样回传协议与 oracle。
3. 用一个新增维度值验证自动扩列；用缺失记录、非法引用和未知指标验证拒绝 PASS。
4. 回传 `.relay/artifacts.json`，检查 Steer 的结果和资产快照，再开放定时运行。

## Independent persistent observation

A Skill can opt in with hosted Profile `long_running.enabled=true`. This is a
separate lifetime from a bounded verification run. The control plane supplies a
suite-scoped callback credential in the Agent task; the Skill must persist it
with mode 0600 on its execution controller, never in Git or report artifacts.
The deployment needs `STEER_PUBLIC_URL` reachable from that controller and a
random `STEER_VERIFICATION_MONITOR_SECRET` of at least 32 characters.

The supervisor POSTs `{sequence, snapshot}` to
`/api/v1/verification/monitor-ingest/{suiteId}` with its bearer token. Sequence is
monotonically increasing across restarts. Payloads are limited to 2 MiB. Snapshot:

```json
{
  "schema_version": "steer.verification.observation.v1",
  "status": "healthy",
  "observed_at": 1796428800,
  "controller": "stable-controller-identity",
  "cohorts": [
    {
      "id": "stable-instance-id",
      "label": "display label",
      "status": "healthy",
      "generation": "process-generation",
      "started_at": 1796428700
    }
  ],
  "incidents": []
}
```

Statuses: `starting`, `healthy`, `failed`, `unknown`; individual retired cohorts
may report `retired` until explicitly removed. A healthy snapshot requires all
cohorts healthy. Incidents have stable `id`, `timestamp`, `message`, and optional
`resolved_at`/`resolution`. Recovery does not delete historical incident runs.
Use labels and dimension values from evidence, not product-specific UI branches.

Heartbeats older than two minutes generate one incident per last accepted
sequence. Skill incidents also become idempotent `stage=monitor` runs. Automatic
triage uses a new Agent conversation, leaving the daily experiment undisturbed;
it inherits the suite's automatic triage setting. Initial installation has no
heartbeat yet and must not be shown as healthy. The Skill independently detects
its controller and delivery gaps, retaining them until diagnosed and resolved.

A daily report includes `execution.persistent_observation` with `status`,
`continuous`, `window_start`, `window_end`, `before`, `after`, and `incidents`.
Enabled suites cannot advance their cursor without healthy continuous run
observations and a fresh healthy platform snapshot without open incidents.
Stopping the daily run must not stop independently owned persistent workloads.
Use scoped process identity and explicit diagnosis-backed recovery/retirement.

This schema carries observations, not proof of a particular product version's
uptime. Version evidence and correctness oracles remain the Skill's responsibility.

## 关联 MR / PR

外层 `verification_report.json` 可回传 `change_requests` 数组。平台将它保存到
`executionJson.change_requests`，保留代码修复、用例补充和验证框架修复的关联信息。
仅在本轮经授权创建 MR/PR，或关联确实用于解释本轮新变化/失败时回传。
普通通过的重复回归没有此类工作时回传空数组，不因目标版本或测试资产来源于旧 MR
而每轮重复查询、登记。目标提交和资产 SHA 已记录版本来源。
旧版 exporter 也可单独声明 `change_requests.json` data 产物（内容为相同的数组），
平台将其与报告中的关联记录合并；无需改写确定性报告或重新运行测试。

每条记录包含 `url`（已核对的 HTTPS URL）、可选的 `title`、`repository`、`commit`、
`branch`、`status` 和 `recorded_at`。`kind` 为 `code_fix`、`test_case`、
`verification_fix` 或 `other`；`relation` 为 `created`（本轮创建）、
`validated`（本轮验证的提交）或 `reference`（相关参考）。
对于 `validated`，commit 指本轮实际验证的精确版本；status 是记录时快照。
不要从分支名猜测 URL，也不要把运行之前已有的 MR 标成本轮创建。
运行详情主区域仅展示 `created`；`validated` 和 `reference` 放在“执行过程”中的
“版本来源与参考”折叠区。历史报告保留原关联和状态快照，展示调整不删除证据。

关联记录不改变 Oracle 判定或游标。代码修复 MR 不能替代生成用例所需的源码与
执行证据。旧版补测资产 MR 继续兼容展示；产物刷新保留此前关联记录。

## User-triggered persistent recovery

The live monitor offers recovery for a selected unhealthy or stale cohort.
`POST /api/v1/verification/suites/{suiteId}/monitor-recoveries` accepts
`cohortId`, the displayed `generation`, and an optional `reason`.
`GET` on the same endpoint returns independent recovery history and Agent
conversation links. Records use `queued/running/succeeded/failed`; they do not
change daily verification results, freeze status, or the verified commit cursor.
Only one recovery may run per suite. Daily runs, configuration changes and suite
deletion wait for recovery to finish. Repeated submission for the same active
cohort/generation returns the existing record.

The Guardian uses the bound Skill on its execution node. It preserves failed
data/logs, diagnoses the cause, verifies any current recipe proposal, gracefully
replaces only the selected cohort, validates preserved data, and resolves handled
incidents after health and progress are confirmed. Other cohort generations must
remain unchanged. This action does not authorize product changes, releases or
fault injection. Original failed records and any generation gap remain visible.

Declare `monitor_recovery_report.json` and `monitor_recovery_evidence.json`
as Relay data artifacts, each at most 256 KiB. The dispatched task specifies the
`steer.verification.monitor-recovery.v1` and
`steer.verification.monitor-recovery-evidence.v1` schemas. Required report checks
are preserved evidence/data, workload readiness/progress and monitor delivery.
Evidence includes old log/state locators, independent data assertions and at least
two complete new-generation live samples spanning 15 seconds with increasing ops
and zero failures for every case. Success also requires a newer authenticated
heartbeat matching that generation, the original case inventory, unchanged peer
generations and closure of the selected cohort's original incidents.
An Agent's success message or process restart alone cannot confirm recovery.

## 定时运行时区

套件的五段 `scheduleCron` 表达式统一按北京时间（UTC+08:00）计算，与服务器或容器时区无关。例如 `0 2 * * *` 表示北京时间每天凌晨 02:00。星期、日期和月份也按北京时间匹配；调度去重分钟包含 `+08:00` 时区标记。保存已有表达式不做时间换算，历史运行时间戳保持不变。错过的触发时间不会因修改配置而自动补跑。
