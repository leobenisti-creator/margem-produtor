import {
  EMPTY_HEDGE_OP,
  accumExpiryExtraUnits,
  accumFixingQtys,
  accumFixingUnits,
  activeHedge,
  coverOps,
  hedgeBreakdown,
  hedgeOpMoney,
  hedgeOpProblem,
  hedgeUnitPayoff,
  opStatus,
  type Accum,
  type HedgeOp,
  type HedgeSpec,
} from './hedge'
import { structureRisks, barrierRisks, cbotCoverSplit } from './barrierRisk'
import type { DailyPoint, MarketHistory } from './history'

/**
 * The accumulator structures of the HUB, seen by the producer (sold) and by the consumer (bought, the mirror):
 * floor/ceiling, suspension, knock-out, knock-out with parachute, each with the double (per period / at expiry), the
 * double protection level and the accelerator (a fixed gain, a digital option, that REPLACES the result), plus call/put
 * spreads. Prices in US¢/bu; E = enhancement level. Every number is worked out by hand in the comments.
 */

const op = (p: Partial<HedgeOp>): HedgeOp => ({ id: 'op-1', ...EMPTY_HEDGE_OP, ...p })
const pts = (rows: [string, number][]): DailyPoint[] => rows.map(([date, settle]) => ({ date, settle }))

/** An accumulator on 5 Mondays (2, 9, 16, 23, 30 Mar 2026), 10.000 bu per fixing, enhancement level 100. */
type AccOverrides = Omit<Partial<HedgeOp>, 'accum'> & { accum?: Partial<Accum> }
const acc = (p: AccOverrides = {}): HedgeOp => {
  const { accum, ...rest } = p
  return op({
    kind: 'accumulator',
    side: 'vendido',
    qty: 10_000,
    strike: 100,
    startDate: '2026-03-02',
    maturityDate: '2026-03-30',
    ...rest,
    accum: { frequency: 'semanal', ...accum },
  })
}
const spec = (o: HedgeOp | HedgeOp[], today: string, history?: MarketHistory): HedgeSpec => {
  const s = activeHedge(Array.isArray(o) ? o : [o], 5, { today, history, crop: 'soja' })
  if (!s) throw new Error('invalid op: ' + hedgeOpProblem(Array.isArray(o) ? o[0] : o))
  return s
}
/** One unit (1 US¢/bu) of one fixing = 10.000 bu / 100 × R$ 5 = R$ 500. */
const BRL_PER_UNIT = 500
const projected = (o: HedgeOp, cbot: number) => hedgeOpMoney(o, spec(o, '2026-03-01'), cbot, 5).projectedBrl

