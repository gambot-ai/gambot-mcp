// Tests for the MCP agent-intelligence layer: structured error → agent guidance, and tool annotations.
// Run with `npm test` (builds first, then `node --test`). Requires Node 18+ (built-in test runner).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentError, inferAnnotations } from '../dist/server.js';
import { GambotApiError } from '../dist/client.js';
import { recordToolCall, recordEvent, metricsSnapshot, resetMetrics } from '../dist/metrics.js';

test('closed 24h window → action_required with template recommendation + forwarded data', () => {
  const err = new GambotApiError(
    409,
    'A free-form WhatsApp message cannot currently be sent.',
    'conversation_closed',
    'CONVERSATION_WINDOW_CLOSED',
    { canSendFreeText: false, canSendTemplate: true },
    { success: false, error: 'conversation_closed', code: 'CONVERSATION_WINDOW_CLOSED' }
  );
  const out = buildAgentError(err);
  assert.equal(out.status, 'action_required');
  assert.equal(out.code, 'CONVERSATION_WINDOW_CLOSED');
  assert.equal(out.recommendedAction.tool, 'gambot_send_template');
  assert.deepEqual(out.data, { canSendFreeText: false, canSendTemplate: true });
});

test('missing template variables → recommends fetching variables', () => {
  const err = new GambotApiError(502, 'params invalid', 'send_failed', 'MISSING_TEMPLATE_VARIABLES');
  const out = buildAgentError(err);
  assert.equal(out.status, 'action_required');
  assert.equal(out.recommendedAction.tool, 'gambot_get_template_variables');
});

test('rate limited → action_required, no aggressive retry, no tool', () => {
  const err = new GambotApiError(429, 'slow down', 'rate_limited', 'RATE_LIMITED');
  const out = buildAgentError(err);
  assert.equal(out.status, 'action_required');
  assert.equal(out.recommendedAction.tool, undefined);
  assert.match(String(out.recommendedAction.reason), /retry|loop|back off/i);
});

test('unknown error code → plain error (no recommendation)', () => {
  const err = new GambotApiError(500, 'boom', 'something_weird');
  const out = buildAgentError(err);
  assert.equal(out.status, 'error');
  assert.equal(out.code, 'SOMETHING_WEIRD');
  assert.equal(out.recommendedAction, undefined);
});

test('annotations: read tools are read-only/idempotent', () => {
  const a = inferAnnotations('gambot_list_contacts');
  assert.equal(a.readOnlyHint, true);
  assert.equal(a.idempotentHint, true);
  assert.equal(a.destructiveHint, false);
  assert.equal(a.openWorldHint, true);
});

test('annotations: delete/disable/issue tools are destructive', () => {
  assert.equal(inferAnnotations('gambot_delete_campaign').destructiveHint, true);
  assert.equal(inferAnnotations('gambot_disable_user').destructiveHint, true);
  assert.equal(inferAnnotations('gambot_issue_invoice').destructiveHint, true);
});

test('annotations: bulk update tools are destructive (mass mutation)', () => {
  assert.equal(inferAnnotations('gambot_bulk_update_contacts').destructiveHint, true);
  assert.equal(inferAnnotations('gambot_bulk_update_leads').destructiveHint, true);
  assert.equal(inferAnnotations('gambot_bulk_update_tags').destructiveHint, true);
  // read-side transaction tools stay read-only
  assert.equal(inferAnnotations('gambot_list_transactions').readOnlyHint, true);
  assert.equal(inferAnnotations('gambot_get_transaction').destructiveHint, false);
});

test('annotations: send tools are not read-only (external comms)', () => {
  const a = inferAnnotations('gambot_send_text');
  assert.equal(a.readOnlyHint, false);
  assert.equal(a.openWorldHint, true);
});

// ── Agent-first structured errors (Phase 11) ───────────────────────────────────────────────────
import { buildGenericAgentError, SERVER_VERSION } from '../dist/server.js';
import { TOOLS, PUBLIC_ONBOARDING_TOOLS } from '../dist/tools.js';
import { buildSetupReport } from '../dist/setup.js';
import { GambotClient } from '../dist/client.js';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

test('closed window → machine-actionable fields', () => {
  const err = new GambotApiError(409, 'closed', 'conversation_closed', 'CONVERSATION_WINDOW_CLOSED',
    { canSendFreeText: false, canSendTemplate: true, phone: '972501234567' });
  const out = buildAgentError(err);
  assert.equal(out.error_code, 'CONVERSATION_WINDOW_CLOSED');
  assert.equal(out.can_recover, true);
  assert.equal(out.required_tool, 'gambot_send_template');
  assert.equal(out.template_required, true);
  assert.equal(out.relevant_contact, '972501234567');
  assert.match(String(out.recommended_action), /gambot_send_template/);
});

test('auth error is human-only: can_recover=false, points to the golden-path tool', () => {
  const out = buildAgentError(new GambotApiError(401, 'no token', 'unauthorized', 'AUTHENTICATION_REQUIRED'));
  assert.equal(out.can_recover, false);
  assert.equal(out.required_tool, 'gambot_setup_whatsapp_integration');
  assert.equal(out.template_required, false);
  assert.equal(out.relevant_contact, null);
});

test('unknown error: fields present, not recoverable', () => {
  const out = buildAgentError(new GambotApiError(500, 'boom', 'weird'));
  assert.equal(out.can_recover, false);
  assert.equal(out.required_tool, null);
  assert.ok(out.recommended_action);
});

test('non-API errors get the same structured shape', () => {
  const out = buildGenericAgentError(new Error('fetch failed'));
  assert.equal(out.error_code, 'NETWORK_ERROR');
  assert.equal(out.can_recover, true);
  assert.equal(out.ok, false);
});

test('every recovery tool name points at a real tool', () => {
  const names = new Set(TOOLS.map((t) => t.name));
  for (const code of ['CONVERSATION_WINDOW_CLOSED', 'TEMPLATE_NOT_FOUND', 'MISSING_TEMPLATE_VARIABLES', 'ORGANIZATION_NOT_FOUND', 'AUTHENTICATION_REQUIRED', 'SEND_FAILED', 'CONTACT_NOT_FOUND']) {
    const t = buildAgentError(new GambotApiError(400, 'x', undefined, code)).required_tool;
    assert.ok(t === null || names.has(t), `${code} → ${t} is not a registered tool`);
  }
});

// ── Instagram / Messenger DMs ──────────────────────────────────────────────────────────────────
test('social DM tools hit the social endpoints (chatKey, not phone) and a closed DM window never points at templates', async () => {
  const calls = [];
  const c = new GambotClient({ token: 'gmbt_x' });
  c.get = async (path, q) => { calls.push(['GET', path, q]); return {}; };
  c.post = async (path, b) => { calls.push(['POST', path, b]); return {}; };
  const tool = (n) => TOOLS.find((t) => t.name === n);
  await tool('gambot_list_social_conversations').run(c, { platform: 'instagram' });
  await tool('gambot_get_social_messages').run(c, { chatKey: 'ms_ig_123' });
  await tool('gambot_send_social_message').run(c, { chatKey: 'ms_ig_123', text: 'hi' });
  assert.deepEqual(calls.map((x) => x[0] + ' ' + x[1]), ['GET /social/conversations', 'GET /social/conversations/ms_ig_123/messages', 'POST /social/messages/send-text']);
  assert.deepEqual(calls[2][2], { chatKey: 'ms_ig_123', text: 'hi' });
  assert.equal(inferAnnotations('gambot_send_social_message').readOnlyHint, false);

  const out = buildAgentError(new GambotApiError(409, 'closed', 'social_window_closed', 'SOCIAL_WINDOW_CLOSED', { windowOpen: false }));
  assert.equal(out.error_code, 'SOCIAL_WINDOW_CLOSED');
  assert.notEqual(out.required_tool, 'gambot_send_template');
  assert.doesNotMatch(String(out.recommended_action), /gambot_send_template/);
});

// ── Meta Ads / Facebook Lead Ads analytics ─────────────────────────────────────────────────────
test('Meta Ads tools are read-only GETs on /ads/*, and a missing / expired Facebook connection is a human-only error', async () => {
  const calls = [];
  const c = new GambotClient({ token: 'gmbt_x' });
  c.get = async (path, q) => { calls.push(['GET', path, q]); return {}; };
  const tool = (n) => TOOLS.find((t) => t.name === n);
  await tool('gambot_list_meta_ad_accounts').run(c, { connectionId: 'conn_fb1' });
  await tool('gambot_list_meta_campaigns').run(c, { days: 7, status: 'active' });
  await tool('gambot_get_meta_ad_insights').run(c, { level: 'ad', daily: true, breakdown: 'publisher_platform' });
  await tool('gambot_get_ads_roi').run(c, { days: 30 });
  assert.deepEqual(calls.map((x) => x[0] + ' ' + x[1]), ['GET /ads/meta/accounts', 'GET /ads/meta/campaigns', 'GET /ads/meta/insights', 'GET /ads/roi']);
  assert.equal(calls[0][2].connectionId, 'conn_fb1');
  assert.equal(calls[2][2].breakdown, 'publisher_platform');
  for (const n of ['gambot_list_meta_ad_accounts', 'gambot_list_meta_campaigns', 'gambot_get_meta_ad_insights', 'gambot_get_ads_roi']) {
    assert.equal(inferAnnotations(n).readOnlyHint, true, `${n} must be read-only`);
  }
  for (const code of ['NO_FACEBOOK_CONNECTION', 'NO_AD_ACCOUNTS', 'FACEBOOK_REAUTH_REQUIRED', 'ADS_NOT_AUTHORIZED']) {
    const out = buildAgentError(new GambotApiError(409, 'x', 'x', code));
    assert.equal(out.error_code, code);
    assert.equal(out.can_recover, false, `${code} can only be fixed by a person`);
  }
  assert.equal(buildAgentError(new GambotApiError(429, 'x', 'meta_rate_limited', 'META_RATE_LIMITED')).error_code, 'META_RATE_LIMITED');
});

