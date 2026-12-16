# Feishu workspace integration

Steer can run a Feishu app bot inside `steer-server`. A Workspace owner enters
the Feishu application credentials in **Settings → Integrations**, selects an
Agent, optionally selects a default Project, and enables the connection.
Project bindings set in Feishu take priority over that default.
No separate bridge deployment or Workspace
API key is required.

Each Feishu App ID can be connected to only one Workspace in a Steer database.
App ID matching is case-insensitive. Connecting an App ID that is already in
use returns a conflict instead of starting a second connection.

## Deployment prerequisite

Set a stable, private encryption key on every `steer-server` instance:

```dotenv
STEER_CREDENTIAL_ENCRYPTION_KEY=replace-with-a-long-random-secret
```

Steer derives a 256-bit encryption key from this value and encrypts every
Feishu App Secret with AES-GCM before storing it. The plaintext secret is never
returned by the API. Keep this value stable and backed up: changing or losing
it makes existing integration credentials unreadable.

## Configure the Feishu app

Create a self-built application in the Feishu developer console. Custom group
webhook bots cannot receive and reply to conversations through this integration.

1. Enable the **Bot** capability.
2. Grant these application permissions:
   - `im:message.p2p_msg:readonly`
   - `im:message.group_at_msg:readonly`
   - `im:message:send_as_bot`
   - `im:message:readonly` (read replied-to messages and download message images)
   - Optional: `im:message.group_msg` (receive group messages without a mention,
     allowing direct replies in threads already connected to Steer)
3. Under Events and Callbacks, select long-connection mode.
4. Subscribe to `im.message.receive_v1`.
   In **Events and Callbacks → Callback Configuration**, also enable
   `card.action.trigger` (card action callbacks) using long-connection mode.
   Model, Project, and cancellation buttons require this callback; no separate
   public callback URL is needed.
5. Publish the application and make it available to the intended users.
6. In Steer, open **Settings → Integrations → Connect Feishu**, enter the App
   ID, select **App Secret** or **Client Assertion (keyless)**, and select the
   Agent and an optional default Project. App Secret mode requires the App
   Secret from the Feishu developer console.

The status changes from `connecting` to `connected` after Feishu accepts the
long connection. Configuration or permission failures appear on the same
settings row. Use **Reconnect** after changing settings in the developer
console.

### ByteDance Client Assertion

