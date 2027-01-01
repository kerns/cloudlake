# TITLE

A demo website and the Sanity Studio to edit it. The content is in your Cloudlake.

```sh
npm run dev
```

This starts both on this computer and shows a menu to open them or to stop. Open the Studio at http://localhost:3333 and sign in with your admin account. Open **Preview**, click a headline, and type.

| Folder | What it is |
| --- | --- |
| [`website`](website/README.md) | The website, a Cloudflare Worker |
| [`studio`](studio/README.md) | Sanity Studio, with the document types of the website |

Both are also online, so editors can work in any browser. `npx cloudlake open --studio` opens the Studio there. It shows the published website in Preview.

Content changes are online as soon as you publish them. After you change the code:

```sh
npm run deploy           # publishes both
npm run deploy:website   # only the website
npm run deploy:studio    # only the Studio
```

A mistake in a query is shown in the terminal, with its place. To try a query without the website:

```sh
npx cloudlake query '*[_type == "post"][0...5]{title}' -c PROJECT
```

To add people, see the status or set up AI, run `npx cloudlake` in this folder. It opens a menu.

You can rename or move this folder.

## Git

The folder is ready for Git. Its `.gitignore` leaves out keys, installed packages and exported content. `studio/.env` belongs in Git: it has only addresses.

The key that shows drafts in Preview is not in Git either. On another computer, run `npm install`, then make a new one:

```sh
npx cloudlake keys create "Preview on my laptop" --to website/.dev.vars --as API_READ_TOKEN -c PROJECT
```
