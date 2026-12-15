import { renderAsync } from 'docx-preview'
import html2canvas from 'html2canvas'
import { jsPDF } from 'jspdf'
import JSZip from 'jszip'
import type { Student } from '../types'
import {
  copyDefaultWordDataStyles,
  copyDefaultWordTableHeaderLabels,
  defaultWordTableHeaderLabels,
  type WordDataFieldKey,
  type WordDataFieldStyle,
  type WordDataStyles,
  type WordTableFieldKey,
  type WordTableHeaderLabels,
  type WordTableLayout,
  type WordTableValueOverrides,
} from '../utils/wordStyles'
import { updateActiveTableGrid } from '../utils/wordTableXml'

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function createDataRun(
  value: string,
  leadingSpace = false,
  style: WordDataFieldStyle = { fontFamily: 'Calibri', bold: false, fontSize: 10 },
): string {
  const content = `${leadingSpace ? ' ' : ''}${escapeXml(value)}`
  const fontFamily = escapeXml(style.fontFamily)
  const bold = style.bold ? '1' : '0'
  const fontSize = Math.round(style.fontSize * 2)
  return `<w:r><w:rPr><w:rFonts w:ascii="${fontFamily}" w:hAnsi="${fontFamily}" w:cs="${fontFamily}"/><w:b w:val="${bold}"/><w:bCs w:val="${bold}"/><w:i w:val="0"/><w:iCs w:val="0"/><w:sz w:val="${fontSize}"/><w:szCs w:val="${fontSize}"/></w:rPr><w:t xml:space="preserve">${content}</w:t></w:r>`
}

