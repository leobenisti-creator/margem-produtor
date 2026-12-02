import { COST_ITEMS, allItemsOf } from '../data/costItems'
import { COST_CATEGORY_IDS, COST_CATEGORY_LABELS, type CostCategoryId } from '../data/types'
import { FOB_POINTS } from '../data/fobPoints'
import type { CropId } from '../engine/crops'
import type { HedgeAsset, HedgeKind, HedgeSide } from '../engine/hedge'

/**
 * Layout of the Excel template (modelo) and of the export of the farm's data. The importer reads the same layout back
 * by the labels written in the header row (or in column A of the Lavoura sheet), so the two stay in step.
 */

export const SHEETS = {
  leia: 'LEIA-ME',
  lavoura: '1 Lavoura',
  custos: '2 Custos',
  vendas: '3 Vendas',
  operacoes: '4 Operações',
  listas: 'Listas',
} as const

/** Accent- and case-insensitive key used to match labels typed by the producer. */
export function norm(v: unknown): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** The key whose label (or key) matches the text, or undefined. */
export function fromLabel<K extends string>(map: Record<K, string>, v: unknown): K | undefined {
  const t = norm(v)
  if (t === '') return undefined
  for (const k of Object.keys(map) as K[]) if (norm(map[k]) === t || norm(k) === t) return k
  return undefined
}

export const CROP_LABELS: Record<CropId, string> = { soja: 'Soja', milho: 'Milho' }
export const MARGIN_BASE_LABELS = { receita: 'Receita', custo: 'Custo' } as const
export const SALE_UNIT_LABELS = { sc: 'sc', t: 't', bu: 'bu' } as const
export const SALE_CURRENCY_LABELS = { BRL: 'R$', USD: 'US$' } as const
export const OP_TYPE_LABELS: Record<HedgeKind, string> = {
  futuro: 'Futuro',
  put: 'Put',
  call: 'Call',
  'call-spread': 'Trava de call',
  'put-spread': 'Trava de put',
  accumulator: 'Acumulador',
}
export const OP_SIDE_LABELS: Record<HedgeSide, string> = { vendido: 'Vendida', comprado: 'Comprada' }
export const OP_ASSET_LABELS: Record<HedgeAsset, string> = { soja: 'Soja', dolar: 'Dólar' }
export const YES = 'Sim'
export const NO = 'Não'

/** Cost groups written in the Custos sheet (arrendamento goes to the Lavoura sheet as sc/ha). */
export const CUSTOS_GROUPS: CostCategoryId[] = COST_CATEGORY_IDS.filter((g) => g !== 'arrendamento')
export const GROUP_LABEL = COST_CATEGORY_LABELS
export const RENT_ITEM_ID = 'arrendamento.valor'

export interface Column {
  key: string
  label: string
  width: number
  /** Shown under the header in the template (what to type). */
  hint: string
  fmt?: 'numero' | 'percentual' | 'texto'
  hidden?: boolean
}

export const CUSTOS_COLS: Column[] = [
  { key: 'group', label: 'Grupo', width: 22, hint: 'Preenchido: não mexa.' },
  { key: 'item', label: 'Item', width: 46, hint: 'Preenchido: não mexa.' },
  { key: 'brl', label: 'Valor em R$/ha', width: 16, hint: 'Quanto custa por hectare, em reais. Vazio = zero.', fmt: 'numero' },
  { key: 'usd', label: 'Valor em US$/ha', width: 16, hint: 'Se o custo é em dólar, o valor em US$/ha (não some com o R$).', fmt: 'numero' },
  {
    key: 'pct',
    label: 'Parte da US$ já comprada (%)',
    width: 18,
    hint: 'Quanto desse custo em US$ você já comprou (ex.: 40%). Vazio = segue o dólar padrão.',
    fmt: 'percentual',
  },
  { key: 'rate', label: 'Dólar da compra (R$/US$)', width: 18, hint: 'O câmbio pelo qual você comprou a parte fixada.', fmt: 'numero' },
  { key: 'budgeted', label: 'Orçado? (Sim/Não)', width: 14, hint: 'Sim = é orçamento, Não = já realizado (padrão).' },
  { key: 'id', label: 'Código do item', width: 14, hint: 'Não mexa.', hidden: true },
]

export const VENDAS_COLS: Column[] = [
  { key: 'n', label: 'Nº', width: 6, hint: 'Só para você se organizar.' },
  { key: 'volume', label: 'Volume', width: 14, hint: 'Quantidade vendida, na unidade da coluna ao lado.', fmt: 'numero' },
  { key: 'unit', label: 'Unidade (sc, t ou bu)', width: 16, hint: 'sc = saca de 60 kg; t = tonelada; bu = bushel.' },
  { key: 'price', label: 'Preço por saca', width: 14, hint: 'Preço por saca (60 kg) na moeda da coluna ao lado.', fmt: 'numero' },
  { key: 'currency', label: 'Moeda do preço (R$ ou US$)', width: 18, hint: 'R$ ou US$.' },
  {
    key: 'dollar',
    label: 'Dólar desta venda (R$/US$)',
    width: 20,
    hint: 'Só para venda em US$. Preencha se o dólar foi fixado nesta venda; vazio = dólar em aberto (segue o dólar do dia).',
    fmt: 'numero',
  },
  { key: 'obs', label: 'Observação', width: 30, hint: 'Opcional.' },
]

