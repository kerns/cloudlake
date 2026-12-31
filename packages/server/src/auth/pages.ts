// The few pages people see on this server itself.
import {type Env, PRODUCT} from '../env'
import {markOf} from '../mark'

export const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

interface PageOptions {
  status?: number
  /** Another address a form here may lead to. */
  next?: string
}

/** The page runs no script, and may only post to itself and `next`. */
export const page = (title: string, body: string, {status = 200, next = ''}: PageOptions = {}): Response =>
  html(
    `<title>${escape(title)} | ${PRODUCT}</title><link rel="stylesheet" href="/ui/server.css"></head><body><main>${body}</main></body>`,
    [`form-action 'self' ${next}`.trim()], status,
  )

/** `sign`: whose sign the tab has. */
function html(rest: string, more: string[], status = 200, sign: string = PRODUCT): Response {
  const csp = ["default-src 'none'", "style-src 'self'", "font-src 'self'", "img-src 'self' data:", "base-uri 'none'", "frame-ancestors 'none'", ...more].join('; ')
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no"><meta name="chrome" content="nointentdetection"><link rel="icon" href="data:image/svg+xml,${encodeURIComponent(markOf(sign))}">
${rest}</html>`,
    // `no-referrer` would make the browser hide where the form came from.
    {status, headers: {...PRIVATE, 'referrer-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin', 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp}},
  )
}

export const PRIVATE = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
}

/** Whose content this is, as at the top of the dashboard. */
export const mark = (name: string, id = name) => `<p class="name">${markOf(id)}${escape(name)}</p>`

const alert = (message?: string) => (message ? `<p class="problem" role="alert">${escape(message)}</p>` : '')

export interface LoginFields {
  origin: string
  projectId: string
  type: string
}

const hiddenOf = (fields: LoginFields) => Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${name}" value="${escape(value)}">`).join('')

/** For somebody this browser knows. It says where they go, as that website can then act for them. */
export function continuePage(project: string, fields: LoginFields, {name, email}: {name: string; email: string}) {
  const {origin, host} = new URL(fields.origin)
  return page(
    'Sign in',
    `${mark(project, fields.projectId)}<h1>Continue as ${escape(name)}</h1><p>This signs ${escape(email)} in to <strong>${escape(host)}</strong>.</p>
<form method="post" action="login">${hiddenOf(fields)}<input type="hidden" name="continue" value="1">
<button class="button" autofocus>Continue</button></form>
<p><a href="login?${escape(String(new URLSearchParams({...fields, other: '1'})))}">Use another account</a></p>`,
    {next: origin},
  )
}

export function loginPage(project: string, fields: LoginFields, email = '', message?: string, status = 200) {
  return page(
    'Sign in',
    `${mark(project, fields.projectId)}<h1>Sign in</h1>${alert(message)}
<form method="post" action="login">${hiddenOf(fields)}
<label>Email<input name="email" type="email" autocomplete="username" required${email ? '' : ' autofocus'} value="${escape(email)}"></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required${email ? ' autofocus' : ''}></label>
<button class="button">Sign in</button></form>
<details><summary>Forgot your password?</summary><p>Ask another admin for a link to set a new one. If you are the only admin, run this command:</p><pre>npx cloudlake people reset</pre></details>`,
    {status, next: new URL(fields.origin).origin},
  )
}

export function setupPage(values: Record<string, string> = {}, message?: string, status = 200) {
  const value = (name: string) => escape(values[name] ?? '')
  return page(
    'Set up',
    `${mark(PRODUCT)}<h1>Create the first admin</h1>
<p>This page works once. The setup code is the Worker’s <code>SETUP_CODE</code> secret.</p>${alert(message)}
<form method="post" action="setup">
<label>Setup code<input name="code" type="password" autocomplete="off" required autofocus></label>
<label>Name<input name="name" autocomplete="name" required value="${value('name')}"></label>
<label>Email<input name="email" type="email" autocomplete="username" required value="${value('email')}"></label>
<label>Password<input name="password" type="password" autocomplete="new-password" minlength="12" required><span class="hint">At least 12 characters</span></label>
<label>Studio URL<input name="studio" type="url" value="${value('studio') || 'http://localhost:3333'}"><span class="hint">We add this URL as a CORS origin and allow credentials</span></label>
<button class="button">Create admin</button></form>`,
    {status},
  )
}

/** Everything here is filled in by the dashboard, see dashboard/. */
export const dashboardPage = (project: string, {REGION = '', CLOUDLAKE_VERSION = ''}: Pick<Env, 'REGION' | 'CLOUDLAKE_VERSION'> = {}) =>
  html(
    `<link rel="license" href="/ui/dashboard/LICENSES.md"><title>Dashboard | ${PRODUCT}</title><link rel="stylesheet" href="/ui/dashboard/app.css"><script type="module" src="/ui/dashboard/app.js"></script></head>
<body><div id="root" data-project="${escape(project)}" data-region="${escape(REGION)}" data-version="${escape(CLOUDLAKE_VERSION)}"><p class="late">The dashboard did not load. <a href="/admin">Try again</a></p></div><noscript>This page needs JavaScript.</noscript></body>`,
    ["script-src 'self'", "connect-src 'self'", "form-action 'self'"], 200, project,
  )

/** For a mistake a person sees in the browser, not a program. */
export const problemPage = (message: string, status: number) =>
  page('Sign-in blocked', `${mark(PRODUCT)}<h1>Sign-in blocked</h1><p class="problem">${escape(message)}</p><a class="button" href="/admin">Open the dashboard</a>`, {status})
