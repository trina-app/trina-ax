import { expect, test } from 'bun:test'
import dns from 'node:dns/promises'
import { isPrivateHost, setHostLookupForTests } from '../../server/src/realtime/private-net'

test('a synchronous DNS refusal cannot leave a later unhandled timeout, and asks (fails closed)', async () => {
  const original = dns.lookup
  // the real lookup path (the test harness, when a file before this one loaded it, answers made-up names as public)
  const harness = setHostLookupForTests(null)
  dns.lookup = (() => { throw new Error('synthetic resolver refusal') }) as typeof dns.lookup
  try {
    // a name this server cannot look up may be one only the office's DNS knows: the office-network card asks
    expect(await isPrivateHost('public.example.org')).toBe(true)
    // The old implementation returned false but left a rejecting timeout outside its Promise.race.
    await Bun.sleep(1600)
  } finally {
    dns.lookup = original
    setHostLookupForTests(harness)
  }
})
