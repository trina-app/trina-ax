// An office or home-network address with no site name (http://192.168.0.1, localhost, a one-word name) is not "not
// plain" for that alone: plainOfficeAddress lets the office card ask for it, so the person is not told it has a long or
// random-looking part it does not have (QA, the /browser-ask page for http://192.168.0.1). Every other limit stays.
import { expect, test } from 'bun:test'
import { plainBrowserAddress, plainOfficeAddress } from '../../server/src/tools/url-gate'

const RANDOM = 'x9Fq2LmZ8kP3rT7wV1yB4nC6'

test('an office address with no site name and nothing else is plain for the office card', () => {
  for (const u of ['http://192.168.0.1', 'http://192.168.0.1/admin/status', 'http://10.0.0.5:8080/', 'http://localhost:3000', 'http://intranet/wiki']) {
    expect(plainBrowserAddress(u)).toBe(false)
    expect(plainOfficeAddress(u)).toBe(true)
  }
})

test('an office address that could carry data out still is not plain', () => {
  for (const u of [`http://10.0.0.5/?d=${RANDOM.repeat(2)}`, `http://192.168.0.1/#${RANDOM.repeat(2)}`, `http://192.168.0.1/${RANDOM}`, 'http://user:pw@192.168.0.1/']) {
    expect(plainOfficeAddress(u)).toBe(false)
  }
})

test('only for a host known from its text to be inside the network; a site keeps plainBrowserAddress', () => {
  expect(plainOfficeAddress('http://8.8.8.8/')).toBe(false)
  expect(plainOfficeAddress('https://example.com/')).toBe(false)
  expect(plainOfficeAddress('http://router.local/')).toBe(false)
  expect(plainBrowserAddress('http://router.local/')).toBe(true)
})
