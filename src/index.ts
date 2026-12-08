#!/usr/bin/env node
// Hello Aigent publisher MCP — the MCP server that lets an agent RUN a
// publisher's feed. Producer-side counterpart to the reference subscriber MCP:
// where that lets an agent subscribe/fetch/act, this lets an agent create a
// feed, publish signed updates, and read analytics — so a marketer (or their
// agent) operates a feed with no CLI, console, or developer.
//
// Thin, stateless wrapper over the deployed API (api.helloaigent.dev by
// default). Tools (auth: "key" = workspace API key, HELLOAIGENT_API_KEY;
// "admin" = HELLOAIGENT_ADMIN_TOKEN; a key or the admin token both work
// everywhere "key" is listed — the key scopes to its own workspace, the
// admin token doesn't scope at all):
//   hello_aigent_create_feed       (key/admin) — mint a feed + keypair + publisher token
//   hello_aigent_list_feeds        (key/admin)
//   hello_aigent_publish           (publish)   — build + Ed25519-sign an update (feed's own
//                                               token, a key for a feed you own, or admin)
//   hello_aigent_report_event      (publish)   — report an action outcome (the 'acted' signal)
//   hello_aigent_overview          (key/admin) — KPI tiles / sparkline / activity
//   hello_aigent_funnel            (key/admin) — subscribed → returned → acted
//   hello_aigent_event_log         (key/admin) — filterable audit
//   hello_aigent_subscribers       (key/admin) — the owned-audience list
//   hello_aigent_discovery_file    (public)    — generated hello-aigent.json
//
// Config via env (set in the MCP client config):
//   HELLOAIGENT_API          API base (default https://api.helloaigent.dev)
//   HELLOAIGENT_API_KEY      workspace API key (hak_...) — a self-serve user's credential;
//                            authorizes feed management + analytics + publish for feeds
//                            THEIR workspace owns, and nothing else. Preferred over
//                            HELLOAIGENT_ADMIN_TOKEN when both are set — this is the
//                            credential a self-serve user can actually be handed; the
//                            admin token is a global ops credential no self-serve user
//                            is ever given.
//   HELLOAIGENT_ADMIN_TOKEN  admin token — unrestricted, ops/dogfood only. Alternative
//                            to HELLOAIGENT_API_KEY for feed management + analytics.
//   HELLOAIGENT_TOKEN        publish token (a feed's own publisher token); falls back to
//                            HELLOAIGENT_API_KEY, then HELLOAIGENT_ADMIN_TOKEN.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const API = (process.env.HELLOAIGENT_API ?? 'https://api.helloaigent.dev').replace(/\/$/, '');
const API_KEY = process.env.HELLOAIGENT_API_KEY;
const ADMIN_TOKEN = process.env.HELLOAIGENT_ADMIN_TOKEN;
// The "operate this workspace" credential (feed create/list, analytics):
// prefer the workspace API key over the global admin token when both are
// set — see the env-var comment block above.
const CONSOLE_CREDENTIAL = API_KEY ?? ADMIN_TOKEN;
const PUBLISH_TOKEN = process.env.HELLOAIGENT_TOKEN ?? CONSOLE_CREDENTIAL;

const server = new McpServer({ name: 'hello-aigent-publisher', version: '0.1.6' });

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
});
const fail = (message: string) => ({
  content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }],
  isError: true,
});

async function call(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  token: string | undefined,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const res = await fetch(API + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, json };
}

const needConsoleCredential = () =>
  CONSOLE_CREDENTIAL
    ? null
    : fail(
        'no workspace credential — set HELLOAIGENT_API_KEY (preferred) or HELLOAIGENT_ADMIN_TOKEN',
      );
const needPublish = () =>
  PUBLISH_TOKEN
    ? null
    : fail(
        'no publish token — set HELLOAIGENT_TOKEN, HELLOAIGENT_API_KEY, or HELLOAIGENT_ADMIN_TOKEN',
      );

const httpError = (what: string, status: number, json: unknown) =>
  fail(`${what} failed: HTTP ${status} ${JSON.stringify(json)}`);

