import { screen, within } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { axe, toHaveNoViolations } from 'jest-axe'
import { readState, renderWithStore } from '../test/storeHarness'
import { HedgePanel } from './HedgePanel'

vi.setConfig({ testTimeout: 20000 })
expect.extend(toHaveNoViolations)

type User = ReturnType<typeof userEvent.setup>
const row = (n: number) => screen.getByRole('group', { name: `Operação ${n}` })
const op = (i = 0) => readState().hedgeOps[i]
const menuButton = (n: number) => within(row(n)).getByRole('button', { name: new RegExp(`^Tipo da operação ${n}`) })
const group = (name: string) => screen.getByRole('radiogroup', { name })
const radio = (groupName: string, label: string) => within(group(groupName)).getByRole('radio', { name: label })

async function pickType(user: User, n: number, label: string) {
  await user.click(menuButton(n))
  await user.click(within(row(n)).getByRole('menuitem', { name: `Mudar para ${label}` }))
}
async function typeInto(user: User, label: string, v: string) {
  const f = screen.getByLabelText(label)
  await user.clear(f)
  if (v !== '') await user.type(f, v)
  await user.tab()
}

beforeEach(() => localStorage.clear())

/** An accumulator already filled: producer, enhancement level 1300, floor 1000, 5 Mondays of March 2026. */
const ACC = {
  type: 'addHedgeOp' as const,
  partial: {
    saved: false,
    kind: 'accumulator' as const,
    qty: 5000,
    strike: 1300,
    floorLevel: 1000,
    startDate: '2026-03-02',
    maturityDate: '2026-03-30',
    accum: { frequency: 'semanal' as const },
  },
}