function textFromXml(xml: string): string {
  return xml
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function replaceRunContainingText(paragraph: string, textPosition: number, run: string): string {
  const runStarts = Array.from(
    paragraph.slice(0, textPosition).matchAll(/<w:r(?:\s[^>]*)?>/g),
  )
  const runStart = runStarts.at(-1)?.index ?? -1
  const runEnd = paragraph.indexOf('</w:r>', textPosition)
  if (runStart < 0 || runEnd < 0) return paragraph

  return paragraph.slice(0, runStart) + run + paragraph.slice(runEnd + 6)
}

function injectAfterParagraphLabel(xml: string, labels: string[], value: string, style: WordDataFieldStyle): string {
  if (!value) return xml

  const normalizedLabels = labels.map(normalizeText)
  return xml.replace(/<w:p[\s\S]*?<\/w:p>/g, (paragraph) => {
    const paragraphText = normalizeText(textFromXml(paragraph))
    if (!normalizedLabels.some((label) => paragraphText.startsWith(label))) return paragraph

    const insertAt = paragraph.lastIndexOf('</w:p>')
    if (insertAt < 0) return paragraph
    return paragraph.slice(0, insertAt) + createDataRun(value, true, style) + paragraph.slice(insertAt)
  })
}

function createSenceCodeParagraph(sourceParagraph: string, value: string, style: WordDataFieldStyle): string {
  const paragraphProperties = /<w:pPr(?:\s[^>]*)?>[\s\S]*?<\/w:pPr>/.exec(sourceParagraph)?.[0] ?? ''
  const sourceRuns = Array.from(sourceParagraph.matchAll(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g))
  const labelRun = sourceRuns.find((match) => normalizeText(textFromXml(match[0])).length > 0)?.[0]
  const labelProperties = labelRun
    ? /<w:rPr(?:\s[^>]*)?>[\s\S]*?<\/w:rPr>/.exec(labelRun)?.[0] ?? ''
    : ''
  const label = `<w:r>${labelProperties}<w:t xml:space="preserve">Código SENCE:</w:t></w:r>`

  return `<w:p>${paragraphProperties}${label}${value ? createDataRun(value, true, style) : ''}</w:p>`
}

function insertSenceCodeBelowCourse(
  xml: string,
  value: string,
  style: WordDataFieldStyle,
): string {
  let inserted = false

  return xml.replace(/<w:p[\s\S]*?<\/w:p>/g, (paragraph) => {
    if (inserted) return paragraph
    const paragraphText = normalizeText(textFromXml(paragraph))
    if (!paragraphText.startsWith(normalizeText('Nombre del curso'))) return paragraph

    inserted = true
    return `${paragraph}${createSenceCodeParagraph(paragraph, value, style)}`
  })
}

function injectInParagraphId(xml: string, paragraphId: string, value: string, style: WordDataFieldStyle): string {
  if (!value) return xml
  const position = xml.indexOf(`w14:paraId="${paragraphId}"`)
  if (position < 0) return xml

  const start = xml.lastIndexOf('<w:p ', position)
  const end = xml.indexOf('</w:p>', position) + 6
  if (start < 0 || end < 6) return xml

  let paragraph = xml.slice(start, end)
  const existingRun = /<w:t([^>]*)>([ \u00a0]*)<\/w:t>/.exec(paragraph)

  if (existingRun) {
    paragraph = replaceRunContainingText(paragraph, existingRun.index, createDataRun(value, false, style))
  } else {
    const insertAt = paragraph.lastIndexOf('</w:p>')
    paragraph = paragraph.slice(0, insertAt) + createDataRun(value, false, style) + paragraph.slice(insertAt)
  }

  return xml.slice(0, start) + paragraph + xml.slice(end)
}

function replaceCellText(cell: string, value: string, style: WordDataFieldStyle): string {
  const match = /<w:p[\s\S]*?<\/w:p>/.exec(cell)
  if (!match) return cell

  const paragraph = match[0]
  const withoutRuns = paragraph.replace(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g, '')
  const insertAt = withoutRuns.lastIndexOf('</w:p>')
  if (insertAt < 0) return cell

  const updatedParagraph = `${withoutRuns.slice(0, insertAt)}${createDataRun(value, false, style)}${withoutRuns.slice(insertAt)}`
  return cell.slice(0, match.index) + updatedParagraph + cell.slice(match.index + paragraph.length)
}

function replaceCellTextPreservingStyle(cell: string, value: string): string {
  const match = /<w:p[\s\S]*?<\/w:p>/.exec(cell)
  if (!match) return cell

  const paragraph = match[0]
  const firstRun = /<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/.exec(paragraph)?.[0]
  const runProperties = firstRun
    ? /<w:rPr(?:\s[^>]*)?>[\s\S]*?<\/w:rPr>/.exec(firstRun)?.[0] ?? ''
    : ''
  const withoutRuns = paragraph.replace(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g, '')
  const insertAt = withoutRuns.lastIndexOf('</w:p>')
  if (insertAt < 0) return cell

  const replacementRun = `<w:r>${runProperties}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`
  const updatedParagraph = `${withoutRuns.slice(0, insertAt)}${replacementRun}${withoutRuns.slice(insertAt)}`
  return cell.slice(0, match.index) + updatedParagraph + cell.slice(match.index + paragraph.length)
}

function tableRows(table: string): string[] {
  return Array.from(table.matchAll(/<w:tr[\s\S]*?<\/w:tr>/g)).map((match) => match[0])
}

function rowCells(row: string): string[] {
  return Array.from(row.matchAll(/<w:tc[\s\S]*?<\/w:tc>/g)).map((match) => match[0])
}

const tableFieldKeys = new Set<WordTableFieldKey>(['rut', 'nombre', 'nota', 'asistencia', 'evaluacion'])

function replaceOrInsertProperty(container: string, propertyPattern: RegExp, property: string, propertiesTag: string): string {
  if (propertyPattern.test(container)) return container.replace(propertyPattern, property)

  const openProperties = new RegExp(`<${propertiesTag}(?:\\s[^>]*)?>`)
  const existing = openProperties.exec(container)
  if (existing) {
    const insertAt = existing.index + existing[0].length
    return container.slice(0, insertAt) + property + container.slice(insertAt)
  }

  const openContainerEnd = container.indexOf('>') + 1
  if (openContainerEnd <= 0) return container
  return container.slice(0, openContainerEnd) + `<${propertiesTag}>${property}</${propertiesTag}>` + container.slice(openContainerEnd)
}

function setCellWidth(cell: string, widthPx: number): string {
  const widthTwips = Math.round(widthPx * 15)
  return replaceOrInsertProperty(
    cell,
    /<w:tcW\b[^>]*\/?\s*>/,
    `<w:tcW w:w="${widthTwips}" w:type="dxa"/>`,
    'w:tcPr',
  )
}

function setRowHeight(row: string, heightPx: number): string {
  const heightTwips = Math.round(heightPx * 15)
  return replaceOrInsertProperty(
    row,
    /<w:trHeight\b[^>]*\/?\s*>/,
    `<w:trHeight w:val="${heightTwips}" w:hRule="exact"/>`,
    'w:trPr',
  )
}

function applyParticipantTableLayout(
  table: string,
  rows: string[],
  headerRowIndex: number,
  headers: string[],
  layout: WordTableLayout,
): string {
  const hasColumnWidths = Object.keys(layout.columnWidths).length > 0
  if (!hasColumnWidths && layout.dataRowHeight == null) return table

  let updatedTable = table
  let headerRow = rows[headerRowIndex]
  let dataRow = rows[headerRowIndex + 1]
  const headerCells = rowCells(headerRow)
  const dataCells = rowCells(dataRow)

  headers.forEach((header, index) => {
    if (!tableFieldKeys.has(header as WordTableFieldKey)) return
    const width = layout.columnWidths[header as WordTableFieldKey]
    if (width == null) return
    if (headerCells[index]) headerRow = headerRow.replace(headerCells[index], setCellWidth(headerCells[index], width))
    if (dataCells[index]) dataRow = dataRow.replace(dataCells[index], setCellWidth(dataCells[index], width))
  })

  if (layout.dataRowHeight != null) dataRow = setRowHeight(dataRow, layout.dataRowHeight)

  updatedTable = updatedTable.replace(rows[headerRowIndex], headerRow)
  updatedTable = updatedTable.replace(rows[headerRowIndex + 1], dataRow)

  if (hasColumnWidths) {
    const gridUpdate = updateActiveTableGrid(updatedTable, headers, layout.columnWidths)
    updatedTable = gridUpdate.table
    const totalWidth = gridUpdate.totalWidth
    if (totalWidth > 0) {
      updatedTable = replaceOrInsertProperty(
        updatedTable,
        /<w:tblW\b[^>]*\/?\s*>/,
        `<w:tblW w:w="${totalWidth}" w:type="dxa"/>`,
        'w:tblPr',
      )
    }
    updatedTable = replaceOrInsertProperty(
      updatedTable,
      /<w:tblLayout\b[^>]*\/?\s*>/,
      '<w:tblLayout w:type="fixed"/>',
      'w:tblPr',
    )
  }

  return updatedTable
}

function fillParticipantTable(
  xml: string,
  student: Student,
  styles: WordDataStyles,
  headerLabels: WordTableHeaderLabels,
  tableLayout: WordTableLayout,
  valueOverrides: WordTableValueOverrides,
): string {
  return xml.replace(/<w:tbl[\s\S]*?<\/w:tbl>/g, (table) => {
    const rows = tableRows(table)
    const headerRowIndex = rows.findIndex((row) => {
      const headers = rowCells(row).map((cell) => normalizeText(textFromXml(cell)))
      return (
        headers.includes('rut') &&
        headers.includes('nombre') &&
        headers.includes('nota') &&
        headers.includes('asistencia') &&
        headers.includes('evaluacion')
      )
    })

    if (headerRowIndex < 0 || !rows[headerRowIndex + 1]) return table

    const originalHeaderCells = rowCells(rows[headerRowIndex])
    const headerCells = originalHeaderCells.map((cell) => normalizeText(textFromXml(cell)))
    const valueByHeader: Record<string, { field: WordDataFieldKey, value: string }> = {
      rut: { field: 'rut', value: valueOverrides.rut ?? student.rut },
      nombre: { field: 'nombre', value: valueOverrides.nombre ?? `${student.nombres} ${student.apellidos}` },
      nota: { field: 'nota', value: valueOverrides.nota ?? student.nota ?? '' },
      asistencia: { field: 'asistencia', value: valueOverrides.asistencia ?? student.asistencia ?? '' },
      evaluacion: { field: 'evaluacion', value: valueOverrides.evaluacion ?? student.evaluacion ?? '' },
    }
    const dataCells = rowCells(rows[headerRowIndex + 1])
    if (!dataCells.length) return table

    let dataRow = rows[headerRowIndex + 1]
    dataCells.forEach((cell, index) => {
      const data = valueByHeader[headerCells[index]]
      if (data == null) return
      dataRow = dataRow.replace(cell, replaceCellText(cell, data.value, styles[data.field]))
    })

    let headerRow = rows[headerRowIndex]
    originalHeaderCells.forEach((cell, index) => {
      const field = headerCells[index] as WordTableFieldKey
      if (!tableFieldKeys.has(field)) return
      const label = headerLabels[field].trim() || defaultWordTableHeaderLabels[field]
      headerRow = headerRow.replace(cell, replaceCellTextPreservingStyle(cell, label))
    })

    const filledTable = table
      .replace(rows[headerRowIndex + 1], dataRow)
      .replace(rows[headerRowIndex], headerRow)
    const filledRows = tableRows(filledTable)
    return applyParticipantTableLayout(filledTable, filledRows, headerRowIndex, headerCells, tableLayout)
  })
}

export async function fillWordTemplate(
  template: ArrayBuffer,
  student: Student,
  dataStyles: WordDataStyles = copyDefaultWordDataStyles(),
  includeSenceCode = false,
  senceCodeOverride = '',
  headerLabels: WordTableHeaderLabels = copyDefaultWordTableHeaderLabels(),
  tableLayout: WordTableLayout = { columnWidths: {} },
  valueOverrides: WordTableValueOverrides = {},
): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(template)
  const documentFile = zip.file('word/document.xml')
  if (!documentFile) throw new Error('La plantilla no contiene word/document.xml')

  let xml = await documentFile.async('string')
  xml = injectAfterParagraphLabel(xml, ['Nombre del curso'], student.curso, dataStyles.curso)
  if (includeSenceCode) {
    const senceCode = senceCodeOverride.trim() || student.codigoSence || ''
    xml = insertSenceCodeBelowCourse(xml, senceCode, dataStyles.codigoSence)
  }
  xml = injectAfterParagraphLabel(xml, ['Duración'], student.duracion, dataStyles.duracion)
  xml = injectAfterParagraphLabel(xml, ['Modalidad'], student.modalidad, dataStyles.modalidad)
  xml = injectAfterParagraphLabel(xml, ['Fecha de Inicio'], student.fechaInicio, dataStyles.fechaInicio)
  xml = injectAfterParagraphLabel(xml, ['Fecha de término', 'Fecha de termino'], student.fechaTermino, dataStyles.fechaTermino)
  xml = injectAfterParagraphLabel(
    xml,
    ['Fecha de ejecución', 'Fecha de ejecucion', 'Fecha ejecución', 'Fecha ejecucion'],
    student.fechaEjecucion,
    dataStyles.fechaEjecucion,
  )
  xml = injectInParagraphId(xml, '572397BE', student.rut, dataStyles.rut)
  xml = injectInParagraphId(xml, '0B813C2D', `${student.nombres} ${student.apellidos}`, dataStyles.nombre)
  xml = injectInParagraphId(xml, '77EE5041', student.nota ?? '', dataStyles.nota)
  xml = injectInParagraphId(xml, '0C89B983', student.asistencia ?? '', dataStyles.asistencia)
  xml = injectInParagraphId(xml, '1A9E9FA6', student.evaluacion ?? '', dataStyles.evaluacion)
  xml = fillParticipantTable(xml, student, dataStyles, headerLabels, tableLayout, valueOverrides)

  zip.file('word/document.xml', xml)
  return zip.generateAsync({ type: 'arraybuffer' })
}

