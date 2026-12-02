import { describe, expect, it } from 'vitest'
import { CROPS } from './crops'
import { costPerHaAt, type FarmInputs } from './calc'
import { soldAvgPriceAt, type SaleTranche } from './sales'

const BPS = CROPS.soja.bushelsPerSack
const line = (usd: number, rate: number) => ({ usdPerHa: usd, boughtPct: 1, boughtRate: rate })
const fi = (costUsd: FarmInputs['costUsd']): FarmInputs => ({
  areaHa: 1000, yieldScHa: 60, costPerHaBrl: 0, freightBrlPerSc: 0, portFeesBrlPerSc: 0, soldPct: 0,
  soldAvgPriceBrl: 0, targetMargin: null, marginBase: 'receita', costUsd, fxLockPct: 0, fxLockRate: 0, costScHa: 0,
})

describe('dollar weighting follows the amount', () => {
  it('costs: 3.000 US$ at 5,50 and 1.000 US$ at 6,00 give R$ 22.500 (weighted by US$), not the simple average 5,75', () => {
    // per ha: 3 US$ x 5,50 + 1 US$ x 6,00 = 22,5 R$/ha on the whole area when expressed per US$ of the same ha
    const perHa = costPerHaAt(fi([line(3, 5.5), line(1, 6)]), 5)
    expect(perHa).toBeCloseTo(3 * 5.5 + 1 * 6, 9) // 22,5
    const implied = (3 * 5.5 + 1 * 6) / (3 + 1)
    expect(implied).toBeCloseTo(5.625, 9) // weighted, not 5,75
    expect(implied).not.toBeCloseTo(5.75, 6)
  })

  it('sales: 10.000 sc at 5,00 and 30.000 sc at 6,00 (US$ 28) give the average weighted by sacks', () => {
    const t = (id: string, sc: number, dollar: number): SaleTranche => ({
      id, volume: sc, volumeUnit: 'sc', price: 28, priceCurrency: 'USD', dollar, marketDollar: null,
    })
    const avg = soldAvgPriceAt([t('a', 10000, 5), t('b', 30000, 6)], 5, BPS)!
    // (10.000 x 140 + 30.000 x 168) / 40.000 = 161 ; the simple average would be 154
    expect(avg).toBeCloseTo((10000 * 140 + 30000 * 168) / 40000, 9)
    expect(avg).not.toBeCloseTo(154, 6)
  })
})
