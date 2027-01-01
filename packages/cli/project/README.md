# TITLE

A demo website and the Sanity Studio to edit it. The content is in your Cloudlake.

```sh
npm run dev
```

This starts both on this computer. Open the Studio at http://localhost:3333 and sign in with your admin account. Open **Preview**, click a headline, and type.

| Folder | What it is |
| --- | --- |
| [`website`](website/README.md) | The website, a Cloudflare Worker |
| [`studio`](studio/README.md) | Sanity Studio, with the document types of the website |

To publish your changes:

```sh
npm run deploy          # the website
npm run deploy:studio   # the Studio
```

You can rename or move this folder.