const renderOptions = {
  breakPages: true,
  experimental: true,
  ignoreHeight: false,
  ignoreLastRenderedPageBreak: false,
  ignoreWidth: false,
  renderFooters: true,
  renderHeaders: true,
  useBase64URL: true,
}

// 1.5 px por píxel CSS equivale aproximadamente a 144 DPI. Conserva el texto
// pequeño legible, pero evita rasterizar cada página al doble de resolución.
const WORD_PDF_RENDER_SCALE = 1.5
const WORD_PDF_JPEG_QUALITY = 0.82

async function waitForImages(container: HTMLElement): Promise<void> {
  const images = Array.from(container.querySelectorAll('img'))
  await Promise.all(
    images.map((image) => {
      if (image.complete) return Promise.resolve()
      return new Promise<void>((resolve) => {
        image.addEventListener('load', () => resolve(), { once: true })
        image.addEventListener('error', () => resolve(), { once: true })
      })
    }),
  )
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => result
        ? resolve(result)
        : reject(new Error('No se pudo comprimir una página del certificado.')),
      'image/jpeg',
      WORD_PDF_JPEG_QUALITY,
    )
  })

  return new Uint8Array(await blob.arrayBuffer())
}

export async function renderFilledWordTemplate(
  container: HTMLElement,
  template: ArrayBuffer,
  student: Student,
  dataStyles?: WordDataStyles,
  includeSenceCode = false,
  senceCodeOverride = '',
  headerLabels: WordTableHeaderLabels = copyDefaultWordTableHeaderLabels(),
  tableLayout: WordTableLayout = { columnWidths: {} },
  valueOverrides: WordTableValueOverrides = {},
): Promise<void> {
  container.replaceChildren()
  const documentBuffer = await fillWordTemplate(
    template,
    student,
    dataStyles,
    includeSenceCode,
    senceCodeOverride,
    headerLabels,
    tableLayout,
    valueOverrides,
  )
  await renderAsync(documentBuffer, container, container, renderOptions)
  await waitForImages(container)
  await document.fonts?.ready
}