describe('HedgePanel: structure of the accumulator', () => {
  it('shows the client, the four protections, the double and the accelerator; nothing is asked twice', async () => {
    const { user } = await renderWithStore(<HedgePanel />, [{ type: 'addHedgeOp', partial: { saved: false } }])
    await pickType(user, 1, 'Accumulator')
    expect(
      within(group('Cliente da operação 1'))
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Produtor', 'Consumidor'])
    expect(
      within(group('Proteção do accumulator da operação 1'))
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Floor/Ceiling', 'Suspension', 'Knock-out', 'KO + Paraquedas'])
    expect(
      within(group('Dobro do accumulator da operação 1'))
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Sem dobro', 'Por período', 'No vencimento'])
    expect(radio('Acelerador da operação 1', 'Não')).toHaveAttribute('aria-checked', 'true')
    // not asked: the commodity, volatility, delivery type, premium, direction of the barrier
    expect(row(1)).not.toHaveTextContent(/volatilidade|entrega|delivery/i)
    expect(screen.queryByLabelText('Prêmio da operação 1')).toBeNull()
  })

  it('suspension asks for its level, below the enhancement level, and stores it', async () => {
    const { user } = await renderWithStore(<HedgePanel />, [ACC])
    await user.click(radio('Proteção do accumulator da operação 1', 'Suspension'))
    expect(screen.queryByLabelText('Nível piso (floor) da operação 1')).toBeNull()
    expect(screen.getByTestId('hedge-reason-1')).toHaveTextContent('Informe o nível de suspensão.')
    await typeInto(user, 'Nível de suspensão da operação 1', '1000')
    expect(op().accum).toMatchObject({ protection: 'suspensao', suspension: 1000 })
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain(
      'Accumulator com suspensão do produtor, 1 lote por fixing',
    )
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain('suspensão 1.000 US¢/bu')
    // a level above the enhancement level is refused for the producer
    await typeInto(user, 'Nível de suspensão da operação 1', '1400')
    expect(screen.getByTestId('hedge-reason-1')).toHaveTextContent('deve ficar abaixo do nível de melhoria')
  })

  it('knock-out with parachute asks for the knock-out level and the parachute level; the direction is not asked', async () => {
    const { user } = await renderWithStore(<HedgePanel />, [ACC])
    await user.click(radio('Proteção do accumulator da operação 1', 'KO + Paraquedas'))
    expect(screen.getByLabelText('Nível de knock-out da operação 1')).toBeInTheDocument()
    expect(screen.getByLabelText('Nível do paraquedas (parachute) da operação 1')).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Direção da barreira da operação 1' })).toBeNull()
    await typeInto(user, 'Nível de knock-out da operação 1', '1000')
    await typeInto(user, 'Nível do paraquedas (parachute) da operação 1', '900')
    expect(op().barrier).toEqual({ type: 'ko', price: 1000, dir: 'baixa' })
    expect(op().accum).toMatchObject({ protection: 'ko-paraquedas', parachute: 900 })
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain('Accumulator com knock-out e paraquedas do produtor')
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain('paraquedas 900 US¢/bu')
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain('depois do knock-out, o restante vai ao paraquedas')
  })

  it('consumer: the mirror (ceiling above the enhancement level, knock-out up), and the side follows from the client', async () => {
    const { user } = await renderWithStore(<HedgePanel />, [ACC])
    await user.click(radio('Cliente da operação 1', 'Consumidor'))
    expect(op().side).toBe('comprado')
    expect(row(1)).toHaveTextContent('Consumidor (compra)')
    // the old floor (1000) is below 1300: wrong for the consumer, whose ceiling must be above
    expect(screen.getByTestId('hedge-reason-1')).toHaveTextContent('O nível teto deve ficar acima do nível de melhoria')
    await typeInto(user, 'Nível teto (ceiling) da operação 1', '1500')
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain('Accumulator floor/ceiling do consumidor')
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain('compra a 1.300 US¢/bu a cada fixing')
    await user.click(radio('Proteção do accumulator da operação 1', 'Knock-out'))
    expect(op().barrier).toMatchObject({ type: 'ko', dir: 'alta' })
    // back to the producer: the barrier turns down
    await user.click(radio('Cliente da operação 1', 'Produtor'))
    expect(op().side).toBe('vendido')
    expect(op().barrier).toMatchObject({ dir: 'baixa' })
  })

  it('double: per period or at expiry, with an optional double protection level that leaves with the double', async () => {
    const { user } = await renderWithStore(<HedgePanel />, [ACC])
    expect(screen.queryByLabelText('Proteção do dobro (opcional) da operação 1')).toBeNull()
    await user.click(radio('Dobro do accumulator da operação 1', 'Por período'))
    expect(op().accum?.double).toBe('periodo')
    await typeInto(user, 'Proteção do dobro (opcional) da operação 1', '1400')
    expect(op().accum).toMatchObject({ double: 'periodo', doubleProtection: 1400 })
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain('dobro por período (a partir de 1.400 US¢/bu)')
    await user.click(radio('Dobro do accumulator da operação 1', 'No vencimento'))
    expect(op().accum).toMatchObject({ double: 'vencimento', doubleProtection: 1400 })
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain('dobro no vencimento')
    // a double protection level at or below the enhancement level makes no sense for the producer
    await typeInto(user, 'Proteção do dobro (opcional) da operação 1', '1200')
    expect(screen.getByTestId('hedge-reason-1')).toHaveTextContent('deve ficar acima do nível de melhoria')
    await user.click(radio('Dobro do accumulator da operação 1', 'Sem dobro'))
    expect(op().accum?.double).toBeUndefined()
    expect(op().accum?.doubleProtection).toBeUndefined()
    expect(screen.queryByLabelText('Proteção do dobro (opcional) da operação 1')).toBeNull()
  })

  it('accelerator: asks for its level, shows the fixed gain, refuses a level on the wrong side', async () => {
    const { user } = await renderWithStore(<HedgePanel />, [ACC])
    expect(screen.queryByLabelText('Nível do acelerador da operação 1')).toBeNull()
    await user.click(radio('Acelerador da operação 1', 'Sim'))
    await typeInto(user, 'Nível do acelerador da operação 1', '1340')
    expect(op().accum?.accelerator).toBe(1340)
    expect(row(1)).toHaveTextContent('Ganho fixo por período: 40,00 US¢/bu')
    expect(screen.getByTestId('hedge-reason-1').textContent).toContain(
      'acelerador 1.340 US¢/bu (ganho fixo de 40 US¢/bu por período)',
    )
    await typeInto(user, 'Nível do acelerador da operação 1', '1200')
    expect(screen.getByTestId('hedge-reason-1')).toHaveTextContent('O nível do acelerador deve ficar acima do nível de melhoria')
    await user.click(radio('Acelerador da operação 1', 'Não'))
    expect(op().accum?.accelerator).toBeUndefined()
    expect(screen.queryByLabelText('Nível do acelerador da operação 1')).toBeNull()
  })

  it('has no axe violations with the structure open', async () => {
    const { container } = await renderWithStore(<HedgePanel />, [
      {
        ...ACC,
        partial: { ...ACC.partial, accum: { frequency: 'diario' as const, double: 'periodo' as const, accelerator: 1340 } },
      },
    ])
    expect(await axe(container, { rules: { 'color-contrast': { enabled: false } } })).toHaveNoViolations()
  })
})

describe('HedgePanel: call and put spreads', () => {
  it('asks for the two strikes and the net premium; the summary says what it does', async () => {
    const { user } = await renderWithStore(<HedgePanel />, [{ type: 'addHedgeOp', partial: { saved: false } }])
    await pickType(user, 1, 'Call spread')
    expect(menuButton(1)).toHaveTextContent('Call spread')
    expect(screen.getByLabelText('Strike inferior da operação 1')).toBeInTheDocument()
    expect(screen.getByLabelText('Strike superior da operação 1')).toBeInTheDocument()
    expect(screen.queryByLabelText('Strike da operação 1')).toBeNull()
    expect(row(1)).toHaveTextContent('Prêmio líquido')
    expect(screen.queryByRole('group', { name: /barreira/i })).toBeNull()
    await user.click(radio('Lado da operação 1', 'Comprado'))
    await typeInto(user, 'Quantidade da operação 1', '2')
    await typeInto(user, 'Strike inferior da operação 1', '1200')
    await typeInto(user, 'Strike superior da operação 1', '1100')
    expect(screen.getByTestId('hedge-reason-1')).toHaveTextContent('O strike superior deve ficar acima do strike inferior')
    await typeInto(user, 'Strike superior da operação 1', '1300')
    await typeInto(user, 'Prêmio da operação 1', '30')
    expect(op()).toMatchObject({ kind: 'call-spread', side: 'comprado', strike: 1200, upperStrike: 1300, premium: 30 })
    const text = screen.getByTestId('hedge-reason-1').textContent
    expect(text).toContain('Call spread comprado')
    expect(text).toContain('strikes 1.200 e 1.300 US¢/bu')
    expect(text).toContain('ganha se a CBOT subir, até o strike superior (1.300 US¢/bu)')
  })

  it('a put spread is a put spread; going back to a plain option drops the upper strike', async () => {
    const { user } = await renderWithStore(<HedgePanel />, [{ type: 'addHedgeOp', partial: { saved: false } }])
    await pickType(user, 1, 'Put spread')
    await typeInto(user, 'Strike superior da operação 1', '1300')
    expect(op()).toMatchObject({ kind: 'put-spread', upperStrike: 1300 })
    await pickType(user, 1, 'Put')
    expect(op().upperStrike).toBeUndefined()
    expect(screen.queryByLabelText('Strike superior da operação 1')).toBeNull()
  })
})
