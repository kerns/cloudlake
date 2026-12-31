import {defineConfig} from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/{unit,api}/**/*.test.{ts,mjs}'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Only scripts/newest.mjs asks for a second try: nobody watches it.
    retry: Number(process.env.RETRIES ?? 0),
    // They share one server.
    fileParallelism: false,
  },
})
