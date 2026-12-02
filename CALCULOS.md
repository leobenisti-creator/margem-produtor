# Cálculos do app Margem

Este documento descreve todas as contas que o app faz, com as fórmulas que estão no código. Cada seção indica o arquivo onde a conta está. Se uma fórmula aqui não bater com o código, o código vale; atualize este arquivo.

## 0. Convenções

| Símbolo | Significado | Unidade |
|---|---|---|
| `sc` | saca de 60 kg | sc |
| `bu` | bushel | bu |
| `bps` | bushels por saca (`CROPS`, `src/engine/crops.ts`) | bu/sc |
| `CBOT` | preço do contrato futuro de Chicago | US¢/bu |
| `basis` (prêmio) | prêmio do porto sobre o CBOT | US¢/bu |
| `fx` | dólar de mercado | R$/US$ |
| `fxEf` | dólar efetivo (com trava, seção 2) | R$/US$ |
| `A` | área | ha |
| `Y` | produtividade bruta | sc/ha |

Constantes:

- `bps`: soja **2,20462**; milho **2,36209** (`src/engine/crops.ts`).
- `SACK_TON` = **0,06** t por saca (`src/engine/units.ts`).
- Frete e taxas de porto default: taxas de porto = **R$ 5,20/sc** (`DEFAULT_PORT_FEES_BRL_PER_SC`, `src/state/reducer.ts`).
- Margem: base default = **receita** (`marginBase: 'receita'`).

Conversões de unidade (`src/engine/units.ts`, `src/ui/FreightFields.tsx`):

- R$/t → R$/sc: `× 0,06`
- R$/sc → R$/t: `÷ 0,06`
- US¢/bu → R$/sc: `(c ÷ 100) × bps × fx`
- R$/sc → US¢/bu: `(R$ ÷ (bps × fx)) × 100`
- US$ → R$: `× fx`

---

## 1. Entradas do produtor

| Entrada | Campo | Unidade | Padrão |
|---|---|---|---|
| Área | `areaHa` | ha | 0 |
| Produtividade bruta | `yieldScHa` | sc/ha | 0 |
| Custo fixo em R$ | `costPerHaBrl` | R$/ha | 0 |
| Custos em US$ | `costUsd[]` (`usdPerHa`, `boughtPct`, `boughtRate`) | US$/ha | vazio |
| Arrendamento em sacas | `costScHa` | sc/ha | 0 |
| Frete | `freightBrlPerSc` | R$/sc | 0 |
| Taxas de porto | `portFeesBrlPerSc` | R$/sc | 5,20 |
| Sacas dadas ao revendedor (barter) | `barterSc` | sc | 0 |
| Meta de margem | `targetMargin` | fração | nula |
| Base da margem | `marginBase` | receita ou custo | receita |
| Trava de dólar | `fxLockPct`, `fxLockRate` | fração, R$/US$ | 0 |
| Vendas | `sales[]` (volume, unidade, preço, moeda, dólar) | — | vazio |
| Operações em bolsa | `hedge.ops[]` | — | vazio |

---

## 2. Mercado e dólar

**Fonte dos preços:** `src/data/seed-2026-10-26.json` (fechamento de 26/10/2026, provisório). Não há API de mercado conectada ainda.

**Dólar efetivo** (`effectiveFx`, `src/engine/calc.ts`), com `L` = fração travada e `Tr` = taxa travada:

```
fxEf = (1 − L) × fx + L × Tr        (se L = 1, o fx de mercado não entra)
```

Sem trava (`L = 0`), `fxEf = fx`. Todo o cálculo de preço, base e operações usa `fxEf`.

**Preço de referência e base**, na unidade do cenário (`CBOT`, `basis` em US¢/bu):

```
Preço de referência (R$/sc) = (CBOT/100 + basis/100) × bps × fxEf
```

**FOB em US$/sc** (independe do dólar): `(CBOT + basis)/100 × bps`.