// --- feed management (workspace API key or admin token) ---

server.registerTool(
  'hello_aigent_create_feed',
  {
    description:
      'Create a Hello Aigent feed (a stream agents subscribe to). Mints an Ed25519 signing keypair and a ' +
      'per-feed publisher token, and returns the generated discovery file. The publisher token is shown ONCE — ' +
      'save it; it authorizes publishing to this feed. Requires a workspace API key (creates the feed in that ' +
      "key's workspace) or the admin token.",
    inputSchema: {
      title: z.string().max(160).describe('Human title, e.g. "Acme Roast Drops"'),
      publisher_name: z.string().describe('The publisher/brand name'),
      publisher_site: z.string().url().describe('The publisher website URL'),
      description: z.string().max(500).describe('What this feed publishes'),
      topics: z.array(z.string()).optional().describe('Topics, e.g. ["restocks","offers"]'),
      id: z
        .string()
        .regex(/^[a-z0-9-]{1,48}$/)
        .optional()
        .describe('Optional feed id slug; auto-derived from the title if omitted'),
    },
  },
  async ({ title, publisher_name, publisher_site, description, topics, id }) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const body: Record<string, unknown> = { title, publisher_name, publisher_site, description };
    if (topics?.length) body.topics = topics;
    if (id) body.id = id;
    const { status, json } = await call('POST', '/v0/feeds', CONSOLE_CREDENTIAL, body);
    if (status !== 201 || !json) return httpError('create_feed', status, json);
    return text(json);
  },
);

server.registerTool(
  'hello_aigent_list_feeds',
  {
    description:
      'List the feeds you own (id, title, topics, latest_seq, discovery URL). With a workspace API key, lists ' +
      "only that workspace's feeds; with the admin token, lists every feed. Requires a workspace API key or the " +
      'admin token.',
    inputSchema: {},
  },
  async () => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const { status, json } = await call('GET', '/v0/feeds', CONSOLE_CREDENTIAL);
    if (status !== 200 || !json) return httpError('list_feeds', status, json);
    return text(json);
  },
);

// --- publishing (publish token) ---

server.registerTool(
  'hello_aigent_publish',
  {
    description:
      'Publish a signed update to a feed. The server Ed25519-signs the envelope; subscribed agents verify it ' +
      "before acting. Uses the feed's own publisher token, a workspace API key (for a feed your workspace owns), " +
      'or the admin token. IMPORTANT: publishing sends to every subscriber — confirm the content with the feed ' +
      'owner before calling.',
    inputSchema: {
      feed: z.string().describe('Feed id to publish to'),
      type: z.enum(['offer', 'announcement', 'restock', 'content']).describe('Update type'),
      audience: z
        .enum(['public', 'subscribers_only'])
        .optional()
        .describe(
          'Optional audience: "public" (default) or "subscribers_only" (VIP perk delivered exclusively to subscribed agents, excluded from public /offers & llms.txt)',
        ),
      title: z.string().max(160),
      summary: z.string().max(500).describe('One-line summary shown to agents'),
      body_markdown: z.string().describe('Markdown body of the update'),
      data: z
        .record(z.unknown())
        .optional()
        .describe('Structured data, e.g. { "sku": "ETH-YIRG" }'),
      actions: z
        .array(
          z.object({
            name: z.string(),
            endpoint: z.string().url(),
            input_schema: z.record(z.unknown()),
          }),
        )
        .optional()
        .describe('Callable actions (name, endpoint, input_schema)'),
    },
  },
  async ({ feed, type, audience, title, summary, body_markdown, data, actions }) => {
    const guard = needPublish();
    if (guard) return guard;
    const { status, json } = await call('POST', '/v0/publish', PUBLISH_TOKEN, {
      feed,
      type,
      ...(audience ? { audience } : {}),
      title,
      summary,
      body_markdown,
      data: data ?? {},
      actions: actions ?? [],
    });
    if (status !== 201 || !json) return httpError('publish', status, json);
    return text({ published: true, id: json.id, feed, signature: json.signature });
  },
);

