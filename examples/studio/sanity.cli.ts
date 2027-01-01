import {defineCliConfig} from 'sanity/cli'
import {cloudlakeTasks} from '@kerns/cloudlake-studio-connect/vite'

const url = process.env.SANITY_STUDIO_CLOUDLAKE_URL

export default defineCliConfig({
  api: {
    projectId: url && new URL(url).hostname.split('.')[0],
    dataset: process.env.SANITY_STUDIO_DATASET || 'production',
  },
  deployment: {autoUpdates: false},
  vite: {
    // The plugins come from this checkout, outside this folder: they share the packages installed here.
    resolve: {dedupe: ['@sanity/client', '@sanity/icons', '@sanity/ui', 'react', 'sanity']},
    plugins: [cloudlakeTasks(url)],
    build: {license: {fileName: 'cloudlake-licenses.json'}},
  },
})
