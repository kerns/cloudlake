import {ai} from '@kerns/cloudlake-studio-ai'
import {cloudlake} from '@kerns/cloudlake-studio-connect'
import {visionTool} from '@sanity/vision'
import {defineConfig} from 'sanity'
import {media} from 'sanity-plugin-media'
import {defineDocuments, defineLocations, presentationTool} from 'sanity/presentation'
import {structureTool} from 'sanity/structure'
import {schemaTypes} from './schema'
import {structure} from './structure'

const url = process.env.SANITY_STUDIO_CLOUDLAKE_URL
const dataset = process.env.SANITY_STUDIO_DATASET || 'production'

/** The website to show with drafts in it: the example, or yours. */
const site = process.env.SANITY_STUDIO_PREVIEW_URL

/** Where a document is on the website, and the list it is in. */
const at = (title: string, folder: string, list?: {title: string; href: string}) => defineLocations({
  select: {title, slug: 'slug.current'},
  resolve: (one) => ({
    locations: [
      ...(one?.slug ? [{title: one.title || 'Untitled', href: one.slug === 'home' && folder === '/' ? '/' : folder + encodeURIComponent(one.slug)}] : []),
      ...(list ? [list] : []),
    ],
  }),
})

const preview = (url: string) =>
  presentationTool({
    title: 'Preview',
    previewUrl: {initial: url, previewMode: {enable: '/preview/enable', disable: '/preview/disable'}},
    allowOrigins: [url],
    resolve: {
      // Which document a page is about, and the other way round.
      mainDocuments: defineDocuments([
        {route: '/', filter: '_type == "page" && slug.current == "home"'},
        {route: '/notes/:slug', filter: '_type == "post" && slug.current == $slug'},
        {route: '/lakes/:slug', filter: '_type == "lake" && slug.current == $slug'},
        {route: '/:slug', filter: '_type == "page" && slug.current == $slug'},
      ]),
      locations: {
        post: at('title', '/notes/', {title: 'All notes', href: '/notes'}),
        lake: at('name', '/lakes/', {title: 'All lakes', href: '/lakes'}),
        page: at('title', '/'),
        settings: {message: 'This is on every page', tone: 'positive', locations: [{title: 'Start page', href: '/'}]},
      },
    },
  })

export default defineConfig({
  name: 'default',
  title: 'Content',
  dataset,
  projectId: '',
  ...cloudlake({url, tasks: true}),
  plugins: [
    structureTool({structure}), ...(site ? [preview(site)] : []), media(), ai(),
    // Its AI buttons would need Sanity's own service.
    visionTool({defaultDataset: dataset, defaultApiVersion: '2025-02-19', ai: false}),
  ],
  schema: {
    types: schemaTypes,
    // There is one, and nobody makes a second.
    templates: (all) => all.filter(({schemaType}) => schemaType !== 'settings'),
  },
  document: {
    actions: (all, {schemaType}) => (schemaType === 'settings' ? all.filter(({action}) => action !== 'duplicate' && action !== 'delete' && action !== 'unpublish') : all),
  },
})

