# message-edit-rewind

Zero-dependency DSH Web Host + Client plugin (`plugins/message-edit-rewind`) for editing or rewinding any previous user message into a forked session.

## Web Client Features (`./client`)

- **Per-message Edit / Rewind actions**: Registers in `conversation.chat.user-actions` (and user-message `contextMenus`) so you can click **Edit** or **Rewind** on an existing user message.
- **Draft Editor Dock**: Registers in `conversation.input.dock` to edit the selected user message draft and click **Fork & Rerun** (or **Fork & Rewind**), dispatching the command through `ctx.remote.session.sendMessage`.
- **Slash Commands**: Registers `/edit` and `/rewind` via `ctx.commandUi.register`.
- **Settings Toggle**: Registers a visible **Message Edit & Rewind** toggle in `settings.general.item` (persisted via `ctx.settingsScope` with `localStorage` fallback).

## Host Commands & Events (`.`)

Send any of the following as a user message (or dispatch via the `message-edit-rewind/request` Cordis event):

- `/rewind list` — list indexed user turns (`#1`, `#2`, ...) and their sequence numbers.
- `/rewind` or `/rewind -1` — fork a rewound session cut right before the last user turn.
- `/rewind <n>` — fork a rewound session cut right before 1-based user turn `#<n>`.
- `/rewind -<k>` — fork a rewound session cut `<k>` user turns back.
- `/edit <new text>` — rewind to before the last user turn in a forked session and submit `<new text>`.
- `/edit #<n> <new text>` — rewind to before 1-based user turn `#<n>` and submit `<new text>`.
- `/edit -<k> <new text>` — rewind `<k>` user turns back and submit `<new text>`.

## Cordis Events

- **Input**: `message-edit-rewind/request` with `{ sessionId, kind, target?, text? }` or `{ sessionId, command }`.
- **Outputs**:
  - `message-edit-rewind/listed` — `{ sourceSessionId, turns }`
  - `message-edit-rewind/completed` — `{ kind, sourceSessionId, targetIndex, targetSeq, boundarySeq, childSessionId, editedText, submitted, workspaceAttached, mode, turnCount }`
  - `message-edit-rewind/error` — `{ kind, sourceSessionId, code, message }`

## Registration

Local relative-path patch (for development/testing):

```bash
dsh web --patch ./profiles/web/message-edit-rewind.patch.yml
```

Profile patch (`profiles/web/cordis.patch.yml`) registers:

```yaml
- insert:
    - id: message-edit-rewind
      name: ./plugins/message-edit-rewind/index.mjs
```

## Public API Limitations

1. **No full browser UI from a standalone `.mjs` plugin**:
   DSH Web's client UI extensions (`@deepseek-ai/dsh-client-ui-commands`, `slots`, `contextMenus`, React views, and Typert RPC bridges, as used by `@deepseek-ai/dsh-client-ui-sidechat`) require a bundled npm package declaring `dsh.client` (`platform: "web"`) and `exports["./client"]`. A standalone `.mjs` plugin loaded via `cordis.patch.yml` runs strictly on the Node.js **Host**, so it cannot render inline edit/rewind buttons on message bubbles, open client dialogs, or intercept `/edit` / `/rewind` in the browser input before submission.
   - **Mitigation**: The plugin provides a reliable Host command/event core and injects an ephemeral `<message-edit-rewind status="ephemeral">` system-prompt notice on command turns so the assistant can report the forked session ID or turn list back to the user, and clears the notice on the next ordinary user turn.
2. **Append-only session logs (fork-based rewind, not in-place truncation)**:
   DSH's public Host session APIs do not support mutating or truncating an existing session's persisted log in place. Rewind/edit therefore creates a new seeded child session via `ctx.agents.create` (attached to the source workspace when `workspaceRegistry` is available) cut before the target `user/message` (and its preceding `turn/start`). If `sessionQuery` or `agents.create` are unavailable in the host runtime, the plugin degrades safely to `mode: "plan-only"` and emits the computed cut boundary without failing.
3. **Subagent sessions**:
   Subagent sessions (`origin: "subagent"`) are refused with `code: "subagent-unsupported"`, consistent with DSH's fork rules.