// ── Golden path (Phase 12) ─────────────────────────────────────────────────────────────────────
test('golden-path tool is registered in the full AND the token-less tool sets', () => {
  assert.ok(TOOLS.some((t) => t.name === 'gambot_setup_whatsapp_integration'));
  assert.ok(PUBLIC_ONBOARDING_TOOLS.some((t) => t.name === 'gambot_setup_whatsapp_integration'));
  assert.ok(TOOLS.some((t) => t.name === 'gambot_get_message_status'));
  assert.ok(PUBLIC_ONBOARDING_TOOLS.every((t) => t && t.name), 'no undefined entries in the public tool set');
});

function fakeClient(token, routes) {
  const c = new GambotClient({ token });
  c.get = async (path) => {
    if (!(path in routes)) throw new GambotApiError(404, 'nf', 'not_found', 'RESOURCE_NOT_FOUND');
    const r = routes[path];
    if (r instanceof Error) throw r;
    return r;
  };
  return c;
}

test('setup: no token, no org → asks agent to create account', async () => {
  const r = await buildSetupReport(fakeClient('', {}), {});
  assert.equal(r.state, 'no_account_known');
  assert.equal(r.next_action.tool, 'gambot_create_trial_account');
});

test('setup: account created, WhatsApp not connected → HUMAN step with the connect URL', async () => {
  const c = fakeClient('', { '/onboarding/status': { success: true, data: { accountCreated: true, wabaConnected: false, status: 'account_created', wabaConnectUrl: 'https://x/complete-waba/acme' } } });
  const r = await buildSetupReport(c, { organization: 'acme' });
  assert.equal(r.state, 'awaiting_whatsapp_connection');
  assert.equal(r.next_action.actor, 'human');
  assert.equal(r.next_action.url, 'https://x/complete-waba/acme');
});

test('setup: connected but no token → human fetches the token (never asks for it in chat)', async () => {
  const c = fakeClient('', { '/onboarding/status': { data: { accountCreated: true, wabaConnected: true, status: 'connected' } } });
  const r = await buildSetupReport(c, { organization: 'acme' });
  assert.equal(r.state, 'whatsapp_connected_needs_token');
  assert.equal(r.next_action.actor, 'human');
  assert.match(r.next_action.instructions, /Never paste the token into the chat/);
});

test('setup: token + numbers + approved template → ready to send first message', async () => {
  const c = fakeClient('gmbt_x', {
    '/numbers': { data: { count: 1, items: [{ phoneNumberId: '1', displayNumber: '+1', isPrimary: true, status: 'CONNECTED' }] } },
    '/templates': { data: [{ id: 't1', name: 'hello_0626', language: 'en', status: 'APPROVED' }] },
    '/webhooks/forward': { data: { enabled: false } },
  });
  const r = await buildSetupReport(c, {});
  assert.equal(r.state, 'ready_to_send_first_message');
  assert.equal(r.next_action.tool, 'gambot_check_window');
});

test('setup: token but zero templates → create a template', async () => {
  const c = fakeClient('gmbt_x', {
    '/numbers': { data: { items: [{ phoneNumberId: '1' }] } },
    '/templates': { data: [] },
    '/webhooks/forward': { data: { enabled: true } },
  });
  const r = await buildSetupReport(c, {});
  assert.equal(r.state, 'ready_needs_template');
  assert.equal(r.next_action.tool, 'gambot_create_template');
});

test('setup: rejected token → invalid_token (human)', async () => {
  const c = fakeClient('gmbt_bad', { '/numbers': new GambotApiError(401, 'no', 'unauthorized', 'AUTHENTICATION_REQUIRED') });
  const r = await buildSetupReport(c, {});
  assert.equal(r.state, 'invalid_token');
  assert.equal(r.next_action.actor, 'human');
});

// ── Metadata consistency ───────────────────────────────────────────────────────────────────────
test('version is consistent across package.json, server.json and SERVER_VERSION', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const srv = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, SERVER_VERSION);
  assert.equal(srv.version, SERVER_VERSION);
  assert.equal(srv.packages[0].version, SERVER_VERSION);
  assert.ok(srv.description.length <= 100, 'MCP Registry description limit is 100 chars');
});

test('skill: SKILL.md frontmatter is spec-compliant and name matches its directory', () => {
  const md = readFileSync(new URL('../skills/gambot-whatsapp/SKILL.md', import.meta.url), 'utf8');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)?.[1] ?? '';
  const name = /^name:\s*(.+)$/m.exec(fm)?.[1].trim();
  const desc = /^description:\s*(.+)$/m.exec(fm)?.[1].trim() ?? '';
  assert.equal(name, 'gambot-whatsapp');
  assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(name.length <= 64);
  assert.ok(desc.length > 40 && desc.length <= 1024, `description length ${desc.length}`);
  for (const ref of ['authentication', 'onboarding', 'mcp', 'rest-api', 'messages', 'templates', 'webhooks', 'errors', 'examples']) {
    assert.ok(md.includes(`references/${ref}.md`), `SKILL.md should link references/${ref}.md`);
    readFileSync(new URL(`../skills/gambot-whatsapp/references/${ref}.md`, import.meta.url), 'utf8');
  }
});

// ── Customers (לקוחות) ─────────────────────────────────────────────────────────────────────────
const CUSTOMER_TOOLS = [
  'gambot_list_customers', 'gambot_get_customer', 'gambot_get_customer_overview', 'gambot_create_customer',
  'gambot_update_customer', 'gambot_delete_customer', 'gambot_list_customer_contacts', 'gambot_link_customer_contact',
  'gambot_unlink_customer_contact', 'gambot_convert_contact_to_customer', 'gambot_convert_lead_to_customer',
];

// A client that records the single call a tool makes: { method, path, query | body }.
function recordingClient() {
  const calls = [];
  const c = new GambotClient({ token: 'gmbt_x' });
  c.get = async (path, query) => (calls.push({ method: 'GET', path, query }), { success: true });
  c.post = async (path, body) => (calls.push({ method: 'POST', path, body }), { success: true });
  c.patch = async (path, body) => (calls.push({ method: 'PATCH', path, body }), { success: true });
  c.del = async (path) => (calls.push({ method: 'DELETE', path }), { success: true });
  return { c, calls };
}
const tool = (name) => TOOLS.find((t) => t.name === name);

test('customers: every tool is registered once, with a description and an input schema', () => {
  for (const n of CUSTOMER_TOOLS) {
    const matches = TOOLS.filter((t) => t.name === n);
    assert.equal(matches.length, 1, `${n} must be registered exactly once`);
    assert.ok(matches[0].description.length > 40, `${n} needs a real description`);
    assert.equal(typeof matches[0].inputSchema, 'object');
  }
});

test('customers: annotations - list/get are read-only, delete is destructive, writes/convert are neither', () => {
  for (const n of ['gambot_list_customers', 'gambot_get_customer', 'gambot_get_customer_overview', 'gambot_list_customer_contacts']) {
    assert.equal(inferAnnotations(n).readOnlyHint, true, n);
    assert.equal(inferAnnotations(n).destructiveHint, false, n);
  }
  assert.equal(inferAnnotations('gambot_delete_customer').destructiveHint, true);
  for (const n of ['gambot_create_customer', 'gambot_update_customer', 'gambot_link_customer_contact', 'gambot_unlink_customer_contact', 'gambot_convert_contact_to_customer', 'gambot_convert_lead_to_customer']) {
    assert.equal(inferAnnotations(n).readOnlyHint, false, n);
    assert.equal(inferAnnotations(n).destructiveHint, false, n);
  }
});

test('customers: duplicate error recovers via gambot_get_customer (a real tool) and forwards the existing customer', () => {
  const err = new GambotApiError(409, 'exists', 'duplicate_customer', 'DUPLICATE_CUSTOMER',
    { customerId: 'c1', duplicateField: 'taxId', customer: { id: 'c1', name: 'Acme' } });
  const out = buildAgentError(err);
  assert.equal(out.status, 'action_required');
  assert.equal(out.required_tool, 'gambot_get_customer');
  assert.ok(TOOLS.some((t) => t.name === out.required_tool));
  assert.equal(out.can_recover, true);
  assert.equal(out.data.customerId, 'c1');
  assert.match(String(out.recommended_action), /allowDuplicate/);
});

