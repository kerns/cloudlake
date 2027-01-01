import {defineCliConfig} from 'sanity/cli'
import {cloudlakeTasks} from '@kerns/cloudlake-studio-connect/vite'

const url = process.env.SANITY_STUDIO_CLOUDLAKE_URL

export default defineCliConfig({
  api: {projectId: url && new URL(url).hostname.split('.')[0], dataset: 'production'},
  deployment: {autoUpdates: false},
  vite: {
    plugins: [cloudlakeTasks(url)],
    build: {license: {fileName: 'cloudlake-licenses.json'}},
  },
})
