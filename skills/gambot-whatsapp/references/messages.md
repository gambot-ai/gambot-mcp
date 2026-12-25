# Sending messages and confirming delivery

## Decision flow

```
Need to message a person
 ├─ Do you know their number in E.164 digits?  No → ask the user. Never guess.
 ├─ Check the window: GET /conversations/{phone}/window   (MCP: gambot_check_window)
 │    ├─ windowOpen = true  → free text allowed (send-text), buttons / a list (send-interactive) or a template
 │    └─ windowOpen = false → you MUST send an approved template (send-template)
 └─ Send, keep the messageId, then confirm: GET /messages/{messageId}/status
```

Never retry the same free text after `CONVERSATION_WINDOW_CLOSED`; switch to a template.

## First test message (do this to verify the integration)

1. Ask the user for **their own** WhatsApp number (E.164 digits). Do not message anyone else for a test.
2. Check the window.
   - A brand-new number has no open window, so the first test is normally a **template**. The user can open a window by sending any message to the business number first; then free text works for 24 hours.
3. Send (text if open, template if closed).
4. Read the returned `messageId`.
5. Check status. `delivered` or `read` = success. `failed` → read `errorMessage`; see [errors.md](errors.md).

MCP sequence: `gambot_check_window` → `gambot_send_text` or `gambot_send_template` → `gambot_get_message_status`.

## Text

`POST /messages/send-text`
```json
{ "to": "12025550123", "text": "Your order #1234 has shipped." }
```

## Template

