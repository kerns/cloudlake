# @cloudlake/studio

Optional MIT-licensed configuration plugin for the official Sanity Studio.
Install Studio and @sanity/client separately. You control your schema, build and hosting.

This is a private prerelease. Run `npm pack` here and install the resulting
archive with `npm install /path/to/cloudlake-studio-0.1.0.tgz` in your Studio.

```ts
import {cloudlake} from '@cloudlake/studio'
import {defineConfig} from 'sanity'

export default defineConfig({
  projectId: 'yourSanityProjectId',
  dataset: 'production',
  ...cloudlake({url: process.env.SANITY_STUDIO_CLOUDLAKE_URL}),
  // Keep your own plugins and schema here.
})
```

Set the URL to your HTTPS Cloudlake origin. With no URL the plugin returns
empty settings. A configured workspace uses a custom client and routes clicks
on its project, members, dataset and CORS links to the Cloudlake dashboard.
Use `links: false` for standard links, especially in Studios sharing a project
ID across hosts. The CORS form requires admin approval.

## Optional Tasks support

Tasks are off by default on Cloudlake. With `sanity@7.1.0`, add
`tasks: process.env.NODE_ENV === 'production'` inside the cloudlake options
and add this plugin to the existing Vite configuration in sanity.cli.ts.

```ts
import {cloudlakeTasks} from '@cloudlake/studio/vite'
// Inside defineCliConfig
vite: {plugins: [cloudlakeTasks(process.env.SANITY_STUDIO_CLOUDLAKE_URL)]}
```

The build hook corrects the repeated hostname prefix in Studio's task form
for this origin only. It transforms a module during compilation. It stops
the build if the expected match changes. Remove both options to disable the
workaround. Development mode leaves Tasks off.

## Disconnect

Export and verify your data at the destination first. Remove the URL setting,
restore your Sanity project and dataset in both config files, remove the
configuration spread, optional Vite hook and imports, then run
`npm uninstall @cloudlake/studio`. Rebuild and reload. Removing the plugin
does not transfer or delete data.
