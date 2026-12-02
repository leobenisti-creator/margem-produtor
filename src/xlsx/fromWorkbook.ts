import ExcelJS from 'exceljs'
import { groupOfItem } from '../data/costItems'
import { OUTRO_FOB_ID, fobPointsFor, shortFobLabel } from '../data/fobPoints'
import type { CropId } from '../engine/crops'
import { LOT_SIZE, type HedgeAsset, type HedgeKind, type HedgeSide } from '../engine/hedge'
import { DEFAULT_PORT_FEES_BRL_PER_SC, initialState, reducer, validateInput } from '../state/reducer'
import type { Action, AppState, NumericInputKey } from '../state/types'
import {
  CROP_LABELS,
  CUSTOS_COLS,
  GROUP_LABEL,
  LAVOURA_ROWS,
  MARGIN_BASE_LABELS,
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
  fromLabel,
  norm,
  type Column,
} from './layout'

/** A problem with one row (or cell) of the file. `erro` rows did not enter; `aviso` rows entered with a note. */
export interface ImportIssue {
  sheet: string
  row: number | null
  level: 'erro' | 'aviso'
  message: string
}

export interface FarmImport {
  /** The farm as the app would hold it after the import (fresh defaults plus every accepted row). */
  farm: AppState
  issues: ImportIssue[]
  counts: { costItems: number; sales: number; hedgeOps: number }
}

type Values = Record<string, unknown>
export interface TableRow {
  row: number
  values: Values
}
/** The file read into plain values, before any rule of the app is applied. */
export interface RawWorkbook {
  lavoura: Values
  /** Row number of each Lavoura field, for the messages. */
  lavouraRows: Record<string, number>
  custos: TableRow[]
  vendas: TableRow[]
  operacoes: TableRow[]
}

/** A cell as plain text, number, Date or null (formulas give their result, rich text its words). */
export function cellValue(c: ExcelJS.Cell): unknown {
  const v = c.value as unknown
  if (v === null || v === undefined) return null
  if (v instanceof Date) return v
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('')
    if ('result' in o) return o.result ?? null
    if (typeof o.text === 'string') return o.text
    return null
  }
  return v
}

const BAD = Number.NaN

/** Number typed in pt-BR or en form. null = blank; NaN = not a number. */
export function toNum(v: unknown): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : BAD
  if (typeof v !== 'string') return BAD
  const t = v.trim()
  if (t === '') return null
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) ? n : BAD
}

/** A percentage as a fraction: 20 or 20% → 0.2; 0.2 stays 0.2. */
export function pctFrac(v: unknown): number | null {
  const n = toNum(v)
  if (n === null || Number.isNaN(n)) return n
  if (n < 0) return BAD
  return n > 1 ? n / 100 : n
}

const pad = (n: number) => String(n).padStart(2, '0')

/** AAAA-MM-DD from a typed date, a Date cell or dd/mm/aaaa; null = blank; false = unreadable. */
export function dateIso(v: unknown): string | null | false {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`
  const t = String(v).trim()
  if (t === '') return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t)
  if (m) return `${m[3]}-${m[2]}-${m[1]}`
  return false
}

/** AAAA-MM from a typed month, a Date cell or mm/aaaa; null = blank; false = unreadable. */
export function monthIso(v: unknown): string | null | false {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}`
  const t = String(v).trim()
  if (t === '') return null
  if (/^\d{4}-\d{2}$/.test(t)) return t
  const m = /^(\d{1,2})\/(\d{4})$/.exec(t)
  if (m) return `${m[2]}-${pad(Number(m[1]))}`
  return false
}

const isBad = (v: unknown): boolean => typeof v === 'number' && Number.isNaN(v)
const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())

