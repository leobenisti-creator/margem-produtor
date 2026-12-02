import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DollarBreakdown } from './DollarBreakdown'
import type { DollarRow } from './dollarRows'

const row = (key: DollarRow['key'], sc: number | null, total = false): DollarRow => ({
  key,
  label: key,
  sc,
  pct: sc === null ? null : sc / 10000,
  usd: sc === null ? null : sc * 20,
  brl: sc === null ? null : sc * 100,
  total,
})

describe('DollarBreakdown: zero parts are not shown, totals always are', () => {
  it('hides operations and lock when they are zero, keeps the totals', () => {
    render(
      <DollarBreakdown
        testPrefix="t"
        rows={[row('sales', 3000), row('unsold', 7000), row('ops', 0), row('lock', 0), row('gross', 10000, true), row('costs', 0), row('net', 10000, true)]}
      />,
    )
    expect(screen.queryByTestId('t-ops')).toBeNull()
    expect(screen.queryByTestId('t-lock')).toBeNull()
    expect(screen.queryByTestId('t-costs')).toBeNull()
    expect(screen.getByTestId('t-sales')).toBeInTheDocument()
    expect(screen.getByTestId('t-gross')).toBeInTheDocument()
    expect(screen.getByTestId('t-net')).toBeInTheDocument()
  })

  it('shows operations and lock when they are not zero', () => {
    render(<DollarBreakdown testPrefix="t" rows={[row('ops', -2000), row('lock', -500), row('gross', 7500, true)]} />)
    expect(screen.getByTestId('t-ops')).toBeInTheDocument()
    expect(screen.getByTestId('t-lock')).toBeInTheDocument()
  })
})
