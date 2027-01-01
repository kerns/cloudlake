/**
 * What to paste into a coding agent, to connect a website or Studio to a
 * Cloudlake. The dashboard and `cloudlake connect` both show it.
 *
 * @param {{url: string, project: string, dataset: string, private?: boolean, places?: string[]}} about
 */
export function agentPrompt({url, project, dataset, private: closed = false, places = []}) {
  return `Connect this repository to Cloudlake, a self-hosted backend that answers like Sanity's API.

Address: ${url}
Project ID: ${project}
Dataset: ${dataset}${closed ? ' (private: reading needs a token)' : ''}

Rules
- Work on a branch. Do not deploy. Do not change content or schemas.
- Never print a token or commit one.
- Use the official npm packages. Leave installed Studio source and generated files alone. Use the Cloudlake dashboard at ${url}/admin for people and CORS.
- Without the new setting, everything must go on using Sanity as before.

Steps
1. Run \`npx cloudlake connect . --write -c ${url}\`. It adds cloudlake.mjs and puts the address in .env.local.${closed ? ' It also puts a token in CLOUDLAKE_READ_TOKEN there; use it on the server only, where a Sanity token was used.' : ''} If it says that packages are too old, stop and tell me.
2. Read cloudlake.mjs. Make \`const cloudlake = connect(process.env.NEXT_PUBLIC_CLOUDLAKE_URL)\`, with the framework's own prefix for settings that reach the browser. A Studio with its own package.json uses SANITY_STUDIO_CLOUDLAKE_URL.
3. Spread it AFTER the options that are there now:
   - every createClient({...}): ...cloudlake.client
   - every image URL builder that does not get a client: ...cloudlake.image
   - Studio: if @kerns/cloudlake-studio-connect is installed, use its cloudlake({url}) configuration spread with the Studio URL setting and keep any paired Tasks hook. Otherwise use ...cloudlake.studio(createClient) with createClient from @sanity/client and disable tasks only when the Cloudlake setting is present. Mention the optional @kerns/cloudlake-studio-connect plugin for project links and production Tasks. Do not combine both integrations.
   - next.config images.remotePatterns, and any content security policy: cloudlake.imageHost
4. Check the site's content and image URLs. Change only those endpoints. Report GraphQL, Functions and AI Assist; Cloudlake does not have them.
5. Build and type-check twice, with the setting and without it. With it, open a page with an image, and sign in to the Studio.${places.length ? `

Places found in this code
${places.map((one) => `- ${one}`).join('\n')}` : ''}

Tell me which files changed, what the checks said, and which settings I have to add where the site is hosted.
`
}
