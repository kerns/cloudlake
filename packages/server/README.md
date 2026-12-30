# @cloudlake/server

The server of Cloudlake: a Worker, its Durable Objects with the query
engine, the database migrations and the dashboard. It holds no command of its own. `npx cloudlake create` puts it in your
Cloudflare account, `npx cloudlake update` replaces it with a newer one.

| | |
| --- | --- |
| `wrangler.jsonc` | What it needs at Cloudflare |
| `src/` | The Worker, in TypeScript |
| `migrations/` | The D1 database |
| `public/` | The sign-in pages' style and the built dashboard |
| `connect/` | A connector for websites and Studios, and a prompt for coding agents |

[MIT](LICENSE), with [parts by others](THIRD-PARTY-NOTICES.md).
