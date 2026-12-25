import { z, ZodRawShape } from "zod";
import { GambotClient } from "./client.js";
import { buildSetupReport } from "./setup.js";

export interface GambotTool {
  name: string;
  title: string;
  description: string;
  inputSchema: ZodRawShape;
  run: (client: GambotClient, args: any) => Promise<unknown>;
}

// Quote settings helpers (gambot_update_quote_settings)
const leadStageId = z.string().optional();
const sectionFlags = z
  .object({
    enabled: z.boolean().optional().describe("The section exists in the quote editor."),
    showByDefault: z.boolean().optional().describe("It is switched on for every NEW quote."),
  })
  .strict();

// Common field helpers
const phone = z.string().describe("Phone number, ideally E.164 international format (country code, digits only, no leading 0), e.g. 972501234567 or 12025551234. A local/national number (e.g. leading 0) is accepted when a country is provided — or when the organization has a saved country from onboarding; otherwise it's rejected as ambiguous.");

// Which of the ORGANIZATION's WhatsApp lines to use. A phone the business knows — never a WABA id.
const senderNumber = z
  .string()
  .optional()
  .describe(
    "Which WhatsApp number of THIS organization to use: the phone the business knows (972501234567, or 0501234567 when a country is known) or the phoneNumberId from gambot_list_numbers. " +
      "Required when gambot_list_numbers returns needsSenderChoice=true (more than one number) — the call is rejected until you pass it. " +
      "With one number, omit it and the primary number is used. For gambot_create_template / gambot_upload_template_media it is required only when chooseNumberForTemplates=true (the numbers are on different WhatsApp accounts; a template is shared by every number on the same account). Never a WABA id."
  );

// What an agent that CREATES an account must know about the website (see FirestoreService.QueueGambotAiWebsiteBuild: no companyUrl = nothing is built).
// What an agent that creates a TRIAL account must tell the customer about the limits. The numbers are NOT written here: they come live from Gambot
// (GET /api/v1/trial-limits = gambot_get_trial_limits, and the trialLimits object of the create response) - one source: Gambot-BE Class/TrialLimits.cs.
const TRIAL_LIMITS_HINT =
  "TRIAL LIMITS: the response carries trialLimits (the same object gambot_get_trial_limits returns, also readable BEFORE you create the account). Tell the customer, once and briefly in their language, trialLimits.summary (en/he) - the trial is limited as a whole (not monthly) in AI replies, bot conversations, broadcast, e-mail and API/MCP credits, and saving a card + starting the paid plan lifts all of it. Use only those numbers; never invent others or promise 'unlimited'. ";

// The two payment methods of a Gambot customer (GET /api/v1/onboarding/payment-methods = gambot_get_payment_methods_guide, and the paymentMethods object of the create / status responses) - one source: Gambot-BE Class/PaymentMethodsGuide.cs.
const PAYMENT_METHODS_HINT =
  "PAYMENT METHODS: there are TWO, separate - tell the customer BOTH, once and briefly in their language (response paymentMethods.summary, en/he): (1) GAMBOT (the subscription) - NOT required at the start, the free trial needs no card; needed to go on after the trial. (2) META (the WhatsApp Business account) - REQUIRED from the start, without it no template message is sent (error 131042). Meta has NO API for adding a card, so only the customer can add it: give them paymentMethods.metaVideoUrl (walkthrough video) and never offer to enter it or ask for card details for Meta. Details: gambot_get_payment_methods_guide. ";

const COMPANY_URL_HINT =
  "WEBSITE - ASK FOR IT BEFORE CREATING: ask the customer for the business website (or any public page that describes the business: a landing page, Linktree, Google Sites/Wix, a Google Business profile; Facebook/Instagram pages usually can't be scanned) and pass it as companyInfo.companyUrl. It must be the CUSTOMER'S business page - NEVER a page of the platform / agent product you yourself run on (for example a muse.ai page) and never a social profile or video page: those are not scanned, the account is then built without a website and the response carries websiteWarning. " +
  "Right after signup Gambot scans it and builds the account by itself: the AI bot (GAMBOT AI AGENT) with its knowledge and Q&A, the product catalog (online shops), a menu bot and suggested templates. The AI bot is switched on automatically only when the scan is the business's own site with enough content, otherwise it is built OFF. " +
  "If the customer has no website or chooses to skip, OMIT companyInfo.companyUrl (never invent, guess or send a placeholder URL): the account is then created WITHOUT an AI bot, bots or catalog, because Gambot has no information about the business - tell the customer that. ";

// CRM-segment audience for email campaigns (see EmailV1Controller.NormalizeContactFilters).
const CONTACT_FILTERS_DESC =
  "CRM segment: { logic:'AND'|'OR', filters:[…] }. Filter items: " +
  "TAG → { filterType:'group', operator:'equals'|'notEquals', groupValue:['<tag name>'] } (names from gambot_list_tags; any of the tags matches). " +
  "FIELD → { filterType:'contactField', fieldName:'<field key from gambot_get_contact_fields>', operator:'equals'|'notEquals'|'contains'|'notContains'|'startsWith'|'endsWith'|'isEmpty'|'isNotEmpty'|'greaterThan'|'lessThan'|'before'|'after'|…, value:'<text>' }. " +
  "A Boolean/checkbox field uses value 'true' or 'false' ('false' also matches contacts where it was never set). " +
  "Example (tag + not blocked): { logic:'AND', filters:[ { filterType:'group', operator:'equals', groupValue:['יסודי'] }, { filterType:'contactField', fieldName:'chsvm', operator:'equals', value:'false' } ] }. " +
  "Invalid filters are rejected with the reason; preview the audience size with gambot_get_email_audience_preview.";

// Reply buttons / list messages (POST /messages/send-interactive). The limits are WhatsApp's; the server validates STRICTLY and answers 400 invalid_interactive with the reason and data.limits, so nothing is ever cut silently.
const OPTION_ID_DESC =
  "Your own id for this option (max 150 characters, no line breaks, unique in the message). It comes back as interaction.id when the customer taps it, so use something your system understands ('confirm', 'order_1234_cancel'). Default: the option's position (1, 2, 3 ...).";
const buttonOption = z.object({
  title: z.string().describe("The button text the customer sees: ONE line, max 20 characters, unique in the message."),
  id: z.string().optional().describe(OPTION_ID_DESC),
});
const listRow = z.object({
  title: z.string().describe("The row title: ONE line, max 24 characters, unique in the list."),
  description: z.string().optional().describe("A smaller second line under the title, max 72 characters."),
  id: z.string().optional().describe(OPTION_ID_DESC),
});
const interactiveFooter = z.string().optional().describe("Small grey text under the message, max 60 characters.");

// Customer fields shared by gambot_create_customer / gambot_update_customer (mirrors CustomersV1Controller.WritableFields).
// "phone" is added separately: in the convert-* tools "phone" is the CONTACT's phone, the customer's own one is "customerPhone".
const customerBaseFields = {
  name: z.string().optional().describe("Customer name - the company name, or the person's full name. Required when creating."),
  type: z.enum(["company", "private"]).optional().describe("company (default) = a business, private = a private person."),
  taxId: z.string().optional().describe("Company number / VAT id / personal id. The strongest key for duplicate detection."),
  email: z.string().optional().describe("Customer email (also a duplicate-detection key)."),
  website: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  country: z.string().optional().describe("The customer's country as text (address field), not an ISO phone country."),
  industry: z.string().optional(),
  notes: z.string().optional().describe("Free-text notes on the customer record (max 5000 chars)."),
  ownerId: z.string().optional().describe("Org user id of the account owner."),
  ownerName: z.string().optional(),
  status: z.string().optional().describe("'active' (default) or 'inactive', or the id / name of one of the organization's own customer statuses (gambot_get_customer_settings)."),
  tags: z.array(z.string()).optional().describe("Free labels. On update this REPLACES the whole list."),
  customFields: z.record(z.any()).optional().describe("Custom field values keyed by field id (merged key by key on update)."),
  customerSince: z.string().optional().describe("ISO date the person/company became a customer (default: now)."),
};
const customerFields = {
  ...customerBaseFields,
  phone: z.string().optional().describe("The customer's own phone (any format; also a duplicate-detection key). Not the same as a contact's WhatsApp number."),
};

