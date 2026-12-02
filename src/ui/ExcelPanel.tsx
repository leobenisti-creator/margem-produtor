import { useEffect, useRef, useState } from 'react'
import { useStore } from '../state/StoreProvider'
import { buildWorkbook } from '../xlsx/toWorkbook'
import { readFarmWorkbook, type FarmImport, type ImportIssue } from '../xlsx/fromWorkbook'
import { downloadWorkbook } from '../xlsx/download'

const pill =
  'inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-[9px] border px-3 text-xs font-semibold md:min-h-[36px]'
const quiet = `${pill} border-line bg-card text-tx hover:border-g7`
const MAX_ISSUES_SHOWN = 60

/**
 * "Planilha da safra": one button that opens three options — download the blank model, download the farm's own data,
 * or import a filled-in file (shown as a preview before it is applied).
 */
export function ExcelPanel() {
  const { state, dispatch } = useStore()
  const [menuOpen, setMenuOpen] = useState(false)
  const [preview, setPreview] = useState<FarmImport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  // Closes the menu on Escape or a click outside it.
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false)
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [menuOpen])

  const save = async (blank: boolean) => {
    setMenuOpen(false)
    setError(null)
    setDone(null)
    const wb = buildWorkbook(blank ? null : state)
    await downloadWorkbook(wb, blank ? 'margem-modelo.xlsx' : 'margem-meus-dados.xlsx')
  }

  // The file picker is made on demand, so no <input> sits in the page (the first field of the screen stays the first field).
  const chooseImport = () => {
    setMenuOpen(false)
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.accept = '.xlsx'
    picker.onchange = () => void onFile(picker.files?.[0])
    picker.click()
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setDone(null)
    setBusy(true)
    try {
      setPreview(await readFarmWorkbook(await file.arrayBuffer()))
    } catch (e) {
      setPreview(null)
      setError(e instanceof Error ? e.message : 'Não consegui ler esta planilha.')
    } finally {
      setBusy(false)
    }
  }

  const apply = () => {
    if (!preview) return
    dispatch({ type: 'importFarm', farm: preview.farm })
    const errs = preview.issues.filter((i) => i.level === 'erro').length
    setDone(
      `Planilha importada: ${preview.counts.costItems} itens de custo, ${preview.counts.sales} vendas e ${preview.counts.hedgeOps} operações.` +
        (errs > 0 ? ` ${errs} linha(s) ficaram de fora (veja a lista).` : ''),
    )
    setPreview(null)
  }

  const errors = preview?.issues.filter((i) => i.level === 'erro') ?? []
  const warnings = preview?.issues.filter((i) => i.level === 'aviso') ?? []

  return (
    <>
      <div ref={wrapRef} className="relative inline-block" data-testid="excel-panel">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={busy}
          onClick={() => setMenuOpen((v) => !v)}
          className={`${pill} border-g7 bg-card text-g7`}
          data-testid="excel-menu-button"
        >
          {busy ? 'Lendo planilha…' : 'Planilha da safra'}
          <span aria-hidden="true">▾</span>
        </button>
        {menuOpen && (
          <div
            role="menu"
            data-testid="excel-menu"
            className="absolute left-0 z-20 mt-1.5 grid w-[min(300px,85vw)] gap-1 rounded-[10px] border border-line bg-card p-1.5 shadow-lg"
          >
            <button role="menuitem" type="button" className={`${quiet} justify-start`} onClick={() => void save(true)} data-testid="excel-download-model">
              Baixar modelo em branco
            </button>
            <button role="menuitem" type="button" className={`${quiet} justify-start`} onClick={() => void save(false)} data-testid="excel-download-data">
              Baixar com meus dados
            </button>
            <button role="menuitem" type="button" className={`${quiet} justify-start`} onClick={chooseImport} data-testid="excel-import-option">
              Importar planilha preenchida
            </button>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="basis-full text-[12.5px] text-bad">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="basis-full text-[12.5px] text-tx" data-testid="excel-done">
          {done}
        </p>
      )}

      {preview && (
        <div data-testid="excel-preview" className="basis-full rounded-[10px] border border-line bg-surface2 px-3 py-2.5 text-[12.5px]">
          <p className="font-semibold">Prévia da importação</p>
          <p className="mt-1 text-mut">
            Entram: {preview.counts.costItems} itens de custo · {preview.counts.sales} vendas · {preview.counts.hedgeOps} operações.{' '}
            Ao aplicar, a safra atual (lavoura, custos, vendas e operações) é substituída pelos dados da planilha. Acumuladores
            são mantidos.
          </p>
          {errors.length === 0 && warnings.length === 0 && <p className="mt-1">Nenhum problema encontrado.</p>}
          <IssueList title={`Não entram (${errors.length})`} items={errors} />
          <IssueList title={`Entram com aviso (${warnings.length})`} items={warnings} />
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" className={`${pill} border-g7 bg-g7 text-white`} onClick={apply} data-testid="excel-apply">
              Aplicar importação
            </button>
            <button type="button" className={quiet} onClick={() => setPreview(null)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </>
  )
}

function IssueList({ title, items }: { title: string; items: ImportIssue[] }) {
  if (items.length === 0) return null
  const shown = items.slice(0, MAX_ISSUES_SHOWN)
  return (
    <div className="mt-2">
      <p className="font-semibold">{title}</p>
      <ul className="mt-1 max-h-48 list-disc overflow-auto pl-5 text-mut">
        {shown.map((i, idx) => (
          <li key={idx}>
            <span className="text-tx">
              {i.sheet}
              {i.row !== null ? `, linha ${i.row}` : ''}:
            </span>{' '}
            {i.message}
          </li>
        ))}
        {items.length > shown.length && <li>… e mais {items.length - shown.length}.</li>}
      </ul>
    </div>
  )
}
