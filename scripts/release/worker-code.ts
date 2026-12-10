// worker.js as deployed for this product (scripts/release/hosting.ts): its office folder is RELEASE_CHANNEL.officeDir.
import { RELEASE_CHANNEL } from '../../shared/src/release-channel'

/** worker.js with DIR set to the channel's office folder (it serves only <dir>/…) */
export function workerCode(src: string, dir: string = RELEASE_CHANNEL.officeDir): string {
  const line = /^const DIR = 'office'$/gm
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(dir) || (src.match(line) ?? []).length !== 1) throw new Error('worker.js: unexpected source or folder')
  return src.replace(line, `const DIR = '${dir}'`)
}

/** The Worker's bindings for `hosting.ts setup [--qcow2-open <tv>,…]`: the bucket, and QCOW2_OPEN (worker.js: team-server
 *  images still served for the control plane although they carry an engine) only when the flag is given; otherwise the
 *  deployed plain-text bindings are kept. Secrets (QCOW2_URL_KEY) are always kept: never sent from here. */
export function workerBindings(bucket: string, argv: string[]): { bindings: Record<string, string>[]; keep_bindings: string[] } {
  const i = argv.indexOf('--qcow2-open')
  const bindings: Record<string, string>[] = [{ type: 'r2_bucket', name: 'BUCKET', bucket_name: bucket }]
  if (i < 0) return { bindings, keep_bindings: ['plain_text', 'secret_text'] }
  const raw = argv[i + 1]
  if (raw === undefined) throw new Error('--qcow2-open needs a value: template versions joined with commas, or "" for none')
  const list = raw.split(',').map((v) => v.trim()).filter(Boolean)
  for (const v of list) if (!/^[0-9A-Za-z][0-9A-Za-z.+-]{0,80}$/.test(v)) throw new Error(`--qcow2-open: ${v} is not a template version`)
  bindings.push({ type: 'plain_text', name: 'QCOW2_OPEN', text: list.join(',') })
  return { bindings, keep_bindings: ['secret_text'] }
}
