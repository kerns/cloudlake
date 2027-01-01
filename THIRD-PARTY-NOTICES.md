# Third-party notices

Cloudlake's original work is [MIT-licensed](LICENSE). The following work belongs
to its authors and retains its own terms. Keep this file and the licence texts
for the parts you distribute. The [distribution guide](docs/licensing.md)
explains where the generated notices go and which questions remain open.

| Part | Its notices |
| --- | --- |
| `@kerns/cloudlake-server`: engine, Worker, dashboard, fonts | [packages/server](packages/server/THIRD-PARTY-NOTICES.md) |
| `cloudlake`: the command line and the Studio it prepares | [packages/cli](packages/cli/THIRD-PARTY-NOTICES.md) |
| `@kerns/cloudlake-studio-connect` and `@kerns/cloudlake-studio-ai`: the plugins | Contain only Cloudlake's own code |

## Examples

The example Studio and website are installed from their own lockfiles. Besides what
the command line lists they use:

| Work and authors | Versions used for review | Terms |
| --- | --- | --- |
| [Media plugin](https://github.com/sanity-io/plugins/tree/main/plugins/sanity-plugin-media) | 7.1.3 | MIT |
| [Portable Text to HTML](https://github.com/portabletext/to-html), [image-url](https://github.com/sanity-io/image-url), [preview-url-secret and visual-editing](https://github.com/sanity-io/visual-editing) | 6.0.0, 2.2.0, 4.1.5 and 6.3.0 | MIT |

Each build produces `cloudlake-notices.txt`, with licences beyond the direct
dependencies. Both include Vercel's @vercel/stega 1.1.0 (MPL-2.0).
**Review the source requirements before distributing these builds.**
The example website carries its own copy of [Inter's OFL](examples/website/public/fonts/inter-OFL.txt).
Its photographs were generated with an AI model for this project, and its depth charts are drawn by [scripts/draw-charts.mjs](scripts/draw-charts.mjs).

## Specifications and tests

Thanks to Sanity and the GROQ contributors for the [GROQ specification](https://spec.groq.dev/)
([OWFa 1.0](https://github.com/sanity-io/GROQ#license)) and the separate
[MIT test suite](https://github.com/sanity-io/groq-test-suite/releases/tag/v1.0.5).
Cloudlake implements the language. The tests download the suite and an external
movies dataset to a local cache. Neither dataset is included with Cloudlake.
The test suite's licence should not be assumed to cover separate data assets.
Tests also use [@sanity/webhook](https://github.com/sanity-io/webhook-toolkit)
4.0.4 (MIT).

Sanity and Cloudflare names identify the software and platform involved.
Cloudlake is independent of both companies. All marks belong to their owners.
