# Conversation Task API

Task API 用于从外部系统异步调用 Steer Agent，同时复用网页端相同的会话、
Runtime、远端工作目录和 Agent 原生 thread。通过同一个 `conversationId`
持续提交任务，即可获得长对话能力；通过 SSE 接口可以实时接收 Agent 输出。

## 快速开始

Docker Compose 默认地址：

```text
Steer Web:       http://localhost:3000
Steer Server:    http://localhost:8080
Task API base:   http://localhost:8080/api/v1
Relay Server:    http://localhost:8787
```

如果 `.env` 修改了 `STEER_SERVER_PORT`，请将示例中的 `8080` 替换为实际端口。
可以通过以下命令查看端口映射：

```bash
docker compose port steer-server 8080
```

在 Steer 网页的 **Settings → API access** 中创建 API Key。Agent ID 可以在
Agent 列表右侧复制，Project ID 可以在 Project 菜单中复制。

```bash
export STEER_BASE_URL=http://localhost:8080/api/v1
export STEER_API_KEY=steer_sk_replace_me
export STEER_AGENT_ID=replace-with-agent-id
export STEER_PROJECT_ID=replace-with-project-id
```

提交第一个任务：

```bash
curl --fail-with-body --silent --show-error \
  --request POST "$STEER_BASE_URL/tasks" \
  --header "Authorization: Bearer $STEER_API_KEY" \
  --header 'Content-Type: application/json' \
  --header 'Idempotency-Key: example-request-001' \
  --data "$(jq -n \
    --arg agentId "$STEER_AGENT_ID" \
    --arg projectId "$STEER_PROJECT_ID" \
    --arg prompt '检查项目并总结其结构。' \
    '{agentId: $agentId, projectId: $projectId, prompt: $prompt}')"
```

仓库中还提供了完整的一键流式验证脚本：

```bash
STEER_API_KEY="$STEER_API_KEY" \
STEER_AGENT_ID="$STEER_AGENT_ID" \
STEER_PROJECT_ID="$STEER_PROJECT_ID" \
./scripts/verify-task-stream.sh
```

脚本依赖 `curl` 和 `jq`，会创建任务、实时打印正文，并在结束后查询最终状态。

## 鉴权与权限

外部客户端使用 Workspace 级 API Key：

```http
Authorization: Bearer steer_sk_...
```

API Key 自动绑定创建它的 Workspace，因此外部客户端不需要传递
`X-Steer-Workspace`。Key 只能访问所在 Workspace 中的 Agent、Project、会话和任务。

| Scope          | 允许的操作                   |
| -------------- | ---------------------------- |
| `tasks:write`  | 创建新会话任务、继续已有会话 |
| `tasks:read`   | 查询任务、订阅事件、查询产物 |
| `tasks:cancel` | 取消任务                     |

网页默认创建包含全部三个 Scope 的 Key。原始 Token 只返回一次；Steer 数据库仅保存
Token 哈希。API Key 不能创建、列举或撤销其他 API Key，这些管理操作必须使用网页登录
Session 完成。Token 泄露后应立即在网页中撤销并重新创建。

浏览器内的 Steer Web 继续使用 `steer_session` Cookie，现有登录和聊天接口保持兼容。

## API 概览

| Method | Endpoint                                         | Scope          | 用途                           |
| ------ | ------------------------------------------------ | -------------- | ------------------------------ |
| `POST` | `/api/v1/tasks`                                  | `tasks:write`  | 创建会话并提交第一个任务       |
| `POST` | `/api/v1/conversations/{conversationId}/tasks`   | `tasks:write`  | 在已有会话中继续对话           |
| `GET`  | `/api/v1/tasks/{taskId}`                         | `tasks:read`   | 查询状态、最终正文、事件和产物 |
| `GET`  | `/api/v1/tasks/{taskId}/events?after={sequence}` | `tasks:read`   | 订阅 SSE 实时事件              |
| `GET`  | `/api/v1/tasks/{taskId}/artifacts`               | `tasks:read`   | 查询任务产物                   |
| `POST` | `/api/v1/tasks/{taskId}/cancel`                  | `tasks:cancel` | 取消正在执行的任务             |

## 创建任务

### 创建新会话

