# REST API

- Base URL: `https://api.gambot.co.il/api/v1` (fallback: `https://gambot.azurewebsites.net/api/v1`)
- Auth: `Authorization: Bearer gmbt_…` (see [authentication.md](authentication.md))
- Content type: `application/json`
- Full reference with every endpoint: https://gambot.co.il/developers/?lang=en

## Envelope

Success:
```json
{ "success": true, "message": "Message sent", "data": { "messageId": "wamid.HBg…" } }
```
Error (branch on `code`, not on prose):
```json
{ "success": false, "error": "conversation_closed", "code": "CONVERSATION_WINDOW_CLOSED",
  "message": "A free-form WhatsApp message cannot currently be sent.",
  "data": { "canSendFreeText": false, "canSendTemplate": true } }
```

## Endpoints you need for WhatsApp messaging

| Method & path | Scope | Purpose |
|---|---|---|
| `POST /messages/send-text` | `messages:send` | Free text. Only inside the 24-hour window. Body: `{ "to", "text", "from"? }` |
| `POST /messages/send-template` | `messages:send` | Approved template. Body: `{ "to", "templateId", "variables"?: [], "buttonVariables"?, "headerMediaUrl"?, "headerFilename"?, "from"? }` (`headerMediaUrl` = public https link to this recipient's PDF / image / video for a template with a media header) |
| `POST /messages/send-interactive` | `messages:send` | Free message the customer answers with one tap, no template. Only inside the 24-hour window. Body: `{ "to", "text", "buttons": [{ "id"?, "title" }] (1–3) \| "rows" / "sections" + "listButton"? (a list, 1–10 rows), "header"?, "footer"?, "from"? }`. Strict WhatsApp limits: a violation is `400 invalid_interactive` with the reason and `data.limits`. The tap arrives at your webhook as `incoming_message` with an `interaction` block ([webhooks.md](webhooks.md)) |
| `GET /messages/{messageId}/status?phone=` | `conversations:read` | Delivery status: sent / delivered / read / failed |
| `GET /conversations/{phone}/window` | `conversations:read` | Is the 24-hour window open? Returns `windowOpen`, `canSendFreeText`, `requiresTemplate`, `recommendation` |
| `GET /conversations/{phone}/messages` | `conversations:read` | Message history for a contact (media messages carry `mediaId` + an authenticated `mediaUrl`) |
| `GET /social/accounts` | `conversations:read` | Connected Facebook Pages / Instagram accounts for DMs (no tokens). Empty = a person must connect one in the app |
| `GET /social/conversations?platform=` | `conversations:read` | Messenger / Instagram DM conversations; each has a `chatKey` (`ms_ig_…` / `ms_fb_…`) instead of a phone |
| `GET /social/conversations/{chatKey}/messages` | `conversations:read` | DM history (newest first); the first page also returns `window` (24h) |
| `POST /social/messages/send-text` | `messages:send` | Answer a DM: `{ "chatKey", "text" ≤1000 }`. Only within 24h of the customer's last message, else `409 social_window_closed` (no templates exist for DMs) |
| `GET /ads/meta/accounts?connectionId=` | `ads:read` | Ad accounts of a Facebook Lead Ads connection (`connectionId` from `GET /leadforms/connections`; blank = first with an ad account): live `status` (`unsettled` = payment problem), `currency`, `timezone`. No tokens |
| `GET /ads/meta/campaigns?connectionId&adAccountId&from&to&days&status&limit` | `ads:read` | **Meta paid** campaigns (not WhatsApp broadcasts) with status, objective, budget and the period's `spend`, `impressions`, `clicks`, `ctr`, `cpc`, `leads`, `costPerLead`, biggest spend first + `totals` and `currency`. `days` default 30 (max 400) |
| `GET /ads/meta/insights?level&campaignId&adSetId&daily&breakdown&…` | `ads:read` | Same metrics at `account` / `campaign` / `adset` / `ad` level; `daily=true` = one row per day; `breakdown` = `publisher_platform` (Facebook vs Instagram) / `platform_position` / `device_platform` / `age` / `gender` / `country` |
| `GET /ads/roi?days&top` | `ads:read` | CRM marketing ROI: leads → quoted → won → `revenue` and, where leads carry a Meta ad id, `spend` / `cpl` / `roas` (= revenue ÷ spend) per channel, campaign, ad and form. Hebrew labels, no personal data. ROAS exists only where `hasSpend=true` |
| `GET /media/{mediaId}` | `conversations:read` | **CHAT media** (not the library): download a message's media. `?format=redirect` (default, 302 to a 15-min signed link) · `json` (`{ url, expiresAt }`) · `stream` (bytes); `ttlMinutes` 1–1440 |
| `GET /media/meta/{metaMediaId}?from=` | `conversations:read` | **CHAT media** (not the library): download an inbound WhatsApp media item by the `metaMediaId` from the webhook `media[]` (same `format` options). Fetched from WhatsApp on demand if not stored yet |
| `POST /library/files` | `library:write` | **MEDIA LIBRARY** (files you store on purpose, online storage — not chat media): upload JSON `{ text \| contentBase64 \| url, fileName?, contentType?, folderId?, ttlHours? }` or multipart `file`. Returns `permanentUrl` (never expires) and, with `ttlHours` 1–168, an expiring `url` + `expiresAt` |
| `GET /library/files` | `library:read` | List library files (`folderId`, `fileType`, `q`, `limit`, `offset`, `ttlHours`) |
| `GET /library/files/{id}` | `library:read` | One library file + links; `?includeContent=true` returns small text files inline; `?ttlHours=` for an expiring link |
| `PUT /library/files/{id}` | `library:write` | Replace the content in place (same id + same permanent link) |
| `DELETE /library/files/{id}` | `library:write` | Delete the record and the stored file |
| `GET /library/folders` · `POST /library/folders` | `library:read` · `library:write` | List / create library folders |
| `GET /numbers` | `conversations:read` | Connected sender numbers. `needsSenderChoice` is true when there are two or more; `chooseNumberForTemplates` is true only when those numbers sit on different WhatsApp accounts |
| `GET /templates` | `templates:read` | List templates and their approval status |
| `GET /templates/{templateId}` | `templates:read` | One template (status, components) |
| `GET /templates/{templateId}/variables` | `templates:read` | Dynamic variables to fill |
| `POST /templates` | `templates:write` | Create a template (submitted to Meta for approval) |
| `POST /webhooks/forward` | `webhooks:write` | Register your endpoint for incoming messages / statuses |
| `GET /webhooks/forward` | `webhooks:read` or `write` | Current webhook settings |
| `DELETE /webhooks/forward` | `webhooks:write` | Disable forwarding |
| `POST /webhooks/test` | `webhooks:write` | Send a test event to the registered (or given) URL. Optional `{ "interaction": "button_reply" \| "list_reply" \| "template_button" }` sends a sample tap |

The API also covers contacts, leads, customers, cases, tasks, notes, quotes (including the quote settings: `GET` / `PATCH /quotes/settings`), invoices and accounting documents (including the invoice settings: `GET` / `PATCH /invoices/settings`), campaigns, bots and analytics; see the full reference.

Public (no auth) onboarding endpoints: `POST /onboarding/create-trial-self-serve`, `GET /onboarding/status`, `GET /waba/connect-link`, `GET /trial-limits` (what the free trial includes), `GET /onboarding/payment-methods` (the Gambot and Meta payment methods, where to add each, video). See [onboarding.md](onboarding.md).

## Conventions

- **Phone numbers**: international format, digits only (`972501234567`, `12025550123`). No `+`, no leading `0`. Invalid → `INVALID_PHONE_NUMBER`.
- **`from`**: the organization's WhatsApp phone (`972501234567` or a `phoneNumberId` from `GET /numbers`). Never a WABA id. With one number, omit it and the primary number is used. With two or more (`needsSenderChoice`), it is required on every send, campaign, signature, document, form and bot that messages WhatsApp; the call is rejected without it. Creating a template or uploading template media needs it only when `chooseNumberForTemplates` is true (several WhatsApp accounts). A template is shared by every number on the same account. On `POST /bots` and the bot builders, `from` pins the bot to that number. On `POST /webhooks/forward`, `from` gives that number its own URL; without it the URL is the organization default.
- **Idempotency**: sends are not deduplicated for you. Do not blindly retry a send that may have succeeded; check `GET /messages/{id}/status` first if you got a timeout.
- **Rate limits**: `429 RATE_LIMITED`. Back off with jitter; do not loop. Meta also enforces per-number messaging tiers (`MESSAGING_LIMIT_EXCEEDED`).

## Minimal curl

```bash
# 1. Is free text allowed?
curl -s "https://api.gambot.co.il/api/v1/conversations/12025550123/window" \
  -H "Authorization: Bearer $GAMBOT_TOKEN"

# 2a. Window open → text
curl -s -X POST "https://api.gambot.co.il/api/v1/messages/send-text" \
  -H "Authorization: Bearer $GAMBOT_TOKEN" -H "Content-Type: application/json" \
  -d '{"to":"12025550123","text":"Hello from Gambot"}'

# 2b. Window closed → approved template
curl -s -X POST "https://api.gambot.co.il/api/v1/messages/send-template" \
  -H "Authorization: Bearer $GAMBOT_TOKEN" -H "Content-Type: application/json" \
  -d '{"to":"12025550123","templateId":"hello_world_0626","variables":["Dana"]}'

# 2c. Window open → let the customer answer with one tap (buttons; the tap arrives at your webhook)
curl -s -X POST "https://api.gambot.co.il/api/v1/messages/send-interactive" \
  -H "Authorization: Bearer $GAMBOT_TOKEN" -H "Content-Type: application/json" \
  -d '{"to":"12025550123","text":"Your appointment is tomorrow at 10:00.","buttons":[{"id":"confirm","title":"Confirm"},{"id":"cancel","title":"Cancel"}]}'
```
