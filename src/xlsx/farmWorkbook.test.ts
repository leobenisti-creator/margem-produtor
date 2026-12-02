// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { fobPointsFor } from '../data/fobPoints'
import { initialState, reducer } from '../state/reducer'
import type { Action, AppState } from '../state/types'
import { buildFarm, readFarmWorkbook, readWorkbook, type RawWorkbook } from './fromWorkbook'
import { buildWorkbook } from './toWorkbook'
import { LAVOURA_ROWS, CUSTOS_COLS, VENDAS_COLS, OPS_COLS } from './layout'

const run = (s: AppState, actions: Action[]): AppState => actions.reduce((acc, a) => reducer(acc, a), s)

/** A farm with every kind of item: costs in R$ and US$ (part bought), rent, sales open/fixed, operations. */
function sampleFarm(): AppState {
  const paranagua = fobPointsFor('soja')[0].id
  return run(initialState(), [
    { type: 'setCrop', crop: 'soja' },
    { type: 'setFob', fobId: paranagua },
    { type: 'setInput', key: 'areaHa', value: 500 },
    { type: 'setInput', key: 'yieldScHa', value: 60 },
    { type: 'setInput', key: 'freightBrlPerSc', value: 12 },
    { type: 'setTargetMargin', value: 0.2 },
    { type: 'setFxLock', pct: 0.5, rate: 5.4 },
    { type: 'setCostItem', itemId: 'sementes.cultura', patch: { mode: 'valor', valueBrlHa: 400 } },
    {
      type: 'setCostItem',
      itemId: 'defensivos.herbicida',
      patch: { mode: 'valor', valueBrlHa: 0, usd: { amountUsdHa: 30, boughtPct: 0.4, boughtRate: 5.1 } },
    },
    { type: 'setCostBudgeted', group: 'sementes', itemId: 'sementes.cultura', value: true },
    { type: 'setCostItem', itemId: 'arrendamento.valor', patch: { mode: 'valor', valueBrlHa: 10, unit: 'scHa' } },
    { type: 'addSale', partial: { volume: 100, volumeUnit: 'sc', price: 140, priceCurrency: 'BRL' } },
    { type: 'addSale', partial: { volume: 50, volumeUnit: 'sc', price: 25, priceCurrency: 'USD', dollar: 5.4 } },
    { type: 'addSale', partial: { volume: 30, volumeUnit: 'sc', price: 24, priceCurrency: 'USD' } },
    {
      type: 'addHedgeOp',
      partial: { asset: 'soja', kind: 'futuro', side: 'vendido', qty: 10000, strike: 1150, premium: 0, fxFixed: null, maturityMonth: '2027-03' },
    },
    {
      type: 'addHedgeOp',
      partial: { asset: 'dolar', kind: 'put', side: 'comprado', qty: 50000, strike: 5.4, premium: 0.05, fxFixed: null, maturityMonth: '2027-02' },
    },
    {
      type: 'addHedgeOp',
      partial: {
        asset: 'soja',
        kind: 'call-spread',
        side: 'comprado',
        qty: 5000,
        strike: 1200,
        upperStrike: 1300,
        premium: 10,
        fxFixed: 5.4,
        maturityMonth: '2027-05',
      },
    },
  ])
}

async function roundTrip(state: AppState) {
  const buf = await buildWorkbook(state).xlsx.writeBuffer()
  return readFarmWorkbook(buf as unknown as ArrayBuffer)
}

describe('modelo em branco', () => {
  it('a blank model is read without errors and brings no items', async () => {
    const buf = await buildWorkbook(null).xlsx.writeBuffer()
    const imp = await readFarmWorkbook(buf as unknown as ArrayBuffer)
    expect(imp.issues.filter((i) => i.level === 'erro')).toEqual([])
    expect(imp.counts).toEqual({ costItems: 0, sales: 0, hedgeOps: 0 })
    expect(imp.farm.sales).toEqual([])
    expect(imp.farm.hedgeOps).toEqual([])
  })

  it('the Lavoura sheet lists every field the app takes, in order', () => {
    expect(LAVOURA_ROWS.map((r) => r.key)).toContain('fxLockRate')
    expect(LAVOURA_ROWS.length).toBe(14)
  })
})

