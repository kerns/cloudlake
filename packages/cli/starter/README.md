# Studio

Sanity Studio on a Cloudlake. The document types are in `schema/`; the address
of the Cloudlake is in `.env`.

```sh
npm run dev                # http://localhost:3333
npx cloudlake studio . --deploy  # optional hosting in your Cloudflare account
```

The official Studio is installed from npm. Keep the local @cloudlake/studio
archive and package-lock.json with this project. The plugin connects the
client and opens Cloudlake project settings. Its Vite hook makes Tasks work in
production builds; if a new Studio does not fit it, the build says so and leaves
Tasks out. To be without them, remove the hook and the tasks option in sanity.config.ts.

If you chose them, `sanity.config.ts` also has a media browser (`sanity-plugin-media`),
an AI menu for text fields (`@cloudlake/ai`) and Vision for GROQ queries
(`@sanity/vision`). All are ordinary plugins: take the line and the import out to
be without. AI starts with Cloudflare's Workers AI;
`npx cloudlake ai setup` chooses another model.
`options: {ai: false}` on a field keeps it out of AI.

## Move to Sanity

Open **Datasets → Export** in the Cloudlake dashboard. Use the archive with
images and files. Import it into an empty private dataset in your Sanity
project using the [Sanity CLI](https://www.sanity.io/docs/cli-reference/cli-datasets).
Verify drafts, references, original files and permissions before switching.

Set your Sanity project ID and dataset in both config files. Remove the
Cloudlake spread, Vite hook and imports, clear SANITY_STUDIO_CLOUDLAKE_URL
and run `npm uninstall @cloudlake/studio @cloudlake/ai`; the AI menu works on a Cloudlake only. Remove the unused local plugin
archive and rebuild. Keep your schema.

The starter files and plugin are MIT-licensed. Keep LICENSE. Installed
packages have their own terms. Check cloudlake-notices.txt and applicable
source requirements before sharing a build. A direct sanity build only
generates the Vite inventory, without Cloudlake's extra notices.