**Base do ponto de venda**: `basis` vem do ponto FOB escolhido (`src/data/fobPoints.ts`, `src/state/basis.ts`). Valores de Itaqui, Barcarena e Cascavel (soja) são **provisórios**. Um valor digitado pelo produtor sobrepõe o do ponto.

---

## 3. Produção

Produção bruta = `A × Y`. O barter tira sacas da lavoura, então:

```
Produção líquida (sc) = max(0, A × Y − barterSc)      (src/engine/production.ts)
Produtividade efetiva (sc/ha) = Produção líquida ÷ A   (= Y se não há barter)
```

Os custos **não** diminuem com o barter. O custo por saca é o custo total dividido pela produção líquida.

---

## 4. Preço na fazenda

```
Preço na fazenda (R$/sc) = Preço de referência − frete − taxas de porto
```

`src/engine/calc.ts` (`farmPriceBrl`).

**Base do produtor** (o que o produtor de fato recebe a mais ou a menos que a bolsa):

```
Base (R$/sc) = Preço na fazenda − (CBOT/100) × bps × fxEf
Base (US¢/bu) = (Base R$/sc ÷ (bps × fxEf)) × 100
```

**Equivalência de cada US¢/bu de basis** em R$/sc: `(bps/100) × fxEf` (`basisBrlPerCent`, `src/engine/scenarioMatrix.ts`).

---

## 5. Custos

### 5.1 Custo por hectare

Custo em R$/ha no cenário com dólar `fx` e preço na fazenda `P`:

```
Custo/ha = costPerHaBrl
         + Σ (usdPerHa_k × fxEf_k)        para cada linha em US$
         + costScHa × P                   (arrendamento em sacas, valorizado no preço do cenário)
```

A `fxEf_k` de cada linha em US$ vale:

```
fxEf_k = (1 − boughtPct_k) × fx + boughtPct_k × boughtRate_k
```

Ou seja: a parte já comprada a uma taxa fixa (`boughtRate`) fica travada; o resto segue o dólar do cenário (`src/engine/calc.ts`: `costPerHaAt`, `effectiveFx`).

Arrendamento em sacas: `R$/ha = costScHa × P`. Sem arrendamento (`costScHa = 0`), o termo é zero.

### 5.2 Custo total e custo por saca

```
Custo total (R$) = Custo/ha × A
Custo por saca (R$/sc) = Custo/ha ÷ Produtividade efetiva = Custo total ÷ Produção líquida
```

Se a produtividade efetiva é zero ou não é finita, o custo por saca é nulo (não aparece número).

### 5.3 Como o custo é digitado (`src/state/costs.ts`)

- Modo **total**: um valor total em R$/ha, ou em US$/ha.
- Modo **categorias**: 8 grupos (sementes, fertilizantes, defensivos, operações, mão de obra, arrendamento, financeiro, outros). Cada item é em R$/ha, US$/ha ou sc/ha. Os itens somam no grupo, e os grupos somam no custo total. Arrendamento em sc/ha vem do grupo `arrendamento`.

---

## 6. Margem

Preço total por saca, com operações (seção 8):

```
Preço total (R$/sc) = Preço na fazenda + Resultado das operações por saca
```

- **Margem por saca** (R$/sc) = Preço total − Custo por saca
- **Margem por hectare** (R$/ha) = Margem por saca × Produtividade efetiva
- **Margem total** (R$) = Margem por hectare × A = Margem por saca × Produção líquida
- **Margem %**:
  - base receita: `Margem por saca ÷ Preço total`
  - base custo: `Margem por saca ÷ Custo por saca`

Se o denominador não é positivo, a margem % fica nula.

### 6.1 Preço mínimo para a meta e ponto de equilíbrio

Meta `t` (fração), custo por saca `C`:

- Base receita: **preço mínimo = C ÷ (1 − t)** (só existe se `t < 1`)
- Base custo: **preço mínimo = C × (1 + t)**

