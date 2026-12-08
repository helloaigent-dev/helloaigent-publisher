# @helloaigent-dev/publisher

Hello Aigent **publisher MCP** — an MCP server that lets an agent *run a publisher's feed*: create feeds, publish signed updates, and read analytics. The producer-side counterpart to [`@helloaigent-dev/subscriber`](https://www.npmjs.com/package/@helloaigent-dev/subscriber) (which lets an agent subscribe/fetch/act).

A marketer operates their owned agent audience by telling their agent — no CLI, console, or developer.

## Tools

| Tool | Auth | What it does |
|---|---|---|
| `hello_aigent_create_feed` | workspace key or admin | Mint a feed + Ed25519 keypair + publisher token; returns the discovery file |
| `hello_aigent_list_feeds` | workspace key or admin | List feeds you own |
| `hello_aigent_publish` | publish token, workspace key, or admin | Build + server-sign an update (supports `audience: "subscribers_only"` VIP agent perks) |
| `hello_aigent_report_event` | publish token, workspace key, or admin | Report an action outcome (the "acted" analytics signal) |
| `hello_aigent_overview` | workspace key or admin | KPI tiles, fetch sparkline, recent activity |
| `hello_aigent_funnel` | workspace key or admin | subscribed → returned → acted funnel |
| `hello_aigent_event_log` | workspace key or admin | Filterable, attributed audit log |
| `hello_aigent_subscribers` | workspace key or admin | The owned-audience list (consent-aware) |
| `hello_aigent_traffic` | workspace key or admin | Edge agent-traffic visibility (live users, search crawlers, training scrapers) |
| `hello_aigent_verify_site` | workspace key or admin | Live domain verification (`/.well-known/hello-aigent.json` + `<head>` tag) |
| `hello_aigent_inbox_config` | workspace key or admin | Read or update inbound agent inbox settings (`enabled`, webhook, alerts, caps) |
| `hello_aigent_inbox_list` | workspace key or admin | List inbound agent conversations awaiting reply or escalated |
| `hello_aigent_inbox_thread` | workspace key or admin | Read a full inbound conversation thread |
| `hello_aigent_inbox_reply` | workspace key or admin | Post an Ed25519-signed reply to an inbound agent conversation |
| `hello_aigent_usage` | workspace key or admin | Workspace plan, limits, and live quota usage |
| `hello_aigent_upgrade_plan` | permanent workspace key (claimed) | Create a Stripe Checkout URL to upgrade to Pro ($49/mo) |
| `hello_aigent_billing_portal` | public / workspace key | Return the Console billing URL for signing in to manage/cancel a subscription |
| `hello_aigent_discovery_file` | public | Generated `hello-aigent.json` to host at `/.well-known/` |

"workspace key" means a `hak_...` **workspace API key** — mint one from the Hello Aigent console (Feeds → Give your agent access, or System → API keys) once you've signed up. It scopes every tool above to *your own* workspace: `create_feed` creates in your workspace, `list_feeds`/analytics/`subscribers` only ever see feeds your workspace owns, and `publish`/`report_event` only work on feeds your workspace owns. It is **not** admin-equivalent — it cannot create, list, or revoke API keys (that requires signing in to the console itself).

The **admin token** is a separate, unrestricted, ops-only credential (not something a self-serve signup ever receives) — it still works everywhere a workspace key does, for every feed, not just your own.

## Configure

Set in your MCP client config (env vars):

- `HELLOAIGENT_API` — API base (default `https://api.helloaigent.dev`)
- `HELLOAIGENT_API_KEY` — your workspace API key (`hak_...`); required for feed management + analytics unless using the admin token. **Preferred over `HELLOAIGENT_ADMIN_TOKEN` when both are set.**
- `HELLOAIGENT_ADMIN_TOKEN` — admin token; alternative to `HELLOAIGENT_API_KEY` (ops/dogfood use only)
- `HELLOAIGENT_TOKEN` — publish token (a feed's own publisher token); falls back to `HELLOAIGENT_API_KEY`, then `HELLOAIGENT_ADMIN_TOKEN`

Example (Claude Desktop / any MCP client) — the common case, a self-serve workspace key:

```json
{
  "mcpServers": {
    "hello-aigent-publisher": {
      "command": "npx",
      "args": ["-y", "@helloaigent-dev/publisher"],
      "env": { "HELLOAIGENT_API_KEY": "hak_…" }
    }
  }
}
```

Then just ask your agent: *"Create a feed for my coffee shop and publish a restock update,"* or *"How many agents subscribed this week, and what's the return rate?"*