test('customers: list / get / overview / contacts hit the right GET routes', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_list_customers').run(c, { search: 'acme', status: 'active', type: 'company', limit: 10, offset: 20 });
  await tool('gambot_get_customer').run(c, { customerId: 'c 1' });
  await tool('gambot_get_customer_overview').run(c, { customerId: 'c1' });
  await tool('gambot_list_customer_contacts').run(c, { customerId: 'c1' });
  assert.deepEqual(calls[0], { method: 'GET', path: '/customers', query: { search: 'acme', status: 'active', type: 'company', limit: 10, offset: 20 } });
  assert.deepEqual(calls.slice(1).map((x) => [x.method, x.path]), [
    ['GET', '/customers/c%201'], ['GET', '/customers/c1/overview'], ['GET', '/customers/c1/contacts'],
  ]);
});

test('customers: create posts the fields as-is, update PATCHes without customerId in the body, delete uses DELETE', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_create_customer').run(c, { name: 'Acme', taxId: '514000000', allowDuplicate: true });
  await tool('gambot_update_customer').run(c, { customerId: 'c1', status: 'inactive', allowDuplicate: false });
  await tool('gambot_delete_customer').run(c, { customerId: 'c1' });
  assert.deepEqual(calls[0], { method: 'POST', path: '/customers', body: { name: 'Acme', taxId: '514000000', allowDuplicate: true } });
  assert.deepEqual(calls[1], { method: 'PATCH', path: '/customers/c1', body: { status: 'inactive', allowDuplicate: false } });
  assert.deepEqual(calls[2], { method: 'DELETE', path: '/customers/c1' });
});

test('customers: link / unlink / convert-contact / convert-lead hit the right routes', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_link_customer_contact').run(c, { customerId: 'c1', phone: '972501234567', makePrimary: true });
  await tool('gambot_unlink_customer_contact').run(c, { customerId: 'c1', phone: '+972501234567' });
  await tool('gambot_convert_contact_to_customer').run(c, { phone: '972501234567', type: 'private', customerPhone: '035551234' });
  await tool('gambot_convert_lead_to_customer').run(c, { leadId: 'L1', name: 'Acme' });
  assert.deepEqual(calls[0], { method: 'POST', path: '/customers/c1/contacts', body: { phone: '972501234567', makePrimary: true, phoneCountry: undefined } });
  assert.deepEqual(calls[1], { method: 'DELETE', path: '/customers/c1/contacts/972501234567' });
  assert.deepEqual(calls[2], { method: 'POST', path: '/customers/convert-contact', body: { phone: '972501234567', type: 'private', customerPhone: '035551234' } });
  assert.deepEqual(calls[3], { method: 'POST', path: '/customers/convert-lead', body: { leadId: 'L1', name: 'Acme' } });
});

test('customers: the server instructions teach the customer flow', () => {
  const src = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.match(src, /CUSTOMERS \(/);
  assert.match(src, /DUPLICATE_CUSTOMER/);
});

// ── Customers: everything else a customer has (notes, tasks, records, settings, summary, linked items, import, files) ──
const CUSTOMER_EXTRA_TOOLS = [
  'gambot_get_customers_summary', 'gambot_get_customer_settings', 'gambot_update_customer_settings', 'gambot_add_customer_note',
  'gambot_create_customer_task', 'gambot_link_customer_record', 'gambot_unlink_customer_record', 'gambot_get_customer_linked_items',
  'gambot_import_customers', 'gambot_list_customer_files', 'gambot_upload_customer_file', 'gambot_create_customer_folder',
  'gambot_update_customer_folder', 'gambot_delete_customer_folder', 'gambot_move_customer_files', 'gambot_delete_customer_files',
];

test('customers (extra): every tool is registered once, with a description and an input schema', () => {
  for (const n of CUSTOMER_EXTRA_TOOLS) {
    const matches = TOOLS.filter((t) => t.name === n);
    assert.equal(matches.length, 1, `${n} must be registered exactly once`);
    assert.ok(matches[0].description.length > 40, `${n} needs a real description`);
    assert.equal(typeof matches[0].inputSchema, 'object');
  }
});

test('customers (extra): annotations - reads are read-only, file/folder deletes are destructive, the rest are plain writes', () => {
  for (const n of ['gambot_get_customers_summary', 'gambot_get_customer_settings', 'gambot_get_customer_linked_items', 'gambot_list_customer_files']) {
    assert.equal(inferAnnotations(n).readOnlyHint, true, n);
    assert.equal(inferAnnotations(n).destructiveHint, false, n);
  }
  for (const n of ['gambot_delete_customer_folder', 'gambot_delete_customer_files']) {
    assert.equal(inferAnnotations(n).destructiveHint, true, n);
    assert.equal(inferAnnotations(n).readOnlyHint, false, n);
  }
  for (const n of ['gambot_update_customer_settings', 'gambot_add_customer_note', 'gambot_create_customer_task', 'gambot_link_customer_record', 'gambot_unlink_customer_record',
    'gambot_import_customers', 'gambot_upload_customer_file', 'gambot_create_customer_folder', 'gambot_update_customer_folder', 'gambot_move_customer_files']) {
    assert.equal(inferAnnotations(n).readOnlyHint, false, n);
    assert.equal(inferAnnotations(n).destructiveHint, false, n);
  }
});

test('customers (extra): list forwards the new filters only when given, and a custom status is allowed', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_list_customers').run(c, { tag: 'vip', ownerId: 'u1', city: 'Haifa', industry: 'soft', status: 'st_lead' });
  assert.deepEqual(calls[0], { method: 'GET', path: '/customers', query: { search: undefined, status: 'st_lead', type: undefined, limit: undefined, offset: undefined, tag: 'vip', ownerId: 'u1', city: 'Haifa', industry: 'soft' } });
  assert.doesNotThrow(() => z.object(tool('gambot_create_customer').inputSchema).parse({ name: 'Acme', status: 'st_lead' }));
  assert.doesNotThrow(() => z.object(tool('gambot_update_customer').inputSchema).parse({ customerId: 'c1', status: 'inactive' }));
});

test('customers (extra): summary / settings / linked items / files read routes', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_get_customers_summary').run(c, {});
  await tool('gambot_get_customer_settings').run(c, {});
  await tool('gambot_get_customer_linked_items').run(c, { customerId: 'c1', section: 'meetings', limit: 5 });
  await tool('gambot_list_customer_files').run(c, { customerId: 'c 1', include: 'contacts,chat', limit: 50 });
  assert.deepEqual(calls[0], { method: 'GET', path: '/customers/summary', query: undefined });
  assert.deepEqual(calls[1], { method: 'GET', path: '/customers/settings', query: undefined });
  assert.deepEqual(calls[2], { method: 'GET', path: '/customers/c1/linked-items', query: { section: 'meetings', limit: 5 } });
  assert.deepEqual(calls[3], { method: 'GET', path: '/customers/c%201/media', query: { include: 'contacts,chat', limit: 50 } });
});

test('customers (extra): settings PATCH, note, task and record link / unlink routes', async () => {
  const { c, calls } = recordingClient();
  const statuses = [{ id: 'active', name: 'פעיל' }, { id: 'inactive', name: 'לא פעיל', isInactive: true }];
  await tool('gambot_update_customer_settings').run(c, { statuses, autoCreateOnWon: false });
  await tool('gambot_add_customer_note').run(c, { customerId: 'c1', note: 'called' });
  await tool('gambot_create_customer_task').run(c, { customerId: 'c1', title: 'Call back', dueDate: '2026-12-25T09:00:00Z' });
  await tool('gambot_link_customer_record').run(c, { customerId: 'c1', recordType: 'invoice', recordId: 'I1' });
  await tool('gambot_unlink_customer_record').run(c, { customerId: 'c1', recordType: 'lead', recordId: 'L 1' });
  assert.deepEqual(calls[0], { method: 'PATCH', path: '/customers/settings', body: { statuses, autoCreateOnWon: false } });
  assert.deepEqual(calls[1], { method: 'POST', path: '/customers/c1/notes', body: { note: 'called' } });
  assert.deepEqual(calls[2], { method: 'POST', path: '/customers/c1/tasks', body: { title: 'Call back', dueDate: '2026-12-25T09:00:00Z' } });
  assert.deepEqual(calls[3], { method: 'POST', path: '/customers/c1/records', body: { recordType: 'invoice', recordId: 'I1' } });
  assert.deepEqual(calls[4], { method: 'DELETE', path: '/customers/c1/records/lead/L%201' });
});