export const OPS_COLS: Column[] = [
  { key: 'n', label: 'Nº', width: 6, hint: 'Só para você se organizar.' },
  { key: 'type', label: 'Tipo', width: 16, hint: 'Futuro, Put, Call, Trava de call ou Trava de put.' },
  { key: 'side', label: 'Posição', width: 12, hint: 'Vendida (você vende o contrato) ou Comprada.' },
  { key: 'asset', label: 'Ativo', width: 10, hint: 'Soja ou Dólar.' },
  { key: 'lots', label: 'Lotes', width: 10, hint: 'Quantos contratos. Soja: lote de 5.000 bu. Dólar: lote de US$ 50.000.', fmt: 'numero' },
  {
    key: 'strike',
    label: 'Strike ou preço',
    width: 16,
    hint: 'Soja: em US¢/bu (ex.: 1.150). Dólar: em R$/US$ (ex.: 5,40). Em futuro, é o preço travado.',
    fmt: 'numero',
  },
  { key: 'upper', label: 'Strike superior (só travas)', width: 18, hint: 'Só nas travas: o strike mais alto, na mesma unidade.', fmt: 'numero' },
  {
    key: 'premium',
    label: 'Prêmio (mesma unidade do strike)',
    width: 20,
    hint: 'Prêmio por unidade, na mesma unidade do strike. Em futuro, deixe 0.',
    fmt: 'numero',
  },
  {
    key: 'fxFixed',
    label: 'Dólar fixado (só soja)',
    width: 16,
    hint: 'Soja: o dólar em que o resultado em US$ foi fixado. Vazio = dólar em aberto.',
    fmt: 'numero',
  },
  {
    key: 'lotSize',
    label: 'Tamanho do lote (vazio = padrão)',
    width: 18,
    hint: 'Só se o contrato não for o padrão (ex.: mini contrato). Vazio = padrão do ativo.',
    fmt: 'numero',
  },
  { key: 'start', label: 'Data de início (AAAA-MM-DD)', width: 18, hint: 'Dia em que a operação foi contratada.' },
  { key: 'maturity', label: 'Vencimento (AAAA-MM)', width: 16, hint: 'Mês de vencimento, por exemplo 2027-03.' },
  { key: 'closed', label: 'Fechada em (AAAA-MM-DD)', width: 18, hint: 'Opcional: dia em que você encerrou a operação.' },
  {
    key: 'closePrice',
    label: 'Preço de fechamento',
    width: 18,
    hint: 'Opcional, só se fechou: no futuro, o preço de fechamento; na opção, o prêmio de fechamento.',
    fmt: 'numero',
  },
  { key: 'cost', label: 'Corretagem e taxas (R$)', width: 18, hint: 'Opcional: total pago em R$ (paga uma vez).', fmt: 'numero' },
  { key: 'contract', label: 'Contrato / observação', width: 22, hint: 'Opcional: código do contrato ou anotação.' },
]

/** Lavoura sheet: label in A, value in B, hint in C. `kind` drives the cell format and the importer's reading. */
export interface LavouraRow {
  key: string
  label: string
  hint: string
  kind: 'lista' | 'texto' | 'numero' | 'percentual'
}

export const LAVOURA_ROWS: LavouraRow[] = [
  { key: 'crop', label: 'Cultura', hint: 'Soja ou Milho.', kind: 'lista' },
  { key: 'fob', label: 'Ponto de entrega (FOB)', hint: 'Escolha na lista (aba Listas). "Outro" = você digita a base abaixo.', kind: 'lista' },
  { key: 'customBasis', label: 'Base do ponto "Outro" (US¢/bu)', hint: 'Só se o ponto for Outro. Ex.: 60,00.', kind: 'numero' },
  { key: 'premium', label: 'Prêmio do porto (US¢/bu)', hint: 'Vazio = prêmio padrão do ponto. Preencha só se o seu porto for diferente.', kind: 'numero' },
  { key: 'areaHa', label: 'Área plantada (ha)', hint: 'Hectares plantados na safra.', kind: 'numero' },
  { key: 'yieldScHa', label: 'Produtividade esperada (sc/ha)', hint: 'Sacas por hectare que você espera colher.', kind: 'numero' },
  { key: 'rentScHa', label: 'Arrendamento (sc/ha)', hint: 'Aluguel da terra em sacas por hectare. Vazio = sem arrendamento.', kind: 'numero' },
  { key: 'freight', label: 'Frete até o porto (R$/sc)', hint: 'Frete da fazenda até o porto, por saca.', kind: 'numero' },
  { key: 'portFees', label: 'Taxas portuárias (R$/sc)', hint: 'Vazio = 5,20 (padrão do app).', kind: 'numero' },
  { key: 'barter', label: 'Barter: sacas entregues ao revendedor', hint: 'Sacas que saem para o revendedor. Vazio = 0.', kind: 'numero' },
  { key: 'marginBase', label: 'Base da margem (Receita ou Custo)', hint: 'Receita (padrão) ou Custo.', kind: 'lista' },
  { key: 'targetMargin', label: 'Meta de margem (%)', hint: 'Ex.: 20%. Vazio = sem meta.', kind: 'percentual' },
  { key: 'fxLockPct', label: 'Trava de dólar: parte da produção travada (%)', hint: 'Ex.: 50%. Vazio = nada travado.', kind: 'percentual' },
  { key: 'fxLockRate', label: 'Trava de dólar: taxa travada (R$/US$)', hint: 'Obrigatória se houver trava. Ex.: 5,40.', kind: 'numero' },
]

/** Every FOB label once, in the order the Listas sheet shows them (the dropdown source). */
export function fobLabels(): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of FOB_POINTS) if (!seen.has(p.label)) (seen.add(p.label), out.push(p.label))
  return out
}

export { COST_ITEMS, allItemsOf }