describe('accumFixingUnits: producer (sold), enhancement level 100', () => {
  it('floor x1 (floor 80): sells at 100 above the floor, at the floor at or below it', () => {
    const o = acc({ floorLevel: 80 })
    expect(accumFixingUnits(o, 110)).toBe(-10) // sold at 100 with the market at 110
    expect(accumFixingUnits(o, 100)).toBe(0)
    expect(accumFixingUnits(o, 90)).toBe(10)
    expect(accumFixingUnits(o, 80)).toBe(0) // at the floor: sold at 80 = the settle
    expect(accumFixingUnits(o, 75)).toBe(5) // sold at the floor (80) with the market at 75
  })

  it('floor x2 (double per period): 2x at or above the enhancement level only', () => {
    const o = acc({ floorLevel: 80, accum: { double: 'periodo' } })
    expect(accumFixingUnits(o, 110)).toBe(-20) // (100 − 110) × 2
    expect(accumFixingUnits(o, 100)).toBe(0)
    expect(accumFixingUnits(o, 90)).toBe(10) // between the floor and 100: 1x
    expect(accumFixingUnits(o, 75)).toBe(5) // at the floor level: 1x
  })

  it('suspension (80): nothing priced at or below the level', () => {
    const o = acc({ accum: { protection: 'suspensao', suspension: 80 } })
    expect(accumFixingUnits(o, 110)).toBe(-10)
    expect(accumFixingUnits(o, 90)).toBe(10)
    expect(accumFixingUnits(o, 80)).toBe(0)
    expect(accumFixingUnits(o, 70)).toBe(0)
    const x2 = acc({ accum: { protection: 'suspensao', suspension: 80, double: 'periodo' } })
    expect(accumFixingUnits(x2, 110)).toBe(-20)
    expect(accumFixingUnits(x2, 90)).toBe(10)
    expect(accumFixingUnits(x2, 70)).toBe(0)
  })

  it('knock-out: the fixing result is the plain sale at 100 (2x on the bad side with the double)', () => {
    const ko = acc({ barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'ko' } })
    expect(accumFixingUnits(ko, 110)).toBe(-10)
    expect(accumFixingUnits(ko, 90)).toBe(10)
    const x2 = acc({ barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'ko', double: 'periodo' } })
    expect(accumFixingUnits(x2, 110)).toBe(-20)
    expect(accumFixingUnits(x2, 90)).toBe(10)
  })

  it('double protection (120): between 100 and 120 the period stays 1x; from 120 it is 2x', () => {
    const o = acc({ floorLevel: 80, accum: { double: 'periodo', doubleProtection: 120 } })
    expect(accumFixingUnits(o, 110)).toBe(-10)
    expect(accumFixingUnits(o, 119)).toBe(-19)
    expect(accumFixingUnits(o, 120)).toBe(-40) // (100 − 120) × 2
    expect(accumFixingUnits(o, 125)).toBe(-50)
  })

  it('accelerator (110): a FIXED gain of 10 replaces the result while the market is below 100; the bad side is unchanged', () => {
    const o = acc({ barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'ko', accelerator: 110 } })
    expect(accumFixingUnits(o, 99)).toBe(10) // not 1
    expect(accumFixingUnits(o, 90)).toBe(10) // not 10 by coincidence: same at 85
    expect(accumFixingUnits(o, 85)).toBe(10)
    expect(accumFixingUnits(o, 100)).toBe(0) // at the level is the bad side: (100 − 100)
    expect(accumFixingUnits(o, 110)).toBe(-10)
    const x2 = acc({ barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'ko', accelerator: 110, double: 'periodo' } })
    expect(accumFixingUnits(x2, 110)).toBe(-20) // the double still hits the bad side
    expect(accumFixingUnits(x2, 90)).toBe(10)
  })

  it('accelerator with a floor: the gain is fixed only between the floor and 100; past the floor it sells at the floor', () => {
    const o = acc({ floorLevel: 80, accum: { accelerator: 110 } })
    expect(accumFixingUnits(o, 85)).toBe(10)
    expect(accumFixingUnits(o, 80)).toBe(0)
    expect(accumFixingUnits(o, 75)).toBe(5)
  })

  it('accelerator with suspension: fixed gain above the level, nothing below it', () => {
    const o = acc({ accum: { protection: 'suspensao', suspension: 80, accelerator: 110 } })
    expect(accumFixingUnits(o, 90)).toBe(10)
    expect(accumFixingUnits(o, 80)).toBe(0)
  })
})

describe('accumFixingUnits: consumer (bought) is the mirror', () => {
  const consumer = (p: AccOverrides) => acc({ side: 'comprado', ...p })

  it('ceiling x1 (120): buys at 100 below the ceiling, at the ceiling at or above it', () => {
    const o = consumer({ floorLevel: 120 })
    expect(accumFixingUnits(o, 90)).toBe(-10) // buys at 100 with the market at 90
    expect(accumFixingUnits(o, 100)).toBe(0)
    expect(accumFixingUnits(o, 110)).toBe(10)
    expect(accumFixingUnits(o, 120)).toBe(0)
    expect(accumFixingUnits(o, 125)).toBe(5) // bought at the ceiling (120) with the market at 125
  })

  it('x2: doubles at or BELOW the enhancement level', () => {
    const o = consumer({ floorLevel: 120, accum: { double: 'periodo' } })
    expect(accumFixingUnits(o, 90)).toBe(-20)
    expect(accumFixingUnits(o, 110)).toBe(10)
    expect(accumFixingUnits(o, 130)).toBe(10) // 130 − 120 = 10, 1x
  })

  it('suspension (120): nothing priced at or above the level', () => {
    const o = consumer({ accum: { protection: 'suspensao', suspension: 120 } })
    expect(accumFixingUnits(o, 110)).toBe(10)
    expect(accumFixingUnits(o, 120)).toBe(0)
    expect(accumFixingUnits(o, 130)).toBe(0)
  })

  it('double protection (80) and accelerator (90): both below 100 for the consumer', () => {
    const dp = consumer({ floorLevel: 120, accum: { double: 'periodo', doubleProtection: 80 } })
    expect(accumFixingUnits(dp, 90)).toBe(-10)
    expect(accumFixingUnits(dp, 80)).toBe(-40) // (80 − 100) × 2, bought at 100
    const ac = consumer({ barrier: { type: 'ko', price: 120, dir: 'alta' }, accum: { protection: 'ko', accelerator: 90 } })
    expect(accumFixingUnits(ac, 110)).toBe(10) // fixed gain of 100 − 90
    expect(accumFixingUnits(ac, 90)).toBe(-10)
  })
})