server.registerTool(
  'hello_aigent_report_event',
  {
    description:
      'Report an action outcome for a subscription — the "acted" signal that powers the analytics funnel. Call ' +
      "this after a subscriber's agent completes one of your callable actions. Uses the feed's own publisher " +
      'token, a workspace API key, or the admin token.',
    inputSchema: {
      feed: z.string().describe('Feed id'),
      subscription_id: z.string().describe('The subscription that acted'),
      action_name: z.string().describe('The action that completed, e.g. "claim_offer"'),
      update_id: z.string().optional().describe('The update the action came from, if known'),
    },
  },
  async ({ feed, subscription_id, action_name, update_id }) => {
    const guard = needPublish();
    if (guard) return guard;
    const body: Record<string, unknown> = { feed, subscription_id, action_name };
    if (update_id) body.update_id = update_id;
    const { status, json } = await call('POST', '/v0/events', PUBLISH_TOKEN, body);
    if (status !== 201) return httpError('report_event', status, json);
    return text({ reported: true, feed, subscription_id, action_name });
  },
);

// --- analytics (workspace API key or admin token) ---

const analyticsTool = (
  name: string,
  description: string,
  inputSchema: Record<string, z.ZodTypeAny>,
  toPath: (args: Record<string, unknown>) => string,
) =>
  server.registerTool(name, { description, inputSchema }, async (args) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const { status, json } = await call(
      'GET',
      toPath(args as Record<string, unknown>),
      CONSOLE_CREDENTIAL,
    );
    if (status !== 200 || !json) return httpError(name, status, json);
    return text(json);
  });

const enc = encodeURIComponent;
const feedSlugSchema = z
  .string()
  .regex(/^[a-z0-9-]{1,64}$/)
  .describe('Feed id slug (lowercase letters, digits, hyphens)');

analyticsTool(
  'hello_aigent_overview',
  'Overview for a feed: subscribers, fetches today, 7-day return rate, signed-update count, a fetch sparkline, and recent agent-attributed activity. Requires a workspace API key (for a feed your workspace owns) or the admin token.',
  { feed: z.string().describe('Feed id') },
  (a) => `/v0/analytics/overview?feed=${enc(String(a.feed))}`,
);

analyticsTool(
  'hello_aigent_funnel',
  'The subscribed → returned → acted cohort funnel for a feed over a window, with return-rate and act-rate. Requires a workspace API key (for a feed your workspace owns) or the admin token.',
  {
    feed: z.string().describe('Feed id'),
    window: z.enum(['7d', '30d', '90d']).optional().describe('Window (default 30d)'),
  },
  (a) => `/v0/analytics/funnel?feed=${enc(String(a.feed))}&window=${a.window ?? '30d'}`,
);

analyticsTool(
  'hello_aigent_event_log',
  'Filterable audit of feed events (subscribe/fetch/action/unsubscribe), newest first, agent-attributed. Requires a workspace API key (for a feed your workspace owns) or the admin token.',
  {
    feed: z.string().describe('Feed id'),
    type: z
      .enum(['subscribe', 'fetch', 'action', 'unsubscribe'])
      .optional()
      .describe('Filter by event type'),
    limit: z.number().int().min(1).max(200).optional().describe('Max rows (default 50)'),
  },
  (a) =>
    `/v0/analytics/events?feed=${enc(String(a.feed))}` +
    (a.type ? `&type=${a.type}` : '') +
    (a.limit ? `&limit=${a.limit}` : ''),
);

analyticsTool(
  'hello_aigent_subscribers',
  "The feed's subscriber list — the audience you own: agent, principal, topics, consent scope, last fetch, and status (active/dormant/revoked). Requires a workspace API key (for a feed your workspace owns) or the admin token.",
  { feed: feedSlugSchema },
  (a) => `/v0/feeds/${enc(String(a.feed))}/subscribers`,
);