For keyless authentication, register and enable the App ID against the
deployment's service PSM in TSP. See the
[Feishu migration SOP](https://bytedance.larkoffice.com/wiki/F0vOwhcxAi5zWqkHmzScvJU6n3U).
Steer uses `fsopen.bytedance.net` for both WebSocket bootstrap and OpenAPI
in this mode.

Build the adapter from `deploy/feishu-tsp` in an environment with access to
the internal Go modules (`GOPRIVATE=code.byted.org go build -o steer-feishu-tsp .`).
Install or mount the binary in the `steer-server` container and set
`STEER_FEISHU_ASSERTION_PROVIDER` to its absolute path there. Provide
`LOAD_SERVICE_PSM` and the workload credentials in that same container through
the deployment's TSP configuration. The adapter defaults to the CN production
site and the ByteDance runtime and accepts `TSP_ENV` and `TSP_RUNTIME_ENV`
overrides. For local integration tests, follow the SOP's DevBox instructions.

The adapter receives the Feishu audience as its only argument. Standard output
is a JSON object with `value` and optional `targetInfo` (`targetService` and
`targetPrefix`). Steer requests the assertion at runtime and does not store it
with the integration. Saving an integration in keyless mode removes any
previously saved App Secret for that bot.

## Conversation behavior

- A direct chat reuses one Steer conversation until `/new` is sent.
- A group message starts a conversation for its Feishu thread. Replies in that
  thread reuse the same Steer conversation.
- The bot creates a topic reply under the original group message
  (`reply_in_thread=true`), rather than posting a separate quoted message in
  the main chat. Task cards, command replies and long-answer fallbacks all
  stay in that topic. Users can open the original message's replies and
  continue there.
- Native Feishu thread IDs and root message IDs resolve to one persisted
  conversation key. Initial reply responses save this association, so later
  messages reuse the session even when only `thread_id` is present. Existing
  thread-ID sessions are reused when no root-message session is bound. The
  aliases contain no copied session state, so `/new`, project switching and
  model selection remain consistent across both identifiers.
- When the bot is mentioned in a reply, Steer reads the immediate parent
  message when starting a new Steer session and includes its text, rich text,
  and supported images as explicit context for the Agent. Replies in an
  existing session submit only the current message and its own attachments;
  previous exchanges already belong to the runtime session.
- Interactive alarm cards retain their visible title, body text, fields and
  detail links. Steer handles both the `title`/`elements` projection returned by
  Message.Get and full legacy/schema 2.0 cards, instead of passing the SDK's
  `[interactive card]` placeholder. Template variables and button callback
  payloads are not message text. If a topic was created before this fix and
  already contains the placeholder, mention the bot with `/new`, then reply to
  the original alarm card again to import its corrected context.
- Every group message requires explicitly mentioning the current bot, including
  follow-up questions and commands inside an existing topic. Unmentioned chatter,
  mentions of other people/bots, mention-all messages and messages from bots
  are ignored before conversation lookup or event recording, even when the app
  has the `im:message.group_msg` permission. Mentioned follow-ups reuse the topic's
  existing session. After `/new` or a Project switch, mention the bot again to
  continue in that topic. Direct chats do not require mentions.
- `/projects` opens a Project selection card for the connected Workspace.
- Integration settings can specify an optional default Project. New private
  and group conversations use the chat's Project binding first, then the
  integration default. With neither configured, tasks run without a Project.
  Existing conversations retain their original Project and execution context,
  even when the integration default changes. Use `/project <project name>`
  to switch the current thread to a different Project.
- `/project` opens the same selection card, with the effective Project selected.
  Applying a selection changes the chat default and resets the current thread.
- `/project <project name>` changes the chat-level default Project, resets the
  current thread, and makes new group threads inherit that Project.
- `/project none` removes the chat-level default Project and resets the current
  thread. New conversations fall back to the integration default Project.
  Existing conversations in other threads remain pinned to the Project
  they started with.
- `/new` starts a new Steer conversation while preserving the current Project
  binding.
- `/model` opens a model selection card using the current execution Runtime's
  model catalog. Select a model, then choose one of its supported effort levels
  (or the model default) and apply. The choice belongs to the current thread,
  keeps the same Steer/native session, and also appears in the Web conversation.
  It applies to subsequent tasks and does not change the Agent's defaults.
  Applying model or Project changes is rejected while a task is running.
  `/new` and Project switching clear the thread's model and effort overrides.
- `/status` opens an additional live execution card for the current thread's active task. If
  the command is sent as a new top-level group message, it follows the most
  recently active task in that chat. The process output is inside a native
  collapsible panel.
- `/cancel` requests cancellation of the active task.
- `/help` displays the available commands.

Project names are matched case-insensitively. A group still uses a separate
Steer conversation per thread, while its Project choice is a chat-level default
for new threads. Project switching is rejected while the current thread's task
is still running because a Steer conversation is pinned to its Project and
Runtime.

Incoming Feishu event IDs are persisted and are also used as Steer task
idempotency keys. Pending events are recovered when the connection restarts.
The integration adds a typing reaction while the Agent is working and creates
an execution card immediately after task submission. Its process panel is
collapsed by default; the heading shows a short activity label such as tool
execution, thinking, workspace preparation, or reply generation. It does not
show commands, paths, generated prose, or a persistent tool-call count.
An active tool takes precedence over incoming commentary in the heading:
scripts, searches, file reads/changes, and tests get their own short labels.
Between tools, the heading shows thinking; the final phase shows reply generation.
The chevron points right when collapsed and down when expanded.
Expanding it shows a transcript following the Web execution process: Agent
commentary is displayed directly as Markdown, with its paragraphs intact.
Consecutive completed tools form nested collapsed groups such as "Ran 2
commands" or "Ran a command · Updated files". Expanding a group reveals the
individual operations, each with its name and command/target on separate
lines, followed by a short error line on failure. Completed groups avoid
repeating a completion badge on every operation. Successful grep
results, file contents, patches and command logs are not copied into the feed.
Active tools remain visible beside completed groups. Reasoning events use
the same short status descriptions as the Web process view. Canonical
item events and the tool protocols used by Claude, Qoder/QwenWork, OpenCode,
and Pi are projected into the card. The card refreshes when content or status
changes, at most once per second. Runtime providers that do not expose a given
kind of activity cannot display it.

While the task is running, a small **Stop** icon sits beside the process chevron.
It cancels that specific Run, preserves the session, and disappears when the
task ends. Public collapsible panels do not expose a hover-only button area;
the icon is currently persistent, with a tooltip on hover. The documented
hover button area belongs to the checker component, which this card does not use.

The final answer appears below the collapsed process panel in the same card.
By default it appears when the task finishes; **Stream replies** enables
incremental final answers when the Runtime exposes `final`/`final_answer`
events. The transcript retains recent whole message and action-group blocks
within its byte budget, without adding omission notices to the Agent's progress. Complete
events remain in Steer. Answers beyond the card's display budget are
also sent as a complete rich-text reply. If sending or updating a card fails,
the complete final reply falls back to a rich-text message inside the same
topic. A failed topic-send request is never downgraded to a standalone group
message; transient retries use the same message UUID to avoid duplicate replies.

Card routing and interaction bindings are persisted, so buttons still route
correctly after a server restart. Selection cards can be applied once and
expire after seven days. A card from another chat, an old session/Project, or a
different Runtime cannot overwrite the current selection. Other members of a
group may interact with its shared cards, consistent with the shared thread
session. Forwarded cards cannot execute actions in the destination chat.

Text, rich-text, and image messages are supported. Steer downloads images
through the message-resource API and applies the same limits as the Web task
input: at most 4 images, 5 MB per image, and 16 MB in total; PNG, JPEG, WebP,
and GIF are accepted. Images imported from the parent message in a new session count toward the
same limits. Other file, audio, and video attachments are not forwarded yet.

## Runtime model

The integration manager is an internal `steer-server` component. At startup it
loads all enabled Workspace integrations and starts one Feishu channel for each
configured application. Creating, editing, disabling, reconnecting, or deleting
an integration updates that channel without restarting the server.

Migration `000053_feishu_thread_aliases.sql` adds the persistent thread-to-session
alias lookup. Update Steer Server to apply it at startup and enable topic
replies. The frontend, Relay Server and Relay Node require no changes for this
Feishu update.

Multiple `steer-server` replicas may open long connections for the same App ID;
Feishu distributes incoming events among those connections. This version does
not add cross-replica ownership leases or duplicate protection for pending-event
recovery. Deployments that require strict exactly-once replies should keep one
integration worker replica until that coordination layer is implemented.
