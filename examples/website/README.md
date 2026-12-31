# Demo website

A small website that reads its content from Cloudlake with `@sanity/client`. It has no framework, so everything it does is in a few files.

```sh
npm install
npm run dev      # http://localhost:8787, with the published content
npm run deploy   # publishes it to your Cloudflare account
```

| File | What it does |
| --- | --- |
| `src/index.js` | The pages, their queries, and live updates |
| `src/sections.js` | The sections an editor builds pages from. Add one here and in the Studio's `schema/sections.ts` |
| `src/parts.js` | Images, dates, links and Portable Text |
| `src/preview.js` | Shows drafts to editors who open the site in the Studio's Preview |
| `browser/search.js` | The search. It asks Cloudlake from the browser, so the address of this site has to be one of its CORS origins |
| `public/site.css` | The design |
| `wrangler.jsonc` | The address of your Cloudlake, the project ID and the dataset |

The secret `API_READ_TOKEN` is an API token with the viewer role. Without it, the site works but shows no drafts.

The lakes, the writers and their notes are made up. The photographs were generated with an AI model.
