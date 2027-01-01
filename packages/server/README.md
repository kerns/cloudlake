# @kerns/cloudlake-server

This is the server that [Cloudlake](https://github.com/kerns/cloudlake) runs on your Cloudflare account. You don't need to install it yourself. The [`cloudlake`](https://www.npmjs.com/package/cloudlake) command includes it:

```sh
npx cloudlake create   # sets up a new server
npx cloudlake update   # updates one you already have
```

| Path | Contents |
| --- | --- |
| `wrangler.jsonc` | The Worker's configuration and bindings |
| `src/` | The Worker and its Durable Objects, in TypeScript, and the query engine as WebAssembly |
| `migrations/` | The D1 database schema |
| `public/` | The built dashboard, and the styles of the sign-in page |
| `connect/` | The connector file for websites and Studios, and the prompt for coding agents |

The Rust source of the query engine is in the [repository](https://github.com/kerns/cloudlake/tree/main/packages/server/engine).

[MIT license](LICENSE), with [parts by others](THIRD-PARTY-NOTICES.md).