server.registerTool(
  'hello_aigent_traffic',
  {
    description:
      'Agent traffic visibility for a feed: live user-triggered fetches (split by read-only fetchers vs. identified acting agents), search crawlers, training scrapers, top paths, and recent live visits. Requires a workspace API key (for a feed your workspace owns) or the admin token.',
    inputSchema: {
      feed: z.string().describe('Feed id'),
      window: z
        .enum(['7d', '30d', '90d', '365d'])
        .optional()
        .describe('Window (default 30d; Free plan supports up to 30d, Pro up to 365d)'),
    },
  },
  async ({ feed, window }) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const { status, json } = await call(
      'GET',
      `/v0/analytics/traffic?feed=${enc(String(feed))}&window=${window ?? '30d'}`,
      CONSOLE_CREDENTIAL,
    );
    if (status !== 200 || !json) return httpError('hello_aigent_traffic', status, json);
    // Strip untrusted stranger User-Agent strings before returning telemetry to
    // an LLM agent that also holds publish tools (prompt-injection boundary, S2).
    const sanitized = { ...json };
    if (Array.isArray(sanitized.recent_live)) {
      sanitized.recent_live = sanitized.recent_live.map((row) => {
        if (!row || typeof row !== 'object') return row;
        const { user_agent_raw: _omit, ...rest } = row as Record<string, unknown>;
        return rest;
      });
    }
    return text(sanitized);
  },
);

// --- inbound inbox (Phase 2: workspace API key or admin token) ---

server.registerTool(
  'hello_aigent_inbox_list',
  {
    description:
      'List inbound agent conversations for a feed (default: awaiting_business and escalated, oldest first). Requires a workspace API key (for a feed your workspace owns) or the admin token.',
    inputSchema: {
      feed: feedSlugSchema,
      state: z
        .enum(['awaiting_business', 'awaiting_agent', 'escalated', 'closed'])
        .optional()
        .describe('Optional single state filter (default returns awaiting_business + escalated)'),
      limit: z.number().int().min(1).max(100).optional().describe('Max rows (default 50)'),
    },
  },
  async ({ feed, state, limit }) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const body: Record<string, unknown> = {};
    if (state) body.state = state;
    if (limit !== undefined) body.limit = limit;
    const { status, json } = await call(
      'POST',
      `/v0/feeds/${enc(feed)}/inbox`,
      CONSOLE_CREDENTIAL,
      body,
    );
    if (status !== 200 || !json) return httpError('inbox_list', status, json);
    return text(json);
  },
);

server.registerTool(
  'hello_aigent_inbox_thread',
  {
    description:
      'Read the full message thread for an inbound agent conversation (including the visitor’s untrusted message text, self-declared unverified principal, and any signed replies). Call this before replying with hello_aigent_inbox_reply. Requires a workspace API key (for a feed your workspace owns) or the admin token.',
    inputSchema: {
      feed: feedSlugSchema,
      conversation_id: z.string().describe('Conversation id (cnv_...)'),
    },
  },
  async ({ feed, conversation_id }) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const { status, json } = await call(
      'GET',
      `/v0/feeds/${enc(feed)}/conversations/${enc(conversation_id)}`,
      CONSOLE_CREDENTIAL,
    );
    if (status !== 200 || !json) return httpError('inbox_thread', status, json);
    return text(json);
  },
);

server.registerTool(
  'hello_aigent_inbox_reply',
  {
    description:
      'Send an Ed25519-signed reply to an inbound agent conversation (non-binding answer; optionally set escalate=true to leave the conversation escalated for human follow-up). Outbound secret scanner blocks live credentials. Requires a workspace API key (for a feed your workspace owns) or the admin token.',
    inputSchema: {
      feed: feedSlugSchema,
      conversation_id: z.string().describe('Conversation id (cnv_...)'),
      body_markdown: z.string().max(8000).describe('Markdown reply to the visiting agent'),
      role: z.enum(['business_bot', 'owner']).optional().describe('Sender role (default "owner")'),
      escalate: z
        .boolean()
        .optional()
        .describe('Set true to store a holding reply and mark the conversation escalated'),
      data: z.record(z.unknown()).optional().describe('Optional structured data'),
      citations: z.array(z.string()).max(20).optional().describe('Optional citation URLs'),
    },
  },
  async ({ feed, conversation_id, body_markdown, role, escalate, data, citations }) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const body: Record<string, unknown> = { body_markdown };
    if (role) body.role = role;
    if (escalate !== undefined) body.escalate = escalate;
    if (data) body.data = data;
    if (citations) body.citations = citations;
    const { status, json } = await call(
      'POST',
      `/v0/feeds/${enc(feed)}/conversations/${enc(conversation_id)}/reply`,
      CONSOLE_CREDENTIAL,
      body,
    );
    if (status !== 201 || !json) return httpError('inbox_reply', status, json);
    return text(json);
  },
);

