import {crc32, deflateSync} from 'node:zlib'

/** A PNG whose pixels `colour(x, y)` gives: `[r, g, b]` or `[r, g, b, a]`. */
export function png(width, height, colour) {
  const channels = colour(0, 0).length
  const raw = Buffer.alloc((width * channels + 1) * height)
  for (let y = 0, at = 0; y < height; y++) {
    raw[at++] = 0
    for (let x = 0; x < width; x++) for (const value of colour(x, y)) raw[at++] = value
  }
  const chunk = (name, body) => {
    const named = Buffer.concat([Buffer.from(name), body])
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(body.length)
    crc.writeUInt32BE(crc32(named))
    return Buffer.concat([length, named, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, channels === 4 ? 6 : 2], 8)
  return new Uint8Array(Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]))
}
