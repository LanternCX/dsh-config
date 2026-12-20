# message-edit-rewind

DSH Web Host + Client plugin bundle (`plugins/message-edit-rewind`) for editing or rewinding any durable user message into a forked session.

## Web Client Features (`./client`)

- **Inline Edit / Rewind actions**: Registers in `conversation.chat.user-actions` (receiving `{ messageId }` plus session-scoped `sessionId` and `useChat`), resolves durable `node.kind === 'user'` messages from `ChatNodeStore` (`snapshot.nodes` + `snapshot.order`), and computes the inclusive `atSeq` boundary before the target user turn.
- **Draft Editor Dock**: Registers in `conversation.input.dock`:
  - **Edit**: forks before the target message via `ctx.uiWorkspace.forkSession` / `ctx.sessions.fork` with a non-negative `atSeq` (or creates a fresh session in the same workspace via `ctx.sessions.create` for the first-message boundary), sends the edited text via `ctx.remote.session.prompt` (or `ctx.sessions.binding(childId).session.prompt`), and opens the child via `ctx.uiWorkspace.openSession`.
  - **Rewind**: forks before the target message (or creates a fresh session for the first-message boundary) and opens the child via `ctx.uiWorkspace.openSession` without sending.
- **Settings Toggle**: Uses `ctx.configForms.get('message-edit-rewind')` with `ctx.configForms.whileServed(['message-edit-rewind'], ...)` to register a **Message Edit & Rewind** `Switch` row (from `@deepseek-ai/dsh-client-ui-primitives/client`) in `settings.general.group.interaction.item`, saving changes via `form.set('enabled', next)`.

## Host Features (`.`)

- **Volatile Config**: Exports `Config = z.object({ enabled: z.boolean().default(true).volatile() })` using `@deepseek-ai/schemastery`, calls `settings.configure({ auto: false }, ctx.fiber)`, and reads `config.enabled` live on every invocation so disabling blocks Host commands/actions immediately.
- **Host Commands**: Registers `/rewind` and `/edit` via `ctx.commands.register` (without colliding client `commandUi` entries):
  - `/rewind list` — list durable user turns (`#1`, `#2`, ...) and their sequence numbers.
  - `/rewind`, `/rewind <n>`, `/rewind -<k>` — fork an ordinary child session cut right before the target user turn (or create a fresh session in the same workspace at the first-message boundary).
  - `/edit <new text>`, `/edit #<n> <new text>`, `/edit -<k> <new text>` — fork before the target turn and submit `<new text>` via `sessionController.prompt`.

## Bundle Registration

`plugins/message-edit-rewind/package.json` exports `./cordis.patch.yml` and declares `dsh.bundle.patch: "./cordis.patch.yml"`, which inserts:

```yaml
- insert:
    - id: message-edit-rewind
      name: dsh-plugin-message-edit-rewind
```

Profile bundle (`profiles/web/package.json`):

- Adds `"dsh-plugin-message-edit-rewind": "file:../../plugins/message-edit-rewind"` to `dependencies` and `"dsh-plugin-message-edit-rewind"` to `dsh.profile.bundles`.

Install via CLI into a web profile:

```bash
dsh plugin --profile web add file:/path/to/plugins/message-edit-rewind
```