Com arrendamento em sc/ha, o custo muda com o preço. Então a fórmula é fechada, com `Cf` = custo/ha sem arrendamento, `Y` = produtividade efetiva, `R` = arrendamento (sc/ha):

- Base receita: `P = Cf ÷ (Y(1 − t) − R)`
- Base custo: `P = (1 + t) × Cf ÷ (Y − R(1 + t))`
- Ponto de equilíbrio: `P = Cf ÷ (Y − R)`

(`src/engine/calc.ts`: `rentPrices`.)

**Ponto de equilíbrio de preço** (sem arrendamento em sc/ha): `Custo por saca`.

**Produtividade de equilíbrio** (sc/ha, bruta, somando o barter):

```
Produtividade de equilíbrio = Custo/ha ÷ Preço total + barterSc ÷ A
```

### 6.2 Preço médio misto

```
Preço misto = vendido% × Preço médio das vendas + (1 − vendido%) × Preço na fazenda
```

`vendido%` = sacas vendidas ÷ produção, limitado a 1. Vem de `soldSummary` (`src/engine/sales.ts`).

---

## 7. Vendas já feitas

Cada venda tem volume, unidade (t, sc ou bu) e preço (R$ ou US$ por saca).

**Sacas de cada venda:**

- t → sc: `÷ 0,06`
- bu → sc: `÷ bps`
- sc: direto

**R$/sc de cada venda:**

- Em R$: o preço digitado.
- Em US$ com dólar digitado (`dollar > 0`): `preço × dólar digitado`. Esse valor não muda com o cenário.
- Em US$ com dólar em aberto: `preço × fx do cenário` (segue o dólar do cenário). Nos resumos de tela, usa o dólar de mercado do momento.

**Preço médio das vendas** (ponderado pelo volume em sacas): `Σ(sc_i × R$/sc_i) ÷ Σ sc_i`.

**Excesso de venda:** se as vendas passam da produção, o app avisa, e nos cálculos as vendas são reduzidas proporcionalmente à produção.

**Receita das vendas** no cenário: `Σ(escala × sc_i × R$/sc_i)`, com `escala = min(1, Produção ÷ Σ sc_i)`.

---

## 8. Operações financeiras (futuros, opções, accumulators)

Arquivo: `src/engine/hedge.ts`. Cada operação dá um resultado em R$ para o volume total. Esse resultado é somado à receita (seção 6).

### 8.1 Soja (CBOT) e dólar

- **Unidade do pagamento por unidade** (`hedgeUnitPayoff`), com `S` = preço de liquidação e `K` = strike ou preço do futuro:
  - Futuro vendido: `K − S`. Futuro comprado: `S − K`.
  - Put comprada: `max(K − S, 0)`. Put vendida: o negativo.
  - Call comprada: `max(S − K, 0)`. Call vendida: o negativo.
  - Spread de alta (call spread): `min(max(S − K1, 0), K2 − K1)`. Spread de baixa (put spread): `min(max(K2 − S, 0), K2 − K1)`. Vendido inverte o sinal.
- **Prêmio**: pago pelo comprador (negativo), recebido pelo vendedor (positivo). Futuros e accumulators não têm prêmio por unidade.
- **R$ da operação de soja**: `(pagamento por bu × bushels ÷ 100) × conversão`, onde a conversão é o dólar fixado da operação (`fxFixed`) ou o dólar do dia (realizado) ou o dólar do cenário (projetado).
- **R$ da operação de dólar**: `pagamento (R$/US$) × US$ nocional`.
- **Custo de corretagem** (`costBrl`): R$ pagos uma vez, sempre contam.

**Operação encerrada ou vencida:** liquida no preço real do dia (`settleEnd`). Sem histórico no dia, vale o cenário.

**Operação ainda aberta:** liquida no preço do cenário.

### 8.2 Barreiras (KO e KI)

