export type WordDataFieldKey =
  | 'curso'
  | 'codigoSence'
  | 'duracion'
  | 'modalidad'
  | 'fechaInicio'
  | 'fechaTermino'
  | 'fechaEjecucion'
  | 'rut'
  | 'nombre'
  | 'nota'
  | 'asistencia'
  | 'evaluacion'

export interface WordDataFieldStyle {
  fontFamily: string
  bold: boolean
  fontSize: number
}

export type WordDataStyles = Record<WordDataFieldKey, WordDataFieldStyle>

export type WordTableFieldKey = 'rut' | 'nombre' | 'nota' | 'asistencia' | 'evaluacion'

export type WordTableHeaderLabels = Record<WordTableFieldKey, string>
export type WordTableValueOverrides = Partial<Record<WordTableFieldKey, string>>

export const defaultWordTableHeaderLabels: WordTableHeaderLabels = {
  rut: 'RUT',
  nombre: 'Nombre',
  nota: 'Nota',
  asistencia: 'Asistencia',
  evaluacion: 'Evaluación',
}

export const wordTableFields = Object.keys(defaultWordTableHeaderLabels) as WordTableFieldKey[]

export function copyDefaultWordTableHeaderLabels(): WordTableHeaderLabels {
  return { ...defaultWordTableHeaderLabels }
}

export interface WordTableLayout {
  columnWidths: Partial<Record<WordTableFieldKey, number>>
  dataRowHeight?: number
}

export const wordDataFieldLabels: Record<WordDataFieldKey, string> = {
  curso: 'Curso',
  codigoSence: 'Código SENCE',
  duracion: 'Duración',
  modalidad: 'Modalidad',
  fechaInicio: 'Fecha de inicio',
  fechaTermino: 'Fecha término',
  fechaEjecucion: 'Fecha de ejecución',
  rut: 'RUT',
  nombre: 'Participante',
  nota: 'Nota',
  asistencia: 'Asistencia',
  evaluacion: 'Evaluación',
}

export const wordFontFamilies = [
  'Calibri',
  'Arial',
  'Times New Roman',
  'Georgia',
  'Verdana',
  'Tahoma',
  'Trebuchet MS',
  'Courier New',
] as const

export function copyDefaultWordDataStyles(): WordDataStyles {
  return Object.fromEntries(
    Object.keys(wordDataFieldLabels).map((field) => [
      field,
      {
        fontFamily: 'Calibri',
        bold: false,
        fontSize: 10,
      },
    ]),
  ) as WordDataStyles
}

export function copyDefaultWordTableLayout(): WordTableLayout {
  return { columnWidths: {} }
}