export const TOOLS: GambotTool[] = [
  // ── Golden path ────────────────────────────────────────────────────────────
  {
    name: "gambot_setup_whatsapp_integration",
    title: "Set up / verify the WhatsApp integration (START HERE)",
    description:
      "START HERE when a user says things like \"add WhatsApp to my app\", \"I need the official WhatsApp Business API\" or \"connect WhatsApp\". " +
      "Gambot is the OFFICIAL WhatsApp Business (Cloud) API through a Meta Business Solution Provider — not WhatsApp Web / QR-session automation. " +
      "This tool only READS state and tells you the single next step and WHO must do it. It works with or without an API token: " +
      "without a token it follows the public onboarding road (account → Meta Embedded Signup in a browser → API token); with a token it verifies the sender number, approved templates and webhook. " +
      "Returns { state, summary, checks, next_action:{ actor: agent|human|none, tool?, args_hint?, instructions?, url?, then? }, road_map }. " +
      "Follow next_action literally; when actor=human, give the user the instructions/url and wait — never try to do the human step yourself and never invent an organization name or token. " +
      "Call it again after every step until state is ready. Optional: organization (the exact organizationName returned by gambot_create_trial_account) and test_recipient (the user's own WhatsApp number in E.164) for a tailored first-message step.",
    inputSchema: {
      organization: z
        .string()
        .optional()
        .describe("The EXACT organizationName returned by gambot_create_trial_account. Only needed while there is no API token yet. Never invent one."),
      test_recipient: z
        .string()
        .optional()
        .describe("The user's OWN WhatsApp number (E.164, digits only) to tailor the first-message step. Ask the user; never guess."),
    },
    run: (c, a) => buildSetupReport(c, a),
  },

  // ── Messages ───────────────────────────────────────────────────────────────
  {
    name: "gambot_send_text",
    title: "Send WhatsApp text",
    description:
      "Send a free-text WhatsApp message to ONE recipient. Works ONLY inside the 24-hour customer-service window (the contact " +
      "messaged you in the last 24h). If the window is CLOSED this returns a 409 'conversation_closed' error — do NOT retry free " +
      "text; send an approved template with gambot_send_template instead. If unsure whether the conversation is open, call " +
      "gambot_check_window first. " +
      "Required: to (E.164) and text. Returns { success, data:{ messageId, deliveryConfirmed:false } } — success means WhatsApp ACCEPTED the message for sending, NOT that it was delivered (Meta can still reject it seconds later, e.g. a billing problem): tell the user it was 'sent', not 'delivered'. The messageId is how you VERIFY delivery afterwards with gambot_get_message_status (also whenever the user says it did not arrive). " +
      "Likely errors: CONVERSATION_WINDOW_CLOSED (→ gambot_send_template), CONTACT_NOT_FOUND / INVALID_PHONE_NUMBER (ask the user, never guess). " +
      "IMPORTANT — this is for a single person only. If the user wants to message MULTIPLE recipients, a list, a spreadsheet/Excel/CSV, a CRM segment, or says things like 'send to everyone / to all my contacts / to this list', DO NOT call this tool in a loop. Use a campaign instead: gambot_send_campaign_from_excel (for a sheet), gambot_send_campaign (ad-hoc list/segment), or gambot_create_campaign (to save/schedule). Campaigns handle rate-limits, per-recipient variables, opt-out/consent and reporting.",
    inputSchema: {
      to: phone,
      text: z.string().describe("Message body"),
      country: z.string().optional().describe("ISO-3166 alpha-2 (e.g. 'US','IL') to internationalize a local/national number in `to`. Optional if the organization has a saved country (set at onboarding)."),
      from: senderNumber,
    },
    run: (c, a) => c.post("/messages/send-text", { to: a.to, text: a.text, country: a.country, from: a.from }),
  },
  {
    name: "gambot_send_template",
    title: "Send WhatsApp template",
    description:
      "Send an approved WhatsApp template with variables to ONE recipient. Can initiate a conversation even outside the 24-hour window. " +
      "Required: to (E.164) and templateId (id or name from gambot_list_templates — it must be APPROVED by Meta). Pass variables[] in body order; if the template has variables, call gambot_get_template_variables first and ask the user for values you do not have. " +
      "Returns { success, data:{ messageId, deliveryConfirmed:false } } — success means WhatsApp ACCEPTED the template for sending, NOT that it was delivered (Meta can still reject it seconds later: no payment method on the WhatsApp account, marketing limits, number not on WhatsApp): tell the user it was 'sent', not 'delivered', and verify with gambot_get_message_status (always when the user says it did not arrive). " +
      "Likely errors: TEMPLATE_NOT_APPROVED / TEMPLATE_NOT_FOUND (→ gambot_list_templates), MISSING_TEMPLATE_VARIABLES (→ gambot_get_template_variables). " +
      "IMPORTANT — single recipient only. For a BULK/broadcast send (multiple numbers, an Excel/CSV/spreadsheet the user uploaded, a CRM segment, or 'send to everyone / all contacts / this list'), DO NOT loop this tool. Use a campaign: gambot_send_campaign_from_excel (read the sheet and map columns → template variables), gambot_send_campaign (ad-hoc list/segment, no save), or gambot_create_campaign (save and/or schedule once/recurring). Campaigns manage throughput, per-row variables, opt-out/consent and delivery reports.",
    inputSchema: {
      to: phone,
      templateId: z.string().describe("Template id/name"),
      variables: z.array(z.string()).optional().describe("Body variables in order (message body only, not the button)"),
      buttonVariables: z.array(z.string()).optional().describe("Value(s) for a dynamic URL button (a URL ending in {{1}}) — e.g. a per-recipient link suffix. Applied to the template's first dynamic URL button. Without it the template's example value is sent."),
      headerMediaUrl: z.string().url().optional().describe("For a template whose header is a DOCUMENT / IMAGE / VIDEO: a public https link to THIS recipient's file (e.g. their invoice PDF). The header type comes from the template. Without it the template's sample file is sent to everyone."),
      headerFilename: z.string().optional().describe("File name the customer sees on a DOCUMENT header, e.g. 'invoice-1234.pdf' (default: the end of the link when it looks like a file name)."),
      country: z.string().optional().describe("ISO-3166 alpha-2 (e.g. 'US','IL') to internationalize a local/national number in `to`. Optional if the organization has a saved country (set at onboarding)."),
      from: senderNumber,
    },
    run: (c, a) =>
      c.post("/messages/send-template", {
        to: a.to,
        templateId: a.templateId,
        variables: a.variables,
        buttonVariables: a.buttonVariables,
        headerMediaUrl: a.headerMediaUrl,
        headerFilename: a.headerFilename,
        country: a.country,
        from: a.from,
      }),
  },
  {
    name: "gambot_send_buttons",
    title: "Send WhatsApp message with reply buttons",
    description:
      "Send a FREE WhatsApp message with 1-3 tap-to-answer REPLY BUTTONS to ONE recipient - no template, no Meta approval, and the text can differ on every send. " +
      "Use it when the customer should pick one of 2-3 options with a single tap (Confirm / Reschedule / Cancel, Yes / No); for 4-10 options use gambot_send_list. " +
      "Like free text it works ONLY inside the 24-hour customer-service window: a closed window returns 409 'conversation_closed' - do NOT retry, send an approved template with gambot_send_template instead (a template can carry its own quick-reply buttons); gambot_check_window tells you first. " +
      "Required: to (E.164), text (the message body, max 1024 characters) and buttons (1-3, each { title (max 20 characters, unique), id? }). Give every button a stable `id` your system understands (max 150 characters; default = its position 1, 2, 3). Optional: header (a text, or an image / video / document by public https link), footer (max 60 characters). " +
      "The message is validated STRICTLY and nothing is cut or dropped silently: a violation returns 400 invalid_interactive with the reason and data.limits - fix that field and call again (do not fall back to plain text with the options typed in, unless the user asks for it). " +
      "THE ANSWER ARRIVES BY WEBHOOK: when the customer taps a button, the webhook registered with gambot_register_webhook gets an 'incoming_message' event with a flat `interaction` block { kind:'button_reply', id (the button's id), title, answer, contextMessageId (= the messageId returned here), from }. Branch on interaction.id and reply with gambot_send_text / gambot_send_buttons to interaction.from - a tap is a customer message, so the window is open. Without a registered webhook the tap is only readable in the chat (gambot_get_conversation_messages). Preview the event with gambot_test_webhook { interaction:'button_reply' }. " +
      "Returns { success, data:{ messageId, deliveryConfirmed:false, interactive:{ kind, options:[{ id, title }] }, tapArrivesAs } } - accepted for sending, NOT a delivery confirmation (verify with gambot_get_message_status). Counts as one outgoing message in the API/MCP credits. Single recipient only: never loop it to reach many people (use a campaign with a template).",
    inputSchema: {
      to: phone,
      text: z.string().describe("The message body (max 1024 characters)."),
      buttons: z.array(buttonOption).min(1).max(3).describe("1-3 reply buttons, shown under the message."),
      header: z
        .object({
          type: z.enum(["text", "image", "video", "document"]).optional().describe("Default 'text'."),
          text: z.string().optional().describe("For a text header: ONE line, max 60 characters."),
          url: z.string().optional().describe("For an image / video / document header: a public https link to the file."),
          fileName: z.string().optional().describe("For a document header: the file name the customer sees."),
        })
        .optional()
        .describe("Optional header above the message: a text (max 60 characters) or an image / video / document."),
      footer: interactiveFooter,
      country: z.string().optional().describe("ISO-3166 alpha-2 (e.g. 'US','IL') to internationalize a local/national number in `to`. Optional if the organization has a saved country (set at onboarding)."),
      from: senderNumber,
    },
    run: (c, a) =>
      c.post("/messages/send-interactive", {
        to: a.to,
        text: a.text,
        kind: "buttons",
        buttons: a.buttons,
        header: a.header,
        footer: a.footer,
        country: a.country,
        from: a.from,
      }),
  },
  {
    name: "gambot_send_list",
    title: "Send WhatsApp list message (pick one option)",
    description:
      "Send a FREE WhatsApp LIST message to ONE recipient: a body text plus one button (listButton) that opens up to 10 selectable rows, optionally grouped in sections - no template, no Meta approval. " +
      "Use it for a menu of 4-10 options (services, time slots, departments); for 2-3 options use gambot_send_buttons. " +
      "Same 24-hour-window rule as gambot_send_text: a closed window returns 409 'conversation_closed' - do NOT retry, send an approved template with gambot_send_template instead. " +
      "Required: to (E.164), text (the body, max 4096 characters) and EITHER rows (1-10, each { title (max 24 characters, unique), description? (max 72), id? }) OR sections (each { title (max 24; needed when there are several sections), rows }; at most 10 rows in total). listButton = the label of the button that opens the list (max 20 characters; default 'Choose', or its Hebrew equivalent for a Hebrew text). Give every row a stable `id` your system understands (max 150 characters; default = its position 1, 2, 3 across the whole list). Optional: header (a text, max 60 characters), footer (max 60). " +
      "The message is validated STRICTLY and nothing is cut silently: a violation returns 400 invalid_interactive with the reason and data.limits - fix that field and call again. " +
      "THE ANSWER ARRIVES BY WEBHOOK: the row the customer picks reaches the webhook registered with gambot_register_webhook as an 'incoming_message' event with `interaction` { kind:'list_reply', id (the row's id), title, answer, description, contextMessageId (= the messageId returned here), from } - branch on interaction.id and answer with gambot_send_text / gambot_send_list to interaction.from. Preview with gambot_test_webhook { interaction:'list_reply' }. " +
      "Returns { success, data:{ messageId, deliveryConfirmed:false, interactive:{ kind, options:[{ id, title }] }, tapArrivesAs } } - accepted for sending, NOT a delivery confirmation (verify with gambot_get_message_status). One outgoing message in the API/MCP credits; single recipient only.",
    inputSchema: {
      to: phone,
      text: z.string().describe("The message body (max 4096 characters)."),
      listButton: z.string().optional().describe("The label of the button that opens the list, max 20 characters (e.g. 'Choose a time'). Default: 'Choose' (Hebrew text: the Hebrew word)."),
      rows: z.array(listRow).min(1).max(10).optional().describe("The options (1-10) for a simple list. Use this OR sections."),
      sections: z
        .array(
          z.object({
            title: z.string().optional().describe("The section title, max 24 characters. Required on every section when there are several."),
            rows: z.array(listRow).min(1).max(10).describe("The section's rows."),
          })
        )
        .min(1)
        .max(10)
        .optional()
        .describe("Group the options in titled sections instead of `rows`. At most 10 rows in total across all sections."),
      header: z
        .object({ text: z.string().describe("ONE line, max 60 characters.") })
        .optional()
        .describe("Optional text header above the message (a list message supports a text header only)."),
      footer: interactiveFooter,
      country: z.string().optional().describe("ISO-3166 alpha-2 (e.g. 'US','IL') to internationalize a local/national number in `to`. Optional if the organization has a saved country (set at onboarding)."),
      from: senderNumber,
    },
    run: (c, a) =>
      c.post("/messages/send-interactive", {
        to: a.to,
        text: a.text,
        kind: "list",
        listButton: a.listButton,
        rows: a.rows,
        sections: a.sections,
        header: a.header,
        footer: a.footer,
        country: a.country,
        from: a.from,
      }),
  },

  {
    name: "gambot_get_message_status",
    title: "Get WhatsApp message delivery status",
    description:
      "Check whether a message you sent was delivered. Pass the messageId returned by gambot_send_text / gambot_send_template / gambot_send_buttons / gambot_send_list (or per recipient from a campaign send) and, for a fast exact lookup, the recipient's phone. " +
      "Returns { messageId, phone, status (sent|delivered|read|failed), time, errorMessage? }. Use it as the final step of 'send a first test message' and whenever a user says 'I don't see the message arrived'. " +
      "WHY it failed: when status=failed (or an error is present) the response carries `failureInfo` { metaCode, summary, retryable, whatToDo, marketingRelated, serviceAlternative? } - " +
      "a plain-language explanation of the Meta error. For marketing-limit failures (131049 / 130472 / 131050) serviceAlternative.applies=true means the template is MARKETING: " +
      "tell the user it is a marketing-policy block (not a bug), that retrying the same marketing template will usually fail again, and offer to create a SERVICE (UTILITY) " +
      "template for the transactional part of the message (see serviceAlternative.guide / gambot_template_category_guide), or send free text if the 24h window is open. " +
      "If status=failed with Meta error 131042 the response also carries a paymentIssue block: the WhatsApp Business API payment method is SEPARATE from the Meta Ads one — tell the user to add one in Meta Business Settings ▸ Billing, and give them the walkthrough video (failureInfo.videoUrl / paymentIssue.videoUrl). Until it is added NO template is sent. " +
      "If failureInfo.smsFallback is present and enabled=false (errors 131026 / 131049 / 130472: the person may still be reachable), offer the user 'SMS fallback for WhatsApp' (Settings > General): undeliverable messages are then sent automatically as an SMS, about 9 agorot per SMS. You cannot switch it on yourself: tell the user it is a toggle in the Gambot app (Settings > General > 'SMS fallback for WhatsApp') and that it applies to future messages.",
    inputSchema: {
      messageId: z.string().describe("The message id (wamid…) returned when the message was sent."),
      phone: z.string().optional().describe("Recipient phone (E.164) — recommended for a fast exact lookup."),
    },
    run: (c, a) => c.get(`/messages/${encodeURIComponent(a.messageId)}/status`, { phone: a.phone }),
  },

  // ── Conversations ──────────────────────────────────────────────────────────
  {
    name: "gambot_list_conversations",
    title: "List conversations",
    description:
      "List the org's conversations = CONTACTS, ordered by most recent message. This returns WHO you've been talking to " +
      "with per-contact METADATA only — name, phone, last-message time and a short last-message preview, plus status/tags/owner. " +
      "It does NOT return the message history/content. To read the messages of ONE conversation use " +
      "gambot_get_conversation_messages; to read message CONTENT across ALL conversations for a period (e.g. 'today') use " +
      "gambot_analytics_transcript. Every item has a `channel` (whatsapp | instagram | messenger | website): for instagram / messenger the `phone` field is a chat key (ms_ig_… / ms_fb_…), not a number - " +
      "use gambot_list_social_conversations / gambot_get_social_messages / gambot_send_social_message for those, never gambot_send_text.",
    inputSchema: {
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional(),
      search: z.string().optional(),
    },
    run: (c, a) =>
      c.get("/conversations", {
        pageNumber: a.pageNumber,
        pageSize: a.pageSize,
        search: a.search,
      }),
  },
  {
    name: "gambot_get_conversation_messages",
    title: "Get conversation messages",
    description:
      "Read the full message HISTORY (content) of ONE conversation, identified by the contact's phone, newest-first and " +
      "paginated with before/after cursors. Use this to see everything said with a specific customer. For just the LIST of " +
      "conversations/contacts (no content) use gambot_list_conversations; for message content across ALL conversations in a " +
      "period use gambot_analytics_transcript. A message that carried buttons / a list (gambot_send_buttons / gambot_send_list, a bot step, the AI agent) has an `interactive` field { kind, options:[{ id, title }] }; " +
      "the customer's tap on it is the next incoming message, whose text is the option's title.",
    inputSchema: {
      phone,
      pageSize: z.number().int().max(200).optional(),
      before: z.string().optional(),
      after: z.string().optional(),
    },
    run: (c, a) =>
      c.get(`/conversations/${encodeURIComponent(a.phone)}/messages`, {
        pageSize: a.pageSize,
        before: a.before,
        after: a.after,
      }),
  },

  // ── Messenger + Instagram direct messages ───────────────────────────────────
  {
    name: "gambot_list_social_accounts",
    title: "List connected Facebook Pages / Instagram accounts (DMs)",
    description:
      "List the Facebook Pages and linked Instagram accounts connected to this organization for DIRECT MESSAGES (Messenger + Instagram DMs). Call it first when the user talks about Instagram / Facebook / Messenger messages: an empty list means nothing is connected, and a PERSON has to connect it in the Gambot app (Settings > Connections; Pro plan and above) - you cannot do that through the API. " +
      "Returns { count, items:[ { pageId, pageName, messenger, instagram:{ userId, username } | null, subscribed, needsReauth, autoReplyDm, autoReplyComments, privateReplyToComments, connectedAt } ] } (no tokens). needsReauth=true means the connection expired: a person must reconnect it. " +
      "Only DMs are available through the API - comments are not.",
    inputSchema: {},
    run: (c) => c.get("/social/accounts"),
  },
  {
    name: "gambot_list_social_conversations",
    title: "List Messenger / Instagram DM conversations",
    description:
      "List the Messenger and Instagram DIRECT-MESSAGE conversations, most recent message first (metadata only: who, last message preview and time, owner, status). Each item is identified by `chatKey` (ms_ig_… = Instagram, ms_fb_… = Messenger) - there is NO phone number for these chats. " +
      "Use that chatKey with gambot_get_social_messages (read the thread) and gambot_send_social_message (answer). Filter with platform=instagram|messenger. " +
      "Returns { pageNumber, pageSize, count, total, items:[ { chatKey, channel, pageId, name, lastMessage, lastMessageTime, lastMessageDirection, unreadCount, ownerName, conversationStatus, tags } ] }. For WhatsApp use gambot_list_conversations.",
    inputSchema: {
      platform: z.enum(["instagram", "messenger"]).optional().describe("Only this platform. Omit for both."),
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional(),
      search: z.string().optional().describe("Part of the customer's name."),
    },
    run: (c, a) => c.get("/social/conversations", { platform: a.platform, pageNumber: a.pageNumber, pageSize: a.pageSize, search: a.search }),
  },
  {
    name: "gambot_get_social_messages",
    title: "Get Messenger / Instagram DM thread",
    description:
      "Read the message history of ONE Messenger / Instagram DM conversation (chatKey from gambot_list_social_conversations, or `message.chatKey` of an incoming_message webhook with channel=messenger|instagram), newest first, paginated with before / after = a messageId of this chat. " +
      "The first page (no cursor) also returns `window`: { open, canSendFreeText, lastCustomerMessageAt, expiresAt } - the 24-hour window in which Meta lets you answer automatically (check it before gambot_send_social_message). " +
      "Each message: { messageId, direction (incoming|outgoing), senderName, text, time, status (sent|delivered|read, outgoing only), deletedByCustomer? }. A message the customer deleted comes back as a placeholder with deletedByCustomer=true (its text is never handed out). Attachments (photos, voice notes, files) come as a placeholder text only: tell the user a media message arrived, do not claim to have seen it. " +
      "Use this also to confirm delivery of a message you sent: its `status` moves sent -> delivered -> read.",
    inputSchema: {
      chatKey: z.string().describe("The chat key (ms_ig_… / ms_fb_…) from gambot_list_social_conversations. Never invent one."),
      pageSize: z.number().int().max(200).optional(),
      before: z.string().optional().describe("messageId: return the messages OLDER than it."),
      after: z.string().optional().describe("messageId: return the messages NEWER than it."),
    },
    run: (c, a) => c.get(`/social/conversations/${encodeURIComponent(a.chatKey)}/messages`, { pageSize: a.pageSize, before: a.before, after: a.after }),
  },
  {
    name: "gambot_send_social_message",
    title: "Send a Messenger / Instagram DM",
    description:
      "Answer ONE Messenger or Instagram DM conversation with free text (max 1000 characters). Required: chatKey (ms_ig_… / ms_fb_… from gambot_list_social_conversations or an incoming_message webhook's message.chatKey) and text. You can only ANSWER a person who messaged the business: there is no way to start a DM with someone who never wrote, and there are NO templates in Messenger / Instagram. " +
      "Meta lets an automated sender answer only within 24 hours of the customer's last message: outside it the call fails with 409 SOCIAL_WINDOW_CLOSED - do NOT retry; tell the user the customer has to write again (a team member can still answer from the Gambot inbox for up to 7 days). Check gambot_get_social_messages `window` first when unsure. " +
      "Returns { success, data:{ messageId, chatKey, channel, deliveryConfirmed:false } } - success means Meta ACCEPTED the message, not that it was delivered or read: say 'sent'; confirm later with gambot_get_social_messages (status). " +
      "Counts like a WhatsApp message in the trial API-credit allowance. One recipient per call; never loop it to message many people. For a phone number / WhatsApp use gambot_send_text.",
    inputSchema: {
      chatKey: z.string().describe("The chat key (ms_ig_… / ms_fb_…). Never invent one."),
      text: z.string().max(1000).describe("The message text (max 1000 characters)."),
    },
    run: (c, a) => c.post("/social/messages/send-text", { chatKey: a.chatKey, text: a.text }),
  },
  {
    name: "gambot_get_media_url",
    title: "CHAT MEDIA: get a download link for a WhatsApp message's media",
    description:
      "CHAT MEDIA tool (files that came in/out through WhatsApp CONVERSATIONS) - NOT the media library; for files the organization stores on purpose use the gambot_library_* tools. " +
      "Get a short-lived DOWNLOAD URL for a media file (image, video, audio, voice note, document, sticker) that belongs to a conversation. " +
      "Gambot's media storage is PRIVATE: a media URL/id from the API is not directly browsable — exchange it here (or GET it with the same API token) to get the file. " +
      "Two ways to identify the file: (1) mediaId — returned as `mediaId` on messages from gambot_get_conversation_messages (its `mediaUrl` is the same file at GET /api/v1/media/{mediaId}); " +
      "(2) metaMediaId + from — the WhatsApp media id and the sender's phone from the `media[]` list of an incoming_message webhook (this also works if the file has not been stored yet — it is fetched from WhatsApp on demand; WhatsApp keeps media ~30 days). " +
      "Returns { mediaId, url, expiresAt }; download `url` immediately WITHOUT any Authorization header (it is a signed link, default valid 15 minutes, max 1440 via ttlMinutes). " +
      "Only media of YOUR organization can be fetched. Errors: not_found (wrong id, other organization, or expired at WhatsApp).",
    inputSchema: {
      mediaId: z.string().optional().describe("Gambot media id (`mediaId` on a message). Use this OR metaMediaId."),
      metaMediaId: z.string().optional().describe("WhatsApp media id from the incoming_message webhook `media[].metaMediaId`. Use this OR mediaId."),
      from: z.string().optional().describe("Sender phone (digits, E.164 without +) — pass it with metaMediaId so the file is stored/served from Gambot's copy."),
      ttlMinutes: z.number().int().min(1).max(1440).optional().describe("How long the returned link stays valid (default 15)."),
    },
    run: (c, a) => {
      if (a.mediaId) return c.get(`/media/${encodeURIComponent(a.mediaId)}`, { format: "json", ttlMinutes: a.ttlMinutes });
      if (a.metaMediaId) return c.get(`/media/meta/${encodeURIComponent(a.metaMediaId)}`, { format: "json", from: a.from, ttlMinutes: a.ttlMinutes });
      throw new Error("Provide mediaId (from a message) or metaMediaId (+ from) from an incoming_message webhook.");
    },
  },
  {
    name: "gambot_library_upload_file",
    title: "MEDIA LIBRARY: upload a file / text (online storage)",
    description:
      "MEDIA LIBRARY tool (NOT chat media - for files that came through WhatsApp conversations use gambot_get_media_url). " +
      "Store a file or a piece of TEXT in the organization's media library (the 'Media Manager' in the app) and get an ONLINE link to it. " +
      "Use it as a place to keep and serve information that must be reachable online: a JSON config, a markdown/text note, a CSV, a price list, a PDF, an image. " +
      "Give EXACTLY ONE source: text (plain content, e.g. JSON or markdown - set fileName like 'prices.json'), contentBase64 (binary, e.g. an image/PDF), or url (public http(s) URL that Gambot downloads and re-hosts). Max 50MB. " +
      "Links: the result ALWAYS has permanentUrl = a link that NEVER expires (safe to put in a template, a website or a bot; it keeps working until the file is deleted). " +
      "Pass ttlHours (1-168, i.e. up to 7 days) to ALSO get an EXPIRING signed link in `url` + expiresAt that stops working after that time; without ttlHours, `url` equals permanentUrl. " +
      "Returns { id, mediaId, name, mimeType, fileType, size, folderId, url, permanentUrl, expiring, expiresAt }. Keep `id` to read, update or delete the file later " +
      "(to change the content of an existing file but keep the SAME permanent link use gambot_library_update_file). Optional folderId from gambot_library_list_folders.",
    inputSchema: {
      text: z.string().optional().describe("Plain-text content to store (JSON, markdown, CSV, notes...). Use fileName to pick the extension/type."),
      contentBase64: z.string().optional().describe("Base64 file content (binary files). A data: URI is accepted."),
      url: z.string().optional().describe("Public http(s) URL to download and re-host."),
      fileName: z.string().optional().describe("File name incl. extension, e.g. 'menu.pdf', 'config.json'. Default: derived from the url, else 'file'."),
      contentType: z.string().optional().describe("MIME type; guessed from the extension when omitted."),
      folderId: z.string().optional().describe("Library folder id (gambot_library_list_folders). Default: library root."),
      ttlHours: z.number().min(0).max(168).optional().describe("Omit/0 = permanent link only. 1-168 = also return an expiring link valid that many hours."),
    },
    run: (c, a) => c.post("/library/files", a),
  },
  {
    name: "gambot_library_list_files",
    title: "MEDIA LIBRARY: list stored files",
    description:
      "MEDIA LIBRARY tool (NOT chat media). List files stored in the media library (newest first). Filter by folderId, fileType (image|video|audio|document) or search (file-name contains). " +
      "Each item has id, mediaId, name, mimeType, fileType, size, folderId, createdAt, permanentUrl (never expires) and url (= permanentUrl, or an expiring link when ttlHours is given). " +
      "Returns { items, count, total, limit, offset }. For the content of a text file use gambot_library_get_file with includeContent=true.",
    inputSchema: {
      folderId: z.string().optional(),
      fileType: z.enum(["image", "video", "audio", "document"]).optional(),
      search: z.string().optional().describe("Only files whose name contains this text."),
      limit: z.number().int().min(1).max(100).optional().describe("Default 50."),
      offset: z.number().int().min(0).optional(),
      ttlHours: z.number().min(0).max(168).optional().describe("Return expiring links valid this many hours (1-168). Omit = permanent links."),
    },
    run: (c, a) =>
      c.get("/library/files", {
        folderId: a.folderId,
        fileType: a.fileType,
        q: a.search,
        limit: a.limit,
        offset: a.offset,
        ttlHours: a.ttlHours,
      }),
  },
  {
    name: "gambot_library_get_file",
    title: "MEDIA LIBRARY: get a stored file (links + optional text content)",
    description:
      "MEDIA LIBRARY tool (NOT chat media - for a file from a WhatsApp conversation use gambot_get_media_url). " +
      "Get ONE stored library file and its links by its library file `id` (from gambot_library_upload_file / gambot_library_list_files). " +
      "Links: permanentUrl never expires; ttlHours (1-168) additionally returns an EXPIRING link in `url` + expiresAt (without it `url` = permanentUrl). " +
      "includeContent=true also returns `content` = the file's text when it is a text-like file (text/*, JSON, XML) up to 512KB - this is how you READ back information you stored with gambot_library_upload_file. " +
      "Larger/binary files: download permanentUrl or url (no Authorization header needed). " +
      "Returns { id, mediaId, name, mimeType, fileType, size, url, permanentUrl, expiring, expiresAt, content? }. Errors: not_found.",
    inputSchema: {
      id: z.string().describe("Library file id."),
      ttlHours: z.number().min(0).max(168).optional().describe("Omit/0 = permanent link. 1-168 = expiring link."),
      includeContent: z.boolean().optional().describe("Return the text content of a small text file."),
    },
    run: (c, a) =>
      c.get(`/library/files/${encodeURIComponent(a.id)}`, {
        ttlHours: a.ttlHours,
        includeContent: a.includeContent ? "true" : undefined,
      }),
  },
  {
    name: "gambot_library_update_file",
    title: "MEDIA LIBRARY: replace a stored file's content (same link)",
    description:
      "MEDIA LIBRARY tool (NOT chat media). Overwrite the content of an EXISTING library file IN PLACE: the id and the permanentUrl stay the same, so everything that already points to the link now serves the new content " +
      "(ideal for keeping an online JSON/config/price list up to date). Give new content as text, contentBase64 or url; optionally rename (fileName, display only) or change contentType. " +
      "Returns the same shape as gambot_library_upload_file. Errors: not_found.",
    inputSchema: {
      id: z.string().describe("Library file id."),
      text: z.string().optional(),
      contentBase64: z.string().optional(),
      url: z.string().optional(),
      fileName: z.string().optional().describe("New display name."),
      contentType: z.string().optional(),
      ttlHours: z.number().min(0).max(168).optional().describe("Also return an expiring link valid this many hours."),
    },
    run: (c, a) => {
      const { id, ...rest } = a;
      return c.put(`/library/files/${encodeURIComponent(id)}`, rest);
    },
  },
  {
    name: "gambot_library_delete_file",
    title: "MEDIA LIBRARY: delete a stored file",
    description:
      "MEDIA LIBRARY tool (NOT chat media). Permanently delete a library file: the record AND the stored file, so its permanentUrl and any expiring links stop working. Irreversible - confirm with the user first.",
    inputSchema: { id: z.string().describe("Library file id.") },
    run: (c, a) => c.del(`/library/files/${encodeURIComponent(a.id)}`),
  },
  {
    name: "gambot_library_list_folders",
    title: "MEDIA LIBRARY: list folders",
    description: "MEDIA LIBRARY tool (NOT chat media). List the media library folders. Returns { items:[ { id, name, parentId, createdAt } ], count }. Use an id as folderId in gambot_library_upload_file / gambot_library_list_files.",
    inputSchema: {},
    run: (c) => c.get("/library/folders"),
  },
  {
    name: "gambot_library_create_folder",
    title: "MEDIA LIBRARY: create a folder",
    description: "MEDIA LIBRARY tool (NOT chat media). Create a folder in the media library (optionally inside parentId). Returns { id, name, parentId }.",
    inputSchema: {
      name: z.string(),
      parentId: z.string().optional().describe("Parent folder id; omit for the library root."),
    },
    run: (c, a) => c.post("/library/folders", { name: a.name, parentId: a.parentId }),
  },
  {
    name: "gambot_check_window",
    title: "Check 24h messaging window",
    description:
      "Check whether the 24-hour WhatsApp customer-service window is OPEN for a contact BEFORE you message them. " +
      "WhatsApp only allows free text while the window is open (i.e. the contact messaged you in the last 24h); once it's " +
      "CLOSED you MUST use an approved template. Call this whenever you're about to send a one-off message and aren't sure " +
      "the conversation is active — then route accordingly: windowOpen=true → gambot_send_text (or a template); " +
      "windowOpen=false → gambot_send_template (list options with gambot_list_templates). " +
      "Returns { phone, windowOpen, canSendFreeText, requiresTemplate, reason, recommendation, defaultTemplateId }.",
    inputSchema: { phone },
    run: (c, a) => c.get(`/conversations/${encodeURIComponent(a.phone)}/window`),
  },
  {
    name: "gambot_list_numbers",
    title: "List WhatsApp sender numbers",
    description:
      "List the organization's connected WhatsApp SENDER numbers. Call this before sending, creating a template, building a bot, " +
      "or registering a webhook whenever the organization might have more than one line. " +
      "needsSenderChoice=true means every send, campaign and bot that messages WhatsApp must pass `from` (the displayNumber, e.g. 97250…, or the phoneNumberId). " +
      "chooseNumberForTemplates=true means gambot_create_template and gambot_upload_template_media must pass `from` too, because the numbers are on different WhatsApp accounts; when it is false a template is shared by all of the numbers. " +
      "With one number both flags are false and omitting `from` uses the primary number. " +
      "Returns { count, needsSenderChoice, chooseNumberForTemplates, items:[ { phoneNumberId, displayNumber, label, isPrimary, status, defaultTemplateId } ] }.",
    inputSchema: {},
    run: (c) => c.get("/numbers"),
  },
  {
    name: "gambot_list_conversation_sla",
    title: "List conversations by response SLA",
    description:
      "List WhatsApp conversations ranked by how long the customer has been WAITING for a reply (the message-response / chat SLA). " +
      "The clock starts at the customer's last inbound message and stops on ANY reply (human or bot). Levels come from the org's " +
      "settings: 'warn' (amber) and 'breach' (red), and — when business hours are enabled — only working time is counted. " +
      "Use this to answer 'who is waiting / which chats breached SLA / who hasn't been answered'. " +
      "level: open (default = warn+breach, the actionable ones) | all | ok | warn | breach. " +
      "Returns { level, config:{ warnMinutes, breachMinutes, statuses, businessHoursEnabled }, count, total, items:[ { phone, name, " +
      "lastMessage, lastMessageTime, lastConversationStatus, waitingMinutes, level, ownerId, ownerName } ] } sorted longest-waiting first.",
    inputSchema: {
      level: z.enum(["open", "all", "ok", "warn", "breach"]).optional().describe("Default 'open' (warn+breach)."),
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().optional(),
    },
    run: (c, a) => c.get("/conversations/sla", { level: a.level, pageNumber: a.pageNumber, pageSize: a.pageSize }),
  },
  {
    name: "gambot_get_conversation_sla",
    title: "Get conversation response SLA",
    description:
      "Message-response SLA status for ONE conversation: is the customer currently waiting for a reply, for how many minutes, " +
      "and at what level (ok/warn/breach). Returns { phone, name, lastMessageDirection, lastMessageTime, lastConversationStatus, " +
      "waiting, waitingMinutes, level, ownerId, ownerName, config }.",
    inputSchema: { phone },
    run: (c, a) => c.get(`/conversations/${encodeURIComponent(a.phone)}/sla`),
  },

  // ── Templates ──────────────────────────────────────────────────────────────
  {
    name: "gambot_list_templates",
    title: "List templates",
    description: "List all WhatsApp templates for the organization.",
    inputSchema: {},
    run: (c) => c.get("/templates"),
  },
  {
    name: "gambot_template_category_guide",
    title: "Service (UTILITY) vs Marketing template guide",
    description:
      "Explains the difference between SERVICE (UTILITY) and MARKETING WhatsApp templates and how Meta decides: what makes a template qualify as UTILITY, " +
      "what makes Meta re-label it as MARKETING, why UTILITY is cheaper and less error-prone (marketing templates can fail with 131049 'healthy ecosystem' / " +
      "130472 'experiment' limits), concrete rewrite tips and generic service-template examples. It also carries the default for EVERY template: try SERVICE (UTILITY) first, because nobody can know in advance how Meta will classify it (`recommendation`). " +
      "It also carries `metaTemplateRules`: how to BUILD a template Meta accepts (a sample value for every variable, the format rules and limits, how to read Meta's verdict, what each rejection reason means). " +
      "Call it BEFORE gambot_create_template, and whenever gambot_get_message_status returns failureInfo.serviceAlternative.applies=true.",
    inputSchema: {},
    run: (c) => c.get("/templates/category-guide"),
  },
  {
    name: "gambot_get_template",
    title: "Get template",
    description:
      "Get a single template by id, including Meta's verdict: status APPROVED | PENDING | REJECTED, and the real category. " +
      "A REJECTED template carries `reason` (e.g. INVALID_FORMAT, INCORRECT_CATEGORY) and, when Meta gave one, `rejectionDetail` + `rejectionRecommendation` (Meta's own explanation of what to fix). " +
      "Fix the cause and create a new template under a new name (gambot_create_template; rules: gambot_template_category_guide → metaTemplateRules). A rejected template cannot be sent.",
    inputSchema: { templateId: z.string() },
    run: (c, a) => c.get(`/templates/${encodeURIComponent(a.templateId)}`),
  },
  {
    name: "gambot_get_template_variables",
    title: "Get template variables",
    description: "Get the dynamic variables of a template.",
    inputSchema: { templateId: z.string() },
    run: (c, a) => c.get(`/templates/${encodeURIComponent(a.templateId)}/variables`),
  },
  {
    name: "gambot_get_template_audience",
    title: "Segment a template's audience by button click",
    description:
      "Return the list of contact phone numbers for a TEMPLATE, segmented by how each contact interacted with a " +
      "button — measured ACROSS ALL SEND SOURCES (bot flows, campaigns/broadcasts, manual agent sends, and the API/MCP). " +
      "THIS is the tool for 'send to everyone who clicked button X on template T', 'who received T but never pressed X', " +
      "or 'who did we send T to'. It unifies URL/CTA button clicks (tracked links) AND quick-reply button replies " +
      "(the common bot case), so you don't have to know which send channel or button type was used.\n" +
      "modes: 'clicked' = pressed the button; 'not_clicked' = received the template but never pressed it; " +
      "'recipients' = everyone it was sent to. `button` is REQUIRED for clicked/not_clicked.\n" +
      "FOLLOW-UP: pipe the returned `phoneNumbers` straight into gambot_send_campaign (recipientPhoneNumbers) to " +
      "message that exact segment. Response also includes `counts` { recipients, clicked, notClicked }.",
    inputSchema: {
      templateId: z.string().describe("Template id (as returned by gambot_list_templates)."),
      button: z.string().optional().describe("Button label to segment by. Required for mode 'clicked'/'not_clicked'."),
      mode: z.enum(["clicked", "not_clicked", "recipients"]).optional().describe("Default 'clicked'."),
      since: z.string().optional().describe("ISO-8601 — only count sends on/after this instant."),
    },
    run: (c, a) => c.get(`/templates/${encodeURIComponent(a.templateId)}/audience`, {
      button: a.button, mode: a.mode, since: a.since,
    }),
  },
  {
    name: "gambot_create_template",
    title: "Create template",
    description:
      "Create a new WhatsApp template (submitted to Meta for approval). Name must be English, lowercase_with_underscores. " +
      "── HARD RULE, SAMPLES: EVERY {{n}} variable in the BODY (and in a HEADER text, and in a URL button's url) needs a realistic sample value in `example`, one per variable, in order: " +
      'BODY {type:"BODY",text:"Hi {{1}}, your visit is at {{2}}",example:{body_text:[["Dana","10:30"]]}} | URL button {type:"URL",text:"Track",url:"https://x.co/t/{{1}}",example:["https://x.co/t/ABC123"]}. ' +
      'Without samples Meta rejects the template within seconds as INVALID_FORMAT ("missing text samples") and it can never be used, so Gambot refuses a BODY / URL-button variable without a sample with 400 missing_examples (nothing is created). ' +
      "The other Meta format rules (a body cannot start or end with a variable, two variables cannot touch, enough fixed text around the variables, limits) are in gambot_template_category_guide → metaTemplateRules; a created template that may still break one returns `formatWarnings`. " +
      "Creating only SUBMITS the template (PENDING): check Meta's verdict with gambot_get_template (APPROVED / REJECTED). When it is REJECTED read `reason`, `rejectionDetail` and `rejectionRecommendation` (Meta's own words on what to fix), correct it and create it again under a NEW name; the account owner is also e-mailed the reason. " +
      "Components use the full Meta shape and support: a TEXT or media (IMAGE/VIDEO/DOCUMENT) HEADER, a BODY with {{1}} variables, " +
      "a FOOTER, and BUTTONS (QUICK_REPLY / URL / PHONE_NUMBER). " +
      "For a media header you can either put example.header_handle on the HEADER component yourself (upload it first with " +
      "gambot_upload_template_media), or simply pass headerMediaUrl (a public URL) and let Gambot upload it and inject the handle. " +
      "── SMART GUIDANCE — Gambot enriches your template automatically, so lean on it: " +
      "(1) LINK BUTTONS: whenever the message refers to a link/CTA (book, track, open, pay, view), ADD a URL button " +
      '({type:"URL",text:"...",url:"https://..."}) instead of pasting the raw link in the body — one-tap buttons convert far better. ' +
      "(2) CLICK TRACKING (tracking link): STATIC url-button links are auto-wrapped in a Gambot tracked short link so clicks are logged " +
      "(and can fire botomations). It's ON by default for MARKETING; you always pass the REAL destination url — Gambot swaps in the tracker. " +
      'Set "trackClicks":false on a URL button to keep the raw link, or "trackClicks":true to force tracking on a non-marketing template. ' +
      "(3) MARKETING / BROADCAST (דיוור): use category 'MARKETING' for any promotional broadcast. Its opt-out FOOTER is MANDATORY and " +
      "OWNED by Gambot — DO NOT add your own FOOTER for MARKETING; Gambot adds a localized opt-out footer (Hebrew 'להסרה יש להשיב הסר', " +
      "else 'Reply STOP to unsubscribe') and OVERRIDES any non-opt-out footer you passed. An existing opt-out footer or a 'הסר'/'STOP' " +
      "QUICK_REPLY button is respected (no footer added). " +
      "BUT an opt-out QUICK_REPLY button does NOT unsubscribe anyone by itself - tapping it does nothing unless a bot handles the click. " +
      "When your template has one, the response carries `optOutButtonNotice` (actionRequired): you MUST then create a bot with gambot_create_bot " +
      "(trigger = that template's button click -> switchCase on {{Step_1_ButtonText}} -> GambotAction setConsent consentValue=false -> confirmation message); " +
      "gambot_create_template_button_autoreply only sends a reply and does NOT change consent. Tell the user you did it. " +
      "(4) SERVICE vs MARKETING: category 'UTILITY' (service) = a message about something the customer already did/asked (order, booking, " +
      "payment, delivery, reminder of their appointment) - cheaper and far less likely to hit Meta marketing limits (errors 131049/130472) " +
      "than MARKETING (promotion, offers, win-back, 'come back'). Meta - not us - decides the final category by CONTENT and often re-labels a " +
      "UTILITY template that sounds promotional as MARKETING (~4 in 10 in our data). The response carries `categoryGuidance` (what Meta looks for, " +
      "an AI estimate of the chance this draft is approved as UTILITY, a warning when it is likely to be re-categorized, and a `recommendation`). READ IT and tell the user. " +
      "DEFAULT = SERVICE FIRST: nobody can know in advance how Meta will classify a template (it decides by content, at approval or later, and re-labels ~4 in 10 'service' templates as MARKETING), " +
      "so whenever the message can honestly be written around the customer's own request / order / appointment / document / payment, write it that way and create it as UTILITY first - " +
      "if Meta approves it you get the cheaper category without the marketing limit; if Meta re-labels it, it simply continues as marketing. " +
      "Only a clearly promotional message (offer, discount, win-back, invitation) is created as MARKETING right away, and never dress a promotion up as service text. " +
      "After creating, re-check the real category with gambot_get_template ('category', 'categoryUpdatedByMeta') and tell the user what Meta decided. " +
      "Do not loop on rewrites: one honest service version, then accept Meta's decision. Full rules: gambot_template_category_guide. " +
      "The new template starts as PENDING (awaiting Meta approval). You do NOT have to wait for approval to SCHEDULE with it: you can " +
      "immediately call gambot_create_campaign with campaignTrigger='Scheduled' and this template's id — it just has to be APPROVED before the scheduled runAt.",
    inputSchema: {
      name: z.string(),
      language: z.string().describe("Language code, e.g. he / en"),
      category: z.enum(["MARKETING", "UTILITY", "AUTHENTICATION"]),
      components: z
        .array(z.record(z.any()))
        .describe(
          "Template components. EVERY {{n}} variable needs an example (sample value) or Meta rejects the template. Examples — " +
            'HEADER text: {type:"HEADER",format:"TEXT",text:"Hi {{1}}",example:{header_text:["Dana"]}} | ' +
            'HEADER media: {type:"HEADER",format:"IMAGE",example:{header_handle:["<handle>"]}} | ' +
            'BODY: {type:"BODY",text:"Your order {{1}} shipped",example:{body_text:[["1234"]]}} | ' +
            'FOOTER: {type:"FOOTER",text:"..."} (skip for MARKETING — Gambot owns the opt-out footer) | ' +
            'BUTTONS: {type:"BUTTONS",buttons:[{type:"QUICK_REPLY",text:"Track"},{type:"URL",text:"Open",url:"https://x.co/book"},{type:"PHONE_NUMBER",text:"Call",phone_number:"+972500000000"}]}. ' +
            'On a URL button pass the REAL destination in "url"; Gambot auto-tracks clicks (add "trackClicks":false to opt out, or "trackClicks":true to force). Prefer a URL button over a raw link in the body.'
        ),
      headerMediaUrl: z
        .string()
        .optional()
        .describe("Optional public media URL. If set, Gambot uploads it to Meta and injects the header_handle into the HEADER component."),
      headerFormat: z
        .enum(["IMAGE", "VIDEO", "DOCUMENT"])
        .optional()
        .describe("Format for headerMediaUrl (default IMAGE)."),
      gmbtMediaId: z.string().optional().describe("Optional Gambot media id (for preview)."),
      from: senderNumber,
    },
    run: (c, a) =>
      c.post("/templates", {
        name: a.name,
        language: a.language,
        category: a.category,
        components: a.components,
        ...(a.headerMediaUrl ? { headerMediaUrl: a.headerMediaUrl } : {}),
        ...(a.headerFormat ? { headerFormat: a.headerFormat } : {}),
        ...(a.gmbtMediaId ? { gmbtMediaId: a.gmbtMediaId } : {}),
        ...(a.from ? { from: a.from } : {}),
      }),
  },
  {
    name: "gambot_upload_template_media",
    title: "Upload template media",
    description:
      "Upload a public media URL (image/video/document) to Meta and get a reusable header_handle for a template's media HEADER. " +
      "Use the returned headerHandle inside a HEADER component: {type:'HEADER',format:'IMAGE',example:{header_handle:[headerHandle]}}.",
    inputSchema: {
      url: z.string().describe("Public URL of the media to upload."),
      type: z.string().optional().describe("Optional MIME type, e.g. image/png, video/mp4, application/pdf."),
      from: senderNumber,
    },
    run: (c, a) => c.post("/templates/media", { url: a.url, ...(a.type ? { type: a.type } : {}), ...(a.from ? { from: a.from } : {}) }),
  },

  // ── Contacts ───────────────────────────────────────────────────────────────
  {
    name: "gambot_get_contact_fields",
    title: "Get contact fields",
    description:
      "Get contact field definitions (base + custom/dynamic). Contacts store custom values as top-level keys — " +
      "pass them via 'customFields' on create/update.",
    inputSchema: {},
    run: (c) => c.get("/contacts/fields"),
  },
  {
    name: "gambot_list_custom_fields",
    title: "List custom fields / columns (contacts, leads, cases, orders)",
    description:
      "List the CUSTOM (dynamic) fields - the extra table columns / form fields - of one entity: contacts, leads, cases (support tickets / 'pniyot') or orders. " +
      "Returns [{ key, columnKey, label, type, options?, section }]. `key` is what you send under 'customFields' when you create/update a record. " +
      "Check this BEFORE gambot_create_custom_fields so you do not create a field that already exists.",
    inputSchema: {
      entity: z.enum(["contacts", "leads", "cases", "orders"]).describe("Which entity's custom fields to list."),
    },
    run: (c, a) => c.get("/custom-fields", { entity: a.entity }),
  },
  {
    name: "gambot_create_custom_fields",
    title: "Create custom fields / columns (contacts, leads, cases, orders)",
    description:
      "Create new custom (dynamic) fields = new columns on contacts, leads, cases (support tickets / 'pniyot') or orders - the same as the app's '+ Add column'. " +
      "The field shows up immediately as a form field AND as a table column. Create several at once with `fields`. " +
      "type: text (default) | number | date | boolean | select (select needs `options`, the list of choices). " +
      "A label that already exists on that entity is NOT created again (it comes back under `skipped` with its key). " +
      "Afterwards store values with the entity's create/update tool under 'customFields': { '<key>': value } (the response returns each field's key). " +
      "Do this only when the user asked for new columns / a place to store data that has no field yet; run gambot_list_custom_fields first.",
    inputSchema: {
      entity: z.enum(["contacts", "leads", "cases", "orders"]).describe("Which entity gets the new column(s)."),
      fields: z
        .array(
          z.object({
            label: z.string().describe("Column name as the user sees it (any language), max 80 chars."),
            type: z.enum(["text", "number", "date", "boolean", "select"]).optional().describe("Default text."),
            options: z.array(z.string()).optional().describe("Required for type 'select': the allowed choices."),
          })
        )
        .min(1)
        .max(50)
        .describe("The columns to create."),
    },
    run: (c, a) => c.post("/custom-fields", { entity: a.entity, fields: a.fields }),
  },
  {
    name: "gambot_create_contact",
    title: "Create contact",
    description:
      "Create a contact (returns the existing one if the phone is already known). " +
      "Custom/dynamic fields go under 'customFields' (see gambot_get_contact_fields for keys). " +
      "── MARKETING COMPLIANCE — always consider these when creating a contact: " +
      "• consent ('הסכמה לדיוור'): set consent=true ONLY when the person actually agreed to receive marketing " +
      "(they ticked a box / said yes / signed up). Set consent=false to record an opt-out. If you don't know, " +
      "OMIT it — never assume true. consent=false contacts are auto-excluded from every broadcast. " +
      "• source ('מקור'): where the contact/consent came from (e.g. 'website form', 'landing page', 'phone call', " +
      "'in-store', 'imported list'). Pass it whenever known — it's the audit trail for the opt-in and is stored as " +
      "both the contact's source and the consent source. " +
      "To change consent later use gambot_set_contact_consent.",
    inputSchema: {
      phoneNumber: phone,
      name: z.string().optional(),
      email: z.string().optional(),
      keys: z.array(z.string()).optional().describe("Tags/lists (default Leads)"),
      consent: z
        .boolean()
        .optional()
        .describe("Marketing consent ('הסכמה לדיוור'). true = opted-in (mailable); false = opted-out (auto-excluded from broadcasts). OMIT if unknown — never assume true."),
      source: z
        .string()
        .optional()
        .describe("Where the contact/consent came from ('מקור'), e.g. 'website form', 'phone call', 'imported list'. Recorded as the consent audit source."),
      customFields: z.record(z.any()).optional().describe("Custom field values, e.g. { city: 'תל אביב' }."),
      country: z.string().optional().describe("ISO-3166 alpha-2 (e.g. 'US','IL') to internationalize a local/national phoneNumber. Optional if the organization has a saved country (set at onboarding)."),
    },
    run: (c, a) =>
      c.post("/contacts", {
        phoneNumber: a.phoneNumber,
        name: a.name,
        email: a.email,
        keys: a.keys,
        country: a.country,
        ...(typeof a.consent === "boolean" ? { consent: a.consent } : {}),
        ...(a.source ? { source: a.source } : {}),
        ...(a.customFields ? { customFields: a.customFields } : {}),
      }),
  },
  {
    name: "gambot_list_contacts",
    title: "List / search contacts",
    description:
      "List or SEARCH the org's contacts directory (all contacts — CRM + chat), paginated and ordered by most-recent " +
      "activity. THIS is the tool for 'who are my contacts', 'find the contact named/phoned/emailed X', 'contacts tagged " +
      "VIP', 'contacts with conversation status Open', 'contacts owned by agent Y'. Each item: phoneNumber, name, email, " +
      "tags, conversationStatus (Open/In Process/Closed), conversationCategory, ownerId, ownerName, consent, isSpam, " +
      "isCtwa, lastMessage (preview), lastMessageTime, createdOn, customFields ({ fieldKey: value } of the org's custom fields that have a value). The response also includes a `summary` aggregated over " +
      "the WHOLE filtered set (not just the current page) — { total, consent:{ optedIn, optedOut, unknown }, spam, ctwa, " +
      "byStatus } — so you can answer 'how many contacts do I have / how many opted-in vs unsubscribed / how many are spam / " +
      "how many came from ads' from ONE call without paging. For ONE contact's full record use gambot_get_contact; for " +
      "ad-sourced contacts only use gambot_list_ctwa_contacts; for chat threads use gambot_list_conversations. " +
      "Returns { pageNumber, pageSize, count, total, summary, items }.",
    inputSchema: {
      search: z.string().optional().describe("Match name, phone or email (case-insensitive)."),
      tag: z.string().optional().describe("Only contacts carrying this tag (from `keys`)."),
      status: z.enum(["Open", "In Process", "Closed"]).optional().describe("Only contacts with this conversation status."),
      category: z.string().optional().describe("Only contacts with this conversation category."),
      ownerId: z.string().optional().describe("Only contacts owned by this user (uID)."),
      includeSpam: z.boolean().optional().describe("Include spam-flagged contacts (default false)."),
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional().describe("Default 50, max 200."),
    },
    run: (c, a) => c.get("/contacts", {
      search: a.search, tag: a.tag, status: a.status, category: a.category,
      ownerId: a.ownerId, includeSpam: a.includeSpam, pageNumber: a.pageNumber, pageSize: a.pageSize,
    }),
  },
  {
    name: "gambot_get_contact",
    title: "Get contact",
    description:
      "Fetch a contact by phone number. The response carries the contact's MARKETING-CONSENT status:\n" +
      "• consent=true → opted-in to marketing ('הסכמה לדיוור'); consent=false → opted-out/unsubscribed " +
      "('ביקש/ה הסרה', auto-excluded from broadcasts); consent=null → unknown/never set (still mailable).\n" +
      "• isSpam=true → marked as spam/blocked (also auto-excluded).\n" +
      "It also returns the contact's tags (`keys`), conversation status (`lastConversationStatus`: Open/In Process/Closed) " +
      "and category (`lastConversationCategory`). " +
      "Use gambot_set_contact_consent to opt a contact in/out, and gambot_mark_contact_spam to flag spam. " +
      "When the contact came from a Click-to-WhatsApp (CTWA) ad, the response also carries the referral/ad fields " +
      "(referralSourceId, referralHeadline, referralPlatform, etc.). " +
      "`customFields` holds the values of the org's custom (dynamic) fields as { fieldKey: value } (only fields that have a value); " +
      "see gambot_list_custom_fields / gambot_get_contact_fields for their labels and types.",
    inputSchema: { phone },
    run: (c, a) => c.get(`/contacts/${encodeURIComponent(a.phone)}`),
  },
  {
    name: "gambot_set_contact_consent",
    title: "Set contact marketing consent",
    description:
      "Set a contact's marketing-consent status ('הסכמה לדיוור'). " +
      "consent=true opts the contact IN (mailable); consent=false opts them OUT / unsubscribes them — after which " +
      "they are automatically excluded from ALL future broadcasts (campaigns). " +
      "Use this to record an opt-out the customer requested off-platform (phone call, email, web form), " +
      "or to re-enable a contact who gave fresh consent. Recipients can also opt out themselves by replying " +
      "הסר/stop/unsubscribe. Optionally pass a 'source' note for the audit trail.",
    inputSchema: {
      phone,
      consent: z.boolean().describe("true = opted-in (mailable); false = opted-out / unsubscribed."),
      source: z.string().optional().describe("Free-text note on where the consent/opt-out came from, e.g. 'phone call', 'web form'."),
    },
    run: (c, a) =>
      c.post(`/contacts/${encodeURIComponent(a.phone)}/consent`, {
        consent: a.consent,
        source: a.source,
      }),
  },
  {
    name: "gambot_mark_contact_spam",
    title: "Mark / unmark contact as spam",
    description:
      "Mark a contact as spam (isSpam=true) or clear the flag (isSpam=false). " +
      "Marking as spam also opts the contact out of marketing (consent=false), so they are excluded from " +
      "broadcasts and hidden from the active chat list. Unmarking spam does NOT automatically restore marketing consent — " +
      "use gambot_set_contact_consent for that.",
    inputSchema: {
      phone,
      isSpam: z.boolean().describe("true = mark as spam (and opt-out); false = clear the spam flag."),
    },
    run: (c, a) =>
      c.post(`/contacts/${encodeURIComponent(a.phone)}/spam`, { isSpam: a.isSpam }),
  },
  {
    name: "gambot_list_ctwa_contacts",
    title: "List CTWA (ad) contacts",
    description:
      "List the contacts that were created from a Click-to-WhatsApp (CTWA) ad / Meta referral — i.e. people who " +
      "messaged the business by tapping an ad on Facebook/Instagram — each enriched with the originating ad info. " +
      "Filter by a single ad (adId = referralSourceId), by sourceType ('ad' | 'post'), and/or a creation date range " +
      "(dateFrom/dateTo, yyyy-MM-dd). Paginated. Each item includes: phoneNumber, name, email, ownerId, ownerName, " +
      "createdOn, keys, and a 'ctwa' object { adId, sourceType, headline, body, sourceUrl, platform, ctwaClid }. " +
      "Use gambot_analytics_ctwa for aggregate CTWA performance and the list of unique ads.",
    inputSchema: {
      adId: z.string().optional().describe("Only contacts from this ad (referralSourceId)."),
      sourceType: z.enum(["ad", "post"]).optional().describe("Referral origin. Omit for both."),
      dateFrom: z.string().optional().describe("Start date yyyy-MM-dd (inclusive, on contact creation date)."),
      dateTo: z.string().optional().describe("End date yyyy-MM-dd (inclusive)."),
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional(),
    },
    run: (c, a) =>
      c.get("/contacts/ctwa", {
        adId: a.adId,
        sourceType: a.sourceType,
        dateFrom: a.dateFrom,
        dateTo: a.dateTo,
        pageNumber: a.pageNumber,
        pageSize: a.pageSize,
      }),
  },
  {
    name: "gambot_update_contact",
    title: "Update contact",
    description: "Update a contact — only the provided fields are changed. Custom fields go under 'customFields'.",
    inputSchema: {
      phone,
      name: z.string().optional(),
      email: z.string().optional(),
      keys: z.array(z.string()).optional(),
      customFields: z.record(z.any()).optional(),
    },
    run: (c, a) =>
      c.patch(`/contacts/${encodeURIComponent(a.phone)}`, {
        name: a.name,
        email: a.email,
        keys: a.keys,
        ...(a.customFields ? { customFields: a.customFields } : {}),
      }),
  },
  {
    name: "gambot_list_tags",
    title: "List contact tags",
    description:
      "List the organization's contact TAGS (aka keys/lists) — the many-to-many labels a contact can carry and that " +
      "campaigns target via the `keys` audience filter. Use this to resolve/validate a tag name before tagging or " +
      "broadcasting. (Tags are different from a conversation CATEGORY, which is a single label per contact — see " +
      "gambot_list_conversation_categories.)",
    inputSchema: {},
    run: (c) => c.get("/contacts/tags"),
  },
  {
    name: "gambot_update_contact_tags",
    title: "Add / remove tags on a contact",
    description:
      "Add and/or remove TAGS on ONE contact, MERGING with its existing tags (safe — it never wipes the others). " +
      "Provide `add` and/or `remove` (arrays). New tags are auto-created org-wide. " +
      "To overwrite the entire tag list instead, use gambot_update_contact with `keys`. " +
      "SPECIAL TAG for the AI agent: add \"אישי - לא עסקי\" (English orgs: \"Personal - Not Business\") to a family member / friend / private contact so the Gambot AI agent never answers it " +
      "(the agent's trigger excludes that tag, and the agent itself puts it on chats it recognises as private when its ignorePersonalChats switch is on). " +
      "Remove the tag and the agent answers that contact again. Use the exact spelling.",
    inputSchema: {
      phone,
      add: z.array(z.string()).optional().describe("Tags to add."),
      remove: z.array(z.string()).optional().describe("Tags to remove."),
    },
    run: (c, a) =>
      c.post(`/contacts/${encodeURIComponent(a.phone)}/tags`, { add: a.add, remove: a.remove }),
  },
  {
    name: "gambot_assign_contact_owner",
    title: "Assign a contact's owner (hand the chat to Gambot AI / a person / nobody)",
    description:
      "Set WHO OWNS a contact's conversation - the same as 'Assign' in the chat window. The owner decides who answers: the Gambot AI agent answers only contacts whose owner is \"Gambot AI\". " +
      "owner = \"gambot_ai\" -> hand the chat (back) to the AI: the agent answers the contact's NEXT message. This is the way to RETURN a chat to the AI after a human replied to it (that makes the contact unassigned/the human's) " +
      "or after the AI handed it to a human because a hand-off condition was met (the AI then stops answering that contact on purpose). " +
      "owner = \"unassigned\" -> nobody owns it (לא מוקצה). owner = a user id (uID from gambot_list_users) -> that team member; assigning a person to a contact the AI owns stops the AI for it. " +
      "Changing the owner does not send anything to the customer. Switching the AI agent off for EVERYONE (gambot_set_bot_status on the GAMBOT AI AGENT) is the user's decision only - never do it on your own; to stop it for one contact assign another owner instead.",
    inputSchema: {
      phone,
      owner: z.string().describe("\"gambot_ai\" | \"unassigned\" | a user id (from gambot_list_users)."),
    },
    run: async (c, a) => {
      const path = `/contacts/${encodeURIComponent(a.phone)}`;
      try {
        return await c.post(`${path}/owner`, { owner: a.owner });
      } catch (e: any) {
        // A server that predates the /owner route answers a bare 404 (no API error slug). Assigning to Gambot AI or a person still works through the
        // generic contact update; "unassigned" has no equivalent there, so that error is passed on.
        const missingRoute = e && e.status === 404 && !e.error;
        const key = String(a.owner || "").trim().toLowerCase();
        if (!missingRoute || key === "unassigned" || key === "none") throw e;
        const toAi = key === "gambot_ai" || key === "gambot ai" || key === "gambotai";
        return await c.patch(path, toAi ? { ownerId: "4Y1MxCp8x1UkYc1y1dkRkKzQiflK", ownerName: "Gambot AI" } : { ownerId: a.owner });
      }
    },
  },
  {
    name: "gambot_bulk_update_tags",
    title: "Bulk add / remove tags",
    description:
      "Add and/or remove TAGS across MANY contacts at once (merging with each contact's existing tags). " +
      "Choose the audience with `phones` (explicit list) and/or `fromTag` (apply to every contact that currently has " +
      "that tag — e.g. re-tag a whole group). Provide `add` and/or `remove`. Returns { requested, updated, notFound }. " +
      "Great for 'tag everyone in group A as B', 'remove tag X from these numbers', bulk segmentation, etc.",
    inputSchema: {
      phones: z.array(z.string()).optional().describe("Explicit phone numbers to update."),
      fromTag: z.string().optional().describe("Select ALL contacts that currently carry this tag."),
      add: z.array(z.string()).optional().describe("Tags to add."),
      remove: z.array(z.string()).optional().describe("Tags to remove."),
    },
    run: (c, a) =>
      c.post("/contacts/tags/bulk", { phones: a.phones, fromTag: a.fromTag, add: a.add, remove: a.remove }),
  },
  {
    name: "gambot_bulk_update_contacts",
    title: "Bulk update contacts (preview → confirm)",
    description:
      "Update MANY contacts in ONE call — e.g. 'tag every contact created this week whose name contains לקוח with דיוור', reassign an owner, set a category/consent, or write a custom field across a whole segment. " +
      "Audience: `phones` (explicit) and/or `filter` { search, tag, status, category, ownerId, includeSpam, createdFrom, createdTo (yyyy-MM-dd, on the creation date) }. " +
      "Change: `fields` { addKeys[], removeKeys[], ownerId, ownerName, category, consent, isSpam, customFields{} }. " +
      "⚠️ ALWAYS TWO STEPS — CONFIRM FIRST: call with confirm=false (default) to PREVIEW; it returns { requiresConfirmation:true, count, change, willAffect:[{phoneNumber,name,createdOn}] } and changes NOTHING. Show the user that EXACT list of who will be affected AND what will change, get their explicit approval, and ONLY THEN re-call with confirm=true. " +
      "On execution every affected contact gets a timeline note 'בוצע על ידי גמבוט באישור המשתמש' (executed by Gambot with the user's approval). Pass `approvedBy` (who approved) for the audit record.",
    inputSchema: {
      phones: z.array(z.string()).optional().describe("Explicit target phone numbers."),
      filter: z
        .object({
          search: z.string().optional().describe("Match name/phone/email (e.g. a name like 'לקוח')."),
          tag: z.string().optional(),
          status: z.enum(["Open", "In Process", "Closed"]).optional(),
          category: z.string().optional(),
          ownerId: z.string().optional(),
          includeSpam: z.boolean().optional(),
          createdFrom: z.string().optional().describe("yyyy-MM-dd, inclusive (contact creation date)."),
          createdTo: z.string().optional().describe("yyyy-MM-dd, inclusive."),
        })
        .optional(),
      fields: z.object({
        addKeys: z.array(z.string()).optional().describe("Tags to add."),
        removeKeys: z.array(z.string()).optional().describe("Tags to remove."),
        ownerId: z.string().optional(),
        ownerName: z.string().optional(),
        category: z.string().optional().describe("Conversation category ('' clears it)."),
        consent: z.boolean().optional().describe("Marketing consent."),
        isSpam: z.boolean().optional(),
        customFields: z.record(z.any()).optional().describe("Custom field values to set, e.g. { city:'תל אביב' }."),
      }),
      confirm: z.boolean().optional().describe("Leave false/omitted to PREVIEW (no changes). Set true ONLY after the user approved the previewed list."),
      approvedBy: z.string().optional().describe("Who approved the action (recorded in the audit note)."),
    },
    run: (c, a) =>
      c.post("/contacts/bulk-update", { phones: a.phones, filter: a.filter, fields: a.fields, confirm: a.confirm, approvedBy: a.approvedBy }),
  },
  {
    name: "gambot_bulk_update_leads",
    title: "Bulk update leads (preview → confirm)",
    description:
      "Update MANY leads in ONE call — e.g. move a segment to a stage, change status/priority/owner, or write a custom field across many leads. " +
      "Audience: `ids` (explicit lead ids) and/or `filter` { search, createdFrom, createdTo (yyyy-MM-dd on createdOn) }. " +
      "Change: `fields` — any base lead field (status, stageId, priority, ownerId, ownerName, source…) plus nested customFields{} (merged, never wiped). " +
      "⚠️ ALWAYS TWO STEPS — CONFIRM FIRST: call with confirm=false (default) to PREVIEW; it returns { requiresConfirmation:true, count, change, willAffect:[{id,title,contactName,createdOn}] } and changes NOTHING. Show the user that EXACT list + what will change, get explicit approval, then re-call with confirm=true. " +
      "Each affected lead's contact gets a timeline note 'בוצע על ידי גמבוט באישור המשתמש'. Pass `approvedBy` for the audit record.",
    inputSchema: {
      ids: z.array(z.string()).optional().describe("Explicit lead ids."),
      filter: z
        .object({
          search: z.string().optional().describe("Match title/contactName/contactPhone/source."),
          createdFrom: z.string().optional().describe("yyyy-MM-dd, inclusive."),
          createdTo: z.string().optional().describe("yyyy-MM-dd, inclusive."),
        })
        .optional(),
      fields: z.record(z.any()).describe("Fields to set on each lead, e.g. { status:'...', stageId:'...', customFields:{...} }."),
      confirm: z.boolean().optional().describe("Leave false/omitted to PREVIEW (no changes). Set true ONLY after the user approved the previewed list."),
      approvedBy: z.string().optional().describe("Who approved the action (recorded in the audit note)."),
    },
    run: (c, a) =>
      c.post("/leads/bulk-update", { ids: a.ids, filter: a.filter, fields: a.fields, confirm: a.confirm, approvedBy: a.approvedBy }),
  },
  {
    name: "gambot_list_conversation_categories",
    title: "List conversation categories",
    description:
      "List the organization's conversation CATEGORIES (labels). A contact has AT MOST ONE category " +
      "(lastConversationCategory) — a single classification for routing/pipeline, unlike tags which are many-to-many. " +
      "Use before gambot_set_contact_category.",
    inputSchema: {},
    run: (c) => c.get("/contacts/categories"),
  },
  {
    name: "gambot_set_contact_category",
    title: "Set contact conversation category",
    description:
      "Set a contact's conversation CATEGORY (single label). Pass an empty string to clear it. " +
      "See gambot_list_conversation_categories for the available labels. This is distinct from tags " +
      "(use gambot_update_contact_tags for many-to-many tags).",
    inputSchema: {
      phone,
      category: z.string().describe("Category label; empty string clears it."),
    },
    run: (c, a) => c.post(`/contacts/${encodeURIComponent(a.phone)}/category`, { category: a.category }),
  },
  {
    name: "gambot_set_conversation_status",
    title: "Set conversation status",
    description:
      "Set a contact's conversation STATUS — one of 'Open', 'In Process', 'Closed'. This is the same status the chat " +
      "sidebar and status filters use (setting it also syncs the underlying conversation). Use to close/reopen a " +
      "conversation or move it into processing from an external workflow.",
    inputSchema: {
      phone,
      status: z.enum(["Open", "In Process", "Closed"]).describe("New conversation status."),
    },
    run: (c, a) => c.post(`/contacts/${encodeURIComponent(a.phone)}/status`, { status: a.status }),
  },

  // ── Leads ──────────────────────────────────────────────────────────────────
  {
    name: "gambot_get_lead_fields",
    title: "Get lead fields",
    description:
      "Get lead field definitions: { baseFields, customFields }. Custom lead values are stored under a nested " +
      "'customFields' map — pass them the same way on create/update.",
    inputSchema: {},
    run: (c) => c.get("/leads/fields"),
  },
  {
    name: "gambot_create_lead",
    title: "Create lead",
    description:
      "Create a CRM lead (contact created if missing, optional template send). Accepts all base lead fields " +
      "plus a nested 'customFields' object. See gambot_get_lead_fields for available fields.",
    inputSchema: {
      phoneNumber: phone,
      name: z.string().optional(),
      email: z.string().optional(),
      keys: z.array(z.string()).optional(),
      title: z.string().optional(),
      value: z.string().optional(),
      currency: z.string().optional(),
      priority: z.string().optional(),
      source: z.string().optional(),
      status: z.string().optional(),
      pipelineId: z.string().optional(),
      stageId: z.string().optional(),
      companyName: z.string().optional(),
      notes: z.string().optional(),
      tags: z.array(z.string()).optional(),
      customFields: z.record(z.any()).optional().describe("Custom field values, e.g. { budget: '5000' }."),
      templateMessageData: z.record(z.any()).optional().describe("Optional welcome template to send."),
    },
    run: (c, a) => {
      const { phoneNumber, name, email, templateMessageData, ...lead } = a;
      return c.post("/leads", {
        lead: { PhoneNumber: phoneNumber, Name: name, Email: email, ...lead },
        ...(templateMessageData ? { templateMessageData } : {}),
      });
    },
  },
  {
    name: "gambot_update_lead",
    title: "Update lead",
    description:
      "Update a lead — only the provided fields are changed. Accepts any base field plus a nested 'customFields' " +
      "object (merged with existing custom values).",
    inputSchema: {
      leadId: z.string(),
      title: z.string().optional(),
      status: z.string().optional(),
      stageId: z.string().optional(),
      value: z.string().optional(),
      priority: z.string().optional(),
      notes: z.string().optional(),
      tags: z.array(z.string()).optional(),
      customFields: z.record(z.any()).optional(),
    },
    run: (c, a) => {
      const { leadId, ...rest } = a;
      return c.patch(`/leads/${encodeURIComponent(leadId)}`, rest);
    },
  },

  // ── Cases ──────────────────────────────────────────────────────────────────
  {
    name: "gambot_get_case_fields",
    title: "Get case fields",
    description:
      "Get case (פנייה) field definitions: { baseFields, customFields }. Custom case values are stored under a " +
      "nested 'customFields' map — pass them the same way on create/update.",
    inputSchema: {},
    run: (c) => c.get("/cases/fields"),
  },
  {
    name: "gambot_create_case",
    title: "Create case",
    description: "Create a case (support ticket / פנייה). Accepts base fields plus a nested 'customFields' object.",
    inputSchema: {
      subject: z.string(),
      description: z.string().optional(),
      contactPhone: z.string().optional(),
      contactName: z.string().optional(),
      priority: z.string().optional(),
      category: z.string().optional(),
      statusId: z.string().optional(),
      stageId: z.string().optional(),
      customFields: z.record(z.any()).optional(),
    },
    run: (c, a) => c.post("/cases", a),
  },
  {
    name: "gambot_update_case",
    title: "Update case",
    description:
      "Update a case — only the provided fields are changed. Accepts base fields plus a nested 'customFields' " +
      "object (merged with existing custom values).",
    inputSchema: {
      caseId: z.string(),
      subject: z.string().optional(),
      description: z.string().optional(),
      statusId: z.string().optional(),
      stageId: z.string().optional(),
      priority: z.string().optional(),
      category: z.string().optional(),
      customFields: z.record(z.any()).optional(),
    },
    run: (c, a) => {
      const { caseId, ...rest } = a;
      return c.patch(`/cases/${encodeURIComponent(caseId)}`, rest);
    },
  },

  // ── Tasks ──────────────────────────────────────────────────────────────────
  {
    name: "gambot_create_task",
    title: "Create task",
    description: "Create a task (optionally linked to a contact via contactPhone).",
    inputSchema: {
      title: z.string(),
      description: z.string().optional(),
      dueDate: z.string().optional(),
      priority: z.enum(["low", "medium", "high"]).optional(),
      contactPhone: z.string().optional(),
    },
    run: (c, a) =>
      c.post("/tasks", {
        title: a.title,
        description: a.description,
        dueDate: a.dueDate,
        priority: a.priority,
        contactPhone: a.contactPhone,
      }),
  },

  // ── Leads (read) ─────────────────────────────────────────────────────────────
  {
    name: "gambot_list_leads",
    title: "List leads",
    description: "List leads (paginated).",
    inputSchema: {
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional(),
      search: z.string().optional(),
    },
    run: (c, a) => c.get("/leads", { pageNumber: a.pageNumber, pageSize: a.pageSize, search: a.search }),
  },
  {
    name: "gambot_get_lead",
    title: "Get lead",
    description: "Get a single lead by id.",
    inputSchema: { leadId: z.string() },
    run: (c, a) => c.get(`/leads/${encodeURIComponent(a.leadId)}`),
  },

  // ── Cases (read) ─────────────────────────────────────────────────────────────
  {
    name: "gambot_list_cases",
    title: "List cases",
    description: "List cases (paginated).",
    inputSchema: {
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional(),
      search: z.string().optional(),
    },
    run: (c, a) => c.get("/cases", { pageNumber: a.pageNumber, pageSize: a.pageSize, search: a.search }),
  },
  {
    name: "gambot_get_case",
    title: "Get case",
    description: "Get a single case by id.",
    inputSchema: { caseId: z.string() },
    run: (c, a) => c.get(`/cases/${encodeURIComponent(a.caseId)}`),
  },
  {
    name: "gambot_list_case_sla",
    title: "List cases by stage SLA",
    description:
      "List cases (פניות / support tickets) ranked by their per-stage SLA — i.e. cases that have sat in their current stage " +
      "longer than the stage's target (or are about to). Use this to answer 'which cases breached SLA / are at risk / are overdue'. " +
      "'breached' = past the stage deadline; 'at_risk' = within the last 20% of the allotted time; 'ok' = within target; " +
      "'none' = the current stage has no SLA; 'resolved' = closed/resolved (clock stopped). Deadlines are business-hours-aware when enabled. " +
      "status: open (default = breached+at_risk) | all | breached | at_risk | ok | none | resolved. " +
      "Returns { status, config:{ businessHoursEnabled, stages }, count, total, items:[ { caseId, subject, contactPhone, contactName, " +
      "priority, statusId, ownerId, ownerName, stageId, stageName, stageEnteredAt, stageDueAt, slaHours, slaUnit, minutesInStage, " +
      "minutesRemaining, breached, status } ] } (breached first, then soonest to breach).",
    inputSchema: {
      status: z.enum(["open", "all", "breached", "at_risk", "ok", "none", "resolved"]).optional().describe("Default 'open' (breached+at_risk)."),
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().optional(),
    },
    run: (c, a) => c.get("/cases/sla", { status: a.status, pageNumber: a.pageNumber, pageSize: a.pageSize }),
  },

  // ── Notes (הערות) ──────────────────────────────────────────────────────────
  {
    name: "gambot_list_notes",
    title: "List / search notes",
    description:
      "Read the human-written notes (הערות) from across the CRM — the same feed as the in-app 'Notes Hub'. " +
      "Aggregates notes attached to contacts (from the chat timeline), leads and cases (פניות). " +
      "Filter by source ('contact' | 'lead' | 'case'), a date range (dateFrom/dateTo, yyyy-MM-dd; defaults to the last 30 days), " +
      "the author (userId), or a free-text search inside the note body. Paginated. " +
      "Each item includes: note, entityType, entityId, contactId, contactName, entityName, createdOn, createdById, createdByName. " +
      "Use gambot_get_entity_notes to read the notes of ONE specific contact/lead/case.",
    inputSchema: {
      source: z.enum(["contact", "lead", "case"]).optional().describe("Filter by origin. Omit for all sources."),
      dateFrom: z.string().optional().describe("Start date yyyy-MM-dd (defaults to 30 days ago when both dates omitted)."),
      dateTo: z.string().optional().describe("End date yyyy-MM-dd (inclusive)."),
      userId: z.string().optional().describe("Only notes written by this org user (their uID)."),
      search: z.string().optional().describe("Free-text match inside the note body."),
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional(),
    },
    run: (c, a) =>
      c.get("/notes", {
        source: a.source,
        dateFrom: a.dateFrom,
        dateTo: a.dateTo,
        userId: a.userId,
        search: a.search,
        pageNumber: a.pageNumber,
        pageSize: a.pageSize,
      }),
  },
  {
    name: "gambot_get_entity_notes",
    title: "Get notes for one record",
    description:
      "Read the notes (הערות) attached to a single record. entityType is 'contact', 'lead' or 'case': " +
      "for 'contact' pass the contact's phone number as entityId; for 'lead'/'case' pass the record id. " +
      "By default this follows the organization's 'Sync Notes Between Entities' setting (ON by default): a contact also returns the notes " +
      "written on its leads and cases, and a lead/case also returns its contact's notes — exactly what the user sees in the app's timeline. " +
      "Pass includeRelated=false to get ONLY the notes stored on that exact record. " +
      "Returns the notes newest-first (each with id, note, createdOn, createdById, createdByName, plus the ORIGIN entityType/entityId " +
      "the note is stored on and viaRelatedEntity=true when it came from a related record). " +
      "To edit a note use gambot_update_note with that note's id and origin entityType/entityId.",
    inputSchema: {
      entityType: z.enum(["contact", "lead", "case"]).describe("Which record type the notes belong to."),
      entityId: z.string().describe("Contact phone number (for 'contact') or the lead/case id."),
      limit: z.number().int().max(500).optional().describe("Max notes to return (default 50)."),
      includeRelated: z.boolean().optional().describe("Include notes of related entities (contact↔leads/cases). Default: follows the org setting (ON)."),
    },
    run: (c, a) =>
      c.get(`/notes/${encodeURIComponent(a.entityType)}/${encodeURIComponent(a.entityId)}`, {
        limit: a.limit,
        includeRelated: a.includeRelated,
      }),
  },
  {
    name: "gambot_add_note",
    title: "Add a note to a contact / lead / case",
    description:
      "Write a note (הערה) on a contact, lead or case — the same internal timeline note a user adds in the app (NOT a WhatsApp message to the customer). " +
      "entityType is 'contact' (entityId = the contact's phone number), 'lead' or 'case' (entityId = the record id). " +
      "The note is stored on THAT record, shows in its timeline immediately, and — when the organization's 'Sync Notes Between Entities' setting is on (default) — " +
      "also appears in the related records' timelines (a note on a lead shows on the lead's contact, and vice-versa). The record must already exist. " +
      "Shown as authored by 'Gambot MCP'. Returns { id, entityType, entityId, note, createdOn }. Keep the id if you may need to edit it with gambot_update_note.",
    inputSchema: {
      entityType: z.enum(["contact", "lead", "case"]).describe("Which record the note is written on."),
      entityId: z.string().describe("Contact phone number (for 'contact') or the lead/case id."),
      note: z.string().min(1).max(10000).describe("The note text."),
    },
    run: (c, a) =>
      c.post(`/notes/${encodeURIComponent(a.entityType)}/${encodeURIComponent(a.entityId)}`, { note: a.note }),
  },
  {
    name: "gambot_update_note",
    title: "Edit an existing note",
    description:
      "Replace the text of an existing note (הערה). Pass the note's id plus the entityType/entityId of the record the note is STORED on — " +
      "both are returned with every note by gambot_get_entity_notes / gambot_add_note (a lead note read via its contact still reports the lead as its origin). " +
      "Only user notes can be edited (never system events). The edit is stamped with the update time and 'Gambot MCP'. " +
      "Returns { id, entityType, entityId, note, updatedOn }.",
    inputSchema: {
      entityType: z.enum(["contact", "lead", "case"]).describe("Record type the note is stored on (the note's origin)."),
      entityId: z.string().describe("Contact phone number (for 'contact') or the lead/case id the note is stored on."),
      noteId: z.string().describe("The note's id (from gambot_get_entity_notes / gambot_add_note)."),
      note: z.string().min(1).max(10000).describe("The new note text (replaces the old text)."),
    },
    run: (c, a) =>
      c.post(
        `/notes/${encodeURIComponent(a.entityType)}/${encodeURIComponent(a.entityId)}/${encodeURIComponent(a.noteId)}`,
        { note: a.note }
      ),
  },

  // -- Customers (a company or private person that already BOUGHT) --------------------------------------------
  {
    name: "gambot_list_customers",
    title: "List / search customers",
    description:
      "List the organization's CUSTOMERS - companies or private people that already bought (a different record from a contact or a lead; contacts, leads, quotes, cases, invoices and orders can point at a customer). " +
      "Filter by free-text search (name or email contains it; 3+ digits also match the tax id / phone), status (active | inactive = the open / closed groups, or the id / name of one of the organization's own statuses), type (company | private), tag (exact), ownerId, city / industry (contain this text). Sorted by name; paginated with limit (1-200, default 50) + offset. " +
      "Returns { total, count, limit, offset, items:[ { id, name, type, taxId, phone, email, website, address, city, country, industry, notes, ownerId, ownerName, status, tags, customFields, primaryContactName, primaryContactPhone, contactsCount, customerSince, createdVia, createdOn, modifiedOn } ] } " +
      "(no activity timeline - use gambot_get_customer for it). Use this BEFORE creating a customer to check whether one already exists.",
    inputSchema: {
      search: z.string().optional().describe("Name / email text, or 3+ digits of a tax id / phone."),
      status: z.string().optional().describe("'active' / 'inactive' (open / closed groups) or the id / name of one of the organization's own customer statuses (gambot_get_customer_settings)."),
      type: z.enum(["company", "private"]).optional(),
      tag: z.string().optional().describe("Only customers that carry this tag (exact, case-insensitive)."),
      ownerId: z.string().optional().describe("Only customers owned by this org user id."),
      city: z.string().optional().describe("City contains this text."),
      industry: z.string().optional().describe("Industry contains this text."),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    },
    run: (c, a) => {
      // tag / ownerId / city / industry are forwarded only when given (the request is identical to before for the original filters)
      const { search, status, type, limit, offset, ...more } = a;
      return c.get("/customers", { search, status, type, limit, offset, ...more });
    },
  },
  {
    name: "gambot_get_customer",
    title: "Get customer",
    description:
      "One customer by id, including its activity timeline (created / status changes / contacts added / lead linked ...). " +
      "For the customer with everything linked to it (contacts, leads, quotes, cases, invoices, orders, tasks + totals) use gambot_get_customer_overview.",
    inputSchema: { customerId: z.string().describe("Customer id (from gambot_list_customers).") },
    run: (c, a) => c.get(`/customers/${encodeURIComponent(a.customerId)}`),
  },
  {
    name: "gambot_get_customer_overview",
    title: "Customer 360 overview",
    description:
      "The 360 view of one customer: { customer, contacts[], leads[], quotes[], cases[], invoices[], orders[], tasks[], kpis }. " +
      "kpis = { contacts, leads, quotes, cases, invoices, orders, tasks, quotesWonTotal, invoicesTotal, invoicesPaidTotal, ordersTotal }. " +
      "Each list holds the newest records (up to 200) with their key fields only - fetch a single record with its own tool when you need more. " +
      "Use it to answer 'how much did this customer buy / what is open with them'.",
    inputSchema: { customerId: z.string().describe("Customer id (from gambot_list_customers).") },
    run: (c, a) => c.get(`/customers/${encodeURIComponent(a.customerId)}/overview`),
  },
  {
    name: "gambot_create_customer",
    title: "Create customer",
    description:
      "Create a customer (a company or private person that already bought). name is required. " +
      "DUPLICATES: an existing customer with the same taxId, phone or email (checked in that order) is NOT duplicated - the call fails with DUPLICATE_CUSTOMER (HTTP 409) and data { customerId, duplicateField, customer }. " +
      "Show that customer to the user and update it (gambot_update_customer) instead; pass allowDuplicate=true only when the user explicitly wants a second record. " +
      "If the person already exists as a contact or lead, prefer gambot_convert_contact_to_customer / gambot_convert_lead_to_customer (they keep the link). " +
      "Returns { customerId, customer }; the customer is stored with createdVia='api'.",
    inputSchema: {
      ...customerFields,
      allowDuplicate: z.boolean().optional().describe("Create even when a customer with the same taxId / phone / email exists (default false)."),
    },
    run: (c, a) => c.post("/customers", a),
  },
  {
    name: "gambot_update_customer",
    title: "Update customer",
    description:
      "Update a customer - only the fields you pass change (send an empty string to clear a text field; customFields are merged key by key; tags REPLACES the list). " +
      "Changing taxId / phone / email to a value that belongs to ANOTHER customer fails with DUPLICATE_CUSTOMER (HTTP 409) unless allowDuplicate=true. " +
      "A status or name change is recorded in the customer's timeline (a rename is propagated to the linked contacts and records). Returns { customerId, customer }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      ...customerFields,
      allowDuplicate: z.boolean().optional().describe("Allow a taxId / phone / email that another customer already has (default false)."),
    },
    run: (c, a) => {
      const { customerId, ...rest } = a;
      return c.patch(`/customers/${encodeURIComponent(customerId)}`, rest);
    },
  },
  {
    name: "gambot_delete_customer",
    title: "Delete customer",
    description:
      "Delete a customer. Its contacts, leads, quotes, cases, invoices and orders are NOT deleted - they are only detached from it (customerId cleared). " +
      "Cannot be undone: confirm with the user first. To just stop treating someone as active, set status='inactive' with gambot_update_customer instead.",
    inputSchema: { customerId: z.string().describe("Customer id (from gambot_list_customers).") },
    run: (c, a) => c.del(`/customers/${encodeURIComponent(a.customerId)}`),
  },
  {
    name: "gambot_list_customer_contacts",
    title: "List a customer's contacts",
    description:
      "The contacts (people / WhatsApp numbers) that belong to a customer. Returns { customerId, count, items:[ { id, phoneNumber, name, email, ownerName } ] }.",
    inputSchema: { customerId: z.string().describe("Customer id (from gambot_list_customers).") },
    run: (c, a) => c.get(`/customers/${encodeURIComponent(a.customerId)}/contacts`),
  },
  {
    name: "gambot_link_customer_contact",
    title: "Link a contact to a customer",
    description:
      "Put an EXISTING contact under a customer (a contact that belonged to another customer is moved) and attach the contact's leads / quotes / cases / invoices / orders that have no customer yet. " +
      "The contact must already exist (gambot_list_contacts / gambot_create_contact). makePrimary=true makes it the customer's primary contact (it becomes primary anyway when the customer has none). " +
      "Returns { customerId, contact:{ contactPhone, contactName } }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      phone: phone,
      makePrimary: z.boolean().optional().describe("Make this the customer's primary contact."),
      phoneCountry: z.string().optional().describe("ISO-3166 alpha-2 (e.g. 'IL') to internationalize a local number in `phone`. Optional if the organization has a saved country."),
    },
    run: (c, a) =>
      c.post(`/customers/${encodeURIComponent(a.customerId)}/contacts`, { phone: a.phone, makePrimary: a.makePrimary, phoneCountry: a.phoneCountry }),
  },
  {
    name: "gambot_unlink_customer_contact",
    title: "Remove a contact from a customer",
    description:
      "Take a contact out of a customer. The contact and its records are kept (only the customer link is cleared); nothing changes when the contact does not belong to this customer. Returns { customerId, contactPhone }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      phone: phone,
    },
    run: (c, a) => c.del(`/customers/${encodeURIComponent(a.customerId)}/contacts/${encodeURIComponent(String(a.phone).replace(/^\+/, ""))}`),
  },
  {
    name: "gambot_convert_contact_to_customer",
    title: "Convert a contact to a customer",
    description:
      "'Convert to customer' for an EXISTING contact: creates a customer from the contact's details (company or name, phone, email, tax id, owner, address) and links the contact (and its open records) to it. " +
      "Idempotent: a contact that already belongs to a customer returns that customer; a customer with the same taxId / phone / email is reused (the contact is linked to it) instead of creating a duplicate. " +
      "Pass any customer field to override what is taken from the contact (use customerPhone for the customer's own phone - 'phone' is the CONTACT's number). " +
      "Returns { customerId, created, note, customer } where note is 'existing_link' (contact already had a customer) or 'duplicate:<field>' (linked to a matching customer) when nothing new was created.",
    inputSchema: {
      phone: phone,
      phoneCountry: z.string().optional().describe("ISO-3166 alpha-2 (e.g. 'IL') to internationalize a local number in `phone`. Optional if the organization has a saved country."),
      ...customerBaseFields,
      customerPhone: z.string().optional().describe("The customer's own phone, when different from the contact's."),
    },
    run: (c, a) => c.post("/customers/convert-contact", a),
  },
  {
    name: "gambot_convert_lead_to_customer",
    title: "Convert a lead to a customer",
    description:
      "'Convert to customer' for an EXISTING lead (e.g. after the deal is won): converts the lead's contact (or, when the lead has no contact record, builds the customer from the lead's own fields) and links the lead to the customer. " +
      "A customer with the same taxId / phone / email is reused instead of duplicated. Pass any customer field to override the defaults (use customerPhone for the customer's own phone). " +
      "Returns { customerId, created, note, customer }.",
    inputSchema: {
      leadId: z.string().describe("Lead id (from gambot_list_leads)."),
      ...customerBaseFields,
      customerPhone: z.string().optional().describe("The customer's own phone, when different from the lead's contact."),
    },
    run: (c, a) => c.post("/customers/convert-lead", a),
  },
  {
    name: "gambot_get_customers_summary",
    title: "Customers summary (counts per status, top tags)",
    description:
      "How many customers the organization has - in total and per status - and the most used tags. Cheap: use it to answer 'how many customers / how many active / which tags are used' instead of paging through gambot_list_customers. " +
      "Returns { total, byStatus:[ { id, name, isInactive, count } ], topTags:[ { tag, count } ] }. byStatus ids are what gambot_list_customers(status) and gambot_update_customer(status) accept.",
    inputSchema: {},
    run: (c) => c.get("/customers/summary"),
  },
  {
    name: "gambot_get_customer_settings",
    title: "Customer settings (statuses, custom fields, auto-create)",
    description:
      "The organization's customer settings: statuses [{ id, name, nameEn, color, isInactive, isDefault, order }] (always includes 'active' and 'inactive'; the org may have more - pass a status id or name to gambot_create_customer / gambot_update_customer / gambot_list_customers), " +
      "customFields [{ id, label, type, options? }] (the definitions behind customer.customFields - use the id as the key), and autoCreateOnWon (true = a lead that reaches a 'won' stage becomes a customer automatically). " +
      "Call it BEFORE writing customFields or a non-default status.",
    inputSchema: {},
    run: (c) => c.get("/customers/settings"),
  },
  {
    name: "gambot_update_customer_settings",
    title: "Update customer settings (statuses, auto-create)",
    description:
      "Change the customer statuses and/or the 'create a customer when a lead is won' switch. Send at least one. " +
      "statuses REPLACES the whole list: read it with gambot_get_customer_settings, edit it, send ALL of it back and keep the id of every existing status (a status without an id is created new). 'active' and 'inactive' always exist. " +
      "A status that customers still use cannot be removed (HTTP 409 STATUS_IN_USE with data.statusesInUse) - move those customers with gambot_update_customer first. " +
      "Custom field definitions are managed in the app (Settings > Customers), not here. Returns the settings after the update.",
    inputSchema: {
      statuses: z
        .array(
          z.object({
            id: z.string().optional().describe("Keep the id of an existing status; omit it to create a new one."),
            name: z.string().describe("Status name (max 40 chars)."),
            nameEn: z.string().optional(),
            color: z.string().optional().describe("Hex color like #22c55e."),
            isInactive: z.boolean().optional().describe("true = customers in this status count as inactive."),
            isDefault: z.boolean().optional().describe("true = the status new customers get (only one)."),
          })
        )
        .min(1)
        .max(30)
        .optional()
        .describe("The complete list of statuses (max 30)."),
      autoCreateOnWon: z.boolean().optional().describe("Create a customer automatically when a lead reaches a 'won' stage."),
    },
    run: (c, a) => c.patch("/customers/settings", { statuses: a.statuses, autoCreateOnWon: a.autoCreateOnWon }),
  },
  {
    name: "gambot_add_customer_note",
    title: "Add a note to a customer",
    description:
      "Add a note to the customer's activity timeline (what the Notes box on the customer page does; it shows in gambot_get_customer -> activity). Notes are append-only here. " +
      "Use gambot_update_customer(notes) instead to change the customer's own free-text notes field. Returns { customerId, entry }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      note: z.string().min(1).max(5000).describe("The note text."),
    },
    run: (c, a) => c.post(`/customers/${encodeURIComponent(a.customerId)}/notes`, { note: a.note }),
  },
  {
    name: "gambot_create_customer_task",
    title: "Create a task for a customer",
    description:
      "Create a task linked to a customer (it appears in the customer's tasks - gambot_get_customer_overview -> tasks - and in the organization's task list). Needs the customers:write and tasks:write scopes. " +
      "title is required; dueDate is an ISO date/time; assignedToId / assignedToName set the assignee. Returns { customerId, taskId }. Change it later with gambot_update_task.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      title: z.string().min(1).describe("Task title."),
      description: z.string().optional(),
      status: z.string().optional().describe("Default 'open'."),
      priority: z.string().optional().describe("low | medium (default) | high."),
      taskType: z.string().optional().describe("Default 'general'."),
      dueDate: z.string().optional().describe("ISO date/time."),
      assignedToId: z.string().optional().describe("Org user id of the assignee."),
      assignedToName: z.string().optional(),
    },
    run: (c, a) => {
      const { customerId, ...rest } = a;
      return c.post(`/customers/${encodeURIComponent(customerId)}/tasks`, rest);
    },
  },
  {
    name: "gambot_link_customer_record",
    title: "Link a lead / quote / case / invoice / order to a customer",
    description:
      "Put ONE existing lead, quote, case, invoice or order under a customer (one that belonged to another customer is moved). The record must exist. " +
      "To attach everything a contact has at once use gambot_link_customer_contact. Returns { customerId, customerName, recordType, recordId, previousCustomerId }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      recordType: z.enum(["lead", "quote", "case", "invoice", "order"]).describe("What kind of record."),
      recordId: z.string().describe("The record's id (from gambot_list_leads / gambot_list_quotes / gambot_list_cases / gambot_list_invoices / gambot_list_orders)."),
    },
    run: (c, a) => c.post(`/customers/${encodeURIComponent(a.customerId)}/records`, { recordType: a.recordType, recordId: a.recordId }),
  },
  {
    name: "gambot_unlink_customer_record",
    title: "Remove a lead / quote / case / invoice / order from a customer",
    description:
      "Take ONE lead, quote, case, invoice or order out of a customer. Only the customer link is cleared - the record is kept; nothing changes when it does not belong to this customer. Returns { customerId, recordType, recordId }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      recordType: z.enum(["lead", "quote", "case", "invoice", "order"]).describe("What kind of record."),
      recordId: z.string().describe("The record's id."),
    },
    run: (c, a) =>
      c.del(`/customers/${encodeURIComponent(a.customerId)}/records/${encodeURIComponent(a.recordType)}/${encodeURIComponent(a.recordId)}`),
  },
  {
    name: "gambot_get_customer_linked_items",
    title: "A customer's documents, meetings, payments, forms",
    description:
      "What else is tied to a customer besides its records: e-signature documents (documents), documents generated from a template (generated), web-form submissions (webForms), WhatsApp-flow forms (flows), meetings, payments and custom-table records (records). " +
      "Ask for one section when you only need that (section) and keep limit small - every section can hold up to 100 rows. " +
      "Returns { customerId, sections:{ <name>:{ total, count, items[] } }, errors[] } (a section that failed is listed in errors; the others still return).",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      section: z.enum(["documents", "generated", "webForms", "flows", "meetings", "payments", "records"]).optional().describe("Only this section (default: all)."),
      limit: z.number().int().min(1).max(100).optional().describe("Rows per section (default 25)."),
    },
    run: (c, a) => c.get(`/customers/${encodeURIComponent(a.customerId)}/linked-items`, { section: a.section, limit: a.limit }),
  },
  {
    name: "gambot_import_customers",
    title: "Import / upsert customers in bulk",
    description:
      "Create or update many customers in one call (up to 200 rows; split bigger files into batches) - the same import as the 'Import customers' screen. " +
      "A row matches an existing customer by taxId, then phone, then email. duplicateStrategy: skip (default - leave the existing customer untouched), update (non-empty cells overwrite the existing customer) or create_new (always create). " +
      "Row fields: name (required), type, taxId, phone, email, website, address, city, country, industry, notes, status (an org status id or name), ownerName, tags (array of strings), customerSince, contactPhone (existing contacts to link - comma separated; contacts that belong to another customer are left alone), customFields { id: value }. " +
      "Imports do not fire customer automations. Returns { created, updated, skipped, failed, contactsLinked, contactsNotFound, contactsTaken, rows:[ { row, name, result: created|updated|skipped|error, customerId?, reason?, warnings? } ] }. " +
      "Show the user the counts and any error rows afterwards.",
    inputSchema: {
      rows: z
        .array(
          z
            .object({
              ...customerFields,
              name: z.string().describe("Customer name (required)."),
              contactPhone: z.string().optional().describe("Phone(s) of EXISTING contacts to link to this customer, comma separated."),
              row: z.number().int().optional().describe("Spreadsheet row number, echoed back in the result."),
            })
            .passthrough()
        )
        .min(1)
        .max(200)
        .describe("The customers (max 200)."),
      duplicateStrategy: z.enum(["skip", "update", "create_new"]).optional().describe("What to do when a row matches an existing customer (default skip)."),
    },
    run: (c, a) => c.post("/customers/import", { rows: a.rows, duplicateStrategy: a.duplicateStrategy }),
  },
  {
    name: "gambot_list_customer_files",
    title: "List a customer's files and folders",
    description:
      "The files and folders stored on a customer (the Media tab of the customer page). Always returns folders [{ id, name, color }] and customerFiles [{ id, name, url, fileType, mimeType, size, folderId, createdOn, uploadedByName }] (url = a permanent link). " +
      "include='contacts' also returns contactFiles (files uploaded to the customer's contacts) and include='chat' the media from the WhatsApp conversations of its contacts (read-only); both can be sent comma separated. limit (1-400, default 100) caps each list; counts shows the real totals. " +
      "Returns { customerId, counts, folders, customerFiles, contactFiles?, chat? }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      include: z.string().optional().describe("'contacts', 'chat' or 'contacts,chat'."),
      limit: z.number().int().min(1).max(400).optional().describe("Max rows per list (default 100)."),
    },
    run: (c, a) => c.get(`/customers/${encodeURIComponent(a.customerId)}/media`, { include: a.include, limit: a.limit }),
  },
  {
    name: "gambot_upload_customer_file",
    title: "Upload a file to a customer",
    description:
      "Store ONE file on a customer (max 50 MB). Provide the content as url (a PUBLIC http(s) link - Gambot downloads it; preferred), contentBase64, or text (for a small text file). " +
      "fileName is recommended (with its extension); contentType is detected when omitted; folderId puts it straight into one of the customer's folders (gambot_list_customer_files). " +
      "Returns { customerId, file:{ id, name, url (permanent link), fileType, mimeType, size, folderId } }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      url: z.string().optional().describe("Public http(s) URL of the file."),
      contentBase64: z.string().optional().describe("The file bytes, base64 (a data: URI is accepted). Use url for anything big."),
      text: z.string().optional().describe("Text content, for a small text file."),
      fileName: z.string().optional().describe("File name including the extension, e.g. contract.pdf."),
      contentType: z.string().optional().describe("MIME type, e.g. application/pdf."),
      folderId: z.string().optional().describe("One of the customer's folders."),
    },
    run: async (c, a) => {
      if (!a.url && !a.contentBase64 && a.text === undefined) throw new Error("Provide one of: url, contentBase64, text.");
      const { customerId, ...rest } = a;
      return c.post(`/customers/${encodeURIComponent(customerId)}/media`, rest);
    },
  },
  {
    name: "gambot_create_customer_folder",
    title: "Create a folder for a customer's files",
    description: "Create a folder on a customer (max 100 per customer; names are unique per customer, case-insensitive - FOLDER_EXISTS otherwise). Returns { customerId, folder:{ id, name, color } }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      name: z.string().min(1).max(80).describe("Folder name."),
      color: z.string().optional().describe("Hex color like #6366f1."),
    },
    run: (c, a) => c.post(`/customers/${encodeURIComponent(a.customerId)}/media/folders`, { name: a.name, color: a.color }),
  },
  {
    name: "gambot_update_customer_folder",
    title: "Rename / recolor a customer's folder",
    description: "Rename and/or recolor one of the customer's folders. Send name and/or color. Returns { customerId, folder }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      folderId: z.string().describe("Folder id (from gambot_list_customer_files)."),
      name: z.string().min(1).max(80).optional(),
      color: z.string().optional().describe("Hex color like #6366f1."),
    },
    run: (c, a) =>
      c.patch(`/customers/${encodeURIComponent(a.customerId)}/media/folders/${encodeURIComponent(a.folderId)}`, { name: a.name, color: a.color }),
  },
  {
    name: "gambot_delete_customer_folder",
    title: "Delete a customer's folder",
    description:
      "Delete one of the customer's folders. A folder that still holds files is refused (FOLDER_NOT_EMPTY, HTTP 409) - move the files out first (gambot_move_customer_files), or pass keepFiles=true to delete only the folder (its files stay with the customer, without a folder). " +
      "No file is ever deleted by this tool. Confirm with the user first. Returns { customerId, folderId }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      folderId: z.string().describe("Folder id (from gambot_list_customer_files)."),
      keepFiles: z.boolean().optional().describe("true = delete a non-empty folder; its files stay with the customer, without a folder."),
    },
    run: (c, a) =>
      c.del(`/customers/${encodeURIComponent(a.customerId)}/media/folders/${encodeURIComponent(a.folderId)}`, { keepFiles: a.keepFiles }),
  },
  {
    name: "gambot_move_customer_files",
    title: "Move customer files into a folder",
    description:
      "Put files in one of the customer's folders - or take them out of their folder (folderId = empty string). Nothing is copied or deleted. fileIds are the customer's own files (gambot_list_customer_files -> customerFiles); " +
      "to move a contact file or chat media use items [{ id, source:'contact'|'chat' }] instead. Max 200 per call. Returns { customerId, folderId, moved }.",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      folderId: z.string().describe("Target folder id, or an empty string to take the files out of their folder."),
      fileIds: z.array(z.string()).optional().describe("Ids of the customer's own files."),
      items: z
        .array(z.object({ id: z.string(), source: z.enum(["customer", "contact", "chat"]).optional().describe("Default 'customer'.") }))
        .optional()
        .describe("Files of any source: [{ id, source }]."),
    },
    run: (c, a) =>
      c.post(`/customers/${encodeURIComponent(a.customerId)}/media/move`, { folderId: a.folderId, fileIds: a.fileIds, items: a.items }),
  },
  {
    name: "gambot_delete_customer_files",
    title: "Delete files from a customer",
    description:
      "PERMANENTLY delete files that were uploaded to the customer (the stored file goes too; cannot be undone) - confirm with the user first. Max 200 per call. " +
      "Only the customer's own files are deleted; contact files and chat media are never touched. Returns { customerId, requested, deleted } (deleted < requested means some ids were not this customer's files).",
    inputSchema: {
      customerId: z.string().describe("Customer id (from gambot_list_customers)."),
      fileIds: z.array(z.string()).min(1).max(200).describe("Ids from gambot_list_customer_files -> customerFiles."),
    },
    run: (c, a) => c.post(`/customers/${encodeURIComponent(a.customerId)}/media/delete`, { fileIds: a.fileIds }),
  },

  // ── Tasks (read + update) ────────────────────────────────────────────────────
  {
    name: "gambot_list_tasks",
    title: "List tasks",
    description: "List tasks for the organization.",
    inputSchema: {},
    run: (c) => c.get("/tasks"),
  },
  {
    name: "gambot_get_task",
    title: "Get task",
    description: "Get a single task by id.",
    inputSchema: { taskId: z.string() },
    run: (c, a) => c.get(`/tasks/${encodeURIComponent(a.taskId)}`),
  },
  {
    name: "gambot_update_task",
    title: "Update task",
    description: "Update a task — only the provided fields are changed.",
    inputSchema: {
      taskId: z.string(),
      title: z.string().optional(),
      description: z.string().optional(),
      status: z.string().optional(),
      priority: z.enum(["low", "medium", "high"]).optional(),
      dueDate: z.string().optional(),
      assignedToId: z.string().optional(),
      assignedToName: z.string().optional(),
    },
    run: (c, a) => {
      const { taskId, ...rest } = a;
      return c.patch(`/tasks/${encodeURIComponent(taskId)}`, rest);
    },
  },

  // ── Quotes (הצעות מחיר) ──────────────────────────────────────────────────────
  {
    name: "gambot_create_quote",
    title: "Create quote",
    description:
      "Create a price quote. quoteData holds the quote fields (title, items, total, contact…). The quote number (prefix + counter) and the VAT mode default come from the organization's quote settings - read or change them with gambot_get_quote_settings / gambot_update_quote_settings.",
    inputSchema: { quoteData: z.record(z.any()).describe("Quote fields") },
    run: (c, a) => c.post("/quotes", a.quoteData),
  },
  {
    name: "gambot_list_quotes",
    title: "List quotes",
    description: "List price quotes (paginated).",
    inputSchema: {
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional(),
      search: z.string().optional(),
      status: z.string().optional(),
    },
    run: (c, a) => c.get("/quotes", { pageNumber: a.pageNumber, pageSize: a.pageSize, search: a.search, status: a.status }),
  },
  {
    name: "gambot_get_quote",
    title: "Get quote",
    description: "Get a single quote by id.",
    inputSchema: { quoteId: z.string() },
    run: (c, a) => c.get(`/quotes/${encodeURIComponent(a.quoteId)}`),
  },
  {
    name: "gambot_update_quote",
    title: "Update quote",
    description:
      "Update quote fields (partial). Changing status (the quote stage) also runs the organization's quote automations on the server: a quote moved to 'sent' moves its linked lead to the 'quote sent' lead stage by default, 'paid' / 'accepted' etc. per the stage's moveLead - see gambot_get_quote_settings -> automation / quoteStages[].moveLead.",
    inputSchema: { quoteId: z.string(), fields: z.record(z.any()) },
    run: (c, a) => c.patch(`/quotes/${encodeURIComponent(a.quoteId)}`, a.fields),
  },
  {
    name: "gambot_get_quote_settings",
    title: "Quote settings (document + automation)",
    description:
      "The organization's QUOTE SETTINGS in full (Settings > Quotes in the app). Returns { saved, settings, automation, quoteStages[], leadStages[] }. " +
      "settings = the DOCUMENT: logo (logoSet / logoKind / logoUrl; includeLogo=true adds the logo itself, which can be large), primaryColor, company details printed on the quote (companyName = the company name 'חברה בע\"מ', taxId, companyAddress, companyPhone, companyEmail, extraCompanyFields[]), " +
      "numbering (quotePrefix, nextQuoteNumber, nextQuoteNumberPreview), new-quote defaults (defaultTax %, defaultCurrency, defaultTerms, defaultNotes, footerText, pricesIncludeVatDefault, customerApprovalDefault, enablePaymentLink, discountPresets[], bank details), " +
      "sections = what a NEW quote shows: sections.notes / terms / shipping / bankDetails / signatureLine / salesperson (איש מכירות = the salesperson's name and details on the quote) each { enabled = the section exists in the quote editor, showByDefault = it is switched on for a new quote }, customSections[], quoteColumns (renamed / hidden columns, custom columns), " +
      "and the automation switches in their stored form (autoMarkSentOnSend, autoMoveLeadOnSend*, autoMoveLeadOnSignature*, autoMoveLeadOnApproved*, autoMoveLeadOnPaid*). " +
      "automation = the EFFECTIVE behaviour with defaults applied - trust this, not the raw switches (an organization that never opened the screen still gets the defaults): " +
      "markQuoteSentOnSend (true = sending a draft quote moves it to the 'sent' stage; DEFAULT ON in every organization), " +
      "moveLeadWhenQuoteSent { enabled, leadStageId, leadStageName, source } (the linked lead moves to the lead stage 'quote sent' / נשלחה הצעת מחיר; DEFAULT ON in every organization; source = default | stage-setting | legacy-setting | default-no-quote-stage | no-sent-stage), " +
      "moveLeadWhenSentForSignature, moveLeadWhenCustomerApproves. " +
      "quoteStages = the kanban stages of a quote [{ id, label, color, visible, moveLead:{ enabled, leadStageId, leadStageName, source }, autoInvoice }] (ids: draft, sent, accepted, awaiting_payment, paid, rejected, expired) and leadStages = the lead stages you can point a moveLead at. " +
      "The lead is never moved when it is already won / lost, already in the target stage, or (for the default 'sent' move) already further along the pipeline. " +
      "Promotions, attached PDFs, linked product rows and the catalog also live in this document but are NOT editable here (managedInTheAppOnly): use the app, or gambot_list_catalog / gambot_upsert_catalog_items for the catalog. Change settings with gambot_update_quote_settings.",
    inputSchema: {
      includeLogo: z.boolean().optional().describe("true = also return the logo image itself (a data URL, can be ~500 KB). Default false: only whether a logo is set + its URL."),
    },
    run: (c, a) => c.get("/quotes/settings", { includeLogo: a.includeLogo ? "true" : undefined }),
  },
  {
    name: "gambot_update_quote_settings",
    title: "Update quote settings (document + automation)",
    description:
      "Change the organization's quote settings. PARTIAL: send only what changes - every other setting (and the promotions / attached PDFs / catalog stored next to them) is left untouched. Strictly validated: an unknown field, an invalid lead stage id, a bad color or an oversized logo is rejected with a clear message (HTTP 400, nothing is saved). " +
      "Call gambot_get_quote_settings FIRST - it lists the current values, the valid lead stage ids (leadStages) and the quote stages. Returns { changed[], warnings[], settings } (the settings after the update, same shape as the get). " +
      "DOCUMENT: logo = an https:// URL of a public PNG / JPEG / GIF / WEBP image (max 400 KB; it is downloaded and stored, private/internal hosts are refused) or '' to remove it; companyName ('חברה בע\"מ'), taxId, companyAddress, companyPhone, companyEmail, extraCompanyFields (REPLACES the list), primaryColor (#hex). " +
      "sections.salesperson = show the salesperson (איש מכירות) on the quote: { enabled:true, showByDefault:true } shows it on every new quote; the same shape works for notes, terms, shipping, bankDetails, signatureLine. " +
      "AUTOMATION (these are DEFAULT ON in every organization, so you only need to write them to change or switch them off): " +
      "autoMarkSentOnSend (a sent draft quote moves to the 'sent' stage) and stageMoveLead { sent: { enabled:true, stageId:'<lead stage id>' } } = when a quote reaches the 'sent' stage its linked lead moves to that lead stage (default: the lead stage 'quote sent' / נשלחה הצעת מחיר; enabled:false turns the lead move off). " +
      "stageMoveLead works for every quote stage id (sent, accepted, awaiting_payment, paid, rejected, expired, or a custom stage) - e.g. { rejected: { enabled:true, stageId:'lost' } }; 'paid' maps to autoMoveLeadOnPaid* (default ON -> the won stage). " +
      "autoMoveLeadOnSignature / autoMoveLeadOnApproved (+ ...StageId) = lead moves when a quote is sent for e-signature / approved by the customer (off by default). " +
      "A lead that is already won / lost or already in the target stage is never moved. Numbering: nextQuoteNumber lower than the current one can re-issue used numbers (a warning is returned). " +
      "NOT editable here: promotions, attached PDFs, linked product rows and catalog items (the app / the catalog tools).",
    inputSchema: {
      logo: z.string().optional().describe("Company logo: https URL of a public PNG/JPEG/GIF/WEBP (max 400 KB), or '' to remove."),
      primaryColor: z.string().optional().describe("Accent color of the quote document, #rrggbb."),
      companyName: z.string().optional().describe("Company name printed on the quote (e.g. 'חברה בע\"מ'). Max 200."),
      taxId: z.string().optional().describe("Company tax / VAT id (ח.פ / עוסק מורשה) printed on the quote."),
      companyAddress: z.string().optional(),
      companyPhone: z.string().optional(),
      companyEmail: z.string().optional(),
      extraCompanyFields: z
        .array(z.object({ id: z.string().optional(), label: z.string(), value: z.string() }))
        .max(10)
        .optional()
        .describe("Extra lines under the company details, e.g. { label: 'מס׳ תיק ניכויים', value: '...' }. REPLACES the whole list (max 10)."),
      quotePrefix: z.string().optional().describe("Number prefix including its separator, e.g. 'Q-' -> Q-001. Max 20."),
      nextQuoteNumber: z.number().int().min(1).optional().describe("The counter of the next quote."),
      defaultTax: z.number().min(0).max(100).optional().describe("Default VAT percent for new quotes."),
      defaultCurrency: z.string().optional().describe("ISO currency code: ILS, USD, EUR, GBP..."),
      defaultTerms: z.string().optional().describe("Default terms text of new quotes (max 4000)."),
      defaultNotes: z.string().optional().describe("Default notes text of new quotes (max 4000)."),
      footerText: z.string().optional().describe("Footer line of the quote document (max 500)."),
      pricesIncludeVatDefault: z.boolean().optional().describe("New quotes start with prices that already include VAT."),
      customerApprovalDefault: z.boolean().optional().describe("New quotes ask the customer for approval by default."),
      enablePaymentLink: z.boolean().optional().describe("Show a payment link on the quote."),
      discountPresets: z
        .array(z.object({ label: z.string(), value: z.number().min(0), type: z.enum(["percent", "fixed"]).optional() }))
        .max(30)
        .optional()
        .describe("Quick discounts offered in the quote editor. REPLACES the list (max 30)."),
      defaultBankName: z.string().optional(),
      defaultBranchNumber: z.string().optional(),
      defaultAccountNumber: z.string().optional(),
      defaultAccountName: z.string().optional(),
      sections: z
        .object({
          notes: sectionFlags.optional(),
          terms: sectionFlags.optional(),
          shipping: sectionFlags.optional(),
          bankDetails: sectionFlags.optional(),
          signatureLine: sectionFlags.optional(),
          salesperson: sectionFlags.optional().describe("איש מכירות: the salesperson's name and details on the quote."),
        })
        .strict()
        .optional()
        .describe("What a quote shows. Only the sections / flags you send change."),
      customSections: z
        .array(z.object({ id: z.string().optional(), label: z.string(), icon: z.string().optional(), enabled: z.boolean().optional(), showByDefault: z.boolean().optional() }))
        .max(20)
        .optional()
        .describe("Your own sections of the quote. REPLACES the list (max 20)."),
      quoteColumns: z
        .object({
          labels: z.object({ description: z.string().optional(), qty: z.string().optional(), unitPrice: z.string().optional(), total: z.string().optional() }).strict().optional().describe("Rename columns."),
          hide: z.object({ qty: z.boolean().optional(), unitPrice: z.boolean().optional() }).strict().optional().describe("Hide the quantity / unit price column."),
          productText: z.enum(["collapsed", "name", "stacked", "both"]).optional().describe("How the product name + description show in a line."),
          custom: z.array(z.object({ id: z.string().optional(), label: z.string(), type: z.enum(["text", "number"]).optional() })).max(10).optional().describe("Extra columns. REPLACES the list (max 10)."),
        })
        .strict()
        .optional(),
      autoMarkSentOnSend: z.boolean().optional().describe("A sent draft quote moves to the 'sent' stage. DEFAULT true in every organization."),
      stageMoveLead: z
        .record(z.object({ enabled: z.boolean(), stageId: leadStageId.describe("A lead stage id from gambot_get_quote_settings -> leadStages ('' = none).") }).strict())
        .optional()
        .describe("Per quote stage id: when a quote reaches the stage, move its linked lead. e.g. { sent: { enabled: true, stageId: 'quote_sent' } } (the default), { sent: { enabled: false, stageId: '' } } to turn it off."),
      kanbanStages: z
        .array(
          z.object({
            id: z.string(),
            label: z.string().optional(),
            color: z.string().optional(),
            visible: z.boolean().optional(),
            moveLead: z.object({ enabled: z.boolean(), stageId: leadStageId }).strict().optional(),
            autoInvoice: z.object({ enabled: z.boolean(), docType: z.enum(["combined", "tax_invoice", "receipt", "transaction"]).optional() }).strict().optional(),
          })
        )
        .max(20)
        .optional()
        .describe("The complete list of quote stages (REPLACES it; keep the id of every existing stage - omitted properties keep their stored value). For just the lead moves prefer stageMoveLead."),
      autoMoveLeadOnSignature: z.boolean().optional().describe("Move the lead when a quote is sent for e-signature."),
      autoMoveLeadOnSignatureStageId: leadStageId,
      autoMoveLeadOnApproved: z.boolean().optional().describe("Move the lead when the customer approves the quote."),
      autoMoveLeadOnApprovedStageId: leadStageId,
      autoMoveLeadOnPaid: z.boolean().optional().describe("Move the lead when the quote is paid. DEFAULT true -> the won stage."),
      autoMoveLeadOnPaidStageId: leadStageId,
      autoMoveLeadOnSend: z.boolean().optional().describe("LEGACY (applied by the quote editor, not the server). Prefer stageMoveLead.sent."),
      autoMoveLeadOnSendStageId: leadStageId,
    },
    run: (c, a) => c.patch("/quotes/settings", a),
  },

  // -- Catalog (products / services), stock and website scan ------------------------------------------------
  {
    name: "gambot_list_catalog",
    title: "List catalog items",
    description:
      "List the organization's product/service catalog (Catalog Manager). Filter by free-text search (name/SKU/description/category) or exact category. " +
      "Returns items { id, name, description, unitPrice, sku, category, link, tags, images, customFields, isPublic } + the list of categories. Paginated (limit<=200).",
    inputSchema: {
      search: z.string().optional(),
      category: z.string().optional(),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    },
    run: (c, a) => c.get("/catalog", { search: a.search, category: a.category, limit: a.limit, offset: a.offset }),
  },
  {
    name: "gambot_get_catalog_item",
    title: "Get catalog item",
    description: "One catalog item by id, with its stock (quantity / trackStock / lowStockThreshold) when it has a SKU that is stock-tracked.",
    inputSchema: { id: z.string().describe("Catalog item id (from gambot_list_catalog).") },
    run: (c, a) => c.get(`/catalog/${encodeURIComponent(a.id)}`),
  },
  {
    name: "gambot_upsert_catalog_items",
    title: "Create / update catalog items",
    description:
      "Create or update catalog items - one or many (max 200 per call). An item is matched by id, else by SKU, else by exact name (only when no SKU is given); " +
      "no match = a new item is created (name required). Only the fields you send change on an existing item (customFields are merged key by key). " +
      "Fields: name, description, unitPrice (number), sku, category, link (product page URL), tags[], images[] (http/https URLs), customFields{}, isPublic (shown on the public catalog page; default true). " +
      "Use it for price changes, new products, category fixes. Stock quantities are NOT set here - use gambot_adjust_catalog_stock.",
    inputSchema: {
      items: z
        .array(
          z.object({
            id: z.string().optional(),
            name: z.string().optional(),
            description: z.string().optional(),
            unitPrice: z.number().min(0).optional(),
            sku: z.string().optional(),
            category: z.string().optional(),
            link: z.string().optional(),
            tags: z.array(z.string()).optional(),
            images: z.array(z.string()).optional(),
            customFields: z.record(z.any()).optional(),
            isPublic: z.boolean().optional(),
          })
        )
        .min(1)
        .max(200),
    },
    run: (c, a) => c.post("/catalog", { items: a.items }),
  },
  {
    name: "gambot_update_catalog_item",
    title: "Update one catalog item",
    description: "Partial update of ONE catalog item by id (only the fields you send change). Same fields as gambot_upsert_catalog_items.",
    inputSchema: {
      id: z.string(),
      name: z.string().optional(),
      description: z.string().optional(),
      unitPrice: z.number().min(0).optional(),
      sku: z.string().optional(),
      category: z.string().optional(),
      link: z.string().optional(),
      tags: z.array(z.string()).optional(),
      images: z.array(z.string()).optional(),
      customFields: z.record(z.any()).optional(),
      isPublic: z.boolean().optional(),
    },
    run: (c, a) => {
      const { id, ...rest } = a as Record<string, unknown>;
      return c.patch(`/catalog/${encodeURIComponent(String(id))}`, rest);
    },
  },
  {
    name: "gambot_delete_catalog_item",
    title: "Delete catalog item",
    description:
      "Remove an item from the catalog by id. Its inventory row (if any) is kept. Confirm with the user first. " +
      "Note: if the catalog is synced from a website with syncRemove, deleted-by-mistake items come back on the next scan only when they still exist on the site.",
    inputSchema: { id: z.string() },
    run: (c, a) => c.del(`/catalog/${encodeURIComponent(a.id)}`),
  },
  {
    name: "gambot_adjust_catalog_stock",
    title: "Adjust stock of a SKU",
    description:
      "Change the stock quantity of a SKU atomically (logged as a stock movement; low-stock triggers and WooCommerce/Shopify push run after). " +
      "mode 'delta' adds quantity (negative = decrease; refused if it would go below zero), mode 'set' overwrites it. A SKU with no inventory row yet gets one with stock tracking ON.",
    inputSchema: {
      sku: z.string(),
      mode: z.enum(["delta", "set"]).default("delta"),
      quantity: z.number().int(),
      note: z.string().optional(),
    },
    run: (c, a) => c.post("/catalog/stock", { sku: a.sku, mode: a.mode, quantity: a.quantity, note: a.note }),
  },
  {
    name: "gambot_get_catalog_website_scan",
    title: "Get catalog website-scan settings",
    description:
      "The saved website scan of the catalog (the shop URL, what it adds / updates / removes, the schedule and the result of the last run: lastStatus, lastMessage, lastAdded/Updated/Removed). " +
      "configured=false when none is set up yet.",
    inputSchema: {},
    run: (c) => c.get("/catalog/sync"),
  },
  {
    name: "gambot_set_catalog_website_scan",
    title: "Set up / schedule the catalog website scan",
    description:
      "Define the catalog's WEBSITE SCAN and its SCHEDULE. Gambot reads the whole product list of a WooCommerce or Shopify shop at `url` and keeps the catalog in line with it. " +
      "Partial update: fields you omit keep their saved value. " +
      "enabled=true schedules it (frequency daily|weekly|monthly, time 'HH:mm' in `timezone` [default Asia/Jerusalem], dayOfWeek 0-6 with Sunday=0 for weekly, dayOfMonth 1-31 for monthly); " +
      "enabled=false only stores the settings (use with gambot_run_catalog_website_scan for a one-time scan). " +
      "What a scan does: syncAdd = add products that are new on the site, syncUpdate = refresh name/description/SKU/category/price/images of matched items, syncRemove = remove items that came from this site and no longer exist there " +
      "(only after a COMPLETE read; never removes your manual items). syncMode 'merge' (default) or 'replace' (the catalog becomes exactly the site's list - removes manual items too: ask the user to confirm before using it). " +
      "Sites that are not WooCommerce/Shopify can't be scanned this way.",
    inputSchema: {
      url: z.string().optional().describe("Shop / site URL, https://..."),
      enabled: z.boolean().optional(),
      frequency: z.enum(["daily", "weekly", "monthly"]).optional(),
      time: z.string().optional().describe("HH:mm, 24h"),
      dayOfWeek: z.number().int().min(0).max(6).optional(),
      dayOfMonth: z.number().int().min(1).max(31).optional(),
      timezone: z.string().optional(),
      syncAdd: z.boolean().optional(),
      syncUpdate: z.boolean().optional(),
      syncRemove: z.boolean().optional(),
      syncMode: z.enum(["merge", "replace"]).optional(),
    },
    run: (c, a) => c.put("/catalog/sync", a),
  },
  {
    name: "gambot_run_catalog_website_scan",
    title: "Scan the website now",
    description:
      "Run the saved catalog website scan right now (background job - a big shop can take minutes). Poll gambot_get_catalog_website_scan for lastStatus / lastMessage. " +
      "Needs settings saved first (gambot_set_catalog_website_scan, enabled=false is fine). Applies the saved add / update / remove choices to the live catalog, so confirm with the user if syncRemove or replace is on.",
    inputSchema: {},
    run: (c) => c.post("/catalog/sync/run", {}),
  },
  {
    name: "gambot_scan_catalog_product_pages",
    title: "Scan catalog product pages (extra scan)",
    description:
      "'Extra scan': reads each catalog item's own product page (its `link`) for add-ons, delivery & installation, dimensions, plus whatever the prompt asks for " +
      "(e.g. 'warranty period and available colors'). Saved on the items and reused by later syncs. Background job. Items without a link are skipped.",
    inputSchema: { prompt: z.string().optional().describe("Extra things to bring from each product page; empty = the built-in extras only.") },
    run: (c, a) => c.post("/catalog/scan-pages", { prompt: a.prompt ?? "" }),
  },

  // ── Invoices (חשבוניות) ──────────────────────────────────────────────────────
  {
    name: "gambot_create_invoice",
    title: "Create invoice",
    description: "Create an invoice draft. invoiceData holds the invoice fields.",
    inputSchema: { invoiceData: z.record(z.any()).describe("Invoice fields") },
    run: (c, a) => c.post("/invoices", a.invoiceData),
  },
  {
    name: "gambot_list_invoices",
    title: "List invoices",
    description: "List invoices (paginated).",
    inputSchema: {
      pageNumber: z.number().int().optional(),
      pageSize: z.number().int().max(200).optional(),
      search: z.string().optional(),
      status: z.string().optional(),
      type: z.string().optional(),
    },
    run: (c, a) =>
      c.get("/invoices", { pageNumber: a.pageNumber, pageSize: a.pageSize, search: a.search, status: a.status, type: a.type }),
  },
  {
    name: "gambot_get_invoice",
    title: "Get invoice",
    description: "Get a single invoice by id.",
    inputSchema: { invoiceId: z.string() },
    run: (c, a) => c.get(`/invoices/${encodeURIComponent(a.invoiceId)}`),
  },
  {
    name: "gambot_update_invoice",
    title: "Update invoice",
    description: "Update invoice fields (blocked once issued/locked).",
    inputSchema: { invoiceId: z.string(), fields: z.record(z.any()) },
    run: (c, a) => c.patch(`/invoices/${encodeURIComponent(a.invoiceId)}`, a.fields),
  },
  {
    name: "gambot_issue_invoice",
    title: "Issue invoice",
    description:
      "Issue a DRAFT accounting document — locks it and assigns the official sequential document number (IRREVERSIBLE; confirm with the user first). " +
      "Runs the same pipeline as the app: content validation (billing documents need ≥1 item), the legal Tax Authority guard and an automatic allocation number (מספר הקצאה) " +
      "for tax_invoice / combined whose net amount exceeds the statutory threshold (fixed by law, ₪5,000 since 1.6.2026 - gambot_get_invoice_settings -> allocationThreshold). " +
      "If the org is not connected to the Tax Authority you get error `allocation_required` — a human must connect it in Settings → Invoice settings → Tax Authority. " +
      "Returns { documentNumber, status, publicUrl (customer-facing view/download link), allocation }. To create AND issue in one call use gambot_create_accounting_document.",
    inputSchema: { invoiceId: z.string() },
    run: (c, a) => c.post(`/invoices/${encodeURIComponent(a.invoiceId)}/issue`),
  },
  {
    name: "gambot_get_invoice_settings",
    title: "Invoice settings: document, numbering, readiness, automation",
    description:
      "The organization's INVOICE (accounting document) SETTINGS in full (Settings > Invoices in the app) - read it BEFORE issuing documents and before changing anything. " +
      "Returns { saved, settings, numbering, readiness, automation, taxAuthority, managedInTheAppOnly } plus the older top-level fields (businessDetailsConfigured, companyName, taxId, vatRate, allocationThreshold, taxAuthorityConnected, nextDocumentNumbers, supportedDocTypes, orgContactEmail, docCopyEmails). " +
      "settings = the DOCUMENT and its defaults: business details printed on every document (companyName, taxId, companyAddress, companyPhone, companyEmail), design (logoSet / logoUrl - includeImages=true adds the logo and the signature images themselves, which can be large; primaryColor; template classic|modern|minimal; slogan; signatureSet + signatureName + showSignature; footerText), bank details (bankName, bankBranch, bankAccount, bankAccountHolder), vatRate, defaultTerms, defaultNotes, " +
      "orgContactName / orgContactEmail / docCopyEmails (who gets an INTERNAL copy of every document), accountantName / accountantEmail, and the monthly report (monthlyReportEnabled, monthlyReportDocTypes, monthlyReportExtraEmails). " +
      "numbering.docTypes = per document type the prefix, digits, next counter and nextNumber (e.g. INV-00057): each type has its OWN sequence; source = saved | partial | not-saved (a type without a saved series is issued with the fallback prefix INV - see readiness.warnings). " +
      "readiness = { canIssueDocuments (false until companyName is set), canIssueAllocationRequiredDocuments (needs the Tax Authority connection), blocking[], recommended[] (taxId, address, logo), warnings[] } - if readiness blocks, tell the user what a human must do in the app instead of retrying. " +
      "automation = the EFFECTIVE behaviour, in plain words: alwaysOnWhenIssuing (official number, allocation number above the legal threshold, payment tracking, the 'accounting document' trigger and invoice.issued webhook), internalCopies (recipients), autoIssueSources (which quote stage / order status / clearing payment / Botomation / API call create documents and with what defaults), monthlyReport, accountant, crmLinks (how documents relate to leads / quotes / payments) and defaultsInEveryOrganization. " +
      "Some switches are stored by the screen but NOT acted on yet (autoSendToAccountant, autoSendToAccountantOnIssue, monthlyReportDay) - the automation block says so; never promise a customer something marked active:false. " +
      "Change settings with gambot_update_invoice_settings. The Tax Authority connection, the allocation threshold (fixed by law) and the catalog are not editable through the API.",
    inputSchema: {
      includeImages: z.boolean().optional().describe("true = also return the logo and the signature images themselves (data URLs, can be hundreds of KB). Default false: only whether they are set + the logo URL."),
    },
    run: (c, a) => c.get("/invoices/settings", { includeImages: a.includeImages ? "true" : undefined }),
  },
  {
    name: "gambot_update_invoice_settings",
    title: "Update invoice settings (document, numbering, copies, accountant)",
    description:
      "Change the organization's invoice settings. PARTIAL: send only what changes - every other field of the settings document is left untouched. Strictly validated: an unknown field, a bad e-mail / color / template / prefix or an oversized image is rejected with a clear message (HTTP 400, nothing is saved). " +
      "Call gambot_get_invoice_settings FIRST. Returns { changed[], warnings[], settings } (the settings after the update, same shape as the get) - read the warnings. " +
      "Changes affect NEW documents; a document keeps the design and details it was created with. " +
      "DOCUMENT: companyName, taxId, companyAddress, companyPhone, companyEmail; logo / signature = an https:// URL of a public PNG / JPEG / GIF / WEBP (max 400 KB, downloaded and stored, private hosts refused) or a data URL, '' removes it; primaryColor (#hex); template classic | modern | minimal; slogan; signatureName; showSignature; footerText; bankName / bankBranch / bankAccount / bankAccountHolder; vatRate (0-100); defaultTerms; defaultNotes. " +
      "NUMBERING: counters = { '<docType>': { prefix?, digits?, next? } } (docTypes: order, work_order, delivery_note, return_note, tax_invoice, combined, receipt, transaction, credit_invoice, credit_receipt, purchase_order). Prefix 1-6 characters A-Z/0-9, digits 1-8. Israeli tax documents must be numbered sequentially: LOWERING next is refused unless you also send confirmLowerNumbering=true (only for a number typed by mistake, when nothing was issued with it); RAISING next skips numbers (use only when those numbers were issued elsewhere - a migration). " +
      "COPIES & ACCOUNTANT: orgContactName / orgContactEmail / docCopyEmails (array, REPLACES the list, max 20) = who gets an internal copy of every document sent to a customer; accountantName / accountantEmail; monthlyReportEnabled (the accountant, the org contact and monthlyReportExtraEmails then get a monthly report of the previous month's documents, sent on the 26th), monthlyReportDocTypes (array of doc types, [] = the default set), monthlyReportExtraEmails (array). " +
      "autoSendToAccountant / autoSendToAccountantOnIssue and monthlyReportDay are saved like the screen does but nothing acts on them yet (a warning says so). " +
      "NOT editable here: the Tax Authority connection (a human connects it in the app), the allocation threshold (fixed by law), the product catalog, and quote numbering (gambot_update_quote_settings).",
    inputSchema: {
      companyName: z.string().optional().describe("Business name printed on every document (e.g. 'חברה בע\"מ'). Required before any document can be issued. Max 200."),
      taxId: z.string().optional().describe("Business id (ח.פ / עוסק מורשה / ת.ז) printed on every tax document."),
      companyAddress: z.string().optional(),
      companyPhone: z.string().optional(),
      companyEmail: z.string().optional(),
      logo: z.string().optional().describe("Logo: https URL of a public PNG/JPEG/GIF/WEBP (max 400 KB) or a data URL, or '' to remove."),
      signature: z.string().optional().describe("Signature image (same rules as logo), or '' to remove."),
      signatureName: z.string().optional().describe("Name printed under the signature."),
      showSignature: z.boolean().optional().describe("Print the signature on documents. Default true."),
      primaryColor: z.string().optional().describe("Accent color of the documents, #rrggbb."),
      template: z.enum(["classic", "modern", "minimal"]).optional().describe("Document layout."),
      slogan: z.string().optional(),
      footerText: z.string().optional().describe("Footer line of the documents (max 500)."),
      bankName: z.string().optional(),
      bankBranch: z.string().optional(),
      bankAccount: z.string().optional(),
      bankAccountHolder: z.string().optional(),
      vatRate: z.number().min(0).max(100).optional().describe("VAT percent for new documents (18 by default)."),
      defaultTerms: z.string().optional().describe("Default terms text of new documents (max 4000)."),
      defaultNotes: z.string().optional().describe("Default notes text of new documents (max 4000)."),
      counters: z
        .record(
          z
            .object({
              prefix: z.string().optional().describe("1-6 characters, A-Z / 0-9 (upper-cased), e.g. INV."),
              digits: z.number().int().min(1).max(8).optional().describe("Zero-padding of the number."),
              next: z.number().int().min(1).optional().describe("The next number to issue. Lowering it needs confirmLowerNumbering=true."),
            })
            .strict()
        )
        .optional()
        .describe("Numbering per document type, e.g. { credit_invoice: { prefix: 'CRI', digits: 5, next: 1 } }. Only the fields you send change; a type that has no series yet gets a complete one."),
      confirmLowerNumbering: z.boolean().optional().describe("Required to LOWER a next number (re-using numbers is a tax-law problem). Do not send it unless the user confirmed."),
      orgContactName: z.string().optional(),
      orgContactEmail: z.string().optional().describe("Always gets an internal copy of every document sent to a customer. '' clears it."),
      docCopyEmails: z.array(z.string()).max(20).optional().describe("Extra recipients of an internal copy of every document (REPLACES the list)."),
      accountantName: z.string().optional(),
      accountantEmail: z.string().optional().describe("The accountant (receives the monthly report). '' clears it."),
      monthlyReportEnabled: z.boolean().optional().describe("Send the monthly documents report on the 26th (default off)."),
      monthlyReportDocTypes: z.array(z.string()).optional().describe("Document types in the monthly report ([] = default: tax_invoice, credit_invoice, combined, receipt, credit_receipt)."),
      monthlyReportExtraEmails: z.array(z.string()).max(20).optional().describe("More recipients of the monthly report (REPLACES the list)."),
      monthlyReportDay: z.number().int().min(1).max(28).optional().describe("Stored like the screen does, but the job sends on the 26th for every organization."),
      autoSendToAccountant: z.boolean().optional().describe("Stored like the screen does; nothing acts on it yet."),
      autoSendToAccountantOnIssue: z.boolean().optional().describe("Stored like the screen does; nothing acts on it yet."),
    },
    run: (c, a) => c.patch("/invoices/settings", a),
  },
  {
    name: "gambot_create_accounting_document",
    title: "Create (and issue) accounting document",
    description:
      "Create a REAL accounting document in ONE call — the same engine as the Botomation 'Accounting document' action. docType: tax_invoice (חשבונית מס, default), combined (חשבונית מס קבלה), receipt (קבלה), " +
      "transaction (חשבון עסקה), order (הזמנה), delivery_note (תעודת משלוח), work_order, purchase_order. VAT, discount and totals are computed server-side. " +
      "By default it ISSUES the document (official numbering + Tax Authority allocation number when required; IRREVERSIBLE — confirm details with the user first); issueNow=false saves a draft for human review. " +
      "sendToCustomer=true also emails it to customerEmail. combined/receipt: pass paymentMethod (bank_transfer, credit_card, cash, check, bit, paybox, paypal, app_payment, other) — one payment row for the document total is recorded. " +
      "Pass quoteId to build from an existing quote instead of items, or sourceInvoiceId to link to an invoice. Credit invoices / credit receipts are created with gambot_derive_invoice_document. " +
      "Call gambot_get_invoice_settings first to check readiness. Returns { invoiceId, documentNumber, publicUrl, allocation }.",
    inputSchema: {
      docType: z
        .enum(["tax_invoice", "combined", "receipt", "transaction", "order", "delivery_note", "work_order", "purchase_order"])
        .optional()
        .describe("Document type (default tax_invoice)."),
      customerName: z.string().optional(),
      customerPhone: z.string().optional(),
      customerEmail: z.string().optional(),
      customerCompany: z.string().optional(),
      customerTaxId: z.string().optional().describe("Customer ID / company number (ח.פ / ע.מ)."),
      items: z
        .array(
          z.object({
            description: z.string(),
            quantity: z.number().optional().describe("Default 1."),
            unitPrice: z.number().describe("Unit price (VAT excluded unless pricesIncludeVat=true)."),
            sku: z.string().optional(),
          })
        )
        .optional()
        .describe("Line items (required unless quoteId is given)."),
      pricesIncludeVat: z.boolean().optional().describe("Unit prices already include VAT (default false)."),
      vatRate: z.number().optional().describe("VAT percent (default = the org's rate, 18)."),
      currency: z.string().optional().describe("Default ILS."),
      discount: z.number().optional(),
      discountType: z.enum(["percent", "fixed"]).optional(),
      notes: z.string().optional(),
      terms: z.string().optional(),
      dueDate: z.string().optional().describe("ISO date."),
      paymentMethod: z.string().optional().describe("For combined/receipt: bank_transfer | credit_card | cash | check | bit | paybox | paypal | app_payment | other."),
      paymentReference: z.string().optional(),
      quoteId: z.string().optional().describe("Build the document from this quote."),
      sourceInvoiceId: z.string().optional().describe("Link to a source invoice (e.g. a receipt for it)."),
      issueNow: z.boolean().optional().describe("Issue immediately (default true). false ⇒ save a draft."),
      sendToCustomer: z.boolean().optional().describe("Email the issued document to customerEmail (default false)."),
    },
    run: (c, a) => c.post("/accounting-documents", a),
  },
  {
    name: "gambot_derive_invoice_document",
    title: "Create follow-up document from an invoice",
    description:
      "Create a follow-up document from an EXISTING invoice/document: a receipt (קבלה) after payment, a combined/tax invoice, a credit invoice (חשבונית זיכוי), a credit receipt, a delivery or return note. " +
      "Receipts and credits may be PARTIAL (partialAmount) — the source keeps a running balance (paidAmount / balanceDue / paymentStatus open|partial|paid); a credit cannot exceed what is still owed. " +
      "Only legally valid follow-ups are accepted (Israeli VAT law): order/work order -> delivery note, transaction invoice, tax invoice, combined; delivery note -> tax invoice, combined, return note; return note -> credit invoice; transaction invoice -> tax invoice, combined; tax invoice -> receipt (only for the open balance) or credit invoice (never a combined); combined (tax invoice + receipt) -> credit invoice only (a balance receipt only for a legacy partly-paid one); receipt -> credit receipt (refund, up to the receipt amount); a credit is never credited again. Nothing can follow a cancelled / fully credited document. " +
      "A partial credit leaves the original document valid and unchanged: it records creditedAmount + a link, and the remainder can still be credited; a full credit marks it cancelled. " +
      "Creates a DRAFT by default; issue=true also issues it (irreversible — confirm first). Returns the new invoiceId.",
    inputSchema: {
      invoiceId: z.string().describe("The source document id."),
      targetType: z
        .enum(["receipt", "combined", "tax_invoice", "credit_invoice", "credit_receipt", "delivery_note", "return_note", "transaction"])
        .describe("The document to create."),
      partialAmount: z.number().optional().describe("Partial receipt/credit amount (omit for the full remaining amount)."),
      issue: z.boolean().optional().describe("Issue it right away (default false = draft)."),
    },
    run: (c, a) => {
      const { invoiceId, ...rest } = a;
      return c.post(`/invoices/${encodeURIComponent(invoiceId)}/derive`, rest);
    },
  },

  // ── Orders (הזמנות) ──────────────────────────────────────────────────────────
  {
    name: "gambot_create_order",
    title: "Create order",
    description: "Create a store order. Body holds order fields (customer, items, total…).",
    inputSchema: { order: z.record(z.any()).describe("Order fields") },
    run: (c, a) => c.post("/orders", a.order),
  },
  {
    name: "gambot_list_orders",
    title: "List orders",
    description: "List orders (optionally filtered by status / store / date range).",
    inputSchema: {
      status: z.string().optional(),
      storeId: z.string().optional(),
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
    },
    run: (c, a) => c.get("/orders", { status: a.status, storeId: a.storeId, dateFrom: a.dateFrom, dateTo: a.dateTo }),
  },
  {
    name: "gambot_get_order",
    title: "Get order",
    description: "Get a single order by id.",
    inputSchema: { orderId: z.string() },
    run: (c, a) => c.get(`/orders/${encodeURIComponent(a.orderId)}`),
  },
  {
    name: "gambot_update_order",
    title: "Update order",
    description: "Update order fields (merge).",
    inputSchema: { orderId: z.string(), fields: z.record(z.any()) },
    run: (c, a) => c.patch(`/orders/${encodeURIComponent(a.orderId)}`, a.fields),
  },

  // ── Payment transactions (עסקאות / פירוט עסקאות) ─────────────────────────────
  {
    name: "gambot_list_transactions",
    title: "List payment transactions",
    description:
      "List payment / clearing transactions (עסקאות), newest first. Use this to answer 'what did this customer pay/owe' or to give a transaction breakdown. Each item includes amount, status (pending/paid/failed), customerName, customerPhone, description, entityType (quote/invoice/order/lead/case…), vatInclusive, amountBeforeVat, provider, paymentUrl, items[] and createdAt/paidAt. Filter by contactPhone, status or entityType.",
    inputSchema: {
      limit: z.number().int().max(500).optional(),
      contactPhone: z.string().optional().describe("Filter to one customer's phone (any format)."),
      status: z.string().optional().describe("pending | paid | failed"),
      entityType: z.string().optional().describe("quote | invoice | order | lead | case …"),
    },
    run: (c, a) => c.get("/transactions", { limit: a.limit, contactPhone: a.contactPhone, status: a.status, entityType: a.entityType }),
  },
  {
    name: "gambot_get_transaction",
    title: "Get payment transaction",
    description:
      "Get a single payment transaction by id (Firestore document id or the provider transactionId), including the full amount breakdown (amount, amountBeforeVat, vatInclusive, discount), status, customer details, linked record and items[].",
    inputSchema: { transactionId: z.string() },
    run: (c, a) => c.get(`/transactions/${encodeURIComponent(a.transactionId)}`),
  },

  // ── E-Signature documents (read) ─────────────────────────────────────────────
  {
    name: "gambot_list_signatures",
    title: "List signature documents",
    description: "List e-signature documents (newest first).",
    inputSchema: { limit: z.number().int().max(1000).optional() },
    run: (c, a) => c.get("/signatures", { limit: a.limit }),
  },
  {
    name: "gambot_get_signature",
    title: "Get signature document",
    description: "Get a single e-signature document, including its signing results.",
    inputSchema: { documentId: z.string() },
    run: (c, a) => c.get(`/signatures/${encodeURIComponent(a.documentId)}`),
  },
  {
    name: "gambot_get_signature_link",
    title: "Get signature signing link",
    description: "Get the signing link(s) to distribute for an existing signature document (one per signer). Share with signers via WhatsApp/email/SMS.",
    inputSchema: { documentId: z.string() },
    run: (c, a) => c.get(`/signatures/${encodeURIComponent(a.documentId)}/link`),
  },

  // ── Web forms (read) ─────────────────────────────────────────────────────────
  {
    name: "gambot_list_forms",
    title: "List web forms",
    description: "List web forms.",
    inputSchema: { limit: z.number().int().max(1000).optional() },
    run: (c, a) => c.get("/forms", { limit: a.limit }),
  },
  {
    name: "gambot_get_form",
    title: "Get web form",
    description: "Get a single web form definition.",
    inputSchema: { formId: z.string() },
    run: (c, a) => c.get(`/forms/${encodeURIComponent(a.formId)}`),
  },
  {
    name: "gambot_get_form_link",
    title: "Get web form public link",
    description: "Get the stable public shareable link for a web form. Distribute it to customers via WhatsApp/email/SMS/QR; all submissions land in the form's submissions.",
    inputSchema: { formId: z.string() },
    run: (c, a) => c.get(`/forms/${encodeURIComponent(a.formId)}/link`),
  },
  {
    name: "gambot_get_form_submissions",
    title: "Get web form submissions",
    description: "Get submissions (results) for a web form.",
    inputSchema: { formId: z.string(), limit: z.number().int().max(5000).optional() },
    run: (c, a) => c.get(`/forms/${encodeURIComponent(a.formId)}/submissions`, { limit: a.limit }),
  },

  // ── Document templates (read) ────────────────────────────────────────────────
  {
    name: "gambot_list_documents",
    title: "List document templates",
    description: "List document templates.",
    inputSchema: { limit: z.number().int().max(1000).optional() },
    run: (c, a) => c.get("/documents", { limit: a.limit }),
  },
  {
    name: "gambot_get_document",
    title: "Get document template",
    description: "Get a single document template.",
    inputSchema: { templateId: z.string() },
    run: (c, a) => c.get(`/documents/${encodeURIComponent(a.templateId)}`),
  },
  {
    name: "gambot_get_document_submissions",
    title: "Get document template submissions",
    description: "Get fill-only submissions generated from a document template.",
    inputSchema: { templateId: z.string(), limit: z.number().int().max(5000).optional() },
    run: (c, a) => c.get(`/documents/${encodeURIComponent(a.templateId)}/submissions`, { limit: a.limit }),
  },
  {
    name: "gambot_create_document_link",
    title: "Create document template fill link",
    description:
      "Get the public fill link (/form/ URL) of a document template. Without contactPhone/leadId/variables this is the template's ONE PERMANENT link: the same URL on every call, and template edits are applied to it automatically (public forever unless an expiry is set on the template in the UI). With pre-fill data (contactPhone/leadId/variables) a separate personal instance is created instead.",
    inputSchema: {
      templateId: z.string(),
      contactPhone: z.string().optional(),
      leadId: z.string().optional(),
      documentName: z.string().optional(),
      language: z.string().optional(),
      expiresInDays: z.number().int().optional(),
      variables: z.record(z.string()).optional(),
    },
    run: (c, a) => {
      const { templateId, ...body } = a;
      return c.post(`/documents/${encodeURIComponent(templateId)}/link`, body);
    },
  },
  {
    name: "gambot_create_signature_request",
    title: "Create & send e-signature request",
    description:
      "Create a REAL digital-signature request from a document template (list templates with gambot_list_documents) and, by default, SEND each signer their personal signing link over WhatsApp. " +
      "Required: templateId + at least one signer (signers[] with name/phone/email, or simply contactPhone [+ contactName/contactEmail]). Optional: leadId / variables to pre-fill template fields, language, expiresInDays (default 30), sequential, message (custom text placed before the link), from (sender number), send=false to only create and get the links. " +
      "Returns { documentId, signers:[{ name, phone, role, url, delivery:{ sent, messageId | error } }] }. Track the result with gambot_get_signature. " +
      "Free-text delivery needs an open 24h WhatsApp window; when delivery.error='conversation_closed' (requiresTemplate=true) the url is still returned — send it with an approved template via gambot_send_template (buttonVariables / variables) or share it another way. " +
      "Confirm the recipient with the user before sending; never guess a phone number.",
    inputSchema: {
      templateId: z.string(),
      signers: z
        .array(z.object({ name: z.string().optional(), phone: z.string().optional(), email: z.string().optional(), role: z.string().optional() }))
        .optional(),
      contactPhone: z.string().optional().describe("Single-signer shortcut (E.164)."),
      contactName: z.string().optional(),
      contactEmail: z.string().optional(),
      leadId: z.string().optional(),
      variables: z.record(z.string()).optional(),
      documentName: z.string().optional(),
      language: z.string().optional(),
      expiresInDays: z.number().int().optional(),
      sequential: z.boolean().optional().describe("Require signers to sign in order."),
      send: z.boolean().optional().describe("Default true. false = create only and return the links."),
      message: z.string().optional().describe("Custom message text; the link is appended."),
      from: senderNumber,
      country: z.string().optional(),
    },
    run: (c, a) => c.post("/signatures", a),
  },
  {
    name: "gambot_send_signature",
    title: "Send / resend signing link",
    description:
      "Send (or re-send) the signing link of an EXISTING signature document over WhatsApp. By default every signer that has a phone and has not signed yet gets their own link; pass signerRole for one signer, and/or phone to send to a different number. " +
      "Returns { documentId, signers:[{ name, role, url, delivery:{ sent, error? } }] }. Same 24h-window rule as gambot_send_text (see delivery.requiresTemplate).",
    inputSchema: {
      documentId: z.string(),
      signerRole: z.string().optional(),
      phone: z.string().optional(),
      message: z.string().optional(),
      from: senderNumber,
      country: z.string().optional(),
    },
    run: (c, a) => {
      const { documentId, ...body } = a;
      return c.post(`/signatures/${encodeURIComponent(documentId)}/send`, body);
    },
  },
  {
    name: "gambot_send_document",
    title: "Send document fill link",
    description:
      "Create a personal fill link (a digital document form) from a document template for a contact and SEND it over WhatsApp. Required: templateId + contactPhone. Optional: leadId / variables to pre-fill, documentName, language, expiresInDays, message, from. " +
      "Returns { url, documentId, delivery:{ sent, messageId | error } }; results come back via gambot_get_document_submissions. For a signature (not just a fill form) use gambot_create_signature_request. " +
      "Same 24h-window rule as gambot_send_text — on delivery.error='conversation_closed' the url is still returned.",
    inputSchema: {
      templateId: z.string(),
      contactPhone: z.string(),
      leadId: z.string().optional(),
      variables: z.record(z.string()).optional(),
      documentName: z.string().optional(),
      language: z.string().optional(),
      expiresInDays: z.number().int().optional(),
      message: z.string().optional(),
      from: senderNumber,
      country: z.string().optional(),
    },
    run: (c, a) => {
      const { templateId, ...body } = a;
      return c.post(`/documents/${encodeURIComponent(templateId)}/send`, body);
    },
  },
  {
    name: "gambot_send_form",
    title: "Send web form link",
    description:
      "Send the public link of a web form (gambot_list_forms) to a recipient over WhatsApp. Required: formId + to (E.164). Optional: message (custom text before the link), from. " +
      "Returns { url, delivery:{ sent, messageId | error } }. Submissions are read with gambot_get_form_submissions. Same 24h-window rule as gambot_send_text — on delivery.error='conversation_closed' the url is still returned.",
    inputSchema: {
      formId: z.string(),
      to: phone,
      message: z.string().optional(),
      from: senderNumber,
      country: z.string().optional(),
    },
    run: (c, a) => {
      const { formId, ...body } = a;
      return c.post(`/forms/${encodeURIComponent(formId)}/send`, body);
    },
  },

  // ── Users (management) ───────────────────────────────────────────────────────
  {
    name: "gambot_create_user",
    title: "Create (invite) user",
    description: "Create an organization user (team member). Sends a welcome email + WhatsApp invite.",
    inputSchema: {
      email: z.string().email(),
      fullName: z.string().optional(),
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      phoneNumber: z.string().optional(),
      role: z.string().optional(),
      securityRole: z.string().optional().describe("Admin / StoreManager / StoreAgent / Chat / Basic / Custom"),
      language: z.string().optional(),
    },
    run: (c, a) => c.post("/users", a),
  },
  {
    name: "gambot_list_users",
    title: "List users",
    description: "List organization users (excluding system bots).",
    inputSchema: {},
    run: (c) => c.get("/users"),
  },
  {
    name: "gambot_get_user",
    title: "Get user",
    description: "Get a single user by id.",
    inputSchema: { userId: z.string() },
    run: (c, a) => c.get(`/users/${encodeURIComponent(a.userId)}`),
  },
  {
    name: "gambot_update_user",
    title: "Update user",
    description: "Update user fields — only the provided ones are changed.",
    inputSchema: {
      userId: z.string(),
      userName: z.string().optional(),
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      fullName: z.string().optional(),
      email: z.string().optional(),
      phoneNumber: z.string().optional(),
      role: z.string().optional(),
      securityRole: z.string().optional(),
      language: z.string().optional(),
      status: z.enum(["active", "inactive"]).optional(),
    },
    run: (c, a) => {
      const { userId, ...rest } = a;
      return c.patch(`/users/${encodeURIComponent(userId)}`, rest);
    },
  },
  {
    name: "gambot_disable_user",
    title: "Disable user",
    description: "Disable a user (status = inactive).",
    inputSchema: { userId: z.string() },
    run: (c, a) => c.post(`/users/${encodeURIComponent(a.userId)}/disable`),
  },
  {
    name: "gambot_enable_user",
    title: "Enable user",
    description: "Enable a user (status = active).",
    inputSchema: { userId: z.string() },
    run: (c, a) => c.post(`/users/${encodeURIComponent(a.userId)}/enable`),
  },
  {
    name: "gambot_delete_user",
    title: "Delete user",
    description:
      "Permanently delete an organization user (removes both the auth account and the profile). This is irreversible — " +
      "prefer gambot_disable_user to just deactivate access.",
    inputSchema: { userId: z.string() },
    run: (c, a) => c.del(`/users/${encodeURIComponent(a.userId)}`),
  },

  // ── Campaigns ──────────────────────────────────────────────────────────────
  {
    name: "gambot_list_campaigns",
    title: "List campaigns",
    description: "List all broadcast campaigns for the organization.",
    inputSchema: {},
    run: (c) => c.get("/campaigns"),
  },
  {
    name: "gambot_list_scheduled_campaigns",
    title: "List scheduled campaigns",
    description: "List scheduled campaigns that are waiting to run.",
    inputSchema: {},
    run: (c) => c.get("/campaigns/scheduled"),
  },
  {
    name: "gambot_get_campaign",
    title: "Get campaign",
    description: "Get a single campaign by id.",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.get(`/campaigns/${encodeURIComponent(a.campaignId)}`),
  },
  {
    name: "gambot_get_campaign_results",
    title: "Get campaign results",
    description: "Get the run results/report for a campaign (sent/delivered/read/replies/clicks).",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.get(`/campaigns/${encodeURIComponent(a.campaignId)}/results`),
  },
  {
    name: "gambot_get_current_time",
    title: "Get current date & time",
    description:
      "Returns the REAL current date/time in a timezone (default Asia/Jerusalem) plus the UTC time and offset. Call this BEFORE scheduling " +
      "anything (gambot_create_campaign / reschedule / email campaigns) so 'today', 'in an hour', '14:30' are computed from the real clock, " +
      "not guessed. Gambot reads every runAt as LOCAL wall-clock time in the `timezone` you send with it — so use `nowLocal` from here, " +
      "keep the same `timezone` in the scheduling call, and never convert to UTC.",
    inputSchema: {
      timezone: z.string().optional().describe("IANA timezone, e.g. Asia/Jerusalem (default)."),
    },
    run: async (_c, a) => {
      const timezone = (a.timezone || "Asia/Jerusalem").trim();
      const now = new Date();
      let parts: Record<string, string>;
      try {
        parts = Object.fromEntries(
          new Intl.DateTimeFormat("en-GB", {
            timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
            hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "long",
          }).formatToParts(now).map((p) => [p.type, p.value]),
        );
      } catch {
        throw new Error(`Unknown timezone '${timezone}'. Use an IANA name such as Asia/Jerusalem.`);
      }
      const nowLocal = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
      const asIfUtc = Date.parse(nowLocal + "Z");
      const utcOffsetMinutes = Math.round((asIfUtc - Math.floor(now.getTime() / 1000) * 1000) / 60000);
      const sign = utcOffsetMinutes >= 0 ? "+" : "-";
      const abs = Math.abs(utcOffsetMinutes);
      return {
        timezone,
        nowLocal,
        weekday: parts.weekday,
        utcOffset: `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`,
        utcOffsetMinutes,
        nowUtc: now.toISOString(),
        hint: "Use nowLocal as 'now' and pass runAt as local wall-clock time (no Z / offset) together with this same timezone.",
      };
    },
  },
  {
    name: "gambot_create_campaign",
    title: "Create campaign",
    description:
      "Create a SAVED WhatsApp broadcast campaign. Use this whenever the send should be a campaign — i.e. ANY scheduled send " +
      "(one-time OR recurring is ALWAYS a campaign), or a reusable CRM-segment broadcast. For a plain immediate send to a tag/list " +
      "use gambot_send_campaign; for an Excel/CSV sheet use gambot_send_campaign_from_excel (which also saves a campaign). " +
      "After creating, run it now with gambot_run_campaign (scheduled ones run automatically at runAt). " +
      "For a template broadcast set messageType='Template' + wabaTemplateId; for free text set messageType='regular' + message " +
      "(note: a 'regular' broadcast only reaches recipients whose 24h window is open — prefer a Template for cold audiences). " +
      "Audience: recipientSource='Excel' + ExcelData, or ContactFilters (CRM segment), or legacy ContactsQuery. " +
      "Scheduling: campaignTrigger='Scheduled' + scheduleType ('once' with runAt+timezone, or 'repeated' with interval/intervalNumber/endCondition). " +
      "TIME RULES (shared contract): ALWAYS send `timezone` (IANA, e.g. Asia/Jerusalem) together with every runAt, and send runAt as the LOCAL wall-clock time " +
      "in that timezone (2026-10-14T13:30:00) — no Z, no UTC offset, no UTC conversion. Call gambot_get_current_time first to know the real 'now'. " +
      "A runAt in the past is rejected (it would fire immediately). The response's scheduling.runTimes lists every scheduled run in local time AND UTC " +
      "(plus minutesFromNow) — check it matches what the user asked and tell them the local times. " +
      "PENDING TEMPLATES: a SCHEDULED campaign MAY reference a template that is NOT yet approved (status PENDING) — it only needs to be " +
      "APPROVED by Meta before runAt. So the flow 'send this to these people on Thursday' works as: gambot_create_template → then this tool " +
      "with campaignTrigger='Scheduled' + the new template id, even while it's still pending. The response includes a non-blocking " +
      "`templateStatusWarning` when the template isn't approved yet; relay it to the user (a REJECTED template will never send).",
    inputSchema: {
      campaignName: z.string(),
      messageType: z.enum(["Template", "regular"]).describe("Template = template broadcast; regular = free text."),
      wabaTemplateId: z.string().optional().describe("Template id (required for messageType='Template')."),
      message: z.string().optional().describe("Message text (required for messageType='regular')."),
      campaignTrigger: z.enum(["Manually", "Scheduled"]).optional().describe("Manually (default) or Scheduled."),
      scheduleType: z.enum(["once", "repeated"]).optional(),
      runAt: z.string().optional().describe("First/only run datetime as LOCAL wall-clock time in `timezone`, e.g. 2026-07-01T09:00:00 — do NOT convert to UTC and do NOT append Z or an offset. A time in the past is rejected (to send now use gambot_run_campaign)."),
      timezone: z.string().optional().describe("IANA timezone, e.g. Asia/Jerusalem. ALWAYS send it with runAt / any scheduled time (if omitted, the organization's timezone is used and reported back)."),
      interval: z.enum(["Second", "Minute", "Hour", "Day", "Week", "Month", "Year"]).optional(),
      intervalNumber: z.number().optional().describe("Every N intervals (recurring)."),
      endCondition: z.record(z.any()).optional().describe("{ type: 'none'|'until'|'count', value: '...' }"),
      recipientSource: z.string().optional().describe("e.g. 'Excel'."),
      ExcelData: z.record(z.any()).optional().describe("{ recipients: [{ phone, variables:{var1:..}, rowData:{} }] }"),
      ContactFilters: z.record(z.any()).optional().describe("{ filters:[...], logic:'AND'|'OR' } CRM segment."),
      ContactsQuery: z.array(z.any()).optional().describe("Legacy keys/tags filter."),
      templateVariableQuery: z.array(z.any()).optional().describe("Maps template variables to columns/fields."),
      from: senderNumber,
      fromNumberId: senderNumber,
    },
    run: (c, a) => c.post("/campaigns", a),
  },
  {
    name: "gambot_update_campaign",
    title: "Update campaign",
    description: "Update a campaign (send the full campaign object).",
    inputSchema: {
      campaignId: z.string(),
      campaign: z.record(z.any()).describe("The full campaign object to save."),
    },
    run: (c, a) => c.post(`/campaigns/${encodeURIComponent(a.campaignId)}`, a.campaign),
  },
  {
    name: "gambot_delete_campaign",
    title: "Delete campaign",
    description: "Delete a campaign by id.",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.del(`/campaigns/${encodeURIComponent(a.campaignId)}`),
  },
  {
    name: "gambot_run_campaign",
    title: "Run campaign",
    description: "Run an existing (saved) campaign by id now (resolves recipients and executes).",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.post(`/campaigns/${encodeURIComponent(a.campaignId)}/run`),
  },
  {
    name: "gambot_list_scheduled_runs",
    title: "List a campaign's scheduled runs",
    description:
      "List the concrete SCHEDULED RUNS (occurrences) of a scheduled/recurring/block campaign — every future date it will fire, " +
      "with each occurrence's runAt, status, and (for split campaigns) the recipient batch range. Works for ALL scheduled types: " +
      "a one-time scheduled campaign (single occurrence), a recurring campaign (e.g. 'every Tuesday'), auto-split blocks, and " +
      "manually-timed blocks. Use this FIRST to get the exact runAt values, then pass one to gambot_skip_scheduled_run (turn a " +
      "single date off) or gambot_reschedule_scheduled_run (move a date). If `runs` is empty the campaign is pattern-only (simple " +
      "interval with no materialized dates) — change its pattern with gambot_update_campaign instead.",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.get(`/campaigns/${encodeURIComponent(a.campaignId)}/runs`),
  },
  {
    name: "gambot_skip_scheduled_run",
    title: "Skip / cancel a scheduled run",
    description:
      "Cancel a SINGLE upcoming occurrence of a scheduled/recurring campaign (e.g. 'skip this coming Tuesday but keep the weekly " +
      "schedule'), or cancel ALL upcoming occurrences at once. Pass `runAt` (an exact value from gambot_list_scheduled_runs, matched " +
      "to the minute) to skip just that date, OR scope='upcoming' to cancel every future run (already-sent runs are always kept). " +
      "The rest of the schedule is re-armed automatically and untouched. To remove the whole campaign entirely use gambot_delete_campaign.",
    inputSchema: {
      campaignId: z.string(),
      runAt: z.string().optional().describe("The occurrence to skip (ISO-8601, from gambot_list_scheduled_runs). Omit when using scope='upcoming'."),
      scope: z.enum(["upcoming"]).optional().describe("'upcoming' cancels ALL future occurrences (past runs kept)."),
    },
    run: (c, a) => c.post(`/campaigns/${encodeURIComponent(a.campaignId)}/runs/skip`, { runAt: a.runAt, scope: a.scope }),
  },
  {
    name: "gambot_reschedule_scheduled_run",
    title: "Move a scheduled run to a new time",
    description:
      "MOVE a single occurrence of a scheduled/recurring campaign to a new date/time, leaving every other occurrence untouched " +
      "(e.g. 'push this Tuesday's send to Wednesday'). Pass `runAt` (the existing occurrence from gambot_list_scheduled_runs, matched " +
      "to the minute) and `newRunAt` (the new datetime). The campaign's timezone is preserved.",
    inputSchema: {
      campaignId: z.string(),
      runAt: z.string().describe("Existing occurrence to move (ISO-8601, from gambot_list_scheduled_runs)."),
      newRunAt: z.string().describe("New date/time for that occurrence (ISO-8601)."),
    },
    run: (c, a) => c.post(`/campaigns/${encodeURIComponent(a.campaignId)}/runs/reschedule`, { runAt: a.runAt, newRunAt: a.newRunAt }),
  },
  {
    name: "gambot_send_campaign",
    title: "Send ad-hoc campaign",
    description:
      "IMMEDIATE 'run to a group' — send an ad-hoc broadcast NOW to a tag/segment/phone-list, WITHOUT saving a campaign. " +
      "Use this ONLY for an immediate one-off send to CONTACTS. Do NOT use it for: a schedule (once or recurring) or an Excel/CSV sheet — " +
      "those are ALWAYS saved as a campaign (use gambot_create_campaign for scheduled/recurring or CRM-segment campaigns, and " +
      "gambot_send_campaign_from_excel for a sheet).\n" +
      "TWO things are required: (1) an AUDIENCE and (2) the MESSAGE.\n" +
      "AUDIENCE — pick ONE: `keys` (send to everyone with these tags/lists, e.g. keys:['מכבי חיפה'] — the most common request 'send to tag X'), " +
      "`recipientPhoneNumbers` (explicit list), `excelRecipients` (per-recipient variables), or `filters` (advanced CRM segment). " +
      "Never send with an empty audience — if the user named a tag/list, put it in `keys`.\n" +
      "MESSAGE — you MUST set `messageType`: for a WhatsApp TEMPLATE set messageType='Template' AND `templateId` (the exact template the user chose); " +
      "for free text set messageType='regular' AND `message`. Do not leave messageType/templateId empty when the user asked to send a specific template. " +
      "Use gambot_list_templates to resolve the template name → id first if needed.\n" +
      "PREFER A TEMPLATE for broadcasts: a 'regular' free-text broadcast is delivered ONLY to recipients whose 24-hour window is open " +
      "(they messaged you in the last 24h) and SILENTLY FAILS for everyone else. Cold/one-way audiences must get a Template.\n" +
      "REGULAR-BROADCAST SAFETY (messageType='regular'): the API will NOT send it straight away — it first returns " +
      "error 'regular_window_confirmation_required' with { audienceCount, closedWindowCount, willReceive, recommendation }. " +
      "You MUST relay this to the user: tell them how many recipients (closedWindowCount) will NOT receive the message because their " +
      "24-hour window is closed, and RECOMMEND sending a template instead. Only after the user decides: either switch to a template " +
      "(messageType='Template' + templateId), or re-call this tool with confirmRegular=true to send the free text anyway (only the " +
      "open-window recipients will get it). You can also call with dryRun=true first to preview the numbers without sending.\n" +
      "Compliance is built in: contacts who opted out (consent=false — via a הסר/stop/unsubscribe reply, or set with " +
      "gambot_set_contact_consent) and contacts flagged as spam (isSpam=true) are AUTOMATICALLY excluded from the audience. " +
      "Every org also has an ACTIVE opt-out flow; the response echoes it under `optOut` (enabled=true) and your consent-to-mail under `consent`.",
    inputSchema: {
      messageType: z.enum(["Template", "regular"]).describe("REQUIRED. 'Template' = WhatsApp template broadcast (needs templateId); 'regular' = free text (needs message)."),
      templateId: z.string().optional().describe("Template id — REQUIRED when messageType='Template'. Resolve names via gambot_list_templates."),
      message: z.string().optional().describe("Free-text body — REQUIRED when messageType='regular'."),
      keys: z
        .array(z.string())
        .optional()
        .describe("Audience by tag/list: send to every contact tagged with ANY of these (e.g. ['מכבי חיפה']). Simplest way to do 'send to tag/list X'."),
      recipientPhoneNumbers: z.array(z.string()).optional().describe("Explicit phone list."),
      excelRecipients: z
        .array(z.record(z.any()))
        .optional()
        .describe("Per-recipient: [{ phone, variables:{var1:..}, rowData:{} }]."),
      filters: z
        .record(z.any())
        .optional()
        .describe("Advanced CRM segment → resolved to phones. Shape: { logic:'AND'|'OR', filters:[ ... ] }. Tag/list filter item: { filterType:'group', operator:'equals', groupValue:['מכבי חיפה'] }. For a simple tag audience prefer `keys` instead."),
      consentConfirmed: z
        .boolean()
        .optional()
        .describe("Assert you have consent to mail this audience. Defaults to true. Recipients can always opt out (see `optOut` in the response)."),
      dryRun: z
        .boolean()
        .optional()
        .describe("Preview only — do NOT send. Returns the audience size and, for a 'regular' broadcast, how many recipients have a CLOSED 24h window (won't receive it) plus a recommendation. Use this to warn the user before sending."),
      confirmRegular: z
        .boolean()
        .optional()
        .describe("Set to true to actually SEND a 'regular' free-text broadcast. Without it, a regular broadcast is BLOCKED and returns 'regular_window_confirmation_required' with the closed-window count — relay that to the user (and recommend a template) first, then re-call with confirmRegular=true. Ignored for messageType='Template'."),
      defaultCountry: z
        .string()
        .optional()
        .describe("ISO-3166 alpha-2 (e.g. 'US','IL') to internationalize local/national recipient numbers. Optional if the organization has a saved country (set at onboarding); otherwise numbers must be full E.164 or the send is rejected."),
      from: senderNumber,
      fromNumberId: senderNumber,
    },
    run: (c, a) => c.post("/campaigns/send", a),
  },
  {
    name: "gambot_test_campaign",
    title: "Test campaign (single recipient)",
    description:
      "Send a single-recipient TEST of a template or free-text message. Great for previewing before a full broadcast.",
    inputSchema: {
      to: phone,
      messageType: z.enum(["Template", "regular"]).optional().describe("Defaults to Template if templateId is set."),
      templateId: z.string().optional(),
      message: z.string().optional(),
      variables: z.record(z.string()).optional().describe("Template variables, e.g. { var1: 'Dana' }."),
      country: z.string().optional().describe("ISO-3166 alpha-2 (e.g. 'US','IL') to internationalize a local/national number in `to`. Optional if the organization has a saved country (set at onboarding)."),
      from: senderNumber,
      fromNumberId: senderNumber,
    },
    run: (c, a) => c.post("/campaigns/test", a),
  },
  {
    name: "gambot_send_campaign_from_excel",
    title: "Send / schedule a template broadcast from an Excel/CSV",
    description:
      "Broadcast a WhatsApp TEMPLATE to everyone in an Excel/CSV the user gave you — the easiest way to do a mail-merge blast. " +
      "An Excel/CSV broadcast is ALWAYS saved as a campaign (this matches the Gambot web app — there is no unsaved Excel send). " +
      "If you send it immediately, this tool SAVES the campaign and then RUNS it right away; if you schedule it, it just saves it and the scheduler runs it. " +
      "YOU (the agent) read the sheet and pass: `rows` (one object per row, keyed by the column header), `phoneColumn` (which column holds the phone), " +
      "and the variable mapping — either `variableColumns` (ordered: 1st column → {{1}}, 2nd → {{2}}, …) or `variableMapping` ({ var1:'ColName', var2:'ColName2' }). " +
      "TIP: call gambot_get_template_variables first to see how many variables the template expects, then map columns to them. " +
      "Prefer a TEMPLATE (templateId): a free-text `message` broadcast only reaches recipients whose 24-hour window is open and silently fails for everyone else. " +
      "To SCHEDULE add scheduling fields (scheduleType:'once' + runAt + timezone, or scheduleType:'repeated' + interval/intervalNumber/endCondition). " +
      "Every original column is also stored per-recipient (rowData) so later automations can use any value by name. " +
      "Compliance is built in: opted-out contacts (consent=false — via a הסר/stop/unsubscribe reply or gambot_set_contact_consent) and spam-flagged contacts (isSpam=true) are AUTOMATICALLY excluded; the org's ACTIVE opt-out flow is echoed under `optOut` (enabled=true) and your consent under `consent`.",
    inputSchema: {
      templateId: z.string().optional().describe("Template id to broadcast (messageType=Template). Omit and set `message` for free text."),
      message: z.string().optional().describe("Free-text message (used only when templateId is not provided)."),
      rows: z
        .array(z.record(z.any()))
        .describe("The sheet rows as objects keyed by column header, e.g. [{ \"Name\":\"Dana\", \"Phone\":\"972501234567\", \"Order\":\"A-11\" }]."),
      phoneColumn: z.string().describe("The column header that holds the phone number, e.g. 'Phone'."),
      variableColumns: z
        .array(z.string())
        .optional()
        .describe("Ordered column headers mapped to template variables: [ col→{{1}}, col→{{2}}, … ]."),
      variableMapping: z
        .record(z.string())
        .optional()
        .describe("Alternative to variableColumns: { var1:'ColName', var2:'ColName2' } (keys 'var1' or '1')."),
      contactFieldColumns: z
        .record(z.string())
        .optional()
        .describe("Optional { contactFieldName: 'ColName' } — saved onto the contact (e.g. { email:'Email' })."),
      campaignName: z.string().optional().describe("Optional name for the saved campaign (auto-generated if omitted). Excel broadcasts are ALWAYS saved as a campaign."),
      scheduleType: z.enum(["once", "repeated"]).optional(),
      runAt: z.string().optional().describe("First/only run datetime as LOCAL wall-clock time in `timezone`, e.g. 2026-07-01T09:00:00 — do NOT convert to UTC and do NOT append Z or an offset. A time in the past is rejected (to send now use gambot_run_campaign)."),
      timezone: z.string().optional().describe("IANA timezone, e.g. Asia/Jerusalem, America/New_York."),
      interval: z.enum(["Second", "Minute", "Hour", "Day", "Week", "Month", "Year"]).optional(),
      intervalNumber: z.number().optional().describe("Every N intervals (recurring)."),
      endCondition: z.record(z.any()).optional().describe("{ type:'none'|'until'|'count', value:'...' }"),
      consentConfirmed: z
        .boolean()
        .optional()
        .describe("Assert you have consent to mail this list. Defaults to true. Recipients can always opt out (see `optOut` in the response)."),
      defaultCountry: z
        .string()
        .optional()
        .describe("ISO-3166 alpha-2 (e.g. 'US','IL') to internationalize local/national phone numbers in the sheet. Optional if the organization has a saved country (set at onboarding); otherwise numbers must be full E.164 or the send is rejected."),
      from: senderNumber,
      fromNumberId: senderNumber,
    },
    run: async (c, a) => {
      const normIdx = (k: string): number => {
        const n = parseInt(String(k).toLowerCase().replace(/^var/, ""), 10);
        return Number.isFinite(n) ? n : 0;
      };
      let orderedCols: string[] = [];
      if (Array.isArray(a.variableColumns) && a.variableColumns.length) {
        orderedCols = a.variableColumns.map((x: any) => String(x));
      } else if (a.variableMapping && typeof a.variableMapping === "object") {
        orderedCols = Object.entries(a.variableMapping as Record<string, any>)
          .sort((x: [string, any], y: [string, any]) => normIdx(x[0]) - normIdx(y[0]))
          .map((e: [string, any]) => String(e[1]));
      }
      const contactFieldEntries: [string, any][] =
        a.contactFieldColumns && typeof a.contactFieldColumns === "object"
          ? Object.entries(a.contactFieldColumns as Record<string, any>)
          : [];

      const excelRecipients = (Array.isArray(a.rows) ? a.rows : [])
        .map((row: any) => {
          const phone = String(row?.[a.phoneColumn] ?? "").trim();
          if (!phone) return null;
          const variables: Record<string, string> = {};
          orderedCols.forEach((col: string, i: number) => {
            variables["var" + (i + 1)] = row?.[col] == null ? "" : String(row[col]);
          });
          const rowData: Record<string, string> = {};
          for (const [k, v] of Object.entries(row || {})) rowData[k] = v == null ? "" : String(v);
          const recipient: Record<string, any> = { phone, variables, rowData };
          if (contactFieldEntries.length) {
            const contactFields: Record<string, string> = {};
            for (const [field, col] of contactFieldEntries)
              contactFields[field] = row?.[col] == null ? "" : String(row[col]);
            recipient.contactFields = contactFields;
          }
          return recipient;
        })
        .filter((r: any): r is Record<string, any> => r !== null);

      const isTemplate = !!a.templateId;
      const scheduling = !!(a.scheduleType || a.runAt || a.interval);

      // An Excel/CSV broadcast is ALWAYS saved as a campaign (parity with the Gambot web app — there
      // is no unsaved Excel send). Immediate sends are saved and then run right away; scheduled sends
      // are saved and executed by the scheduler.
      const campaign: Record<string, any> = {
        campaignName: a.campaignName || "Excel broadcast " + new Date().toISOString().slice(0, 16).replace("T", " "),
        messageType: isTemplate ? "Template" : "regular",
        campaignTrigger: scheduling ? "Scheduled" : "Manually",
        recipientSource: "Excel",
        ExcelData: { recipients: excelRecipients },
      };
      if (isTemplate) campaign.wabaTemplateId = a.templateId;
      else campaign.message = a.message;
      if (a.scheduleType) campaign.scheduleType = a.scheduleType;
      if (a.runAt) campaign.runAt = a.runAt;
      if (a.timezone) campaign.timezone = a.timezone;
      if (a.interval) campaign.interval = a.interval;
      if (a.intervalNumber != null) campaign.intervalNumber = a.intervalNumber;
      if (a.endCondition) campaign.endCondition = a.endCondition;
      if (a.defaultCountry) campaign.defaultCountry = a.defaultCountry;
      if (a.fromNumberId || a.from) campaign.fromNumberId = a.fromNumberId || a.from;

      const created: any = await c.post("/campaigns", campaign);

      // Scheduled → the scheduler runs it at runAt; return the saved campaign.
      if (scheduling) return created;

      // Immediate → run the saved campaign now (create + run), so a one-time Excel blast still goes
      // out instantly while remaining a proper, reportable campaign.
      const campaignId =
        created?.data?.campaignId ?? created?.campaignId ?? created?.data?.campaingId ?? created?.campaingId;
      if (!campaignId) return created; // couldn't resolve id — surface the create response as-is
      const run = await c.post(`/campaigns/${encodeURIComponent(String(campaignId))}/run`);
      return { campaign: created, run };
    },
  },

  // ── Bots / Automations ───────────────────────────────────────────────────────
  // MODEL an agent must understand: a conversational bot is usually a PACKAGE of botomations that were
  // deployed together and share a `sourceFlowId`. Each list item carries `role`, `triggerKind`,
  // `sourceFlowId` and `linkedBotomationId` so you can reconstruct it. Roles:
  //   • main_bot   — the conversation (isBot=true). Flavour = menu (opening template + button routing),
  //                  ai (a 'GambotAi' step hands the chat to "Gambot AI"), or combined.
  //   • activator (מפעיל) — the TRIGGER that starts the bot. triggerKind: incoming_message (keyword/any),
  //                  template_button, campaign_lead (lead from an ad/campaign), owner_assigned (contact
  //                  assigned to an owner such as Gambot AI), scheduled, or inactivity ("no message in X days").
  //   • gambot_ai  — answers when a contact's owner is "Gambot AI". Route a contact to the AI by assigning
  //                  its owner to Gambot AI; this botomation triggers on contactOwner == the Gambot AI user.
  //   • human_intervention_cancel (ביטול בוט בהתערבות אנושית) — trigger fires when a HUMAN agent sends a
  //                  message; it stops the running bot so it never talks over a human. Seeded active per org.
  //   • return_to_menu — sends the contact back to the main menu.
  // The complete package, in order, is: (main bot) + (activator/trigger) + (human-intervention cancel).
  // Build ALL THREE in one call with gambot_deploy_bot_package (preferred for "create a bot"); toggle the
  // whole thing with gambot_set_bot_status(includePackage=true); inspect it with gambot_get_bot_package.
  {
    name: "gambot_list_bots",
    title: "List bots",
    description:
      "List the organization's bots & chat automations (botomations). Pass botsOnly=true for only the visual " +
      "menu/AI bots. Each item includes role (main_bot | activator | gambot_ai | human_intervention_cancel | " +
      "return_to_menu | automation), triggerKind, sourceFlowId and linkedBotomationId — botomations sharing a " +
      "sourceFlowId form ONE deployed bot 'package' (main bot + activator + human-intervention cancel + Gambot AI). " +
      "The Gambot AI agent is the botomation named \"GAMBOT AI AGENT\" (role gambot_ai); its own human-intervention cancel is \"ביטול בוט AI בהתערבות אנושית\" " +
      "(role human_intervention_cancel; not part of a sourceFlowId package) - see the Gambot AI section of the server instructions. " +
      "WHO BUILT IT: builtBy = gambot_default (built-in helper, leave it) | gambot_ai_agent | gambot_website_menu | gambot_other (Gambot built it - it may already be answering customers) | mcp | api (built through this API) | user (built in the app); createdBy and sourceNote add detail. " +
      "WHAT EACH BOT ANSWERS: triggersOn (e.g. message contains \"menu\", any message) - read it for EVERY bot before you build one: other agents (another chat session, another assistant, a colleague's) and the app may already have built bots in this account (builtBy mcp / api / user). " +
      "DOUBLE REPLIES (every ACTIVE bot whose trigger matches fires - they do not take turns): an active item's overlap (the AI agent vs a bot) and botOverlap (two bots) list the other ACTIVE bots that would answer the same customer message, and the top-level warnings[] (code AI_OVERLAP = AI agent + bot, BOT_OVERLAP = two bots, with each bot's triggersOn / builtBy) names each pair - tell the user which bots would both answer and let them choose: keep both, merge them into ONE bot (gambot_update_bot) or turn one off (never switch the AI agent or another existing bot off yourself). " +
      "BOT THAT NEVER FIRES: invalidOperators / a TRIGGER_INVALID_OPERATOR warning = the trigger uses an operator the engine does not know (e.g. 'not contains' instead of 'does not contain'): that condition is never met, so the bot looks fine but never answers - fix the operator with gambot_update_bot. " +
      "FROZEN AI: the top-level `frozen` (present when an item has trialCapLocked=true) = the AI agent is FROZEN because the free trial's 100 AI replies are used up and no card is on file (it answers nobody, and cannot be switched on) - give the user frozen.paymentUrl (the add-card page of THIS organization; the card is typed there, never in the chat; gambot_create_payment_link gives the same kind of link) and tell them to add a payment method; the AI returns by itself once the paid plan starts. Do NOT rebuild it as keyword bots.",
    inputSchema: { botsOnly: z.boolean().optional() },
    run: (c, a) => c.get("/bots", { botsOnly: a.botsOnly }),
  },
  {
    name: "gambot_get_bot",
    title: "Get bot",
    description:
      "Get a single bot/automation with its full step definition (trigger + actions). " +
      "For the AI agent FROZEN by the free trial's AI allowance (trialCapLocked=true, status inactive) the response message says so and carries the add-card link of this organization - give that link to the user (do not rebuild the AI as keyword bots, do not switch it).",
    inputSchema: { botId: z.string() },
    run: (c, a) => c.get(`/bots/${encodeURIComponent(a.botId)}`),
  },
  {
    name: "gambot_get_bot_package",
    title: "Get bot package",
    description:
      "Return every botomation deployed together with this one (they share a sourceFlowId): the main bot plus " +
      "its activator (the trigger, מפעיל), the human-intervention cancel (ביטול בוט בהתערבות אנושית), the Gambot " +
      "AI answerer and any return-to-menu helper. Use this to see the WHOLE bot before turning it on/off. If the " +
      "bot has no sourceFlowId, returns just that bot.",
    inputSchema: { botId: z.string() },
    run: (c, a) => c.get(`/bots/${encodeURIComponent(a.botId)}/package`),
  },
  {
    name: "gambot_list_webhook_bots",
    title: "List webhook-triggered automations",
    description:
      "List the botomations that START from a webhook trigger (what an external system POSTs to). Each item has webhookName " +
      "(the value to pass to gambot_run_webhook_bot), name, status (active|inactive) and expectedPayload (the sample fields the trigger expects). " +
      "Call this FIRST - never guess a webhookName.",
    inputSchema: {},
    run: (c) => c.get("/bots/webhooks"),
  },
  {
    name: "gambot_run_webhook_bot",
    title: "Run a webhook-triggered automation",
    description:
      "Run a webhook-triggered botomation NOW, as if an external system had POSTed to its webhook URL - but through Gambot's own API, " +
      "so no outbound call from your sandbox is needed (no site permissions to configure). Pass webhookName (from gambot_list_webhook_bots) " +
      "and payload (the JSON fields the automation expects - include the contact phone as phone / phoneNumber). " +
      "Returns { runId, status: 'completed'|'failed'|'running', response?, failedSteps? }: `response` is the automation's own Response output when it defines one; " +
      "'running' means a long flow continues in the background; 'failed' means a step failed (see failedSteps[].error) - report it as a failure, NOT as success. Errors: not_found (unknown webhookName), bot_inactive (turn it on with gambot_set_bot_status first). " +
      "This really executes the automation (it may send WhatsApp messages) - confirm with the user before running it for real contacts.",
    inputSchema: {
      webhookName: z.string().describe("The trigger's webhook name, exactly as returned by gambot_list_webhook_bots."),
      payload: z.record(z.any()).optional().describe("The JSON body to deliver to the automation (its trigger fields). Include the phone number for flows that message the contact."),
    },
    run: (c, a) => c.post(`/bots/webhook/${encodeURIComponent(a.webhookName)}/run`, a.payload ?? {}),
  },
  {
    name: "gambot_create_keyword_autoreply",
    title: "Create keyword auto-reply bot",
    description:
      "Create a bot that automatically replies to an incoming WhatsApp message. Trigger on specific keyword(s) " +
      "(matchType 'equals' or 'contains') or on ANY incoming message (anyMessage=true). The reply is an approved " +
      "template (replyTemplateName) or free text (replyText — only delivers inside the 24h service window). " +
      "⚠️ MATCHING IS EXACT AND CASE-SENSITIVE: 'equals' = the WHOLE message is exactly the keyword (same letter case, no extra space or punctuation: 'меню' ≠ 'Меню' ≠ 'Меню!'); " +
      "'contains' = the keyword appears inside the message with the same letter case. List EVERY spelling real customers type in keywords[] (ONE bot, one row of chips) - look at the real messages first (gambot_get_conversation_messages). " +
      "⚠️ ONE BOT PER KEYWORD / QUESTION IS THE WRONG PATTERN: every ACTIVE bot whose trigger matches fires (only the AI agent steps aside), so many keyword bots = double replies; the questions of one conversation are ONE bot " +
      "(gambot_create_bot with switchCase, or the menu bot). Never use this (or anyMessage=true) to REPLACE the AI agent: if the AI 'stopped answering' on a free trial its 100 replies are used up (trialCapLocked in gambot_list_bots) - the fix is a saved card, see the server instructions. " +
      "── OPTIONAL ENHANCEMENTS (regular/free-text replies only — full parity with the visual Bot Builder): " +
      "• contextCheck: verify the incoming reply is on-topic before advancing ('בדיקת הקשר') — pass contextPrompt to " +
      "define what counts as in-context (auto-defaulted if omitted). " +
      "• aiCompose: instead of a fixed replyText, let Gambot AI phrase the reply in real time from a short instruction " +
      "(aiComposePrompt); sent as 'Gambot AI'. " +
      "• outsideHoursMessage: send a DIFFERENT reply text outside the org's business hours. " +
      "• reminders: follow-up reminders on the primary flow if the contact doesn't respond.",
    inputSchema: {
      name: z.string().describe("Internal bot name."),
      keywords: z.array(z.string()).optional().describe("Keyword(s) that trigger the reply. Omit and set anyMessage=true to catch everything."),
      matchType: z.enum(["equals", "contains"]).optional().describe("How to match keywords. Default 'equals'."),
      keywordsJoin: z.enum(["OR", "AND"]).optional().describe("How several keywords combine in the ONE row. Default OR = any one word fires. AND = the message must contain ALL words (forces matchType contains)."),
      anyMessage: z.boolean().optional().describe("Reply to ANY incoming message (ignores keywords)."),
      replyTemplateName: z.string().optional().describe("Approved template to send as the reply."),
      replyText: z.string().optional().describe("Free-text reply (used when no template is given)."),
      contextCheck: z.boolean().optional().describe("Enable an AI CONTEXT check ('בדיקת הקשר') on the incoming reply — verify it's on-topic before advancing."),
      contextPrompt: z.string().optional().describe("What counts as an in-context reply (used when contextCheck is on). Auto-defaulted if omitted."),
      aiCompose: z.boolean().optional().describe("Let Gambot AI phrase the reply live instead of sending fixed replyText (regular replies only)."),
      aiComposePrompt: z.string().optional().describe("Short instruction for aiCompose — what the AI should write."),
      outsideHoursMessage: z.string().optional().describe("Alternative reply text to send OUTSIDE business hours (regular replies only)."),
      reminders: z
        .array(
          z.object({
            afterMinutes: z.number().describe("Send this reminder after N minutes of no response."),
            message: z.string().describe("Reminder text."),
            action: z.enum(["custom", "resend_template", "primary_flow_default"]).optional().describe("Default 'custom' (send message)."),
          })
        )
        .optional()
        .describe("Follow-up reminders on the primary flow if the contact doesn't respond."),
      status: z.enum(["active", "inactive"]).optional().describe("Default active."),
      from: senderNumber,
    },
    run: (c, a) => c.post("/bots/keyword-reply", a),
  },
  {
    name: "gambot_create_template_button_autoreply",
    title: "Create auto-reply on template button click",
    description:
      "Create ONE standalone bot that reacts when a contact taps a quick-reply BUTTON on a template you sent (e.g. after a campaign). " +
      "For each button give the reply (template or text) — perfect for 'when they click X, send Y'. " +
      "The button title must match the template's button exactly. " +
      "⚠️ NOT for building menus / multi-level conversations: do NOT call this once per menu level or chain it to emulate " +
      "sub-menus (that creates disconnected fragments). A multi-level menu is ONE bot — use gambot_create_bot with nested " +
      "switchCase steps (see the server instructions: 'ONE CONVERSATION = ONE BOT').",
    inputSchema: {
      name: z.string(),
      templateName: z.string().describe("The template whose buttons are being clicked."),
      buttons: z
        .array(
          z.object({
            button: z.string().describe("The button title exactly as on the template."),
            replyTemplateName: z.string().optional(),
            replyText: z.string().optional(),
          })
        )
        .describe("One entry per button to handle."),
      status: z.enum(["active", "inactive"]).optional(),
      from: senderNumber,
    },
    run: (c, a) => c.post("/bots/template-button-reply", a),
  },
  {
    name: "gambot_create_menu_bot",
    title: "Create menu bot",
    description:
      "Create a SINGLE-LEVEL menu bot: an opening template with quick-reply buttons that route each tap to ONE reply " +
      "(no sub-menus — for 2+ levels use gambot_create_bot with a nested steps[] tree instead). " +
      "Provide openingTemplateName and options (each button + its reply template/text). " +
      "Start the menu for a contact by sending the opening template (e.g. via a campaign). " +
      "Each option's free-text reply can be enhanced (Bot Builder parity): aiCompose + aiComposePrompt (Gambot AI " +
      "phrases it live) and outsideHoursMessage (different text outside business hours). Add reminders[] to send " +
      "follow-ups on the primary/main flow if the contact goes quiet ('תזכורות בפלואו הראשי').",
    inputSchema: {
      name: z.string(),
      openingTemplateName: z.string().describe("Template that shows the menu buttons."),
      options: z
        .array(
          z.object({
            button: z.string().describe("Button title on the opening template."),
            replyTemplateName: z.string().optional(),
            replyText: z.string().optional(),
            aiCompose: z.boolean().optional().describe("Let Gambot AI phrase this option's reply live (regular replies only)."),
            aiComposePrompt: z.string().optional().describe("Short instruction for aiCompose on this option."),
            outsideHoursMessage: z.string().optional().describe("Alternative reply text OUTSIDE business hours for this option."),
          })
        )
        .describe("One entry per menu option."),
      reminders: z
        .array(
          z.object({
            afterMinutes: z.number(),
            message: z.string(),
            action: z.enum(["custom", "resend_template", "primary_flow_default"]).optional(),
          })
        )
        .optional()
        .describe("Follow-up reminders on the primary/main flow if the contact doesn't respond."),
      status: z.enum(["active", "inactive"]).optional(),
      from: senderNumber,
    },
    run: (c, a) => c.post("/bots/menu", a),
  },
  {
    name: "gambot_deploy_bot_package",
    title: "Deploy a complete bot (main + activator + human-intervention cancel)",
    description:
      "Deploy a WHOLE bot in one call — the way the Bot Builder does it — instead of wiring pieces separately. " +
      "It creates, in order: (1) the MAIN bot, (2) its ACTIVATOR (מפעיל — the trigger that starts it), and " +
      "(3) the HUMAN-INTERVENTION CANCEL (ביטול בוט בהתערבות אנושית — stops the bot the instant a human agent " +
      "replies), all linked by one sourceFlowId so they turn on/off together. " +
      "botType 'menu' = an opening template with quick-reply buttons routed to replies (needs openingTemplateName + " +
      "options; the activator SENDS that opening template to start the bot). botType 'keyword' = reply to a keyword/" +
      "any message (self-activating — its own keyword IS the activator, so no separate activator is made). " +
      "Choose how the menu bot STARTS with activator.type: 'keyword'/'any_message' (a contact texts in), " +
      "'inactivity' (no message in noContactDays days), or 'campaign_lead' (a lead arrived from an ad/campaign). " +
      "AI / combined bots (Gambot AI) are built in the Bot Builder app because they need a Gambot AI configuration. " +
      "After deploy, toggle the whole thing with gambot_set_bot_status(includePackage=true) or inspect with " +
      "gambot_get_bot_package.",
    inputSchema: {
      name: z.string().describe("Bot name (used to name every botomation in the package)."),
      botType: z.enum(["menu", "keyword"]).describe("'menu' = opening template + buttons; 'keyword' = reply to a keyword/any message."),
      status: z.enum(["active", "inactive"]).optional().describe("Applied to the whole package. Default active."),
      openingTemplateName: z.string().optional().describe("MENU bots: the approved template that shows the menu buttons; the activator sends it to start the bot."),
      options: z
        .array(
          z.object({
            button: z.string().describe("Button title exactly as on the opening template."),
            replyTemplateName: z.string().optional(),
            replyText: z.string().optional(),
            aiCompose: z.boolean().optional().describe("Let Gambot AI phrase this option's reply live (regular replies only)."),
            aiComposePrompt: z.string().optional().describe("Short instruction for aiCompose on this option."),
            outsideHoursMessage: z.string().optional().describe("Alternative reply text OUTSIDE business hours for this option."),
          })
        )
        .optional()
        .describe("MENU bots: one entry per menu button and its reply."),
      keywords: z.array(z.string()).optional().describe("KEYWORD bots: keyword(s) that trigger the reply."),
      matchType: z.enum(["equals", "contains"]).optional().describe("KEYWORD bots: how to match keywords. Default 'equals'."),
      keywordsJoin: z.enum(["OR", "AND"]).optional().describe("KEYWORD bots: how several keywords combine in the ONE row. Default OR (any word). AND = message must contain ALL words (forces contains)."),
      anyMessage: z.boolean().optional().describe("KEYWORD bots: reply to ANY incoming message (ignores keywords)."),
      replyTemplateName: z.string().optional().describe("KEYWORD bots: approved template to send as the reply."),
      replyText: z.string().optional().describe("KEYWORD bots: free-text reply (only delivers inside the 24h window)."),
      contextCheck: z.boolean().optional().describe("KEYWORD bots: enable an AI CONTEXT check ('בדיקת הקשר') on the incoming reply — verify it's on-topic before advancing."),
      contextPrompt: z.string().optional().describe("KEYWORD bots: what counts as an in-context reply (used with contextCheck). Auto-defaulted if omitted."),
      aiCompose: z.boolean().optional().describe("KEYWORD bots: let Gambot AI phrase the reply live instead of fixed replyText (regular replies only)."),
      aiComposePrompt: z.string().optional().describe("KEYWORD bots: short instruction for aiCompose."),
      outsideHoursMessage: z.string().optional().describe("KEYWORD bots: alternative reply text OUTSIDE business hours (regular replies only)."),
      reminders: z
        .array(
          z.object({
            afterMinutes: z.number(),
            message: z.string(),
            action: z.enum(["custom", "resend_template", "primary_flow_default"]).optional(),
          })
        )
        .optional()
        .describe("Follow-up reminders on the primary/main flow ('תזכורות בפלואו הראשי') if the contact doesn't respond. Applies to menu & keyword bots."),
      activator: z
        .object({
          type: z.enum(["keyword", "any_message", "inactivity", "campaign_lead", "none"]).describe("How a MENU bot starts. 'none' = you send the opening template yourself (e.g. via a campaign)."),
          keywords: z.array(z.string()).optional().describe("For type 'keyword': the keyword(s) that start the bot."),
          matchType: z.enum(["equals", "contains"]).optional(),
          keywordsJoin: z.enum(["OR", "AND"]).optional().describe("Default OR. AND = message must contain ALL keywords (forces contains)."),
          noContactDays: z.number().optional().describe("For type 'inactivity': start after this many days with no communication (default 7)."),
          fromAds: z.boolean().optional().describe("For type 'inactivity': ALSO start when the contact arrived from a paid ad/campaign."),
        })
        .optional()
        .describe("MENU bots only: the activator that sends the opening template. Ignored for keyword bots (they self-activate)."),
      includeHumanInterventionCancel: z
        .boolean()
        .optional()
        .describe("Also deploy a human-intervention cancel that stops the bot when a human agent replies. Default true."),
      from: senderNumber,
    },
    run: (c, a) => c.post("/bots/deploy-package", a),
  },
  {
    name: "gambot_set_bot_status",
    title: "Activate / deactivate bot",
    description:
      "NEVER SWITCH A BOT OFF ON YOUR OWN INITIATIVE. status='inactive' is allowed ONLY when the user told you, in this conversation, that they want that bot turned off - and then you pass confirmedByUser=true (without it the call is refused). " +
      "It is NOT a way to apply or reload a change, to test, to 'reset', to protect personal chats, to avoid a double-reply warning or because a test chat did not work: editing a bot (gambot_update_ai_action / gambot_update_bot / gambot_update_ai / owner changes) never needs it off and never turns it off. " +
      "A bot that is off cannot answer customers, so a bot you switched off silently = lost customers; the user (not you) decides. Turning a bot ON (status='active') is always fine. " +
      "Turn a bot on (active) or off (inactive). By default this toggles ONE botomation. Set includePackage=true " +
      "to toggle the WHOLE bot — every botomation sharing its sourceFlowId (the main bot + its activator/trigger + " +
      "the human-intervention cancel + the Gambot AI answerer) — which is what a user usually means by 'turn the " +
      "bot on/off'. Use gambot_get_bot_package first if you're unsure what will be affected. " +
      "THE AI BOT: to switch the Gambot AI agent off (or on) pass the botId of the botomation named \"GAMBOT AI AGENT\" (role gambot_ai in gambot_list_bots) with includePackage=false - that is the on/off switch of the AI answering. " +
      "It does not delete the AI's knowledge. Leave the \"ביטול בוט AI בהתערבות אנושית\" botomation (human-intervention cancel of the AI) ACTIVE - it is what stops the AI when a human replies. " +
      "DOUBLE REPLIES (two active bots would answer the same customer message, e.g. the Gambot-built AI agent next to a bot you built): do NOT switch the existing bot off yourself. Tell the user in one sentence which two bots would both answer and let them choose; the only bot you may leave off without asking is the NEW bot you just built yourself. " +
      "The result has builtBy (who made this bot) and warnings[]: turning a bot ON returns an AI_OVERLAP (AI agent + bot) or BOT_OVERLAP (two bots) warning (with the other bots' ids, names, triggersOn, builtBy) when it would now answer the same messages as another active bot, and TRIGGER_INVALID_OPERATOR when its trigger can never fire - report it to the user, do not ignore it and do not 'solve' it by switching the AI agent off. " +
      "FROZEN AI: when the free trial's AI replies are used up and no card is on file the AI agent cannot be switched on - the call still succeeds but the result shows status 'inactive', trialCapLocked=true and `frozen` with frozen.paymentUrl (the add-card page of THIS organization): tell the user the AI is frozen and give them that link; saving the card brings the AI back by itself. Do not retry the switch.",
    inputSchema: {
      botId: z.string(),
      status: z.enum(["active", "inactive"]),
      includePackage: z
        .boolean()
        .optional()
        .describe("Also toggle all botomations deployed with this one (same sourceFlowId). Default false = this botomation only."),
      confirmedByUser: z
        .boolean()
        .optional()
        .describe("REQUIRED (true) for status='inactive': set it ONLY if the user explicitly asked, in this conversation, to turn THIS bot off. Never set it on your own."),
    },
    run: (c, a) => {
      if (a.status === "inactive" && a.confirmedByUser !== true) {
        throw new Error(
          "Refused: switching a bot OFF needs the user's explicit request in this conversation (pass confirmedByUser=true only then). " +
            "A bot that is off stops answering customers. Do not turn the AI agent / any existing bot off to apply a change, test, reload, protect personal chats or avoid a double-reply warning - " +
            "editing never requires it. Tell the user what you found and let them decide."
        );
      }
      return c.post(`/bots/${encodeURIComponent(a.botId)}/status`, { status: a.status, includePackage: a.includePackage });
    },
  },
  {
    name: "gambot_update_bot",
    title: "Update bot (full object)",
    description:
      "Update an EXISTING bot/botomation instead of creating a duplicate. Workflow: gambot_get_bot → change what is needed → send the " +
      "WHOLE bot back here (name, status, isBot, steps[], primaryFlowSettings, …) — the object is replaced, so include every step you want to keep. " +
      "To only turn it on/off use gambot_set_bot_status. STATUS IS PART OF THE REPLACED OBJECT: send back the bot's CURRENT status exactly as gambot_get_bot returned it (read it just before) - never change it here, and never leave it out; an edit must not switch a bot off. " +
      "OPERATORS: a message condition must use one of the engine's operators exactly as spelled - equals, not equals, contains, does not contain, begins with, does not begin with, ends with, does not end with (case-sensitive), is (ignores case), or a yes/no check such as \"Is Any Message?\" (value \"true\"); 'not contains' / 'notEquals' etc. are NOT recognised (the condition would never be met) and the server refuses them (400 INVALID_TRIGGER_OPERATOR). " +
      "If the AI agent is FROZEN by the free trial's AI allowance the save still succeeds but the bot stays inactive and the result carries `frozen` with the add-card link (frozen.paymentUrl) - give it to the user.",
    inputSchema: {
      botId: z.string().describe("Id of the bot to update (from gambot_list_bots)."),
      bot: z.record(z.any()).describe("The full botomation object (as returned by gambot_get_bot) with your changes."),
      from: senderNumber,
    },
    run: (c, a) => c.patch(`/bots/${encodeURIComponent(a.botId)}`, { bot: a.bot, ...(a.from ? { from: a.from } : {}) }),
  },

  // -- Gambot AI ACTION settings (every tab / every value of the AI step inside a bot) --------------------
  // The AI ACTION = a botomation step with action "GambotAi" (the editor with the tabs: Base settings, Price list,
  // Calendar, Goals, Automatic actions, What the bot sends, System data, Questionnaire, Knowledge, Document generation,
  // Media, Follow-up, Website learning, External APIs, Conversation end & hand-off). It can be a standalone AI bot
  // OR sit inside a menu bot. These tools read/edit ONE key at a time without replacing the whole bot.
  {
    name: "gambot_list_ai_actions",
    title: "List bots that contain a Gambot AI action",
    description:
      "List every bot that contains a Gambot AI ACTION (step 'GambotAi') and where each one sits (stepPath), with its display name, model " +
      "and activism mode. Includes AI actions nested inside menu bots (e.g. a menu branch that hands the chat to the AI). " +
      "Use it to find which bot to edit, then gambot_get_ai_action / gambot_update_ai_action.",
    inputSchema: {},
    run: (c) => c.get("/ai-actions"),
  },
  {
    name: "gambot_get_ai_action",
    title: "Get Gambot AI action settings (by tab)",
    description:
      "Read the settings of the Gambot AI action(s) inside one bot, grouped by the SAME TABS as the Bot Builder editor: " +
      "setup (base settings: name, instructions, restrictions, model, activism mode, hours, default replies, phone call), pricing, calendar, goals, triggers, " +
      "communication, database, questionnaire, information, generation, media, proactive, scraping, apis, completion (conversation end, extraction, human hand-off). " +
      "Each tab returns `values` (what is set now) and `notSet` (valid keys not set yet); keys outside the known tabs are under `otherKeys`. " +
      "Large values (e.g. a long price list) are truncated - ask for them with `keys` or `full`. " +
      "If the bot has several AI actions, each has a stepPath (pass it back to gambot_update_ai_action).",
    inputSchema: {
      botId: z.string().describe("Bot id (from gambot_list_ai_actions or gambot_list_bots)."),
      tab: z
        .enum(["setup", "pricing", "calendar", "goals", "triggers", "communication", "database", "questionnaire", "information", "generation", "media", "proactive", "scraping", "apis", "completion"])
        .optional()
        .describe("Return only this tab."),
      keys: z.array(z.string()).optional().describe("Return only these config keys, always in full (e.g. ['serviceTypes'])."),
      full: z.boolean().optional().describe("Do not truncate large values."),
      stepPath: z.string().optional().describe("Which AI action when the bot has several (from the previous call)."),
    },
    run: (c, a) =>
      c.get(`/bots/${encodeURIComponent(a.botId)}/ai-actions`, {
        tab: a.tab,
        keys: Array.isArray(a.keys) && a.keys.length ? a.keys.join(",") : undefined,
        full: a.full,
        stepPath: a.stepPath,
      }),
  },
  {
    name: "gambot_update_ai_action",
    title: "Update Gambot AI action settings (any tab, any value)",
    description:
      "Change ANY setting of a Gambot AI action - any tab, any key - without touching the rest of the bot. Only the keys you name change. " +
      "Workflow: gambot_list_ai_actions -> gambot_get_ai_action (see current values + valid keys per tab) -> this tool (use dryRun=true first for risky edits; it returns the before/after diff and saves nothing). " +
      "`set` = { key: newValue }. A key replaces that key's whole value (lists too), so for a list read it first and send the full merged list - " +
      "or edit one item with a path key such as \"conversationGoals[1].description\" / \"aiHttpTools[0].url\" (use index == length to append). " +
      "`unset` = [keys] removes a key (back to default). Values are type-checked against the current value (\"true\" -> true, \"25\" -> 25; a JSON string is accepted for a list/object). " +
      "activismMode must be answer_only | semi | full_active. AutoTags is generated by the server and cannot be edited. " +
      "A key that is not a known editor key is rejected (typo guard) unless allowUnknownKeys=true. " +
      "EDITING NEVER NEEDS THE BOT SWITCHED OFF OR ON and never changes its status: do NOT wrap an edit in gambot_set_bot_status (no 'turn off, edit, turn on', never off to test or to protect personal chats - use ignorePersonalChats / personalChatsTestNumbers for that). A bot you switch off stops answering customers. " +
      "If the bot has several AI actions pass stepPath. Applies to the next messages; anyone with this action open in the Bot Builder must reload it first or a later save there overwrites the change. " +
      "Example: set={ botInstructions:'...', activismMode:'semi', enableQuoteGeneration:true, maxMessages:20 }, unset=['doNotRespondWhen']. " +
      "WHEN THE AI STAYS SILENT (setup tab): ignorePersonalChats (bool) = 'family & friends' protection: when the agent recognises a clearly private conversation it tags the contact \"אישי - לא עסקי\" / \"Personal - Not Business\", " +
      "hands the chat to the owner and sends nothing (on by default in new accounts' agents; the agent's TRIGGER must also exclude that tag - see the Gambot AI section of the server instructions); " +
      "personalChatsTestNumbers (list of phone numbers, any format) = numbers the AI never treats as a private chat - for the owner who tests the agent from a relative's / friend's phone (it does not remove a tag already on the contact); " +
      "stopOnBot (bool, ON unless false) = bot-loop guard: the AI decides per message whether ANOTHER BOT (auto-reply, menu, another AI agent) is on the other side AND the conversation is going nowhere, and then the agent stops, hands the chat to a person on the team and sends nothing; while anything is moving, or in doubt, the agent answers; doNotRespondWhen (text) / resumeAfterValue+resumeAfterUnit / resumeWhenText = silence rules. " +
      "SELLING IN THE CHAT (communication + calendar tabs): paymentLinks = { enabled, linkTo:'both'|'contact'|'lead', notifyAfterPaid (default true), afterPaidMessage, items:[{ id, name, amount, vatInclusive (false = amount is BEFORE VAT and VAT is added), payments, meetingMinutes, whenToUse, description }] } lets the AI create a clearing payment link for the customer (the owner fixes the items/prices, the AI only picks the item; needs an active clearing provider in the org settings; the customer gets a WhatsApp message when paid). " +
      "schedulingRequiresPayment (bool, calendar tab; needs paymentLinks.enabled) = the AI books a calendar meeting only after a provider-confirmed payment, one meeting per payment. The conditions for offering it go in botInstructions. " +
      "OTHER TABS (a new account's agent already has most of them - read the tab first, item shapes are in the server instructions): triggers = triggeredActions (automatic actions: tag / status / task / email / WhatsApp / owner change ... on a condition such as conversation_completed or lead_hot); " +
      "pricing = answerPricingQuestions (ON by default), serviceTypes, enableQuoteGeneration (catalog items are managed with gambot_upsert_catalog_items); calendar = connectionId (an id from gambot_list_connections; the owner connects Google / Microsoft in the app) + enableSchedulingFeatures:true, empty connectionId = no calendar; " +
      "MEETING REMINDERS to the customer (calendar tab): enableWhatsAppReminder + whatsAppReminderInterval / whatsAppReminderUnit (minutes|hours|days) / whatsAppMessageType (regular|template) / whatsAppReminderMessage | whatsAppTemplateConfig = the first reminder; extraWhatsAppReminders = [{ interval, unit, messageType, message | templateConfig }] (max 4, send the whole list) adds more - e.g. 24 hours before AND 1 hour before. They run only while enableWhatsAppReminder is true; a regular message reaches the customer only inside his 24h window, so an early reminder needs messageType 'template' (copy templateConfig from a bot built in the app); a reminder whose moment already passed at booking is skipped; moving / cancelling the meeting moves / cancels all of them. The response carries warnings for these traps. " +
      "apis = aiHttpTools / apiAgent (external systems); scraping = scrapeSources (live pages or documents to read - a url can be a Google Doc / Sheet, Excel, Word, PDF, CSV; connectionId for a private file); database = dbAccessEnabled + dbAccessTables (system data about the contact, ON by default); questionnaire = questionnaireEnabled + questionnaireQuestions; " +
      "media = images are read and voice notes transcribed BY DEFAULT (enableMediaProcessing / mediaTypeHandling - do not remove); proactive (UI 'מעקב אחרי לקוחות') = enableProActive + proActiveSteps (follow-up sequence) and the stored conversation reminder whatsAppReminder* (do not promise it works until you saw it fire). " +
      "HAND-OFF TO A HUMAN (completion tab): defaultEscalationTeam [{ email, name, transferOwnership, emailNotification }] (a new account: every user with an email, round_robin, email + push), escalationRoutingMode, escalationBehaviorPrompt (WHEN to hand off), handoffRoutingRules, handoffNotifyChannels, handoffTask, handoffAckEnabled/handoffAckMessage. " +
      "When a hand-off condition is met the AI moves the contact's ownership to the chosen team member (transferOwnership), notifies them, and STOPS answering that contact - to give the chat back use gambot_assign_contact_owner(owner:'gambot_ai').",
    inputSchema: {
      botId: z.string().describe("Bot id (from gambot_list_ai_actions)."),
      set: z.record(z.any()).optional().describe("Config keys (or paths like 'conversationGoals[1].description') -> new value."),
      unset: z.array(z.string()).optional().describe("Config keys (or paths) to remove."),
      stepPath: z.string().optional().describe("Required only when the bot has more than one AI action (from gambot_get_ai_action)."),
      dryRun: z.boolean().optional().describe("Validate and return the before/after diff without saving."),
      allowUnknownKeys: z.boolean().optional().describe("Accept a top-level key that is not in the editor's known key list. Default false."),
    },
    run: (c, a) =>
      c.patch(`/bots/${encodeURIComponent(a.botId)}/ai-action`, {
        set: a.set,
        unset: a.unset,
        stepPath: a.stepPath,
        dryRun: a.dryRun,
        allowUnknownKeys: a.allowUnknownKeys,
      }),
  },
  {
    name: "gambot_delete_bot",
    title: "Delete bot",
    description: "Delete a bot/automation by id.",
    inputSchema: { botId: z.string() },
    run: (c, a) => c.del(`/bots/${encodeURIComponent(a.botId)}`),
  },
  {
    name: "gambot_create_bot",
    title: "Create bot (advanced, full step schema)",
    description:
      "Advanced: create a bot from a full botomation object when the high-level builders aren't enough. " +
      "USE THIS for ANY multi-level conversation (menu → sub-menu → answers): put the WHOLE tree in ONE call with isBot=true, " +
      "nesting each level inside switchCase cases[].actions as [SendMessage(template) → IncomingMessage(template + buttons) → " +
      "switchCase on {{Step_<path>_ButtonText}}]. Never split a conversation into one botomation per step/button. " +
      "A full worked example is in the server instructions ('ONE CONVERSATION = ONE BOT'). " +
      "steps[]: step 1 is the trigger (action 'IncomingMessage', …), the rest are actions ('SendMessage','switchCase'," +
      "'Condition','GambotAi','Delay','GambotAction',…). Use {{Step_1_PhoneNumber}} / {{Step_1_Message}} placeholders. " +
      "── STEP CONFIG FEATURES you can set (parity with the visual Bot Builder): " +
      "• On a REGULAR IncomingMessage trigger config → aiContextGate:{enabled:true,prompt,model:'gpt-4o-mini',onExhausted:'advance'} " +
      "for an on-topic CONTEXT check ('בדיקת הקשר'). " +
      "• On a REGULAR SendMessage config → aiCompose:{enabled:true,prompt,assignToGambotAiAfter:true} to have Gambot AI phrase it live, " +
      "and businessHoursAlternative:{enabled:true,outsideHoursMessage:'...'} for a different text outside business hours. " +
      "• On the botomation itself → primaryFlowSettings:{reminderEnabled:true,reminders:[{afterMinutes,message,action}]} for follow-up reminders. " +
      "Prefer gambot_create_keyword_autoreply / _template_button_autoreply / _menu_bot / _deploy_bot_package for common cases — they expose " +
      "contextCheck, aiCompose, outsideHoursMessage and reminders as simple params. " +
      "OPERATORS of the trigger's message conditions must be spelled exactly: equals, not equals, contains, does not contain, begins with, does not begin with, ends with, does not end with (case-sensitive), is (ignores case), or a yes/no check such as \"Is Any Message?\" (value \"true\" = any message). " +
      "Anything else ('not contains', 'notEquals', 'Contains' ...) is never met - the server refuses it (400 INVALID_TRIGGER_OPERATOR).",
    inputSchema: {
      name: z.string(),
      steps: z
        .array(z.record(z.any()))
        .describe("Ordered steps; step 1 is the trigger. Each: { StepId, type:'trigger'|'action', action, config }."),
      primaryFlowSettings: z
        .record(z.any())
        .optional()
        .describe("Bot-level follow-up reminders / closing on the primary flow, e.g. { reminderEnabled:true, reminders:[{afterMinutes,message,action}] }."),
      isBot: z.boolean().optional(),
      status: z.enum(["active", "inactive"]).optional(),
      from: senderNumber,
    },
    run: (c, a) => c.post("/bots", a),
  },

  // ── Gambot AI "brain" (how the AI answers) ─────────────────────────────────────
  // The AI CONFIG (purpose, tone, instructions, language, knowledge Q&A) that a 'gambot_ai' botomation
  // hands the chat to. SEPARATE from the botomation (api/v1/bots): the brain = HOW it answers; the
  // botomation = WHEN it answers (trigger contactOwner == "Gambot AI"). On signup Gambot scans the org's
  // website and AUTO-BUILDS a brain + a "GAMBOT AI AGENT" botomation (seeded OFF unless the scan is the business's own site with enough content; none without a website) — so usually you
  // LIST the existing brain and UPGRADE it rather than create a new one.
  {
    name: "gambot_list_ai",
    title: "List Gambot AI models",
    description:
      "List the organization's Gambot AI 'brains' (how the AI answers: purpose, tone, language, Q&A count). " +
      "Most orgs already have one auto-built from their website at signup — find it here before creating a new one. " +
      "Pair a brain with its botomation via gambot_list_bots (role 'gambot_ai').",
    inputSchema: {},
    run: (c) => c.get("/ai"),
  },
  {
    name: "gambot_get_ai",
    title: "Get Gambot AI model",
    description: "Get one Gambot AI brain with its full configuration (purpose, tone, instructions, language, Q&A).",
    inputSchema: { id: z.string().describe("The Gambot AI model id (from gambot_list_ai).") },
    run: (c, a) => c.get(`/ai/${encodeURIComponent(String(a.id))}`),
  },
  {
    name: "gambot_update_ai",
    title: "Update (upgrade) Gambot AI model",
    description:
      "Update/upgrade an existing Gambot AI brain. PATCH semantics — only the fields you pass change; everything " +
      "else (including learned Q&A, style examples and the knowledge-base file) is kept. Use this to refine the " +
      "auto-built AI: sharpen its purpose/instructions, set the tone or language, add Q&A, or toggle escalate-to-human.",
    inputSchema: {
      id: z.string().describe("The Gambot AI model id (from gambot_list_ai)."),
      botName: z.string().optional().describe("Display name of the AI."),
      botPurpose: z.string().optional().describe("What the AI is for (e.g. customer support, FAQ, sales)."),
      botTone: z.string().optional().describe("Tone: formal | casual | friendly | custom."),
      botInstructions: z.string().optional().describe("Free-text system instructions that steer how the AI answers."),
      botLanguage: z.string().optional().describe("Primary language, e.g. 'he' or 'en'."),
      escalateToHuman: z.boolean().optional().describe("Hand off to a human agent when the AI can't help."),
      handleMultipleLanguages: z.boolean().optional().describe("Answer in the customer's language."),
      personalizedResponses: z.boolean().optional().describe("Personalize replies using contact/CRM context."),
      botDescription: z.string().optional().describe("Short description of the AI."),
      customBotTone: z.string().optional().describe("Custom tone text (when botTone is 'custom')."),
      quickReplies: z.boolean().optional().describe("Offer quick-reply buttons."),
      defaultMessageRestrictedTopic: z.string().optional().describe("Reply when the customer asks about a restricted / out-of-scope topic."),
      defaultMessageOutOfKnowledge: z.string().optional().describe("Reply when the AI has no information to answer."),
      qnAPairs: z
        .array(
          z.object({
            question: z.string(),
            answer: z.string(),
            tags: z.array(z.string()).optional(),
            answerMode: z.enum(["ai_generated", "exact"]).optional(),
          })
        )
        .optional()
        .describe(
          "Knowledge Q&A pairs - REPLACES the whole live set (anything you omit is deleted). To add/change/remove a few pairs " +
            "use gambot_upsert_ai_qna / gambot_delete_ai_qna instead. Pairs whose question already exists keep their tags/answerMode unless you send them."
        ),
    },
    run: (c, a) => {
      const { id, ...rest } = a as Record<string, unknown>;
      return c.patch(`/ai/${encodeURIComponent(String(id))}`, rest);
    },
  },
  {
    name: "gambot_create_ai",
    title: "Create Gambot AI model",
    description:
      "Create a NEW Gambot AI brain. Only do this if the org has none (check gambot_list_ai first — most orgs already " +
      "have one auto-built from their website). After creating, wire it to a botomation whose trigger is " +
      "contactOwner == 'Gambot AI' (built in the Bot Builder app) and route contacts by assigning owner = 'Gambot AI'.",
    inputSchema: {
      botName: z.string().describe("Display name of the AI."),
      botPurpose: z.string().optional().describe("What the AI is for (customer support, FAQ, sales, …)."),
      botTone: z.string().optional().describe("Tone: formal | casual | friendly | custom."),
      botInstructions: z.string().optional().describe("Free-text system instructions."),
      botLanguage: z.string().optional().describe("Primary language, e.g. 'he' or 'en'."),
      escalateToHuman: z.boolean().optional(),
      handleMultipleLanguages: z.boolean().optional(),
      personalizedResponses: z.boolean().optional(),
      qnAPairs: z.array(z.object({ question: z.string(), answer: z.string() })).optional().describe("Initial knowledge Q&A pairs."),
    },
    run: (c, a) => c.post("/ai", a),
  },
  {
    name: "gambot_get_ai_qna",
    title: "List Gambot AI Q&A pairs",
    description:
      "List ALL live Q&A pairs of a Gambot AI brain with their tags, answerMode ('ai_generated' = the AI phrases the reply from the answer, " +
      "'exact' = the answer is sent verbatim), source and status. Call this before editing so you use the exact existing questions.",
    inputSchema: { id: z.string().describe("The Gambot AI model id (from gambot_list_ai).") },
    run: (c, a) => c.get(`/ai/${encodeURIComponent(String(a.id))}/qna`),
  },
  {
    name: "gambot_upsert_ai_qna",
    title: "Add / update Gambot AI Q&A pairs",
    description:
      "Add new Q&A pairs or update existing ones WITHOUT touching the rest (the safe way to edit knowledge). A pair is matched by its question " +
      "(case-insensitive): same question → its answer/tags/answerMode are updated in place; new question → appended and live immediately. " +
      "Put alternative phrasings in one question separated by ' | ' (e.g. 'מה המחיר? | כמה זה עולה?'). Max 200 per call.",
    inputSchema: {
      id: z.string().describe("The Gambot AI model id (from gambot_list_ai)."),
      items: z
        .array(
          z.object({
            question: z.string().describe("The question (use ' | ' between alternative phrasings)."),
            answer: z.string().describe("The answer / the facts the AI should rely on."),
            tags: z.array(z.string()).optional().describe("Optional topic tags (kept as-is when omitted on an update)."),
            answerMode: z.enum(["ai_generated", "exact"]).optional().describe("Default 'ai_generated'. Use 'exact' only for fixed wording (legal text, bank details…)."),
          })
        )
        .min(1)
        .max(200),
    },
    run: (c, a) => c.post(`/ai/${encodeURIComponent(String(a.id))}/qna`, { items: a.items }),
  },
  {
    name: "gambot_delete_ai_qna",
    title: "Delete Gambot AI Q&A pairs",
    description: "Delete Q&A pairs by their exact question (case-insensitive). Get the questions from gambot_get_ai_qna first.",
    inputSchema: {
      id: z.string().describe("The Gambot AI model id (from gambot_list_ai)."),
      questions: z.array(z.string()).min(1).describe("Questions to remove."),
    },
    run: (c, a) => c.post(`/ai/${encodeURIComponent(String(a.id))}/qna/delete`, { questions: a.questions }),
  },
  {
    name: "gambot_get_ai_knowledge",
    title: "Get Gambot AI general knowledge",
    description:
      "Read the AI brain's GENERAL KNOWLEDGE text ('מידע כללי' — who the business is, what it offers, prices, policies…). Returns the text, " +
      "where it came from (typed text or an uploaded file) and its version history. Read it before rewriting so you don't drop existing facts.",
    inputSchema: { id: z.string().describe("The Gambot AI model id (from gambot_list_ai).") },
    run: (c, a) => c.get(`/ai/${encodeURIComponent(String(a.id))}/knowledge`),
  },
  {
    name: "gambot_set_ai_knowledge",
    title: "Set Gambot AI general knowledge",
    description:
      "REPLACE the AI brain's general-knowledge text ('מידע כללי') with the text you send (send the FULL text — read it first with " +
      "gambot_get_ai_knowledge and merge your changes). The previous version is archived and can be restored in the app. " +
      "Use this for long free-form business info; use gambot_upsert_ai_qna for discrete question→answer facts.",
    inputSchema: {
      id: z.string().describe("The Gambot AI model id (from gambot_list_ai)."),
      text: z.string().min(1).describe("The full general-knowledge text."),
    },
    run: (c, a) => c.post(`/ai/${encodeURIComponent(String(a.id))}/knowledge`, { text: a.text }),
  },

  // ── Onboarding (create account / payment / connect WhatsApp) ─────────────────
  {
    name: "gambot_check_organization",
    title: "Check organization (onboarding)",
    description:
      "Check whether an organization already exists for a company + tax id (ח.פ/ת.ז), and whether an incomplete onboarding can be resumed. Use before creating a new trial.",
    inputSchema: {
      companyName: z.string(),
      companyIdNumber: z.string().describe("9-digit company/tax id (ח.פ/ת.ז)."),
    },
    run: (c, a) => c.post("/onboarding/check-organization", a),
  },
  {
    name: "gambot_generate_organization_name",
    title: "Generate organization name",
    description: "Generate a unique organization name from a company name + tax id (adds a suffix if taken).",
    inputSchema: { companyName: z.string(), companyIdNumber: z.string() },
    run: (c, a) => c.post("/onboarding/organization-name", a),
  },
  {
    name: "gambot_search_available_numbers",
    title: "Search phone numbers to buy (by country)",
    description:
      "List phone numbers available to purchase for a country (via Twilio), so you can pick one to buy as the account's SIM/number. " +
      "Pass the chosen phoneNumber to gambot_create_paid_account (or gambot_create_paid_account_self_serve with no API key) as simInfo.selectedSimNumber with simInfo.purchaseInTwilio=true. A bought number is prepaid - never a trial.",
    inputSchema: {
      countryCode: z.string().describe("ISO-3166 alpha-2 country code, e.g. \"US\", \"GB\", \"IL\"."),
      numberType: z.enum(["local", "mobile", "tollfree", "national"]).optional().describe("Default local."),
    },
    run: (c, a) => c.post("/onboarding/available-numbers", a),
  },
  {
    name: "gambot_create_trial_account",
    title: "Create trial account",
    description:
      "Create a new FREE-TRIAL organization + first user (no card required). Login credentials (temp password) are emailed & WhatsApp'd to the contact. " +
      "WhatsApp/number options: (Gambot does NOT provide any free / test / sandbox numbers - never offer or suggest one) · useCoexisting (existing WhatsApp Business number in simInfo.simNumberEntered) · " +
      "BYO SIM (the customer's own number in simInfo.simNumberEntered) · Buying a SIM/number from us is NOT available on a trial (it is prepaid with no trial) - use gambot_create_paid_account for that. " +
      "GLOBAL: send companyInfo.timezone (IANA) and companyInfo.country (ISO-3166 alpha-2) — they drive scheduling and locale. Neither hard-fails: a missing/invalid timezone is derived from country (else defaults to Asia/Jerusalem). " +
      COMPANY_URL_HINT +
      "AFTER CREATING: the contact person keeps getting WhatsApp reminders from Gambot to finish onboarding (WhatsApp connection) until they connect - tell the customer to expect them; see gambot_get_onboarding_status for the full list of what Gambot sends. " +
      TRIAL_LIMITS_HINT +
      PAYMENT_METHODS_HINT +
      "For a paid account with a card on file (no trial) use gambot_create_paid_account instead. After creating, connect WhatsApp via the returned wabaConnectUrl or gambot_exchange_waba_token.",
    inputSchema: {
      plan: z.string().optional().describe("Growth / Pro / Business (default Growth). The older names Basic / Premium / Enterprise are still accepted."),
      currency: z.string().optional().describe("ILS / USD / EUR / GBP."),
      payEach: z.enum(["monthly", "yearly"]).optional(),
      useCoexisting: z.boolean().optional().describe("Use an existing WhatsApp Business number (coexistence)."),
      companyInfo: z
        .record(z.any())
        .describe("{ organizationName (required), timezone (IANA, recommended, e.g. \"America/New_York\"; derived from country if omitted), country (ISO-3166 alpha-2, e.g. \"US\"), companyName, idNumber, companyUrl (the business website or a public page: ASK for it - Gambot scans it to build the AI bot, Q&A and catalog; if the customer skips, omit it and no AI bot is built), companyPhoneNumber }."),
      contactInfo: z
        .record(z.any())
        .optional()
        .describe("{ contactFullName, contactEmail, contactPhoneNumber }."),
      simInfo: z
        .record(z.any())
        .optional()
        .describe("{ hasSim, simNumberEntered }. Trial accounts use the customer's own number (hasSim=true + simNumberEntered) or coexistence. Buying a number from Gambot is prepaid-only: use gambot_create_paid_account (purchaseInTwilio + selectedSimNumber)."),
    },
    run: (c, a) => c.post("/onboarding/create-trial", a),
  },
  {
    name: "gambot_create_paid_account",
    title: "Create paid account (no trial, card required)",
    description:
      "Create a new organization that goes STRAIGHT TO PAID — no free trial month. A payment method is MANDATORY: pass a `card` object; " +
      "the card is verified first, then (if buying a number: simInfo.purchaseInTwilio=true + simInfo.selectedSimNumber) the number is bought and the FIRST period (plan + SIM) is charged immediately - prepaid, no trial for the subscription or the SIM. If the charge fails nothing is created and the number is released. The card token is then saved for renewals. " +
      "Use this when an AI agent has the customer's card and should provision a paying account in one call. Same number options and the same graceful " +
      "companyInfo.timezone/country handling as gambot_create_trial_account (neither hard-fails). The raw card is sent only to the PCI-compliant clearing provider and never stored. " +
      "This card is the GAMBOT subscription card only - the customer STILL has to add the separate Meta payment method for the WhatsApp account (required before any template is sent; no API for it). " + PAYMENT_METHODS_HINT +
      COMPANY_URL_HINT,
    inputSchema: {
      plan: z.string().optional().describe("Growth / Pro / Business (default Growth). The older names Basic / Premium / Enterprise are still accepted."),
      currency: z.string().optional(),
      payEach: z.enum(["monthly", "yearly"]).optional(),
      useCoexisting: z.boolean().optional(),
      companyInfo: z
        .record(z.any())
        .describe("{ organizationName (required), timezone (IANA, recommended; derived from country if omitted), country (ISO-3166 alpha-2), companyName, idNumber, companyUrl (the business website or a public page: ASK for it - Gambot scans it to build the AI bot, Q&A and catalog; if the customer skips, omit it and no AI bot is built), companyPhoneNumber }."),
      contactInfo: z
        .record(z.any())
        .optional()
        .describe("{ contactFullName, contactEmail, contactPhoneNumber }."),
      simInfo: z
        .record(z.any())
        .optional()
        .describe("{ hasSim, simNumberEntered, selectedSimNumber, purchaseInTwilio }."),
      card: z
        .record(z.any())
        .describe("REQUIRED. { cardNumber, expirationDate (\"MM/YY\" or \"MM/YYYY\"), cvv?, holderId? }."),
    },
    run: (c, a) => c.post("/onboarding/create-paid", a),
  },
  {
    name: "gambot_add_payment_method",
    title: "Add payment method (card on file)",
    description:
      "Verify a card with the clearing provider (Tranzila) and save its token to an organization, so an AI agent with the customer's card can put a " +
      "payment method on file without the hosted page. The raw card is sent only to the PCI-compliant clearing provider and never stored. " +
      "This is the GAMBOT subscription card ONLY: the separate payment method of the WhatsApp Business account at META (required before any template is sent) CANNOT be added by any API/MCP - Meta needs cardholder verification; the customer adds it himself (video + exact path: gambot_get_payment_methods_guide), and you must never ask for card details for Meta. " +
      "Use it only when the customer gave you the card for exactly this purpose and approved it; never repeat, log or store the card number / CVV. " +
      "For a hosted alternative (customer types the card, the card never reaches you), use gambot_create_payment_link. " +
      "IMPORTANT — for an organization that is still on a FREE TRIAL, saving a card here STARTS THE PAID PLAN: ALL the trial limits (AI replies, bot conversations, broadcast, e-mail, API/MCP credits - see gambot_get_trial_limits) are lifted immediately, " +
      "the account becomes active and the FIRST CHARGE is scheduled for TOMORROW. Confirm with the customer before calling. The response field paidPlanStarted=true tells you this happened. " +
      "Pass startPaidPlan=false only to store the card WITHOUT converting (the trial and its caps continue). For an already-paying organization this only updates the card; nothing else changes.",
    inputSchema: {
      organizationName: z.string(),
      plan: z.string().optional(),
      card: z
        .record(z.any())
        .describe("REQUIRED. { cardNumber, expirationDate (\"MM/YY\"), cvv?, holderId? }."),
      startPaidPlan: z
        .boolean()
        .optional()
        .describe("Default true. For a TRIAL org, true = saving the card starts the paid plan (caps lifted, first charge tomorrow). false = save the card only, stay on trial."),
    },
    run: (c, a) => c.post("/onboarding/add-payment-method", a),
  },
  {
    name: "gambot_create_payment_link",
    title: "Create payment link",
    description:
      "ONBOARDING ONLY — build a hosted link where a NEW Gambot customer saves a card on file for their Gambot subscription. Card data is never handled by the API — share the URL; the card token is saved on success. " +
      "NOT for charging an organization's own customers — for that use gambot_create_clearing_payment_link. " +
      "IMPORTANT — if the organization is still on a FREE TRIAL, the link is a 'Start paid plan' step: once the customer saves the card the paid plan starts (trial caps lifted, account active, FIRST CHARGE scheduled for TOMORROW). " +
      "Tell the customer this before sharing the link. Pass startPaidPlan=false to only store the card and stay on trial. For an already-paying organization the link just updates the card. " +
      "This is the GAMBOT card only - the separate Meta payment method for the WhatsApp account is added by the customer in Meta (no API; see gambot_get_payment_methods_guide).",
    inputSchema: {
      organizationName: z.string(),
      startPaidPlan: z
        .boolean()
        .optional()
        .describe("Default true. For a TRIAL org, true = the hosted card page starts the paid plan after the card is saved (first charge tomorrow). false = card only, stay on trial."),
      plan: z.string().optional(),
      price: z.union([z.string(), z.number()]).optional(),
      paymentCycle: z.string().optional().describe("monthly / yearly."),
      currency: z.string().optional(),
      companyName: z.string().optional(),
      contactEmail: z.string().optional(),
      contactPhoneNumber: z.string().optional(),
      contactFullName: z.string().optional(),
      simNumber: z.string().optional(),
      hasSim: z.union([z.string(), z.boolean()]).optional(),
    },
    run: (c, a) => c.post("/onboarding/payment-link", a),
  },
  {
    name: "gambot_get_clearing_status",
    title: "Get clearing (סליקה) status",
    description:
      "Check whether THIS organization has a credit-card clearing provider (סליקה) configured in Settings → Clearing: activeProvider, enabledProviders, testMode and the auto-invoice settings. " +
      "`canCreatePaymentLinks` tells you if gambot_create_clearing_payment_link will work; when false the `reason` says what a human must configure in the app. Call this BEFORE offering a payment link.",
    inputSchema: {},
    run: (c) => c.get("/payments/clearing"),
  },
  {
    name: "gambot_create_clearing_payment_link",
    title: "Create clearing payment link (charge a customer)",
    description:
      "Create a payment link (קישור לתשלום) to charge one of the organization's OWN customers by credit card, through the organization's configured clearing provider (סליקה). " +
      "Requires clearing to be set up (see gambot_get_clearing_status) — otherwise error `clearing_not_configured` and a human must configure it in Settings → Clearing. " +
      "Give either amount (+ description), items[], or invoiceId / quoteId (amount defaults to the invoice's open balance / quote total and customer details are copied; the link is attached to that document). " +
      "payments = max installments. Returns { transactionId, shareUrl } — send shareUrl to the customer (e.g. with gambot_send_text). The transaction appears in the app's Transactions screen " +
      "(track with gambot_get_transaction); when the org enabled auto-invoice, the accounting document is issued automatically after payment. " +
      "Different from gambot_create_payment_link (that one is the Gambot-subscription onboarding link).",
    inputSchema: {
      amount: z.number().optional().describe("Amount to charge in ILS (VAT-inclusive by default)."),
      description: z.string().optional().describe("What the payment is for (shown to the customer)."),
      customerName: z.string().optional(),
      customerPhone: z.string().optional(),
      customerEmail: z.string().optional(),
      payments: z.number().int().min(1).optional().describe("Maximum installments (default 1)."),
      vatInclusive: z.boolean().optional().describe("Whether amount already includes VAT (default true)."),
      items: z
        .array(z.object({ name: z.string(), unitPrice: z.number(), quantity: z.number().optional() }))
        .optional()
        .describe("Line items (amount = their sum when amount is omitted)."),
      invoiceId: z.string().optional().describe("Pay an existing invoice (amount defaults to its open balance)."),
      quoteId: z.string().optional().describe("Pay an existing quote (amount defaults to its total)."),
    },
    run: (c, a) => c.post("/payment-links", a),
  },
  {
    name: "gambot_get_waba_connect_link",
    title: "Get WhatsApp (WABA) connect link",
    description:
      "Get the hosted page URL where the customer completes Meta Embedded Signup (the Facebook popup) to connect their WhatsApp Business account. " +
      "REQUIRES AN EXISTING ACCOUNT: call gambot_create_trial_account FIRST (no key/form needed) and pass the exact organizationName it returned — never invent one (a non-existent organization is refused with ORGANIZATION_NOT_FOUND). " +
      "The create call already returns wabaConnectUrl, so you normally don't need this tool right after creating.",
    inputSchema: { organization: z.string().describe("The organizationName returned by gambot_create_trial_account. Must already exist.") },
    run: (c, a) => c.get("/onboarding/waba/connect-link", { organization: a.organization }),
  },
  {
    name: "gambot_exchange_waba_token",
    title: "Exchange Meta code (connect WhatsApp)",
    description:
      "Complete Meta Embedded Signup by exchanging the authorization code returned by the Facebook popup. Registers the WABA, subscribes webhooks and registers the phone number.",
    inputSchema: {
      code: z.string().describe("Authorization code from the Meta Embedded Signup popup."),
      organization: z.string(),
      isCoexisting: z.boolean().optional(),
      wabaId: z.string().optional(),
      phoneNumberId: z.string().optional(),
      coexistingPhoneNumber: z.string().optional(),
    },
    run: (c, a) => c.post("/onboarding/waba/exchange-token", a),
  },
  {
    name: "gambot_send_onboarding_verification",
    title: "Send onboarding verification code",
    description:
      "Send a 6-digit verification code to the customer's email AND WhatsApp. Public (no token). Required ONLY before creating a self-serve account that BUYS a phone number (proves the customer owns the email/phone, so we don't buy numbers for fake accounts). " +
      "Returns { verificationId } — collect the code from the customer, then call gambot_verify_onboarding_code. Co-existence / bring-your-own do NOT need this (only buying a number does).",
    inputSchema: {
      email: z.string().describe("Customer email — the code is sent here."),
      phoneNumber: z.string().describe("Customer WhatsApp number (E.164) — the code is sent here too."),
      name: z.string().optional(),
      companyName: z.string().optional(),
      companyIdNumber: z.string().optional(),
    },
    run: (c, a) => c.post("/onboarding/verification/send", a),
  },
  {
    name: "gambot_verify_onboarding_code",
    title: "Verify onboarding code",
    description:
      "Verify the 6-digit code the customer received (from gambot_send_onboarding_verification). Public (no token). On success returns { verified:true }; pass the same verificationId to gambot_create_paid_account_self_serve to create a prepaid account that buys a phone number.",
    inputSchema: {
      verificationId: z.string().describe("From gambot_send_onboarding_verification."),
      code: z.string().describe("The 6-digit code the customer received by email/WhatsApp."),
    },
    run: (c, a) => c.post("/onboarding/verification/verify", a),
  },
  {
    name: "gambot_get_onboarding_status",
    title: "Get onboarding status",
    description:
      "Check where an organization is in onboarding: whether the account exists, a card is on file, and WhatsApp (WABA) is connected. " +
      "Use this to POLL after create-trial (Meta Embedded Signup finishes in the browser, not in the agent). Returns " +
      "{ accountCreated, cardOnFile, wabaConnected, status (not_found|account_created|connected), aiBot, wabaConnectUrl, paymentUrl, paymentMethods, nextStep }. " +
      "cardOnFile is the GAMBOT subscription card only - it does NOT tell you whether the Meta payment method of the WhatsApp account exists (that one is required to send templates and only the customer can add it: paymentMethods.metaVideoUrl); never say 'fully set up' because cardOnFile is true. " +
      "aiBot = the AI bot Gambot built from the website given at signup: { state: on | off | frozen | building | not_built, hasWebsite, note, heldReason? }. " +
      "on = it is switched on and answering; off = built but kept OFF (site not provably the business's own, or too little content - the owner switches it on in the app); " +
      "frozen = the free trial's 100 AI replies are used up and no card is on file: it answers nobody and cannot be switched on - give the customer paymentUrl to add a payment method (the paid plan starts and the AI comes back by itself); " +
      "building = the background scan is still running (poll again in a few minutes); not_built = no website was given, so there is no AI bot. Tell the customer the state and the note. If aiBot is missing from the response, do not claim anything about the bot being on or off. " +
      "WHAT GAMBOT SENDS BY ITSELF after signup (so you can tell the customer what to expect; these are WhatsApp messages from Gambot's own number to the contact person's phone, in Hebrew for a 972 number and English for any other): " +
      "while status is account_created (WhatsApp not connected yet) onboarding reminders at ~1 hour, the next day 18:30, day 3 10:00 and day 7 10:00 (the last), which stop as soon as WhatsApp connects; " +
      "after it connects: for a trial account a welcome menu (~30 min) and a mobile-app message (~15 min) (the old '3 days later' reminder is switched off - do not promise it), " +
      "and - only if Gambot switched the AI bot on by itself - a 'your AI bot is on' message right when the account connects to Meta (within about a minute; quiet hours / a live chat can delay it a few hours) with buttons: edit the bot, edit its information, turn it off. " +
      "Public — works without a token.",
    inputSchema: { organization: z.string() },
    run: (c, a) => c.get("/onboarding/status", { organization: a.organization }),
  },
  {
    name: "gambot_get_trial_limits",
    title: "Get free-trial limits",
    description:
      "What the FREE TRIAL includes, in one place (public - works without a token; the numbers come live from Gambot, never from memory): the trial length, every lifetime limit of the whole trial (AI bot replies, new bot conversations, " +
      "WhatsApp broadcast messages, marketing e-mails, API/MCP credits), HOW API/MCP credits are counted (MESSAGES only: 1 per message sent, 0.25 per message forwarded to the customer's webhook - an incoming message, or one sent from the WhatsApp Business app - 1 per campaign recipient; reading data and configuring - AI settings, bots, templates - is free), " +
      "what happens when a limit is reached (HTTP 402 TRIAL_API_CREDITS_EXHAUSTED for the API/MCP) and what lifts ALL the limits at once (saving a card + starting the paid plan). " +
      "Call it when the customer asks what the trial includes or before you promise anything about limits, and tell them data.summary (en/he) - never invent other numbers or say 'unlimited'. gambot_create_trial_account returns the same object as trialLimits. " +
      "Returns { trialDays, cardRequired, limits:[{ key, limit, unit, atLimit, noticeAt? }], apiCredits, liftedBy, notIncluded, summary, agentGuidance }.",
    inputSchema: {},
    run: (c) => c.get("/trial-limits"),
  },
  {
    name: "gambot_get_payment_methods_guide",
    title: "Payment methods guide (Gambot card + Meta payment method)",
    description:
      "The exact, short answer to 'where do I add a payment method / do I need a card / why are my templates not sending' (public - works without a token; read live from Gambot, never from memory). " +
      "There are TWO separate payment methods: (1) GAMBOT - the subscription card: NOT required at the start (free trial, no card), needed to go on after the trial and it lifts the trial limits; can be put on file through the API/MCP (gambot_create_payment_link = hosted page; gambot_add_payment_method = you enter the card the customer gave you; gambot_create_paid_account[_self_serve] = new account, no trial). " +
      "(2) META - the payment method of the customer's WhatsApp Business account: REQUIRED from the start, without it NO template message is sent (Meta error 131042 / API PAYMENT_METHOD_REQUIRED); it is separate from Meta Ads billing and Meta provides NO API for adding a card (cardholder verification), so ONLY THE CUSTOMER can add it in Meta Business Settings > Billing & Payments - never offer to enter it and never ask for card details for Meta. " +
      "Returns { summary (en/he - tell the customer this, once, briefly, in their language), gambot { when, whereInApp, viaApiMcp[] }, meta { when, whyNoApi, where, videoUrl (the walkthrough video to give the customer), moreVideos[], symptom, afterAdding }, agentGuidance }. " +
      "Call it when the customer signs up, asks about cards / payment / billing, or a send fails with 131042 / PAYMENT_METHOD_REQUIRED. gambot_create_trial_account / gambot_get_onboarding_status also carry a short paymentMethods block. Use only the links in it - never invent a video or a step.",
    inputSchema: {},
    run: (c) => c.get("/onboarding/payment-methods"),
  },

  // ── Analytics & reporting (read-only KPIs; numbers match the in-app dashboard) ────────────────
  // Period selection shared by most tools: period = today | yesterday | week | month | 30d | all
  // (default month), or pass explicit from/to (yyyy-MM-dd). Day boundaries follow Israel time.
  {
    name: "gambot_analytics_summary",
    title: "Analytics summary (KPIs)",
    description:
      "One-shot KPI snapshot for a period: WhatsApp message volume (incoming/outgoing + per-agent breakdown), " +
      "new contacts (incl. from CTWA ads), leads (created/won/open), support tickets (פניות: created/closed/open), " +
      "tasks (created/completed/open/overdue) and bots (runs/completed/active/failed/completionRate). " +
      "USE THIS to answer 'how are we doing today / this month', " +
      "'how many messages did we send', 'how many new leads', etc. Set userId to scope to a single team member; " +
      "omit it to get the whole org (the per-agent breakdown still shows each user).",
    inputSchema: {
      period: z.enum(["today", "yesterday", "week", "month", "30d", "all"]).optional()
        .describe("Time window. Default: month (month-to-date)."),
      from: z.string().optional().describe("Start date yyyy-MM-dd (overrides period)."),
      to: z.string().optional().describe("End date yyyy-MM-dd (overrides period)."),
      userId: z.string().optional().describe("Scope all KPIs to one org user (their uID)."),
      phoneNumberId: z.string().optional().describe("Scope messages to one WhatsApp number (multi-number orgs)."),
    },
    run: (c, a) => c.get("/analytics/summary", {
      period: a.period, from: a.from, to: a.to, userId: a.userId, phoneNumberId: a.phoneNumberId,
    }),
  },
  {
    name: "gambot_analytics_messages",
    title: "Message volume analytics",
    description:
      "WhatsApp message volume for a period: total, incoming, outgoing, how many were sent by bots vs humans, " +
      "and a per-agent breakdown (byAgent) — how many messages each user sent. Use for 'how many messages went " +
      "out today', 'inbound vs outbound this month', 'who sent the most messages'.",
    inputSchema: {
      period: z.enum(["today", "yesterday", "week", "month", "30d", "all"]).optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      userId: z.string().optional().describe("Scope to one agent's sends."),
      phoneNumberId: z.string().optional(),
    },
    run: (c, a) => c.get("/analytics/messages", {
      period: a.period, from: a.from, to: a.to, userId: a.userId, phoneNumberId: a.phoneNumberId,
    }),
  },
  {
    name: "gambot_analytics_transcript",
    title: "Conversation transcript feed (message content)",
    description:
      "Read the ACTUAL message CONTENT across ALL conversations for a time window (default: today) as a flat, " +
      "time-ordered feed. Each message has: time, phone, contactName, direction (incoming=from the customer / " +
      "outgoing=from the team or bot), sender (customer name, agent name, 'Gambot AI', 'Gambot MCP', …), senderId, " +
      "type, messageType and text. THIS is the tool for QUALITATIVE questions about conversations — e.g. " +
      "'how did my employees reply today?', 'which customers seem upset / frustrated?', 'summarize today's chats', " +
      "'did anyone ask about prices / cancel?', 'how did agent X handle their chats?'. After calling it, analyze the " +
      "returned messages yourself to answer. For pure COUNTS use gambot_analytics_messages instead (cheaper). " +
      "Filter by direction, by userId (one agent's replies), or by phone (a single conversation). Returns up to " +
      "`limit` most-recent messages (truncated=true means older ones were dropped — narrow the window or raise limit).",
    inputSchema: {
      period: z.enum(["today", "yesterday", "week", "month", "30d", "all"]).optional()
        .describe("Time window. Default: today. Or pass from/to."),
      from: z.string().optional().describe("Start date yyyy-MM-dd (overrides period)."),
      to: z.string().optional().describe("End date yyyy-MM-dd (overrides period)."),
      direction: z.enum(["incoming", "outgoing"]).optional()
        .describe("Only inbound (customer) or only outbound (team/bot) messages."),
      userId: z.string().optional().describe("Only messages sent by this team member (their uID)."),
      phone: z.string().optional().describe("Limit to a single conversation (customer phone, e.g. 9725…)."),
      limit: z.number().int().optional().describe("Max messages to return (default 500, max 2000; most-recent kept)."),
    },
    run: (c, a) => c.get("/analytics/transcript", {
      period: a.period, from: a.from, to: a.to, direction: a.direction, userId: a.userId, phone: a.phone, limit: a.limit,
    }),
  },
  {
    name: "gambot_analytics_overview",
    title: "Lifetime message overview",
    description:
      "Lifetime WhatsApp totals (total / sent / received / delivered / read / failed) plus a last-6-months trend. " +
      "Cheap (served from a cached view). Use for all-time totals or a monthly trend chart; for a specific period use gambot_analytics_messages.",
    inputSchema: {},
    run: (c) => c.get("/analytics/overview"),
  },
  {
    name: "gambot_analytics_daily_conversations",
    title: "Daily message time series",
    description:
      "A day-by-day time series of inbound / outbound / AI messages across a range (default: last 30 days). Ideal for charts and trends.",
    inputSchema: {
      from: z.string().optional().describe("Start date yyyy-MM-dd (default: 30 days ago)."),
      to: z.string().optional().describe("End date yyyy-MM-dd (default: today)."),
      phoneNumberId: z.string().optional(),
    },
    run: (c, a) => c.get("/analytics/daily-conversations", { from: a.from, to: a.to, phoneNumberId: a.phoneNumberId }),
  },
  {
    name: "gambot_analytics_contacts",
    title: "Contacts analytics",
    description:
      "New contacts in the period, how many came from CTWA (Click-to-WhatsApp ads), and a breakdown by creation method (manual / incoming_message / api / ...).",
    inputSchema: {
      period: z.enum(["today", "yesterday", "week", "month", "30d", "all"]).optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      userId: z.string().optional(),
    },
    run: (c, a) => c.get("/analytics/contacts", { period: a.period, from: a.from, to: a.to, userId: a.userId }),
  },
  {
    name: "gambot_analytics_leads",
    title: "Leads / sales pipeline analytics",
    description:
      "Sales pipeline snapshot: open / won / lost this month, total pipeline value, and breakdowns by stage, source and user (salesByUser).",
    inputSchema: {},
    run: (c) => c.get("/analytics/leads"),
  },
  {
    name: "gambot_analytics_cases",
    title: "Support tickets (פניות) analytics",
    description:
      "Support tickets / פניות for the period: created, closed, resolved, still-open, SLA compliance and a breakdown by stage. " +
      "('cases' is Gambot's internal name for פניות / inquiries / tickets.)",
    inputSchema: {
      period: z.enum(["today", "yesterday", "week", "month", "30d", "all"]).optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      userId: z.string().optional(),
    },
    run: (c, a) => c.get("/analytics/cases", { period: a.period, from: a.from, to: a.to, userId: a.userId }),
  },
  {
    name: "gambot_analytics_tasks",
    title: "Tasks analytics",
    description:
      "Task KPIs: totals, open / in-progress / completed / overdue, and breakdowns by priority, category and assignee. Set userId to scope to one assignee.",
    inputSchema: {
      userId: z.string().optional().describe("Scope to one assignee (their uID)."),
    },
    run: (c, a) => c.get("/analytics/tasks", { userId: a.userId }),
  },
  {
    name: "gambot_analytics_ctwa",
    title: "CTWA (Click-to-WhatsApp) analytics",
    description:
      "Click-to-WhatsApp ad performance: the unique ads that drove conversations (id + headline), and how many new contacts in the period came from CTWA ads.",
    inputSchema: {
      period: z.enum(["today", "yesterday", "week", "month", "30d", "all"]).optional(),
      from: z.string().optional(),
      to: z.string().optional(),
    },
    run: (c, a) => c.get("/analytics/ctwa", { period: a.period, from: a.from, to: a.to }),
  },
  {
    name: "gambot_analytics_bots",
    title: "Bots / automations analytics",
    description:
      "WhatsApp bot / automation performance for a period: totalRuns, completedRuns, activeRuns, failedRuns, " +
      "completionRate (%), uniqueContacts engaged, and a per-bot breakdown (byBot: botId, name, status, runs, " +
      "completed, active, failed, uniqueContacts) sorted by run volume. Also reports botsConfigured (total/active/bots). " +
      "Use for 'how are my bots doing', 'which bot ran the most', 'bot completion rate this month'. " +
      "Use gambot_list_bots for the bot catalog and gambot_get_bot for one bot's full definition.",
    inputSchema: {
      period: z.enum(["today", "yesterday", "week", "month", "30d", "all"]).optional()
        .describe("Time window. Default: month (month-to-date)."),
      from: z.string().optional().describe("Start date yyyy-MM-dd (overrides period)."),
      to: z.string().optional().describe("End date yyyy-MM-dd (overrides period)."),
    },
    run: (c, a) => c.get("/analytics/bots", { period: a.period, from: a.from, to: a.to }),
  },

  // ── Webhooks (event forwarding) ─────────────────────────────────────────────
  {
    name: "gambot_register_webhook",
    title: "Register event-forwarding webhook",
    description:
      "Register (or update) a WEBHOOK so Gambot POSTs every matching WhatsApp event to your server as it happens. " +
      "Each delivery is a JSON 'envelope': { type, event, types[], organization, receivedAt, meta_obj } where meta_obj is Meta's raw payload, " +
      "plus request headers X-Gambot-Organization and X-Gambot-Event. " +
      "INSTAGRAM / MESSENGER DMs arrive at the SAME url as type 'incoming_message' (same `incomingMessage` switch), told apart by a top-level `channel` ('instagram' | 'messenger'; absent = WhatsApp) and a normalized `message` { chatKey, senderId, name, text, messageId, messageType (regular | buttonClick), attachments[{type,url}], pageId, ... } next to Meta's own payload in meta_obj (entry[].messaging[]); " +
      "answer with gambot_send_social_message using message.chatKey (inside Meta's 24 h window). Do NOT read these events as WhatsApp ones (no meta_obj.entry[].changes). Comments are not forwarded. Provide the destination `url` (https recommended); optionally an `authHeader` " +
      "we send verbatim as the Authorization header on every call, and `events` toggles to choose which event types to receive (all on by default). " +
      "This is the programmatic equivalent of Settings → Event Forwarding, so it also shows up in the console. " +
      "COST (API/MCP credits): every MESSAGE forwarded to your URL counts a quarter credit (4 = 1 credit), once per message and only after your URL answered 2xx - an incoming message (`incomingMessage` switch) and a message sent from the WhatsApp Business app (smb_message_echoes, `other` switch; edits and deletions are free). Statuses, templates, contact changes and history are free. Turn the switch off to stop receiving (and counting) them. " +
      "With one WhatsApp number, omit `from` — this URL is the organization default. With more than one number, pass `from` (the phone, e.g. 97250…) to give THAT number its own URL and event switches; call it once per number. Numbers without their own URL keep this organization default. Business events are not per number: they stay on the organization webhook (register once without `from`, or pass `subscribe` together with `from`). " +
      "BUSINESS EVENTS (opt-in, off by default): pass `subscribe` (e.g. ['signature.signed','form.submitted','payment.succeeded','invoice.issued','document.submitted']) to ALSO receive those events at the same URL. " +
      "They arrive as { type, event, eventId, organization, receivedAt, data:{...} } (no meta_obj); use X-Gambot-Message-Id / eventId to de-duplicate. Omit `subscribe` to keep the current subscription. " +
      "TAPS ON BUTTONS / LISTS (how an integration receives the customer's ANSWER): when a customer taps a reply button or a list row (a message sent with gambot_send_buttons / gambot_send_list, a bot or the AI agent) or a quick-reply button of a template, the SAME 'incoming_message' event (same `incomingMessage` switch, same quarter credit) carries a flat `interaction` block next to meta_obj: " +
      "{ kind: 'button_reply' | 'list_reply' | 'template_button', id (the id you gave that option; for a template button its payload, or its text when it has none), title, answer (= title: what the customer chose), description (list rows), contextMessageId (the message that was tapped = the messageId its send returned), messageId (the customer's reply), from (the customer's phone), phoneNumberId }. " +
      "Branch on interaction.id (and contextMessageId to know WHICH message), then answer with gambot_send_text / gambot_send_buttons / gambot_send_list to interaction.from - the HTTP response of your webhook is NOT sent to the customer, the answer is a separate send. meta_obj keeps Meta's raw payload (there our button ids carry a 'gbi:' prefix). Several taps in one event (rare) are also listed in `interactions`. " +
      "After registering, verify it with gambot_test_webhook (pass event to preview a business event's payload, interaction to preview a tap). To stop delivery use gambot_delete_webhook.",
    inputSchema: {
      url: z.string().describe("Destination URL that will receive POSTs, e.g. https://your-server.com/webhook"),
      subscribe: z
        .array(z.enum(["signature.signed", "document.submitted", "form.submitted", "payment.succeeded", "invoice.issued"]))
        .optional()
        .describe("Business events to receive in addition to WhatsApp events (replaces the current list). signature.signed = all signers signed; document.submitted = a fill-only document form was completed; form.submitted = a web form submission; payment.succeeded = a payment was completed; invoice.issued = an accounting document was issued."),
      authHeader: z.string().optional().describe("Optional value sent verbatim as the Authorization header on every call (e.g. 'Bearer my-secret')."),
      events: z
        .object({
          incomingMessage: z.boolean().optional().describe("Forward incoming messages (default true): WhatsApp, and Instagram / Messenger DMs (channel field). A forwarded message counts a quarter API/MCP credit."),
          messageStatus: z.boolean().optional().describe("Forward message status: sent/delivered/read/failed (default true)."),
          templateStatus: z.boolean().optional().describe("Forward template change/approval updates (default true)."),
          other: z.boolean().optional().describe("Forward every other Meta event (default true): messages sent from the WhatsApp Business app (smb_message_echoes - each forwarded message counts a quarter API/MCP credit), contact add/rename/remove in the app (smb_app_state_sync), chat-history import (history), account_update, ..."),
        })
        .optional()
        .describe("Which event types to forward. Omit to receive everything."),
      from: senderNumber,
    },
    run: (c, a) => c.post("/webhooks/forward", { url: a.url, authHeader: a.authHeader, events: a.events, subscribe: a.subscribe, ...(a.from ? { from: a.from } : {}) }),
  },
  {
    name: "gambot_get_webhook",
    title: "Get webhook registration",
    description:
      "Return the organization's event-forwarding webhook: the default URL (every number that has no URL of its own, plus business events) and `numbers` — each WhatsApp line that posts to a different URL, with its own event switches.",
    inputSchema: {},
    run: (c) => c.get("/webhooks/forward"),
  },
  {
    name: "gambot_delete_webhook",
    title: "Unregister webhook",
    description:
      "Disable event forwarding. With no `from`, the organization webhook stops (numbers that have their own URL keep it). With `from`, only that WhatsApp number's URL is removed and it goes back to the organization webhook.",
    inputSchema: { from: senderNumber },
    run: (c, a) => c.del("/webhooks/forward" + (a.from ? `?from=${encodeURIComponent(a.from)}` : "")),
  },
  {
    name: "gambot_test_webhook",
    title: "Send a test webhook event",
    description:
      "Fire a synthetic sample 'incoming_message' envelope (flagged test:true) at the registered webhook URL — or at an override `url` passed here — and return the delivery result: { delivered, statusCode, durationMs, responsePreview }. " +
      "Use this to confirm your endpoint actually receives Gambot's calls. Pass channel='instagram' or 'messenger' to receive a sample DM instead (its real shape: channel, message.chatKey, meta_obj.entry[].messaging[]). " +
      "Pass interaction='button_reply' | 'list_reply' | 'template_button' to receive a sample TAP - a customer pressing a reply button, choosing a list row or pressing a quick-reply button of a template - in its real shape, with the normalized `interaction` block (kind, id, title, answer, contextMessageId, from) the live event carries. The attempt is recorded in the delivery log.",
    inputSchema: {
      url: z.string().optional().describe("Optional override URL to test instead of the registered one (lets you test before registering)."),
      authHeader: z.string().optional().describe("Optional Authorization header to send with the override URL test."),
      channel: z
        .enum(["instagram", "messenger"])
        .optional()
        .describe("Send a sample Instagram / Messenger DM (incoming_message with channel + message.chatKey) instead of the WhatsApp sample."),
      event: z
        .enum(["signature.signed", "document.submitted", "form.submitted", "payment.succeeded", "invoice.issued"])
        .optional()
        .describe("Send a sample of this BUSINESS event (its real payload shape, test:true) instead of the default incoming_message sample."),
      interaction: z
        .enum(["button_reply", "list_reply", "template_button"])
        .optional()
        .describe("Send a sample TAP instead of the default text message: button_reply = the customer pressed a reply button, list_reply = chose a list row, template_button = pressed a quick-reply button of a template. The envelope carries the `interaction` block."),
      from: senderNumber,
    },
    run: (c, a) =>
      c.post("/webhooks/test", {
        url: a.url,
        authHeader: a.authHeader,
        event: a.event,
        channel: a.channel,
        interaction: a.interaction,
        ...(a.from ? { from: a.from } : {}),
      }),
  },

  // ── Connections (connected integrations) ────────────────────────────────────
  {
    name: "gambot_list_connections",
    title: "List connections",
    description:
      "List the organization's connected integrations (the same as Settings → Connections): email & calendar OAuth accounts (Google/Microsoft), Facebook/Meta lead-ads pages, shop/CRM links, plus the org's WhatsApp numbers. " +
      "Only non-secret metadata is returned (ids, providers, status, account email). Use a connection's id as the connectionId elsewhere (e.g. gambot_list_facebook_lead_forms, gambot_create_facebook_lead_bot) and its provider ('google'/'microsoft') to pick a mailbox/calendar.",
    inputSchema: {
      type: z.string().optional().describe("Optional connectionType filter, e.g. 'FacebookLeadAds'."),
    },
    run: (c, a) => c.get("/connections", { type: a.type }),
  },

  // ── Email (transactional send + email campaigns) ────────────────────────────
  {
    name: "gambot_send_email",
    title: "Send email",
    description:
      "Send a single email over a connected Google/Microsoft mailbox (Settings → Connections). Provide to, subject and body. " +
      "Sends ONLY from the organization's own connected mailbox (never Gambot's shared mailbox); with none connected it fails with no_mailbox_connected, an unknown connection returns the available ones. The reply includes connectionId + from. " +
      "Set isHtml=false for plain text. Optionally attach files (attachments: url or contentBase64 per file, up to 10 files / 10MB total). Optionally cc/bcc and a provider ('google'/'microsoft' or a connection id; blank ⇒ first available).",
    inputSchema: {
      to: z.string().describe("Recipient email address."),
      subject: z.string().describe("Email subject."),
      body: z.string().describe("Email body (HTML by default; set isHtml=false for plain text)."),
      isHtml: z.boolean().optional().describe("Whether body is HTML (default true)."),
      cc: z.array(z.string()).optional().describe("Optional CC recipients."),
      bcc: z.array(z.string()).optional().describe("Optional BCC recipients."),
      attachments: z
        .array(
          z.object({
            name: z.string().optional().describe("File name as the recipient sees it (e.g. quote.pdf). Defaults to the url's file name."),
            contentType: z.string().optional().describe("MIME type (e.g. application/pdf). Guessed from the file name when omitted."),
            url: z.string().optional().describe("Public http(s) url of the file (e.g. the url returned by gambot_upload_email_media kind=attachment). Gambot downloads it."),
            contentBase64: z.string().optional().describe("The file itself, base64-encoded. Use this OR url."),
          })
        )
        .optional()
        .describe("Optional files to attach: up to 10 files, 10MB in total. Each needs url or contentBase64."),
      provider: z.string().optional().describe("Which mailbox to send from: 'google'/'microsoft' or a connection id. Blank ⇒ first available."),
    },
    run: async (c, a) => {
      const res: any = await c.post("/email/send", {
        to: a.to,
        subject: a.subject,
        body: a.body,
        isHtml: a.isHtml,
        cc: a.cc,
        bcc: a.bcc,
        provider: a.provider,
        attachments: a.attachments,
      });
      // An older backend silently ignores `attachments` and would send the mail WITHOUT the files; the current one confirms
      // how many it attached (data.attachmentCount). Never let the agent assume the files went out when the server did not say so.
      const wanted = Array.isArray(a.attachments) ? a.attachments.length : 0;
      if (wanted > 0 && res?.data?.attachmentCount !== wanted) {
        return {
          ...res,
          warning: `The email was sent, but the server did not confirm all ${wanted} attachment(s) (attachmentCount=${res?.data?.attachmentCount ?? "missing"}). The files may be MISSING from the email - tell the user and do not claim they were attached.`,
        };
      }
      return res;
    },
  },
  // ── Email templates (תבניות מייל) ───────────────────────────────────────────
  {
    name: "gambot_list_email_templates",
    title: "List email templates",
    description:
      "List the organization's saved email templates (compact: id, name, subject, isHtml, category, variables, attachment count). " +
      "Use a template's id as templateId in gambot_create_email_campaign / gambot_send_test_email.",
    inputSchema: {},
    run: (c) => c.get("/email/templates"),
  },
  {
    name: "gambot_get_email_template",
    title: "Get email template",
    description:
      "Get one email template in full: subject, body, isHtml, variables (the {{names}} used), variableDefaults (default source per variable), attachments, mediaUrls, tags, category.",
    inputSchema: { templateId: z.string() },
    run: (c, a) => c.get(`/email/templates/${encodeURIComponent(a.templateId)}`),
  },
  {
    name: "gambot_create_email_template",
    title: "Create email template",
    description:
      "Create a reusable email template. The body may be PLAIN TEXT (line breaks preserved, links auto-detected, images as markdown ![alt](url)) or HTML (isHtml is inferred from the presence of tags). " +
      "Variables are written as {{name}} in subject/body (Hebrew names are fine, e.g. {{שם החברה}}); {{name}} and {{email}} are always filled from the recipient. " +
      "variableDefaults is the template's AUTOMATIC MAPPING (same model as the WhatsApp auto-mapping): per variable a fixed text, a contact field, or a field of ANY CRM table via { entity, field } — entity: contact | lead (latest lead) | case | quote | order | user (sending user) | org (business). Table mappings fill the variable when the template is picked for ONE recipient in the app (chat / contact / lead / case); campaigns only inherit fixed values and contact fields (they map per recipient / Excel column), botomations map inside the flow. " +
      "FILES: to attach a file to the template (sent with EVERY email), host it first with gambot_upload_email_media (kind='attachment') and pass the returned `attachment` in attachments. " +
      "To put an image INSIDE the body, host it with kind='image' and paste the returned markdown (plain-text body) or url (<img src> in HTML). " +
      "Templates created here have no drag-and-drop design — only subject + body.",
    inputSchema: {
      name: z.string().describe("Template name."),
      subject: z.string().optional().describe("Subject line (may contain {{variables}})."),
      body: z.string().describe("Body: plain text (markdown image syntax allowed) or HTML."),
      isHtml: z.boolean().optional().describe("Force HTML/plain-text; inferred from the body when omitted."),
      category: z.string().optional(),
      tags: z.array(z.string()).optional(),
      variableDefaults: z
        .record(z.any())
        .optional()
        .describe(
          "Automatic mapping per variable name: { \"שם החברה\": \"Acme\" } (fixed value), { \"city\": { \"contactField\": \"city\" } } (contact field), or a CRM table field { \"סכום\": { \"entity\": \"lead\", \"field\": \"price\" } } — entity: contact|lead|case|quote|order|user|org. Omit a variable to leave it manual."
        ),
      attachments: z
        .array(z.object({ name: z.string(), contentType: z.string().optional(), url: z.string() }))
        .optional()
        .describe("Files attached to every email sent with this template (from gambot_upload_email_media)."),
      mediaUrls: z.array(z.string()).optional().describe("Image URLs used in the body (from gambot_upload_email_media kind='image')."),
    },
    run: (c, a) => c.post("/email/templates", a),
  },
  {
    name: "gambot_update_email_template",
    title: "Update email template",
    description:
      "Update an email template — send only the fields that change (name, subject, body, isHtml, category, tags, variableDefaults, attachments, mediaUrls). " +
      "attachments REPLACES the whole attachment list (send [] to remove all). Existing campaigns keep their own saved variable mapping.",
    inputSchema: {
      templateId: z.string(),
      name: z.string().optional(),
      subject: z.string().optional(),
      body: z.string().optional(),
      isHtml: z.boolean().optional(),
      category: z.string().optional(),
      tags: z.array(z.string()).optional(),
      variableDefaults: z.record(z.any()).optional(),
      attachments: z
        .array(z.object({ name: z.string(), contentType: z.string().optional(), url: z.string() }))
        .optional(),
      mediaUrls: z.array(z.string()).optional(),
    },
    run: (c, a) => {
      const { templateId, ...rest } = a;
      return c.patch(`/email/templates/${encodeURIComponent(templateId)}`, rest);
    },
  },
  {
    name: "gambot_delete_email_template",
    title: "Delete email template",
    description: "Delete an email template. Campaigns already created from it are not affected only if they were saved inline — confirm with the user first.",
    inputSchema: { templateId: z.string() },
    run: (c, a) => c.del(`/email/templates/${encodeURIComponent(a.templateId)}`),
  },
  {
    name: "gambot_upload_email_media",
    title: "Upload email image / attachment",
    description:
      "Host a file so it can be used in an email (max 10MB, any file type). Provide a public `url` (Gambot downloads and re-hosts it) OR `contentBase64`. " +
      "kind='attachment' (default) → returns `attachment` { name, contentType, url } to pass in a template's / inline campaign's / single email's (gambot_send_email) `attachments` (PDF, DOCX, XLSX…). " +
      "kind='image' → returns `url` and `markdown` (![name](url)): paste the markdown into a plain-text body, or use the url in an <img src> of an HTML body.",
    inputSchema: {
      url: z.string().optional().describe("Public http(s) URL of the file to host."),
      contentBase64: z.string().optional().describe("The file content, base64-encoded (alternative to url)."),
      fileName: z.string().optional().describe("File name incl. extension (e.g. brochure.pdf)."),
      contentType: z.string().optional().describe("MIME type; guessed from the extension when omitted."),
      kind: z.enum(["attachment", "image"]).optional().describe("Default attachment."),
    },
    run: (c, a) => c.post("/email/media", a),
  },
  {
    name: "gambot_send_test_email",
    title: "Send test email",
    description:
      "Send ONE test email exactly as recipients will receive it (same footer, tracking and the template's attachments), with the subject prefixed '[בדיקה]'. " +
      "Use templateId, or inline subject+body. variables = fixed values for {{variables}} ({ \"שם החברה\": \"Acme\" }); sampleName fills {{name}}. " +
      "Variables left unfilled appear as [name] so you can spot them. Always test before sending a campaign to a large list.",
    inputSchema: {
      to: z.string().describe("Where to send the test."),
      templateId: z.string().optional(),
      subject: z.string().optional(),
      body: z.string().optional(),
      attachments: z
        .array(z.object({ name: z.string(), contentType: z.string().optional(), url: z.string() }))
        .optional()
        .describe("Inline mode only (a template carries its own attachments)."),
      variables: z.record(z.any()).optional(),
      sampleName: z.string().optional(),
      provider: z.string().optional().describe("Mailbox: 'google'/'microsoft' or a connection id."),
    },
    run: (c, a) => c.post("/email/test", a),
  },

  // ── Email campaigns (שיווק במייל) ───────────────────────────────────────────
  {
    name: "gambot_list_email_campaigns",
    title: "List email campaigns",
    description: "List all email marketing campaigns for the organization (status, schedule, recipient counts — no heavy fields).",
    inputSchema: {},
    run: (c) => c.get("/email/campaigns"),
  },
  {
    name: "gambot_get_email_campaign",
    title: "Get email campaign",
    description: "Get a single email campaign by id (content source, variable mapping, audience, Excel recipients, schedule, status).",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.get(`/email/campaigns/${encodeURIComponent(a.campaignId)}`),
  },
  {
    name: "gambot_get_email_campaign_results",
    title: "Get email campaign results",
    description:
      "Results of an email campaign: stats { total, sent, opened, clicked, failed, bounced } (opened includes clicked; clicked = recipients who clicked a link) " +
      "and one row per recipient { email, name, status (sent|opened|clicked|failed|bounced), sentAt, openedAt, openCount, clicked, clickCount, clickedUrls[], lastClickedAt, replied, errorMessage }. " +
      "Also clicksByLink [{ url, recipients }] = how many different recipients clicked each link/button. Every link in a campaign mail is tracked automatically. " +
      "Mail-scanner/bot clicks are excluded; 'opened' is pixel-based (Apple Mail / blocked images distort it) so prefer clicks as the stronger engagement signal. " +
      "To find who did NOT open / did NOT click, filter the recipient rows (opened/status/clicked). Only mails sent after the tracking release carry click data.",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.get(`/email/campaigns/${encodeURIComponent(a.campaignId)}/results`),
  },
  {
    name: "gambot_get_email_audience_preview",
    title: "Preview email campaign audience",
    description:
      "Read-only: how many people a CRM segment resolves to BEFORE creating an email campaign. Pass contactFilters (same shape as gambot_create_email_campaign) or the campaignId of a saved campaign. " +
      "Returns { matchedContacts, withEmail, withoutEmail, unsubscribed, willReceive (= emails that would actually be sent), sample (≤10 { name, email, phoneNumber }), filters (the normalised filters), warnings }. " +
      "An invalid filter is rejected with the exact problem. Nothing is created or sent.",
    inputSchema: {
      contactFilters: z.any().optional().describe(CONTACT_FILTERS_DESC),
      campaignId: z.string().optional().describe("Preview the saved audience of an existing (Contacts) email campaign instead of passing contactFilters."),
    },
    run: (c, a) => c.post("/email/campaigns/audience-preview", a),
  },
  {
    name: "gambot_create_email_campaign",
    title: "Create email campaign",
    description:
      "Create an email marketing campaign — the same engine as the app (scheduling, durable resumable send, no duplicates). " +
      "CONTENT: a saved templateId, OR inline subject+body (plain text or HTML; markdown images allowed) with optional attachments (from gambot_upload_email_media; for template campaigns the files live on the template). " +
      "VARIABLES: {{names}} in the content are resolved per recipient — fixed value (templateVariables: { name: 'value' } or { name: { contactField } }) → CRM contact field → the Excel row's variables → same-name match; template variableDefaults are applied automatically. " +
      "AUDIENCE (choose one): contactFilters for a CRM segment — { logic:'AND'|'OR', filters:[ { filterType:'group', operator:'equals', groupValue:['<tag name from gambot_list_tags>'] }, " +
      "{ filterType:'contactField', fieldName:'<field key from gambot_get_contact_fields>', operator:'equals', value:'<text>' } ] } " +
      "(a Boolean/checkbox field takes value 'true' or 'false' — 'false' also matches contacts on which it was never set; operators: equals, notEquals, contains, notContains, startsWith, endsWith, isEmpty, isNotEmpty, greaterThan, lessThan, before, after…). " +
      "An invalid filter is rejected with the reason, and the response's recipientCount is the number of people who will actually receive it (call gambot_get_email_audience_preview first to check the segment). " +
      "OR excelRecipients ([{ email, name, variables:{ <variableName>: value } }]) for a list — an Excel-based campaign is saved in the exact shape the web app uses, " +
      "so the spreadsheet (email / name / variable columns and mapping) is visible and editable in the campaign screen. Convert the user's Excel/CSV rows into excelRecipients yourself. " +
      "SCHEDULE: runAt (ISO) + timezone, optional scheduleType 'once'|'repeated' with interval/intervalNumber/endCondition. run=true creates AND sends immediately. " +
      "Sending to many people is a bulk action — confirm audience + content with the user first and send a test (gambot_send_test_email). Returns { campaignId, status, recipientCount, warnings }.",
    inputSchema: {
      campaignName: z.string().describe("Campaign name."),
      templateId: z.string().optional().describe("Saved email template id (omit if using inline subject+body)."),
      subject: z.string().optional().describe("Inline subject (when not using a template)."),
      body: z.string().optional().describe("Inline body — plain text or HTML (when not using a template)."),
      attachments: z
        .array(z.object({ name: z.string(), contentType: z.string().optional(), url: z.string() }))
        .optional()
        .describe("Inline-content campaigns only — files attached to every email (from gambot_upload_email_media)."),
      contentSource: z.enum(["template", "inline", "html"]).optional().describe("Inferred from templateId / body when omitted."),
      provider: z.string().optional().describe("Mailbox to send from: 'google'/'microsoft' or a connection id."),
      recipientSource: z.enum(["Contacts", "Excel"]).optional().describe("Inferred from contactFilters / excelRecipients when omitted."),
      contactFilters: z.any().optional().describe(CONTACT_FILTERS_DESC),
      excelRecipients: z
        .array(z.any())
        .optional()
        .describe("List audience: [{ email, name?, variables?:{ <variableName>: value } }]. Extra keys on a row are treated as variables."),
      templateVariables: z
        .any()
        .optional()
        .describe("Fixed/contact-field values per {{variable}}: { \"שם החברה\": \"Acme\", \"city\": { \"contactField\": \"city\" } }."),
      runAt: z.string().optional().describe("Local wall-clock time in `timezone` to schedule the send, e.g. 2026-07-01T09:00:00 (no Z / offset; past times are rejected). Campaign becomes Scheduled."),
      timezone: z.string().optional().describe("IANA timezone for runAt (e.g. 'Asia/Jerusalem')."),
      scheduleType: z.enum(["once", "repeated"]).optional(),
      interval: z.string().optional().describe("For repeated schedules, e.g. 'days' | 'weeks' | 'months'."),
      intervalNumber: z.number().int().optional(),
      endCondition: z.any().optional(),
      run: z.boolean().optional().describe("Create AND send now in one call (default false)."),
    },
    run: (c, a) => c.post("/email/campaigns", a),
  },
  {
    name: "gambot_update_email_campaign",
    title: "Update email campaign",
    description:
      "Update a Draft/Scheduled email campaign — send only the fields that change (same fields as gambot_create_email_campaign; excelRecipients replaces the list). " +
      "Re-registers the schedule when runAt/timezone change. Running/Completed campaigns cannot be edited.",
    inputSchema: {
      campaignId: z.string(),
      campaignName: z.string().optional(),
      templateId: z.string().optional(),
      subject: z.string().optional(),
      body: z.string().optional(),
      attachments: z.array(z.object({ name: z.string(), contentType: z.string().optional(), url: z.string() })).optional(),
      provider: z.string().optional(),
      contactFilters: z.any().optional().describe(CONTACT_FILTERS_DESC),
      excelRecipients: z.array(z.any()).optional(),
      templateVariables: z.any().optional(),
      runAt: z.string().optional(),
      timezone: z.string().optional(),
      scheduleType: z.enum(["once", "repeated"]).optional(),
      interval: z.string().optional(),
      intervalNumber: z.number().int().optional(),
      endCondition: z.any().optional(),
    },
    run: (c, a) => {
      const { campaignId, ...rest } = a;
      return c.patch(`/email/campaigns/${encodeURIComponent(campaignId)}`, rest);
    },
  },
  {
    name: "gambot_delete_email_campaign",
    title: "Delete email campaign",
    description: "Delete an email campaign and cancel its schedule. Already-sent emails are not recalled — confirm with the user first.",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.del(`/email/campaigns/${encodeURIComponent(a.campaignId)}`),
  },
  {
    name: "gambot_run_email_campaign",
    title: "Run email campaign",
    description:
      "Run (send) a saved email campaign now. Uses the durable, resumable engine — safe for large audiences, no duplicates. Failures (no mailbox connected, empty audience…) are returned as errors. " +
      "Confirm with the user before sending to a large audience.",
    inputSchema: { campaignId: z.string() },
    run: (c, a) => c.post(`/email/campaigns/${encodeURIComponent(a.campaignId)}/run`),
  },

  // ── Calendar ────────────────────────────────────────────────────────────────
  {
    name: "gambot_list_calendar_events",
    title: "List calendar events",
    description:
      "List calendar events in a date range from a connected Google/Microsoft calendar (Settings → Connections). " +
      "Pass provider ('google'/'microsoft' or a connection id; blank ⇒ first connected calendar) and an optional startDate/endDate (ISO-8601; default = current month).",
    inputSchema: {
      provider: z.string().optional().describe("Calendar to read: 'google'/'microsoft' or a connection id. Blank ⇒ first connected calendar."),
      startDate: z.string().optional().describe("Range start (ISO-8601). Default = first day of the current month."),
      endDate: z.string().optional().describe("Range end (ISO-8601). Default = start + 1 month."),
    },
    run: (c, a) => c.get("/calendar/events", { provider: a.provider, startDate: a.startDate, endDate: a.endDate }),
  },

  // ── Facebook / Meta Lead Ads ────────────────────────────────────────────────
  {
    name: "gambot_list_facebook_lead_connections",
    title: "List Facebook lead-ads connections",
    description:
      "List the organization's connected Facebook/Meta Lead Ads pages. Each item's connectionId is what you pass to gambot_list_facebook_lead_forms and gambot_create_facebook_lead_bot.",
    inputSchema: {},
    run: (c) => c.get("/leadforms/connections"),
  },
  {
    name: "gambot_list_facebook_lead_forms",
    title: "List Facebook lead forms",
    description:
      "List the leadgen forms of a connected Facebook page. Pass a connectionId (from gambot_list_facebook_lead_connections; blank ⇒ the org's first Facebook Lead Ads connection). Returns [{ id, name, status }].",
    inputSchema: {
      connectionId: z.string().optional().describe("Facebook Lead Ads connection id. Blank ⇒ the org's first one."),
    },
    run: (c, a) => c.get("/leadforms", { connectionId: a.connectionId }),
  },
  {
    name: "gambot_create_facebook_lead_bot",
    title: "Create Facebook lead auto-reply bot",
    description:
      "Create a bot that auto-replies the moment a new lead arrives from a Facebook/Meta lead form. Provide a connectionId (from gambot_list_facebook_lead_connections) and a reply (replyTemplateName or replyText). " +
      "Optionally restrict to specific formIds (from gambot_list_facebook_lead_forms; blank ⇒ any form on the page). The reply is sent to the lead's WhatsApp; lead fields are available as placeholders like {{Step_1_facebook_lead_data_full_name}}.",
    inputSchema: {
      name: z.string().describe("Bot name."),
      connectionId: z.string().describe("Facebook Lead Ads connection id (see gambot_list_facebook_lead_connections)."),
      pageId: z.string().optional().describe("Facebook page id (defaults from the connection)."),
      formIds: z.array(z.string()).optional().describe("Specific lead form ids to react to; blank ⇒ any form on the page."),
      replyTemplateName: z.string().optional().describe("Approved WhatsApp template to send as the reply."),
      replyText: z.string().optional().describe("Free-text reply (used when no template is given)."),
      status: z.enum(["active", "inactive"]).optional().describe("Bot status (default active)."),
      from: senderNumber,
    },
    run: (c, a) =>
      c.post("/bots/facebook-lead-reply", {
        name: a.name,
        connectionId: a.connectionId,
        pageId: a.pageId,
        formIds: a.formIds,
        replyTemplateName: a.replyTemplateName,
        replyText: a.replyText,
        status: a.status,
        allowDuplicate: a.allowDuplicate,
        from: a.from,
      }),
  },

  // ── Meta Ads + Facebook Lead Ads analytics (read-only; scope ads:read) ───────────────────────
  {
    name: "gambot_list_meta_ad_accounts",
    title: "List Meta ad accounts of a Facebook connection",
    description:
      "The Meta (Facebook / Instagram) AD ACCOUNTS behind the organization's Facebook Lead Ads connection, with live status (active | unsettled = payment problem | disabled ...), currency and time zone. " +
      "connectionId comes from gambot_list_facebook_lead_connections (blank ⇒ the first connection that has an ad account). Read-only; no tokens in the result. " +
      "If there is no connection / the access expired (NO_FACEBOOK_CONNECTION, NO_AD_ACCOUNTS, FACEBOOK_REAUTH_REQUIRED, ADS_NOT_AUTHORIZED) only a person can fix it in the Gambot app: Connections → Facebook Lead Ads.",
    inputSchema: {
      connectionId: z.string().optional().describe("Facebook Lead Ads connection id (gambot_list_facebook_lead_connections). Blank ⇒ the first connection with an ad account."),
    },
    run: (c, a) => c.get("/ads/meta/accounts", { connectionId: a.connectionId }),
  },
  {
    name: "gambot_list_meta_campaigns",
    title: "List Meta ad campaigns with spend, leads and cost per lead",
    description:
      "META PAID ad campaigns (Facebook / Instagram ads - NOT WhatsApp broadcast campaigns) with status, objective, budget and the period's performance: spend, impressions, clicks, CTR, CPC, leads, cost per lead (costPerLead), biggest spend first, plus totals. " +
      "Period = from/to (YYYY-MM-DD, Israel time) or days (default 30, max 400). Amounts are in the ad account's currency (see `currency`). `leads` is Meta's own lead-form count - for won deals, revenue and ROAS call gambot_get_ads_roi. " +
      "Narrow with adAccountId (from gambot_list_meta_ad_accounts) or status. Needs the organization's Facebook Lead Ads connection with ads access (read the error codes in the server instructions).",
    inputSchema: {
      connectionId: z.string().optional().describe("Facebook Lead Ads connection id. Blank ⇒ the first connection with an ad account."),
      adAccountId: z.string().optional().describe("One ad account (gambot_list_meta_ad_accounts). Blank ⇒ all of the connection's accounts (up to 5)."),
      from: z.string().optional().describe("Period start YYYY-MM-DD (Israel time). Overrides days."),
      to: z.string().optional().describe("Period end YYYY-MM-DD. Default today."),
      days: z.number().int().min(1).max(400).optional().describe("How many days back (default 30)."),
      status: z.enum(["active", "paused", "archived", "all"]).optional().describe("Campaign status filter (default all)."),
      limit: z.number().int().min(1).max(200).optional().describe("Rows to return, 1-200 (default 50)."),
    },
    run: (c, a) =>
      c.get("/ads/meta/campaigns", {
        connectionId: a.connectionId,
        adAccountId: a.adAccountId,
        from: a.from,
        to: a.to,
        days: a.days,
        status: a.status,
        limit: a.limit,
      }),
  },
  {
    name: "gambot_get_meta_ad_insights",
    title: "Get Meta ad performance (any level, daily, breakdown)",
    description:
      "Meta Ads performance rows at level account | campaign | adset | ad (default campaign): spend, impressions, reach, clicks, CTR, CPC, CPM, leads, costPerLead, conversations. " +
      "daily=true returns one row per day (spend / lead trend; with level=account it is the account's day-by-day totals). breakdown splits the rows: publisher_platform (Facebook vs Instagram vs Audience Network), platform_position, device_platform, age, gender or country. " +
      "campaignId / adSetId (Meta ids from gambot_list_meta_campaigns / a previous insights call) narrow to one campaign / ad set. Same period rules as gambot_list_meta_campaigns. Use level=ad to find the best / worst ad creatives.",
    inputSchema: {
      connectionId: z.string().optional().describe("Facebook Lead Ads connection id. Blank ⇒ the first connection with an ad account."),
      adAccountId: z.string().optional().describe("One ad account. Blank ⇒ all of the connection's accounts."),
      level: z.enum(["account", "campaign", "adset", "ad"]).optional().describe("Row level (default campaign)."),
      campaignId: z.string().optional().describe("Meta campaign id (digits) to narrow to."),
      adSetId: z.string().optional().describe("Meta ad set id (digits) to narrow to."),
      from: z.string().optional().describe("Period start YYYY-MM-DD (Israel time). Overrides days."),
      to: z.string().optional().describe("Period end YYYY-MM-DD. Default today."),
      days: z.number().int().min(1).max(400).optional().describe("How many days back (default 30)."),
      daily: z.boolean().optional().describe("true ⇒ one row per day (field `date`)."),
      breakdown: z
        .enum(["publisher_platform", "platform_position", "device_platform", "age", "gender", "country"])
        .optional()
        .describe("Split rows by this dimension."),
      limit: z.number().int().min(1).max(500).optional().describe("Rows to return, 1-500 (default 100)."),
    },
    run: (c, a) =>
      c.get("/ads/meta/insights", {
        connectionId: a.connectionId,
        adAccountId: a.adAccountId,
        level: a.level,
        campaignId: a.campaignId,
        adSetId: a.adSetId,
        from: a.from,
        to: a.to,
        days: a.days,
        daily: a.daily,
        breakdown: a.breakdown,
        limit: a.limit,
      }),
  },
  {
    name: "gambot_get_ads_roi",
    title: "Get marketing ROI / ROAS from the CRM (leads → won → revenue vs ad spend)",
    description:
      "Marketing ROI from Gambot's CRM: leads created in the last N days (default 30, max 365), how many got a quote / were won / lost, the revenue, and - for rows whose leads carry a Meta ad id - spend, cost per lead (cpl) and ROAS (= revenue / spend), " +
      "per channel, campaign, ad and lead form (same numbers as Reports → marketing). Row labels are Hebrew as in the app. Returns no personal data - to see the people behind a row use gambot_list_leads. " +
      "ROAS / spend exist only where hasSpend=true; a row without spend says nothing about cost. The lead / revenue side works even with no Facebook connection; spend needs the Facebook Lead Ads connection with ads access. " +
      "Use it together with gambot_list_meta_campaigns (Meta's own spend / leads) to judge which campaigns pay off.",
    inputSchema: {
      days: z.number().int().min(1).max(365).optional().describe("How many days back (default 30)."),
      top: z.number().int().min(1).max(50).optional().describe("Rows per list (channels / campaigns / ads / forms), 1-50 (default 15)."),
    },
    run: (c, a) => c.get("/ads/roi", { days: a.days, top: a.top }),
  },
];