- **KO** (knock-out): se o CBOT toca a barreira, a operação morre para o que ainda falta.
- **KI** (knock-in): a operação só passa a valer depois que o CBOT toca a barreira.
- O toque é lido do histórico diário (`firstCross`, `src/engine/history.ts`) entre a data de início e hoje. Ou o produtor informa a data do toque (`barrierHitDate`), e isso prevalece. Sem histórico na faixa, a barreira vale como não atingida, e o app avisa.
- Em simulação de cenário, a barreira é tocada se o preço do cenário já passou dela (`cbot ≥ barreira` para alta; `cbot ≤ barreira` para baixa).

### 8.3 Accumulator (soja)

Por fixing, em US¢/bu, com `s = +1` para o produtor (vendido) e `s = −1` para o consumidor. `E` = nível de melhoria (`strike`), `S` = liquidação do dia:

1. Base: `s × (E − S)`.
2. **Duplo por período** (`double = periodo`): se estiver do lado ruim (produtor: `S ≥ proteção do duplo`), o resultado vale **2×**.
3. **Piso / teto** (`piso`): se `S` passou do nível de piso, o fixing vale `s × (piso − S)`.
4. **Suspensão** (`suspensao`): se `S` passou do nível de suspensão, o fixing vale **0**.
5. **Acelerador** (`accelerator`): se não está do lado ruim, vale o ganho fixo `s × (A − E)`, no lugar do resultado normal.
6. **Knock-out** (`ko`): tocar a barreira cancela os fixings que faltam. Os fixings garantidos (`guaranteed`) sobrevivem.
7. **Paraquedas** (`ko-paraquedas`): após o KO, os fixings cancelados valem ao nível do paraquedas.
8. **Duplo no vencimento** (`vencimento`): no último fixing, se o preço está do lado ruim (a partir da proteção do duplo), entra um volume extra igual ao total contratado, valendo `s × (E − S) × número de fixings` por bushel desse volume.

**Quantidade por fixing:** com lotes totais, os lotes são divididos o mais igual possível entre os fixings. Ex.: 10 lotes em 3 fixings = 4 + 3 + 3 (`accumFixingQtys`).

**Calendário de fixings** (`src/engine/calendar.ts`):

- diário: todo dia útil do CME.
- semanal: um dia da semana (1 a 5).
- mensal: um dia do mês (cortado no fim do mês). Dia que cai em fim de semana ou feriado passa para o próximo dia útil.

**Vencimento automático:** dia 28 do mês **anterior** ao mês de vencimento, ou o último dia útil antes disso (`endDateForMonth`).

**Feriados CME** (`cmeHolidays`): Ano Novo, Martin Luther King, Presidents' Day, Sexta-feira Santa (Páscoa − 2), Memorial Day, Juneteenth (a partir de 2022), Independence Day, Labor Day, Thanksgiving, Natal. Fim de semana move o feriado fixo para a sexta ou segunda, conforme a regra do código.

### 8.4 Resultado das operações por saca

```
Resultado das operações por saca (R$/sc) = Σ R$ das operações ÷ Produção líquida
```

Só entra quando há ao menos uma operação válida e um dólar de mercado válido. Sem operações, o valor é zero e nada muda.

### 8.5 Realizado × projetado

- **Realizado**: prêmios pagos, operações encerradas ou vencidas, fixings já feitos, corretagem.
- **Projetado**: o que ainda está aberto, liquidado no preço do cenário.

---

## 9. Exposição (aba Comercialização)

Arquivo: `src/engine/exposure.ts`. Produção `P` em sacas.

### 9.1 Três riscos

