/// <reference path="../../chrome-extension/src/chrome.d.ts" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Target } from '../../chrome-extension/src/cdp'
import { applyFetch, onRequestPaused } from '../../chrome-extension/src/guard'
import { live } from '../../chrome-extension/src/state'
import type { TabState } from '../../chrome-extension/src/tabs'

// Keep the real guard and CDP method checks; record only the commands sent to Chrome.
const globals = globalThis as unknown as { chrome?: unknown }
let previousChrome: unknown
let previousLink: typeof live.link
const commands: { target: Target; method: string; params?: Record<string, unknown> }[] = []

beforeEach(() => {
  previousChrome = globals.chrome
  previousLink = live.link
  globals.chrome = {
    debugger: {
      sendCommand: async (target: Target, method: string, params?: Record<string, unknown>) => {
        commands.push({ target, method, params })
        return {}
      },
    },
  }
  live.link = {
    origin: 'https://acme.trina.app', token: 'test-only', linkId: 'test-link',
    user: { name: 'Test', username: 'test' }, team: { name: 'Test' }, teamHosts: ['trina.app'],
  }
  commands.length = 0
})

afterEach(() => {
  if (previousChrome === undefined) delete globals.chrome
  else globals.chrome = previousChrome
  live.link = previousLink
})

function shopTab(scripted = false, busy = 1): TabState {
  return {
    tabId: 42, target: { tabId: 42 }, attached: true, mainFrameId: 'main', host: 'shop.trina.app',
    scripted, rules: { sites: ['shop.trina.app'] }, busy, typed: '', loading: false, forceLeave: false,
    console: [], network: new Map(), children: new Map([['child-session', 'iframe']]), intercepting: false,
    notices: [], waiters: new Set(), readyWaiters: new Set(), pending: new Map(), domReady: true, navs: 0,
  }
}

const requests = [
  { name: 'main-frame Document redirect', frameId: 'main', resourceType: 'Document', method: 'GET' },
  { name: 'iframe Document in the tab session', frameId: 'iframe', resourceType: 'Document', method: 'GET' },
  { name: 'iframe Document in a child target session', frameId: 'iframe', resourceType: 'Document', method: 'GET', sessionId: 'child-session' },
  { name: 'form POST navigation', frameId: 'main', resourceType: 'Document', method: 'POST', postData: 'item=book&quantity=1', hasPostData: true },
]

describe('an allowed shop tab still blocks requests to team addresses', () => {
  for (const scripted of [false, true]) {
    for (const scenario of requests) {
      test(`${scenario.name}, scripted=${scripted}`, async () => {
        const st = shopTab(scripted)
        const target: Target = scenario.sessionId ? { tabId: st.tabId, sessionId: scenario.sessionId } : st.target
        for (const url of ['https://acme.trina.app/chat', 'http://acme.trina.app:8080/', 'https://trina.app/', 'https://a.shop.trina.app:8443/']) {
          commands.length = 0
          await onRequestPaused(st, target, {
            requestId: 'team-request', frameId: scenario.frameId, resourceType: scenario.resourceType,
            request: { url, method: scenario.method, ...('postData' in scenario ? { postData: scenario.postData, hasPostData: scenario.hasPostData } : {}) },
          })
          expect(commands).toEqual([{
            target, method: 'Fetch.failRequest', params: { requestId: 'team-request', errorReason: 'BlockedByClient' },
          }])
        }
        commands.length = 0
        await onRequestPaused(st, target, {
          requestId: 'shop-request', frameId: scenario.frameId, resourceType: scenario.resourceType,
          request: { url: 'https://shop.trina.app/products', method: scenario.method, ...('postData' in scenario ? { postData: scenario.postData, hasPostData: scenario.hasPostData } : {}) },
        })
        expect(commands).toEqual([{
          target, method: 'Fetch.continueRequest', params: { requestId: 'shop-request' },
        }])
      })
    }
  }

  for (const busy of [0, 1]) {
    test(`applyFetch retains all team patterns on the shop, busy=${busy}`, async () => {
      const st = shopTab(false, busy)
      for (const target of [st.target, { tabId: st.tabId, sessionId: 'child-session' }]) {
        commands.length = 0
        await applyFetch(st, target)
        expect(commands).toEqual([
          {
            target, method: 'Fetch.enable', params: {
              patterns: [
                { urlPattern: '*://trina.app/*' }, { urlPattern: '*://trina.app:*' },
                { urlPattern: '*://*.trina.app/*' }, { urlPattern: '*://*.trina.app:*' },
                ...(busy ? [{ urlPattern: '*', resourceType: 'Document' }] : []),
              ],
            },
          },
          { target, method: 'Network.setBlockedURLs', params: { urls: [] } },
        ])
      }
    })
  }
})
