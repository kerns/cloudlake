# Export and import

Use a full archive for backups and for moves. The NDJSON download in the
browser omits the media files. Keep archives outside version control and
protect them like the original data. They include drafts.

## Export

In **Datasets → Export**, select the dataset and copy the command, or run:

```sh
npx cloudlake export production ../content.tar.gz -c <id>
```

The archive is a `.tar.gz` with one folder in it: `data.ndjson` has one document
on each line, and `images/` and `files/` have the originals.

## Import a backup

```sh
npx cloudlake import /path/to/content.tar.gz migration
```

This works with every archive in that format, and with a plain NDJSON file. It
contacts no other service and needs no API token from one.

Use a fresh private destination. The importer offers to create it.
A new Studio opens the dataset `production`. If your Cloudlake is still empty, leave
`migration` out and the content goes there. `production` is public until you change that.
It skips existing IDs by default. Avoid `--replace` for a trial.

Only import content that you are entitled to move, and check your agreement with the
service it comes from.

## Import from another project

This reads a project through its API instead of from a file. It contacts the service that hosts the
project, including when you use `--check`. Check the project owner's permission and your agreement
with that service first. For development and testing, use an archive with synthetic content.

```sh
npx cloudlake import                               # asks for what it needs
npx cloudlake import --site ../my-site --check     # only looks, copies nothing
```

You need the ID of the project and an API token with the role Viewer. The project is only read.

1. **It reads the code** of your website or Studio, if you give the folder, and stops when that is too
   old: `sanity` 6 or 7, `@sanity/client` 7 or 8, `next-sanity` 12 or 13. Update first, see that the site
   works, and then move.
2. **It lists what will not come along**: history, comments, people, scheduled publications,
   and plugins that need servers Cloudlake does not have.
3. **It copies** documents, drafts and original files, and compares every one with the original.
   Webhooks come along switched off.
4. **It names the lines to change in your code.** With [connect/cloudlake.mjs](../packages/server/connect/cloudlake.mjs) one
   setting then selects the backend. Copy any new edits before switching back.

Run it again to fetch what changed there since. Documents edited here in the meantime are left
as they are, and listed. Changes made here never go back.

## Before switching

Pause writes for the final copy. Check warnings, document and draft counts,
references, images and file downloads. Test preview and publishing against
the new destination. Keep the original until the checks pass. The archive
does not transfer schemas, history, accounts, credentials, permissions,
webhooks or separate comment and task datasets. Review releases, schedules,
cross-dataset references and hard-coded URLs separately. Reconfigure the
website and Studio. Changing a URL alone never copies edits.
See [backup and restore](running.md#backup-and-restore) for access and recovery.

## Leave Cloudlake

An archive also works at Sanity. Sign in to your project there, create an **empty, private** dataset called
`migration`, and run Sanity's [own tool](https://www.sanity.io/docs/cli-reference/cli-datasets) in that project's directory:

```sh
npx sanity@latest datasets import /path/to/content.tar.gz --dataset migration
```

Then [remove the plugin](connecting.md#disconnect) from the Studio.