```http
POST /api/v1/tasks
Authorization: Bearer steer_sk_...
Idempotency-Key: client-request-123
Content-Type: application/json

{
  "agentId": "agent-id",
  "projectId": "project-id",
  "prompt": "Inspect the project and summarize its architecture.",
  "metadata": {
    "source": "automation",
    "externalTaskId": "job-42"
  }
}
```

请求字段：

| 字段             | 必填           | 说明                                                       |
| ---------------- | -------------- | ---------------------------------------------------------- |
| `agentId`        | 是             | 当前 Workspace 中的 Agent ID                               |
| `prompt`         | 是（无图片时） | 本轮用户消息                                               |
| `projectId`      | 否             | 当前 Workspace 中的 Project ID；设置后会话固定到该 Project |
| `metadata`       | 否             | 任意合法 JSON，随 Task 持久化，方便外部系统关联任务        |
| `conversationId` | 否             | 兼容字段；建议续接会话时使用 URL 形式                      |
| `sessionId`      | 否             | `conversationId` 的兼容别名                                |
| `idempotencyKey` | 否             | Header 的兼容字段；建议使用 `Idempotency-Key` Header       |

成功创建返回 HTTP `202 Accepted`：

```json
{
  "taskId": "2f74d63c-...",
  "conversationId": "36b9af23-...",
  "sessionId": "36b9af23-...",
  "runId": "run_...",
  "status": "running",
  "task": {
    "id": "2f74d63c-...",
    "conversationId": "36b9af23-...",
    "runId": "run_...",
    "agentId": "agent-id",
    "status": "running",
    "source": "api"
  },
  "userMessage": {
    "id": "message-id"
  },
  "assistantMessage": {
    "id": "message-id"
  }
}
```

API 创建的会话是普通 Steer 会话，会出现在网页会话列表中。

### 引用与临时委派

在已有会话中提交任务时，可使用以下可选字段（JSON 和 multipart 均支持）：

| 字段                  | 说明                                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `targetAgentId`       | 本轮临时执行的 Agent。必须属于当前 Workspace，并在会话机器上有可用 Runtime；主 Agent 不变。                 |
| `referencedMessageId` | 引用本会话中已完成的 Agent 回复。服务端保存该回复的内容快照，不接受客户端提供引用正文。                     |
| `referenceMode`       | `explicit` 指定引用；`latest` 取最新完成回复；`none` 明确不引用。委派时省略引用字段会默认引用最新完成回复。 |

```json
{
  "agentId": "primary-agent-id",
  "targetAgentId": "delegate-agent-id",
  "prompt": "请检查这个结果，并指出需要调整的地方。",
  "referencedMessageId": "completed-message-id",
  "referenceMode": "explicit"
}
```

将上述请求提交到 `POST /api/v1/conversations/{conversationId}/tasks`。委派 Agent 使用独立的原生会话，只收到本轮请求、引用内容和自己的指令/Skills；工作目录和 Git worktree 与原会话一致。委派支持本地目录和可复用的 Git 会话 worktree，临时目录不能作为共享执行位置。每个会话仍只允许一个活动任务；委派任务会创建独立子会话，因此不会占用父会话的活动任务。

返回的 `delegationSession` 是新建的项目会话，包含父会话关联。返回的顶层 `conversationId` / `sessionId` 仍为父会话 ID，`task.conversationId` 为执行任务的子会话 ID。原会话显示简短状态和子会话入口，执行过程在子会话中查看，完成后结果同步回原会话。

返回的 `userMessage.context` 和 `assistantMessage.context` 包含 `agentId`、`agentName`、`ownerAgentId`、`delegated` 以及 `taskId`、`delegationSessionId` 和可选 `reference`，重新加载会话仍可恢复作者和引用。

委派完成后，使用主 Agent ID 再发送任务即可继续原会话；Steer 会将委派结果纳入主 Agent 的共享上下文。也可以通过 `referencedMessageId` 明确引用某条委派结果。网页中的“交给主 Agent 继续”只准备输入草稿，需要用户发送后才执行。

### 幂等提交

生产调用应为每次逻辑请求设置唯一的 `Idempotency-Key`，最大长度 200 个字符。

- 第一次提交返回 `202 Accepted`。
- 使用相同 Key 重试时返回原 Task，HTTP 状态为 `200 OK`。
- 相同 Key 不会创建第二个 Relay Run，也不会重复写入用户消息。

