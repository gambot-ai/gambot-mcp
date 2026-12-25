# Templates and the 24-hour window

## The rule

WhatsApp lets a business send **free-form messages only within 24 hours after the customer's last message** (the customer-service window). To start a conversation, or to reach someone after the window closed, you must send a **template** that Meta has approved.

| Situation | Allowed |
|---|---|
| Customer messaged in the last 24h | Free text or template |
| No customer message in 24h, or never | Approved template only |
| Template not yet approved | Not sendable (except scheduling in advance, see MCP notes) |

`GET /conversations/{phone}/window` returns `windowOpen`, `canSendFreeText`, `requiresTemplate`, `reason`, `recommendation`.

## Using templates

1. List: `GET /templates` (MCP `gambot_list_templates`). Use ones with `status: "APPROVED"`.
2. Inspect variables: `GET /templates/{id}/variables` (MCP `gambot_get_template_variables`).
3. Send: `POST /messages/send-template` with `variables` in order.

## Creating a template

`POST /templates` (MCP `gambot_create_template`). Meta reviews it; status goes `PENDING` → `APPROVED` or `REJECTED` (minutes to hours; sometimes longer).

A template belongs to the WhatsApp account, not to a phone. Pass `from` (the phone, e.g. `97250…`) only when `GET /numbers` says `chooseNumberForTemplates` — the organization's numbers are on different accounts. When they share one account the template is available on all of them and `from` is omitted. The same rule applies to `POST /templates/media`.

Naming (Meta requirement, and the convention used here):
- English letters, digits and underscores only; lowercase; no spaces
- Meaningful, plus a date or version suffix: `{purpose}_{context}_{MMYY}`
- Good: `appointment_reminder_0626`, `order_update_0626`, `payment_confirmation_0626`
- Bad: `template1`, `Hello Customer!`, `helloCustomer`

Categories (pick the honest one; Meta may re-categorize):
- **UTILITY**: transactional, expected by the user (order updates, reminders, receipts)
- **AUTHENTICATION**: one-time codes
- **MARKETING**: promotions and offers. Needs opt-in. Gambot auto-adds an opt-out line to marketing templates if you omit one.

**Default: try UTILITY (service) first.** Nobody can know in advance how Meta will classify a template: it decides by content, at approval or later, and re-labels about 4 in 10 "service" templates as MARKETING. So whenever the message can honestly be written around the customer's own request, order, appointment, document or payment, write it that way and create it as `UTILITY`. If Meta approves it, it is cheaper and not subject to the marketing limit (errors 131049 / 130472); if Meta re-labels it, it simply continues as a marketing template. Only a clearly promotional message (offer, discount, win-back, invitation) is created as `MARKETING` right away, and never dress a promotion up as service text. After creating, re-check the real category with `GET /templates/{id}` (`category`, `categoryUpdatedByMeta`). The creation response carries this advice in `categoryGuidance.recommendation`; the full guide is `GET /templates/category-guide` (MCP `gambot_template_category_guide`).

Body variables use `{{1}}`, `{{2}}`... **Every variable needs a sample value** (`example`), one per variable, in order. Without it Meta rejects the template within seconds as `INVALID_FORMAT` ("missing text samples") and it can never be used:

```json
{ "type": "BODY", "text": "Hi {{1}}, your visit is at {{2}}", "example": { "body_text": [["Dana", "10:30"]] } }
{ "type": "BUTTONS", "buttons": [{ "type": "URL", "text": "Track", "url": "https://x.co/t/{{1}}", "example": ["https://x.co/t/ABC123"] }] }
```

`POST /templates` refuses a BODY or URL-button variable without a sample with `400 missing_examples` (nothing is created). Optional header (text or image/video/document), footer, and buttons (quick reply, URL, phone).

Other Meta format rules (all of them: `GET /templates/category-guide` → `metaTemplateRules`; a created template that may still break one returns `formatWarnings`):
- Positional variables are numbered `{{1}}`, `{{2}}`... in order with no gaps. Named variables need `"parameter_format": "named"` and `body_text_named_params` samples.
- The body cannot start or end with a variable, and two variables cannot touch (`{{1}}{{2}}`).
- Keep enough fixed text around the variables: too many variables for the length of the message is rejected.
- Limits: body 1024 characters; header text 60 characters and one variable; footer 60 characters, no variables; up to 10 buttons (quick reply up to 10, URL up to 2, phone 1), label up to 40 characters; 100 templates created per hour.
- The values you send later must not contain newlines, tabs or 4+ spaces in a row (send error `132012`).

Keep the body specific and non-promotional for UTILITY: a category that does not match the content is rejected as `INCORRECT_CATEGORY`.

## Check approval

`POST /templates` only submits the template (`PENDING`). Meta decides within seconds to 24 hours (an `INVALID_FORMAT` rejection can come within a second). `GET /templates/{id}` (MCP `gambot_get_template`) shows `status`: `APPROVED` | `PENDING` | `REJECTED`. Poll rarely; or register a webhook with the `templateStatus` event to be told when it changes.

A `REJECTED` template carries `reason` (`INVALID_FORMAT`, `INCORRECT_CATEGORY`, `ABUSIVE_CONTENT`, `SCAM`...) and, when Meta gave one, `rejectionDetail` + `rejectionRecommendation` (Meta's own words on what to fix, e.g. "The template is missing text samples..."). Fix the cause and create a new template under a **new name**; a rejected template cannot be sent. The account owner is also e-mailed the reason.

## Common failures

| Code | Meaning | Fix |
|---|---|---|
| `TEMPLATE_NOT_FOUND` | Wrong id or name | `gambot_list_templates` and use a real one |
| `TEMPLATE_NOT_APPROVED` | Still pending or rejected | Wait if `PENDING`; if `REJECTED` read `rejectionDetail`, fix it and create a new template |
| `missing_examples` (on create) | A BODY / URL-button variable has no sample value | Add `example` for every variable and call again |
| `MISSING_TEMPLATE_VARIABLES` | Variable count or values wrong | Fetch variables, ask the user for values, resend |
| `CONVERSATION_WINDOW_CLOSED` | Free text outside the window | Send a template |
