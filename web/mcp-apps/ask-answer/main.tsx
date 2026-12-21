// The answer card's page (MCP Apps, `ui://trina/ask-answer`): connects to the host with the official SDK, takes its
// theme and fonts, and shows the result of `ask` / `ask_result`. Built into one self-contained HTML file by
// web/scripts/build-mcp-apps.ts; the team server returns it from resources/read
// (server/src/connectors/remote-mcp/agent/ui.ts).
import { useApp, useHostStyles } from '@modelcontextprotocol/ext-apps/react'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { askOutOf, AskView, choicesOf, previewsOf, tokensOf, type AskOut, type Choice } from './view'
import type { FileApi } from './viewer'
import './style.css'

function App() {
  const [out, setOut] = useState<AskOut | null>(null)
  const [question, setQuestion] = useState<string | undefined>()
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [choices, setChoices] = useState<Choice[]>([])
  const [tokens, setTokens] = useState<Record<string, string>>({})
  const show = (r: unknown) => { setOut(askOutOf(r) ?? { status: 'failed', reason: 'The answer could not be read.' }); setPreviews(previewsOf(r)); setChoices(choicesOf(r)); setTokens(tokensOf(r)) }
  const { app } = useApp({
    appInfo: { name: 'trina-ask-answer', version: '2.0.0' },
    capabilities: {},
    onAppCreated: (a) => {
      a.ontoolinput = (p) => { const q = (p.arguments as { question?: unknown } | undefined)?.question; if (typeof q === 'string') setQuestion(q) }
      a.ontoolresult = (r) => show(r)
    },
  })
  useHostStyles(app, app?.getHostContext())
  // a button of the team's AI's question: answered with its one-time token (only this page has it), then the card
  // follows the ask until it ends, and the model is told what happened (it calls ask_result for the answer)
  const choose = async (c: Choice, value: string): Promise<string | null> => {
    if (!app || !out?.ask_id || !c.token) return 'Not connected.'
    const r = await app.callServerTool({ name: 'ask_card_answer', arguments: { ask_id: out.ask_id, request_id: c.request_id, token: c.token, value } })
    if (r.isError) return r.content?.find((x) => x.type === 'text')?.text ?? 'The answer could not be sent.'
    const label = c.options.find((o) => o.value === value)?.label
    const said = label ? `with "${label}"` : 'by typing an answer'
    setChoices([]); setOut({ ...out, status: 'running', reason: undefined })
    void app.updateModelContext({ content: [{ type: 'text', text: `In the answer card the person answered "${c.question.slice(0, 300)}" ${said} (ask_id ${out.ask_id}). Call ask_result with that ask_id for the answer.` }] }).catch(() => {})
    for (let i = 0; i < 20; i++) {
      const next = await app.callServerTool({ name: 'ask_result', arguments: { ask_id: out.ask_id } }).catch(() => null)
      if (!next) break
      show(next)
      const s = askOutOf(next)?.status
      if (s !== 'running') break
    }
    return null
  }
  // the answer's files, through the page-only tool ask_file (server agent/file-view.ts)
  const caps = app?.getHostCapabilities()
  const fileCall = (path: string, mode: string, page?: number) =>
    app!.callServerTool({ name: 'ask_file', arguments: { ask_id: out!.ask_id, path, token: tokens[path], mode, ...(page ? { page } : {}) } })
  const files: (FileApi & { has: (p: string) => boolean }) | undefined = app && out?.ask_id ? {
    has: (p) => !!tokens[p],
    load: async (path, mode, page) => {
      const r = await fileCall(path, mode, page)
      const text = r.content?.find((x) => x.type === 'text')
      if (r.isError) return { error: text?.type === 'text' ? text.text : 'The file could not be shown here.' }
      const img = r.content?.find((x) => x.type === 'image')
      const sc = (r.structuredContent ?? {}) as { page?: number; pages?: number; text?: string; cut?: boolean }
      if (img?.type === 'image' && /^image\/(jpeg|png)$/.test(img.mimeType) && /^[A-Za-z0-9+/=]+$/.test(img.data)) return { image: `data:${img.mimeType};base64,${img.data}`, page: sc.page, pages: sc.pages }
      if (typeof sc.text === 'string') return { text: sc.text, cut: sc.cut }
      return { error: 'The file could not be shown here.' }
    },
    ...(caps?.downloadFile ? { download: async (path: string) => {
      const r = await fileCall(path, 'download')
      const res = r.content?.find((x) => x.type === 'resource')
      if (r.isError || res?.type !== 'resource') { const t = r.content?.find((x) => x.type === 'text'); return t?.type === 'text' ? t.text : 'The file could not be saved.' }
      const d = await app.downloadFile({ contents: [res] })
      return d.isError ? 'The file was not saved.' : null
    } } : {}),
    ...(app.getHostContext()?.availableDisplayModes?.includes('fullscreen') ? { fullscreen: () => { void app.requestDisplayMode({ mode: 'fullscreen' }) } } : {}),
  } : undefined
  return <AskView out={out} question={question} previews={previews} choices={choices} choose={choose} files={files} open={(url) => { void app?.openLink({ url }) }} />
}

createRoot(document.getElementById('root')!).render(<App />)