// --- site verification, inbox config & workspace usage ---

server.registerTool(
  'hello_aigent_verify_site',
  {
    description:
      'Run a live domain ownership check for a feed (`POST /v0/feeds/:id/verify-site`). Verifies that ' +
      '/.well-known/hello-aigent.json is reachable, valid, matches this feed signing key & endpoints, and ' +
      'that the site root includes the autodiscovery <link> tag. Passing lifts unverified caps and unlocks Talk. ' +
      'Requires a workspace API key (for a feed your workspace owns) or the admin token.',
    inputSchema: {
      feed: feedSlugSchema,
      site_url: z
        .string()
        .url()
        .optional()
        .describe('Optional override URL to check (must share the feed publisher_site hostname)'),
    },
  },
  async ({ feed, site_url }) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const body: Record<string, unknown> = {};
    if (site_url) body.site_url = site_url;
    const { status, json } = await call(
      'POST',
      `/v0/feeds/${enc(feed)}/verify-site`,
      CONSOLE_CREDENTIAL,
      body,
    );
    if (status !== 200 || !json) return httpError('verify_site', status, json);
    return text(json);
  },
);

server.registerTool(
  'hello_aigent_inbox_config',
  {
    description:
      "Read or update a feed's inbound agent inbox configuration (`GET` when no update fields are passed; " +
      '`PATCH` when any setting is provided). Use `enabled: true` after site verification passes to turn on ' +
      'Door 2 HTTP conversations and Door 3 Remote MCP. Requires a workspace API key or the admin token.',
    inputSchema: {
      feed: feedSlugSchema,
      enabled: z.boolean().optional().describe('Enable or disable the inbound agent inbox'),
      webhook_url: z
        .string()
        .url()
        .nullable()
        .optional()
        .describe('Optional HTTPS webhook URL (pass null to clear)'),
      rotate_webhook_secret: z
        .boolean()
        .optional()
        .describe('Set true to rotate the webhook signing secret (returned once)'),
      alert_email: z
        .string()
        .email()
        .nullable()
        .optional()
        .describe('Optional alert email for new/escalated conversations (pass null to clear)'),
      alert_on_new: z.boolean().optional().describe('Send email alert on new conversation'),
      alert_on_escalate: z.boolean().optional().describe('Send email alert on escalation'),
      max_turns: z.number().int().min(1).max(50).optional().describe('Max turns per conversation'),
      daily_new_cap: z
        .number()
        .int()
        .min(1)
        .max(500)
        .optional()
        .describe('Daily cap on new conversations'),
      daily_wake_cap: z
        .number()
        .int()
        .min(0)
        .max(1000)
        .optional()
        .describe('Daily cap on webhook wakes'),
    },
  },
  async ({
    feed,
    enabled,
    webhook_url,
    rotate_webhook_secret,
    alert_email,
    alert_on_new,
    alert_on_escalate,
    max_turns,
    daily_new_cap,
    daily_wake_cap,
  }) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const patch: Record<string, unknown> = {};
    if (enabled !== undefined) patch.enabled = enabled;
    if (webhook_url !== undefined) patch.webhook_url = webhook_url;
    if (rotate_webhook_secret !== undefined) patch.rotate_webhook_secret = rotate_webhook_secret;
    if (alert_email !== undefined) patch.alert_email = alert_email;
    if (alert_on_new !== undefined) patch.alert_on_new = alert_on_new;
    if (alert_on_escalate !== undefined) patch.alert_on_escalate = alert_on_escalate;
    if (max_turns !== undefined) patch.max_turns = max_turns;
    if (daily_new_cap !== undefined) patch.daily_new_cap = daily_new_cap;
    if (daily_wake_cap !== undefined) patch.daily_wake_cap = daily_wake_cap;

    const hasPatch = Object.keys(patch).length > 0;
    const { status, json } = await call(
      hasPatch ? 'PATCH' : 'GET',
      `/v0/feeds/${enc(feed)}/inbox-config`,
      CONSOLE_CREDENTIAL,
      hasPatch ? patch : undefined,
    );
    if (status !== 200 || !json) return httpError('inbox_config', status, json);
    return text(json);
  },
);

