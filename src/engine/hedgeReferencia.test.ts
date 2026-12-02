import { fixingDates, isTradingDay, addDays } from './calendar'
import { EMPTY_HEDGE_OP, activeHedge, hedgeOpMoney, hedgeOpProblem, type HedgeOp } from './hedge'
import type { DailyPoint, MarketHistory } from './history'

/**
 * Blind check of the accumulator money against an INDEPENDENT reference simulator.
 *
 * The reference walks the contract fixing by fixing, the way the product reads: for each fixing date that already
 * happened it takes that day's settle (CBOT) and that day's dollar (PTAX), applies the rules (double, floor/ceiling,
 * suspension, accelerator), watches the knock-out on every daily settle from the start date, cancels the fixings from the
 * knock-out day on (the parachute turns them into trades at the parachute level), adds the double-at-expiry volume at the
 * last fixing, and values what has not happened yet at the matrix scenario (price and dollar of the cell), where a
 * scenario price beyond the barrier means the knock-out is reached. It is written with explicit producer / consumer
 * branches (no sign trick), so a sign error in the engine cannot also be in the reference.
 *
 * It then compares realized and projected R$ with `hedgeOpMoney` on a few hundred seeded random structures and paths.
 */

type Side = 'vendido' | 'comprado'
type Prot = 'piso' | 'suspensao' | 'ko' | 'ko-paraquedas'
interface Cfg {
  side: Side
  prot: Prot
  E: number
  level?: number // floor/ceiling or suspension level
  K?: number // knock-out
  par?: number
  dbl?: 'periodo' | 'vencimento'
  dp?: number
  acc?: number
  freq: 'semanal' | 'diario'
  qty: number
  end: string
}

const START = '2026-03-02'