1. **Basis aberto** = `max(0, P − S)`, onde `S` = sacas de todas as vendas válidas (uma venda fixa preço e basis, em qualquer moeda). Não existe cobertura de basis.
2. **CBOT aberto** = `max(0, P − S − H_c)`. `H_c` = cobertura de CBOT:
   - futuro **vendido**: `+qty ÷ bps`
   - futuro **comprado**: `−qty ÷ bps`
   - put **comprada**: `+qty ÷ bps` (conta também como piso)
   - call (comprada ou vendida) e put vendida **não** cobrem (contam como "operação que não protege")
   - operações em dólar não cobrem CBOT
3. **Dólar aberto** = `max(0, P − R$ das vendas − US$ das vendas com dólar digitado − H_d − trava)`:
   - `H_d` = cobertura do dólar: futuro de dólar vendido `+US$ ÷ US$/sc`; comprado `−`; put de dólar comprada `+`; e operações de soja com `fxFixed` (mesmas regras de sinal).
   - `US$/sc` = `preço na fazenda ÷ fxEf` (`src/ui/useExposure.ts`).
   - Trava: `lockedSc = min(L × sacas não vendidas, dólar ainda aberto após operações)`.
   - Vendas em US$ com dólar em aberto seguem o dólar de mercado: ficam expostas.

**Custos em US$ em aberto:** `costsSc = custos US$ ÷ US$/sc`.

**Líquido em aberto** = dólar aberto (sacas) − custos em US$ (em sacas). Negativo = vendido em dólar.

**Cobertura além do que está aberto:** o app marca `overHedged` e avisa.

### 9.2 Perfis (mapa da safra)

A produção é dividida em grupos de sacas pelo que ainda está aberto. Soma sempre igual a `P`:

| Perfil | Abertos |
|---|---|
| Tudo travado | nada |
| Só dólar em aberto | dólar |
| Só basis em aberto | basis |
| Basis e dólar | basis, dólar |
| Basis e CBOT | basis, CBOT |
| Tudo em aberto | basis, CBOT, dólar |

As coberturas de CBOT e dólar caem nas mesmas sacas o máximo possível (sobreposição = `min(H_c, H_d)`).

### 9.3 Sensibilidade das sacas abertas

Movimento de cada fator, em R$ no total da produção aberta:

- **Dólar** (`step` em R$/US$): queda = `−step × (dólar aberto × US$/sc − custos US$)`. Alta = `step × ((dólar aberto + puts de dólar) × US$/sc − custos US$)`.
- **Basis** (`step` em R$/sc): `±step × basis aberto`.
- **CBOT** (`step` em US¢/bu): queda = `−step × (bps/100) × fx × CBOT aberto`. Alta = `step × (bps/100) × fx × (CBOT aberto + puts de CBOT)`.

---

## 10. Análise da meta (aba Resultados)

Arquivo: `src/engine/targetAnalysis.ts`, `src/engine/targetReport.ts`. Todas as margens são lidas com tudo o que o produtor já fixou (vendas, operações, custos em US$ comprados).

- **Situação**: `abaixo` se margem % < meta; `acima` se >; `na-meta` se igual. Distância em pontos percentuais (p.p.): `|margem − meta| × 100`.

### 10.1 O que, sozinho, leva a margem à meta

Busca por bisseção (até 200 iterações, tolerância 1e-12) com a alavanca movendo e as outras fixas:

| Alavanca | Faixa de busca |
|---|---|
| Preço na fazenda (via frete) | ±R$ 60/sc |
| CBOT | ×0,01 a ×3 (−99% a +200%) |
| Dólar | ×0,01 a ×3 |
| Produtividade | ×0,2 a ×1,8 |
| Custo/ha | ×0,2 a ×1,8 |

Para cada alavanca, o app mostra o valor que leva à meta e o que leva a zero (`toTarget`, `toZero`). O "preço para as sacas não vendidas" usa a mesma busca, só nas sacas abertas.

### 10.2 Matriz 9×9 (CBOT × dólar)