test('customers (extra): import posts the rows, upload / folders / move / delete files hit the media routes', async () => {
  const { c, calls } = recordingClient();
  const rows = [{ name: 'Acme', taxId: '514000000', tags: ['vip'] }];
  await tool('gambot_import_customers').run(c, { rows, duplicateStrategy: 'update' });
  await tool('gambot_upload_customer_file').run(c, { customerId: 'c1', url: 'https://example.com/a.pdf', fileName: 'a.pdf', folderId: 'f1' });
  await tool('gambot_create_customer_folder').run(c, { customerId: 'c1', name: 'Contracts' });
  await tool('gambot_update_customer_folder').run(c, { customerId: 'c1', folderId: 'f1', name: 'Signed' });
  await tool('gambot_move_customer_files').run(c, { customerId: 'c1', folderId: '', fileIds: ['a', 'b'] });
  await tool('gambot_delete_customer_files').run(c, { customerId: 'c1', fileIds: ['a'] });
  assert.deepEqual(calls[0], { method: 'POST', path: '/customers/import', body: { rows, duplicateStrategy: 'update' } });
  assert.deepEqual(calls[1], { method: 'POST', path: '/customers/c1/media', body: { url: 'https://example.com/a.pdf', fileName: 'a.pdf', folderId: 'f1' } });
  assert.deepEqual(calls[2], { method: 'POST', path: '/customers/c1/media/folders', body: { name: 'Contracts', color: undefined } });
  assert.deepEqual(calls[3], { method: 'PATCH', path: '/customers/c1/media/folders/f1', body: { name: 'Signed', color: undefined } });
  assert.deepEqual(calls[4], { method: 'POST', path: '/customers/c1/media/move', body: { folderId: '', fileIds: ['a', 'b'], items: undefined } });
  assert.deepEqual(calls[5], { method: 'POST', path: '/customers/c1/media/delete', body: { fileIds: ['a'] } });
});

test('customers (extra): deleting a folder forwards keepFiles; an upload without content is refused before any request', async () => {
  const calls = [];
  const c = new GambotClient({ token: 'gmbt_x' });
  c.del = async (path, query) => (calls.push({ method: 'DELETE', path, query }), { success: true });
  c.post = async () => { throw new Error('must not be called'); };
  await tool('gambot_delete_customer_folder').run(c, { customerId: 'c1', folderId: 'f1', keepFiles: true });
  assert.deepEqual(calls[0], { method: 'DELETE', path: '/customers/c1/media/folders/f1', query: { keepFiles: true } });
  await assert.rejects(() => tool('gambot_upload_customer_file').run(c, { customerId: 'c1', fileName: 'x.pdf' }), /url, contentBase64, text/);
});

test('customers (extra): import rows keep name required and accept tags as an array', () => {
  const schema = z.object(tool('gambot_import_customers').inputSchema);
  assert.doesNotThrow(() => schema.parse({ rows: [{ name: 'Acme', tags: ['a', 'b'], contactPhone: '972501234567', customFields: { region: 'north' } }] }));
  assert.throws(() => schema.parse({ rows: [{ taxId: '514000000' }] }));
  assert.throws(() => schema.parse({ rows: [] }));
});

test('customers (extra): STATUS_IN_USE and FOLDER_NOT_EMPTY recover via real tools', () => {
  const inUse = buildAgentError(new GambotApiError(409, 'in use', 'status_in_use', 'STATUS_IN_USE', { statusesInUse: [{ id: 'st_1', customers: 3 }] }));
  assert.equal(inUse.status, 'action_required');
  assert.ok(TOOLS.some((t) => t.name === inUse.required_tool), 'recovery tool must exist');
  assert.equal(inUse.data.statusesInUse[0].customers, 3);
  const notEmpty = buildAgentError(new GambotApiError(409, 'not empty', 'folder_not_empty', 'FOLDER_NOT_EMPTY'));
  assert.equal(notEmpty.required_tool, 'gambot_list_customer_files');
  assert.match(String(notEmpty.recommended_action), /keepFiles/);
  const src = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.match(src, /gambot_import_customers/);
  assert.match(src, /gambot_get_customer_settings/);
});


// ---- AI agent lifecycle: take a chat back / hand it to nobody, and the knowledge the agent must carry ----
test('assign owner: gambot_ai goes to POST /contacts/{phone}/owner', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_assign_contact_owner').run(c, { phone: '972501234567', owner: 'gambot_ai' });
  assert.deepEqual(calls[0], { method: 'POST', path: '/contacts/972501234567/owner', body: { owner: 'gambot_ai' } });
});

test('assign owner: an older server (bare 404, no API error slug) falls back to PATCH ownerId; "unassigned" has no fallback', async () => {
  const calls = [];
  const c = new GambotClient({ token: 'gmbt_x' });
  c.post = async () => { throw new GambotApiError(404, 'No HTTP resource was found'); };
  c.patch = async (path, body) => (calls.push({ method: 'PATCH', path, body }), { success: true });
  await tool('gambot_assign_contact_owner').run(c, { phone: '972501234567', owner: 'gambot_ai' });
  assert.deepEqual(calls[0], { method: 'PATCH', path: '/contacts/972501234567', body: { ownerId: '4Y1MxCp8x1UkYc1y1dkRkKzQiflK', ownerName: 'Gambot AI' } });
  await assert.rejects(() => tool('gambot_assign_contact_owner').run(c, { phone: '972501234567', owner: 'unassigned' }), /No HTTP resource/);
  assert.equal(calls.length, 1);
});

test('assign owner: a real "contact not found" from the API is passed on, never retried through PATCH', async () => {
  const calls = [];
  const c = new GambotClient({ token: 'gmbt_x' });
  c.post = async () => { throw new GambotApiError(404, 'Contact not found', 'not_found', 'NOT_FOUND'); };
  c.patch = async (path, body) => (calls.push({ path, body }), { success: true });
  await assert.rejects(() => tool('gambot_assign_contact_owner').run(c, { phone: '972501234567', owner: 'gambot_ai' }), /Contact not found/);
  assert.equal(calls.length, 0);
});

test('AI agent knowledge: instructions + docs carry on/off, human takeover, hand-off, take-back, personal tag, nudges', () => {
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  for (const needle of [
    'HOW THE AI AGENT STARTS, STOPS AND COMES BACK',
    'ביטול בוט AI בהתערבות אנושית',
    'gambot_assign_contact_owner',
    'אישי - לא עסקי',
    'ignorePersonalChats',
    'stopOnBot',
    'WHAT GAMBOT SENDS BY ITSELF AFTER SIGNUP',
  ]) assert.ok(server.includes(needle), `server instructions must mention: ${needle}`);
  const doc = readFileSync(new URL('../skills/gambot-whatsapp/references/ai-agent.md', import.meta.url), 'utf8');
  for (const needle of ['gambot_set_bot_status', 'unassigned', 'completion', 'Personal - Not Business']) assert.ok(doc.includes(needle), `ai-agent.md must mention: ${needle}`);
  assert.ok(tool('gambot_update_contact_tags').description.includes('אישי - לא עסקי'));
  assert.ok(tool('gambot_set_bot_status').description.includes('GAMBOT AI AGENT'));
});

test('AI agent defaults + every tab are documented: website, test exemption, hand-off defaults, automatic actions, catalog, calendar, apis, scan sources, system data, questionnaire, media, follow-up', () => {
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  for (const needle of [
    'WHAT A NEW ACCOUNT\'S AGENT ALREADY HAS',
    'personalChatsTestNumbers', 'round_robin', 'triggeredActions', 'answerPricingQuestions', 'enableSchedulingFeatures', 'gambot_list_connections',
    'aiHttpTools', 'scrapeSources', 'dbAccessTables', 'questionnaireQuestions', 'enableMediaProcessing', 'מעקב אחרי לקוחות', 'whatsAppReminderMaxPerSession', 'extraWhatsAppReminders', 'CUSTOMER MEETING REMINDERS',
  ]) assert.ok(server.includes(needle), `server instructions must mention: ${needle}`);
  const doc = readFileSync(new URL('../skills/gambot-whatsapp/references/ai-agent.md', import.meta.url), 'utf8');
  for (const needle of [
    'The website given when the account is created', 'personalChatsTestNumbers', 'transferOwnership', 'triggeredActions', 'answerPricingQuestions',
    'Connect the agent to the calendar', 'gambot_list_connections', 'aiHttpTools', 'scrapeSources', 'dbAccessTables', 'questionnaireQuestions',
    'mediaTypeHandling', 'enableProActive', 'whatsAppReminderMaxPerSession', 'מעקב אחרי לקוחות', 'extraWhatsAppReminders', 'More than one reminder',
  ]) assert.ok(doc.includes(needle), `ai-agent.md must mention: ${needle}`);
  const update = tool('gambot_update_ai_action').description;
  for (const needle of ['triggeredActions', 'aiHttpTools', 'scrapeSources', 'dbAccessTables', 'enableMediaProcessing', 'proActiveSteps', 'connectionId', 'extraWhatsAppReminders', 'MEETING REMINDERS']) assert.ok(update.includes(needle), `gambot_update_ai_action must mention: ${needle}`);
  // creating an account: the website is the thing everything is built from
  const tools = readFileSync(new URL('../src/tools.ts', import.meta.url), 'utf8');
  assert.ok(tools.includes("NEVER a page of the platform / agent product you yourself run on"), 'companyUrl hint must forbid platform pages');
  assert.ok(server.includes('NEVER a page of the platform / agent product you yourself run on'), 'server instructions must forbid platform pages as the website');
  const onboarding = readFileSync(new URL('../skills/gambot-whatsapp/references/onboarding.md', import.meta.url), 'utf8');
  assert.ok(onboarding.includes('muse.ai') && onboarding.includes('reply with his website address'));
});

