# @cloudlake/ai

Optional MIT-licensed plugin for Sanity Studio on a Cloudlake. It adds an AI
menu to text fields. A language model of your choice proposes, the editor decides.

| Field | The menu |
| --- | --- |
| A line or a text, such as a title or summary | **Suggest**: three proposals from the rest of the document |
| The same beside an image, such as an alternative text | **Describe the image** |
| Rich text that is empty | **Write a draft…** |
| Anything with text in it | **Improve**, **Shorten**, **Correct spelling and grammar**, **Change…** in your own words |

Edits of rich text change the words only: bold, links, images and custom blocks
stay. Long text is sent in parts of about 6,000 characters, each a request of its own. If somebody changes the text
in the meantime, their version stays. What an editor accepts goes into the draft like something they typed.
Nothing is published.

## Install

A Studio made with `npx cloudlake create` or `studio --new` has it from the start, with Cloudflare's Workers AI. In another one
that is [connected to a Cloudlake](../../docs/connecting.md):

```ts
import {ai} from '@cloudlake/ai'

plugins: [structureTool(), ai()]
```

Then choose the model: `npx cloudlake ai`. The model and the key are at the server, never in
the Studio or a browser. Until a model is chosen, the menu says that AI is not set up.

This is a private prerelease. Run `npm pack` here and install the archive with
`npm install /path/to/cloudlake-ai-0.1.0.tgz`.

## Settings

```ts
ai({guide: 'British English. Short sentences. Say "guests", never "customers".'})
```

`guide` is the house style, sent with every request. To leave a field out:

```ts
defineField({name: 'internalNotes', type: 'text', options: {ai: false}})
```

It then has no menu, and its content is not sent along when AI writes another field. On an object, image or
list it covers everything inside. `options.aiAssist.exclude` means the same. Fields that are hidden or can be,
also with their fieldset, slugs and references are never sent.

## What leaves your server

Only when an editor uses the menu: the text of that document, and for an alternative text a small copy of the
picture. It goes from the Cloudlake to the provider you chose. See [running AI](../../docs/running.md#ai).

## Remove

Take `ai()` and the import out and run `npm uninstall @cloudlake/ai`. It has added nothing to
your schema or content. `npx cloudlake ai off` deletes the key.

It uses `document.unstable_fieldActions` of Studio, which can change in a new version. Tested with `sanity@7.1.0`.