describe('double at expiry', () => {
  it('adds one more full volume (fixings × the period quantity) at the enhancement level, only on the bad side', () => {
    const o = acc({ floorLevel: 80, accum: { double: 'vencimento' } })
    expect(accumExpiryExtraUnits(o, 110, 5)).toBe(-50) // (100 − 110) × 5 fixings
    expect(accumExpiryExtraUnits(o, 100, 5)).toBe(0)
    expect(accumExpiryExtraUnits(o, 90, 5)).toBe(0) // good side: nothing extra
    // the fixings themselves stay 1x
    expect(accumFixingUnits(o, 110)).toBe(-10)
    const consumer = acc({ side: 'comprado', floorLevel: 120, accum: { double: 'vencimento' } })
    expect(accumExpiryExtraUnits(consumer, 90, 5)).toBe(-50)
    expect(accumExpiryExtraUnits(consumer, 110, 5)).toBe(0)
    // other doubles and the other kinds have no expiry event
    expect(accumExpiryExtraUnits(acc({ floorLevel: 80, accum: { double: 'periodo' } }), 110, 5)).toBe(0)
    expect(accumExpiryExtraUnits(acc({ floorLevel: 80 }), 110, 5)).toBe(0)
  })

  it('honours the double protection level', () => {
    const o = acc({ floorLevel: 80, accum: { double: 'vencimento', doubleProtection: 120 } })
    expect(accumExpiryExtraUnits(o, 110, 5)).toBe(0)
    expect(accumExpiryExtraUnits(o, 120, 5)).toBe(-100) // (100 − 120) × 5
  })
})

describe('money of an accumulator not started yet (5 fixings, everything at the scenario)', () => {
  it('floor x1 at 90: 5 × (+10) × R$ 500', () => {
    expect(projected(acc({ floorLevel: 80 }), 90)).toBeCloseTo(5 * 10 * BRL_PER_UNIT, 6) // R$ 25.000
  })

  it('floor x2 at 110: 5 × (−20) × R$ 500', () => {
    expect(projected(acc({ floorLevel: 80, accum: { double: 'periodo' } }), 110)).toBeCloseTo(-5 * 20 * BRL_PER_UNIT, 6) // −R$ 50.000
  })

  it('suspension at 70: nothing is priced, nothing is earned', () => {
    expect(projected(acc({ accum: { protection: 'suspensao', suspension: 80 } }), 70)).toBe(0)
  })

  it('accelerator: a fixed R$ 5.000 per fixing, whatever the price inside the band', () => {
    const o = acc({ barrier: { type: 'ko', price: 60, dir: 'baixa' }, accum: { protection: 'ko', accelerator: 110 } })
    expect(projected(o, 95)).toBeCloseTo(5 * 10 * BRL_PER_UNIT, 6)
    expect(projected(o, 85)).toBeCloseTo(5 * 10 * BRL_PER_UNIT, 6)
  })

  it('double at expiry: the extra volume on the bad side, 5 fixings × 10.000 bu', () => {
    const o = acc({ floorLevel: 80, accum: { double: 'vencimento' } })
    // fixings 5 × (−10) = −50 units, extra (100 − 110) × 5 = −50 units: −100 units × R$ 500 = −R$ 50.000
    expect(projected(o, 110)).toBeCloseTo(-100 * BRL_PER_UNIT, 6)
    // good side: only the fixings
    expect(projected(o, 90)).toBeCloseTo(5 * 10 * BRL_PER_UNIT, 6)
  })

  it('consumer: the mirror of the producer in money', () => {
    const o = acc({ side: 'comprado', floorLevel: 120 })
    expect(projected(o, 110)).toBeCloseTo(5 * 10 * BRL_PER_UNIT, 6) // buys at 100 with the market at 110
    expect(projected(acc({ side: 'comprado', floorLevel: 120, accum: { double: 'periodo' } }), 90)).toBeCloseTo(
      -5 * 20 * BRL_PER_UNIT,
      6,
    )
  })

  it('knock-out touched at the scenario cancels everything (and the double at expiry with it); a parachute sells the rest', () => {
    const ko = acc({ barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'ko', double: 'vencimento' } })
    expect(projected(ko, 70)).toBe(0)
    expect(projected(ko, 90)).toBeCloseTo((5 * 10 + 0) * BRL_PER_UNIT, 6) // no knock-out: 5 fixings, no extra on the good side
    const para = acc({
      barrier: { type: 'ko', price: 80, dir: 'baixa' },
      accum: { protection: 'ko-paraquedas', parachute: 60 },
    })
    // touched at 70: the 5 fixings are sold at the parachute (60 − 70 = −10 each)
    expect(projected(para, 70)).toBeCloseTo(-5 * 10 * BRL_PER_UNIT, 6)
    expect(projected(para, 90)).toBeCloseTo(5 * 10 * BRL_PER_UNIT, 6) // not touched
    const consumerPara = acc({
      side: 'comprado',
      barrier: { type: 'ko', price: 120, dir: 'alta' },
      accum: { protection: 'ko-paraquedas', parachute: 140 },
    })
    // touched at 130: buys the rest at the parachute 140, market 130: −10 each
    expect(projected(consumerPara, 130)).toBeCloseTo(-5 * 10 * BRL_PER_UNIT, 6)
  })
})

