#!/usr/bin/env node
// cloudlake: the command line. This file loads nothing that needs a recent
// Node.js before it has looked at the version.
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 19)) {
  console.error(`Cloudlake needs Node.js 22.19 or newer; this is ${process.versions.node}. Get it at https://nodejs.org`)
  process.exit(1)
}
process.stdout.on('error', (error) => process.exit(error.code === 'EPIPE' ? 0 : 1))
const {main} = await import('../src/main.mjs')
await main(process.argv.slice(2))
