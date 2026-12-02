import { useState } from 'react'
import { useStore } from '../state/StoreProvider'
import { DEFAULT_PORT_FEES_BRL_PER_SC, isCustomBasis, validateInput } from '../state/reducer'
import { scenarioBasisUsc } from '../state/basis'
import { OUTRO_FOB_ID } from '../data/fobPoints'
import { SACK_TON } from '../engine/units'
import { fmtBrl } from './format'
import { NumberField } from './NumberField'
import { UnitPicker } from './UnitNumberField'
import { useResult } from './useResult'

/**
 * The unit of one of the three fields (premium, freight, port/warehouse fees). Each field has its own: the money can
 * be in reais or dollars, per ton or per sack, or in US cents per bushel (the unit of the CBOT).
 */
export type MoneyUnit = 'brl-t' | 'brl-sc' | 'usd-t' | 'usd-sc' | 'usc-bu'

const MONEY_UNITS: { id: MoneyUnit; label: string }[] = [
  { id: 'brl-t', label: 'R$/t' },
  { id: 'brl-sc', label: 'R$/sc' },
  { id: 'usd-t', label: 'US$/t' },
  { id: 'usd-sc', label: 'US$/sc' },
  { id: 'usc-bu', label: 'US¢/bu' },
]

/** Units that need the dollar (and, for US¢/bu, the bushels of the sack) to convert from R$/sc. */
const needsDollar = (u: MoneyUnit): boolean => u !== 'brl-t' && u !== 'brl-sc'

/**
 * R$/sc (what is stored for freight and fees) shown in `unit`. null when the unit needs a dollar that is not usable.
 * US$ = R$ ÷ dollar; per ton = per sack ÷ 0,06 t; US¢/bu = US$/sc ÷ bushels per sack × 100.
 */
export function brlScToUnit(brlPerSc: number, unit: MoneyUnit, fx: number, bushelsPerSack: number): number | null {
  if (needsDollar(unit) && !(Number.isFinite(fx) && fx > 0)) return null
  switch (unit) {
    case 'brl-sc':
      return brlPerSc
    case 'brl-t':
      return brlPerSc / SACK_TON
    case 'usd-sc':
      return brlPerSc / fx
    case 'usd-t':
      return brlPerSc / fx / SACK_TON
    case 'usc-bu':
      return (brlPerSc / fx / bushelsPerSack) * 100
  }
}

/** The inverse: a number typed in `unit` as R$/sc. null when the unit needs a dollar that is not usable. */
export function unitToBrlSc(v: number, unit: MoneyUnit, fx: number, bushelsPerSack: number): number | null {
  if (needsDollar(unit) && !(Number.isFinite(fx) && fx > 0)) return null
  switch (unit) {
    case 'brl-sc':
      return v
    case 'brl-t':
      return v * SACK_TON
    case 'usd-sc':
      return v * fx
    case 'usd-t':
      return v * SACK_TON * fx
    case 'usc-bu':
      return (v / 100) * bushelsPerSack * fx
  }
}

/**
 * A money field with ITS OWN unit button (R$/t, R$/sc, US$/t, US$/sc or US¢/bu). The stored value is always R$/sc (the
 * premium is stored in US¢/bu and arrives here already in R$/sc); picking another unit converts what is shown and never
 * changes what is stored. It starts in the top currency per ton and keeps whatever unit was picked after that.
 */
function UnitMoneyField({
  label,
  brlPerSc,
  validateBrlPerSc,
  onCommitBrlPerSc,
  helper,
}: {
  label: string
  /** Stored value in R$/sc. */
  brlPerSc: number
  validateBrlPerSc: (brlPerSc: number) => string | null
  onCommitBrlPerSc: (brlPerSc: number) => void
  helper?: React.ReactNode
}) {
  // The effective dollar (with the lock), as the chain of the farm price uses it.
  const { currency, fxEff: fx, crop } = useResult()
  const [chosen, setChosen] = useState<MoneyUnit | null>(null)
  const unit: MoneyUnit = chosen ?? (currency === 'USD' ? 'usd-t' : 'brl-t')
  const bps = crop.bushelsPerSack
  const shown = brlScToUnit(brlPerSc, unit, fx, bps)
  const usable = Number.isFinite(fx) && fx > 0
  return (
    <NumberField
      label={label}
      disabled={shown === null}
      value={shown ?? 0}
      unit={
        <UnitPicker
          units={MONEY_UNITS}
          unit={unit}
          title={`${label}: trocar a unidade`}
          canPick={(id) => usable || !needsDollar(id as MoneyUnit)}
          onPick={(id) => setChosen(id as MoneyUnit)}
        />
      }
      validate={(v) => {
        const brl = unitToBrlSc(v, unit, fx, bps)
        return brl === null ? 'Dólar indisponível.' : validateBrlPerSc(brl)
      }}
      onCommit={(v) => {
        const brl = unitToBrlSc(v, unit, fx, bps)
        if (brl !== null) onCommitBrlPerSc(brl)
      }}
      helper={helper}
    />
  )
}