Key 应在调用方生成并持久化。网络超时后应使用原 Key 重试，而不是生成新 Key。

### 图片输入

有图片时使用 `multipart/form-data`：

```bash
curl --fail-with-body --request POST "$STEER_BASE_URL/tasks" \
  --header "Authorization: Bearer $STEER_API_KEY" \
  --header 'Idempotency-Key: image-request-001' \
  --form "agentId=$STEER_AGENT_ID" \
  --form "projectId=$STEER_PROJECT_ID" \
  --form 'prompt=分析这张截图中的问题。' \
  --form 'metadata={"source":"screenshot-check"}' \
  --form 'images=@./screenshot.png'
```

限制：

- 最多 4 张图片。
- 单张最大 5 MiB。
- 总大小最大 16 MiB，请求最大 18 MiB。
- 支持 PNG、JPEG、WebP 和 GIF。
- `metadata` 在 multipart 请求中必须是 JSON 字符串。

## 复用长对话上下文

创建第一个 Task 后保存响应中的 `conversationId`。后续请求使用：

```http
POST /api/v1/conversations/{conversationId}/tasks
Authorization: Bearer steer_sk_...
Idempotency-Key: client-request-124
Content-Type: application/json

{
  "agentId": "agent-id",
  "prompt": "Now implement the first recommendation."
}
```

```bash
curl --fail-with-body --silent --show-error \
  --request POST \
  "$STEER_BASE_URL/conversations/$CONVERSATION_ID/tasks" \
  --header "Authorization: Bearer $STEER_API_KEY" \
  --header 'Content-Type: application/json' \
  --header 'Idempotency-Key: example-request-002' \
  --data "$(jq -n \
    --arg agentId "$STEER_AGENT_ID" \
    --arg prompt '继续实现刚才提到的第一项建议。' \
    '{agentId: $agentId, prompt: $prompt}')"
```

同一个 `conversationId` 会复用：

- Steer 会话历史与压缩后的上下文。
- Relay `sessionId` 和 Agent Runtime 原生 thread。
- 已选定的 Project、Runtime 和远端工作目录。
- Git Project 的可复用 session worktree（启用该执行模式时）。

不要在同一会话中并发执行两轮任务。已有 Task 未结束时再次提交会返回：

```http
HTTP/1.1 409 Conflict
Content-Type: application/json

{
  "error": "This conversation already has an active task.",
  "code": "conversation_busy"
}
```

不同会话可以并发执行，最终并发能力由 Relay Node 的 Runtime capacity 决定。

## 流式输出

Task 创建接口立即返回，不保持请求连接。调用方随后使用返回的 `taskId` 连接 SSE：

```bash
curl --no-buffer --fail-with-body \
  "$STEER_BASE_URL/tasks/$TASK_ID/events?after=0" \
  --header "Authorization: Bearer $STEER_API_KEY" \
  --header 'Accept: text/event-stream'
```

事件格式：

```text
id: 26
event: relay.event
data: {"sequence":26,"type":"assistant.message.delta","data":{"delta":"Hello"}}

event: steer.done
data: {}
```

| SSE event     | 含义                                                  |
| ------------- | ----------------------------------------------------- |
| `relay.event` | Relay Run 产生的实时事件，完整事件位于 `data` JSON 中 |
| `steer.done`  | 本次事件流正常结束                                    |
| `steer.error` | 事件流中断，`data.error` 包含错误信息                 |

消费 Agent 正文时建议使用标准事件：

```json
{
  "sequence": 26,
  "type": "assistant.message.delta",
  "data": {
    "delta": "增量正文",
    "item_id": "message-item-id"
  }
}
```

Relay 还可能同时发送 `runtime.<provider>.item.agentMessage.delta` 等 Runtime 原生事件。
它们用于展示 provider 特有的执行过程，正文可能与标准 `assistant.message.delta` 重复。
只需要文本流的调用方应仅拼接标准事件，避免输出两遍。

工具调用、命令执行、推理进度等也通过 `relay.event` 发送。调用方可以根据
`data.type` 选择展示或忽略，未知事件类型应安全忽略，以兼容 Relay 后续扩展。

### 断线续传

保存每个事件的 `sequence` 或 SSE `id`。连接中断后使用最后成功处理的序号重连：