/** Reads the file: one lookup per sheet by its header labels (so the columns may move) or by Lavoura's label in column A. */
export async function readWorkbook(data: ArrayBuffer): Promise<RawWorkbook> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(data)
  const need = (name: string): ExcelJS.Worksheet => {
    const ws = wb.getWorksheet(name)
    if (!ws) throw new Error(`Esta planilha não é o modelo do Margem: falta a aba "${name}".`)
    return ws
  }
  const lav = need(SHEETS.lavoura)
  const lavoura: Values = {}
  const lavouraRows: Record<string, number> = {}
  const byLabel = new Map<string, { key: string }>(LAVOURA_ROWS.map((r) => [norm(r.label), { key: r.key }]))
  for (let r = 2; r <= lav.rowCount; r++) {
    const hit = byLabel.get(norm(text(cellValue(lav.getRow(r).getCell(1)))))
    if (!hit) continue
    lavoura[hit.key] = cellValue(lav.getRow(r).getCell(2))
    lavouraRows[hit.key] = r
  }

  const table = (name: string, cols: Column[]): TableRow[] => {
    const ws = need(name)
    const head = new Map<string, number>()
    ws.getRow(1).eachCell((c, col) => head.set(norm(text(cellValue(c))), col))
    const out: TableRow[] = []
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r)
      const values: Values = {}
      for (const c of cols) {
        const col = head.get(norm(c.label))
        values[c.key] = col === undefined ? null : cellValue(row.getCell(col))
      }
      out.push({ row: r, values })
    }
    return out
  }

  return {
    lavoura,
    lavouraRows,
    custos: table(SHEETS.custos, CUSTOS_COLS),
    vendas: table(SHEETS.vendas, VENDAS_COLS),
    operacoes: table(SHEETS.operacoes, OPS_COLS),
  }
}

const SPREADS: HedgeKind[] = ['call-spread', 'put-spread']

/**
 * Applies the file to a fresh farm, row by row, through the app's own reducer: a row the app refuses becomes an issue
 * with its sheet and row. Nothing is invented: blanks stay blank, dollars left empty stay open.
 */