describe('with the price history', () => {
  const fx = pts([
    ['2026-03-02', 5],
    ['2026-03-09', 5],
    ['2026-03-16', 5],
    ['2026-03-23', 5],
    ['2026-03-30', 5],
  ])
  const hist = (rows: [string, number][]): MarketHistory => ({ cbotUsc: { soja: pts(rows) }, fx })

  it('knock-out with parachute, long after: the cancelled fixings were sold at the parachute (70) at their real settles', () => {
    const h = hist([
      ['2026-03-02', 95],
      ['2026-03-09', 90],
      ['2026-03-16', 78], // ≤ 80: knock-out; that fixing does not count as an accumulation
      ['2026-03-23', 82],
      ['2026-03-30', 85],
    ])
    const o = acc({
      barrier: { type: 'ko', price: 80, dir: 'baixa' },
      accum: { protection: 'ko-paraquedas', parachute: 70 },
    })
    const s = spec(o, '2026-03-31', h)
    expect(opStatus(o, s)).toMatchObject({
      state: 'vencida', // it did not "fall": the rest was sold at the parachute and it is over
      barrierDate: '2026-03-16',
      fixingsTotal: 2,
      fixingsDone: 2,
      parachuteLeft: 0,
      coverQty: 0,
    })
    const m = hedgeOpMoney(o, s, 0, 5)
    // accumulated: (100 − 95) + (100 − 90) = 15; parachute: (70 − 78) + (70 − 82) + (70 − 85) = −35; total −20 × R$ 500
    expect(m.realizedBrl).toBeCloseTo(-20 * BRL_PER_UNIT, 6)
    expect(m.projectedBrl).toBe(0)
    // without the parachute the knock-out simply ends it and keeps what was accumulated
    const ko = acc({ barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'ko' } })
    const sKo = spec(ko, '2026-03-31', h)
    expect(opStatus(ko, sKo).state).toBe('derrubada')
    expect(hedgeOpMoney(ko, sKo, 0, 5).realizedBrl).toBeCloseTo(15 * BRL_PER_UNIT, 6)
  })

  it('knock-out with parachute, in the middle: the parachute fixings already done are realized, the rest follows the scenario and still covers', () => {
    const h = hist([
      ['2026-03-02', 95],
      ['2026-03-09', 90],
      ['2026-03-16', 78],
    ])
    const o = acc({
      barrier: { type: 'ko', price: 80, dir: 'baixa' },
      accum: { protection: 'ko-paraquedas', parachute: 70 },
    })
    const s = spec(o, '2026-03-18', h)
    expect(opStatus(o, s)).toMatchObject({
      state: 'aberta',
      fixingsLeft: 0,
      parachuteLeft: 2, // 23 and 30 Mar
      coverQty: 2 * 10_000, // still sells the rest: it protects
    })
    const m = hedgeOpMoney(o, s, 85, 5)
    // realized: 15 (accumulated) + (70 − 78) = 7 units; at the scenario 85: 2 × (70 − 85) = −30 units
    expect(m.realizedBrl).toBeCloseTo(7 * BRL_PER_UNIT, 6)
    expect(m.projectedBrl).toBeCloseTo(-30 * BRL_PER_UNIT, 6)
  })

  it('double at expiry: the extra volume is settled at the last fixing\'s real settle', () => {
    const h = hist([
      ['2026-03-02', 95],
      ['2026-03-09', 90],
      ['2026-03-16', 100],
      ['2026-03-23', 110],
      ['2026-03-30', 105],
    ])
    const o = acc({ floorLevel: 80, accum: { double: 'vencimento' } })
    const s = spec(o, '2026-04-02', h)
    // fixings: 5 + 10 + 0 − 10 − 5 = 0; extra at 105: (100 − 105) × 5 = −25 units
    expect(hedgeOpMoney(o, s, 0, 5).realizedBrl).toBeCloseTo(-25 * BRL_PER_UNIT, 6)
    expect(hedgeOpMoney(o, s, 0, 5).projectedBrl).toBe(0)
  })

  it('double at expiry is cancelled by a knock-out that already happened', () => {
    const h = hist([
      ['2026-03-02', 95],
      ['2026-03-09', 75], // knock-out
      ['2026-03-16', 100],
      ['2026-03-23', 110],
      ['2026-03-30', 105],
    ])
    const o = acc({
      barrier: { type: 'ko', price: 80, dir: 'baixa' },
      accum: { protection: 'ko', double: 'vencimento' },
    })
    const s = spec(o, '2026-04-02', h)
    // only the 2 Mar fixing counts: 5 units, no extra volume
    expect(hedgeOpMoney(o, s, 0, 5).realizedBrl).toBeCloseTo(5 * BRL_PER_UNIT, 6)
  })

  it('daily frequency: one fixing per CBOT trading day', () => {
    const o = acc({ maturityDate: '2026-03-06', accum: { frequency: 'diario' }, floorLevel: 80 })
    expect(opStatus(o, spec(o, '2026-03-01')).fixingsTotal).toBe(5) // Mon 2 to Fri 6
  })

  it('monthly frequency: one fixing per month, on the chosen day', () => {
    const o = acc({ maturityDate: '2026-06-30', accum: { frequency: 'mensal', day: 15 }, floorLevel: 80 })
    expect(opStatus(o, spec(o, '2026-03-01')).fixingsTotal).toBe(4) // 16 Mar (15 is a Sunday), 15 Apr, 15 May, 15 Jun
  })
})

