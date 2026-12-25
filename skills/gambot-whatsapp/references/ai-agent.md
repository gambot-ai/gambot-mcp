# The Gambot AI agent: when it answers, when it stops, how it comes back

Needs the full MCP (an API token). The agent is the botomation named **GAMBOT AI AGENT** (role `gambot_ai` in `gambot_list_bots`). Gambot builds it from the website given at signup. Gambot AI is also a *user* that can own a contact; its id is `4Y1MxCp8x1UkYc1y1dkRkKzQiflK`.

## The rule that explains everything

The agent answers a contact only while the contact's **owner is Gambot AI** (or the contact has been silent for 3 days, see below). Everything that "stops" the AI works by changing the owner or by ending the run; everything that "brings it back" is giving the contact back to Gambot AI.

## On / off

| Goal | Tool |
|---|---|
| See the agent | `gambot_list_bots` (name "GAMBOT AI AGENT", role `gambot_ai`) |
| Switch it on | `gambot_set_bot_status` with the agent's `botId`, `status: "active"`, `includePackage: false` |
| Switch it off | the same call with `status: "inactive"` **and `confirmedByUser: true`** - only when the customer asked for it in this conversation (the call is refused without the flag) |
| Was it switched on by Gambot at signup? | `gambot_get_onboarding_status` → `aiBot.state` (`on` / `off` / `frozen` / `building` / `not_built`) |

**Never switch the agent (or any bot you did not build in this conversation) off on your own.** Not to apply or reload a change, not to test, not to "reset", not to protect personal chats, not to avoid a double-reply warning, not because a test chat failed. A bot that is off answers nobody. Editing never needs it: `gambot_update_ai_action`, `gambot_update_ai` (+ knowledge), `gambot_update_bot` and `gambot_assign_contact_owner` all work on a bot that stays **on** and do not change its status - never wrap an edit in "turn off, edit, turn on". To test, the owner sends `111` from another phone or the tester's number goes into `personalChatsTestNumbers`; to protect personal chats use `ignorePersonalChats`. `gambot_update_bot` replaces the whole object: send back the **current** status exactly as `gambot_get_bot` returned it. If the agent is off and you did not turn it off, tell the customer instead of flipping it.

Off = it never answers; its knowledge, Q&A and settings stay. Gambot switches the agent on by itself only when the website scan was the business's own site with enough content; otherwise it is built off and the owner turns it on. No website = no agent at all. **The website given when the account is created is what everything is built from** (knowledge, Q&A, catalog, hand-off policy, links, goals): pass the customer's real business site, never a platform / social / video page (those are not scanned). A wrong or missing site is the single most common reason a new account has an empty or silent bot.

### The agent went silent on a free trial (100 AI replies)

A free trial includes **100 AI replies in total** (a busy business can use them in about a day). After the 100th the AI **stops answering silently** - customers just get nothing - and Gambot **freezes** the agent: status `inactive` and `trialCapLocked: true`; it cannot be switched on until a card is saved and the paid plan starts.

The frozen state is shown to you everywhere you look, together with the way out:

| Where | What you see |
|---|---|
| `gambot_list_bots`, `gambot_get_bot_package` | a top-level **`frozen`**: `{ frozen: true, code: "TRIAL_AI_CAP_LOCKED", action: "add_payment_method", paymentUrl, message }` and the agent's item has `trialCapLocked: true` |
| `gambot_get_bot` | `trialCapLocked: true` on the bot, and the response `message` says it is frozen and carries the add-card link |
| `gambot_set_bot_status`, `gambot_update_bot`, creating the agent | the call succeeds but answers `status: "inactive"`, `trialCapLocked: true` and the same `frozen` notice - never `active` |
| `gambot_get_onboarding_status` | `aiBot.state: "frozen"` (the card page is the response's `paymentUrl`; `cardOnFile` is false) |

**What to do:** tell the customer in one sentence that the AI is frozen because the trial's 100 AI replies are used up, and give them **`frozen.paymentUrl`** - the add-card page of *their* organization (the card is typed there, never in the chat; `gambot_create_payment_link` gives the same kind of link). The moment the card is saved the agent comes back **by itself** (the first charge is the next day; `gambot_get_trial_limits` shows the allowance). So when a customer says "the AI stopped answering" or "it worked and then went quiet", check `trialCapLocked` / `frozen` first. **Do not rebuild the AI as keyword / menu bots and do not switch it off "because it does not work"** - a message that matches no bot gets no reply at all when the AI is off, and the AI is the fallback for every message no bot matched.

### Two bots answering the same customer (double replies)

Gambot builds bots at signup (the agent, a website menu bot, built-in helpers); a bot you or the customer builds later can answer the same message. Every item of `gambot_list_bots` has `builtBy`:

| `builtBy` | Meaning |
|---|---|
| `gambot_default` | built-in helper (opt-out, reopen conversation, human-takeover cancel ...) - leave it alone |
| `gambot_ai_agent`, `gambot_website_menu`, `gambot_other` | Gambot built it - it may already be talking to customers |
| `mcp`, `api` | built through this API |
| `user` | a person built it in the app |

**Other agents build bots too.** Another chat session, another assistant, a colleague or the app may already have built bots in the account (`builtBy` `mcp` / `api` / `user`). Every item has **`triggersOn`** - what the bot answers, in words (`message contains "menu"`, `any message`). Read them all before you build, and extend or merge into an existing bot instead of adding another for the same words. Every ACTIVE bot whose trigger matches fires - they do not take turns.

| Field / warning | Meaning |
|---|---|
| `overlap`, `warnings[]` code `AI_OVERLAP` | the AI agent and a bot (or two AI agents) would both answer the same messages |
| `botOverlap`, `warnings[]` code `BOT_OVERLAP` | two **bots** fire on the same message (each other bot comes with its `triggersOn`, `builtBy` and an `exampleMessage` that fires both; `onlyForSomeContacts: true` = only for contacts that meet an extra condition - a contact group, silent for N days, first message - usually by design) |
| `invalidOperators`, `warnings[]` code `TRIGGER_INVALID_OPERATOR` | the trigger uses an operator the engine does not know (`not contains` instead of `does not contain`, `notEquals`, `Contains` ...): the condition is **never met**, so the bot is active and never answers. Fix it with `gambot_update_bot`; `gambot_create_bot` / `gambot_update_bot` refuse such a bot (400 `INVALID_TRIGGER_OPERATOR`) |

Valid operators on the message: `equals`, `not equals`, `contains`, `does not contain`, `begins with`, `does not begin with`, `ends with`, `does not end with` (all case-sensitive), `is` (ignores case), and yes/no checks with value `"true"` / `"false"`: `Is Any Message?` (any message), `is First Message?`, `is First Incoming Message?`, `Is Conversation Live?`, `Is Within Business Hours?`, `Is After Business Hours?`. "Any message" is never `message equals ""` (that only matches an empty message).

Creating, deploying, updating or switching on a bot returns the same `warnings[]`. Do not ignore them, and do not "solve" an overlap yourself by switching the AI agent or another existing bot off: tell the customer in one sentence which bots would both answer and let them choose - keep both, **merge** them into one bot (`gambot_update_bot` with the keywords of both), or turn one off. Only when the customer chooses to turn one off do you call `gambot_set_bot_status` (`status: "inactive"`, `confirmedByUser: true`, `includePackage: false`) - it keeps its content and can be turned back on. The one bot you may leave off without asking is the NEW bot you just built. Never switch off a `gambot_default` helper or "ביטול בוט AI בהתערבות אנושית".

## Who it answers (a new account's agent has three doors)

1. The contact is already **owned by Gambot AI**.
2. The customer has **not written to the business for more than 3 days** (a brand-new contact counts; only the customer's own messages count - messages the business sent, such as the automatic greeting of the WhatsApp Business app, do not): a visible step "assign to Gambot AI" takes the contact, then the AI answers. (The condition is `lastInboundMessageBefore` = 3 days. An agent built before this change carries `lastMessageBefore` instead = the previous message in either direction, so a greeting message can keep that door shut.)
3. The message is exactly **`111`** - the owner's test code (send it from another phone to the business number, the bot must be on). Only agents built from Dec 2026 on have this door; older agents do not (the menu bot's twin shortcut is `000`).

Doors 1 and 2 exclude contacts tagged **`אישי - לא עסקי`** (English accounts: **`Personal - Not Business`**), i.e. family and friends. Older accounts' agents have only door 1. If the menu bot is also on, the menu bot goes first and the AI is the fallback.

## A human replies → the AI disconnects

The botomation **`ביטול בוט AI בהתערבות אנושית`** (role `human_intervention_cancel`) has three steps:

1. Trigger: a **human** agent sent a message **and** the contact's owner is Gambot AI.
2. Mark the GAMBOT AI AGENT's run completed (`cancelled_human_intervention`).
3. Assign the contact to **unassigned** (`לא מוקצה`, `__unassigned__`): the AI lets go of the contact, so the customer's next message does not bring it back. Then "שיוך אוטומטי למי שמטפל בשיחה" gives the chat to the human.

Keep it **active** and keep step 3. The generic `ביטול בוט בהתערבות אנושית` belongs to the menu bot and must not get an unassign step.

## The AI hands off to a human → the AI stops

The agent's hand-off settings live in `gambot_get_ai_action` tab **`completion`** (change with `gambot_update_ai_action`, `dryRun` first):

- `escalationBehaviorPrompt`: WHEN to hand off (the policy; do not scatter "pass to a human if you don't know" across the instructions).
- `defaultEscalationTeam`: `[{ email, name, transferOwnership, emailNotification }]`, `escalationRoutingMode` (`all` / `round_robin` / `prompt_based`), `handoffRoutingRules` (keywords → recipients), `handoffNotifyChannels` (`email`, `push`), `handoffTask` (opens a task), `handoffAckEnabled` / `handoffAckMessage` (the "passing you to a human" line).

When the condition is met the AI moves the contact's **ownership** to the chosen team member, notifies them, and **stops answering that contact**.

## Taking a contact back to the AI

A contact the AI released (a human replied) or handed off (a condition was met) returns only by being assigned again:

```
gambot_assign_contact_owner  { phone: "972501234567", owner: "gambot_ai" }
```

It is the same as "Assign → Gambot AI" in the chat. `owner: "unassigned"` or a user id (from `gambot_list_users`) takes the contact away from the AI. In a new account a customer silent for 3 days also comes back by itself (door 2).

## Family and friends

| Piece | What it does |
|---|---|
| `ignorePersonalChats` (AI action, setup tab; UI "👪 זיהוי שיחות אישיות (משפחה וחברים)") | On by default in a new account's agent. When the agent recognises a *clearly* private chat (relatives, friends, nothing about the business; never a bare "hi") it tags the contact `אישי - לא עסקי`, hands the chat to the owner and sends nothing |
| The tag `אישי - לא עסקי` / `Personal - Not Business` | Tag a contact by hand with `gambot_update_contact_tags` (`add`) and the AI never answers it; `remove` it and the AI answers again. Use the exact spelling |
| The trigger condition | `{ field: "contactGroup", operator: "not equals", value: "[\"אישי - לא עסקי\",\"Personal - Not Business\"]" }` in **each** door of the agent's trigger (the value is a JSON string of an array). An older agent without it needs it added (`gambot_get_bot` → add to every condition group of Step_1 → `gambot_update_bot`); remove it to let the AI answer personal contacts too |
| `personalChatsTestNumbers` (AI action, setup tab; UI "🧪 מספרים לבדיקות (חריג)", shown under the switch) | Array of phone numbers (any format: `0523456866`, `972523456866`) the AI never treats as a private chat - for the owner who tests the agent from a partner's / relative's / friend's phone. Does **not** remove a tag already on the contact: `remove` it with `gambot_update_contact_tags`. Set: `gambot_update_ai_action` → `set: { "personalChatsTestNumbers": ["0523456866"] }` |
| `stopOnBot` (UI "🔁 הפסק לענות כשהשיחה הולכת במעגלים") | Bot-loop guard: the AI's per-message analysis decides whether ANOTHER BOT (an auto-reply, a menu, another AI agent) is on the other side AND the conversation is going nowhere; if so the agent stops answering, hands the chat to a person on the team, leaves a timeline note and sends nothing (the loop closes, no tokens burn). Two bots that do move something forward are not touched; in doubt the agent answers - no counters or thresholds. ON by default for every agent (absent = on; `false` turns it off). An agent built from a website (onboarding / rebuild) also ships with a visible default `doNotRespondWhen` and a bot line in `escalationBehaviorPrompt` |

Set the switches with `gambot_update_ai_action` → `set: { "ignorePersonalChats": true, "stopOnBot": true }`.

## Selling in the chat - payment link + meeting only after payment

| Piece | What it does |
|---|---|
| `paymentLinks` (AI action, communication tab; UI "💳 קישורי תשלום (סליקה)") | `{ enabled, linkTo: "both"\|"contact"\|"lead", notifyAfterPaid, afterPaidMessage, items: [{ id, name, amount, vatInclusive, payments, meetingMinutes, whenToUse, description }] }`. The AI gets a `payment_link` tool: it only picks an **item**; price, VAT and the link are fixed by the server (it cannot invent a price or URL). `vatInclusive: false` = `amount` is **before VAT** and the org's VAT is added to what the customer pays (700 → 826 at 18%). The link is tied to the contact and/or the lead. Needs an active clearing provider (Settings → Payment processing). When the provider confirms payment the customer gets a WhatsApp message (`afterPaidMessage`, or a default) |
| `schedulingRequiresPayment` (calendar tab; UI "💳 פגישה ביומן רק אחרי תשלום") | Needs `paymentLinks.enabled`. The AI cannot book a calendar meeting until the customer has a **provider-confirmed** payment (one meeting per payment, valid 120 days). Which calendar the meeting goes to is the action's `connectionId` |
| When to offer it | Write the conditions in `botInstructions` (or an item's `whenToUse`), e.g. "existing customer who wants a Zoom for training / consulting: 1 hour 700, 2 hours 1,200 before VAT" |
| Extra steps after payment | The botomation trigger `PaymentEvent` ("Customer paid") still fires - use it for anything else (task, email, tag) |

Set with `gambot_update_ai_action` → `set: { "paymentLinks": { "enabled": true, "items": [...] }, "schedulingRequiresPayment": true }`.

## What a new account's agent already has (defaults) and where to change it

Every setting below is a key of the agent's AI action: read with `gambot_get_ai_action` (`tab`), change with `gambot_update_ai_action` (`dryRun` first). None of them needs the agent switched off.

| Area (editor tab) | Default in a new account | Change with |
|---|---|---|
| **Test exemption** (setup) | `111` opens the third door; `personalChatsTestNumbers` empty | `personalChatsTestNumbers`, see "Family and friends" |
| **Family & friends checkbox** (setup) | `ignorePersonalChats: true` + the tag exclusion in the trigger; `stopOnBot: true` | `ignorePersonalChats`, `stopOnBot`, `gambot_update_contact_tags` |
| **Who it hands off to, and when** (completion) | Team = every non-disabled user of the account that has an email, each with `transferOwnership: true`, `emailNotification: true`; `escalationRoutingMode: "round_robin"`; `handoffNotifyChannels: ["email","push"]`; policy `escalationBehaviorPrompt` = hand off **only** when the customer insists on a human after the agent tried, for a complaint / refund / cancellation / angry customer, or for a special quote / discount / custom order (+ up to 4 business-specific cases found on the site) - never for questions the knowledge can answer, once per conversation, one short message. `handoffTask` off. The "passing you to a human" line (`handoffAckEnabled`, setup tab) is on unless set to `false` | see "The AI hands off to a human" |
| **Automatic actions** (triggers) | `triggeredActions: []` (none) | see below |
| **Catalog answers** (pricing) | `answerPricingQuestions: true`; the catalog / price list comes from the account's catalog | see below |
| **Calendar** (calendar) | off: `enableSchedulingFeatures: false`, `connectionId: ""` | see below |
| **External systems** (apis) | none | see below |
| **Scan sources** (scraping) | none (`scrapeSources` empty); the site knowledge sits in the Gambot AI brain | see below |
| **System data** (database) | on: `dbAccessEnabled: true`, tables `Contacts, Tasks, Messages, Timeline, Orders, Leads, Cases, Quotes, Invoices, PhoneCalls, Inventory` | see below |
| **Questionnaire** (questionnaire) | off: `questionnaireEnabled: false` | see below |
| **Images & voice** (media) | **on**: images are read and answered in the conversation's context, voice notes are transcribed and answered as if typed | see below |
| **Follow-up of customers** (proactive, UI "🔔 מעקב אחרי לקוחות") | proactive follow-up off (`enableProActive: false`); a conversation reminder is stored on the agent | see below |
| **Links the AI sends** (communication) | `aiSendableMessages`: links to the most relevant site pages (about / services / pricing / contact / FAQ / gallery) found by the scan | `aiSendableMessages` |

### Automatic actions (`triggeredActions`, tab `triggers`)

Things the agent does by itself when a condition is met at the end of its run. Item: `{ id, actionType, triggerCondition | triggerConditions: [..], additionalInstructions?, customConditionText?, config: {...} }`.

- `actionType`: `set_contact_status` (`config.status`: Open / In Process / Closed), `set_contact_category` (`category`), `set_contact_groups` (`groups`, comma-separated tags), `add_new_contact` / `update_existing_contact` (`contactData`), `add_custom_table_record` / `update_custom_table_record` (`tableName`, `recordData`, `recordId`), `send_whatsapp`, `schedule_whatsapp`, `send_message`, `send_email`, `send_push`, `create_calendar_event`, `create_task` (`taskTitle`, `taskType`, `taskDescription`, `assignTo`, `dueDays`, `priority`, `useAiEnrichment`), `add_timeline_note`, `change_owner` (`ownerId`), `send_document_template`, `send_payment_link`, `send_web_form`.
- `triggerCondition(s)`: `always`, `conversation_completed`, `escalate_to_agent`, `appointment_booked`, `quote_generated`, `information_collected`, `lead_hot`, `lead_warm`, `lead_qualified`, `phone_call_requested`, `lead_qualified_and_phone`, `custom_condition` (then `customConditionText` is judged by the AI), plus any of the action's `customCompletionTypes`; `questionnaire_complete` applies only when the questionnaire is on.
- Example: `{ "id": "tag_done", "actionType": "set_contact_groups", "triggerCondition": "conversation_completed", "config": { "groups": "answered-by-ai" } }`. `triggeredActions` replaces the whole list: read it first and send the merged list (or edit one item with a path key such as `triggeredActions[0].config.groups`).
- Not here: moving a lead between stages is an AI tool during the chat, not a triggered action.

### Catalog answers and catalog access (tab `pricing`)

- `answerPricingQuestions` (default **true**): the agent answers price questions from the catalog. `false` = it still knows the items but is not allowed to quote prices.
- `serviceTypes`: `[{ name, duration, description, price, category }]` - the price list inside the action (`duration: 0` = a product; `duration > 0` also defines a bookable appointment length for the calendar). The account's catalog (Catalog Manager) feeds it: read / change items with `gambot_list_catalog`, `gambot_upsert_catalog_items`, `gambot_update_catalog_item`; an online shop is synced with `gambot_set_catalog_website_scan` / `gambot_run_catalog_website_scan`. The agent picks the catalog items relevant to each question, so give items a clear name, `category` and `tags`.
- `enableQuoteGeneration` + `quoteGenerationMode` (`from_lead` | `from_scratch` | `both`) + `quoteInstructions`: the agent can create a quote (price offer).
- Customer images: a media rule with `useCatalog: true` lets the agent match a photo to a catalog product (see Images & voice).

### Connect the agent to the calendar (tab `calendar`)

1. The calendar account is connected by the owner in the app (**Settings → Connections**, Google or Microsoft sign-in) - the API cannot do the OAuth step. Find it with `gambot_list_connections` (provider `google` / `microsoft`, status connected) and take its `id`.
2. `gambot_update_ai_action` → `set: { "enableSchedulingFeatures": true, "connectionId": "<that id>", "timezone": "Asia/Jerusalem" }` (`timezone` is in the setup tab; empty = the account's time zone). With an empty `connectionId`, or with `enableSchedulingFeatures: false`, the agent cannot book at all.
3. Then the agent can create, cancel and reschedule calendar events and read availability. Tune: `calendarLookAheadDays` (30), `minBookingNoticeMinutes` (15), `appointmentSchedulingInstructions`, `maxActiveAppointments`, `sendCustomerCalendarInvite` (`no` | `optional` | `required`), `serviceTypes[].duration` for lengths. Several calendars: `calendarRoutes: [{ connectionId, label, whenToUse }]` + `calendarRoutingMode` (`prompt` | `round_robin`). Pay first, then book: `schedulingRequiresPayment` (see Selling in the chat).
4. Reminders and arrival confirmation: `enableWhatsAppReminder`, `whatsAppReminderInterval` + `whatsAppReminderUnit`, `whatsAppMessageType`, `whatsAppReminderMessage` / `whatsAppTemplateConfig` (= the first reminder before the meeting, a WhatsApp message to the customer); `enableApprovalMechanism` (+ `approvalNotificationEmails`, `approvalNotifyPush`, `approvalResponseMessage`) - the approval flow needs the WhatsApp reminder.
5. **More than one reminder** (e.g. 24 hours before **and** 1 hour before): `extraWhatsAppReminders` - up to 4 extra reminders on top of the first one, each `{ interval, unit, messageType, message | templateConfig }`.
   - `interval` is a whole number of 1 or more, `unit` is `minutes` | `hours` | `days`, `messageType` is `regular` (free text in `message`; empty = a default text with the meeting's title, date and time) or `template` (`templateConfig` = `{ template, variables, queries }`, the same shape as `whatsAppTemplateConfig`).
   - The server fills in `{{eventTitle}}`, `{{time}}` (HH:mm), `{{eventTime}}` (date + time in a message, HH:mm in a template variable) and `{{location}}` in `message` and in template variables.
   - It runs only while `enableWhatsAppReminder` is `true` (the first reminder is on). Each reminder is its own timer. Two reminders with the same lead time are one reminder - the API refuses the duplicate.
   - A **regular** WhatsApp message reaches the customer only if he wrote in the last 24 hours, so an early reminder (24 hours before) or a meeting booked days ahead needs `messageType: "template"` with an approved template. Easiest: build the template reminder once in the Bot Builder and copy its `templateConfig` from `gambot_get_ai_action` (tab `calendar`).
   - A reminder whose moment has already passed when the meeting is booked is skipped (meeting booked 5 hours ahead: "24 hours before" is skipped, "1 hour before" is sent). Moving the meeting (in Gambot, in Google / Microsoft, or by the agent) moves all of them; cancelling it cancels all of them. A meeting booked before the change keeps the reminders it already has.
   - `gambot_update_ai_action` → `set: { "extraWhatsAppReminders": [ { "interval": 24, "unit": "hours", "messageType": "template", "templateConfig": { ... } }, { "interval": 1, "unit": "hours", "messageType": "regular", "message": "Reminder: {{eventTitle}} today at {{time}}" } ] }`. The list is replaced as a whole (read it first, send the merged list); `unset: ["extraWhatsAppReminders"]` removes them. A bad item (unit, interval, a `template` without a chosen template, a fifth extra, a duplicate time) is refused with the reason; the `warnings` in the response flag a regular message (24h window) and extras while `enableWhatsAppReminder` is off.

### External systems (tab `apis`)

- `aiHttpTools`: `[{ id, toolName, description, baseUrl | connectorId, method (GET/POST/PUT/PATCH), pathTemplate, queryTemplate, bodyTemplate, parameters: [..], authType (none | bearer | header | apikey), token, authHeaderName, allowedHosts, defaultHeaders, autoRun, cacheSeconds, timeoutSeconds (5-60), allowWrite / readOnly }]` - each entry is a tool the model may call (look up an order, check stock, create a ticket in the customer's system). Safety is enforced by the server: `DELETE` is blocked, calls go only to the allowed hosts, private / internal addresses are refused, responses are capped at 256 KB. Edit one tool with a path key such as `aiHttpTools[0].baseUrl` (use index == length to append). Prefer `readOnly` tools; a tool that writes needs `allowWrite` and the owner's say-so.
- `apiAgent`: `{ enabled, specUrl, operations: [{ ..., enabled }] }` - an OpenAPI spec the agent works from through one `api_agent` tool (it has a confirm step for pending actions; enable only the operations it needs).
- Do not paste a customer's secret into `botInstructions`; use the tool's auth fields (or a saved connector via `connectorId`).

### Scan sources (tab `scraping`)

`scrapeSources`: `[{ id, url, when: "cached" | "scheduled" | "on_message", refreshHours (24), whenToUse, whatToSearch, howToUse, readMode: "exact" | "summary", crawlSubPages, connectionId }]` - live pages the agent reads when answering (opening hours page, a price page that changes). The `url` can also be a **document**: a Google Doc / Sheet / Drive file, an online Excel (OneDrive / SharePoint), a Word file, a PDF or a CSV (for example a jobs sheet the agent answers from: put what to do in `howToUse`, what to look for in `whatToSearch`). A document is always read as exact text (`readMode` and `crawlSubPages` do not apply). A public / "anyone with the link" file needs no sign-in; a private Google or Microsoft file is read through `connectionId` (the id from `gambot_list_connections`; Google files must also be chosen once in the app because the connection only reaches files the owner picked). `when` chooses how the page is fetched: `cached` / `scheduled` use a stored copy that is refreshed every `refreshHours` (default 24), `on_message` fetches when a message calls for it; an empty `whenToUse` = consider it on every message; `readMode: "exact"` reads the source only when the condition fits. This is different from the knowledge the site gave the Gambot AI brain at signup (Q&A, general knowledge: `gambot_update_ai`, `gambot_upsert_ai_qna`, `gambot_set_ai_knowledge`) - there is no MCP tool that re-crawls the whole site into the brain, so for a new site the account needs the website given at creation.

### System data (tab `database`)

`dbAccessEnabled` (default **true**) lets the agent READ the account's own data (read-only; customer tables are filtered to the contact it is talking to): their orders, leads, cases, quotes, invoices, calls, messages, tasks, timeline - and the inventory. Four more tables are **off by default** and are added to `dbAccessTables` on purpose: `Customers` (the customer account the contact belongs to), `Emails` (mail linked to the contact: subject, direction, date, short snippet - lets the agent say "I saw you also emailed us about ..."), `Calendar` (upcoming / recent meetings with the contact) and `Payments`. They are read only for the contact it is talking to. `dbAccessTables` is the list (default above; also custom table ids), `dbQueryInstructions` says when to look and how to use it. `enableUsersQuery` + `usersQueryInstructions` let it read the account's team members (off by default). To stop the agent from seeing a table, remove it from `dbAccessTables`; to stop all access set `dbAccessEnabled: false`.

### Questionnaire (tab `questionnaire`)

Off by default. Turn it on to collect fixed details (qualify a lead, take a request) in the chat: `questionnaireEnabled: true`, `questionnaireMode` (`natural` = the agent weaves the questions in, `sequential` = one question per message in order), `questionnaireGateUntilComplete` (default true = the agent does not move on until the questions are answered), `scanHistoryForAnswers` (default true = do not ask again what the chat already answered), and `questionnaireQuestions: [{ id, questionText, answerType (text | yesno | number | choice | date | email | phone | rating | fixed [+ fixedValue]), required, options: [..], outputName, whenToAsk (anytime | conversation_start | before_action | when_relevant | custom [+ whenToAskCustom]) }]`. Each answer is stored under its `outputName` and is available to later steps as `{{Step_N_<outputName>}}` (English camelCase names). To act when it is finished use a `triggeredActions` item with `triggerCondition: "questionnaire_complete"`.

### Images and voice (tab `media`) - on by default

A new agent reads **images** (text, product, SKU, a fault, a document, a screenshot) and answers in the context of the conversation, and **transcribes voice notes** and answers as if the customer had typed. Defaults: `enableMediaProcessing: true`, `agentSupportedIncomingTypes: ["text","image","audio"]`, `mediaTypeHandling: { image: "process", audio: "process", document: "default_message", video: "ignore", contacts: "default_message" }` (values `process` | `default_message` | `ignore`; `default_message` sends `defaultMessageUnsupportedMedia` and hands off). Change the wording with `mediaProcessingInstructions` (`{ image: [rules], audio: "text" }`) and `mediaRules`; `respondToEmoji` (default off), `voiceRules`, `mediaGenRules` / `enableImageGeneration` (the agent creating images, off by default) are the other keys. Without these keys an image or voice note would get the "cannot process this file" reply and a hand-off - so never remove them.

### Automatic follow-up of customers (tab `proactive`, UI "🔔 מעקב אחרי לקוחות" / "פולואפ אוטומטי של Gambot AI")

Two different mechanisms live in this tab; both only concern contacts owned by Gambot AI.

1. **Proactive follow-up sequence** - `enableProActive` (default off). `proActiveSteps: [{ id, afterMinutes, contentMode: "ai" | "hardcoded" | "template", message?, aiPrompt?, audiencePrompt?, oncePerContact?, templateConfig? }]` (step 0 counts from the customer's last activity, the next ones from the previous send), `proActiveInstructions`, `proActiveAudiencePrompt` (which customers), `proActiveBusinessHoursOnly` + `proActiveHoursMode` (`org` | custom + `proActiveCustomHours`; a send that falls outside the hours **cancels** the sequence), `proActiveMessageType` (`skip` = inside the 24h WhatsApp window only, or `template` + `proActiveTemplateConfig` to go beyond it). A scanner runs every few minutes over the last 48 hours: the AI sent last and the customer is silent. Consent / opt-out handling on this path is not verified - check the contact's consent before promising anything.
2. **Conversation reminder** (`whatsAppReminder*`) - stored on every new agent: one reminder (`whatsAppReminderMaxPerSession: 1`) about an hour (`whatsAppReminderIntervalMinutes: 60`) after the agent's last message when the customer went quiet, `whatsAppReminderMode: "ai"` (or `hardcoded` + `whatsAppReminderHardcodedMessage`), `whatsAppReminderAiPrompt`, `whatsAppReminderRelevanceGuard: true` (the AI reads the chat and stays silent when the customer already declined / the matter is closed), `whatsAppReminderSessionResetOptions`. It is meant to fire only inside the 24h window and the account's business hours, and not after a hand-off to a human. There is no switch for it in the tab today - edit the keys with `gambot_update_ai_action`; setting `whatsAppReminderMaxPerSession` to 0 turns it off. Do not promise a customer that this reminder works until you have seen it fire in a real conversation.

Not to be confused with a **template campaign** or a botomation of your own: those are separate bots and are not part of the agent.

## Why an AI is "not answering" - check in this order

1. The GAMBOT AI AGENT is active - and not **frozen** (`trialCapLocked` / `frozen` in `gambot_list_bots`: the free trial's 100 AI replies are used up; the customer adds a card via `frozen.paymentUrl`).
2. The contact's owner is Gambot AI (not a person, not unassigned).
3. The contact does not carry the personal tag.
4. A human did not reply and the AI did not hand the chat off (see above; give it back with `gambot_assign_contact_owner`).
5. A Gambot AI knowledge base is selected and AI credits are left.