test('never switch a bot off on its own: refused without confirmedByUser, on / confirmed calls go through, docs say so', async () => {
  const posts = [];
  const c = { post: async (path, body) => { posts.push([path, body]); return { success: true }; } };
  const t = tool('gambot_set_bot_status');
  await assert.rejects(() => Promise.resolve().then(() => t.run(c, { botId: 'AI1', status: 'inactive', includePackage: false })), /Refused/);
  await assert.rejects(() => Promise.resolve().then(() => t.run(c, { botId: 'AI1', status: 'inactive', confirmedByUser: false })), /Refused/);
  assert.equal(posts.length, 0, 'a refused call must not reach the server');
  await t.run(c, { botId: 'AI1', status: 'active', includePackage: false });
  await t.run(c, { botId: 'AI1', status: 'inactive', confirmedByUser: true });
  assert.deepEqual(posts.map((p) => p[1].status), ['active', 'inactive']);
  assert.equal('confirmedByUser' in posts[1][1], false, 'the flag is a client-side guard, not sent to the API');
  assert.ok(t.inputSchema.confirmedByUser, 'confirmedByUser must be in the tool schema');
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.ok(server.includes('NEVER SWITCH A BOT OFF ON YOUR OWN'));
  assert.ok(!/switch the other OFF: gambot_set_bot_status/.test(server), 'instructions must not tell agents to switch the other bot off themselves');
  assert.ok(t.description.includes('NEVER SWITCH A BOT OFF'));
  assert.ok(tool('gambot_update_ai_action').description.includes('EDITING NEVER NEEDS THE BOT SWITCHED OFF'));
  assert.ok(tool('gambot_update_bot').description.includes('STATUS IS PART OF THE REPLACED OBJECT'));
  const doc = readFileSync(new URL('../skills/gambot-whatsapp/references/ai-agent.md', import.meta.url), 'utf8');
  assert.ok(doc.includes('Never switch the agent') && doc.includes('confirmedByUser'));
});

test('double replies: agents can tell Gambot-built bots apart and are told to switch one off', () => {
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  for (const needle of ['NEVER LET TWO BOTS ANSWER THE SAME CUSTOMER', 'builtBy', 'AI_OVERLAP', 'gambot_default', 'status="inactive"']) {
    assert.ok(server.includes(needle), `server instructions must mention: ${needle}`);
  }
  for (const name of ['gambot_list_bots', 'gambot_set_bot_status', 'gambot_create_keyword_autoreply', 'gambot_deploy_bot_package']) {
    const d = tool(name).description;
    assert.ok(d.includes('builtBy') || d.includes('AI_OVERLAP'), `${name} description must explain builtBy / AI_OVERLAP`);
  }
  const doc = readFileSync(new URL('../skills/gambot-whatsapp/references/ai-agent.md', import.meta.url), 'utf8');
  for (const needle of ['builtBy', 'AI_OVERLAP', 'gambot_website_menu']) assert.ok(doc.includes(needle), `ai-agent.md must mention: ${needle}`);
});

test('tools.ts has no double-encoded (mojibake) text', () => {
  const src = readFileSync(new URL('../src/tools.ts', import.meta.url), 'utf8');
  assert.equal((src.match(/[\u00C3\u00D7\u00E2][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013-\u203A\u20AC\u2122]/g) || []).length, 0);
});

test('metrics: per-tool calls, errors, latency and error codes are counted; events are counted; no payload is kept', () => {
  resetMetrics();
  recordToolCall('gambot_send_text', true, 100);
  recordToolCall('gambot_send_text', false, 300, 'RATE_LIMITED');
  recordToolCall('gambot_list_contacts', true, 20);
  recordEvent('onboarding_initialize');
  recordEvent('onboarding_initialize');
  const snap = metricsSnapshot();
  assert.equal(snap.totals.calls, 3);
  assert.equal(snap.totals.errors, 1);
  assert.deepEqual(snap.events, { onboarding_initialize: 2 });
  const send = snap.tools.find((t) => t.tool === 'gambot_send_text');
  assert.equal(send.calls, 2);
  assert.equal(send.errors, 1);
  assert.equal(send.avgMs, 200);
  assert.equal(send.maxMs, 300);
  assert.deepEqual(send.errorCodes, { RATE_LIMITED: 1 });
  assert.equal(snap.tools[0].tool, 'gambot_send_text', 'busiest tool first');
  resetMetrics();
});

test('server.json lists the hosted remote MCP + onboarding endpoints (registry listing shows them) and keeps the stdio package', () => {
  const sj = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'));
  const urls = (sj.remotes || []).map((r) => r.url);
  assert.ok(urls.includes('https://mcp.gambot.co.il/mcp'));
  assert.ok(urls.includes('https://mcp.gambot.co.il/mcp/onboarding'));
  for (const r of sj.remotes) assert.equal(r.type, 'streamable-http');
  assert.equal(sj.packages[0].identifier, 'gambot-mcp', 'the stdio npm package stays');
  assert.ok(sj.description.length <= 100, 'registry limit: description <= 100 chars');
});
// ── Quote settings: the document settings + the "sent" automations (defaults in every organization) ──
test('quote settings: both tools are registered once; the get is read-only, the update is a plain write', () => {
  for (const n of ['gambot_get_quote_settings', 'gambot_update_quote_settings']) {
    const matches = TOOLS.filter((t) => t.name === n);
    assert.equal(matches.length, 1, `${n} must be registered exactly once`);
    assert.ok(matches[0].description.length > 200, `${n} needs a real description`);
  }
  assert.equal(inferAnnotations('gambot_get_quote_settings').readOnlyHint, true);
  assert.equal(inferAnnotations('gambot_update_quote_settings').readOnlyHint, false);
  assert.equal(inferAnnotations('gambot_update_quote_settings').destructiveHint, false);
});

test('quote settings: the descriptions teach the defaults, the salesperson section, the logo rule and what is not editable', () => {
  const get = tool('gambot_get_quote_settings').description;
  const upd = tool('gambot_update_quote_settings').description;
  assert.match(get, /automation/);
  assert.match(get, /DEFAULT ON in every organization/);
  assert.match(get, /quote sent/);
  assert.match(upd, /DEFAULT ON in every organization/);
  assert.match(upd, /stageMoveLead/);
  assert.match(upd, /salesperson/);
  assert.match(upd, /https:\/\//);
  assert.match(upd, /NOT editable here/);
  const src = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.match(src, /QUOTE SETTINGS/);
  assert.match(src, /DEFAULTS IN EVERY ORGANIZATION/);
});

test('quote settings: GET and PATCH routes (includeLogo only when asked; the body is sent as given)', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_get_quote_settings').run(c, {});
  await tool('gambot_get_quote_settings').run(c, { includeLogo: true });
  const patch = {
    companyName: 'חברה בע"מ', logo: 'https://example.com/logo.png',
    sections: { salesperson: { enabled: true, showByDefault: true } },
    autoMarkSentOnSend: true, stageMoveLead: { sent: { enabled: true, stageId: 'quote_sent' } },
  };
  await tool('gambot_update_quote_settings').run(c, patch);
  assert.deepEqual(calls[0], { method: 'GET', path: '/quotes/settings', query: { includeLogo: undefined } });
  assert.deepEqual(calls[1], { method: 'GET', path: '/quotes/settings', query: { includeLogo: 'true' } });
  assert.deepEqual(calls[2], { method: 'PATCH', path: '/quotes/settings', body: patch });
});