describe('what still protects (coverOps)', () => {
  it('the consumer\'s accumulator becomes a BOUGHT future (it adds exposure); the producer\'s a sold one', () => {
    const producer = acc({ id: 'p', floorLevel: 80 })
    const consumer = acc({ id: 'c', side: 'comprado', floorLevel: 120 })
    const s = spec([producer, consumer], '2026-03-01')
    const out = coverOps([producer, consumer], s)
    expect(out.find((o) => o.id === 'p')).toMatchObject({ kind: 'futuro', side: 'vendido', qty: 50_000 })
    expect(out.find((o) => o.id === 'c')).toMatchObject({ kind: 'futuro', side: 'comprado', qty: 50_000 })
  })

  it('a spread is not counted as cover (it protects only between its strikes)', () => {
    const spread = op({
      kind: 'put-spread',
      side: 'comprado',
      qty: 50_000,
      strike: 100,
      upperStrike: 120,
      premium: 5,
      maturityDate: '2026-12-31',
    })
    expect(coverOps([spread], spec(spread, '2026-03-01'))).toEqual([])
  })

  it('the knock-out with parachute keeps covering after the knock-out and is not "cover that depends on the barrier"', () => {
    const o = acc({
      barrier: { type: 'ko', price: 80, dir: 'baixa' },
      accum: { protection: 'ko-paraquedas', parachute: 70 },
    })
    const s = spec(o, '2026-03-01')
    expect(cbotCoverSplit(s, 60).barrierSc).toBe(0)
    expect(cbotCoverSplit(s, 60).firmSc).toBeGreaterThan(0)
    const [risk] = barrierRisks(s, 95, 60)
    expect(risk).toMatchObject({ atRisk: false, parachuteUsc: 70 })
    // a plain knock-out still is
    const ko = acc({ barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'ko' } })
    expect(cbotCoverSplit(spec(ko, '2026-03-01'), 60).barrierSc).toBeGreaterThan(0)
  })

  it('the consumer\'s accumulator is not producer cover in the barrier risk split', () => {
    const o = acc({
      side: 'comprado',
      barrier: { type: 'ko', price: 120, dir: 'alta' },
      accum: { protection: 'ko' },
    })
    const s = spec(o, '2026-03-01')
    expect(cbotCoverSplit(s, 60)).toMatchObject({ firmSc: 0, barrierSc: 0 })
    expect(barrierRisks(s, 105, 60)[0]).toMatchObject({ covers: false, atRisk: false })
  })
})

