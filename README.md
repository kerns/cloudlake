# Cloudlake

Cloudlake is a self-hosted backend for [Sanity Studio](https://github.com/sanity-io/sanity). It runs on your own Cloudflare account and implements the parts of Sanity's HTTP API that Studio and `@sanity/client` use. You keep your schemas, your queries, and the editor your team already knows. Your documents, images, and user accounts are stored on your side.

![Sanity Studio running on Cloudlake: a website in the Preview pane, with the fields of the page next to it](docs/images/studio.png)

> [!NOTE]
> Cloudlake is a pre-release, first published on 31 December 2026. Try it on a test project before you trust it with a real one, and [export](docs/moving.md) your content regularly. There are no automatic backups yet.

Cloudlake is an independent project. It is not affiliated with or endorsed by Sanity or Cloudflare.

## Quick start

You need Node.js 22.19 or later, and a Cloudflare account with R2 enabled and the Workers Paid plan. The plan costs $5 a month, and [a small site stays close to that](docs/running.md#costs).

```sh
npx cloudlake@latest create
```

This signs you in to Cloudflare and asks what your project is called and what you want to start with. If you have a domain at Cloudflare, it also asks whether to use it. Then it shows everything it's about to create:

![Setup in a terminal](docs/images/setup.png)

You can't change the project ID or the region later, so check those two before you say yes. Setup takes a minute or two. It creates a Worker, a D1 database, and an R2 bucket, and leaves everything else in your account alone. If an address is already in use, setup [refuses it](docs/running.md#an-address-of-your-own). At the end, you choose your password.

### Start with the demo

If you want to look around first, choose **A demo website and a Studio**. For a Cloudlake you already have, run `npx cloudlake demo`.

The demo is a small site about measuring lakes, with 25 documents and a Studio to edit them. Both go online right away, so you can edit from any browser. You also get one folder with their code. Start them on your computer:

```sh
cd acme-website
npm run dev
```

Open **Preview** in the Studio, click a headline, and type. The page changes as you go. To publish your own changes to the code, run `npm run deploy`.

### Publish your own Studio

```sh
npx cloudlake deploy
```

This puts the Studio in the current folder online in your Cloudflare account, like `sanity deploy` does at Sanity. A Studio can also be [part of a Next.js website](docs/connecting.md#where-the-studio-lives).

### Connect your own project

```sh
npx cloudlake connect ../my-site
```

This adds a small connector file to your project and writes a prompt you can give to a coding agent. If you'd rather make the changes yourself, follow [Connect a Studio or a website](docs/connecting.md). To copy an existing dataset, see [Move content](docs/moving.md). You can export it again in the same format.

## What works

- Drafts, publishing, document history, comments, and tasks
- Several people editing the same document
- Visual editing in Preview, scheduled publishing, and releases
- Images with crop and hotspot, files, and the media browser plugin
- GROQ queries, including all 10,578 cases in [Sanity's public test suite](https://github.com/sanity-io/groq-test-suite)
- The Live Content API, webhooks, and API tokens
- Public and private datasets
- AI suggestions in text fields, through Cloudflare Workers AI or your own Anthropic or OpenAI key

## What doesn't

- GraphQL, Functions, and content variants
- Media Library, Canvas, and Sanity's own Dashboard and AI features
- Sign-in with Google, GitHub, or SAML
- Custom roles
- Email. You send invitation links to new editors yourself.

If your project depends on one of these, Cloudlake isn't a good fit today.

## How it works

```mermaid
flowchart LR
  studio["Sanity Studio"] --> worker
  site["Your website"] --> worker
  subgraph account["Your Cloudflare account"]
    worker["Cloudlake<br/>(Worker)"]
    worker --> dataset[("Documents and history<br/>(Durable Object)")]
    worker --> people[("People and tokens<br/>(D1)")]
    worker --> media[("Images and files<br/>(R2)")]
  end
```

Each dataset is a SQLite database inside a Durable Object. The object handles one write at a time and sends each change to everyone who has the document open. A dataset can grow to 10 GB.

Queries on published content in a public dataset are cached until the next publish. A page that uses the Live Content API updates as soon as you publish. Other pages see the change within ten seconds.

One Cloudlake is one Sanity project. It can have as many datasets as you like, such as `production` and `development`, and they share the same editors and tokens.

You manage people, tokens, datasets, CORS origins, and webhooks in a dashboard at `/admin`. It also has a live log, which helps when a query is slow or a browser gets blocked by CORS:

![The log in the dashboard, with a blocked request at the top](docs/images/log.png)

## Documentation

- [Connect a Studio or a website](docs/connecting.md): configuration, live preview, Next.js, and webhooks
- [Move content](docs/moving.md): copy datasets from and to Sanity
- [Run a server](docs/running.md): commands, roles, costs, updates, and limits
- [Work on Cloudlake](docs/developing.md): run it locally and test your changes
- [Status](STATUS.md): what has been tested, and known problems
- [Contributing](CONTRIBUTING.md)

Found a bug? [Open an issue](https://github.com/kerns/cloudlake/issues). For a security problem, please [report it privately](https://github.com/kerns/cloudlake/security/advisories/new).

## License

[MIT](LICENSE).

The query engine is adapted from [Liberty](packages/server/engine/vendor/README.md) by Tijmen Hammer and contributors. [Third-party notices](THIRD-PARTY-NOTICES.md) lists everything else that is included. Sanity Studio isn't part of this repository. `npx cloudlake create` installs it from npm under its own license.

If you plan to distribute a Studio you've built with Cloudlake, read [Distributing Cloudlake](docs/licensing.md) first. A few licensing questions about Studio's dependencies are still open. If you're a Sanity customer, check [your agreement](https://www.sanity.io/legal/tos) before you move a project.

Sanity and Cloudflare are trademarks of their respective owners.