- Eixos: 0 e mais/menos 4 passos. Passos padrão **2,5%, 5%, 10%, 20%** (configuráveis).
- Cada célula é a margem completa daquele cenário.
- **Semáforo** (`toneFor`), com margem % na base escolhida:
  - Sem meta: margem < 0 → vermelho; 0 ≤ margem < 10% → amarelo; ≥ 10% → verde.
  - Com meta: ≥ meta → verde; ≥ meta − 5 p.p. → amarelo; senão vermelho.
- **Célula mais próxima de hoje**: menor `|CBOT %| + |dólar %|`; empate vai para a maior margem (verde) ou a menor (não verde).

### 10.3 Estresse e sensibilidade

- **Estresse**: CBOT −10%; dólar −10%; produtividade −10%; custo +10%; combinado (CBOT −10%, dólar −5%, produtividade −5%).
- **Sensibilidade ±10%**: CBOT, dólar, custo; basis ±R$ 5/sc. Mostra margem %, variação em p.p. e em R$/sc. Ordenado pelo maior efeito (`|queda| + |alta|`).

---

## 11. Cenários prontos

Arquivo: `src/engine/scenarios.ts`. Movimentos (CBOT e dólar em %, basis em R$/sc):

| Cenário | CBOT | Dólar | Basis |
|---|---|---|---|
| Pessimista | −5% | −5% | −R$ 1/sc |
| Otimista | +5% | +5% | +R$ 1/sc |
| Estresse | −10% | −10% | −R$ 2/sc |

- **Equilíbrio**: o CBOT mais próximo de hoje em que a margem zera. Busca entre 25% e 250% do CBOT de hoje (varredura de 200 passos + bisseção). Se não zera nessa faixa, aparece como "não zera".
- **Meta**: o CBOT em que a margem % iguala a meta, com a mesma busca.

**Ponte da margem** (`marginBridge`): sem nada fixado → + vendas já feitas → + operações → + custos em US$ comprados = margem com tudo fixado. Os três efeitos somam exatamente a diferença.

---

## 12. Curvas e matriz de resultados

### 12.1 Curvas (`src/engine/sensitivity.ts`)

Três curvas, uma por fator (dólar, basis, CBOT), com 25 pontos cada (12 de cada lado de hoje). Duas linhas em cada: **com o que foi fixado** e **sem nada fixado**.

| Fator | Meia-faixa padrão |
|---|---|
| Dólar | ±R$ 1,00/US$ |
| Basis | ±R$ 6,00/sc |
| CBOT | ±150 US¢/bu |

- **Ponto de equilíbrio da curva**: movimento mais próximo de hoje em que a margem zera (96 passos entre −2 e +2 faixas, com interpolação linear entre dois pontos de sinal oposto).
- **Valor de cada R$ de dólar**: `(margem em +0,10 − margem em −0,10) ÷ 2`, com o dólar em R$ 0,10.
- **Quanto as travas poupam**: margem com travas − margem sem travas, no ponto de queda da faixa.

### 12.2 Matriz de cenários (`src/engine/scenarioMatrix.ts`)

Qualquer par de fatores nos eixos (CBOT, dólar, basis). Quatro lentes:

- **tudo**: margem total com tudo fixado.
- **aberto**: sacas não vendidas × (preço − custo por saca) + resultado das operações.
- **operações**: só o resultado das operações.
- **diferença**: margem com tudo fixado − margem sem nada fixado (quanto as travas valem).

---

## 13. Seu risco (`src/engine/riskSim.ts`)

Simulador com um fator por vez (dólar e CBOT em %, basis em R$/sc). Para cada movimento:

- Margem com as travas e margem sem as travas.
- **Valor das travas** = variação com as travas − variação sem as travas (positivo = protege).

Faixas do controle deslizante: dólar e CBOT de −100% a +100%; basis de −R$ 20 a +R$ 20 (passo 0,5).

**Cartões de risco**: queda de 1% no dólar e no CBOT, e de R$ 1/sc no basis. O maior prejuízo mostra o fator mais perigoso.