describe('risk of the double and of the suspension', () => {
  it('lists the double (level, extra sacks) and the suspension of the producer\'s open accumulators', () => {
    const dbl = acc({ id: 'd', floorLevel: 80, accum: { double: 'periodo', doubleProtection: 120 } })
    const sus = acc({ id: 's', accum: { protection: 'suspensao', suspension: 80 } })
    const s = spec([dbl, sus], '2026-03-01')
    const r = structureRisks(s, 100, 60)
    // 5 fixings × 10.000 bu = 50.000 bu ÷ 60 = 833,33 sc each
    expect(r.find((x) => x.kind === 'dobro')).toMatchObject({ id: 'd', levelUsc: 120, reached: false })
    expect(r.find((x) => x.kind === 'dobro')?.sc).toBeCloseTo(50_000 / 60, 6)
    expect(r.find((x) => x.kind === 'suspensao')).toMatchObject({ id: 's', levelUsc: 80, reached: false })
    expect(structureRisks(s, 85, 60).find((x) => x.kind === 'suspensao')?.reached).toBe(false)
    expect(structureRisks(s, 80, 60).find((x) => x.kind === 'suspensao')?.reached).toBe(true)
    expect(structureRisks(s, 125, 60).find((x) => x.kind === 'dobro')?.reached).toBe(true)
  })

  it('ignores the consumer, the dollar and operations without double or suspension', () => {
    const plain = acc({ floorLevel: 80 })
    const consumer = acc({ id: 'c', side: 'comprado', floorLevel: 120, accum: { double: 'periodo' } })
    expect(structureRisks(spec([plain, consumer], '2026-03-01'), 100, 60)).toEqual([])
  })
})

describe('call and put spreads', () => {
  const spread = (kind: 'call-spread' | 'put-spread', side: 'comprado' | 'vendido') =>
    op({ kind, side, qty: 10_000, strike: 100, upperStrike: 120, premium: 5, maturityDate: '2026-12-31' })

  it('call spread bought: 0 below the lower strike, the difference between the strikes, capped at the upper', () => {
    const o = spread('call-spread', 'comprado')
    expect(hedgeUnitPayoff(o, 90)).toBe(0)
    expect(hedgeUnitPayoff(o, 100)).toBe(0)
    expect(hedgeUnitPayoff(o, 110)).toBe(10)
    expect(hedgeUnitPayoff(o, 120)).toBe(20)
    expect(hedgeUnitPayoff(o, 150)).toBe(20)
  })

  it('put spread bought: capped at the upper strike side, 0 above it', () => {
    const o = spread('put-spread', 'comprado')
    expect(hedgeUnitPayoff(o, 130)).toBe(0)
    expect(hedgeUnitPayoff(o, 120)).toBe(0)
    expect(hedgeUnitPayoff(o, 110)).toBe(10)
    expect(hedgeUnitPayoff(o, 100)).toBe(20)
    expect(hedgeUnitPayoff(o, 70)).toBe(20)
  })

  it('sold spreads have the opposite sign', () => {
    expect(hedgeUnitPayoff(spread('call-spread', 'vendido'), 110)).toBe(-10)
    expect(hedgeUnitPayoff(spread('put-spread', 'vendido'), 110)).toBe(-10)
  })

  it('money: the payoff plus the premium paid when bought (once, at the opening)', () => {
    const o = spread('call-spread', 'comprado')
    const m = hedgeOpMoney(o, spec(o, '2026-03-01'), 110, 5)
    // payoff 10¢ × 10.000 bu ÷ 100 × R$ 5 = R$ 5.000; premium −5¢ × 10.000 ÷ 100 × 5 = −R$ 2.500
    expect(m.projectedBrl).toBeCloseTo(5_000, 6)
    expect(m.premiumBrl).toBeCloseTo(-2_500, 6)
    expect(m.realizedBrl + m.projectedBrl).toBeCloseTo(2_500, 6)
    const sold = spread('put-spread', 'vendido')
    const ms = hedgeOpMoney(sold, spec(sold, '2026-03-01'), 110, 5)
    expect(ms.realizedBrl + ms.projectedBrl).toBeCloseTo(-5_000 + 2_500, 6) // −10¢ payoff, +5¢ premium received
  })

  it('a spread closed early settles by the typed premium like an option', () => {
    const o = { ...spread('call-spread', 'comprado'), closedDate: '2026-03-10', closePrice: 12 }
    const m = hedgeOpMoney(o, spec(o, '2026-03-20'), 150, 5)
    // paid 5, sold back at 12: (12 − 5)¢ × 10.000 ÷ 100 × 5 = R$ 3.500
    expect(m.realizedBrl + m.projectedBrl).toBeCloseTo(3_500, 6)
  })
})

