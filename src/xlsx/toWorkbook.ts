import ExcelJS from 'exceljs'
import { allItemsOf } from '../data/costItems'
import { findFob, OUTRO_FOB_ID } from '../data/fobPoints'
import { lotSizeOf, type HedgeOp } from '../engine/hedge'
import type { AppState } from '../state/types'
import {
  CROP_LABELS,
  CUSTOS_COLS,
  CUSTOS_GROUPS,
  GROUP_LABEL,
  LAVOURA_ROWS,
  MARGIN_BASE_LABELS,
  NO,
  OP_ASSET_LABELS,
  OP_SIDE_LABELS,
  OP_TYPE_LABELS,
  OPS_COLS,
  RENT_ITEM_ID,
  SALE_CURRENCY_LABELS,
  SALE_UNIT_LABELS,
  SHEETS,
  VENDAS_COLS,
  YES,
  fobLabels,
  type Column,
} from './layout'

/** Rows kept ready in the Vendas and Operações sheets (blank rows are ignored on import). */
const SPARE_ROWS = 40

const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E3D' } } as const
const INPUT_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2FB' } } as const
const FIXED_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } } as const
const NUM_FMT = '#,##0.00'
const PCT_FMT = '0.0%'

type Cell = string | number | null

const dash = (v: number | null | undefined): Cell => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function header(ws: ExcelJS.Worksheet, cols: Column[]): void {
  ws.columns = cols.map((c) => ({ header: c.label, key: c.key, width: c.width, hidden: c.hidden === true }))
  const row = ws.getRow(1)
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }
  row.height = 42
  cols.forEach((c, i) => {
    const cell = row.getCell(i + 1)
    cell.fill = HEAD_FILL
    cell.note = c.hint
  })
  ws.views = [{ state: 'frozen', ySplit: 1 }]
}

function applyFormat(cell: ExcelJS.Cell, fmt: Column['fmt'] | LavouraFmt): void {
  if (fmt === 'numero') cell.numFmt = NUM_FMT
  if (fmt === 'percentual') cell.numFmt = PCT_FMT
}
type LavouraFmt = 'numero' | 'percentual' | undefined

/** Values of the farm, in the template's units. Blank (null) fields stay empty for the producer to type. */
export function lavouraValues(state: AppState): Record<string, Cell> {
  const i = state.inputs
  const rent = state.costGroups.arrendamento.items[RENT_ITEM_ID]
  const outro = state.fobId === OUTRO_FOB_ID
  const fobLabel = outro ? 'Outro' : (findFob(state.fobId)?.label ?? '')
  const rentValue = rent && rent.mode === 'valor' && rent.unit === 'scHa' && rent.valueBrlHa > 0 ? rent.valueBrlHa : null
  return {
    crop: CROP_LABELS[state.crop],
    fob: fobLabel,
    customBasis: outro ? dash(state.customBasisUsc) : null,
    premium: dash(state.overrides.basisUsc),
    areaHa: i.areaHa > 0 ? i.areaHa : null,
    yieldScHa: i.yieldScHa > 0 ? i.yieldScHa : null,
    rentScHa: rentValue,
    freight: i.freightBrlPerSc,
    portFees: i.portFeesBrlPerSc,
    barter: (state.barterSc[state.crop] ?? 0) > 0 ? state.barterSc[state.crop] : null,
    marginBase: MARGIN_BASE_LABELS[i.marginBase],
    targetMargin: dash(i.targetMargin),
    fxLockPct: i.fxLockPct > 0 ? i.fxLockPct : null,
    fxLockRate: i.fxLockPct > 0 && i.fxLockRate > 0 ? i.fxLockRate : null,
  }
}

