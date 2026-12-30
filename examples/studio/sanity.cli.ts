import {defineCliConfig} from 'sanity/cli'
import {cloudlakeTasks} from '@cloudlake/studio/vite'

const url = process.env.SANITY_STUDIO_CLOUDLAKE_URL

export default defineCliConfig({
  api: {
    projectId: url && new URL(url).hostname.split('.')[0],
    dataset: process.env.SANITY_STUDIO_DATASET || 'production',
  },
  deployment: {autoUpdates: false},
  vite: {
    // The local file: plugin and Studio must share the same client error classes.
    resolve: {dedupe: ['@sanity/client']},
    plugins: [cloudlakeTasks(url)],
    build: {license: {fileName: 'cloudlake-licenses.json'}},
  },
})
