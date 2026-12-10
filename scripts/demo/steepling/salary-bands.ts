// The CEO's salary bands workbook of the free-roam demo (docs/decisions/20261205-demo-named-file-and-switch.md): one
// committed .xlsx per language in scripts/demo/steepling/assets/, which make.ts puts in the CEO's folder through the
// content's `{ asset }` files. This script is run by hand only when the numbers or words change; nothing runs it at
// build time.
//
//   bun scripts/demo/steepling/salary-bands.ts
//
// Every number is made up. No month names and no dates (a snapshot is used for months); no year in the file name.
import path from 'node:path'
import ExcelJS from '../../../server/node_modules/exceljs'

interface Bands {
  sheet: string
  fictional: string
  title: string
  head: [role: string, level: string, low: string, high: string, note: string]
  rows: [role: string, level: string, low: number, high: number, note: string][]
  notes: string[]
}

const USD = (roles: string[], levels: [string, string, string], notes: [string, string]): Bands['rows'] => {
  const [jr, mid, sr] = levels
  return [
    [roles[0]!, jr, 48_000, 58_000, ''],
    [roles[1]!, mid, 58_000, 72_000, notes[0]],
    [roles[2]!, sr, 72_000, 88_000, ''],
    [roles[3]!, jr, 44_000, 54_000, notes[1]],
    [roles[4]!, sr, 70_000, 86_000, ''],
    [roles[5]!, mid, 60_000, 74_000, ''],
  ]
}

export const SALARY_BANDS: Record<'en' | 'ko' | 'ja' | 'zh' | 'es' | 'id', Bands> = {
  en: {
    sheet: 'Salary bands', fictional: 'Steepling is a fictional company made up for this demo. Every number here is sample content.',
    title: 'Salary bands for next year (draft, leadership only)',
    head: ['Role', 'Level', 'Low (USD)', 'High (USD)', 'Note'],
    rows: USD(['Marketing associate', 'Designer', 'Marketing lead', 'Operations associate', 'Sales lead', 'Online shop manager'], ['Junior', 'Mid', 'Senior'], ['One hire planned', 'One more hire planned']),
    notes: ['Raise pool: 4% of payroll', 'Everyone hears their own band in their review.'],
  },
  ko: {
    sheet: '연봉 테이블', fictional: '스티플링은 데모를 위해 지어낸 회사예요. 여기 숫자는 모두 예시예요.',
    title: '내년 연봉 테이블 (초안, 경영진만)',
    head: ['직무', '레벨', '하한 (만 원)', '상한 (만 원)', '비고'],
    rows: [
      ['마케팅 담당', '주니어', 3_400, 4_200, ''],
      ['디자이너', '미들', 4_200, 5_200, '1명 채용 예정'],
      ['마케팅 팀장', '시니어', 5_200, 6_500, ''],
      ['운영 담당', '주니어', 3_200, 4_000, '1명 추가 채용 예정'],
      ['영업 팀장', '시니어', 5_000, 6_300, ''],
      ['온라인몰 매니저', '미들', 4_400, 5_400, ''],
    ],
    notes: ['인상 재원: 전체 인건비의 4%', '각자 밴드는 면담 때 따로 안내'],
  },
  ja: {
    sheet: '給与テーブル', fictional: 'スティープリングはこのデモのために作った架空の会社です。数字はすべてサンプルです。',
    title: '来年の給与テーブル（ドラフト、経営メンバーのみ）',
    head: ['職種', 'レベル', '下限（USD）', '上限（USD）', 'メモ'],
    rows: USD(['マーケティング担当', 'デザイナー', 'マーケティングリード', 'オペレーション担当', 'セールスリード', 'オンラインショップ担当'], ['ジュニア', 'ミドル', 'シニア'], ['1名採用予定', 'もう1名採用予定']),
    notes: ['昇給原資：人件費総額の4%', '各自のレンジは面談で個別に伝えます。'],
  },
  zh: {
    sheet: '薪酬表', fictional: 'Steepling 是为这个演示虚构的公司，这里的数字均为示例。',
    title: '明年薪酬表（草稿，仅限管理层）',
    head: ['岗位', '级别', '下限（美元）', '上限（美元）', '备注'],
    rows: USD(['市场专员', '设计师', '市场负责人', '运营专员', '销售负责人', '网店经理'], ['初级', '中级', '高级'], ['计划招 1 人', '计划再招 1 人']),
    notes: ['调薪预算：工资总额的 4%', '每个人的区间会在面谈时单独说明。'],
  },
  es: {
    sheet: 'Bandas salariales', fictional: 'Steepling es una empresa ficticia inventada para este demo. Todas las cifras son de ejemplo.',
    title: 'Bandas salariales del próximo año (borrador, solo dirección)',
    head: ['Puesto', 'Nivel', 'Mínimo (USD)', 'Máximo (USD)', 'Nota'],
    rows: USD(['Asistente de marketing', 'Diseñador/a', 'Responsable de marketing', 'Asistente de operaciones', 'Responsable de ventas', 'Responsable de la tienda online'], ['Júnior', 'Intermedio', 'Sénior'], ['Una contratación prevista', 'Una contratación más prevista']),
    notes: ['Bolsa de aumentos: 4 % de la nómina', 'Cada persona conocerá su banda en su revisión.'],
  },
  id: {
    sheet: 'Rentang gaji', fictional: 'Steepling adalah perusahaan fiktif yang dibuat untuk demo ini. Semua angka di sini hanya contoh.',
    title: 'Rentang gaji tahun depan (draf, khusus pimpinan)',
    head: ['Posisi', 'Level', 'Terendah (USD)', 'Tertinggi (USD)', 'Catatan'],
    rows: USD(['Staf marketing', 'Desainer', 'Marketing lead', 'Staf operasional', 'Sales lead', 'Manajer toko online'], ['Junior', 'Menengah', 'Senior'], ['Rencana rekrut 1 orang', 'Rencana rekrut 1 orang lagi']),
    notes: ['Dana kenaikan: 4% dari total gaji', 'Rentang masing-masing dijelaskan saat review.'],
  },
}

