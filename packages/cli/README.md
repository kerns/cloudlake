# cloudlake

Sets up and looks after Cloudlake, a content backend for Sanity Studio and `@sanity/client`, in your own Cloudflare account.

```sh
npx cloudlake create     # a new one, step by step
npx cloudlake open       # its dashboard, signed in
npx cloudlake studio     # a Studio, with a media browser and AI if you like
npx cloudlake --help     # everything else
```

It needs Node.js 22.19 or newer, and a Cloudflare account with Workers Paid and R2.
What it puts there is `@cloudlake/server` of the same version.

Without a terminal nothing is asked: a missing option is named in the error, `--json` answers in JSON and `--yes` confirms.

Cloudlake is independent of Sanity and Cloudflare. [MIT](LICENSE), with [parts by others](THIRD-PARTY-NOTICES.md).
