import assert from 'node:assert/strict'
import { setup } from './network-fixture.js'
import type { Delivery } from '../src/server/community/mail.js'
import type { Support } from '../src/server/community/support.js'

export const password = 'correct horse maple racing'
export async function accountFixture(
  database = ':memory:',
  ownerRegistration?: { name: string; email: string },
  support?: Support,
) {
  let now = Date.now()
  const inbox = new Map<string, string>()
  const delivery: Delivery = {
    kind: 'local',
    send: async (to, _subject, text) => {
      inbox.set(to, text.match(/\b(?:\d{6}|\d{8})\b/)?.[0] ?? '')
    },
  }
  const { host, join, base } = await setup({
    community: { database, delivery, ownerRegistration, support, now: () => now },
  })
  const call = async (route: string, body?: object, cookie = '', extra: Record<string, string> = {}) => {
    const response = await fetch(
      base + '/api/' + (route.startsWith('community/') ? '' : 'account/') + route,
      {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(body ? { 'Content-Type': 'application/json', 'X-Beezers': 'account', Origin: base } : {}),
          cookie,
          ...extra,
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    )
    const data = await response.json()
    const key = response.headers.get('set-cookie') ?? ''
    return { data, status: response.status, cookie: key.split(';')[0], key }
  }
  const register = async (name: string) => {
    const email = name.toLowerCase() + '@beezers.test'
    const request = await call('register', { name, email, password })
    assert.equal(request.status, 200, JSON.stringify(request.data))
    const code = inbox.get(email)
    assert.match(code ?? '', /^\d{8}$/)
    const result = await call('verify', { challenge: request.data.challenge, code })
    assert.equal(result.status, 200)
    assert.equal(result.data.player.name, name)
    assert(!result.data.token)
    return result.cookie
  }
  const advance = (ms: number) => {
    now += ms
  }
  return { host, base, join, call, inbox, register, advance }
}
