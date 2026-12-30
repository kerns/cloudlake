import {defineConfig} from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/{unit,api}/**/*.test.{ts,mjs}'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // They share one server.
    fileParallelism: false,
  },
})