export function buildFarm(raw: RawWorkbook): FarmImport {
  const issues: ImportIssue[] = []
  const erro = (sheet: string, row: number | null, message: string) => issues.push({ sheet, row, level: 'erro', message })
  const aviso = (sheet: string, row: number | null, message: string) => issues.push({ sheet, row, level: 'aviso', message })
  const counts = { costItems: 0, sales: 0, hedgeOps: 0 }
  let s: AppState = initialState()
  const apply = (a: Action): AppState => reducer(s, a)

  // ── 1 Lavoura ────────────────────────────────────────────────────────────
  const L = raw.lavoura
  const LS = SHEETS.lavoura
  const at = (key: string): number | null => raw.lavouraRows[key] ?? null
  const cropKey = text(L.crop) === '' ? 'soja' : fromLabel(CROP_LABELS, L.crop)
  if (!cropKey) erro(LS, at('crop'), 'Cultura não reconhecida: use Soja ou Milho.')
  const crop: CropId = cropKey ?? 'soja'
  s = apply({ type: 'setCrop', crop })

  const fobText = text(L.fob)
  const outro = norm(fobText) === norm('Outro')
  if (fobText !== '' && !outro) {
    const p = fobPointsFor(crop).find(
      (x) => norm(x.label) === norm(fobText) || norm(shortFobLabel(x)) === norm(fobText) || x.id === fobText,
    )
    if (!p) erro(LS, at('fob'), `Ponto de entrega "${fobText}" não existe para ${CROP_LABELS[crop]}. Escolha na lista.`)
    else s = apply({ type: 'setFob', fobId: p.id })
  } else if (outro) {
    s = apply({ type: 'setFob', fobId: OUTRO_FOB_ID })
    const base = toNum(L.customBasis)
    if (base === null || isBad(base) || base <= 0) erro(LS, at('customBasis'), 'Ponto "Outro": informe a base em US¢/bu (maior que zero).')
    else s = apply({ type: 'setCustomBasis', value: base })
  }

  const premium = toNum(L.premium)
  if (isBad(premium) || (premium !== null && premium <= 0)) erro(LS, at('premium'), 'Prêmio do porto: informe um número maior que zero, em US¢/bu.')
  else if (premium !== null) s = apply({ type: 'override', key: 'basisUsc', value: premium })

  const setNum = (key: NumericInputKey, field: string, fallback?: number) => {
    const n = toNum(L[field])
    if (n === null) {
      if (fallback !== undefined) s = apply({ type: 'setInput', key, value: fallback })
      return
    }
    if (isBad(n)) return erro(LS, at(field), 'Valor inválido: use um número.')
    const msg = validateInput(key, n)
    if (msg) return erro(LS, at(field), msg)
    s = apply({ type: 'setInput', key, value: n })
  }
  setNum('areaHa', 'areaHa', 0)
  setNum('yieldScHa', 'yieldScHa', 0)
  setNum('freightBrlPerSc', 'freight', 0)
  setNum('portFeesBrlPerSc', 'portFees', DEFAULT_PORT_FEES_BRL_PER_SC)

  const rent = toNum(L.rentScHa)
  if (isBad(rent) || (rent !== null && rent < 0)) erro(LS, at('rentScHa'), 'Arrendamento: informe sacas por hectare (zero ou mais).')
  else if (rent !== null && rent > 0)
    s = apply({ type: 'setCostItem', itemId: RENT_ITEM_ID, patch: { mode: 'valor', valueBrlHa: rent, unit: 'scHa' } })

  const barter = toNum(L.barter)
  if (isBad(barter) || (barter !== null && barter < 0)) erro(LS, at('barter'), 'Barter: informe sacas (zero ou mais).')
  else if (barter !== null && barter > 0) {
    const n = apply({ type: 'setBarterSc', value: barter, crop })
    if (n === s) erro(LS, at('barter'), 'Barter maior que a produção bruta da safra.')
    else s = n
  }

  const base = text(L.marginBase)
  if (base !== '') {
    const k = fromLabel(MARGIN_BASE_LABELS, L.marginBase)
    if (!k) erro(LS, at('marginBase'), 'Base da margem: use Receita ou Custo.')
    else s = apply({ type: 'setInput', key: 'marginBase', value: k })
  }

  const target = pctFrac(L.targetMargin)
  if (isBad(target)) erro(LS, at('targetMargin'), 'Meta de margem: informe um percentual (zero ou mais).')
  else if (target !== null) s = apply({ type: 'setTargetMargin', value: target })

  const lockPct = pctFrac(L.fxLockPct)
  const lockRate = toNum(L.fxLockRate)
  if (isBad(lockPct) || isBad(lockRate)) erro(LS, at('fxLockPct'), 'Trava de dólar: valores inválidos.')
  else if ((lockPct ?? 0) > 0 && (lockRate === null || lockRate <= 0))
    erro(LS, at('fxLockRate'), 'Trava de dólar: informe a taxa travada (R$/US$).')
  else if (lockPct !== null || lockRate !== null) {
    const n = apply({ type: 'setFxLock', pct: lockPct ?? 0, rate: lockRate ?? 0 })
    if (n === s) erro(LS, at('fxLockPct'), 'Trava de dólar inválida: confira a parte travada (até 100%) e a taxa.')
    else s = n
  }

  // ── 2 Custos ─────────────────────────────────────────────────────────────
  const CS = SHEETS.custos
  const groupsWithItems = new Set<string>()
  const totals: TableRow[] = []
  for (const r of raw.custos) {
    const v = r.values
    const id = text(v.id)
    if (id.startsWith('total:')) {
      totals.push(r)
      continue
    }
    const brl = toNum(v.brl)
    const usd = toNum(v.usd)
    const pct = pctFrac(v.pct)
    const rate = toNum(v.rate)
    const any = [brl, usd, pct, rate].some((x) => x !== null)
    if (!any) continue
    const group = groupOfItem(id)
    if (!group) {
      erro(CS, r.row, 'Linha sem código de item válido. Não apague a coluna "Código do item".')
      continue
    }
    if ([brl, usd, pct, rate].some(isBad)) {
      erro(CS, r.row, 'Valor inválido: use números (R$/ha, US$/ha, %, dólar).')
      continue
    }
    if (brl === null && usd === null) {
      erro(CS, r.row, 'Informe o valor em US$/ha (ou em R$/ha) deste item.')
      continue
    }
    const usdInput =
      usd === null
        ? null
        : {
            amountUsdHa: usd,
            ...(pct !== null ? { boughtPct: pct } : {}),
            ...(rate !== null ? { boughtRate: rate } : {}),
          }
    const before = s
    s = apply({ type: 'setCostItem', itemId: id, patch: { mode: 'valor', valueBrlHa: brl ?? 0, usd: usdInput } })
    if (s === before) {
      erro(CS, r.row, 'Valor recusado pelo app: confira a parte comprada (%) e o dólar da compra.')
      continue
    }
    counts.costItems++
    groupsWithItems.add(group)
    if (norm(v.budgeted) === norm(YES)) s = apply({ type: 'setCostBudgeted', group, itemId: id, value: true })
  }
  for (const r of totals) {
    const group = text(r.values.id).slice('total:'.length)
    const cat = (Object.keys(GROUP_LABEL) as string[]).includes(group) ? (group as keyof typeof GROUP_LABEL) : undefined
    if (!cat) continue
    const brl = toNum(r.values.brl)
    const usd = toNum(r.values.usd)
    const pct = pctFrac(r.values.pct)
    const rate = toNum(r.values.rate)
    if (brl === null && usd === null) continue
    if (groupsWithItems.has(cat)) {
      aviso(CS, r.row, `Total de ${GROUP_LABEL[cat]} ignorado: o grupo já tem itens preenchidos.`)
      continue
    }
    const usdInput =
      usd === null
        ? null
        : { amountUsdHa: usd, ...(pct !== null ? { boughtPct: pct } : {}), ...(rate !== null ? { boughtRate: rate } : {}) }
    s = apply({ type: 'setGroupTotal', group: cat, value: { totalBrlHa: brl ?? 0, usd: usdInput } })
  }

  // ── 3 Vendas ─────────────────────────────────────────────────────────────
  const VS = SHEETS.vendas
  for (const r of raw.vendas) {
    const v = r.values
    const vol = toNum(v.volume)
    const price = toNum(v.price)
    if (vol === null && price === null) continue
    const unit = fromLabel(SALE_UNIT_LABELS, v.unit)
    const cur = fromLabel(SALE_CURRENCY_LABELS, v.currency)
    const dol = toNum(v.dollar)
    if (!unit) {
      erro(VS, r.row, 'Unidade: use sc, t ou bu.')
      continue
    }
    if (!cur) {
      erro(VS, r.row, 'Moeda do preço: use R$ ou US$.')
      continue
    }
    if (vol === null || isBad(vol) || vol <= 0) {
      erro(VS, r.row, 'Volume: informe uma quantidade maior que zero.')
      continue
    }
    if (price === null || isBad(price) || price <= 0) {
      erro(VS, r.row, 'Preço por saca: informe um valor maior que zero.')
      continue
    }
    if (isBad(dol) || (dol !== null && dol <= 0)) {
      erro(VS, r.row, 'Dólar desta venda: informe um valor maior que zero, ou deixe vazio (em aberto).')
      continue
    }
    if (cur === 'BRL' && dol !== null) aviso(VS, r.row, 'Venda em R$: o dólar digitado foi ignorado.')
    const dollar = cur === 'USD' ? dol : null
    const before = s
    s = apply({ type: 'addSale', partial: { volume: vol, volumeUnit: unit, price, priceCurrency: cur, dollar } })
    if (s === before) erro(VS, r.row, 'Venda recusada pelo app: confira volume, preço e dólar.')
    else counts.sales++
  }

  // ── 4 Operações ──────────────────────────────────────────────────────────
  const OS = SHEETS.operacoes
  for (const r of raw.operacoes) {
    const v = r.values
    if (text(v.type) === '') continue
    const kind = fromLabel(OP_TYPE_LABELS, v.type) as HedgeKind | undefined
    if (kind === 'accumulator' || norm(v.type).includes('acumul')) {
      erro(OS, r.row, 'Acumuladores não entram por esta planilha: lance pelo app.')
      continue
    }
    if (!kind) {
      erro(OS, r.row, 'Tipo não reconhecido: use Futuro, Put, Call, Trava de call ou Trava de put.')
      continue
    }
    const side = fromLabel(OP_SIDE_LABELS, v.side) as HedgeSide | undefined
    const asset = fromLabel(OP_ASSET_LABELS, v.asset) as HedgeAsset | undefined
    const lots = toNum(v.lots)
    const strike = toNum(v.strike)
    const upper = toNum(v.upper)
    const premium = toNum(v.premium) ?? 0
    const fx = toNum(v.fxFixed)
    const lot = toNum(v.lotSize)
    const cost = toNum(v.cost)
    const close = toNum(v.closePrice)
    const start = dateIso(v.start)
    const closed = dateIso(v.closed)
    const maturity = monthIso(v.maturity)
    const nums = [lots, strike, upper, premium, fx, lot, cost, close]
    if (nums.some(isBad) || start === false || closed === false || maturity === false) {
      erro(OS, r.row, 'Valor inválido: use números, datas AAAA-MM-DD e vencimento AAAA-MM.')
      continue
    }
    if (!side) {
      erro(OS, r.row, 'Posição: use Vendida ou Comprada.')
      continue
    }
    if (!asset) {
      erro(OS, r.row, 'Ativo: use Soja ou Dólar.')
      continue
    }
    if (lots === null || lots <= 0) {
      erro(OS, r.row, 'Lotes: informe uma quantidade maior que zero.')
      continue
    }
    if (strike === null || strike <= 0) {
      erro(OS, r.row, 'Strike ou preço: informe um valor maior que zero.')
      continue
    }
    const spread = SPREADS.includes(kind)
    if (spread && (upper === null || upper <= strike)) {
      erro(OS, r.row, 'Trava: o strike superior deve ser maior que o strike.')
      continue
    }
    if (maturity === null) {
      erro(OS, r.row, 'Vencimento: informe o mês no formato AAAA-MM.')
      continue
    }
    if (lot !== null && lot <= 0) {
      erro(OS, r.row, 'Tamanho do lote: deve ser maior que zero, ou vazio para o padrão.')
      continue
    }
    if (fx !== null && asset === 'dolar') aviso(OS, r.row, 'Dólar fixado vale só para soja: ignorado nesta operação.')
    const qty = lots * (lot ?? LOT_SIZE[asset])
    const before = s
    s = apply({
      type: 'addHedgeOp',
      partial: {
        asset,
        kind,
        side,
        qty,
        strike,
        premium,
        fxFixed: asset === 'soja' && fx !== null && fx > 0 ? fx : null,
        maturityMonth: maturity,
        startDate: start,
        closedDate: closed,
        closePrice: close,
        costBrl: cost,
        lotSize: lot,
        contract: text(v.contract) || null,
        upperStrike: spread ? upper : null,
      },
    })
    if (s === before) erro(OS, r.row, 'Operação recusada pelo app: confira os campos da linha.')
    else counts.hedgeOps++
  }

  return { farm: s, issues, counts }
}

/** The file's bytes to a farm, ready to be shown as a preview and applied. */
export async function readFarmWorkbook(data: ArrayBuffer): Promise<FarmImport> {
  return buildFarm(await readWorkbook(data))
}
