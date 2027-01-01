# @kerns/cloudlake-studio-ai

A Sanity Studio plugin that adds an AI menu to text fields. It works with Studios connected to a [Cloudlake](https://github.com/kerns/cloudlake), and uses the model you choose there.

| Field | What the menu offers |
| --- | --- |
| Short text, such as a title | **Suggest**: three suggestions based on the rest of the document |
| Text next to an image, such as its alternative text | **Describe the image** |
| Empty rich text | **Write a draft…** |
| Any field with text in it | **Improve**, **Shorten**, **Correct spelling and grammar**, or **Change…** with your own instructions |

The editor sees each suggestion before it is used. An accepted suggestion goes into the draft, and nothing is published. In rich text, only the words change. Links, bold text, images, and custom blocks stay as they are. If someone else edits the field while the model is working, their version is kept.

## Install

A Studio created with `npx cloudlake create` already has this plugin. To add it to another Studio, [connect that Studio to a Cloudlake](https://github.com/kerns/cloudlake/blob/main/docs/connecting.md), then install the package:

```sh
npm install @kerns/cloudlake-studio-ai
```

```ts
// sanity.config.ts
import {ai} from '@kerns/cloudlake-studio-ai'

plugins: [structureTool(), ai()]
```

Choose the model in the dashboard, under AI, or with `npx cloudlake ai setup`. The API key is stored on the server and never reaches the Studio or the browser.

## Options

Use `guide` to describe your house style. It is sent with every request.

```ts
ai({guide: 'British English. Short sentences. Say "guests", never "customers".'})
```

To leave out a field, set `ai: false`:

```ts
defineField({name: 'internalNotes', type: 'text', options: {ai: false}})
```

The field gets no menu, and its content is not sent when AI writes another field. On an object, image, or array, the setting covers everything inside. `options.aiAssist.exclude` does the same. Slugs, references, and fields that are hidden or can be hidden are never sent.

## What is sent to the model

Nothing is sent until an editor uses the menu. Then the text of that document goes from your Cloudlake to the provider you chose. For **Describe the image**, a small copy of the image goes with it. Long text is split into parts of about 6,000 characters, with one request for each. See [AI](https://github.com/kerns/cloudlake/blob/main/docs/running.md#ai) for the providers and their settings.

## Remove

Remove `ai()` and its import, then run `npm uninstall @kerns/cloudlake-studio-ai`. The plugin doesn't change your schema or content. `npx cloudlake ai off` deletes the API key from the server.

The plugin uses `document.unstable_fieldActions`, an unstable Studio API that can change in any release. It is tested with `sanity` 7.1.0.

[MIT license](LICENSE)
