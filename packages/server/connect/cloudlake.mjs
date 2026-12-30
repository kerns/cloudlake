/*!
MIT License

Copyright (c) 2026 the Cloudlake authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
/**
 * One setting decides where a website or Studio gets its content: the address
 * of a Cloudlake server, or nothing for Sanity. Copy this file into your project.
 *
 *   const cloudlake = connect(process.env.NEXT_PUBLIC_CLOUDLAKE_URL)
 *
 *   createClient({projectId, dataset, apiVersion, ...cloudlake.client})     website
 *   createImageUrlBuilder({projectId, dataset, ...cloudlake.image})         image addresses
 *   images: {remotePatterns: [{protocol: 'https', hostname: cloudlake.imageHost}]}   next.config
 *   defineConfig({projectId, dataset, ...cloudlake.studio(createClient)})   Studio
 *
 * Next.js: a setting the browser needs starts with NEXT_PUBLIC_, in a Studio
 * with SANITY_STUDIO_.
 *
 * @param {string | undefined} url https://<name>.<account>.workers.dev, or an address of your own
 * @returns {{
 *   url: string, imageHost: string,
 *   client: {projectId?: string, apiHost?: string, useProjectHostname?: boolean, useCdn?: boolean},
 *   image: {projectId?: string, baseUrl?: string},
 *   studio: (createClient: (options: any) => any) => {projectId?: string, apiHost?: string, unstable_clientFactory?: (options: any) => any},
 * }}
 */
export function connect(url) {
  if (!url) return {url: 'https://cdn.sanity.io', imageHost: 'cdn.sanity.io', client: {}, image: {}, studio: () => ({})}
  const {origin, hostname} = new URL(url)
  const [projectId, ...rest] = hostname.split('.')
  const client = {projectId, apiHost: origin, useProjectHostname: false, useCdn: false}
  return {
    url: origin,
    imageHost: hostname,
    client,
    image: {projectId, baseUrl: origin},
    // Studio prefixes the auth host with the project ID. The image builder
    // uses the client's host verbatim, so give the client the complete origin.
    studio: (createClient) => ({
      projectId,
      apiHost: origin.replace(hostname, rest.join('.')),
      unstable_clientFactory: (options) => createClient({...options, apiHost: origin, useProjectHostname: false, useCdn: false}),
    }),
  }
}
