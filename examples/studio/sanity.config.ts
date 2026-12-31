import {ai} from '@cloudlake/ai'
import {cloudlake} from '@cloudlake/studio'
import {visionTool} from '@sanity/vision'
import {defineConfig} from 'sanity'
import {media} from 'sanity-plugin-media'
import {defineDocuments, defineLocations, presentationTool} from 'sanity/presentation'
import {structureTool} from 'sanity/structure'
import {schemaTypes} from './schema'

const url = process.env.SANITY_STUDIO_CLOUDLAKE_URL
const dataset = process.env.SANITY_STUDIO_DATASET || 'production'

/** The website to show with drafts in it: the example, or yours. */
const site = process.env.SANITY_STUDIO_PREVIEW_URL

const preview = (url: string) =>
  presentationTool({
    title: 'Preview',
    previewUrl: {initial: url, previewMode: {enable: '/preview/enable', disable: '/preview/disable'}},
    allowOrigins: [url],
    resolve: {
      // Which document a page is about, and the other way round.
      mainDocuments: defineDocuments([{route: '/notes/:slug', filter: '_type == "post" && slug.current == $slug'}]),
      locations: {
        post: defineLocations({
          select: {title: 'title', slug: 'slug.current'},
          resolve: (post) => ({
            locations: [
              ...(post?.slug ? [{title: post.title || 'Untitled', href: `/notes/${encodeURIComponent(post.slug)}`}] : []),
              {title: 'All notes', href: '/'},
            ],
          }),
        }),
      },
    },
  })

export default defineConfig({
  name: 'default',
  title: 'Demo',
  dataset,
  projectId: '',
  ...cloudlake({url, tasks: process.env.NODE_ENV === 'production' && process.env.SANITY_STUDIO_TASKS !== 'off'}),
  plugins: [
    structureTool(), ...(site ? [preview(site)] : []), media(), ai(),
    // Its AI buttons would need Sanity's own service.
    visionTool({defaultDataset: dataset, defaultApiVersion: '2025-02-19', ai: false}),
  ],
  schema: {types: schemaTypes},
})

