# cloudlake

Set up and manage [Cloudlake](https://github.com/kerns/cloudlake), a self-hosted backend for Sanity Studio, on your own Cloudflare account.

```sh
npx cloudlake@latest create
```

You need Node.js 22.19 or later, and a Cloudflare account with R2 enabled and the Workers Paid plan. The command signs you in to Cloudflare, asks what your project is called and what you want to start with, and sets it up: a demo website and a Studio, only a Studio, or only the server.

Once it's running, these are the commands you'll use most:

| Command | What it does |
| --- | --- |
| `npx cloudlake` | Opens a menu of what you can do with your project |
| `npx cloudlake open` | Opens the dashboard and signs you in |
| `npx cloudlake dev` | Starts the website and the Studio on your computer |
| `npx cloudlake status` | Shows what is online and what runs on your computer |
| `npx cloudlake tail` | Shows every request as it happens |
| `npx cloudlake demo` | Adds a demo website with sample content |
| `npx cloudlake connect <folder>` | Connects a website or Studio you already have |
| `npx cloudlake import` | Imports content |
| `npx cloudlake deploy` | Publishes your Studio to your Cloudflare account |
| `npx cloudlake update` | Updates the server to the version of this package |
| `npx cloudlake remove` | Deletes a Cloudlake and everything in it |

`npx cloudlake --help` lists the rest, and `--help` after a command explains its options.

`npx` keeps the version it downloaded first. Add `@latest`, as in `npx cloudlake@latest update`, to get the newest one.

In scripts, add `--yes` to skip confirmations and `--json` for output you can parse. Without a terminal, the command never waits for input. If an option is missing, the error names it.

Read the [documentation](https://github.com/kerns/cloudlake#documentation) for costs, roles, live preview, and moving content.

Cloudlake is an independent project. It is not affiliated with or endorsed by Sanity or Cloudflare. [MIT license](LICENSE), with [parts by others](THIRD-PARTY-NOTICES.md).