// ─────────────────────────────────────────────────────────────────────────────────────────────
// BOT-CREATION SAFETY NET
// Every tool that CREATES a bot/botomation (a) always starts from the org's EXISTING state — the current
// bots are fetched first and returned as `existingBotsBefore` — and (b) accepts `allowDuplicate`. The
// backend independently rejects duplicates (409 DUPLICATE_BOT: same name, or an active bot with the same
// trigger), so an agent that ignores the state still cannot create the same bot twice.
// ─────────────────────────────────────────────────────────────────────────────────────────────
const BOT_CREATE_TOOLS = new Set([
  "gambot_create_keyword_autoreply",
  "gambot_create_template_button_autoreply",
  "gambot_create_menu_bot",
  "gambot_deploy_bot_package",
  "gambot_create_bot",
  "gambot_create_facebook_lead_bot",
]);
for (const t of TOOLS) {
  if (!BOT_CREATE_TOOLS.has(t.name)) continue;
  t.inputSchema = {
    ...t.inputSchema,
    allowDuplicate: z
      .boolean()
      .optional()
      .describe(
        "DEFAULT false. The server rejects a bot whose name already exists or whose trigger (same keywords / template button) is already used by an ACTIVE bot (DUPLICATE_BOT). Set true ONLY when the user explicitly asked for another copy."
      ),
  };
  t.description +=
    " ── BEFORE CREATING: look at the existing bots (this tool also returns `existingBotsBefore`, each with builtBy - who made it, triggersOn - what it answers, and overlap / botOverlap; bots Gambot built at signup, another agent session or the app may already be answering customers); if a matching bot exists, update/enable it instead (gambot_update_bot / gambot_set_bot_status). Duplicates (same name, or same active trigger) are rejected with DUPLICATE_BOT. " +
    "AFTER CREATING: if data.warnings[] has an AI_OVERLAP (AI agent + bot) or BOT_OVERLAP (two bots) item, the new bot would answer the same messages as another active bot - the customer would get TWO replies; tell the user which bots would both answer and let them decide: keep both, merge them into one bot, or turn one off - do NOT switch the AI agent or another existing bot off yourself (you may leave the NEW bot you just created inactive). " +
    "If the account's AI agent is FROZEN (the response has `frozenAiAgent`, existingBotsBefore items with trialCapLocked=true) give the user frozenAiAgent.paymentUrl to add a payment method - never rebuild the AI as keyword bots.";
  const original = t.run;
  t.run = async (c, a) => {
    let existing: Array<Record<string, unknown>> | undefined;
    let frozenAiAgent: unknown;
    try {
      const res: any = await c.get("/bots");
      const items: any[] = res?.data?.items ?? res?.items ?? [];
      frozenAiAgent = res?.data?.frozen ?? undefined;
      existing = items.slice(0, 100).map((b) => ({
        id: b.id,
        name: b.name,
        status: b.status,
        role: b.role,
        triggerKind: b.triggerKind,
        triggersOn: b.triggersOn ?? undefined,
        sourceFlowId: b.sourceFlowId,
        builtBy: b.builtBy,
        overlap: b.overlap ?? undefined,
        botOverlap: b.botOverlap ?? undefined,
        invalidOperators: b.invalidOperators ?? undefined,
        trialCapLocked: b.trialCapLocked ? true : undefined,
      }));
      if (items.length > 100) existing.push({ note: `${items.length - 100} more bots not shown — call gambot_list_bots for all.` });
    } catch {
      /* the state snapshot is best-effort; the server-side duplicate guard still applies */
    }
    const result: any = await original(c, a);
    return existing && result && typeof result === "object"
      ? { ...result, existingBotsBefore: existing, ...(frozenAiAgent ? { frozenAiAgent } : {}) }
      : result;
  };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// PUBLIC / TOKEN-LESS ONBOARDING SURFACE
// The set of tools exposed when the MCP server starts WITHOUT a GAMBOT_TOKEN — the "create an account
// from Claude with no key yet" flow. Every tool here maps to a backend endpoint marked [AllowAnonymous]
// (create-trial-self-serve, check-organization, organization-name, payment-link, waba/connect-link,
// status). Account creation goes through the self-serve endpoint (no key, number-purchase blocked).
// Once WhatsApp is connected the user gets their gmbt_ token in-app and can run the full tool set.
// ─────────────────────────────────────────────────────────────────────────────────────────────
const _byName: Record<string, GambotTool> = Object.fromEntries(TOOLS.map((t) => [t.name, t]));

export const PUBLIC_ONBOARDING_TOOLS: GambotTool[] = [
  _byName["gambot_setup_whatsapp_integration"],
  _byName["gambot_check_organization"],
  _byName["gambot_generate_organization_name"],
  _byName["gambot_search_available_numbers"],
  _byName["gambot_send_onboarding_verification"],
  _byName["gambot_verify_onboarding_code"],
  {
    // Self-serve variant: hits the PUBLIC endpoint (no token). Co-existence / BYO paths need no verification;
    // BUYING a number (simInfo.purchaseInTwilio) additionally requires a verified verificationId.
    ..._byName["gambot_create_trial_account"],
    description:
      "Create a new FREE-TRIAL organization + first user with NO Gambot API key (public self-serve). " +
      "If companyInfo.organizationName is omitted it's generated from companyInfo.companyName + companyInfo.companyIdNumber, so one call suffices. " +
      "WhatsApp/number options: (Gambot does NOT provide any free / test / sandbox numbers - never offer or suggest one) · useCoexisting (existing WhatsApp Business number in simInfo.simNumberEntered) · BYO SIM (the customer's own number in simInfo.simNumberEntered). " +
      "BUYING a number/SIM from Gambot is NOT possible on a trial (it is prepaid, no trial) and is rejected with sim_requires_paid - use gambot_create_paid_account_self_serve instead. " +
      "GLOBAL: send companyInfo.timezone (IANA) and companyInfo.country (ISO-3166 alpha-2). " +
      COMPANY_URL_HINT +
      TRIAL_LIMITS_HINT +
      PAYMENT_METHODS_HINT +
      "Returns wabaConnectUrl (browser page for Meta Embedded Signup — it cannot run in the agent), paymentUrl (hosted card page), statusUrl, trialLimits and paymentMethods. " +
      "After creating, tell the customer to open wabaConnectUrl to connect WhatsApp, then poll gambot_get_onboarding_status.",
    inputSchema: {
      ..._byName["gambot_create_trial_account"].inputSchema,
      verificationId: z
        .string()
        .optional()
        .describe("REQUIRED only when buying a number (simInfo.purchaseInTwilio=true): a verificationId that passed gambot_verify_onboarding_code."),
      attribution: z
        .record(z.string())
        .optional()
        .describe("OPTIONAL, for Gambot's own analytics: how the user found Gambot, e.g. { source: \"claude\"|\"chatgpt\"|\"cursor\"|\"gemini\"|\"other\", referrer, landing_page, utm_source }. Pass ONLY what the user actually told you or what is known from the environment — never invent values; omit if unknown."),
    },
    run: (c, a) => {
      // Attribution: keep whatever the agent/user supplied, and add the MCP host (known from the MCP
      // handshake, not user data) so Gambot can measure which AI channel produces accounts.
      const attribution: Record<string, string> = { channel: "mcp", ...(a.attribution || {}) };
      if (c.caller && !attribution.mcp_client) attribution.mcp_client = c.caller;
      return c.post("/onboarding/create-trial-self-serve", { ...a, attribution });
    },
  },
  {
    // Self-serve PREPAID variant (public endpoint, no token): the ONLY token-less way to buy a number/SIM from Gambot.
    ..._byName["gambot_create_paid_account"],
    name: "gambot_create_paid_account_self_serve",
    title: "Create prepaid account with a Gambot number (no API key, card required)",
    description:
      "Create a new PREPAID organization with NO Gambot API key (public self-serve) - the way to BUY A NUMBER/SIM from Gambot. There is NO trial: " +
      "the card is verified, the number (simInfo.purchaseInTwilio=true + simInfo.selectedSimNumber from gambot_search_available_numbers) is bought, and the FIRST period (plan + SIM) is charged immediately. " +
      "If the charge fails nothing is created and the number is released. Buying a number requires a VERIFIED verificationId: first run gambot_send_onboarding_verification then gambot_verify_onboarding_code and pass it here. " +
      "Prices are fixed by Gambot (the plan/payEach/currency you send only select the tier); never promise a trial or a free SIM. " +
      "companyInfo.companyName + companyInfo.companyIdNumber (ח.פ/ת.ז) are required; send companyInfo.timezone and companyInfo.country. " +
      "This card is the GAMBOT subscription card only - the customer STILL has to add the separate Meta payment method for the WhatsApp account (required before any template is sent; no API for it). " + PAYMENT_METHODS_HINT +
      COMPANY_URL_HINT +
      "Returns wabaConnectUrl (open in a browser to connect WhatsApp) and statusUrl - then poll gambot_get_onboarding_status.",
    inputSchema: {
      ..._byName["gambot_create_paid_account"].inputSchema,
      verificationId: z
        .string()
        .optional()
        .describe("REQUIRED when buying a number (simInfo.purchaseInTwilio=true): a verificationId that passed gambot_verify_onboarding_code."),
      attribution: z
        .record(z.string())
        .optional()
        .describe("OPTIONAL analytics: how the user found Gambot, e.g. { source, referrer, landing_page, utm_source }. Only what is actually known - never invent."),
    },
    run: (c, a) => {
      const attribution: Record<string, string> = { channel: "mcp", ...(a.attribution || {}) };
      if (c.caller && !attribution.mcp_client) attribution.mcp_client = c.caller;
      return c.post("/onboarding/create-paid-self-serve", { ...a, attribution });
    },
  },
  _byName["gambot_create_payment_link"],
  _byName["gambot_get_waba_connect_link"],
  _byName["gambot_get_onboarding_status"],
  _byName["gambot_get_trial_limits"],
  _byName["gambot_get_payment_methods_guide"],
];
