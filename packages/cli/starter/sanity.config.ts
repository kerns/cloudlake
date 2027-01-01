import {cloudlake} from '@kerns/cloudlake-studio-connect'
import {defineConfig} from 'sanity'
import {structureTool} from 'sanity/structure'
import {schemaTypes} from './schema'

// The address is in .env
const url = process.env.SANITY_STUDIO_CLOUDLAKE_URL

export default defineConfig({
  title: 'Content',
  dataset: 'production',
  projectId: '',
  ...cloudlake({url, tasks: true}),
  plugins: [structureTool()],
  schema: {types: schemaTypes},
})