**Ponto de zero**: movimento mais próximo de hoje em que a margem zera. Varredura (dólar e CBOT de −99% a +200%, passo 1%; basis ±R$ 60, passo 0,5) e bisseção de 80 iterações.

**Dólar de cada movimento**: com trava, o dólar efetivo é `fxEf` (seção 2). Sem trava, é o dólar de mercado.

**Barreiras no risco**: cada KO que ainda cobre é avaliado no pior caso (tocado). Só conta o que não foi liquidado.

---

## 14. Demonstrativo de resultado (DRE mini)

Arquivo: `src/ui/MiniDre.tsx`. Valores em R$ (ou US$, na moeda escolhida):

**Receita:**
- Cada venda válida: `sacas × R$/sc da venda`
- Em aberto: `(produção − sacas vendidas) × preço na fazenda do cenário`
- Lucro/prejuízo das operações financeiras (só aparece se não é zero)

**Custos:**
- Custo por grupo (quando há categorias preenchidas). Se o modo é "total" e os grupos somam um valor diferente do custo total do cenário, cada grupo é escalado pela razão entre os dois. No modo "categorias" a soma é a própria soma dos grupos.
- Custo das operações: prêmios pagos e taxas. Prêmios recebidos reduzem o custo.

Os valores podem ser mostrados em total, por saca ou por hectare, conforme a escolha do produtor (`per`).

---

## 15. Insumos (adubação e defensivos)

Arquivo: `src/engine/products.ts`.

**Teores** (fração): MAP 11-52-00; DAP 18-46-00; superfosfato simples 0-18-0; superfosfato triplo 0-46-0; KCl 0-0-60; sulfato de potássio 0-0-50; ureia 45-0-0; nitrato de amônio 32-0-0; sulfato de amônio 21-0-0; nitrato de cálcio 15-0-0. Fórmula própria: teores somam no máximo 100%.

**Dose para uma meta de nutriente** (kg/ha): `dose = meta (kg/ha) ÷ teor`.

**Custo da linha** (R$/ha), `preço × fx` se for dólar:

| Unidade do preço | Dose em | Custo/ha |
|---|---|---|
| R$/t | t ou kg | `toneladas × (preço + frete por t)` |
| R$/kg | kg ou t | `kg × preço` |
| R$/L | L | `dose × preço × aplicações` |
| R$/ha | — | preço direto |

**Nutrientes entregues** (kg/ha): `dose (kg) × teor` por nutriente.

**Sugestão de formulação**: primeiro o fósforo (dose pelo P₂O₅ da meta), depois o potássio (dose pelo K₂O), e o nitrogênio pelo que falta depois do N que veio do fosfato.

**Equivalência em sacas:**
- Sacas por hectare = custo/ha ÷ preço na fazenda
- Sacas por tonelada do insumo = preço por t ÷ preço na fazenda

---

## 16. Calendário e preço histórico

- **Dia de hoje** usa o fuso local do usuário, não UTC (`todayIso`).
- **Preço de uma data**: o fechamento do dia. Se não houver, o último fechamento anterior, até 7 dias antes (`settleAt`).
- **Dias úteis**: segunda a sexta, exceto feriados CME (seção 8.3).

---

## 17. Pendências que afetam os números

1. **Mercado provisório**: CBOT, dólar e basis são do fechamento de 26/10/2026. Não há API. Todo número muda quando o dado for trocado.
2. **FOB provisório**: Itaqui, Barcarena e Cascavel (soja) usam valores absolutos antigos (`PROVISIONAL_BASE_USC` em `src/data/fobPoints.ts`).
3. **Vendas e operações** só existem como o produtor digita. Não há importação automática.
4. **Corretagem e custos de operação** são digitados. Não há tabela de corretoras.
5. **Dólar de vendas em US$ com dólar em aberto** usa o dólar do cenário (ou o de mercado nos resumos). Se o produtor quer um dólar fixo, precisa digitá-lo.
