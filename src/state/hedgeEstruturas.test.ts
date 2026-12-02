import { accumProtection, EMPTY_HEDGE_OP, hedgeOpProblem, type HedgeOp } from '../engine/hedge'
import { legacyState } from '../test/helpers'
import { applyHedgePatch, isStoredHedgeOp } from './hedge'
import { loadState, saveState } from './persist'
import { reducer } from './reducer'
import type { Action } from './types'

beforeEach(() => localStorage.clear())

const run = (...actions: Action[]) => actions.reduce(reducer, legacyState())
const base: HedgeOp = { id: 'op-1', ...EMPTY_HEDGE_OP }
const accumulator = (): HedgeOp =>
  applyHedgePatch(base, {
    kind: 'accumulator',
    qty: 10_000,
    strike: 100,
    startDate: '2026-03-02',
    maturityDate: '2026-03-30',
    accum: { frequency: 'semanal', protection: 'piso' },
  })!

describe('accumulator patch: each protection keeps only its own level', () => {
  it('floor/ceiling keeps the floor level; knock-out drops it and takes the barrier; back to floor drops the barrier', () => {
    const floor = applyHedgePatch(accumulator(), { floorLevel: 80 })!
    expect(floor.floorLevel).toBe(80)
    const ko = applyHedgePatch(floor, {
      accum: { ...floor.accum!, protection: 'ko' },
      barrier: { type: 'ko', price: 80, dir: 'baixa' },
    })!
    expect(ko.floorLevel).toBeUndefined()
    expect(ko.barrier).toEqual({ type: 'ko', price: 80, dir: 'baixa' })
    const back = applyHedgePatch(ko, { accum: { ...ko.accum!, protection: 'piso' }, barrier: null })!
    expect(back.barrier).toBeUndefined()
    expect(back.floorLevel).toBeUndefined()
  })

  it('a barrier is dropped when the protection has no knock-out, even if the patch brings one', () => {
    const o = applyHedgePatch(accumulator(), { barrier: { type: 'ko', price: 80, dir: 'baixa' } })!
    // protection is explicitly floor/ceiling: the stray barrier cannot make it a knock-out
    expect(accumProtection(o)).toBe('piso')
    expect(o.barrier).toBeUndefined()
  })

  it('suspension and parachute levels are cleared when the protection changes', () => {
    const sus = applyHedgePatch(accumulator(), { accum: { frequency: 'semanal', protection: 'suspensao', suspension: 80 } })!
    expect(sus.accum?.suspension).toBe(80)
    const para = applyHedgePatch(sus, {
      accum: { ...sus.accum!, protection: 'ko-paraquedas', parachute: 70 },
      barrier: { type: 'ko', price: 80, dir: 'baixa' },
    })!
    expect(para.accum).toMatchObject({ protection: 'ko-paraquedas', parachute: 70 })
    expect(para.accum?.suspension).toBeUndefined()
    const ko = applyHedgePatch(para, { accum: { ...para.accum!, protection: 'ko' } })!
    expect(ko.accum?.parachute).toBeUndefined()
    expect(ko.barrier).toBeDefined()
  })

  it('the double protection level goes away together with the double; the accelerator stays', () => {
    const o = applyHedgePatch(accumulator(), {
      floorLevel: 80,
      accum: { frequency: 'semanal', protection: 'piso', double: 'periodo', doubleProtection: 120, accelerator: 110 },
    })!
    expect(o.accum).toMatchObject({ double: 'periodo', doubleProtection: 120, accelerator: 110 })
    const { double, doubleProtection, ...noDouble } = o.accum!
    void double
    void doubleProtection
    const cleared = applyHedgePatch(o, { accum: noDouble })!
    expect(cleared.accum?.double).toBeUndefined()
    expect(cleared.accum?.doubleProtection).toBeUndefined()
    expect(cleared.accum?.accelerator).toBe(110)
  })

  it('the client (side) is free: producer = sold, consumer = bought; the accumulator never forces it', () => {
    const consumer = applyHedgePatch(accumulator(), { side: 'comprado' })!
    expect(consumer.side).toBe('comprado')
    expect(applyHedgePatch(consumer, { qty: 5_000 })?.side).toBe('comprado')
    expect(applyHedgePatch(consumer, { side: 'vendido' })?.side).toBe('vendido')
  })

  it('a full producer structure is valid, and the same levels are not valid for the consumer', () => {
    const o = applyHedgePatch(accumulator(), {
      floorLevel: 80,
      accum: { frequency: 'diario', protection: 'piso', double: 'vencimento', doubleProtection: 120, accelerator: 110 },
    })!
    expect(hedgeOpProblem(o)).toBeNull()
    expect(hedgeOpProblem({ ...o, side: 'comprado' })).not.toBeNull()
  })
})