```text
GET /api/v1/tasks/{taskId}/events?after={lastSequence}
```

服务只返回该序号之后的事件，调用方还应按 `sequence` 去重。`after` 必须是非负整数。

SSE 正常结束后建议再调用一次 `GET /tasks/{taskId}`，以服务端投影的 `content`
作为最终正文。最终投影可以处理 provider 的 completed/final 事件，可靠性高于客户端自行
拼接所有 delta。

### 反向代理配置

Steer Server 已返回：

```http
Content-Type: text/event-stream
Cache-Control: no-cache, no-transform
X-Accel-Buffering: no
```

域名或 LB 前仍需确认：

- 关闭响应缓冲与压缩聚合。
- 允许长连接，并将读取超时设置为 Agent 任务可能运行的最长时间。
- 不缓存 `/api/v1/tasks/*/events`。
- 及时向客户端转发小数据块，而不是积累到固定大小后一次性发送。

浏览器原生 `EventSource` 不能设置 `Authorization` Header。外部网页应用应使用
`fetch()` + `ReadableStream` 读取 SSE，或者通过自己的后端代理，不要把 API Key 放入
URL 查询参数。

## 查询任务

```http
GET /api/v1/tasks/{taskId}
Authorization: Bearer steer_sk_...
```

响应示例：

```json
{
  "task": {
    "id": "task-id",
    "conversationId": "conversation-id",
    "runId": "run-id",
    "agentId": "agent-id",
    "source": "api",
    "status": "succeeded",
    "result": "最终完整回复",
    "error": null,
    "metadata": {
      "externalTaskId": "job-42"
    },
    "createdAt": "2026-09-30T10:00:00Z",
    "updatedAt": "2026-09-30T10:00:12Z",
    "startedAt": "2026-09-30T10:00:01Z",
    "completedAt": "2026-09-30T10:00:12Z"
  },
  "run": {
    "id": "run-id",
    "status": "succeeded"
  },
  "content": "最终完整回复",
  "error": null,
  "events": [],
  "artifacts": []
}
```

可能的状态：

| 状态         | 含义                              |
| ------------ | --------------------------------- |
| `queued`     | 已进入队列，等待 Runtime capacity |
| `running`    | Agent 正在执行                    |
| `cancelling` | 已请求取消，等待 Runtime 确认     |
| `cancelled`  | 已取消                            |
| `succeeded`  | 执行成功                          |
| `failed`     | 执行失败，查看 `error`            |

读取 Task 时 Steer 会同步 Relay 最新状态、最终正文和产物，并将投影持久化到数据库。

## 取消任务

```bash
curl --fail-with-body --silent --show-error \
  --request POST "$STEER_BASE_URL/tasks/$TASK_ID/cancel" \
  --header "Authorization: Bearer $STEER_API_KEY"
```

取消是异步过程。接口接受请求后仍应继续查询 Task，直到状态变为 `cancelled`、
`succeeded` 或 `failed`。

## 查询产物

```bash
curl --fail-with-body --silent --show-error \
  "$STEER_BASE_URL/tasks/$TASK_ID/artifacts" \
  --header "Authorization: Bearer $STEER_API_KEY"
```

Task 进入终态后，Steer 会同步 Relay 暴露的可交付产物。不是每个 Task 都会产生 Artifact；
普通聊天回复位于 Task 的 `content` 字段。

## 错误处理

错误响应统一至少包含 `error`：

```json
{
  "error": "human-readable error message"
}
```

常见 HTTP 状态：

| 状态  | 场景                                            | 建议                              |
| ----- | ----------------------------------------------- | --------------------------------- |
| `400` | 字段缺失、ID 不匹配、图片或幂等 Key 不合法      | 修正请求，不要原样重试            |
| `401` | API Key 无效、已撤销或格式错误                  | 更换 Key                          |
| `403` | Key 缺少所需 Scope                              | 创建具有正确 Scope 的 Key         |
| `404` | Task、Agent、Project 或会话不属于当前 Workspace | 检查 ID 和 Key 所属 Workspace     |
| `409` | 会话忙、Project/Runtime 与会话不兼容            | 等待当前 Task 结束，或使用新会话  |
| `5xx` | Steer、Relay 或 Runtime 暂时异常                | 使用原 `Idempotency-Key` 退避重试 |