/**
 * The three things that turn the market price into the farm price: premium of the port (stored in US¢/bu as the
 * basis override), freight to the port and port/warehouse fees (stored in R$/sc). Each one has its own unit.
 */
export function FreightFields() {
  const { state, dispatch } = useStore()
  const { farmInputs, crop, fxEff: fx } = useResult()
  const fees = farmInputs.portFeesBrlPerSc
  // The freight starts empty: the producer types it, and 0 is said out loud so it is never read as a reference.
  const noFreight = !(farmInputs.freightBrlPerSc > 0)
  // US¢/bu <-> R$/sc: c/100 × bushels per sack × dollar. "Outro" types it here too (stored as its own base).
  const premiumBrlPerSc = (scenarioBasisUsc(state) / 100) * crop.bushelsPerSack * fx
  const premiumUsable = Number.isFinite(premiumBrlPerSc) && Number.isFinite(fx) && fx > 0
  const toCents = (brl: number) => (brl / (crop.bushelsPerSack * fx)) * 100
  const outro = state.fobId === OUTRO_FOB_ID
  return (
    <div className="mt-2 grid gap-2">
      <div className="grid gap-2.5 sm:grid-cols-3">
        {premiumUsable && (
          <UnitMoneyField
            label="Prêmio do porto"
            brlPerSc={premiumBrlPerSc}
            validateBrlPerSc={(brl) =>
              outro ? (isCustomBasis(toCents(brl)) ? null : 'Digite um número.') : validateInput('basisUsc', toCents(brl))
            }
            onCommitBrlPerSc={(brl) =>
              dispatch(
                outro
                  ? { type: 'setCustomBasis', value: toCents(brl) }
                  : { type: 'override', key: 'basisUsc', value: toCents(brl) },
              )
            }
            helper={
              outro || state.overrides.basisUsc !== undefined ? (
                <span data-testid="premium-derived">equivale a {scenarioBasisUsc(state).toFixed(2).replace('.', ',')} US¢/bu</span>
              ) : (
                <span className="inline-block rounded-full bg-surface2 px-2 py-px text-[11px] text-acc">
                  da praça escolhida
                </span>
              )
            }
          />
        )}
        <UnitMoneyField
          label="Frete até o porto"
          brlPerSc={farmInputs.freightBrlPerSc}
          validateBrlPerSc={(brl) => validateInput('freightBrlPerSc', brl)}
          onCommitBrlPerSc={(brl) => dispatch({ type: 'setInput', key: 'freightBrlPerSc', value: brl })}
          helper={
            <>
              <span data-testid="freight-derived">equivale a {fmtBrl(farmInputs.freightBrlPerSc)}/sc</span>
              {noFreight && <span className="block">Informe o seu frete até o porto: sem ele, a conta não desconta frete.</span>}
            </>
          }
        />
        <UnitMoneyField
          label="Taxas de porto/armazém"
          brlPerSc={fees}
          validateBrlPerSc={(brl) => validateInput('portFeesBrlPerSc', brl)}
          onCommitBrlPerSc={(brl) => dispatch({ type: 'setInput', key: 'portFeesBrlPerSc', value: brl })}
          helper={
            fees === DEFAULT_PORT_FEES_BRL_PER_SC ? (
              <span className="inline-block rounded-full bg-surface2 px-2 py-px text-[11px] text-acc">
                padrão do app
              </span>
            ) : undefined
          }
        />
      </div>
    </div>
  )
}
