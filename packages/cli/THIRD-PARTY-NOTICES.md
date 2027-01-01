# Third-party notices: cloudlake

Cloudlake's original work is [MIT-licensed](LICENSE). The following work belongs
to its authors and retains its own terms. Keep this file and the licence texts
for the parts you distribute.

npm installs these beside the command line, each with its own licence. This package
includes the starter configuration for a Studio and licence supplements. It does not
contain a prebuilt Studio or a dataset. The server comes from `@kerns/cloudlake-server`,
which has notices of its own.

| Work and authors | Versions used for review | Terms |
| --- | --- | --- |
| [Sanity JavaScript client](https://github.com/sanity-io/client) | 8.18.0 | MIT |
| [@sanity/export](https://www.npmjs.com/package/@sanity/export) and [@sanity/import](https://www.npmjs.com/package/@sanity/import) | 7.1.1 and 7.1.2 | MIT |
| [fast-string-width](https://github.com/fabiospampinato/fast-string-width) and [Wrangler](https://github.com/cloudflare/workers-sdk) | 3.0.2 and 4.177.0 | MIT and MIT OR Apache-2.0 respectively |

The starter installs the official Studio from npm into your own project:

| Work and authors | Versions used for review | Terms |
| --- | --- | --- |
| [Sanity Studio and Vision](https://github.com/sanity-io/sanity), Sanity.io and contributors | 7.1.0 | MIT |
| [React and React DOM](https://github.com/facebook/react), [styled-components](https://github.com/styled-components/styled-components) | 19.3.1 and 6.7.0 | MIT |

A Studio built through Cloudlake gets a `cloudlake-notices.txt` with the licences of
everything in it. That includes Mattias Wallander's ExifReader 1.0.1 (LGPL-3.0-or-later)
via exif-component, whose wrapper declares MIT, and Vercel's @vercel/stega 1.1.0 (MPL-2.0).
**Review the source requirements before distributing such a build.**
[Supplement sources](licenses/supplements.json) identify collected upstream texts, extra
NOTICE files and credits derived from package metadata.

Sanity and Cloudflare names identify the software and platform involved.
Cloudlake is independent of both companies. All marks belong to their owners.
