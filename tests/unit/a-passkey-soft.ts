// A software passkey authenticator for the server's WebAuthn tests (server/src/auth/passkeys.ts): it answers the options
// of navigator.credentials.create and .get as a browser and a platform authenticator would, in the JSON form
// (PublicKeyCredential.toJSON()), with attestation "none", ES256 (P-256) keys and a sign counter. Every part can be
// bent for the attack cases: the origin in clientDataJSON, the rp id hashed into authenticatorData, the UV flag, the
// counter, the user handle.
import crypto from 'node:crypto'

/** the minimal CBOR (RFC 8949) WebAuthn needs: integers, byte and text strings, maps */
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number): Buffer => {
    if (n < 24) return Buffer.from([(major << 5) | n])
    if (n < 0x100) return Buffer.from([(major << 5) | 24, n])
    if (n < 0x10000) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b }
    const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b
  }
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v)
  if (typeof v === 'string') { const s = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, s.length), s]) }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)])
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])])
  throw new Error('cbor: unsupported value')
}

const sha256 = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest()
const b64u = (b: Buffer) => b.toString('base64url')

export interface SoftCredential { id: Buffer; key: crypto.KeyObject; rpId: string; userHandle: string; counter: number }

/** Bends of an answer (the attack cases). */
export interface Bend {
  /** the origin written into clientDataJSON (the page's by default) */
  origin?: string
  /** the rp id hashed into authenticatorData (the options' by default) */
  rpId?: string
  /** the user-verified flag (on by default) */
  uv?: boolean
  /** the counter this answer carries (one more than the last by default) */
  counter?: number
  /** the clientDataJSON challenge (the options' by default) */
  challenge?: string
  /** the user handle in an assertion (the credential's by default) */
  userHandle?: string
  /** the clientDataJSON type */
  type?: string
}

export class SoftAuthenticator {
  readonly credentials: SoftCredential[] = []
  constructor(readonly aaguid = Buffer.alloc(16)) {}

  private authData(rpId: string, o: { uv: boolean; counter: number; attested?: Buffer }): Buffer {
    const flags = 0x01 | (o.uv ? 0x04 : 0) | (o.attested ? 0x40 : 0)
    const count = Buffer.alloc(4); count.writeUInt32BE(o.counter >>> 0, 0)
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), count, o.attested ?? Buffer.alloc(0)])
  }

  /** navigator.credentials.create(options) answered on `pageOrigin` (with `reuse`: that credential's id again, as a
   * cloned or misbehaving authenticator would) */
  create(options: any, pageOrigin: string, bend: Bend = {}, reuse?: SoftCredential): { json: any; credential: SoftCredential } {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string }
    const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]))
    const id = reuse ? reuse.id : crypto.randomBytes(32)
    const idLen = Buffer.alloc(2); idLen.writeUInt16BE(id.length, 0)
    const rpId = bend.rpId ?? options.rp.id
    const credential: SoftCredential = { id, key: privateKey, rpId: options.rp.id, userHandle: options.user.id, counter: bend.counter ?? 0 }
    const authData = this.authData(rpId, { uv: bend.uv ?? true, counter: credential.counter, attested: Buffer.concat([this.aaguid, idLen, id, cose]) })
    const clientData = Buffer.from(JSON.stringify({ type: bend.type ?? 'webauthn.create', challenge: bend.challenge ?? options.challenge, origin: bend.origin ?? pageOrigin, crossOrigin: false }))
    const attestationObject = cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))
    this.credentials.push(credential)
    return {
      credential,
      json: { id: b64u(id), rawId: b64u(id), type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform', response: { clientDataJSON: b64u(clientData), attestationObject: b64u(attestationObject), transports: ['internal', 'hybrid'] } },
    }
  }

  /** navigator.credentials.get(options) answered on `pageOrigin` with the first allowed credential this authenticator holds
   * (or `use`) */
  get(options: any, pageOrigin: string, bend: Bend = {}, use?: SoftCredential): any {
    const allowed = new Set((options.allowCredentials ?? []).map((c: { id: string }) => c.id))
    const cred = use ?? this.credentials.find((c) => allowed.has(b64u(c.id)))
    if (!cred) throw new Error('no credential for these options')
    cred.counter = bend.counter ?? cred.counter + 1
    const authData = this.authData(bend.rpId ?? options.rpId, { uv: bend.uv ?? true, counter: cred.counter })
    const clientData = Buffer.from(JSON.stringify({ type: bend.type ?? 'webauthn.get', challenge: bend.challenge ?? options.challenge, origin: bend.origin ?? pageOrigin, crossOrigin: false }))
    const signature = crypto.sign('sha256', Buffer.concat([authData, sha256(clientData)]), cred.key)
    return {
      id: b64u(cred.id), rawId: b64u(cred.id), type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform',
      response: { clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(signature), userHandle: bend.userHandle ?? cred.userHandle },
    }
  }
}