function writeLavoura(wb: ExcelJS.Workbook, values: Record<string, Cell>): void {
  const ws = wb.addWorksheet(SHEETS.lavoura)
  ws.columns = [
    { header: 'Campo', key: 'label', width: 46 },
    { header: 'Valor', key: 'value', width: 22 },
    { header: 'Ajuda', key: 'hint', width: 90 },
  ]
  const head = ws.getRow(1)
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  head.eachCell((c) => (c.fill = HEAD_FILL))
  LAVOURA_ROWS.forEach((r, idx) => {
    const rowNo = idx + 2
    const row = ws.getRow(rowNo)
    row.getCell(1).value = r.label
    row.getCell(1).fill = FIXED_FILL
    const v = row.getCell(2)
    const val = values[r.key]
    v.value = val === null || val === undefined ? null : val
    v.fill = INPUT_FILL
    v.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } }
    if (r.kind === 'numero') v.numFmt = NUM_FMT
    if (r.kind === 'percentual') v.numFmt = PCT_FMT
    row.getCell(3).value = r.hint
    row.getCell(3).font = { italic: true, color: { argb: 'FF555555' } }
  })
  const last = LAVOURA_ROWS.length + 1
  const listRows: Record<string, string> = {
    crop: `"${Object.values(CROP_LABELS).join(',')}"`,
    marginBase: `"${Object.values(MARGIN_BASE_LABELS).join(',')}"`,
  }
  LAVOURA_ROWS.forEach((r, idx) => {
    const addr = `B${idx + 2}`
    if (r.key === 'fob') {
      ws.getCell(addr).dataValidation = { type: 'list', allowBlank: true, formulae: [`'${SHEETS.listas}'!$A$2:$A$${fobLabels().length + 1}`] }
    } else if (listRows[r.key]) {
      ws.getCell(addr).dataValidation = { type: 'list', allowBlank: true, formulae: [listRows[r.key]] }
    }
  })
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  void last
}

function writeCustos(wb: ExcelJS.Workbook, state: AppState | null): void {
  const ws = wb.addWorksheet(SHEETS.custos)
  header(ws, CUSTOS_COLS)
  let rowNo = 2
  for (const g of CUSTOS_GROUPS) {
    const group = state?.costGroups[g]
    if (group && group.mode === 'total') {
      const row = ws.getRow(rowNo++)
      writeCostRow(row, GROUP_LABEL[g], '(total do grupo, sem itens)', `total:${g}`, {
        brl: group.totalBrlHa,
        usd: group.totalUsd?.amountUsdHa ?? null,
        pct: group.totalUsd?.boughtPct ?? null,
        rate: group.totalUsd?.boughtRate ?? null,
        budgeted: group.budgeted === true ? YES : NO,
      })
      continue
    }
    for (const def of allItemsOf(g)) {
      const cur = group?.items[def.id]
      const row = ws.getRow(rowNo++)
      writeCostRow(row, GROUP_LABEL[g], def.label, def.id, {
        brl: cur && cur.mode === 'valor' && cur.valueBrlHa > 0 ? cur.valueBrlHa : null,
        usd: cur?.usd && cur.usd.amountUsdHa > 0 ? cur.usd.amountUsdHa : null,
        pct: cur?.usd?.boughtPct ?? null,
        rate: cur?.usd?.boughtRate ?? null,
        budgeted: cur?.budgeted === true ? YES : NO,
      })
    }
  }
  ws.getColumn(CUSTOS_COLS.findIndex((c) => c.key === 'budgeted') + 1)
  // Input cells are the value columns; group and item are fixed.
  for (let r = 2; r < rowNo; r++) {
    for (const key of ['brl', 'usd', 'pct', 'rate', 'budgeted']) {
      const idx = CUSTOS_COLS.findIndex((c) => c.key === key) + 1
      ws.getRow(r).getCell(idx).fill = INPUT_FILL
    }
  }
  for (let r = 2; r < rowNo; r++) {
    const idx = CUSTOS_COLS.findIndex((c) => c.key === 'budgeted') + 1
    ws.getRow(r).getCell(idx).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${YES},${NO}"`] }
  }
}

function writeCostRow(
  row: ExcelJS.Row,
  group: string,
  item: string,
  id: string,
  v: { brl: number | null; usd: number | null; pct: number | null; rate: number | null; budgeted: string },
): void {
  const vals: Record<string, Cell> = { group, item, brl: v.brl, usd: v.usd, pct: v.pct, rate: v.rate, budgeted: v.budgeted, id }
  CUSTOS_COLS.forEach((c, idx) => {
    const cell = row.getCell(idx + 1)
    cell.value = vals[c.key] ?? null
    applyFormat(cell, c.fmt)
  })
  row.getCell(1).fill = FIXED_FILL
  row.getCell(2).fill = FIXED_FILL
}

