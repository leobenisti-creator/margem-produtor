import type { ExposureOk } from '../engine/exposure'
import { fmtMoney, fmtNum, fmtPct } from './format'

/**
 * The open dollar, by where it comes from, in sacks, share of the production, US$ and R$. Used by the safra map's
 * card and by the exposure card's dollar detail, so both show the same numbers. Positive = open revenue in dollar,
 * negative = a part that closes it (operations, lock) or a US$ cost still open.
 */
export interface DollarRow {
  key: 'sales' | 'unsold' | 'ops' | 'lock' | 'gross' | 'costs' | 'net'
  label: string
  sc: number | null
  pct: number | null
  usd: number | null
  brl: number | null
  total?: boolean
}

/**
 * sc × US$/sc is the US$ of those sacks; sc × farm price (R$/sc) is the R$ of the same sacks. A cost in US$ is exact in
 * US$ (its sacks are costsUsd ÷ US$/sc), so both currencies agree.
 */
export function dollarRows(exp: ExposureOk, farmPrice: number | null, usdPerSc: number | null): DollarRow[] {
  const d = exp.dollar
  const P = exp.productionSc
  const usdOf = (sc: number | null) => (sc === null || usdPerSc === null ? null : sc * usdPerSc)
  const brlOf = (sc: number | null) => (sc === null || farmPrice === null ? null : sc * farmPrice)
  const row = (key: DollarRow['key'], label: string, sc: number | null, total = false): DollarRow => ({
    key,
    label,
    sc,
    pct: sc === null ? null : sc / P,
    usd: key === 'costs' ? (sc === null ? null : -d.costsUsd) : usdOf(sc),
    brl: brlOf(sc),
    total,
  })
  const costsSc = d.costsSc === null ? null : -d.costsSc
  return [
    row('sales', 'Vendas em US$ com dólar em aberto', d.openSalesSc),
    row('unsold', 'Sacas não vendidas (dólar do cenário)', d.unsoldSc),
    row('ops', 'Operações financeiras que cobrem o dólar', -d.opsSc),
    row('lock', 'Trava de dólar', -d.lockedSc),
    row('gross', 'Receita em dólar em aberto', d.openSc, true),
    row('costs', 'Custo em US$ em aberto', costsSc),
    row('net', 'Líquido em aberto (receita − custo)', d.netSc, true),
  ]
}

/** "+1.234 sc", "−56 sc" (signed), or a dash when unknown. */
export function signedSc(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—'
  return `${v < 0 ? '−' : ''}${fmtNum(Math.abs(v), 0)} sc`
}

export function signedPct(v: number | null, digits = 0): string {
  if (v === null || !Number.isFinite(v)) return '—'
  return `${v < 0 ? '−' : ''}${fmtPct(Math.abs(v), digits)}`
}

/** Signed money in one currency in full, e.g. "−US$ 1.234" or "R$ 56.120". */
export function signedMoney(v: number | null, currency: 'BRL' | 'USD'): string {
  if (v === null || !Number.isFinite(v)) return '—'
  const text = fmtMoney(Math.abs(v), currency)
  return v < 0 ? `−${text}` : text
}