`POST /messages/send-template`
```json
{ "to": "12025550123", "templateId": "order_update_0626", "variables": ["Dana", "#1234"] }
```
- `templateId` is the template id or name from `GET /templates`, and it must be `APPROVED`.
- A template can carry **quick-reply buttons**; a tap on one reaches your webhook as `incoming_message` with an `interaction` block (`kind: "template_button"`) → [webhooks.md](webhooks.md#taps-buttons-list-rows-and-template-quick-replies).
- `variables` fill `{{1}}`, `{{2}}` … in order. Fetch them with `GET /templates/{id}/variables` and ask the user for any value you do not have. Wrong count → `MISSING_TEMPLATE_VARIABLES`.
- Template with a **DOCUMENT / IMAGE / VIDEO header** (e.g. an invoice PDF): add `"headerMediaUrl": "https://…"` (a public https link to THIS recipient's file) and, for documents, `"headerFilename": "invoice-1234.pdf"`. The header type is taken from the template. Without `headerMediaUrl` every recipient gets the template's sample file. A template with no media header → `no_media_header`; a non-https link → `invalid_header_media_url`.

## Buttons and lists (free, no template)

`POST /messages/send-interactive` (MCP: `gambot_send_buttons` / `gambot_send_list`) sends a normal, non-template message the customer answers with one tap. No Meta approval, and the text can change on every send. Like free text it works **only inside the 24-hour window**: a closed window is `409 conversation_closed` → send a template instead (a template can carry its own quick-reply buttons).

Reply buttons (1–3):
```json
{ "to": "12025550123", "text": "Your appointment is tomorrow at 10:00.",
  "buttons": [ { "id": "confirm", "title": "Confirm" }, { "id": "reschedule", "title": "Reschedule" }, { "id": "cancel", "title": "Cancel" } ] }
```
A list (1–10 rows, opened from one button; `sections` groups the rows):
```json
{ "to": "12025550123", "text": "Which service do you need?", "listButton": "Choose",
  "rows": [ { "id": "cut", "title": "Haircut", "description": "30 min" }, { "id": "color", "title": "Colour", "description": "90 min" } ] }
```
- The fields pick the kind: `buttons` → reply buttons; `rows` / `sections` (+ `listButton`, the label of the button that opens the list) → a list. Optional: `kind` (`buttons` | `list`), `header` (a text, or on buttons only `{ "type": "image" | "video" | "document", "url", "fileName"? }`), `footer`, `from`, `country`.
- **`id`** is optional and yours (max 150 characters, no line breaks, unique in the message). It comes back as `interaction.id` when the customer taps. Default: the option's position (`"1"`, `"2"`, … across the whole list).
- **Limits are strict, and nothing is cut silently:** ≤ 3 buttons, ≤ 10 rows; button title ≤ 20 characters, row title ≤ 24, row description ≤ 72, list-button label ≤ 20, section title ≤ 24; body ≤ 1024 (buttons) / 4096 (list); header text and footer ≤ 60; titles and ids unique. A violation is `400 invalid_interactive` with the reason and `data.limits`: fix that field and call again.
- Returns `data.messageId` and `deliveryConfirmed:false` like `send-text`, plus `data.interactive` (`kind`, `options[{ id, title }]`) and `data.tapArrivesAs`. It counts as one outgoing message in the API credits.
- **The customer's answer arrives through the webhook** as `incoming_message` with an `interaction` block (`kind`, `id`, `title`, `contextMessageId` = the `messageId` returned here, `from`) → [webhooks.md](webhooks.md#taps-buttons-list-rows-and-template-quick-replies). The HTTP response of your webhook is not sent to the customer: answer with another send to `interaction.from`.
- `GET /conversations/{phone}/messages` shows the sent message with its `interactive` options; the tap is the customer's next message (its text is the option's title).

## Delivery status

`GET /messages/{messageId}/status?phone=12025550123` (passing `phone` makes the lookup fast and exact)

```json
{ "success": true, "data": { "messageId": "wamid.HBg…", "phone": "12025550123", "status": "delivered", "time": "2026-07-01T09:00:00Z" } }
```
Statuses: `sent`, `delivered`, `read`, `failed`. On failure with Meta error 131042 a `paymentIssue` block explains that the WhatsApp Business API payment method (in Meta Business Settings → Billing) is separate from the Meta Ads one.

For real-time status instead of polling, register a webhook with the `messageStatus` event: [webhooks.md](webhooks.md).

## Many recipients

Do not loop single sends. Use campaigns (`gambot_send_campaign`, `gambot_send_campaign_from_excel`, `gambot_create_campaign`). Always preview and confirm the audience with the user first. A free-text broadcast silently skips recipients whose window is closed; prefer a template.

## Reading what customers sent

`GET /conversations/{phone}/messages` (MCP: `gambot_get_conversation_messages`) or receive them live via webhook.

## Instagram and Facebook Messenger DMs

Direct messages only (comments are not available through the API). These chats have no phone number: each is identified by a `chatKey` (`ms_ig_…` = Instagram, `ms_fb_…` = Messenger). Do **not** use `send-text`, the window check or templates for them.

```
Is a Page / Instagram account connected?   GET /social/accounts              (MCP: gambot_list_social_accounts)
   └─ empty → only a person can connect it: Gambot app → Settings → Connections (Pro plan and above)
Who wrote?                                 GET /social/conversations         (MCP: gambot_list_social_conversations)
Read the thread (+ is it still open?)      GET /social/conversations/{chatKey}/messages   (MCP: gambot_get_social_messages)
Answer                                     POST /social/messages/send-text   (MCP: gambot_send_social_message)
```

```json
{ "chatKey": "ms_ig_1234567890123456", "text": "Sure, 10:00 works." }
```

- **Reply-only.** You can only answer someone who messaged the business first. You cannot start a DM with a stranger.
- **24-hour window.** Meta allows an automated send only within 24 hours of the customer's last message. The first page of `GET …/messages` returns `window` (`open`, `canSendFreeText`, `lastCustomerMessageAt`, `expiresAt`). Closed → `409 SOCIAL_WINDOW_CLOSED`: do not retry and do not look for a template (DMs have none); the customer has to write again. A team member can still answer from the Gambot inbox for up to 7 days.
- **No templates, text only, up to 1000 characters.**
- **Delivery.** `send-text` returns `deliveryConfirmed:false` (accepted by Meta). The message's `status` (`sent` → `delivered` → `read`) is in `GET …/messages`.
- **Live.** Register a webhook: each incoming DM arrives as `incoming_message` with a top-level `channel` (`instagram` | `messenger`) and `message.chatKey` → [webhooks.md](webhooks.md). Answer it with `send-text`.