describe('spread patch', () => {
  it('a spread keeps its upper strike and drops barriers; leaving the spread drops the upper strike', () => {
    const s = applyHedgePatch(base, {
      kind: 'call-spread',
      side: 'comprado',
      qty: 10_000,
      strike: 100,
      upperStrike: 120,
      premium: 5,
      barrier: { type: 'ko', price: 90, dir: 'baixa' },
    })!
    expect(s).toMatchObject({ kind: 'call-spread', strike: 100, upperStrike: 120 })
    expect(s.barrier).toBeUndefined()
    expect(hedgeOpProblem(s)).toBeNull()
    expect(applyHedgePatch(s, { kind: 'put-spread' })?.upperStrike).toBe(120)
    expect(applyHedgePatch(s, { kind: 'put' })?.upperStrike).toBeUndefined()
    expect(applyHedgePatch(s, { upperStrike: null })?.upperStrike).toBeUndefined()
    expect(applyHedgePatch(s, { upperStrike: -1 })).toBeNull()
  })

  it('switching to the dollar makes a spread (or an accumulator) a plain future', () => {
    const s = applyHedgePatch(base, { kind: 'put-spread', strike: 100, upperStrike: 120 })!
    const d = applyHedgePatch(s, { asset: 'dolar' })!
    expect(d).toMatchObject({ asset: 'dolar', kind: 'futuro' })
    expect(d.upperStrike).toBeUndefined()
  })
})

describe('saving and loading the new structures', () => {
  it('the accumulator structure and the spread survive a save', () => {
    const acc = applyHedgePatch(accumulator(), {
      side: 'comprado',
      floorLevel: 120,
      accum: {
        frequency: 'diario',
        protection: 'piso',
        double: 'periodo',
        doubleProtection: 80,
        accelerator: 90,
      },
    })!
    const state = run(
      { type: 'addHedgeOp', partial: acc },
      { type: 'addHedgeOp', partial: { kind: 'put-spread', side: 'comprado', qty: 5_000, strike: 100, upperStrike: 120, premium: 4 } },
    )
    saveState(state)
    const loaded = loadState()?.hedgeOps
    expect(loaded).toEqual(state.hedgeOps)
    expect(loaded?.[0].accum).toMatchObject({ protection: 'piso', double: 'periodo', doubleProtection: 80, accelerator: 90 })
    expect(loaded?.[1]).toMatchObject({ kind: 'put-spread', upperStrike: 120 })
  })

  it('a malformed structure discards the saved state', () => {
    const ok = accumulator()
    expect(isStoredHedgeOp(ok)).toBe(true)
    expect(isStoredHedgeOp({ ...ok, accum: { ...ok.accum!, protection: 'booster' } })).toBe(false)
    expect(isStoredHedgeOp({ ...ok, accum: { ...ok.accum!, double: 'sempre' } })).toBe(false)
    expect(isStoredHedgeOp({ ...ok, accum: { ...ok.accum!, accelerator: -1 } })).toBe(false)
    expect(isStoredHedgeOp({ ...ok, upperStrike: -3 })).toBe(false)
    expect(isStoredHedgeOp({ ...ok, kind: 'swap' })).toBe(false)
  })
})