describe('validation of the structures', () => {
  const problem = (o: HedgeOp) => hedgeOpProblem(o)

  it('producer: every level sits on the correct side of the enhancement level', () => {
    expect(problem(acc({ floorLevel: 80 }))).toBeNull()
    expect(problem(acc({ floorLevel: 100 }))).toMatch(/abaixo/)
    expect(problem(acc({}))).toMatch(/piso/)
    expect(problem(acc({ accum: { protection: 'suspensao' } }))).toMatch(/suspensão/)
    expect(problem(acc({ accum: { protection: 'suspensao', suspension: 100 } }))).toMatch(/abaixo/)
    expect(problem(acc({ accum: { protection: 'suspensao', suspension: 80 } }))).toBeNull()
  })

  it('consumer: the mirror (ceiling and suspension above, accelerator below)', () => {
    expect(problem(acc({ side: 'comprado', floorLevel: 120 }))).toBeNull()
    expect(problem(acc({ side: 'comprado', floorLevel: 80 }))).toMatch(/teto.*acima/)
    expect(problem(acc({ side: 'comprado', accum: { protection: 'suspensao', suspension: 80 } }))).toMatch(/acima/)
    expect(problem(acc({ side: 'comprado', floorLevel: 120, accum: { accelerator: 90 } }))).toBeNull()
    expect(problem(acc({ side: 'comprado', floorLevel: 120, accum: { accelerator: 110 } }))).toMatch(/abaixo/)
  })

  it('knock-out needs the barrier; the others must not have one; the parachute needs its level', () => {
    expect(problem(acc({ accum: { protection: 'ko' } }))).toMatch(/knock-out/)
    expect(problem(acc({ floorLevel: 80, barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'piso' } }))).toMatch(
      /não tem knock-out/,
    )
    const ko = { barrier: { type: 'ko' as const, price: 80, dir: 'baixa' as const } }
    expect(problem(acc({ ...ko, accum: { protection: 'ko-paraquedas' } }))).toMatch(/paraquedas/)
    expect(problem(acc({ ...ko, accum: { protection: 'ko-paraquedas', parachute: 70 } }))).toBeNull()
  })

  it('accelerator: producer above the enhancement level; the double protection needs a double and the bad side', () => {
    expect(problem(acc({ floorLevel: 80, accum: { accelerator: 110 } }))).toBeNull()
    expect(problem(acc({ floorLevel: 80, accum: { accelerator: 90 } }))).toMatch(/acima/)
    expect(problem(acc({ floorLevel: 80, accum: { doubleProtection: 120 } }))).toMatch(/só vale com dobro/)
    expect(problem(acc({ floorLevel: 80, accum: { double: 'periodo', doubleProtection: 90 } }))).toMatch(/acima/)
    expect(problem(acc({ floorLevel: 80, accum: { double: 'periodo', doubleProtection: 120 } }))).toBeNull()
  })

  it('older saves keep working: no protection typed = knock-out when there is a barrier, else floor/ceiling', () => {
    const oldFloor = op({
      kind: 'accumulator',
      side: 'vendido',
      qty: 10_000,
      strike: 100,
      floorLevel: 80,
      startDate: '2026-03-02',
      maturityDate: '2026-03-30',
      accum: { frequency: 'semanal' },
    })
    expect(problem(oldFloor)).toBeNull()
    expect(accumFixingUnits(oldFloor, 75)).toBe(5)
    const oldKo = { ...oldFloor, floorLevel: undefined, barrier: { type: 'ko' as const, price: 80, dir: 'baixa' as const } }
    expect(problem(oldKo)).toBeNull()
  })

  it('spreads: two strikes, upper above lower, no barrier, grains only', () => {
    const base = { kind: 'call-spread' as const, side: 'comprado' as const, qty: 10_000, strike: 100, premium: 5 }
    expect(problem(op({ ...base, upperStrike: 120 }))).toBeNull()
    expect(problem(op({ ...base }))).toMatch(/strike superior/)
    expect(problem(op({ ...base, upperStrike: 100 }))).toMatch(/acima do strike inferior/)
    expect(problem(op({ ...base, upperStrike: 120, barrier: { type: 'ko', price: 90, dir: 'baixa' }, startDate: '2026-03-02' }))).toMatch(
      /não tem barreira/,
    )
    expect(problem(op({ ...base, upperStrike: 120, asset: 'dolar' }))).toMatch(/soja ou milho/)
    expect(problem(op({ kind: 'put', side: 'comprado', qty: 10_000, strike: 100, upperStrike: 120 }))).toMatch(/Só o spread/)
  })
})

