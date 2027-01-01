# Studio

This is a Sanity Studio connected to a Cloudlake. The document types are in `schema/`, and the address of the Cloudlake is in `.env`.

```sh
npm run dev             # starts the Studio at http://localhost:3333
npx cloudlake deploy    # publishes it to your Cloudflare account
```

After `deploy`, editors can use the Studio in any browser. It stays as you published it until you deploy again. To get a new version of Studio, update the packages here, try it with `npm run dev`, then deploy.

You can also run `npm run build` and host the files in `dist/` anywhere else.

## Plugins

`sanity.config.ts` lists the plugins you chose when you created the Studio:

- `@kerns/cloudlake-studio-connect` connects the Studio to your Cloudlake. It has to stay.
- `sanity-plugin-media` adds a library of all images and files.
- `@sanity/vision` runs GROQ queries.
- `@kerns/cloudlake-studio-ai` adds AI suggestions to text fields. Run `npx cloudlake ai setup` to change the model. To leave out a field, give it `options: {ai: false}`.

To remove one of the last three, delete its line and its import, then uninstall the package.

If `package.json` refers to a `.tgz` file in this folder, keep that file. It is one of these plugins.

## Tasks

Tasks work in a built Studio, but not with `npm run dev`. The Vite plugin in `sanity.cli.ts` makes them work. If a new version of Studio needs a different fix, the build tells you and leaves Tasks out.

## Move to Sanity

1. In the Cloudlake dashboard, open **Datasets**, then **Export**. Follow the instructions to export with images and files.
2. Import the archive into an empty, private dataset in your Sanity project with the [Sanity CLI](https://www.sanity.io/docs/cli-reference/cli-datasets). Check the drafts, references, and images.
3. Put your Sanity project ID and dataset in `sanity.config.ts` and `sanity.cli.ts`. Remove the Cloudlake packages, the Vite plugin, and their imports.
4. Delete `SANITY_STUDIO_CLOUDLAKE_URL` from `.env`, and run `npm uninstall @kerns/cloudlake-studio-connect @kerns/cloudlake-studio-ai`.

Your schema stays the same.

## License

The files in this folder are [MIT-licensed](LICENSE). The packages it installs have their own licenses. If you share a built Studio, include `cloudlake-notices.txt`, which `npx cloudlake deploy` adds to the build.
