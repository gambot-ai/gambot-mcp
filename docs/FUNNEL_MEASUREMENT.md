# AI-acquisition funnel measurement

**North star:** new Gambot accounts from AI/developer discovery that successfully connect WhatsApp.

## Stages and where each is measured

| # | Stage | Signal | Where it lives |
|---|---|---|---|
| 1 | Visitor / referral | `ai_channel` classified from referrer + `utm_source`/`ref` | Website `src/lib/track.js` (first-touch, `gmbt_first_touch`) and `trackEvent` |
| 2 | Landing | `landing_page` of first touch | same first-touch record |
| 3 | Install-intent | copy of an install command / config on a landing page | `trackEvent('mcp_install_copy', …)` (website) |
| 4 | Signup started | click on "Create free account" with attribution in the URL | website `create_account_click` |
| 5 | Account created | `McpFunnel/{org}` document: `signupAt`, `signupSource`, `attribution` | Backend `RecordSignupAttributionAsync` (web signup, MCP `gambot_create_trial_account`, REST) |
| 6 | MCP connection | `attribution.mcp_client` (Claude Code, Cursor, …) from the MCP `initialize` handshake, `channel: "mcp"` | MCP `src/server.ts` → `GambotClient.setCallerName` → create-trial attribution |
| 7 | WhatsApp connected | derived live from the organization (`wabaConnected`) | Backend `GetMcpFunnelAsync` |
| 8 | First successful API/MCP action | `firstActionAt` / `firstActionTool` | Backend `MarkFirstMcpActionAsync` |
| 9 | Activation | first outbound WhatsApp message delivered | message status (`delivered`) per organization |
| 10 | Paid | card on file / paid plan | org payment info (`cardOnFile`) |

`GetMcpFunnelAsync` already reports `onboardingStartedDistinctIps`, `accountsCreated`, `wabaConnected`, `firstMcpAction`, and breakdowns `byCountry` and `byAttributionSource` (priority `utm_source` → `source` → `referrer`).

## Referral parameters to use

Put these on every link we control. `utm_source` is the **channel**, `utm_medium` the **surface**.

| Channel (`utm_source`) | Example link |
|---|---|
| `claude` | `https://gambot.co.il/whatsapp-mcp/claude-code/?utm_source=claude&utm_medium=mcp_client` |
| `cursor` | `…/whatsapp-mcp/cursor/?utm_source=cursor&utm_medium=mcp_client` |
| `chatgpt` | `…/whatsapp-mcp/chatgpt/?utm_source=chatgpt&utm_medium=assistant` |
| `codex` | `…/whatsapp-mcp/codex/?utm_source=codex&utm_medium=mcp_client` |
| `gemini` | `…/whatsapp-mcp/gemini/?utm_source=gemini&utm_medium=mcp_client` |
| `github` | `…/whatsapp-mcp/?utm_source=github&utm_medium=readme` |
| `npm` | `…/whatsapp-mcp/?utm_source=npm&utm_medium=package` |
| `mcp-directory` | `…/whatsapp-mcp/?utm_source=mcp_registry&utm_medium=directory` |
| `agent-skill` | `…/whatsapp-mcp/agent-skill/?utm_source=agent_skill&utm_medium=skill` |
| OAuth consent page | `…/OnboardingProcess/?utm_source=mcp_oauth&utm_medium=consent_page` (already set) |

The website classifier (`track.js`) also recognizes these from `document.referrer` hostnames (`claude.ai`, `chatgpt.com`, `cursor.com`/`cursor.sh`, `github.com`, `npmjs.com`, `gemini.google.com`, `perplexity.ai`, …) when no UTM is present.

## Reading the numbers

- Backend admin endpoint (`McpFunnel`) → counts by `byAttributionSource`, `mcp_client`, country.
- Compute conversion between consecutive stages; the biggest drop is the next thing to fix. Expected structural drop: stage 6 → 7 (WhatsApp connection is a human browser step) and 7 → 8 (token handoff is manual).

## Known gaps

- Stage 3 (install-copy) fires `mcp_install_copy` when a visitor copies a code block on any landing page built with `LandingShell`. Pages outside that shell (for example the legacy `/developers/` guide) do not emit it yet.
- The web signup (`/OnboardingProcess/`, React app in `gmbt_frontend`) now stores `signupSource: "web"` and the first-touch `attribution` (utm_*, referrer, landing page: `src/utils/signupAttribution.js`, same `gmbt_first_touch` key as the website) through `createNewTrialSubscription` → `RecordWebSignupAttributionAsync`. An account that already has an origin (MCP / API finishing setup on the web) keeps it. `GetMcpFunnelAsync` returns `bySignupSource` (web / mcp / api). Accounts created before this have no source (`(unknown)`). If the website and the app run on different origins, the app only sees what its own URL carried, so put the `utm_*` on links that open the app.
- Token handoff after the Meta connection is manual (copy from Settings → General, or OAuth on the hosted MCP). A device-code flow would remove this drop-off; it is not built.
- AI-agent grouping (2026-12-20): the agent's own name (`attribution.mcp_client`, from the MCP `initialize` handshake) is now part of the source priority (`utm_source` → `mcp_client` → `source` → referrer host; `Class/AiAgentAcquisition.cs` in the backend). Before, the accounts Muse created (`mcp_client: "muse"`) were counted as "(direct/unknown)". New sign-ups also store the canonical fields `acquisitionSource`, `agentName`, `utmSource`, `utmCampaign`, `referrer` on `McpFunnel/{org}` and `OrganizationInfo` (only what the sign-up carried; older accounts are resolved from their stored `attribution` when the report is read). The admin panel has a tab "סוכני AI - לקוחות חדשים" (per source: signed up → WhatsApp connected → first MCP/API action → trial / waiting / other) fed by `GetAdminMcpFunnel` (`bySourceDetail`).
- Operational counters of the hosted server (per tool: calls, errors, latency, error codes; onboarding / OAuth events): `GET /metrics` with `Authorization: Bearer $GAMBOT_METRICS_TOKEN`; off (404) while that variable is unset. Per instance, since process start.
- Still not measured: `AgentClientId` (the OAuth `client_id` exists only AFTER the account exists - the anonymous `/mcp/onboarding` has none), `FirstMcpConnectionAt` (first OAuth grant; `firstActionAt` is the first successful authenticated call), `TrialEndedAt` (no writer found), per-agent revenue / MRR and support cost.