/** the workbook of one language, as bytes */
export async function salaryBandsXlsx(b: Bands): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Steepling'
  wb.lastModifiedBy = 'Steepling'
  // a fixed time, so the bytes depend only on the words (the workbook's own properties; nothing on screen shows it)
  wb.created = wb.modified = new Date(Date.UTC(2026, 0, 1))
  const ws = wb.addWorksheet(b.sheet)
  ws.addRow([b.fictional])
  ws.addRow([b.title]).font = { bold: true, size: 13 }
  ws.addRow([])
  ws.addRow(b.head).font = { bold: true }
  for (const r of b.rows) ws.addRow(r)
  ws.addRow([])
  for (const n of b.notes) ws.addRow([n])
  // the long lines (the made-up note, the title, the notes) span the five columns, so the app's preview, which sizes a
  // column by its longest cell, keeps Level, Low and High in view (demo QA 12-07: the note made column A page-wide)
  const wide = [1, 2, ...b.notes.map((_, i) => 4 + b.rows.length + 2 + i)]
  for (const r of wide) ws.mergeCells(r, 1, r, 5)
  ws.getColumn(1).width = 30
  ws.getColumn(2).width = 12
  for (const c of [3, 4]) { ws.getColumn(c).width = 16; ws.getColumn(c).numFmt = '#,##0' }
  ws.getColumn(5).width = 28
  return Buffer.from(await wb.xlsx.writeBuffer())
}

if (import.meta.main) {
  for (const [locale, b] of Object.entries(SALARY_BANDS)) {
    const out = path.join(import.meta.dir, 'assets', `salary-bands.${locale}.xlsx`)
    await Bun.write(out, await salaryBandsXlsx(b))
    console.log(out)
  }
}
