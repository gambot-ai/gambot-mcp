# Errors and recovery

## Shapes

**REST** error: `{ success:false, error:"<slug>", code:"<UPPER_SNAKE>", message, data? }`. Branch on `code`.

**MCP tool** error (JSON text, `isError: true`):
```json
{
  "status": "action_required",
  "ok": false,
  "error_code": "CONVERSATION_WINDOW_CLOSED",
  "reason": "The 24-hour customer-service window is closed…",
  "can_recover": true,
  "recommended_action": "Call gambot_send_template. …",
  "required_tool": "gambot_send_template",
  "relevant_contact": "12025550123",
  "template_required": true,
  "data": { "canSendFreeText": false, "canSendTemplate": true }
}
```
- `can_recover: true` — you can fix it yourself with `recommended_action` / `required_tool`.
- `can_recover: false` — a human must act (credentials, permissions, billing). Stop, explain, and give the exact instruction.
- `template_required: true` — switch to an approved template.
- `relevant_contact` — the phone the error concerns, when known.

## Codes

| Code | HTTP | Meaning | Recovery |
|---|---|---|---|
| `AUTHENTICATION_REQUIRED` | 401 | Token missing or invalid | Human: new token from Settings → General, or OAuth. Run `gambot_setup_whatsapp_integration`. |
| `API_DISABLED` | 403 | API off for the organization | Human enables it in Settings. |
| `INSUFFICIENT_PERMISSION` | 403 | Token lacks a scope | Human grants the scope. Tell them which. |
| `VALIDATION_ERROR` | 400 | Missing/invalid field | Fix arguments. Ask the user for missing values. |
| `INVALID_PHONE_NUMBER` | 400 | Not valid E.164 | Ask for the full international number. |
| `RESOURCE_NOT_FOUND` | 404 | Unknown id | List the resource; do not invent ids. |
| `ORGANIZATION_NOT_FOUND` | 404 | Organization does not exist | Create the account first. Never invent a name. |
| `CONVERSATION_WINDOW_CLOSED` | 409 | Free text outside 24h | Send an approved template. Do not retry text. |
| `SOCIAL_WINDOW_CLOSED` | 409 | Instagram / Messenger DM outside the 24h window | Do not retry; there are no DM templates. The customer has to write again (a team member can still answer from the Gambot inbox for up to 7 days). |
| `ACCOUNT_NOT_CONNECTED` | 409 | The Page / Instagram account of the chat is no longer connected | A person reconnects it: Gambot app → Settings → Connections. `gambot_list_social_accounts` shows `needsReauth`. |
| `NO_FACEBOOK_CONNECTION` | 404 | Meta Ads tools: the organization has no Facebook Lead Ads connection | Only a person can connect it: Gambot app → Connections → Facebook Lead Ads (tick the ad account and the ads permission). Do not retry. `gambot_get_ads_roi` still returns the CRM side. |
| `NO_AD_ACCOUNTS` / `FACEBOOK_REAUTH_REQUIRED` / `ADS_NOT_AUTHORIZED` | 409 | The connection has no ad account, its access expired, or it lacks ads permission | A person reconnects it in the app and approves ad access. Do not retry. |
| `META_RATE_LIMITED` | 429 | Meta is limiting ad reads | Wait a few minutes; do not loop (answers are cached ~2 min). |
| `CONFIRMATION_REQUIRED` | 409 | Free-text broadcast would skip closed-window contacts | Show `data.closedWindowCount`; use a template or get explicit confirmation. |
| `TEMPLATE_NOT_FOUND` | 502 | Template id/name unknown | `gambot_list_templates`. |
| `TEMPLATE_NOT_APPROVED` | 502 | Pending/rejected | Use an approved template or wait. |
| `MISSING_TEMPLATE_VARIABLES` | 502 | Variables missing/mismatched | `gambot_get_template_variables`; ask the user; resend. |
| `SEND_FAILED` | 502 | WhatsApp-side failure | `gambot_get_message_status` for the reason before retrying. |
| `PAYMENT_METHOD_REQUIRED` | 402 | No payment method on the Meta WhatsApp account | Human adds one in Meta Business Settings → Billing & Payments (separate from Ads billing and from the Gambot card). No API exists for it - give the video from `gambot_get_payment_methods_guide`. |
| `ACCOUNT_NOT_ACTIVE` | 402 | The token is valid but the ORGANIZATION is blocked, so every call is refused: `data.accountStatus` = `trial_expired` (the free trial ended without a card), `suspended` (a payment failed), `cancelled` (disconnected) or another status | Do not retry. `trial_expired` / `suspended`: tell the customer, give `data.paymentUrl` (the personal add-payment page of their organization; for `trial_expired` saving the card starts the paid plan, first charge tomorrow, and access resumes within about a minute). `cancelled` / other: NO link - a card does not reactivate a cancelled account; send the customer to Gambot support (`data.supportWhatsApp`, `data.supportEmail`). `gambot_setup_whatsapp_integration` reports it as state `account_not_active`. |
| `TRIAL_API_CREDITS_EXHAUSTED` | 402 | The free trial's API/MCP credit allowance is used up (credits count messages only) | Do not retry. Tell the customer, give `data.paymentUrl`; saving a card starts the paid plan (first charge tomorrow). Numbers and counting rule: `gambot_get_trial_limits`. |
| `API_CREDITS_LIMIT_REACHED` | 402 | A paid plan: the billing cycle's included credits are used and the overage limit of one cycle was reached | Do not retry. A payment method does not lift it: upgrade the plan or contact Gambot support (`data.supportWhatsApp`, `data.supportEmail`); it resets when the next billing cycle starts. |
| `BROADCAST_ALLOWANCE_EXCEEDED` | 409 | The broadcast allowance (the free trial's 300, or the plan's) is smaller than the audience; `campaigns/{id}/run` and `campaigns/test` of a trial whose allowance is used up answer the same | Do not retry the same send. Reduce the audience to `data.broadcastAllowance.available`, or upgrade / buy a broadcast bank. On a free trial `data.paymentUrl` is present: saving the card there starts the paid plan and lifts the cap. |
| `TRIAL_EMAIL_LIMIT` | 402 | The free trial's marketing e-mail allowance is used up (`email/campaigns/{id}/run`); nothing was sent | Do not retry. Tell the customer, give `data.paymentUrl`; saving a card starts the paid plan (first charge tomorrow). |
| `INVALID_TRIGGER_OPERATOR` | 400 | `gambot_create_bot` / `gambot_update_bot`: a trigger condition uses an operator the engine does not know (`not contains`, `notEquals`, `Contains` ...); nothing was saved | Write the operator in `data.issues[].use` (`does not contain`, `not equals`, `contains` ...) in every condition of Step_1 and save again. Valid on the message: `equals`, `not equals`, `contains`, `does not contain`, `begins with`, `does not begin with`, `ends with`, `does not end with`, `is`, or a yes/no check such as `Is Any Message?` with value `"true"`. |
| `TRIAL_AI_CAP_LOCKED` | 200 (a notice, not an error) | The AI agent is frozen: the free trial's 100 AI replies are used up and no card is on file. Bot calls answer `status: "inactive"`, `trialCapLocked: true` and a `frozen` object | Give the customer `frozen.paymentUrl` (the add-card page of their organization); the AI comes back by itself once the paid plan starts. Do not retry the switch and do not rebuild the AI as keyword bots. |
| `RATE_LIMITED` | 429 | Too many requests | Back off; do not loop. |
| `MESSAGING_LIMIT_EXCEEDED` | 4xx | Audience exceeds Meta's daily tier | Split across days (`data.messagingLimit`). |
| `NETWORK_ERROR` (MCP) | – | API unreachable | Retry once after a short wait; then tell the user. |

