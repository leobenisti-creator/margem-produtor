import type { CostCategoryId } from '../../data/types'

/**
 * ILLUSTRATIVE example farm of the Início page.
 *
 * These numbers are INVENTED example values: they are not data from any source and they are not the visitor's
 * data. They exist only so the landing page can show what a filled-in farm looks like (the margin of the example,
 * the cost bars, the Adubação weight). The visitor's own farm starts empty in the app.
 */
export const EXAMPLE_FARM = {
  areaHa: 1000,
  /** sc/ha. */
  yieldScHa: 61.3,
  /**
   * R$/ha, the sum of `EXAMPLE_COST_BY_GROUP`. Calibrated on 02/12/2026 to the current base (Sorriso, −US¢ 56,70/bu, with
   * the CBOT and dollar of the snapshot): margin about 12,4% of the farm price (see the note at the end). Before: 6.627,48.
   */
  costPerHaBrl: 5856.99,
  /** R$ per sack (freight to the port). */
  freightBrlPerSc: 29.358,
} as const

/** Example cost per group, R$/ha (invented; adds up to `EXAMPLE_FARM.costPerHaBrl`). */
export const EXAMPLE_COST_BY_GROUP: Record<CostCategoryId, number> = {
  sementes: 389.32,
  fertilizantes: 1831.85,
  defensivos: 975.77,
  operacoes: 1005.4,
  maoDeObra: 503.67,
  arrendamento: 374.67,
  financeiro: 401.13,
  outros: 375.18,
}

/** Example Adubação items, R$/ha (invented; add up to the `fertilizantes` group above). */
export const EXAMPLE_ADUBACAO_BRL_HA = {
  corretivos: 224.39,
  macro: 1513.5,
  micro: 93.96,
} as const

/*
 * Calibration note (02/12/2026). Before: costs 6.627,48 R$/ha (fertilizantes 2.072,83); with the current base the
 * example margin was 0,95 R$/sc (0,87%). After: costs 5.856,99 R$/ha, every group and Adubação item scaled by
 * 0,88374 (fertilizantes 1.831,85). Margin with the current base (engine, 02/12): 13,52 R$/sc = 12,4% of the farm price
 * (farm price 109,07 R$/sc; cost 95,55 R$/sc). The app computes the example live from these inputs (useLiveExample).
 */
