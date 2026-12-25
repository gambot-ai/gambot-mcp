# Connecting the Gambot MCP server

Two ways to connect. Both expose the same tools; pick by client capability.

| | Local (stdio) | Hosted (Streamable HTTP) |
|---|---|---|
| Command / URL | `npx -y gambot-mcp` | `https://mcp.gambot.co.il/mcp` |
| Auth | `GAMBOT_TOKEN` env var (optional: token-less onboarding mode) | OAuth 2.0 (PKCE) or `Authorization: Bearer gmbt_…` |
| Needs Node | Yes (18+) | No |
| Account creation without a token | Yes (start without `GAMBOT_TOKEN`) | Yes: `https://mcp.gambot.co.il/mcp/onboarding` (no auth, onboarding tools only) |

Only claim support a client really has. If a client has no MCP support, use the REST API ([rest-api.md](rest-api.md)).

## Per-client setup

**Claude Code**
```bash
# local
claude mcp add gambot -e GAMBOT_TOKEN=$GAMBOT_TOKEN -- npx -y gambot-mcp
# hosted (OAuth)
claude mcp add --transport http gambot https://mcp.gambot.co.il/mcp
```
Then run `/mcp` in Claude Code to authenticate the hosted server.

**Claude Desktop / Cursor / Windsurf / Gemini CLI** (JSON config with `mcpServers`)
```json
{
  "mcpServers": {
    "gambot": {
      "command": "npx",
      "args": ["-y", "gambot-mcp"],
      "env": { "GAMBOT_TOKEN": "gmbt_your_token_here" }
    }
  }
}
```
Files: Claude Desktop `claude_desktop_config.json`; Cursor `.cursor/mcp.json` or `~/.cursor/mcp.json`; Windsurf `~/.codeium/windsurf/mcp_config.json`; Gemini CLI `~/.gemini/settings.json`. For remote servers Cursor accepts `{ "url": "https://mcp.gambot.co.il/mcp" }`.

**OpenAI Codex CLI** (`~/.codex/config.toml`)
```toml
[mcp_servers.gambot]
command = "npx"
args = ["-y", "gambot-mcp"]
env = { GAMBOT_TOKEN = "gmbt_your_token_here" }
```

**VS Code / GitHub Copilot** (`.vscode/mcp.json`)
```json
{
  "servers": {
    "gambot": { "type": "http", "url": "https://mcp.gambot.co.il/mcp" }
  }
}
```

**ChatGPT** — add a custom connector (developer mode) pointing at `https://mcp.gambot.co.il/mcp` and sign in with OAuth.

Client UIs change; if a path above has moved, check that client's current MCP documentation. Replace `gmbt_your_token_here` with a reference to a secret, never a real token committed to a repo.

## Start with the golden-path tool

`gambot_setup_whatsapp_integration` works with or without a token. It reports the state (`no_account_known`, `account_missing`, `awaiting_whatsapp_connection`, `whatsapp_connected_needs_token`, `invalid_token`, `account_not_active` (the token is valid but the organization is blocked - free trial ended / payment failed / cancelled: `next_action.url` is the personal add-payment page, or the support channels for a cancelled account), `whatsapp_not_connected`, `ready_needs_template`, `ready_to_send_first_message`, `ready`) and returns `next_action` with `actor` = `agent`, `human` or `none`. It only reads state; it never bypasses Meta authorization.

## Tool map (most used)

| Goal | Tool |
|---|---|
| Where am I / what next? | `gambot_setup_whatsapp_integration` |
| Is free text allowed now? | `gambot_check_window` |
| Send text (window open) | `gambot_send_text` |
| Let the customer pick with one tap (window open; free, no template): 1–3 reply buttons / a list of up to 10 rows | `gambot_send_buttons` / `gambot_send_list`. The tap comes back through the webhook as `incoming_message` with an `interaction` block ([webhooks.md](webhooks.md)); answer with another send to `interaction.from` |
| Send template | `gambot_list_templates` → `gambot_get_template_variables` → `gambot_send_template` |
| Did it arrive? | `gambot_get_message_status` |
| Read a chat | `gambot_get_conversation_messages` |
| Instagram / Messenger DMs (no phone: a `chatKey`) | `gambot_list_social_accounts` → `gambot_list_social_conversations` → `gambot_get_social_messages` → `gambot_send_social_message` (answers only, within 24h) |
| Meta Ads spend, campaigns, cost per lead, ROAS (needs the Facebook Lead Ads connection with ads access; read-only) | `gambot_list_facebook_lead_connections` → `gambot_list_meta_ad_accounts` → `gambot_list_meta_campaigns` / `gambot_get_meta_ad_insights` (daily, ad level, Facebook vs Instagram) → `gambot_get_ads_roi` (CRM side: won + revenue + ROAS) |
| Download an image / file / voice note from a message or webhook | `gambot_get_media_url` (`mediaId`, or `metaMediaId` + `from`) |
| Which WhatsApp number to use | `gambot_list_numbers` first. `needsSenderChoice` → pass `from` (the phone, e.g. 97250…) on every send, campaign and bot. `chooseNumberForTemplates` → also on `gambot_create_template` and `gambot_upload_template_media`. One number: omit `from` |
| Create a template | `gambot_template_category_guide` → `gambot_create_template` (a sample `example` for every `{{n}}` variable, or Meta rejects it) → `gambot_get_template` (Meta's verdict; a rejection explains what to fix) |
| Webhooks | `gambot_register_webhook`, `gambot_get_webhook`, `gambot_test_webhook` (`interaction` sends a sample tap on a button / list row / template button) |
| Many recipients | `gambot_send_campaign` (confirm with the user first) |
| Account creation | `gambot_check_organization`, `gambot_create_trial_account`, `gambot_get_onboarding_status`, `gambot_get_trial_limits` (what the free trial includes - public), `gambot_get_payment_methods_guide` (the Gambot + Meta payment methods, where to add each, video - public) |

The server has 130+ tools covering contacts, leads, customers, cases, tasks, campaigns, bots and analytics. Tool annotations mark read-only, destructive and external-communication tools so clients can gate them.

## Errors from tools

Tool errors are JSON with `error_code`, `reason`, `can_recover`, `recommended_action`, `required_tool`, `relevant_contact`, `template_required`. Act on those fields. See [errors.md](errors.md).