不要对 `409 conversation_busy` 自动创建新会话，否则会丢失原会话的长上下文和 Runtime
thread。应等待现有 Task 进入终态后，再使用原 `conversationId` 提交下一轮。

## API Key 管理接口

以下接口仅供已登录的 Steer Web 或带登录 Cookie 的管理客户端使用，不能使用 API Key
调用：

```text
GET    /api/v1/api-keys
POST   /api/v1/api-keys
DELETE /api/v1/api-keys/{apiKeyId}
```

创建请求：

```json
{
  "name": "CI automation",
  "scopes": ["tasks:read", "tasks:write", "tasks:cancel"]
}
```

创建响应中的 `token` 只显示一次，应立即保存到 Secret Manager，不要提交到 Git、日志或
前端代码。

## 兼容性

原有 `POST /api/v1/chat` 保持支持，并维持历史响应结构。它现在是统一 Task 执行链路上的
兼容适配器，因此网页和外部 API 在会话上下文、Runtime thread、持久化和 Relay 执行行为
上保持一致。

新集成应优先使用 Task API，因为它提供稳定的 `taskId`、幂等提交、SSE、状态查询、取消
和产物接口。

### 会话整理与搜索（Web 登录账号）

个人会话支持 `PATCH /api/v1/sessions/{id}/navigation`，字段为可选的
`title`（去除首尾空白后 1–160 字）和 `pinned`。只更新导航信息，
不改变执行目录、Agent 或活动时间。
接收的协作会话不能修改所有者的会话名称或导航信息。

`GET /api/v1/session-search` 支持以下参数：

| 参数          | 行为                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `q`           | 标题和用户／已完成 Agent 消息的关键词搜索，大小写不敏感；多个空白分隔的词要求全部匹配标题或同一条消息；上限 200 字、8 个词 |
| `projectId`   | 指定项目，可省略                                                                                                           |
| `from` / `to` | 按会话最近活动时间筛选，RFC 3339，起点包含、终点不包含                                                                     |
| `offset`      | 分页偏移，默认 0；每页最多 50 个会话                                                                                       |

返回 `{results, hasMore}`；每个会话合并成一个结果，包含项目名称、标题、时间、
置顶状态、最近一条匹配消息的 `messageId` 和正文摘要 `snippet`，以及
`matchCount`。收到且已接受的协作会话额外返回 `shareId`，打开时仍须经过
协作访问 API 的即时授权检查。默认搜索当前个人工作区和该账号已接受的会话授权；
不搜索未接受或已撤销授权、其他账号的私人会话、Agent 思考或工具日志。
关键词中的 `%`、`_` 和反斜杠按普通字符处理，支持中文、英文和代码标识符；
这是数据库关键词检索，不包含语义搜索。Workspace API Key 无权调用这些接口。

Web 固定按最后一条消息的发送时间倒序排列，置顶优先；仅点击查看、重命名和
工具进度更新不会改变顺序。没有消息时使用创建时间。搜索结果点击后定位到匹配消息。
不再提供排序切换或会话归档；此前归档的会话仍显示在普通列表中，并可搜索和继续使用。

### Conversation Effort

Task requests accept an optional `reasoningEffort` alongside `model` (JSON or
multipart). A nonempty value selects that model's reasoning level for this turn
and subsequent turns in the same conversation. An empty string restores Runtime
and model defaults. Omission retains the saved choice for the same Agent/model;
switching Agent or model resets it. Delegation does not inherit the parent's
Effort. Agent configuration is not modified.

The server validates choices against the Node's `model_catalog` and
`supports_reasoning_effort` capability. Unsupported values return 400; old Nodes
return 409 rather than silently ignoring the setting. Sessions expose
`reasoningEffort`; message context snapshots it for each turn.

Relay models may report `supported_reasoning_efforts`, `default_reasoning_effort`,
and `load_percent`. Load is a provider snapshot, can exceed 100%, and is omitted
when unavailable. Compatible Nodes refresh their catalogs in the background every
minute without blocking heartbeats. The picker refreshes on open and every 30
seconds while open, and hides load snapshots older than five minutes. These
fields and per-task Effort require the matching Relay Server/Node update.

## Agent 与流程 Skill 的完整文件下发

