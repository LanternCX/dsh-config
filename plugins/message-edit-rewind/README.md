# message-edit-rewind

DSH Web Host + Client plugin bundle (`plugins/message-edit-rewind`) for editing or forking from a durable user message.

## Web Client Features (`./client`)

- **Hover edit action**: Registers in `conversation.chat.user-actions`, adding a native-sized pencil `Tooltip` button beside the existing Copy action. The action row keeps DSH's own hover reveal and keyboard focus behavior.
- **Native message menu**: Registers a `contextMenus` provider for durable user messages. Right-click or ContextMenu / Shift+F10 opens the native DSH menu with localized **Edit message** and **Fork from here** actions and official icons.
- **Inline editor**: Registers in `conversation.chat.user.before` so editing replaces the target bubble in place and restores it on cancel. Enter sends, Shift+Enter inserts a newline, Escape cancels, and IME composition is respected. Sending keeps the draft and shows a localized error if the operation fails.
- **Session behavior**: Edit forks before the target turn, sends the edited text, and opens the child session. Fork creates and opens the child without sending a prompt. The first-message boundary creates a fresh session in the same workspace.
- **Settings Toggle**: Uses `ctx.configForms.get('message-edit-rewind')` with `ctx.configForms.whileServed(['message-edit-rewind'], ...)` to register a native `Switch` row in `settings.general.group.interaction.item`, saving changes via `form.set('enabled', next)`.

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