function writeVendas(wb: ExcelJS.Workbook, state: AppState | null): void {
  const ws = wb.addWorksheet(SHEETS.vendas)
  header(ws, VENDAS_COLS)
  const sales = state?.sales ?? []
  for (let n = 0; n < Math.max(sales.length, SPARE_ROWS); n++) {
    const t = sales[n]
    const row = ws.getRow(n + 2)
    const vals: Record<string, Cell> = {
      n: n + 1,
      volume: t ? t.volume : null,
      unit: t ? SALE_UNIT_LABELS[t.volumeUnit] : null,
      price: t ? t.price : null,
      currency: t ? SALE_CURRENCY_LABELS[t.priceCurrency] : null,
      dollar: t && t.priceCurrency === 'USD' && t.dollar !== null && t.dollar > 0 ? t.dollar : null,
      obs: null,
    }
    VENDAS_COLS.forEach((c, idx) => {
      const cell = row.getCell(idx + 1)
      cell.value = vals[c.key]
      applyFormat(cell, c.fmt)
      if (c.key !== 'n') cell.fill = INPUT_FILL
    })
  }
  const last = Math.max(sales.length, SPARE_ROWS) + 1
  for (let r = 2; r <= last; r++) {
    ws.getRow(r).getCell(3).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${Object.values(SALE_UNIT_LABELS).join(',')}"`] }
    ws.getRow(r).getCell(5).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${Object.values(SALE_CURRENCY_LABELS).join(',')}"`] }
  }
}

function writeOperacoes(wb: ExcelJS.Workbook, state: AppState | null): void {
  const ws = wb.addWorksheet(SHEETS.operacoes)
  header(ws, OPS_COLS)
  const all: HedgeOp[] = state?.hedgeOps ?? []
  const ops = all.filter((o) => o.kind !== 'accumulator')
  const accum = all.length - ops.length
  const count = Math.max(ops.length, SPARE_ROWS)
  for (let n = 0; n < count; n++) {
    const o = ops[n]
    const row = ws.getRow(n + 2)
    const vals: Record<string, Cell> = o
      ? {
          n: n + 1,
          type: OP_TYPE_LABELS[o.kind],
          side: OP_SIDE_LABELS[o.side],
          asset: OP_ASSET_LABELS[o.asset],
          lots: o.qty / lotSizeOf(o),
          strike: o.strike,
          upper: dash(o.upperStrike),
          premium: o.premium,
          fxFixed: o.asset === 'soja' ? dash(o.fxFixed) : null,
          lotSize: dash(o.lotSize),
          start: o.startDate ?? null,
          maturity: o.maturityMonth ?? (o.maturityDate ? o.maturityDate.slice(0, 7) : null),
          closed: o.closedDate ?? null,
          closePrice: dash(o.closePrice),
          cost: dash(o.costBrl),
          contract: o.contract ?? null,
        }
      : { n: n + 1 }
    OPS_COLS.forEach((c, idx) => {
      const cell = row.getCell(idx + 1)
      cell.value = vals[c.key] ?? null
      applyFormat(cell, c.fmt)
      if (c.key !== 'n') cell.fill = INPUT_FILL
    })
  }
  const after = count + 3
  if (accum > 0) {
    ws.getCell(`A${after}`).value = `Acumuladores fora desta planilha: ${accum}. Eles são lançados e editados pelo app; a importação não os apaga.`
    ws.getCell(`A${after}`).font = { bold: true, color: { argb: 'FF9C2F2F' } }
  }
  const last = count + 1
  for (let r = 2; r <= last; r++) {
    ws.getRow(r).getCell(2).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${Object.values(OP_TYPE_LABELS).filter((t) => t !== 'Acumulador').join(',')}"`] }
    ws.getRow(r).getCell(3).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${Object.values(OP_SIDE_LABELS).join(',')}"`] }
    ws.getRow(r).getCell(4).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${Object.values(OP_ASSET_LABELS).join(',')}"`] }
  }
}

