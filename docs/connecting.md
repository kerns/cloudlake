# Connect a Studio or a website

To see a website, a Studio and Preview work together before you connect your own, run `npx cloudlake demo`. See [the demo website](#the-demo-website).

```sh
npx cloudlake connect ../my-site
```

looks at the code, puts [cloudlake.mjs](../packages/server/connect/cloudlake.mjs) and the address in the folder, and gives you a prompt for your
coding agent. What follows is the same by hand. One setting decides: with the address the code uses Cloudlake, without it Sanity.

## Where the Studio lives

A Studio is a web app. It can be a project of its own or a page of your website. Cloudlake works with both, and the content is the same.

| | A Studio of its own | Inside the website, at `/studio` |
| --- | --- | --- |
| Works with | any website, or several | React frameworks such as Next.js |
| To publish | the Studio and the website, each when it changes | both together, every time |
| A new version of Studio | does not touch the website | rebuilds and publishes the website |
| Tasks | work when it is built with the Sanity command line | do not work |
| Good for | most projects, several sites, several teams | one small website with one developer |

`npx cloudlake create` makes a Studio of its own, next to the website in one folder. This is also what
[Sanity recommends](https://www.sanity.io/docs/studio/embedding-sanity-studio).

### Publish it

```sh
npx cloudlake deploy
```

builds the Studio in this folder, or in `./studio`, and puts it online in your Cloudflare account at `<id>-studio.<account>.workers.dev`. This is the
same as `sanity deploy` for a Studio at Sanity. Editors sign in there from any browser.

The Studio online stays as you published it. Neither a new version of Studio nor an update of Cloudlake changes it. To move to a new version, update
`sanity` and its plugins in the folder, try it with `npm run dev`, and deploy again. Content does not depend on the version. Before a new major version,
check that [Cloudlake was tested with it](../STATUS.md).

### Inside a Next.js website

Use `NextStudio` as [next-sanity describes](https://www.sanity.io/docs/nextjs/embedding-sanity-studio-in-nextjs), and add Cloudlake to `sanity.config.ts`:

```ts
'use client'
import {cloudlake} from '@kerns/cloudlake-studio-connect'
import {defineConfig} from 'sanity'

export default defineConfig({
  basePath: '/studio',
  projectId: 'abcd1234',
  dataset: 'production',
  ...cloudlake({url: process.env.NEXT_PUBLIC_CLOUDLAKE_URL || process.env.SANITY_STUDIO_CLOUDLAKE_URL}),
  // …your plugins and schema
})
```

Then allow people to sign in at the address of the website:

```sh
npx cloudlake connect --origin http://localhost:3000 --origin https://www.example.com
```

Tried with Next.js 16.5, next-sanity 13 and Studio 7.1. Inside a website, Studio also asks Sanity's servers for fonts and new versions. A Studio from
`create` has headers that stop this.

The same Studio can be online by itself too. Add a `sanity.cli.ts` with `deployment: {autoUpdates: false}`, and run `npx cloudlake deploy`. Its address then ends in `/studio`.

## Connect your own Studio

New projects created with `npx cloudlake create` or `studio --new` install the
official Studio and the separate `@kerns/cloudlake-studio-connect` package from npm.

It offers three plugins. `--plugins media,vision` chooses them without a question, `--plugins none` leaves them out:

- **Media browser**, [sanity-plugin-media](https://www.npmjs.com/package/sanity-plugin-media): all images and files in one place, with tags and search. Without it,
  images are uploaded and picked in the field where they are used.
- **AI**, [@kerns/cloudlake-studio-ai](../packages/studio-ai/README.md): proposals for titles, alternative texts, drafts and edits. It needs a [model](running.md#ai).
- **Vision**, [@sanity/vision](https://www.npmjs.com/package/@sanity/vision): runs GROQ queries as the person signed in and shows the results, with drafts or as published.
  It checks a query against your schema, and tries mutations without saving them. Queries in the [log](running.md#the-log) open in it. **Explain → Show the query plan** shows [how a query runs](running.md#queries-from-the-terminal-and-why-one-is-slow).
  Its AI buttons are off, because they need Sanity's service.
  In browsers with WebMCP, an agent can use it while it is open: run, check and explain queries, read the schema, try mutations. None of these tools saves anything.

For anything else, such as several languages, install the plugin you know from Sanity. One that needs Sanity's own servers will not work.

For an existing Studio, `connect` leaves dependencies and source under your
control. In your Studio, run `npm install @kerns/cloudlake-studio-connect`.
Keep your existing project ID as the fallback.

```ts
import {cloudlake} from '@kerns/cloudlake-studio-connect'
import {defineConfig} from 'sanity'

export default defineConfig({
  projectId: 'abcd1234',
  dataset: 'production',
  ...cloudlake({url: process.env.SANITY_STUDIO_CLOUDLAKE_URL}),
  // Keep the existing schema, plugins and other options.
})
```

Use your Cloudlake HTTPS origin. The package connects the client and directs
project management clicks to the corresponding dashboard. Pass `links: false`
to leave links alone. Do this for workspaces sharing an ID on different hosts.
The **Add CORS origin** link prefills an approval form.

### Tasks

The starter and the demo have them. In a Studio of your own, add `tasks: true` to
the cloudlake options above, import `{cloudlakeTasks}` from `@kerns/cloudlake-studio-connect/vite` in
`sanity.cli.ts`, and add `cloudlakeTasks(process.env.SANITY_STUDIO_CLOUDLAKE_URL)`
to `vite.plugins`. While Studio is built, this corrects the repeated project prefix in
the task form, for that origin only. It needs `deployment: {autoUpdates: false}`.

If a version of Studio has another task form, the build says so and leaves Tasks out.
Everything else works, and tasks that exist are kept. `sanity dev` has no Tasks.

### Disconnect

[Move the data](moving.md) and verify the destination first.
Restore the Sanity project ID and dataset in **both** config files, remove
the `cloudlake()` spread, Vite hook and their imports, then run
`npm uninstall @kerns/cloudlake-studio-connect`. If the Studio folder has a `*cloudlake-*.tgz` archive, remove it. Clear the Cloudlake URL in local and deployed settings, restore the
website client and image settings, and rebuild. Verify permissions, CORS,
webhooks and production reads before retiring the original. No uninstall
step changes stored data.

### Configuration without the package

```ts
// sanity.config.ts
import {createClient} from '@sanity/client'
import {defineConfig} from 'sanity'
import {connect} from './cloudlake.mjs'

const cloudlake = connect(process.env.SANITY_STUDIO_CLOUDLAKE_URL) // https://my-content.my-account.workers.dev

export default defineConfig({
  projectId: 'abcd1234',
  dataset: 'production',
  ...cloudlake.studio(createClient),
  ...(process.env.SANITY_STUDIO_CLOUDLAKE_URL ? {tasks: {enabled: false}} : {}),
  // …your plugins and schema
})
```

The project ID becomes the first part of the address, because Studio puts the project ID in front of its API address. That works at `workers.dev` and at an
address of your own: at `cms.example.com` it is `cms`.

Cloudlake uses [Studio workspace options](https://reference.sanity.io/sanity/index/WorkspaceOptions/)
to supply the authentication host and a client factory. The factory gives the
image builder the full hostname. Studio 7.1.0 creates a separate workspace for
the task form that does not inherit the factory. On a single host it prefixes
the project ID twice; see Tasks above. Comments are not affected.

### Install and host independently

- `npx cloudlake studio --new` creates a standalone npm project with the
  official editor and two sample document types. Run `npm run dev` in that
  folder. Keep its lockfile and upgrade Studio there.
- Existing projects keep their own configuration and deployment workflow.
  Cloudlake leaves existing project files in place.
- To host independently, run `npm run build` in the starter and serve the
  output as a single-page app. Set the API address before building. Review
  the [licence checklist](licensing.md) and configure your host's headers.
- Optional Cloudflare hosting uses `npx cloudlake deploy ./my-studio`.
  This runs your installed Studio CLI and uploads the output to your own
  account. It adds notices and headers alongside the build and registers the
  hosting origins. It leaves the generated HTML and JavaScript untouched.

### Administration

Use the Cloudlake dashboard at the API origin's `/admin` path or run
`npx cloudlake open`. Without the package, Studio's management links open Sanity's site.
For an independently hosted Studio, allow its exact origin with
`npx cloudlake connect --origin https://studio.example.com` or use **CORS origins**
in the dashboard. The dashboard lists recently blocked origins. Review the
address and enable credentials for Studio sign-in.

The [starter policy](../packages/cli/starter/_headers) restricts outgoing requests,
including Studio's external scripts, fonts and version checks. Independent
hosts must apply their own policy, substituting the API hostname for
`{host}`. Local development, plugins and custom deployments can contact
external services. Check destinations before entering private content.

## Use it in a website

```js
import {createClient} from '@sanity/client'

const client = createClient({
  projectId: 'my-content',
  dataset: 'production',
  apiVersion: '2025-02-19',
  useCdn: false,
  apiHost: 'https://my-content.my-account.workers.dev',
  useProjectHostname: false,
})
```

Published content needs no token. Answers are cached whatever `useCdn` says, so
leave it `false`. For images give `@sanity/image-url` a `baseUrl` with the same
address. [examples/website](../examples/website) is a small website that does both.

### Pages that update by themselves

The [Live Content API](https://www.sanity.io/docs/content-lake/live-content-api) works
with `client.live.events()` and with libraries built on it. Every answer has
`syncTags`; when an event names one of them, ask again with `lastLiveEventId`.
[examples/website/browser/live.js](../examples/website/browser/live.js) does it in a few lines.

### Live preview

The [demo website](#the-demo-website) comes with all of this set up. Its Studio has a **Preview** tab, because the file `.env` names the
website in `SANITY_STUDIO_PREVIEW_URL`. A Studio without a website has nothing to preview. For your own Studio, also
add the website to `frame-src` in its file `_headers`, if it has one. Your own site needs:

1. an address that checks the Studio's one-time secret and sets a signed cookie;
   see [examples/website/src/preview.js](../examples/website/src/preview.js). The secret comes with the address of the
   Studio it was made in, so the site does not have to be told which Studios may show it in a frame;
2. an API token with the viewer role, kept on the server as a secret. The example
   takes it as `API_READ_TOKEN`;
3. for visitors with that cookie, a client with `perspective: 'drafts'` and
   `stega`, and the script in [examples/website/browser/preview.js](../examples/website/browser/preview.js).

`presentationTool` in [examples/studio/sanity.config.ts](../examples/studio/sanity.config.ts) says which page
belongs to which document. Nuxt and others should fit with Sanity's own preview packages, as they use
the same calls, but have not been tried.

### The demo website

```sh
npx cloudlake demo -c <id>
```

adds 25 sample documents to the dataset `production`, and publishes a website at `<id>-website.<account>.workers.dev` with its Studio at `<id>-studio.<account>.workers.dev`. It takes about
two minutes. You get one folder, which is yours to change. `npm run dev` in it starts both on your computer, and Preview then shows the website from there. It contains:

- `website`, a copy of [examples/website](../examples/website): plain HTML made in a Worker, with `@sanity/client` and no framework. An editor builds its pages from sections;
- `studio`, with the document types and the **Preview** tab.

The command adds the website to the CORS origins, because its search asks Cloudlake from the browser. It also adds `http://localhost:*`, without credentials, for the website on your computer. Remove the website's address under **CORS origins** in the dashboard, and the
search page says what is missing. It creates an API token with the viewer role for Preview, and stores it as a secret of the website and in `website/.dev.vars`, which Git ignores.

Documents that are there already stay as they are, and a `production` dataset that is private is refused. The IDs of all sample documents but the site settings start with `sample-`.

### Next.js

Follow next-sanity's own guide, with `apiHost` and `useProjectHostname: false` in the client. Tried with
Next.js 16.5 and next-sanity 13, both without and with Cache Components (`cacheComponents: true`,
`defineLive({strict: true})`).

By default next-sanity 13 only marks a changed page as old, so a page that is already open stays one
change behind. To show changes at once, give `<SanityLive>` an `action`:

```ts
'use server'
import {revalidateTag} from 'next/cache'
import {parseTags} from 'next-sanity/live'

export async function refreshNow(unsafeTags: unknown) {
  const {tags} = parseTags(unsafeTags)
  for (const tag of tags) revalidateTag(tag, {expire: 0})
  return 'refresh' as const
}
```

That runs only when somebody has the site open. A cached page also has to change when nobody does, which takes
a webhook. Put this in `app/api/revalidate/route.ts`:

```ts
import {revalidateTag} from 'next/cache'
import {type NextRequest} from 'next/server'
import {parseBody} from 'next-sanity/webhook'

export async function POST(request: NextRequest) {
  // `false`: Cloudlake waits until the new content can be read, so this need not.
  const {isValidSignature} = await parseBody(request, process.env.SANITY_REVALIDATE_SECRET, false)
  if (!isValidSignature) return new Response('Invalid signature', {status: 401})
  const tags = request.headers.get('cloudlake-sync-tags')?.split(',') ?? []
  for (const tag of tags) revalidateTag(`sanity:${tag}`, {expire: 0})
  return Response.json({revalidated: tags})
}
```

and add `https://<your site>/api/revalidate` in the dashboard, under **Webhooks**, or with
`npx cloudlake webhooks add https://<your site>/api/revalidate`. Give the site the secret you get.
A page is new about 3 seconds after publishing. Without the webhook it stays old, also for the next visitor.

### Webhooks

A webhook tells another system that content changed. Cloudlake's work like
[Sanity's](https://www.sanity.io/docs/content-lake/webhooks): the same filters with `before()`, `after()` and `delta::`,
projections, headers, signature and retries. A route that already takes Sanity's needs a new secret and nothing else.

In the dashboard you make them, switch them off, and see what was sent in the last week and what the other side answered.
The same from the terminal:

```sh
npx cloudlake webhooks add https://example.com/hook --filter '_type == "post"' --projection '{_id, "slug": slug.current}'
npx cloudlake webhooks                    # lists them
npx cloudlake webhooks log <name>      # what was sent in the last week, and the answers
npx cloudlake webhooks --help
```

The [webhooks API](https://www.sanity.io/docs/http-reference/webhooks) works at your server's address, with the token of an administrator.
`npx cloudlake import` brings the webhooks of a Sanity project along, switched off. Switch them on in the dashboard, or with
`npx cloudlake webhooks on <name>`, when your site reads from Cloudlake.

Not sure whether it was called, or why a page stays old? The [log](running.md#the-log) shows every request and webhook as it happens.

Differences: only `document` webhooks, not the older `transaction` ones. A message leaves 2.5 seconds after the change.
The user agent is `cloudlake webhook delivery`. The header `cloudlake-sync-tags` is extra.

### Another Worker

A Worker that calls another one on the same `workers.dev` address needs the
compatibility flag `global_fetch_strictly_public`, as in
[examples/website/wrangler.jsonc](../examples/website/wrangler.jsonc).

## Distributing a Studio

For Vite versions supporting a licence inventory, merge the following into the
existing CLI configuration. Preserve any existing plugins and build options.

```ts
vite: {build: {license: {fileName: 'cloudlake-licenses.json'}}}
```

The starter and demo include this setting. The Cloudlake build step reads that
inventory and adds an HTTP Link header for the text file of notices. A standalone
`sanity build` skips the Cloudlake post-processing step. Check the actual files
you distribute, including plugin notices, any source obligations and changes
you make. [Distribution guide](licensing.md).
