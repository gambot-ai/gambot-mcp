# Registries and directories — status and submission checklist

Only real, publicly documented channels are listed. "Verified" means checked from this repo's tooling on the date shown; everything else needs a human to confirm in the directory's UI. Re-verify before each release.

Last checked: npm + Official MCP Registry + hosted server re-verified 2026-12-20 from this repo's tooling (rows below say which); every other row is from 2026-10-29 and must be re-checked by a human before relying on it.

> **Preparation (done in this repo) vs publication (owner action).** Technical preparation is in the repo: `server.json` now lists the hosted remotes (`https://mcp.gambot.co.il/mcp`, `https://mcp.gambot.co.il/mcp/onboarding`) next to the npm package, and `websiteUrl`. NOTHING is published by editing files: a directory only changes after the owner publishes (`npm publish`, `mcp-publisher publish`, a directory form). See "Release checklist".

| Directory | What it is | Status (verified) | Submission / management URL | Required metadata | Action |
|---|---|---|---|---|---|
| **npm** | Package registry (`npx -y gambot-mcp`) | Published, `latest` = **1.18.0** (published 2026-12-19 20:20Z, verified 2026-12-20 with `npm view`). Download numbers not re-checked since 2026-10-29 (~10/day then) | https://www.npmjs.com/package/gambot-mcp | name, description, keywords, repository, homepage, bugs, license (all in `package.json`) | `npm publish --access public` |
| **Official MCP Registry** | Canonical MCP server index | Listed as `io.github.gambot-ai/gambot-mcp`; verified 2026-12-20 (`GET /v0/servers?search=gambot`): `latest` = **1.9.1** (updated 2026-10-29), 9 versions behind npm 1.18.0, and NO entry has `remotes` (the hosted `/mcp` + `/mcp/onboarding` URLs are not shown, only the stdio package). Third-party mirrors copy this old entry. The repo's `server.json` (1.18.0) now carries the remotes: publishing it is what updates the listing. Risk to check at publish time: the registry may restrict `remotes` URLs for an `io.github.*` namespace - if `mcp-publisher publish` rejects them, publish a second entry under a DNS-verified `il.co.gambot/...` namespace instead | https://registry.modelcontextprotocol.io (`GET /v0/servers?search=gambot`) | `server.json` (name, ≤100-char description, version, npm package, env vars) | Log in as the `gambot-ai` GitHub user: `mcp-publisher login github` then `mcp-publisher publish` |
| **GitHub** | Source + discovery via topics and README | Repo public, 2 stars / 0 forks; last push 2026-10-03; homepage still /developers/ and topics/description NOT updated; ~1,000 lines of 1.9.0 changes uncommitted | Repo → About (gear icon) | description, homepage, topics | See "GitHub About" below (needs a `gambot-ai` admin; the CLI account used here has no access) |
| **Glama** | MCP server directory with quality scoring | Listed and indexed (page live, 200). Maintainer claim still to confirm | https://glama.ai/mcp/servers | claim the listing as maintainer; add `glama.json` if prompted | Claim and review the scan result; confirm description/tools |
| **Smithery** | Hosted MCP directory | `smithery.yaml` is in the repo; the directory URL redirects (308), so listing not confirmed | https://smithery.ai/new | GitHub repo + `smithery.yaml` | Sign in, deploy from the repo, confirm it lists |
| **PulseMCP** | MCP directory (ingests the official registry) | Not confirmed (page returned 403 to automated checks) | https://www.pulsemcp.com/submit | server name, repo URL | Check manually; it normally picks up registry entries after the registry is current |
| **mcp.so** | MCP directory | Listed: https://mcp.so/servers/gambot ("Verified Featured"); description is the old GitHub one | https://mcp.so (Submit) | repo URL, description | Submit manually |
| **Cursor Directory** | Community directory of Cursor MCP/rules | Not verified | https://cursor.directory (MCP section → submit) | name, description, install config | Submit manually |
| **Agent Skills** | Skill discovery (`npx skills add owner/repo`) | Skill is in the repo at `skills/gambot-whatsapp`; becomes installable once pushed to `main` | https://agentskills.io (spec) | `SKILL.md` with `name` + `description` | After push: run `npx skills add gambot-ai/gambot-mcp --skill gambot-whatsapp` in a scratch dir to verify |
| **MCPServers.org / GetMCPIndex / Skills.sh / Gemini CLI extension gallery** | Further directories named in the 2026-12 AI-agents strategy | **Not checked yet** (not in the 2026-10-29 pass either). First step for each: search for `gambot`; if listed, update the existing entry (never create a duplicate); if not, submit with the metadata below | each site's submit form | same metadata as below | Owner / human check, then submit or update |
| **Claude connectors / OpenAI ChatGPT apps** | First-party directories for remote MCP servers | Not submitted | See each vendor's current developer docs (the process changes; do not rely on a cached URL) | hosted `/mcp` URL, OAuth metadata, privacy policy, support contact, icon | Decide whether to apply; prerequisite: hosted `/mcp` + OAuth already exist |

## Metadata to use everywhere

- **Name**: Gambot — Official WhatsApp Business API
- **One-liner (≤100 chars)**: Official WhatsApp Business API MCP server for AI agents: messages, templates, webhooks, CRM.
- **Description**: Official WhatsApp Business (Cloud) API for AI agents via a Meta Business Solution Provider. MCP + REST API. Not WhatsApp Web / QR automation. Local `npx -y gambot-mcp` or hosted `https://mcp.gambot.co.il/mcp` (OAuth).
- **Homepage**: https://gambot.co.il/whatsapp-mcp/
- **Repository**: https://github.com/gambot-ai/gambot-mcp
- **Assets**: logo/icon square PNG (≥ 512×512) — *not in this repo yet; add `assets/icon.png` before submitting to directories that require one.*
- **Support contact**: info@gambot.co.il

## GitHub About (manual; needs `gambot-ai` admin)

```bash
gh repo edit gambot-ai/gambot-mcp \
  --description "Gambot — Official WhatsApp Business API for AI agents. MCP server + REST API + Agent Skill. Not WhatsApp Web automation." \
  --homepage "https://gambot.co.il/whatsapp-mcp/" \
  --add-topic official-whatsapp-api --add-topic whatsapp-cloud-api --add-topic whatsapp-webhooks \
  --add-topic whatsapp-templates --add-topic ai-agents --add-topic agent-skills \
  --add-topic claude-code --add-topic codex --add-topic gemini-cli --add-topic windsurf
```

Existing topics already set: ai-agent, chatgpt, claude, crm, cursor, mcp, mcp-server, model-context-protocol, whatsapp, whatsapp-api, whatsapp-business-api, whatsapp-mcp.

## Release checklist (every version)

1. `npm test` (builds, runs tests including the version-consistency test)
2. Bump `package.json`, `server.json` (two places), `src/server.ts` `SERVER_VERSION`, `plugin.json`
3. `npm publish --access public`
4. `git push` + tag `vX.Y.Z`
5. `mcp-publisher publish` (as the `gambot-ai` GitHub user)
6. Redeploy the hosted server (Azure) so `/mcp` and `/mcp/onboarding` match
7. Re-verify with: `curl "https://registry.modelcontextprotocol.io/v0/servers?search=gambot"` and `npm view gambot-mcp version`