describe('the label of each operation in the DRE', () => {
  it('an accumulator says its structure and whose it is; the others keep their label', () => {
    const ko = acc({
      barrier: { type: 'ko', price: 80, dir: 'baixa' },
      accum: { protection: 'ko-paraquedas', parachute: 70, double: 'periodo', accelerator: 110 },
    })
    const consumer = acc({ id: 'c', side: 'comprado', floorLevel: 120, accum: { double: 'vencimento' } })
    const fut = op({ id: 'f', kind: 'futuro', side: 'vendido', qty: 5000, strike: 100, maturityDate: '2026-03-30' })
    const s = spec([ko, consumer, fut], '2026-03-01')
    const labels = hedgeBreakdown(s, 100, 5).map((l) => l.label)
    expect(labels[0]).toBe('Soja · accumulator KO + paraquedas x2 + acelerador produtor · 30/03/2026')
    expect(labels[1]).toBe('Soja · accumulator floor/ceiling x2 no vencimento consumidor · 30/03/2026')
    expect(labels[2]).toBe('Soja · futuro vendido · 30/03/2026')
  })
})

describe('whole lots, fixings already done, knock-out state and the double at expiry', () => {
  it('10 lots in 3 fixings are split in whole lots, 4 + 3 + 3, and the total is kept', () => {
    const o = acc({ accum: { totalLots: 10 }, qty: 0, lotSize: 5000 })
    expect(accumFixingQtys(o, 3)).toEqual([20_000, 15_000, 15_000])
    expect(accumFixingQtys(o, 3).reduce((s, q) => s + q, 0)).toBe(10 * 5000)
    // without a total (typed per fixing) every fixing has the same quantity
    expect(accumFixingQtys(acc({ qty: 10_000 }), 3)).toEqual([10_000, 10_000, 10_000])
  })

  it('fixings already done are capped at the ones dated up to today (a larger typed count does not count the future)', () => {
    // Mondays 2, 9, 16, 23, 30 Mar; today 18 Mar: only 3 have happened, even if 5 are typed.
    const history: MarketHistory = {
      cbotUsc: { soja: pts([['2026-03-02', 90], ['2026-03-09', 90], ['2026-03-16', 90]]) },
      fx: pts([['2026-03-02', 5], ['2026-03-09', 5], ['2026-03-16', 5]]),
    }
    const o = acc({ floorLevel: 80, accum: { fixingsDone: 5 } })
    expect(opStatus(o, spec(o, '2026-03-18', history))).toMatchObject({ fixingsTotal: 5, fixingsDone: 3, fixingsLeft: 2 })
  })

  it('a knock-out the scenario reaches shows as "derrubada" in the breakdown, with the same R$ (zero)', () => {
    // Producer: KO de baixa at 80; the scenario CBOT 70 is through it, nothing is left to trade.
    const o = acc({ barrier: { type: 'ko', price: 80, dir: 'baixa' }, accum: { protection: 'ko' } })
    const s = spec(o, '2026-03-01')
    const down = hedgeBreakdown(s, 70, 5)[0]
    expect(down).toMatchObject({ state: 'derrubada', brl: 0 })
    expect(hedgeBreakdown(s, 90, 5)[0].state).toBe('aberta')
  })

  it('the double at expiry is a structural risk: the extra volume (the whole contract) is shown', () => {
    // 5 fixings x 10.000 bu = 50.000 bu; the extra volume at the last fixing is one more full volume (÷ 60 = sacks).
    const o = acc({ floorLevel: 80, accum: { double: 'vencimento' } })
    const risks = structureRisks(spec(o, '2026-03-01'), 110, 60)
    expect(risks).toContainEqual(expect.objectContaining({ id: 'op-1', kind: 'dobro', sc: 50_000 / 60 }))
  })
})
