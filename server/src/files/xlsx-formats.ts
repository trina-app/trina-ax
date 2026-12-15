// SheetJS keeps one number-format table for the whole process: reading a workbook adds its custom formats to it,
// and a workbook written without its own table copies that table into its styles. So a file the server makes could
// carry the formats of a workbook someone else opened earlier (another person's text in a format code), and the same
// content gave different bytes depending on what the process read before. A workbook the server makes starts from
// SheetJS's built-in table only (pristineFormats), the same bytes every time.
import * as XLSX from 'xlsx'

let builtIn: Record<number, string> | null = null

/** A fresh copy of SheetJS's built-in number formats, never the formats of a workbook read before. */
export function pristineFormats(): Record<number, string> {
  if (!builtIn) {
    // a write with an empty table of its own resets SheetJS's table to the built-in one (make_ssf) and adds nothing
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[0]]), 'Sheet1')
    ;(wb as { SSF?: Record<number, string> }).SSF = {}
    XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    builtIn = { ...(XLSX.SSF.get_table() as Record<number, string>) }
  }
  return { ...builtIn }
}

/** A new workbook whose styles hold only the built-in number formats. */
export function cleanBook(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new()
  ;(wb as { SSF?: Record<number, string> }).SSF = pristineFormats()
  return wb
}