任务执行时，Steer 合并执行 Agent 绑定的 Skill 与流程指定的 `skillIds`，
按 Skill ID 去重并读取完整文件包。系统 Agent 任务也采用相同方式。
Steer 将当前 `SKILL.md` 正文和全部引用文件作为固定快照提交给 Relay；
任务排队之后修改 Skill 不会改变已提交任务的版本。

Relay Node 在启动 Agent 前安装完整包，并提供安装后的绝对 `SKILL.md`
路径。版本由文件路径、内容和执行权限生成；保存相同内容不改变版本，
引用规则或脚本发生变化会安装新版本。相同版本复用节点缓存，不重复写入。
ZIP 的可执行权限会保留；旧包中以 shebang 开头的文本脚本也会标记为可执行。
这些执行元数据保存在现有 Skill 文件 JSON 中，无需数据库迁移。

需一起升级 Relay Server、执行 Node 和 Steer 后端。新版节点会自动声明
`relay.skills=1`，旧节点无法领取带 Skill 的任务；如果指定机器尚未升级，
任务会等待支持该功能的节点。完整文件包仍随提交和领取任务传输，当前版本
缓存优化的是节点磁盘安装。

联合开发使用仓库根目录的本地 Go workspace（`server` 与 `../relay`）。
完整 Skill 支持要求 Relay `v0.5.15` 或更新版本。`server/go.mod`、
`.env.example` 和 Compose/Dockerfile 的默认版本统一使用 `v0.8.5`；
已有部署若配置了 `RELAY_VERSION`，升级时也需更新该覆盖值。

### 更新 AgentBuddy Skill

`POST /api/v1/skills/{skillId}/sync` 从 Skill 已保存的 AgentBuddy 来源获取
`newest` 版本，并原地替换名称、说明、`SKILL.md` 和完整附属文件包。
Skill ID、创建时间以及 Agent／审查流程的关联保持不变。
请求可带 `{"updatedAt":"2026-11-25T00:00:00Z"}`，使用读取详情时的时间戳，
防止旧页面覆盖别人已保存的修改。响应为 `{"skill":{...},"changed":true}`；
内容相同则 `changed` 为 `false`。仅支持当前工作区内从 AgentBuddy 导入的 Skill。

同步会覆盖已保存的本地修改，并移除上游已删除的文件。未保存的页面草稿
会禁用更新入口；下载失败、包校验失败或下载期间 Skill 被修改时，不覆盖
现有数据。并发修改返回 HTTP 409，需要重新读取详情后再更新。
新任务读取更新后的完整包；已提交任务继续使用提交时的 Skill 快照。
该功能由用户手动触发，没有新增定时同步任务或数据库迁移。

### 会话回复中的远端文件

登录用户可以通过 `GET /api/v1/runs/{runId}/files/content?path=<文件路径>`
预览 Agent 回复中链接的文件，通过 `/files/download` 下载原始字节。
图片（PNG、JPEG、GIF、WebP、SVG）、PDF、Markdown 和文本在工作台内预览；
其他文件类型提供下载。绝对路径与 `file:///...` 链接均从该 Run 实际执行的
Node 读取，包括 AGY 的 `.gemini/antigravity-cli/brain` 等工作目录之外的产物。
不会根据当前会话选中的 Runtime 或项目机器重新定位旧文件。

接口先校验 Workspace 和 Run 权限，再使用 Markdown 语法解析该轮 Agent
回复中的文件链接。用户消息、代码块内的假链接、其他 Run 的链接或任意路径
不构成读取授权。Markdown 文档中的相对图片按文档目录解析；请求通过
`sourcePath` 指定原文档，后端校验该文档确实出现在回复中，并读取它的实际
内容确认子文件引用。会话协作访问遵循原会话共享权限，匿名分享快照不开放
远端文件访问。

预览最多 8 MiB，下载最多 32 MiB。下载不会转码或截断，超过限额会明确报错。
SVG 使用图片上下文，PDF 仅通过 `application/pdf` Blob URL 交给浏览器原生查看器，
HTML 作为文本显示；不会把文件内容插入网页执行。读取要求原 Node 在线且文件仍存在，尚不自动归档为
持久 Artifact。需一起更新 Steer 前后端、Relay Server 和执行 Node（Relay `v0.8.5` 或更新版本）；此次文件
读取功能没有增加数据库迁移，原工作目录浏览接口继续保持目录边界检查。
