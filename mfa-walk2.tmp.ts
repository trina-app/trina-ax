import { listEndpoints } from './shared/src/api'
import fs from 'node:fs'
import path from 'node:path'
const root = path.resolve('web/src')
const used = new Map<string, Set<string>>()
const parent = new Map<string, string>()
const seen = new Set<string>()
const resolve = (from: string, spec: string) => {
  const b = path.resolve(path.dirname(from), spec)
  for (const c of [b, b + '.ts', b + '.tsx', b + '/index.ts', b + '/index.tsx']) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  return null
}
const q = [path.join(root, process.argv[2])]
while (q.length) {
  const f = q.shift()!
  if (seen.has(f)) continue; seen.add(f)
  const s = fs.readFileSync(f, 'utf8')
  for (const m of s.matchAll(/API\.(\w+)/g)) { if (!used.has(m[1])) used.set(m[1], new Set()); used.get(m[1])!.add(path.relative(root, f)) }
  for (const m of s.matchAll(/from '(\.[^']+)'/g)) { const r = resolve(f, m[1]); if (r && !seen.has(r)) { if (!parent.has(r)) parent.set(r, f); q.push(r) } }
}
for (const { name, ep } of listEndpoints()) {
  const n = String(name)
  if (!used.has(n) || ep.auth === 'user' || ep.auth === 'public') continue
  if (process.env.TAGGED ? ep.stepUp !== "setup" : !!ep.stepUp) continue
  console.log(`${n}\t${ep.auth}\t${[...used.get(n)!].slice(0,4).join(',')}`)
}
console.error('files', seen.size)
