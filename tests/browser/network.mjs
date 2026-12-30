import {createServer} from 'node:http'
import {connect} from 'node:net'

/**
 * A network cable for one browser session: a forwarding proxy that can be
 * unplugged. Chromium's own offline switch leaves open streams running, so it
 * would not test a dropped connection.
 */
export async function cable() {
  const open = new Set()
  let plugged = true
  const server = createServer((_, answer) => answer.writeHead(501).end())
  server.on('connect', (request, near, head) => {
    if (!plugged) return near.destroy()
    const [, name, port] = /^\[?(.*?)\]?:(\d+)$/.exec(request.url)
    const far = connect(Number(port), /(^|\.)localhost$/.test(name) ? '127.0.0.1' : name, () => {
      near.write('HTTP/1.1 200 OK\r\n\r\n')
      far.write(head)
      near.pipe(far).pipe(near)
    })
    for (const socket of [near, far]) {
      open.add(socket)
      socket.on('error', () => {})
      socket.on('close', () => {
        open.delete(socket)
        near.destroy()
        far.destroy()
      })
    }
  })
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
  return {
    proxy: {server: `http://127.0.0.1:${server.address().port}`},
    get connections() {
      return open.size / 2
    },
    unplug() {
      plugged = false
      for (const socket of open) socket.destroy()
    },
    plug() {
      plugged = true
    },
    close() {
      this.unplug()
      server.close()
    },
  }
}