function mulberry32(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Result of one fixing in US¢/bu of the period quantity, written out for each client. */
function unitsOf(c: Cfg, P: number): number {
  if (c.side === 'vendido') {
    const bad = P >= c.E
    const mult = c.dbl === 'periodo' && P >= (c.dp ?? c.E) ? 2 : 1
    if (c.prot === 'piso' && P <= (c.level as number)) return (c.level as number) - P
    if (c.prot === 'suspensao' && P <= (c.level as number)) return 0
    if (!bad && c.acc !== undefined) return c.acc - c.E
    return (c.E - P) * mult
  }
  const bad = P <= c.E
  const mult = c.dbl === 'periodo' && P <= (c.dp ?? c.E) ? 2 : 1
  if (c.prot === 'piso' && P >= (c.level as number)) return P - (c.level as number)
  if (c.prot === 'suspensao' && P >= (c.level as number)) return 0
  if (!bad && c.acc !== undefined) return c.E - c.acc
  return (P - c.E) * mult
}
const parUnits = (c: Cfg, P: number) => (c.side === 'vendido' ? (c.par as number) - P : P - (c.par as number))
const crossed = (c: Cfg, P: number) => (c.side === 'vendido' ? P <= (c.K as number) : P >= (c.K as number))
const koProt = (c: Cfg) => c.prot === 'ko' || c.prot === 'ko-paraquedas'

function reference(
  c: Cfg,
  cbot: Map<string, number>,
  fx: Map<string, number>,
  today: string,
  scen: number,
  scenFx: number,
): { realized: number; projected: number } {
  const dates = fixingDates(START, c.end, c.freq)
  const money = (units: number, rate: number) => ((units * c.qty) / 100) * rate
  // knock-out: first daily settle from the start date up to today (or the end) at or beyond the barrier
  let koDate: string | null = null
  if (koProt(c)) {
    const last = c.end < today ? c.end : today
    for (let d = START; d <= last; d = addDays(d, 1)) {
      const p = cbot.get(d)
      if (p !== undefined && crossed(c, p)) {
        koDate = d
        break
      }
    }
  }
  // a fixing "happened" when its date is before today, or it is today and today already has its settle
  const happened = (d: string) => d < today || (d === today && cbot.has(d))
  // the scenario can only knock it out while something is still to come: what already settled is history, not a scenario
  const scenarioKo = koDate === null && koProt(c) && crossed(c, scen) && dates.some((d) => !happened(d))
  let realized = 0
  let projected = 0
  for (const d of dates) {
    const cancelled = (koDate !== null && d >= koDate) || (koDate === null && scenarioKo && !happened(d))
    if (happened(d)) {
      const p = cbot.get(d) as number
      const rate = fx.get(d) as number
      realized += cancelled ? (c.prot === 'ko-paraquedas' ? money(parUnits(c, p), rate) : 0) : money(unitsOf(c, p), rate)
    } else {
      projected += cancelled
        ? c.prot === 'ko-paraquedas'
          ? money(parUnits(c, scen), scenFx)
          : 0
        : money(unitsOf(c, scen), scenFx)
    }
  }
  // double at expiry: one more full volume at the last fixing, only without a knock-out
  if (c.dbl === 'vencimento' && koDate === null && !scenarioKo) {
    const lastDate = dates[dates.length - 1]
    const done = happened(lastDate)
    const p = done ? (cbot.get(lastDate) as number) : scen
    const bad = c.side === 'vendido' ? p >= (c.dp ?? c.E) : p <= (c.dp ?? c.E)
    if (bad) {
      const extra = (c.side === 'vendido' ? c.E - p : p - c.E) * dates.length
      if (done) realized += money(extra, fx.get(lastDate) as number)
      else projected += money(extra, scenFx)
    }
  }
  return { realized, projected }
}

function toOp(c: Cfg): HedgeOp {
  const producer = c.side === 'vendido'
  return {
    id: 'op-1',
    ...EMPTY_HEDGE_OP,
    kind: 'accumulator',
    side: c.side,
    qty: c.qty,
    strike: c.E,
    startDate: START,
    maturityDate: c.end,
    ...(c.prot === 'piso' ? { floorLevel: c.level as number } : {}),
    ...(koProt(c) ? { barrier: { type: 'ko' as const, price: c.K as number, dir: producer ? ('baixa' as const) : ('alta' as const) } } : {}),
    accum: {
      frequency: c.freq,
      protection: c.prot,
      ...(c.prot === 'suspensao' ? { suspension: c.level as number } : {}),
      ...(c.prot === 'ko-paraquedas' ? { parachute: c.par as number } : {}),
      ...(c.dbl ? { double: c.dbl } : {}),
      ...(c.dp !== undefined ? { doubleProtection: c.dp } : {}),
      ...(c.acc !== undefined ? { accelerator: c.acc } : {}),
    },
  }
}

function randomCfg(r: () => number): Cfg {
  const side: Side = r() < 0.5 ? 'vendido' : 'comprado'
  const prot = (['piso', 'suspensao', 'ko', 'ko-paraquedas'] as const)[Math.floor(r() * 4)]
  const E = 100
  const dir = side === 'vendido' ? -1 : 1 // protection levels sit below E for the producer, above for the consumer
  const U = (a: number, b: number) => a + r() * (b - a)
  const c: Cfg = {
    side,
    prot,
    E,
    freq: r() < 0.5 ? 'semanal' : 'diario',
    qty: r() < 0.5 ? 5000 : 10_000,
    end: '',
  }
  c.end = c.freq === 'semanal' ? '2026-03-30' : '2026-03-13'
  if (prot === 'piso' || prot === 'suspensao') c.level = E + dir * U(5, 20)
  if (koProt(c)) c.K = E + dir * U(5, 25)
  if (prot === 'ko-paraquedas') c.par = (c.K as number) + dir * U(0, 15)
  const d = r()
  if (d < 0.25) c.dbl = 'periodo'
  else if (d < 0.5) c.dbl = 'vencimento'
  if (c.dbl && r() < 0.4) c.dp = E - dir * U(3, 15) // double protection sits on the BAD side of E
  if (r() < 0.35) c.acc = E - dir * U(3, 15) // accelerator sits on the bad side of E too (|A − E| is the fixed gain)
  return c
}

function randomHistory(r: () => number, today: string) {
  const cbot = new Map<string, number>()
  const fx = new Map<string, number>()
  let p = 100
  let rate = 5
  for (let d = '2026-02-23'; d <= today; d = addDays(d, 1)) {
    if (!isTradingDay(d)) continue
    p += (r() - 0.5) * 14
    rate += (r() - 0.5) * 0.2
    cbot.set(d, p)
    fx.set(d, rate)
  }
  return { cbot, fx }
}

const pts = (m: Map<string, number>): DailyPoint[] => [...m].map(([date, settle]) => ({ date, settle }))

describe('accumulator money against an independent fixing-by-fixing reference', () => {
  // before the start (everything at the scenario), in the middle (some fixings done, the rest at the scenario),
  // on a fixing day, and after the end (everything realized at the real settles)
  const TODAYS = ['2026-03-01', '2026-03-04', '2026-03-09', '2026-03-12', '2026-03-17', '2026-03-24', '2026-04-10']

  it('matches on 840 random structures, paths, scenarios and dates', () => {
    const r = mulberry32(20261117)
    let checked = 0
    for (let i = 0; i < 840; i++) {
      const c = randomCfg(r)
      const today = TODAYS[i % TODAYS.length]
      const { cbot, fx } = randomHistory(r, today)
      const scen = 70 + r() * 60
      const scenFx = 4.5 + r() * 2
      const op = toOp(c)
      const problem = hedgeOpProblem(op)
      if (problem !== null) throw new Error(`case ${i} invalid (${problem}): ${JSON.stringify(c)}`)
      const history: MarketHistory = { cbotUsc: { soja: pts(cbot) }, fx: pts(fx) }
      const spec = activeHedge([op], 5.5, { today, history, crop: 'soja' })
      if (!spec) throw new Error('no spec')
      const got = hedgeOpMoney(op, spec, scen, scenFx)
      const want = reference(c, cbot, fx, today, scen, scenFx)
      const ctx = `case ${i} today ${today} scen ${scen.toFixed(2)} cfg ${JSON.stringify(c)}`
      if (!(Math.abs(got.realizedBrl - want.realized) < 1e-6)) {
        throw new Error(`realized: engine ${got.realizedBrl} vs reference ${want.realized}; ${ctx}`)
      }
      if (!(Math.abs(got.projectedBrl - want.projected) < 1e-6)) {
        throw new Error(`projected: engine ${got.projectedBrl} vs reference ${want.projected}; ${ctx}`)
      }
      checked += 1
    }
    expect(checked).toBe(840)
  })

  it('the matrix: sweeping the scenario price, a cell beyond the knock-out cancels what is left, the next cell does not', () => {
    // producer, knock-out 80, accumulated nothing yet: the cell at 80 is knocked out, the one at 80.01 is not
    const c: Cfg = { side: 'vendido', prot: 'ko', E: 100, K: 80, freq: 'semanal', qty: 10_000, end: '2026-03-30' }
    const op = toOp(c)
    const spec = activeHedge([op], 5, { today: '2026-03-01', history: { cbotUsc: { soja: [] }, fx: [] }, crop: 'soja' })!
    expect(hedgeOpMoney(op, spec, 80, 5).projectedBrl).toBe(0) // touched: no fixing accumulates
    expect(hedgeOpMoney(op, spec, 80.01, 5).projectedBrl).toBeCloseTo(5 * 19.99 * 500, 4) // alive: 5 fixings of (100 − 80,01)
    // consumer, knock-out 120 (up)
    const k: Cfg = { side: 'comprado', prot: 'ko', E: 100, K: 120, freq: 'semanal', qty: 10_000, end: '2026-03-30' }
    const ko = toOp(k)
    const s2 = activeHedge([ko], 5, { today: '2026-03-01', history: { cbotUsc: { soja: [] }, fx: [] }, crop: 'soja' })!
    expect(hedgeOpMoney(ko, s2, 120, 5).projectedBrl).toBe(0)
    expect(hedgeOpMoney(ko, s2, 119.99, 5).projectedBrl).toBeCloseTo(5 * 19.99 * 500, 4)
  })

  it('lots: the typed total is split across the fixings and the double trades twice the lots of that fixing', () => {
    // 10 lots (50.000 bu) over 5 weekly fixings = 2 lots (10.000 bu) per fixing; per period double = 4 lots on the bad side
    const c: Cfg = { side: 'vendido', prot: 'piso', E: 100, level: 80, dbl: 'periodo', freq: 'semanal', qty: 10_000, end: '2026-03-30' }
    const op = { ...toOp(c), qty: 0, accum: { ...toOp(c).accum!, totalLots: 10 } }
    const spec = activeHedge([{ ...op, qty: (10 * 5000) / 5 }], 5, {
      today: '2026-03-01',
      history: { cbotUsc: { soja: [] }, fx: [] },
      crop: 'soja',
    })!
    // market 110: each fixing sells 2 × 10.000 bu at 100 vs 110 = −10¢ × 20.000 bu ÷ 100 × R$ 5 = −R$ 10.000; 5 fixings
    expect(hedgeOpMoney({ ...op, qty: 10_000 }, spec, 110, 5).projectedBrl).toBeCloseTo(-50_000, 6)
    // market 90: only 1x (10.000 bu): +10¢ × 10.000 ÷ 100 × 5 = R$ 5.000 per fixing
    expect(hedgeOpMoney({ ...op, qty: 10_000 }, spec, 90, 5).projectedBrl).toBeCloseTo(25_000, 6)
  })
})
