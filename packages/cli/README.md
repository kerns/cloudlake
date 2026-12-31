# cloudlake

Creates and maintains a Cloudlake in your own Cloudflare account. A Cloudlake stores the content of a website and works with Sanity Studio and `@sanity/client`.

```sh
npx cloudlake create     # creates a Cloudlake and a Studio
npx cloudlake open       # opens the dashboard, signed in
npx cloudlake studio     # creates another Studio, or publishes one
npx cloudlake demo       # adds a demo website with content, Preview and search
npx cloudlake --help     # lists all commands
```

It needs Node.js 22.19 or newer, and a Cloudflare account with Workers Paid and R2.
It installs the same version of `@cloudlake/server` there.

Without a terminal, it never asks a question. The error names the option that is missing. `--json` prints JSON, and `--yes` confirms without asking.

Cloudlake is independent of Sanity and Cloudflare. [MIT](LICENSE), with [parts by others](THIRD-PARTY-NOTICES.md).