test('quote settings: the update schema accepts the documented shapes and rejects typos', () => {
  const schema = z.object(tool('gambot_update_quote_settings').inputSchema);
  assert.doesNotThrow(() => schema.parse({
    companyName: 'חברה בע"מ', taxId: '515000000', logo: '', primaryColor: '#2e6155',
    sections: { salesperson: { enabled: true, showByDefault: true }, notes: { showByDefault: false } },
    autoMarkSentOnSend: true,
    stageMoveLead: { sent: { enabled: true, stageId: 'quote_sent' }, rejected: { enabled: false, stageId: '' } },
    quoteColumns: { labels: { qty: 'כמות' }, hide: { unitPrice: true }, productText: 'both' },
    extraCompanyFields: [{ label: 'מס׳ תיק ניכויים', value: '123' }],
  }));
  assert.throws(() => schema.parse({ sections: { salespersn: { enabled: true } } }), 'unknown section');
  assert.throws(() => schema.parse({ sections: { salesperson: { visible: true } } }), 'unknown section flag');
  assert.throws(() => schema.parse({ stageMoveLead: { sent: { enabled: 'yes', stageId: 'x' } } }), 'enabled must be boolean');
  assert.throws(() => schema.parse({ quoteColumns: { productText: 'wide' } }), 'bad productText');
});
// ── Invoice settings: the document + numbering + readiness + effective automation (and the honest "stored only" switches) ──
test('invoice settings: both tools are registered once; the get is read-only, the update is a plain write', () => {
  for (const n of ['gambot_get_invoice_settings', 'gambot_update_invoice_settings']) {
    const matches = TOOLS.filter((t) => t.name === n);
    assert.equal(matches.length, 1, `${n} must be registered exactly once`);
    assert.ok(matches[0].description.length > 400, `${n} needs a real description`);
  }
  assert.equal(inferAnnotations('gambot_get_invoice_settings').readOnlyHint, true);
  assert.equal(inferAnnotations('gambot_update_invoice_settings').readOnlyHint, false);
  assert.equal(inferAnnotations('gambot_update_invoice_settings').destructiveHint, false);
});

