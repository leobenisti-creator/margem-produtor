import type { DollarRow } from './dollarRows'
import { signedMoney, signedPct, signedSc } from './dollarRows'

/**
 * The open dollar by source: sacks, % of the production, US$ and R$. Shared by the safra map's card and the exposure
 * card, so both show the same rows.
 */
export function DollarBreakdown({ rows, testPrefix }: { rows: DollarRow[]; testPrefix: string }) {
  return (
    <table data-testid={`${testPrefix}-quebra`} className="mt-2 w-full table-auto text-right text-[11.5px]">
      <thead className="text-mut">
        <tr>
          <th scope="col" className="py-0.5 text-left font-medium">Dólar em aberto</th>
          <th scope="col" className="whitespace-nowrap py-0.5 font-medium">Sacas</th>
          <th scope="col" className="whitespace-nowrap py-0.5 font-medium">% safra</th>
          <th scope="col" className="whitespace-nowrap py-0.5 font-medium">US$</th>
          <th scope="col" className="whitespace-nowrap py-0.5 font-medium">R$</th>
        </tr>
      </thead>
      <tbody>
        {rows
          // A part that is zero (no operation, no lock, no US$ cost) is not shown; the totals always are.
          .filter((r) => r.total || r.sc === null || Math.abs(r.sc) > 1e-6)
          .map((r) => (
          <tr key={r.key} data-testid={`${testPrefix}-${r.key}`} className={r.total ? 'font-bold' : ''}>
            <th scope="row" className={`py-0.5 pr-2 text-left ${r.total ? '' : 'font-normal text-mut'}`}>{r.label}</th>
            <td className="num whitespace-nowrap py-0.5 pl-2">{signedSc(r.sc)}</td>
            <td className="num whitespace-nowrap py-0.5 pl-2">{signedPct(r.pct)}</td>
            <td className="num whitespace-nowrap py-0.5 pl-2">{signedMoney(r.usd, 'USD')}</td>
            <td className="num whitespace-nowrap py-0.5 pl-2">{signedMoney(r.brl, 'BRL')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
