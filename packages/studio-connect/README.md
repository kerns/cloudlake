# @kerns/cloudlake-studio-connect

Connects the official Sanity Studio to a [Cloudlake](https://github.com/kerns/cloudlake). A Studio created with `npx cloudlake create` already has it. For a Studio of your own, install it:

```sh
npm install @kerns/cloudlake-studio-connect
```

```ts
// sanity.config.ts
import {cloudlake} from '@kerns/cloudlake-studio-connect'
import {defineConfig} from 'sanity'

export default defineConfig({
  projectId: 'yourSanityProjectId',
  dataset: 'production',
  ...cloudlake({url: process.env.SANITY_STUDIO_CLOUDLAKE_URL}),
  // Your plugins and schema stay as they are.
})
```

Set `SANITY_STUDIO_CLOUDLAKE_URL` to the HTTPS address of your Cloudlake. Without it, the package does nothing and the Studio uses Sanity.

The package points the Studio's client at your Cloudlake. It also sends the Studio's links for managing the project, its members, datasets, and CORS origins to your dashboard. Set `links: false` to keep the original links, for example when workspaces with the same project ID use different backends.

## Tasks

Tasks are off by default, because the task form in Studio puts the project ID in front of the server's address twice. To turn them on, add `tasks: true` to the options above and this Vite plugin to `sanity.cli.ts`:

```ts
import {cloudlakeTasks} from '@kerns/cloudlake-studio-connect/vite'

export default defineCliConfig({
  deployment: {autoUpdates: false},
  vite: {plugins: [cloudlakeTasks(process.env.SANITY_STUDIO_CLOUDLAKE_URL)]},
})
```

It corrects the address when you build the Studio. If a new version of Studio has a different task form, the build tells you and leaves Tasks out. Existing tasks are kept. `sanity dev` has no Tasks.

## Go back to Sanity

1. [Export your content](https://github.com/kerns/cloudlake/blob/main/docs/moving.md) and check that it arrived.
2. Restore your project ID and dataset in both config files.
3. Remove `cloudlake()`, the Vite plugin, and their imports.
4. Run `npm uninstall @kerns/cloudlake-studio-connect` and rebuild the Studio.

Removing the package doesn't move or delete any data.

[MIT license](LICENSE)