describe('ida e volta: exportar com os dados e importar de volta', () => {
  it('keeps lavoura, costs, sales (open and fixed dollar) and operations', async () => {
    const s = sampleFarm()
    const { farm, issues, counts } = await roundTrip(s)
    expect(issues.filter((i) => i.level === 'erro')).toEqual([])
    expect(counts).toEqual({ costItems: 2, sales: 3, hedgeOps: 3 }) // the rent comes through Lavoura, not Custos

    expect(farm.crop).toBe('soja')
    expect(farm.inputs.areaHa).toBe(500)
    expect(farm.inputs.yieldScHa).toBe(60)
    expect(farm.inputs.freightBrlPerSc).toBe(12)
    expect(farm.inputs.targetMargin).toBeCloseTo(0.2, 9)
    expect(farm.inputs.fxLockPct).toBeCloseTo(0.5, 9)
    expect(farm.inputs.fxLockRate).toBeCloseTo(5.4, 9)

    const cost = farm.costGroups.sementes.items['sementes.cultura']
    expect(cost.valueBrlHa).toBe(400)
    expect(farm.costGroups.sementes.items['sementes.cultura'].budgeted).toBe(true)
    const herb = farm.costGroups.defensivos.items['defensivos.herbicida']
    expect(herb.usd?.amountUsdHa).toBe(30)
    expect(herb.usd?.boughtPct).toBeCloseTo(0.4, 9)
    expect(herb.usd?.boughtRate).toBeCloseTo(5.1, 9)
    const rent = farm.costGroups.arrendamento.items['arrendamento.valor']
    expect(rent.unit).toBe('scHa')
    expect(rent.valueBrlHa).toBe(10)

    expect(farm.sales.map((t) => [t.volume, t.priceCurrency, t.dollar ?? null])).toEqual([
      [100, 'BRL', null],
      [50, 'USD', 5.4],
      [30, 'USD', null],
    ])

    expect(farm.hedgeOps.map((o) => [o.kind, o.side, o.asset, o.qty, o.strike, o.premium, o.fxFixed ?? null])).toEqual([
      ['futuro', 'vendido', 'soja', 10000, 1150, 0, null],
      ['put', 'comprado', 'dolar', 50000, 5.4, 0.05, null],
      ['call-spread', 'comprado', 'soja', 5000, 1200, 10, 5.4],
    ])
    expect(farm.hedgeOps[2].upperStrike).toBe(1300)
    expect(farm.hedgeOps.map((o) => o.maturityMonth)).toEqual(['2027-03', '2027-02', '2027-05'])
  })

  it('an open dollar stays open after the round trip (no fixed value appears)', async () => {
    const { farm } = await roundTrip(sampleFarm())
    expect(farm.sales[2].dollar ?? null).toBeNull()
    expect(farm.hedgeOps[0].fxFixed ?? null).toBeNull()
  })
})

describe('linhas recusadas aparecem com aba e linha', () => {
  const blankRaw = (): RawWorkbook => {
    const lavoura: Record<string, unknown> = {}
    for (const r of LAVOURA_ROWS) lavoura[r.key] = null
    return { lavoura, lavouraRows: {}, custos: [], vendas: [], operacoes: [] }
  }
  const vals = (cols: { key: string }[], v: Record<string, unknown>) =>
    Object.fromEntries(cols.map((c) => [c.key, v[c.key] ?? null]))

  it('unknown crop, FOB and a zero-volume sale are reported, not silently dropped', () => {
    const raw = blankRaw()
    raw.lavoura.crop = 'Trigo'
    raw.lavoura.fob = 'Nenhum porto'
    raw.vendas = [{ row: 2, values: vals(VENDAS_COLS, { volume: 0, unit: 'sc', price: 100, currency: 'R$' }) }]
    const imp = buildFarm(raw)
    const messages = imp.issues.map((i) => `${i.sheet}|${i.row}|${i.message}`)
    expect(messages.some((m) => m.startsWith('1 Lavoura|null|Cultura não reconhecida'))).toBe(true)
    expect(messages.some((m) => m.includes('Ponto de entrega "Nenhum porto"'))).toBe(true)
    expect(messages.some((m) => m.startsWith('3 Vendas|2|Volume'))).toBe(true)
    expect(imp.counts.sales).toBe(0)
  })

  it('a US$ sale with the dollar left open still enters (open is valid, not an error)', () => {
    const raw = blankRaw()
    raw.vendas = [{ row: 2, values: vals(VENDAS_COLS, { volume: 10, unit: 'sc', price: 25, currency: 'US$', dollar: null }) }]
    const imp = buildFarm(raw)
    expect(imp.issues.filter((i) => i.level === 'erro')).toEqual([])
    expect(imp.farm.sales[0].dollar ?? null).toBeNull()
  })

  it('accumulators are refused with a clear reason; an unknown type is named', () => {
    const raw = blankRaw()
    raw.operacoes = [
      { row: 2, values: vals(OPS_COLS, { type: 'Acumulador', side: 'Vendida', asset: 'Soja', lots: 1, strike: 1100, maturity: '2027-03' }) },
      { row: 3, values: vals(OPS_COLS, { type: 'Swap', side: 'Vendida', asset: 'Soja', lots: 1, strike: 1100, maturity: '2027-03' }) },
    ]
    const imp = buildFarm(raw)
    const messages = imp.issues.map((i) => `${i.row}|${i.message}`)
    expect(messages).toContain('2|Acumuladores não entram por esta planilha: lance pelo app.')
    expect(messages.some((m) => m.startsWith('3|Tipo não reconhecido'))).toBe(true)
    expect(imp.counts.hedgeOps).toBe(0)
  })

  it('a cost row with a bought % but no US$ value is reported', () => {
    const raw = blankRaw()
    raw.custos = [{ row: 5, values: vals(CUSTOS_COLS, { id: 'defensivos.herbicida', pct: 0.4 }) }]
    const imp = buildFarm(raw)
    expect(imp.issues.some((i) => i.sheet === '2 Custos' && i.row === 5)).toBe(true)
  })

  it('a blank row in Vendas or Operações is ignored, not an error', () => {
    const raw = blankRaw()
    raw.vendas = [{ row: 2, values: vals(VENDAS_COLS, {}) }]
    raw.operacoes = [{ row: 2, values: vals(OPS_COLS, { n: 1 }) }]
    expect(buildFarm(raw).issues).toEqual([])
  })
})

describe('readWorkbook', () => {
  it('refuses a file without the Lavoura sheet, in plain words', async () => {
    const wb = buildWorkbook(null)
    wb.removeWorksheet(wb.getWorksheet('1 Lavoura')!.id)
    const buf = await wb.xlsx.writeBuffer()
    await expect(readWorkbook(buf as unknown as ArrayBuffer)).rejects.toThrow('falta a aba "1 Lavoura"')
  })
})