## Troubleshooting by symptom

- **"401 / not authorized"** → token wrong, revoked, or for another organization. Verify with `gambot_setup_whatsapp_integration` / `GET /numbers`.
- **"Message accepted but never arrives"** → `GET /messages/{id}/status`. Check: window closed (use a template), recipient not on WhatsApp, payment method missing (131042), template not approved.
- **"Template rejected"** → read `reason`, `rejectionDetail` and `rejectionRecommendation` from `GET /templates/{id}` (Meta's own words). The usual cause is a variable without a sample value (`INVALID_FORMAT`, "missing text samples"; add `example` for every `{{n}}`), then a category that does not match the content (`INCORRECT_CATEGORY`). Fix it and resubmit under a new versioned name.
- **`missing_examples` (400 on `POST /templates`)** → a body or URL-button variable has no sample value; add `example` for every variable and call again (nothing was created).
- **`invalid_interactive` (400 on `POST /messages/send-interactive`, code `VALIDATION_ERROR`)** → the buttons / list break a WhatsApp limit; nothing was sent. `message` names the field and `data.limits` has every limit (button title ≤ 20 characters, row title ≤ 24, ≤ 3 buttons, ≤ 10 rows, ids ≤ 150 characters and unique…). Fix that field and call again; do not fall back to plain text with the options typed in unless the user asks for it.
- **"A customer tapped a button but my webhook got nothing special"** → the tap is the usual `incoming_message` (the `incomingMessage` switch must be on) with an `interaction` block; check `GET /webhooks/forward`, then `POST /webhooks/test` with `{ "interaction": "button_reply" }` to see the exact shape. Something the customer typed has no `interaction`.
- **"Webhook never fires"** → `GET /webhooks/forward` (is it `enabled`, is the URL right?), `POST /webhooks/test`, check your endpoint returns 2xx and is publicly reachable (tunnels expire).
- **"Organization not found" on the connect page** → the name was invented or mistyped; use exactly what `gambot_create_trial_account` returned.
- **"WhatsApp not connected" after signup** → the Meta Embedded Signup was not completed. The human must open `wabaConnectUrl` again; check `GET /onboarding/status`.

## Rules for agents

1. Read `can_recover` before acting.
2. Never retry blindly or in a loop.
3. Never silently change the recipient or the message to make an error go away.
4. When a human is needed, say precisely what to do and where; do not ask them to paste secrets into chat.