function writeListas(wb: ExcelJS.Workbook): void {
  const ws = wb.addWorksheet(SHEETS.listas)
  ws.getCell('A1').value = 'Pontos de entrega (FOB)'
  ws.getCell('A1').font = { bold: true }
  ws.getColumn(1).width = 40
  fobLabels().forEach((label, idx) => (ws.getCell(`A${idx + 2}`).value = label))
  ws.getCell('C1').value = 'Use esta aba só para consultar os nomes. Não precisa mexer.'
}

function writeLeia(wb: ExcelJS.Workbook, state: AppState | null): void {
  const ws = wb.addWorksheet(SHEETS.leia, { views: [{ showGridLines: false }] })
  ws.getColumn(1).width = 120
  const lines: { text: string; bold?: boolean; size?: number }[] = [
    { text: state ? 'Margem — planilha da safra (com os seus dados)' : 'Margem — planilha modelo da safra', bold: true, size: 16 },
    { text: '' },
    { text: 'Como preencher', bold: true, size: 12 },
    { text: '1. Preencha as abas 1 a 4. As células azul-claras são para digitar; as cinzas já vêm prontas e não precisam de mudança.' },
    { text: '2. Campo vazio = não se aplica (zero). A exceção é o dólar de venda e de operação, explicada no item 3.' },
    { text: '3. Dólar: vazio = EM ABERTO (segue o dólar do dia). Só preencha o dólar quando ele foi fixado naquela venda ou operação.' },
    { text: '4. Percentuais: digite 20% (ou só 20). Decimais aceitam vírgula ou ponto, conforme o seu Excel.' },
    { text: '5. Datas: AAAA-MM-DD. Vencimento de operação: AAAA-MM (ex.: 2027-03).' },
    { text: '6. Passe o mouse sobre o título de cada coluna: a explicação aparece ali.' },
    { text: '7. Não mude os títulos das colunas nem as abas. A aba Listas só tem os nomes dos pontos de entrega.' },
    { text: '8. Custos: se você não sabe o valor por item, digite só o total do que sabe em "Valor em R$/ha" do item mais próximo. Itens em branco não entram.' },
    { text: '9. Acumuladores não entram por esta planilha: lance pelo app. Se já existirem, aparecem no fim da aba 4 e a importação não os apaga.' },
    { text: '' },
    { text: 'Ao importar no app', bold: true, size: 12 },
    { text: 'O app mostra uma prévia: quantas linhas entraram e, para cada linha que não entrou, o motivo e a aba onde está.' },
    { text: 'A importação substitui a safra atual (lavoura, custos, vendas e operações) pelos dados da planilha. Cenário de mercado (CBOT e dólar do dia) não vem daqui: vem da cotação.' },
    { text: '' },
    { text: 'Exemplo de venda: 1.000 sc · Unidade sc · Preço 150,00 · Moeda R$ · Dólar vazio.' },
    { text: 'Exemplo de venda em dólar fixado: 1.000 sc · sc · 25,00 · US$ · Dólar 5,40.' },
    { text: 'Exemplo de operação: Futuro · Vendida · Soja · 2 lotes · Strike 1.150 · Prêmio 0 · Vencimento 2027-03.' },
  ]
  lines.forEach((l, idx) => {
    const c = ws.getCell(idx + 1, 1)
    c.value = l.text
    c.font = { bold: l.bold === true, size: l.size ?? 11 }
    c.alignment = { wrapText: true, vertical: 'top' }
  })
}

/**
 * The workbook: a blank model (`state` null) or the farm's own data in the same layout, so a file exported from the app
 * can be filled in and imported back.
 */
export function buildWorkbook(state: AppState | null): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Margem'
  wb.created = new Date()
  writeLeia(wb, state)
  writeLavoura(wb, state ? lavouraValues(state) : {})
  writeCustos(wb, state)
  writeVendas(wb, state)
  writeOperacoes(wb, state)
  writeListas(wb)
  return wb
}
