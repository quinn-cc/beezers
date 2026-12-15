import assert from 'node:assert/strict'
import type { APIRequestContext, Browser, Page } from 'playwright'

// exercise the website API with the separate sessions of a group owner, a
// match host and a native player. No group operations go through the game.
export async function sharedAdminRoom(
  browser: Browser,
  hostPage: Page,
  url: string,
  pin: () => string,
  nativePassword: string,
) {
  const groupOwner = await browser.newContext()
  const member = await browser.newContext()
  async function post(web: APIRequestContext, path: string, data: object) {
    const response = await web.post(url + '/api/' + path, {
      headers: { Origin: url, 'X-Beezers': 'account' },
      data,
    })
    const result = await response.json()
    assert.ok(response.ok(), path + ' failed: ' + (result.error ?? response.status()))
    return result
  }
  async function register(web: APIRequestContext, name: string) {
    const data = await post(web, 'account/register', {
      name,
      email: name.toLowerCase() + '@example.test',
      password: 'verified group test for ' + name,
    })
    const result = await post(web, 'account/verify', { challenge: data.challenge, code: pin() })
    assert.equal(result.player.name, name)
  }
  const owner = groupOwner.request
  const host = hostPage.request
  await register(owner, 'Cedar')
  await register(host, 'River')
  await post(member.request, 'account/login', { login: 'raven', password: nativePassword })
  const path = 'community/groups'
  const [{ id: group }] = await post(owner, path, { action: 'create', name: 'Race stewards', role: 'admin' })
  await post(owner, path, { action: 'invite', group, name: 'raven', link: 'member' })
  await post(owner, path, { action: 'invite', group, name: 'River', link: 'operator' })
  await post(member.request, path, { action: 'answer', group, link: 'member', accept: true })
  const [grant] = await post(host, path, { action: 'answer', group, link: 'operator', accept: true })
  assert.equal(grant.enabled, false)
  await post(host, path, { action: 'use', group, enabled: true, restrict: true })
  await member.close()
  return async () => {
    await post(owner, path, { action: 'remove', group, name: 'raven', link: 'member' })
    await groupOwner.close()
  }
}
