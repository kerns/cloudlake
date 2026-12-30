// Who else is here: JSON-RPC over a hibernating WebSocket, as
// @sanity/bifur-client speaks it.
import {send} from './dataset'
import type {Identity} from './directory'

export interface PresenceSeat {
  kind: 'presence'
  project: string
  /** None until the socket has sent a valid credential. */
  user: string | null
  hash: string | null
  until: number | null
  subscriptions: string[]
  session: string | null
}

const TAG = 'presence'
// Cloudflare drops a WebSocket that is silent for 100 seconds.
export const HEARTBEAT_MS = 45_000
const MAX_MESSAGE = 32_768
const MAX_SUBSCRIPTIONS = 20

interface Rpc {
  id?: string | number
  method?: string
  params?: Record<string, any>
}

const seats = (ctx: DurableObjectState) =>
  ctx.getWebSockets(TAG).map((socket) => [socket, socket.deserializeAttachment() as PresenceSeat] as const)

const current = (seat: PresenceSeat) => seat.user !== null && (seat.until === null || seat.until > Date.now())

function broadcast(ctx: DurableObjectState, event: Record<string, unknown>) {
  for (const [socket, seat] of seats(ctx)) {
    if (!current(seat)) continue
    for (const subscription of seat.subscriptions) {
      send(socket, JSON.stringify({
        jsonrpc: '2.0', method: 'presence_subscription', params: {subscription, result: event},
      }))
    }
  }
}

const left = (user: string, session: string) => ({type: 'disconnect', i: user, m: {session}})

export const presence = {
  open(ctx: DurableObjectState, socket: WebSocket, seat: PresenceSeat) {
    ctx.acceptWebSocket(socket, [TAG])
    socket.serializeAttachment(seat)
  },

  async message(
    ctx: DurableObjectState,
    socket: WebSocket,
    seat: PresenceSeat,
    text: string,
    who: (credential: string) => Promise<Identity | null>,
  ) {
    let call: Rpc
    try {
      if (text.length > MAX_MESSAGE) throw new Error('too long')
      call = JSON.parse(text)
      if (typeof call?.method !== 'string') throw new Error('no method')
    } catch {
      return socket.close(4000, 'Bad request')
    }
    const params = call.params ?? {}
    const reply = (result: unknown) => {
      if (call.id !== undefined) send(socket, JSON.stringify({jsonrpc: '2.0', id: call.id, result}))
    }
    const fail = (code: number, message: string) =>
      send(socket, JSON.stringify({jsonrpc: '2.0', id: call.id ?? null, error: {code, message}}))

    if (call.method === 'authorization') {
      const credential = /^Bearer\s+(\S+)$/i.exec(String(params.authorization ?? ''))?.[1]
      const identity = credential && (await who(credential))
      if (!identity || !identity.role) {
        fail(4001, 'Unauthorized')
        return socket.close(4001, 'Unauthorized')
      }
      // Read again: the seat may have changed while D1 answered.
      seat = {
        ...(socket.deserializeAttachment() as PresenceSeat),
        user: identity.id, hash: identity.hash, until: identity.expiresAt,
      }
      socket.serializeAttachment(seat)
      return reply(true)
    }
    if (!current(seat)) {
      fail(4001, 'Unauthorized')
      if (seat.user) socket.close(4001, 'Unauthorized')
      return
    }
    const user = seat.user!
    switch (call.method) {
      case 'presence_subscribe': {
        if (seat.subscriptions.length >= MAX_SUBSCRIPTIONS) return fail(-32029, 'Too many subscriptions')
        const id = crypto.randomUUID()
        socket.serializeAttachment({...seat, subscriptions: [...seat.subscriptions, id]})
        return reply(id)
      }
      case 'presence_unsubscribe': {
        const id = params.subscriptionId ?? params.subscription
        socket.serializeAttachment({...seat, subscriptions: seat.subscriptions.filter((one) => one !== id)})
        return reply(true)
      }
      case 'presence_announce': {
        const {sessionId, locations} = params.data ?? {}
        if (typeof sessionId !== 'string' || sessionId.length > 200) return fail(-32602, 'Invalid params')
        if (seat.session !== sessionId) socket.serializeAttachment({...seat, session: sessionId})
        reply(true)
        return broadcast(ctx, {type: 'state', i: user, m: {sessionId, locations: locations ?? []}})
      }
      case 'presence_rollcall':
        reply(true)
        return broadcast(ctx, {type: 'rollCall', i: user, session: params.session})
      case 'presence_disconnect': {
        reply(true)
        const session = String(params.session ?? seat.session ?? '')
        if (seat.session === session) socket.serializeAttachment({...seat, session: null})
        return broadcast(ctx, left(user, session))
      }
      default:
        return fail(-32601, 'Method not found')
    }
  },

  /** A socket is gone: tells the others, as the browser may not have. */
  left(ctx: DurableObjectState, _socket: WebSocket, seat: PresenceSeat) {
    if (seat.user && seat.session) broadcast(ctx, left(seat.user, seat.session))
  },

  /** Closes the sockets of a credential that no longer counts. */
  revoke(ctx: DurableObjectState, hash: string) {
    for (const [socket, seat] of seats(ctx)) if (seat.hash === hash) socket.close(4001, 'Unauthorized')
  },

  /** Keeps the sockets open; says whether there are any. */
  heartbeat(ctx: DurableObjectState): boolean {
    const open = seats(ctx)
    for (const [socket, seat] of open) {
      if (seat.user && !current(seat)) socket.close(4001, 'Unauthorized')
      else send(socket, '♥')
    }
    return open.length > 0
  },
}