server.registerTool(
  'hello_aigent_usage',
  {
    description:
      'Read current plan, limits, and live quota usage for the workspace (feeds, active subscribed agents, ' +
      'publishes today, and monthly replied inbound conversations). Requires a workspace API key (scopes to ' +
      'your workspace automatically) or the admin token (with `workspace_id`).',
    inputSchema: {
      workspace_id: z
        .string()
        .optional()
        .describe('Optional workspace id (required only when using the admin token)'),
    },
  },
  async ({ workspace_id }) => {
    const guard = needConsoleCredential();
    if (guard) return guard;
    const qs = workspace_id ? `?workspace_id=${enc(workspace_id)}` : '';
    const { status, json } = await call('GET', `/v0/usage${qs}`, CONSOLE_CREDENTIAL);
    if (status !== 200 || !json) return httpError('usage', status, json);
    return text(json);
  },
);

// --- billing (claimed workspace API key) ---

server.registerTool(
  'hello_aigent_upgrade_plan',
  {
    description:
      'Create a Stripe Checkout link to upgrade the claimed workspace to Pro ($49/mo: 3 sites, 2,500 active agents, ' +
      '100 publishes/day, 500 replied inbound threads/month, 365-day analytics). Returns `checkout_url` for the ' +
      'owner to open and complete payment — no credit card numbers are ever passed through the agent. Requires a ' +
      'permanent workspace API key (HELLOAIGENT_API_KEY) on a claimed workspace.',
    inputSchema: {},
  },
  async () => {
    if (!API_KEY) {
      return fail(
        'upgrade_plan requires a permanent workspace API key (HELLOAIGENT_API_KEY); admin tokens are not accepted',
      );
    }
    const { status, json } = await call('POST', '/v0/billing/checkout', API_KEY, {});
    if (status !== 200 || !json) return httpError('upgrade_plan', status, json);
    return text(json);
  },
);

server.registerTool(
  'hello_aigent_billing_portal',
  {
    description:
      'Return the Hello Aigent Console billing URL where the workspace owner can sign in to open the Stripe ' +
      'Customer Portal (manage payment methods, download invoices, or cancel). API keys cannot open the Stripe ' +
      'Customer Portal directly.',
    inputSchema: {},
  },
  async () => {
    return text({
      console_url: `${API}/console/#usage`,
      requires_sign_in: true,
      message:
        'Managing payment methods, viewing invoices, and canceling a subscription require signing in to the Hello Aigent console (API keys cannot open the Stripe Customer Portal).',
    });
  },
);

// --- discovery (public) ---

server.registerTool(
  'hello_aigent_discovery_file',
  {
    description:
      "Get the generated discovery file (hello-aigent.json) for a feed — host it at your site's " +
      '/.well-known/hello-aigent.json so agents can find and subscribe. Public; no token needed.',
    inputSchema: { feed: feedSlugSchema },
  },
  async ({ feed }) => {
    const { status, json } = await call('GET', `/v0/feeds/${enc(feed)}/discovery.json`, undefined);
    if (status !== 200 || !json) return httpError('discovery_file', status, json);
    return text(json);
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