test('invoice settings: the descriptions teach readiness, the effective automation, the numbering guard and what is not editable', () => {
  const get = tool('gambot_get_invoice_settings').description;
  const upd = tool('gambot_update_invoice_settings').description;
  assert.match(get, /readiness/);
  assert.match(get, /automation/);
  assert.match(get, /crmLinks/);
  assert.match(get, /NOT acted on yet/, 'the get must say which switches are only stored');
  assert.match(upd, /confirmLowerNumbering/);
  assert.match(upd, /sequentially/);
  assert.match(upd, /NOT editable here/);
  assert.match(upd, /https:\/\//);
  const src = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.match(src, /INVOICE SETTINGS and how a business runs on them/);
  assert.match(src, /Numbering is LEGAL/);
  assert.match(src, /allocationThreshold/);
  // the stale statutory schedule (15,000 in 2026 / 5,000 from 2028) must not come back: the code's schedule is 5,000 since 1.6.2026
  const tools = readFileSync(new URL('../src/tools.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src + tools, /5,000 from 2028/);
});

test('invoice settings: GET and PATCH routes (includeImages only when asked; the body is sent as given)', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_get_invoice_settings').run(c, {});
  await tool('gambot_get_invoice_settings').run(c, { includeImages: true });
  const patch = {
    companyName: 'חברה בע"מ', taxId: '515000000', template: 'modern',
    counters: { credit_invoice: { prefix: 'CRI', digits: 5, next: 1 } }, docCopyEmails: ['books@example.com'],
  };
  await tool('gambot_update_invoice_settings').run(c, patch);
  assert.deepEqual(calls[0], { method: 'GET', path: '/invoices/settings', query: { includeImages: undefined } });
  assert.deepEqual(calls[1], { method: 'GET', path: '/invoices/settings', query: { includeImages: 'true' } });
  assert.deepEqual(calls[2], { method: 'PATCH', path: '/invoices/settings', body: patch });
});

test('invoice settings: the update schema accepts the documented shapes and rejects typos', () => {
  const schema = z.object(tool('gambot_update_invoice_settings').inputSchema);
  assert.doesNotThrow(() => schema.parse({
    companyName: 'חברה בע"מ', taxId: '515000000', logo: '', signature: '', primaryColor: '#2e6155', template: 'minimal', showSignature: false,
    vatRate: 18, bankName: 'x', counters: { tax_invoice: { next: 120 }, receipt: { prefix: 'REC', digits: 5, next: 1 } }, confirmLowerNumbering: true,
    orgContactEmail: 'a@b.co', docCopyEmails: ['c@d.co'], accountantEmail: 'acc@b.co', monthlyReportEnabled: true, monthlyReportDocTypes: ['tax_invoice'], monthlyReportExtraEmails: [],
  }));
  assert.throws(() => schema.parse({ template: 'fancy' }), 'unknown template');
  assert.throws(() => schema.parse({ counters: { tax_invoice: { start: 1 } } }), 'unknown counter field');
  assert.throws(() => schema.parse({ counters: { tax_invoice: { digits: 12 } } }), 'digits out of range');
  assert.throws(() => schema.parse({ vatRate: 180 }), 'vat out of range');
  assert.throws(() => schema.parse({ docCopyEmails: 'a@b.co' }), 'copies must be an array');
});
test('silent AI on a free trial + exact keyword matching: instructions, tool descriptions and the AI doc tell agents the cause and the fix (proven on a real account)', () => {
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  for (const needle of [
    'FREE TRIAL = 100 AI REPLIES IN TOTAL', 'trialCapLocked', 'TRIAL_AI_CAP_LOCKED', 'do NOT rebuild the AI as keyword/menu bots',
    'KEYWORD MATCHING IS EXACT AND CASE-SENSITIVE', 'they do not take turns', 'a message that matches no bot gets NO reply when the AI is off',
  ]) assert.ok(server.includes(needle), `server instructions must mention: ${needle}`);
  const keyword = tool('gambot_create_keyword_autoreply').description;
  for (const needle of ['EXACT AND CASE-SENSITIVE', 'ONE BOT PER KEYWORD', 'trialCapLocked']) assert.ok(keyword.includes(needle), `gambot_create_keyword_autoreply must mention: ${needle}`);
  const list = tool('gambot_list_bots').description;
  assert.ok(list.includes('trialCapLocked=true') && list.includes('gambot_create_payment_link'), 'gambot_list_bots must explain trialCapLocked and the fix');
  const doc = readFileSync(new URL('../skills/gambot-whatsapp/references/ai-agent.md', import.meta.url), 'utf8');
  for (const needle of ['100 AI replies', 'trialCapLocked', 'TRIAL_AI_CAP_LOCKED', 'gambot_create_payment_link']) assert.ok(doc.includes(needle), `ai-agent.md must mention: ${needle}`);
});

test('bot-vs-bot overlap, bad operators and the frozen AI: instructions, descriptions and docs tell agents what the server now returns', () => {
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  for (const needle of [
    'OTHER AGENTS BUILD BOTS TOO', 'triggersOn', 'botOverlap', 'BOT_OVERLAP', 'merge them into ONE bot',
    'OPERATORS MUST BE SPELLED EXACTLY', 'does not contain', 'INVALID_TRIGGER_OPERATOR', 'TRIGGER_INVALID_OPERATOR', 'Is Any Message?',
    'THE FROZEN STATE IS SHOWN TO YOU', 'frozen.paymentUrl', 'add_payment_method', 'aiBot.state "frozen"',
  ]) assert.ok(server.includes(needle), `server instructions must mention: ${needle}`);

  const list = tool('gambot_list_bots').description;
  for (const needle of ['triggersOn', 'BOT_OVERLAP', 'botOverlap', 'invalidOperators', 'TRIGGER_INVALID_OPERATOR', 'frozen.paymentUrl']) assert.ok(list.includes(needle), `gambot_list_bots must mention: ${needle}`);
  const setStatus = tool('gambot_set_bot_status').description;
  for (const needle of ['BOT_OVERLAP', 'TRIGGER_INVALID_OPERATOR', 'frozen.paymentUrl']) assert.ok(setStatus.includes(needle), `gambot_set_bot_status must mention: ${needle}`);
  for (const name of ['gambot_create_bot', 'gambot_update_bot']) {
    const d = tool(name).description;
    for (const needle of ['does not contain', 'Is Any Message?', 'INVALID_TRIGGER_OPERATOR']) assert.ok(d.includes(needle), `${name} must mention: ${needle}`);
  }
  assert.ok(tool('gambot_update_bot').description.includes('frozen.paymentUrl'));
  assert.ok(tool('gambot_get_bot').description.includes('trialCapLocked'));
  assert.ok(tool('gambot_create_keyword_autoreply').description.includes('BOT_OVERLAP'), 'bot-creating tools must explain BOT_OVERLAP');
  assert.ok(tool('gambot_get_onboarding_status').description.includes('frozen'), 'the onboarding status description must explain aiBot.state frozen');

  const doc = readFileSync(new URL('../skills/gambot-whatsapp/references/ai-agent.md', import.meta.url), 'utf8');
  for (const needle of ['BOT_OVERLAP', 'triggersOn', 'TRIGGER_INVALID_OPERATOR', 'INVALID_TRIGGER_OPERATOR', 'frozen.paymentUrl', 'Other agents build bots too']) assert.ok(doc.includes(needle), `ai-agent.md must mention: ${needle}`);
  const onboarding = readFileSync(new URL('../skills/gambot-whatsapp/references/onboarding.md', import.meta.url), 'utf8');
  assert.ok(onboarding.includes('| `frozen` |'), 'onboarding.md must list aiBot.state frozen');
  const errors = readFileSync(new URL('../skills/gambot-whatsapp/references/errors.md', import.meta.url), 'utf8');
  assert.ok(errors.includes('`INVALID_TRIGGER_OPERATOR`') && errors.includes('`TRIAL_AI_CAP_LOCKED`'), 'errors.md must list INVALID_TRIGGER_OPERATOR and the frozen notice');
});

test('a bot refused for an unknown operator comes back as structured guidance that points at the fix', () => {
  const err = new GambotApiError(
    400,
    'Not saved: the trigger (step 1) uses "not contains" (write "does not contain") - the bot engine does not recognise that operator.',
    'invalid_trigger_operator',
    'INVALID_TRIGGER_OPERATOR',
    { issues: [{ operator: 'not contains', use: 'does not contain' }] },
    { success: false, error: 'invalid_trigger_operator', code: 'INVALID_TRIGGER_OPERATOR' }
  );
  const out = buildAgentError(err);
  assert.equal(out.code, 'INVALID_TRIGGER_OPERATOR');
  assert.equal(out.recommendedAction.tool, 'gambot_get_bot');
  assert.match(String(out.recommendedAction.reason), /does not contain/);
  assert.deepEqual(out.data.issues[0], { operator: 'not contains', use: 'does not contain' });
});

test('bot creation safety net: existingBotsBefore shows what each bot answers, overlaps, bad operators and the frozen notice', async () => {
  const frozen = { frozen: true, code: 'TRIAL_AI_CAP_LOCKED', action: 'add_payment_method', paymentUrl: 'https://gambot.co.il/addpayment?organizationName=acme&conversion=1', message: 'The AI agent is FROZEN' };
  const items = [
    {
      id: 'B1', name: 'Menu words', status: 'active', role: 'main_bot', triggerKind: 'incoming_message', triggersOn: 'message contains "menu"', builtBy: 'mcp',
      botOverlap: { scenario: 'bot_vs_bot', answersSameMessagesAs: [{ botId: 'B2', name: 'Menu again', builtBy: 'api', triggersOn: 'message equals "menu"', exampleMessage: 'menu' }] },
      invalidOperators: [{ operator: 'not contains', use: 'does not contain' }], trialCapLocked: false,
    },
    { id: 'AI1', name: 'GAMBOT AI AGENT', status: 'inactive', role: 'gambot_ai', builtBy: 'gambot_ai_agent', trialCapLocked: true },
  ];
  const posts = [];
  const c = new GambotClient({ token: 'gmbt_x' });
  c.get = async (path) => (path === '/bots' ? { success: true, data: { count: items.length, frozen, items, warnings: [] } } : { success: true });
  c.post = async (path, body) => (posts.push([path, body]), { success: true, data: { botId: 'N1', warnings: [] } });

  const out = await tool('gambot_create_keyword_autoreply').run(c, { name: 'New', keywords: ['hi'], replyText: 'hello' });
  assert.equal(posts.length, 1, 'the create call itself still goes through');
  const [first, ai] = out.existingBotsBefore;
  assert.equal(first.triggersOn, 'message contains "menu"');
  assert.equal(first.botOverlap.scenario, 'bot_vs_bot');
  assert.equal(first.botOverlap.answersSameMessagesAs[0].botId, 'B2');
  assert.deepEqual(first.invalidOperators, [{ operator: 'not contains', use: 'does not contain' }]);
  assert.equal(first.trialCapLocked, undefined, 'only a frozen bot carries the flag');
  assert.equal(ai.trialCapLocked, true);
  assert.equal(out.frozenAiAgent.paymentUrl, frozen.paymentUrl, 'the add-card link of the organization reaches the agent even from a create call');
  assert.equal(out.data.botId, 'N1');

  // No frozen account: no frozen key at all.
  const c2 = new GambotClient({ token: 'gmbt_x' });
  c2.get = async () => ({ success: true, data: { count: 0, items: [], warnings: [] } });
  c2.post = async () => ({ success: true, data: { botId: 'N2' } });
  const out2 = await tool('gambot_create_keyword_autoreply').run(c2, { name: 'New', keywords: ['hi'], replyText: 'hello' });
  assert.equal('frozenAiAgent' in out2, false);
});

// ── A blocked organization / a used-up trial allowance: what the agent is told to do (the API answers 402 with data.action + data.paymentUrl or the support channels) ──
const ACCOUNT_LINK = 'https://gambot.co.il/addpayment?organizationName=acme&conversion=1';

test('trial ended (ACCOUNT_NOT_ACTIVE): human-only, give data.paymentUrl, say the paid plan starts, never take a card in the chat', () => {
  const out = buildAgentError(new GambotApiError(402, 'Your Gambot free trial has ended …', 'account_blocked', 'ACCOUNT_NOT_ACTIVE',
    { accountStatus: 'trial_expired', action: 'add_payment_method', paymentUrl: ACCOUNT_LINK }));
  assert.equal(out.status, 'action_required');
  assert.equal(out.error_code, 'ACCOUNT_NOT_ACTIVE');
  assert.equal(out.can_recover, false, 'only the customer can settle it');
  assert.equal(out.data.paymentUrl, ACCOUNT_LINK, 'the personal link reaches the agent');
  assert.match(String(out.reason), /data\.paymentUrl/);
  assert.match(String(out.reason), /trial_expired/);
  assert.match(String(out.reason), /first charge is the next day/);
  assert.match(String(out.reason), /never ask for card details/);
});

test('cancelled account (ACCOUNT_NOT_ACTIVE): NO payment link - the customer is sent to Gambot support', () => {
  const out = buildAgentError(new GambotApiError(402, 'cancelled', 'account_blocked', 'ACCOUNT_NOT_ACTIVE',
    { accountStatus: 'cancelled', action: 'contact_support', paymentUrl: null, supportWhatsApp: 'https://wa.me/97233768997', supportEmail: 'support@gambot.co.il' }));
  assert.equal(out.can_recover, false);
  assert.equal(out.data.action, 'contact_support');
  assert.match(String(out.reason), /cancelled/);
  assert.match(String(out.reason), /give NO payment link/);
  assert.match(String(out.reason), /data\.supportWhatsApp/);
});

test('a used-up trial allowance (API/MCP credits, marketing e-mail) is human-only and points at the personal link; the plan overage points at support; the broadcast guard stays recoverable', () => {
  for (const code of ['TRIAL_API_CREDITS_EXHAUSTED', 'TRIAL_EMAIL_LIMIT']) {
    const out = buildAgentError(new GambotApiError(402, 'x', 'x', code, { action: 'add_payment_method', paymentUrl: ACCOUNT_LINK }));
    assert.equal(out.status, 'action_required', code);
    assert.equal(out.can_recover, false, code);
    assert.match(String(out.reason), /data\.paymentUrl/, code);
    assert.match(String(out.reason), /first charge is the next day/, code);
    assert.match(String(out.reason), /Do NOT retry/, code);
  }
  const plan = buildAgentError(new GambotApiError(402, 'x', 'api_credits_limit', 'API_CREDITS_LIMIT_REACHED', { action: 'upgrade_plan_or_contact_support' }));
  assert.equal(plan.status, 'action_required');
  assert.equal(plan.can_recover, false);
  assert.match(String(plan.reason), /data\.supportWhatsApp/);
  assert.doesNotMatch(String(plan.reason), /give them data\.paymentUrl/, 'a card does not lift the plan overage limit');
  const bc = buildAgentError(new GambotApiError(409, 'x', 'broadcast_allowance_exceeded', undefined,
    { broadcastAllowance: { available: 10 }, action: 'add_payment_method', paymentUrl: ACCOUNT_LINK }));
  assert.equal(bc.error_code, 'BROADCAST_ALLOWANCE_EXCEEDED');
  assert.equal(bc.can_recover, true, 'the agent can still reduce the audience');
  assert.match(String(bc.reason), /data\.paymentUrl/);
  assert.match(String(bc.reason), /first charge is the next day/);
});

test('setup: a blocked account (402 on /numbers) is account_not_active with the personal link - never "no WhatsApp number"', async () => {
  const blocked = new GambotApiError(402, 'Your Gambot free trial has ended …', 'account_blocked', 'ACCOUNT_NOT_ACTIVE',
    { accountStatus: 'trial_expired', action: 'add_payment_method', paymentUrl: ACCOUNT_LINK });
  const r = await buildSetupReport(fakeClient('gmbt_x', { '/numbers': blocked }), {});
  assert.equal(r.state, 'account_not_active');
  assert.equal(r.next_action.actor, 'human');
  assert.equal(r.next_action.url, ACCOUNT_LINK);
  assert.match(String(r.next_action.instructions), /paid plan/);
  assert.equal(r.checks.account_status, 'trial_expired');
  assert.ok(r.road_map.some((l) => l.includes('account_not_active')), 'the road map lists the state');
});

test('setup: a cancelled account gets the support channels and no payment link', async () => {
  const cancelled = new GambotApiError(402, 'cancelled', 'account_blocked', 'ACCOUNT_NOT_ACTIVE',
    { accountStatus: 'cancelled', action: 'contact_support', paymentUrl: null, supportWhatsApp: 'https://wa.me/97233768997', supportEmail: 'support@gambot.co.il' });
  const r = await buildSetupReport(fakeClient('gmbt_x', { '/numbers': cancelled }), {});
  assert.equal(r.state, 'account_not_active');
  assert.equal(r.next_action.url, undefined);
  assert.match(String(r.next_action.instructions), /wa\.me\/97233768997/);
  assert.match(String(r.next_action.instructions), /support@gambot\.co\.il/);
});

test('errors.md lists every account / limit answer an agent can get', () => {
  const errors = readFileSync(new URL('../skills/gambot-whatsapp/references/errors.md', import.meta.url), 'utf8');
  for (const code of ['ACCOUNT_NOT_ACTIVE', 'TRIAL_API_CREDITS_EXHAUSTED', 'API_CREDITS_LIMIT_REACHED', 'BROADCAST_ALLOWANCE_EXCEEDED', 'TRIAL_EMAIL_LIMIT']) {
    assert.ok(errors.includes('`' + code + '`'), `errors.md must list ${code}`);
  }
});

// ── Buttons / list messages and the tap that comes back through the webhook ──────────────────────
test('interactive messages: both tools post to /messages/send-interactive with their kind, send only what the caller gave, and are plain writes', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_send_buttons').run(c, { to: '972501234567', text: 'Confirm?', buttons: [{ id: 'yes', title: 'Yes' }, { title: 'No' }], footer: 'Gambot' });
  await tool('gambot_send_list').run(c, { to: '972501234567', text: 'Pick a time', listButton: 'Times', rows: [{ id: 't10', title: '10:00', description: 'Morning' }, { title: '11:00' }] });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.path, '/messages/send-interactive');
  }
  assert.equal(calls[0].body.kind, 'buttons');
  assert.deepEqual(calls[0].body.buttons, [{ id: 'yes', title: 'Yes' }, { title: 'No' }]);
  assert.equal(calls[1].body.kind, 'list');
  assert.equal(calls[1].body.listButton, 'Times');
  assert.equal(calls[1].body.rows.length, 2);
  // fields the caller did not give are undefined, so JSON.stringify drops them: the backend sees exactly what was asked
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(calls[0].body))).sort(), ['buttons', 'footer', 'kind', 'text', 'to']);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(calls[1].body))).sort(), ['kind', 'listButton', 'rows', 'text', 'to']);
  for (const n of ['gambot_send_buttons', 'gambot_send_list']) {
    assert.equal(TOOLS.filter((t) => t.name === n).length, 1, `${n} must be registered exactly once`);
    assert.equal(inferAnnotations(n).readOnlyHint, false, `${n} sends a message: not read-only`);
    assert.equal(inferAnnotations(n).destructiveHint, false, n);
  }
});

