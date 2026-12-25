# Onboarding: from nothing to a connected WhatsApp number

Goal: a Gambot organization with a WhatsApp Business number connected through Meta, plus an API token.

## The road

| # | Step | Who | How |
|---|------|-----|-----|
| 1 | Create the Gambot account | agent or human | MCP `gambot_create_trial_account`, or the web signup https://gambot.co.il/OnboardingProcess/ |
| 2 | Connect WhatsApp (Meta Embedded Signup) | **human, browser** | Open `wabaConnectUrl`, sign in with Facebook, complete the popup |
| 3 | Confirm it connected | agent | MCP `gambot_get_onboarding_status` until `status="connected"` |
| 4 | Get credentials | **human** | Copy the token (Settings → General) into an env var, or sign in with OAuth on the hosted MCP |
| 5 | Verify | agent | `gambot_setup_whatsapp_integration` |

Step 2 cannot be done by an agent. Meta requires the business owner to authorize in a browser; never try to script around it. Present it as a clear handoff:

> "Open this link in your browser and finish the WhatsApp connection with Meta: `<wabaConnectUrl>`. It takes a couple of minutes. Tell me when you are done and I will verify."

## Step 1 — create the account (no API key needed)

Ask the user for: company name, company/tax id, country (ISO-3166 alpha-2), timezone (IANA, if known), **the business website** (`companyInfo.companyUrl`), and a contact (full name, email, phone).

