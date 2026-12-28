// The side panel's icons: the web app's (lucide, ISC licence; the app ships lucide-react) as SVG elements made with
// createElementNS, never innerHTML. 24×24 outlines, drawn in currentColor at 16px (panel.css svg.i).
const SHAPES = {
  history: [['path', 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8'], ['path', 'M3 3v5h5'], ['path', 'M12 7v5l4 2']],
  newChat: [['path', 'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7'], ['path', 'M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z']],
  external: [['path', 'M15 3h6v6'], ['path', 'M10 14 21 3'], ['path', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6']],
  more: [['circle', '12 12 1'], ['circle', '19 12 1'], ['circle', '5 12 1']],
  plus: [['path', 'M5 12h14'], ['path', 'M12 5v14']],
  arrowUp: [['path', 'm5 12 7-7 7 7'], ['path', 'M12 19V5']],
  arrowRight: [['path', 'M5 12h14'], ['path', 'm12 5 7 7-7 7']],
  stop: [['rect', '6 6 12 12 2']],
  chevronDown: [['path', 'm6 9 6 6 6-6']],
  chevronRight: [['path', 'm9 18 6-6-6-6']],
  check: [['path', 'M20 6 9 17l-5-5']],
  globe: [['circle', '12 12 10'], ['path', 'M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20'], ['path', 'M2 12h20']],
  x: [['path', 'M18 6 6 18'], ['path', 'm6 6 12 12']],
  camera: [['path', 'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z'], ['circle', '12 13 3']],
  paperclip: [['path', 'm16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551']],
  file: [['path', 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'], ['path', 'M14 2v4a2 2 0 0 0 2 2h4']],
  clock: [['circle', '12 12 10'], ['path', 'M12 6v6l4 2']],
  loader: [['path', 'M21 12a9 9 0 1 1-6.219-8.56']],
  alert: [['circle', '12 12 10'], ['path', 'M12 8v4'], ['path', 'M12 16h.01']],
  users: [['path', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'], ['circle', '9 7 4'], ['path', 'M22 21v-2a4 4 0 0 0-3-3.87'], ['path', 'M16 3.13a4 4 0 0 1 0 7.75']],
  laptop: [['path', 'M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z'], ['path', 'M20.054 15.987H3.946']],
} as const

export type IconName = keyof typeof SHAPES
const NS = 'http://www.w3.org/2000/svg'

/** One icon; `cls` adds classes (sm: 14px, spin, ok, bad). Decorative: the button around it carries the words. */
export function icon(name: IconName, cls = ''): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', `i ${cls}`.trim())
  svg.setAttribute('aria-hidden', 'true')
  for (const [tag, v] of SHAPES[name]) {
    const e = document.createElementNS(NS, tag)
    if (tag === 'path') e.setAttribute('d', v)
    else {
      const n = v.split(' ')
      if (tag === 'circle') { e.setAttribute('cx', n[0]!); e.setAttribute('cy', n[1]!); e.setAttribute('r', n[2]!) }
      else { e.setAttribute('x', n[0]!); e.setAttribute('y', n[1]!); e.setAttribute('width', n[2]!); e.setAttribute('height', n[3]!); e.setAttribute('rx', n[4]!) }
    }
    svg.append(e)
  }
  return svg
}
