# Webhooks: receiving messages and status updates

Meta sends events to Gambot; Gambot forwards them to **your** HTTPS endpoint. You do not manage a Meta Graph webhook subscription.

## Register

`POST /webhooks/forward` (MCP `gambot_register_webhook`)
```json
{
  "url": "https://your-server.com/webhook",
  "authHeader": "Bearer a-long-random-secret",
  "events": { "incomingMessage": true, "messageStatus": true, "templateStatus": true, "other": true }
}
```
- `url` must be reachable from the internet (HTTPS recommended). For local development use a tunnel (for example ngrok or cloudflared) or a throwaway URL from webhook.site.
- `authHeader` is sent **verbatim** as the `Authorization` header on every delivery. Generate a random secret; store it as an env var; verify it on each request.
- `events` is optional; all default to `true`.
- `from` (optional) is one of the organization's WhatsApp phones (`97250…` or its `phoneNumberId`). With it, that number gets its own URL and event switches. Without it, this URL is the organization default, used by every number that has no URL of its own. Business events (signature, form, payment, invoice) always stay on the organization webhook. Call once per number when the numbers should post to different places. `GET /webhooks/forward` returns the default plus `numbers`. `DELETE /webhooks/forward?from=97250…` removes only that number's URL.

Check: `GET /webhooks/forward`. Disable: `DELETE /webhooks/forward`. Test: `POST /webhooks/test` (optionally `{ "url": "…" }` to test before registering, or `{ "from": "97250…" }` to hit that number's URL) returns `delivered`, `statusCode`, `durationMs`.

## What you receive

`POST` with JSON, an envelope around Meta's original payload:
```json
{
  "type": "incoming_message",
  "event": "incoming_message",
  "types": ["incoming_message"],
  "organization": "your-org",
  "receivedAt": "2026-07-01T09:00:00Z",
  "meta_obj": { "…": "Meta's original webhook payload" }
}
```
Headers: `Authorization` (your configured value), `X-Gambot-Organization`, `X-Gambot-Event`.

`type` values include `incoming_message`, `message_status`, `template_status_update`, `template_category_update`, `template_quality_update`.

For WhatsApp **Coexistence** numbers (a number that is also used in the WhatsApp Business app) you also get:

| `type` | Meaning | Where in `meta_obj` |
|---|---|---|
| `smb_message_echoes` | A message the business sent **from the WhatsApp Business app**. An edit arrives as `type: "edit"`, a deletion as `type: "revoke"` (both with `original_message_id`). `from` = business number, `to` = the customer. | `entry[].changes[].value.message_echoes[]` |
| `smb_app_state_sync` | A contact added, renamed or removed in the app. | `value.state_sync[]` — `{ type: "contact", action, contact: { phone_number, full_name, first_name } }` |
| `history` | Chat-history import after connecting a Coexistence number (arrives in batches). | `value.history[]` |

Any other Meta event is forwarded too, with `type` = Meta's `field` name. All of the above follow the `events.other` switch (default `true`); with `other: false` you will not receive them.

### Instagram and Messenger direct messages

The same `incoming_message` event (same `incomingMessage` switch) also carries an incoming **Instagram / Messenger DM**. Check the top-level `channel` first: it is `"instagram"` or `"messenger"` on a DM and absent on WhatsApp events, and a DM has no `entry[].changes` in `meta_obj`.

```json
{
  "type": "incoming_message",
  "event": "incoming_message",
  "channel": "instagram",
  "organization": "your-org",
  "receivedAt": "2026-12-21T09:15:00Z",
  "message": {
    "chatKey": "ms_ig_1234567890123456",
    "senderId": "1234567890123456",
    "name": "Dana",
    "text": "Hi, is Tuesday free?",
    "messageId": "mid.$cAAB…",
    "messageType": "regular",
    "attachments": [],
    "pageId": "100000000000000"
  },
  "meta_obj": { "object": "instagram", "entry": [{ "id": "…", "time": 1766308500000, "messaging": [ { "sender": {}, "recipient": {}, "message": { "mid": "…", "text": "…" } } ] }] }
}
```
- `message.chatKey` is the id for `gambot_send_social_message` / `POST /social/messages/send-text` (answer within 24h) and `GET /social/conversations/{chatKey}/messages`. `messageType` is `regular` or `buttonClick` (then `buttonId` / `buttonTitle`).
- Not forwarded for DMs: delivery / read receipts and echoes of outgoing messages (read them from the messages endpoint). Comments are not available.
- Test it: `POST /webhooks/test` with `{ "channel": "instagram" }` (or `"messenger"`; MCP `gambot_test_webhook` `channel`) sends a sample DM flagged `test: true`.

Inside `meta_obj` is the standard Meta WhatsApp payload (`entry[].changes[].value`): inbound messages are in `value.messages[]` (with `from`, `id`, `type`, `text.body`), delivery updates in `value.statuses[]` (with `id`, `status`, `recipient_id`). Inspect a real event from `POST /webhooks/test` or your logs before relying on a field.

## Media (images, video, audio, documents, stickers)

Media storage is **private** and Meta's own media URL needs a Meta token, so you cannot download a file from the raw `meta_obj`. For every inbound media message the envelope carries a normalized `media` array:
```json
"media": [{
  "messageId": "wamid.…",
  "from": "972501234567",
  "type": "image",
  "mimeType": "image/jpeg",
  "fileName": null,
  "caption": "optional caption",
  "metaMediaId": "1234567890",
  "downloadUrl": "https://gambot.azurewebsites.net/api/v1/media/meta/1234567890?from=972501234567"
}]
```
Media the business sent from the WhatsApp Business app (`smb_message_echoes`) is listed in the same `media` array, with `"direction": "outbound"`, `from` = the business number and `to` = the customer (its `downloadUrl` uses the customer's number).

Download the file with a `GET` to `downloadUrl` using **the same Gambot API token** (scope `conversations:read`): `Authorization: Bearer gmbt_…` or `X-Api-Key`.

| `format` | Result |
|---|---|
| `redirect` (default) | `302` to a signed link valid 15 minutes |
| `json` | `{ "data": { "mediaId", "url", "expiresAt" } }` — then download `url` **without** an `Authorization` header |
| `stream` | the file bytes (with `Content-Type` and file name) |

- Use `?format=stream` (or `json`) if your HTTP client forwards the `Authorization` header across redirects — the signed storage link rejects it.
- Works even if the webhook arrives before the file is stored: Gambot fetches it from WhatsApp on demand. WhatsApp keeps media ~30 days; after that, if Gambot has no copy, you get `404`.
- `ttlMinutes` (1–1440, default 15) sets how long the signed link lives.
- You can only fetch media of your own organization.
- MCP: `gambot_get_media_url` (`metaMediaId` + `from`, or `mediaId`).
- Messages read from `GET /conversations/{phone}/messages` carry `mediaId` and a `mediaUrl` that is the same kind of authenticated link (`GET /api/v1/media/{mediaId}`), never a raw storage URL.

## Handler rules

1. **Verify** the `Authorization` header with a constant-time comparison. Reject with 401 otherwise.
2. **Respond 2xx fast** (well under a few seconds). Do the work asynchronously (queue/background job).
3. **Be idempotent.** Deduplicate on the message id (`value.messages[0].id` / `value.statuses[0].id` plus status). Events can be retried.
4. **Route on** `X-Gambot-Event` / `type`; ignore types you do not handle but still return 2xx.
5. Never log the secret or full customer message bodies in plain logs if you handle personal data.

## Replying

An inbound message opens the 24-hour window for that contact, so you can answer with free text via `POST /messages/send-text` right away.

Ready-made receivers (Node/Express, Next.js route handler, Laravel, Python/Flask): [examples.md](examples.md).
