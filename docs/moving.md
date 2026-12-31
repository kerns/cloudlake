# Move content

Use the standard dataset archive for a move in either direction. A browser
download of raw NDJSON omits the media files. Keep archives outside version
control and protect them like the original data. They include drafts.

## Cloudlake to Sanity

1. In **Datasets → Export**, select the source dataset. From your Cloudlake
   checkout, save the archive. For example, with the correct project selected,
   run `npx cloudlake export production ../content.tar.gz`.
2. Sign in to the destination Sanity project and create an **empty, private**
   dataset called `migration`. From that project's directory, run the
   [official importer](https://www.sanity.io/docs/cli-reference/cli-datasets)
   with the actual archive path.

```sh
npx sanity@latest datasets import /path/to/content.tar.gz --dataset migration
```

## Sanity to Cloudlake

From the authorised source Sanity project, run a
[standard export](https://www.sanity.io/docs/content-lake/exporting-data)
with media and drafts. Then use the Cloudlake checkout for the second command.

```sh
npx sanity@latest datasets export production ../content.tar.gz
npx cloudlake import /path/to/content.tar.gz migration
```

Use a fresh private destination. The Cloudlake importer offers to create it.
A new Studio opens the dataset `production`. If your Cloudlake is still empty, leave
`migration` out and the content goes there. `production` is public until you change that.
It skips existing IDs by default. Avoid `--replace` for a trial. The local
archive import needs no Sanity API token.

## Before switching

Pause writes for the final copy. Check warnings, document and draft counts,
references, images and file downloads. Test preview and publishing against
the new destination. Keep the original until the checks pass. The archive
does not transfer schemas, history, accounts, credentials, permissions,
webhooks or separate comment and task datasets. Review releases, schedules,
cross-dataset references and hard-coded URLs separately. Reconfigure the
website and Studio, then [remove the plugin](connecting.md#disconnect)
if returning to Sanity. Changing a URL alone never copies edits.
See [backup and restore](running.md#backup-and-restore) for access and recovery.

## Optional direct import

Check the project owner's permission and the applicable service agreement first.
This path contacts Sanity, including when you use `--check`. Use the archive path
for development and testing with synthetic fixtures.

```sh
npx cloudlake import                               # asks for what it needs
npx cloudlake import --site ../my-site --check     # only looks, copies nothing
```

You need an API token of the Sanity project; "Viewer" is enough. Sanity is only read.

1. **It reads the code** of your website or Studio, if you give the folder, and stops when that is too
   old: `sanity` 6 or 7, `@sanity/client` 7 or 8, `next-sanity` 12 or 13. Update first, see that the site
   works with Sanity, and then move.
2. **It lists what will not come along**: history, comments, people, scheduled publications,
   and plugins that need Sanity's servers.
3. **It copies** documents, drafts and original files, and compares every one with the original.
   Webhooks come along switched off.
4. **It names the lines to change in your code.** With [connect/cloudlake.mjs](../packages/server/connect/cloudlake.mjs) one
   setting then selects the backend. Copy any new edits before switching back.

Run it again to fetch what changed at Sanity since. Documents edited here in the meantime are left
as they are, and listed. Changes made here never go to Sanity.

Only move a project you are entitled to move, and check your agreement with Sanity first.