export async function wordTemplateToPdfBlob(
  template: ArrayBuffer,
  student: Student,
  dataStyles?: WordDataStyles,
  includeSenceCode = false,
  senceCodeOverride = '',
  headerLabels: WordTableHeaderLabels = copyDefaultWordTableHeaderLabels(),
  tableLayout: WordTableLayout = { columnWidths: {} },
  valueOverrides: WordTableValueOverrides = {},
): Promise<Blob> {
  const renderHost = document.createElement('div')
  renderHost.className = 'word-pdf-render-host'
  renderHost.style.cssText =
    'position:fixed;left:-100000px;top:0;background:#fff;z-index:-1;pointer-events:none;'
  document.body.appendChild(renderHost)

  try {
    await renderFilledWordTemplate(
      renderHost,
      template,
      student,
      dataStyles,
      includeSenceCode,
      senceCodeOverride,
      headerLabels,
      tableLayout,
      valueOverrides,
    )
    const pages = Array.from(renderHost.querySelectorAll<HTMLElement>('section.docx'))
    if (!pages.length) throw new Error('No se pudieron detectar las páginas de la plantilla Word.')

    let pdf: jsPDF | null = null

    for (const page of pages) {
      const canvas = await html2canvas(page, {
        backgroundColor: '#ffffff',
        scale: WORD_PDF_RENDER_SCALE,
        useCORS: true,
        logging: false,
      })
      const pageWidth = canvas.width / WORD_PDF_RENDER_SCALE
      const pageHeight = canvas.height / WORD_PDF_RENDER_SCALE
      const orientation = pageWidth > pageHeight ? 'landscape' : 'portrait'
      const format: [number, number] = [pageWidth, pageHeight]
      const imageData = await canvasToJpegBytes(canvas)

      if (!pdf) {
        pdf = new jsPDF({
          orientation,
          unit: 'px',
          format,
          hotfixes: ['px_scaling'],
          compress: true,
          putOnlyUsedFonts: true,
        })
      } else {
        pdf.addPage(format, orientation)
      }

      pdf.addImage(imageData, 'JPEG', 0, 0, pageWidth, pageHeight)

      // Libera enseguida el bitmap grande al generar lotes de certificados.
      canvas.width = 1
      canvas.height = 1
    }

    if (!pdf) throw new Error('No se pudo generar el PDF.')
    return pdf.output('blob')
  } finally {
    renderHost.remove()
  }
}