test('interactive messages: the input schemas accept the documented shapes and reject what WhatsApp can never send', () => {
  const buttons = z.object(tool('gambot_send_buttons').inputSchema);
  assert.doesNotThrow(() => buttons.parse({ to: '972501234567', text: 'Hi', buttons: [{ title: 'A' }, { title: 'B', id: 'b' }, { title: 'C' }], header: { text: 'Header' }, footer: 'Foot' }));
  assert.doesNotThrow(() => buttons.parse({ to: '972501234567', text: 'Hi', buttons: [{ title: 'A' }], header: { type: 'image', url: 'https://example.com/a.png' } }));
  assert.throws(() => buttons.parse({ to: '1', text: 'Hi', buttons: [] }), 'at least one button');
  assert.throws(() => buttons.parse({ to: '1', text: 'Hi', buttons: [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D' }] }), 'max 3 buttons');
  assert.throws(() => buttons.parse({ to: '1', text: 'Hi', buttons: [{ id: 'x' }] }), 'a button needs a title');
  assert.throws(() => buttons.parse({ to: '1', text: 'Hi', buttons: [{ title: 'A' }], header: { type: 'gif' } }), 'unknown header type');
  const list = z.object(tool('gambot_send_list').inputSchema);
  assert.doesNotThrow(() => list.parse({ to: '1', text: 'Pick', rows: [{ title: 'One', description: 'First', id: 'one' }, { title: 'Two' }] }));
  assert.doesNotThrow(() => list.parse({ to: '1', text: 'Pick', listButton: 'Menu', sections: [{ title: 'Hair', rows: [{ title: 'Cut' }] }, { title: 'Nails', rows: [{ title: 'Gel' }] }] }));
  assert.throws(() => list.parse({ to: '1', text: 'Pick', rows: [] }), 'a list needs a row');
  assert.throws(() => list.parse({ to: '1', text: 'Pick', rows: Array.from({ length: 11 }, (_, i) => ({ title: 'R' + i })) }), 'max 10 rows');
  assert.throws(() => list.parse({ to: '1', text: 'Pick', rows: [{ description: 'no title' }] }), 'a row needs a title');
});

test('interactive messages: the webhook test tool can ask for a sample tap and sends nothing extra otherwise', async () => {
  const { c, calls } = recordingClient();
  await tool('gambot_test_webhook').run(c, { interaction: 'list_reply' });
  await tool('gambot_test_webhook').run(c, {});
  assert.equal(calls[0].path, '/webhooks/test');
  assert.equal(JSON.parse(JSON.stringify(calls[0].body)).interaction, 'list_reply');
  assert.equal('interaction' in JSON.parse(JSON.stringify(calls[1].body)), false);
  const schema = z.object(tool('gambot_test_webhook').inputSchema);
  for (const k of ['button_reply', 'list_reply', 'template_button']) assert.doesNotThrow(() => schema.parse({ interaction: k }), k);
  assert.throws(() => schema.parse({ interaction: 'swipe' }), 'unknown tap kind');
});

test('interactive messages: the instructions, tool descriptions and docs teach the 24h window, the strict limits and how the answer comes back', () => {
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.match(server, /BUTTONS \/ LIST/);
  assert.match(server, /gambot_send_buttons/);
  assert.match(server, /gambot_send_list/);
  assert.match(server, /invalid_interactive/);
  assert.match(server, /interaction\.id/);
  assert.match(server, /HTTP response of the webhook is NOT sent to the customer/);
  for (const n of ['gambot_send_buttons', 'gambot_send_list']) {
    const d = tool(n).description;
    assert.match(d, /24-hour/, n);
    assert.match(d, /conversation_closed/, n);
    assert.match(d, /invalid_interactive/, n);
    assert.match(d, /gambot_register_webhook/, n);
    assert.match(d, /interaction/, n);
    assert.match(d, /gambot_send_template/, n);
    assert.match(d, /gambot_test_webhook/, n);
  }
  const reg = tool('gambot_register_webhook').description;
  assert.match(reg, /TAPS ON BUTTONS \/ LISTS/);
  for (const k of ['button_reply', 'list_reply', 'template_button', 'contextMessageId', 'interaction.id']) assert.ok(reg.includes(k), `gambot_register_webhook must describe ${k}`);
  assert.match(reg, /NOT sent to the customer/);
  assert.match(tool('gambot_test_webhook').description, /interaction='button_reply'/);
  const doc = (f) => readFileSync(new URL('../skills/gambot-whatsapp/references/' + f, import.meta.url), 'utf8');
  assert.match(doc('messages.md'), /send-interactive/);
  assert.match(doc('messages.md'), /invalid_interactive/);
  assert.match(doc('webhooks.md'), /### Taps: buttons, list rows and template quick replies/);
  assert.match(doc('webhooks.md'), /template_button/);
  assert.match(doc('webhooks.md'), /contextMessageId/);
  assert.match(doc('rest-api.md'), /send-interactive/);
  assert.match(doc('mcp.md'), /gambot_send_buttons/);
  assert.ok(doc('errors.md').includes('`invalid_interactive`'), 'errors.md must list invalid_interactive');
  assert.match(readFileSync(new URL('../skills/gambot-whatsapp/SKILL.md', import.meta.url), 'utf8'), /gambot_send_buttons/);
  assert.match(readFileSync(new URL('../README.md', import.meta.url), 'utf8'), /gambot_send_buttons/);
});

test('interactive messages: a rejected definition (400 invalid_interactive) is recoverable and keeps data.limits; a closed window still points at the template', () => {
  const bad = buildAgentError(new GambotApiError(400, 'The interactive message is not valid: button title "x" is longer than 20 characters.', 'invalid_interactive', 'VALIDATION_ERROR',
    { limits: { buttons: { maxButtons: 3, maxTitleLength: 20 } } }));
  assert.equal(bad.error_code, 'VALIDATION_ERROR');
  assert.equal(bad.can_recover, true);
  assert.equal(bad.data.limits.buttons.maxTitleLength, 20);
  assert.match(String(bad.message), /longer than 20/);
  const closed = buildAgentError(new GambotApiError(409, 'closed', 'conversation_closed', 'CONVERSATION_WINDOW_CLOSED', { windowOpen: false, requiresTemplate: true }));
  assert.equal(closed.required_tool, 'gambot_send_template');
  assert.equal(closed.template_required, true);
});