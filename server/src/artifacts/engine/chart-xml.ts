// Native PowerPoint charts for the artifacts engine (artifacts PR 4; docs/design/artifacts.md §8; decision
// docs/decisions/20261209-artifacts-templates-s1-s3.md). A display list `chart` item (display.ts ChartItem) becomes a
// chart part (ppt/charts/chartN.xml, DrawingML chart, ECMA-376 part 1 §21.2, elements in the schema's order) over the
// cells of its own workbook (ppt/embeddings/, made by tools/office-chart.ts chartWorkbook: A1 empty, the series names
// in row 1, the labels in column A), so Edit Data in PowerPoint, Keynote and Google Slides opens the numbers. The
// values are cached in the part, so a viewer that does not calculate shows it too.
// The look follows the preview's drawing of the same chart (templates/chart.ts, after shadcn/ui's Recharts charts):
// the theme's series colours, dashed light gridlines, no axis lines, muted tick labels in the deck's face, the legend
// under the plot (right of a donut), the value axis on the drawn scale. Close, not pixel-identical (§8).
import type { Locale } from '@mycel/shared/api'
import { colName } from '../../tools/xlsx-chart'
import type { ChartData } from './display'

const NS = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const LANG: Record<Locale, string> = { ko: 'ko-KR', en: 'en-US', id: 'id-ID', ja: 'ja-JP', es: 'es-ES', zh: 'zh-CN' }

// eslint-disable-next-line no-control-regex
const x = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const hex = (c: string) => (/^#[0-9a-f]{6}/i.test(c) ? c.slice(1, 7).toUpperCase() : '000000')
const solid = (c: string) => `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>`
const noLine = '<a:ln><a:noFill/></a:ln>'
const num = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : '0')

/** a text body for the chart's texts: size in slide px (1 px = 0.5 pt), colour, the deck's face */
function txPr(sizePx: number, color: string, face: string, lang: Locale, bold = false): string {
  return `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${Math.round(sizePx * 50)}" b="${bold ? 1 : 0}">${solid(color)}<a:latin typeface="${x(face)}"/><a:ea typeface="${x(face)}"/><a:cs typeface="${x(face)}"/></a:defRPr></a:pPr><a:endParaRPr lang="${LANG[lang]}"/></a:p></c:txPr>`
}

const strCache = (vals: string[]) => `<c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${x(v)}</c:v></c:pt>`).join('')}</c:strCache>`
const numCache = (vals: number[]) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${num(v)}</c:v></c:pt>`).join('')}</c:numCache>`

/** chartN.xml of one chart item; `face` is the deck's Latin and East Asian typeface. <c:externalData> names rId1 of
 * the chart's .rels (its workbook). */
export function chartPartXml(d: ChartData, face: string, lang: Locale): string {
  const n = d.labels.length
  const cat = `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$${n + 1}</c:f>${strCache(d.labels)}</c:strRef></c:cat>`
  const ser = d.series.map((s, i) => {
    const col = colName(i + 2)
    const head = `<c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Sheet1!$${col}$1</c:f>${strCache([s.name])}</c:strRef></c:tx>`
    const val = `<c:val><c:numRef><c:f>Sheet1!$${col}$2:$${col}$${n + 1}</c:f>${numCache(s.values)}</c:numRef></c:val>`
    if (d.type === 'line') {
      return `<c:ser>${head}<c:spPr><a:ln w="${Math.round(3 * 6350)}" cap="rnd">${solid(s.color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="7"/><c:spPr>${solid(s.color)}<a:ln w="${Math.round(2 * 6350)}">${solid('#ffffff')}</a:ln></c:spPr></c:marker>${cat}${val}<c:smooth val="0"/></c:ser>`
    }
    if (d.type === 'donut') {
      const pts = (d.pointColors ?? []).map((c, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr>${solid(c)}<a:ln w="${Math.round(4 * 6350)}">${solid(d.ink === '#ffffff' ? '#000000' : '#ffffff')}</a:ln></c:spPr></c:dPt>`).join('')
      return `<c:ser>${head}${pts}${cat}${val}</c:ser>`
    }
    return `<c:ser>${head}<c:spPr>${solid(s.color)}${noLine}</c:spPr><c:invertIfNegative val="0"/>${cat}${val}</c:ser>`
  }).join('')
  const ids = '<c:axId val="510000001"/><c:axId val="510000002"/>'
  const grid = `<c:majorGridlines><c:spPr><a:ln w="6350">${solid(d.grid)}<a:prstDash val="dash"/></a:ln></c:spPr></c:majorGridlines>`
  const scale = d.axis ? `<c:scaling><c:orientation val="minMax"/><c:max val="${num(d.axis.max)}"/><c:min val="${num(d.axis.min)}"/></c:scaling>` : '<c:scaling><c:orientation val="minMax"/></c:scaling>'
  const axes = `<c:catAx><c:axId val="510000001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr>${noLine}</c:spPr>${txPr(d.size, d.muted, face, lang)}<c:crossAx val="510000002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
    + `<c:valAx><c:axId val="510000002"/>${scale}<c:delete val="0"/><c:axPos val="l"/>${grid}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr>${noLine}</c:spPr>${txPr(d.size, d.muted, face, lang)}<c:crossAx val="510000001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/>${d.axis ? `<c:majorUnit val="${num(d.axis.step)}"/>` : ''}</c:valAx>`
  const plot = d.type === 'line'
    ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${ids}</c:lineChart>${axes}`
    : d.type === 'donut'
      ? `<c:doughnutChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/><c:holeSize val="62"/></c:doughnutChart>`
      : `<c:barChart><c:barDir val="col"/><c:grouping val="${d.type === 'stacked' ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="${d.type === 'stacked' ? 80 : 60}"/><c:overlap val="${d.type === 'stacked' ? 100 : -8}"/>${ids}</c:barChart>${axes}`
  const legend = d.series.length > 1 || d.type === 'donut'
    ? `<c:legend><c:legendPos val="${d.type === 'donut' ? 'r' : 'b'}"/><c:overlay val="0"/>${txPr(d.size, d.ink, face, lang)}</c:legend>`
    : ''
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + `<c:chartSpace ${NS}><c:date1904 val="0"/><c:lang val="${LANG[lang]}"/><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>${plot}<c:spPr><a:noFill/>${noLine}</c:spPr></c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`
    + `<c:spPr><a:noFill/>${noLine}</c:spPr>${txPr(d.size, d.muted, face, lang)}<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`
}
