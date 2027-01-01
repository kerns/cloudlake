# Tests and known problems

## Tested with

Studio 7.1, `@sanity/client` 8, Next.js 16.5 with next-sanity 13, and the demo website, in Chromium, WebKit and
Firefox. Every change runs the [tests](developing.md) on Linux.

All 10,578 cases of the public GROQ test suite pass.

## Known problems

- Queries with a token never come from the cache, also when they ask for published content. On a website with a private dataset that
  is nearly every request.
- Sorting or searching a whole large type reads all of it: 0.1 to 1.4 seconds at 10,000 documents.
- Originals of deleted images stay in R2. There is no clean-up yet.
- The history stores a new document about three times. 10,000 new documents of 6 KB take 176 MB.
- After the very first task in a dataset, other people have to reload the Studio once before they see tasks.
- Nobody gets an email when they are mentioned, invited or given a task.
- There are no automatic backups, and a deleted dataset cannot be brought back.
- With Next.js Cache Components and next-sanity's default action, an open page does not change after publishing. [This action](connecting.md#nextjs) does it.
- The page of a built Studio opens a connection to `<name>.api.sanity.io`, which Studio writes into the page itself. Nothing is sent over it.
- For about 90 seconds after an update, some requests still reach the previous version.

## Not tested

- Windows
- Safari itself, real phones, and screen readers
- AI with a real key of Anthropic or OpenAI. A model is tried when you choose it, and is only kept when it answers.
- Many editors at once, and a busy website over a long time
- Most of the storage regions you can choose
- Imports of more than a few hundred documents
- Live preview with frameworks other than Next.js and the demo website
- The [Deploy to Cloudflare button](running.md#deploy-to-cloudflare-button)