**Website — ask for it before creating.** After signup Gambot scans it and builds the account by itself: the AI bot (GAMBOT AI AGENT) with its knowledge and Q&A, the product catalog (online shops), a menu bot and suggested templates. No website? Offer any public page that describes the business (landing page, Linktree, Google Sites/Wix, Google Business profile; Facebook/Instagram pages usually can't be scanned). It must be the **customer's** business page — never a page of the platform / agent product you run on (e.g. a muse.ai page) and never a social profile or video page: those are not scanned and the response carries `websiteWarning`. The AI bot is switched on automatically only when the scan is the business's own site with enough content, otherwise it is built OFF. If the customer skips, **omit `companyUrl`** (never invent or guess one) and create the account anyway — it then has **no AI bot, bots or catalog**, because there is no information about the business; tell the customer that.

Then choose the WhatsApp number path *with the user* (never guess):

- Gambot provides **no free / test / sandbox numbers** — never offer one. The options are: coexistence (existing WhatsApp Business number), the customer's own number, or a **prepaid** number bought through the paid account (no trial for the number or the subscription).
- **Coexistence** (`useCoexisting`): keep using the existing WhatsApp Business app number alongside the API (`simInfo.simNumberEntered`).
- **Bring your own number** (`simInfo.simNumberEntered`).
- **Buy a number** (`simInfo.purchaseInTwilio=true` + `selectedSimNumber`): costs money and requires email/WhatsApp verification first (`gambot_search_available_numbers` → `gambot_send_onboarding_verification` → `gambot_verify_onboarding_code`).

Call `gambot_create_trial_account` (the public self-serve variant when no token is configured). `organizationName` is generated if omitted. **Always use the `organizationName` the API returns; never invent one.**

The response contains:

- `wabaConnectUrl` — the Meta Embedded Signup page (browser step)
- `paymentUrl` — optional hosted page to add a card (card data is never handled by the agent)
- `statusUrl` — public status endpoint
- `trialLimits` — what the free trial includes (the same object `gambot_get_trial_limits` / `GET /trial-limits` returns, public, also readable before you create the account). Tell the customer `trialLimits.summary` once, briefly, in their language. The limits cover the whole trial (not monthly) and saving a card + starting the paid plan lifts all of them at once; API/MCP credits are counted by **messages only**. Use only those numbers — never invent others or promise "unlimited".
- `paymentMethods` — the two separate payment methods (Gambot and Meta) in short, with the Meta walkthrough video; see the Billing note below.

Before creating, you may call `gambot_check_organization` to avoid duplicates.

REST equivalents (public, no auth): `POST /onboarding/create-trial-self-serve` (rate-limited per IP), `GET /onboarding/status?organization=…`, `GET /waba/connect-link?organization=…`, `GET /trial-limits`, `GET /onboarding/payment-methods`.

## Status values

`GET /onboarding/status?organization=<name>` returns `accountCreated`, `cardOnFile`, `wabaConnected`, `status`, `nextStep`, `aiBot`, and URLs.

**`aiBot`** is the AI bot Gambot built from the website given at signup: `{ state, hasWebsite, note, heldReason? }`. Always report it to the customer, with the `note` (if `aiBot` is missing from the response, say nothing about the bot being on or off):

| `aiBot.state` | Meaning | Tell the customer |
|---|---|---|
| `on` | Built and switched on (the scan was the business's own site with enough content) | It is answering |
| `off` | Built but kept OFF (site not provably the business's own, or too little content) | It is NOT answering until the owner reviews and switches it on in the app |
| `frozen` | Built, but the free trial's 100 AI replies are used up and no card is on file | It is NOT answering and cannot be switched on; give them `paymentUrl` to add a card - saving it starts the paid plan and the AI comes back by itself |
| `building` | The background scan is still running | Poll again in a few minutes |
| `not_built` | No website was given | There is no AI bot, bots or catalog; they need a website |

| `status` | Meaning | Next |
|---|---|---|
| `not_found` | No such organization | Create it. Do not guess names. |
| `account_created` | Account exists, WhatsApp not connected | Human opens `wabaConnectUrl` |
| `connected` | WhatsApp connected | Human provides the API token; then verify |

## What Gambot sends by itself after signup

Tell the customer to expect these. They are WhatsApp messages from Gambot's own number to the contact person's phone (Hebrew for a 972 number, English for any other number); two messages never arrive back to back.

| When | What | Stops when |
|---|---|---|
| WhatsApp **not connected** yet: ~1 hour after signup, next day 18:30, day 3 at 10:00, day 7 at 10:00 (the last) | Onboarding reminders to finish the WhatsApp connection | The account connects |
| Trial account, ~30 min after it connects | Welcome menu (quick replies) | - |
| Trial account, ~15 min after it connects | Mobile-app message (Google Play / App Store buttons) | - |
| Only when Gambot switched the AI bot on **by itself**, right when the account connects to Meta (within about a minute; quiet hours or a live chat can delay it a few hours) | "Your AI bot is on" with three buttons: **edit the bot**, **edit its information**, **turn it off** | The bot is off already, or the owner opted out |
| Instead of "your AI bot is on": the AI bot is **not** going to be on (held back by the auto-on check, or never built) | An account-status message saying what is missing (no bot yet / the bot is off and needs its details) with a button to the Botomations screen | An owner who switched the agent off himself is never nagged |
| Same slot, when the bot is missing because there is **no usable website** (none given, unreadable, a directory / social / platform page, or another business's site) | A message asking the owner to **reply with his website address**. The contact is handed to Gambot AI, so Gambot's WhatsApp customer assistant takes the reply and - after the owner's explicit yes - rebuilds the AI bot from that site (a new agent; the old one is archived). Falls back to the account-status message above while its template is not approved | The owner answers, or the account already runs a bot |

So a missing or wrong website is recoverable, but it costs the customer a round trip: ask for the right site **before** creating the account. There is no MCP tool that re-scans a website into an existing agent.

There is **no** "3 days later" reminder at the moment (it is switched off while Gambot decides what to say and to whom) - do not promise one.

The AI bot's on/off state is `aiBot.state` in `gambot_get_onboarding_status`. The owner can switch it off from the "turn it off" button, from the app (Botomations → GAMBOT AI AGENT status switch) or with the full MCP: see [ai-agent.md](ai-agent.md).

## Existing customers

If the user already has a Gambot account, do **not** create another. They only need credentials: see [authentication.md](authentication.md).

## Attribution

If you know how the user found Gambot (for example "Claude Code", "Cursor"), pass it as `attribution` in `gambot_create_trial_account` (`{ source: "claude" }`). The MCP also adds the connected host automatically. Never invent values.

## Billing note

A Gambot customer has **two separate payment methods**. Tell the customer **both**, once and briefly, in their language (`paymentMethods.summary` in the create/status responses, or `gambot_get_payment_methods_guide` / `GET /onboarding/payment-methods` - public, works before the account exists):

| | Gambot (the subscription) | Meta (the WhatsApp Business account) |
|---|---|---|
| Required at the start? | **No** - the free trial needs no card; needed to go on after the trial (and it lifts the trial limits) | **Yes** - without it no template message is sent (Meta error 131042 / `PAYMENT_METHOD_REQUIRED`) |
| Where | The hosted page `paymentUrl`, or in the app: Settings → plan settings | Meta Business Settings → Billing & Payments (separate from Meta Ads billing) |
| Through the API/MCP? | **Yes** - `gambot_create_payment_link` (hosted page, the customer types the card) or `gambot_add_payment_method` (a card the customer gave you for exactly this) | **No** - Meta has no API for adding a card (cardholder verification); only the customer can add it |
| Video | none yet | `paymentMethods.metaVideoUrl` (give it to the customer) |

Never ask for card details for Meta, never repeat, log or store a card number / CVV, and never say "fully set up" because `cardOnFile` is true: it only covers the Gambot card.
