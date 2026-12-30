// A second project on the local server, written straight into its database:
// the API has no way to make one yet.
import {spawnSync} from 'node:child_process'
import {createHash, randomBytes} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {project, root} from './api.mjs'

const wrangler = join(root, 'node_modules/.bin/wrangler')

export function sql(statements) {
  const deployed = Boolean(process.env.API_URL)
  const where = deployed ? [project, '--remote'] : ['DB', '--local', '--persist-to', join(root, '.cloudlake/state')]
  const done = spawnSync(wrangler, ['d1', 'execute', ...where, '--yes', '--json', '--command', statements], {
    // Away from wrangler.jsonc, where a deployed database would be looked up.
    cwd: deployed ? tmpdir() : join(root, 'packages/server'), encoding: 'utf8', env: {...process.env, CI: '1', WRANGLER_HIDE_BANNER: 'true'},
  })
  if (done.status !== 0) throw new Error(done.stdout + done.stderr)
  return done.stdout
}

export function secondProject() {
  const id = `other-${randomBytes(4).toString('hex')}`
  const token = `clt_${randomBytes(32).toString('base64url')}`
  const hash = createHash('sha256').update(token).digest('hex')
  const now = new Date().toISOString()
  sql(`
    INSERT INTO projects VALUES ('${id}', 'Other', '${now}', '${now}');
    INSERT INTO datasets (project_id, name, acl_mode, object, created_at, created_by) VALUES ('${id}', 'production', 'public', '${id}-ds', '${now}', 'test');
    INSERT INTO tokens VALUES ('t-${id}', '${id}', 'other', '${hash}', 'administrator', '${now}', 'test');`)
  return {
    id,
    token,
    drop: () => sql(`DELETE FROM tokens WHERE project_id = '${id}'; DELETE FROM datasets WHERE project_id = '${id}'; DELETE FROM projects WHERE id = '${id}';`),
  }
}
