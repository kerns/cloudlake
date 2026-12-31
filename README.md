# Cloudlake

Cloudlake is an open-source content backend for [Sanity Studio](https://github.com/sanity-io/sanity) and `@sanity/client`. It runs in your own Cloudflare account. Your editors keep the Studio, your website keeps its queries, and you own the database.

![Sanity Studio connected to Cloudlake, with the website preview on the left and the form for a post on the right](docs/images/studio.png)

> **Pre-release.** The packages are not on npm yet, so you run Cloudlake from this checkout. Use a test project and keep your own backups.

Cloudlake is an independent project. Sanity and Cloudflare do not sponsor, endorse, or support it.

## Set up

You need Node.js 22.19 or newer, and a Cloudflare account with Workers Paid and R2. A small site costs about $5 a month at Cloudflare. See [costs](docs/running.md#costs).

```sh
npm ci
(cd packages/cli && npm link)   # makes "npx cloudlake" work in every folder
npx cloudlake create
```

![The setup form in a terminal, with the name, project ID, address, region, first admin, Studio and demo website](docs/images/setup.png)

The command signs you in to Cloudflare and shows one form. Enter a name and press Ctrl+S, or change the other fields first: the project ID, the address, the region, whether to create a Studio, and whether to add a demo website. **You can change the name later, but not the project ID or the region.** It then creates one Worker, one D1 database, and one R2 bucket, and opens the dashboard. It does not change resources you already have.

Most people create one Cloudlake per project, with datasets such as production and development. It has its own editors, permissions, and API tokens. You can also run several websites from one Cloudlake, with a dataset for each. Every editor can then edit all of them.

To see everything work together first, choose **Demo website** in the form, or add it later with `npx cloudlake demo`. You get a small website about lakes with 25 documents, and a Studio in which you edit it and see your changes in Preview. Preview, live updates, and the CORS origin are already set up. `npx cloudlake remove` deletes the website too.

Next, connect your own website, or a Studio you already have:

```sh
npx cloudlake connect ../my-site
npx cloudlake studio --new         # creates a Studio, if you skipped it
```

To bring content from Sanity, or to take it back, see [Move content](docs/moving.md).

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

1. **An editor types.** The Studio sends each change to the Worker, which checks the editor's role. The dataset stores the change in a draft and sends it to everyone who has the document open.
2. **The editor publishes.** The draft replaces the published document. Pages that listen for changes update at once. Other pages update within ten seconds.
3. **A visitor opens the website.** The website sends a query in GROQ, Sanity's open query language. For a public dataset, Cloudlake answers from its cache until somebody publishes again.

Each dataset is one SQLite database. It holds up to 10 GB and handles one write at a time.

The dashboard manages people, API tokens, datasets, CORS origins, and webhooks. Its log shows each request as it happens:

![The log in the Cloudlake dashboard, with the time, status, query, sender, and duration of each request](docs/images/log.png)

## What works

- Drafts, publishing, history, comments, tasks, and several editors in one document
- Live preview, scheduled publishing, and releases
- Images with crop and hotspot, files, and the media browser
- GROQ, with all 10,578 cases of the public test suite passing
- Webhooks, API tokens, and public or private datasets
- Import and export in Sanity's dataset format
- AI for text fields, on Cloudflare's Workers AI or with your own Anthropic or OpenAI key

**Not supported:** GraphQL, Functions, content variants, Media Library, Canvas, Sanity's Dashboard, Sanity's AI features, email, sign-in with Google, GitHub, or SAML, and custom roles. Each Cloudlake is one project, with as many datasets as you need.

## Documentation

| Read | To |
| --- | --- |
| [Connect a Studio or a website](docs/connecting.md) | Set up your code, live preview, and webhooks |
| [Move content](docs/moving.md) | Copy a dataset between Sanity and Cloudlake |
| [Run a server](docs/running.md) | Look up commands, roles, costs, backups, and limits |
| [Work on Cloudlake](docs/developing.md) | Run it on your computer and test it |
| [Contribute](CONTRIBUTING.md) | Learn which sources and test data you may use |
| [Status](STATUS.md) | See what is tested and what is not |

## Licence

Cloudlake is [MIT-licensed](LICENSE). You may use, change, and sell it. Keep the copyright and permission notice with every copy.

Cloudlake includes work by others under their own licences:

- The query engine is adapted from [Liberty](packages/server/engine/vendor/README.md), by Tijmen Hammer and contributors.
- The dashboard uses React, Base UI, shadcn/ui, Tailwind CSS, and other open-source packages.
- Sanity Studio is not included. `npx cloudlake studio --new` installs it from npm. The Studio is MIT-licensed, and some of its dependencies have other licences.

[Third-party notices](THIRD-PARTY-NOTICES.md) lists every part and its terms. Before you distribute a build, read the [distribution guide](docs/licensing.md). It has open questions that must be settled first.

A software licence does not replace your contracts. If you are a Sanity customer, check [your agreement with Sanity](https://www.sanity.io/legal/tos) before you move a project.

Sanity and Cloudflare are trademarks of their owners. This project uses the names only to say what it works with.
