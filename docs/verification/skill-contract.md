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
- 控制面不 clone 仓库。仅配置 Git URL 时，在首次回传前显示尚未读取声明，不伪造能力。当前配置预览不是仓库最新版本的证明。
- 每轮报告包含完整 manifest 快照和 `asset_revision`。必须标明实际测试的 commit；有生成代码时还需保留内容哈希、构建证据和对应产物。不能只用基础 commit 冒充修改后的测试资产。
- Agent 根据 diff 补齐缺口，在同一轮执行，更新目录后提交验证仓 MR。MR 合并由仓库流程决定，平台不自动合并。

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
