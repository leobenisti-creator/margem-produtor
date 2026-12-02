# Margem

App web para o produtor de soja e milho calcular a margem por saca, por hectare e da safra inteira, e testar o que acontece com a margem quando o dólar, o CBOT, o basis ou o custo mudam.

Roda inteiro no navegador: sem back-end, sem login. Os dados do produtor ficam só no `localStorage` do navegador.

Todas as contas estão descritas em [CALCULOS.md](CALCULOS.md).

## Telas

- **Simulador**: dados da lavoura, custo (total ou por categoria), frete e taxas, vendas já feitas, operações em bolsa e meta de margem.
- **Comercialização**: matriz CBOT × dólar, vendas, operações e exposição (basis, CBOT e dólar em aberto).
- **Resultados**: análise da meta, curvas, cenários prontos e "Seu risco".
- **Início**: resumo com fotos e um exemplo ao vivo.

## Requisitos

- Node.js (o projeto foi testado com a v26.12.1)
- npm

## Como rodar

```
npm install
npm run dev        # servidor de desenvolvimento em http://localhost:5173
```

## Testes e checagens

| Comando | O que faz |
|---|---|
| `npm test` | roda a suíte inteira (Vitest, 163 arquivos, 2035 testes) |
| `npm run lint` | checagem de tipos (`tsc --noEmit`) |
| `npm run build` | gera o site estático em `dist/` |
| `npm run preview` | serve o `dist/` para conferir o build |

Para rodar um arquivo só:

```
npx vitest run src/engine/calc.test.ts
```

A suíte roda com jsdom. Leva alguns minutos na primeira vez.

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `src/engine` | Motor de cálculo em TypeScript puro (margem, produção, vendas, operações, exposição, meta, risco). Sem interface. É a única fonte dos números. |
| `src/state` | Estado do app: reducer, persistência em `localStorage`, custos, vendas e base. |
| `src/data` | Tipos, provedor de mercado estático, pontos FOB, `seed-2026-10-26.json` (preços de mercado). |
| `src/ui` | Componentes, cartões, matriz, gavetas de explicação. |
| `src/pages` | As telas: `Simulador`, `Comercializacao`, `Resultados`, `Inicio`, `PrecoOrigem`. |
| `src/xlsx` | Modelo de planilha Excel: baixar, preencher e importar. |
| `src/styles` | Tokens de cor e tipografia (tema claro e escuro). |
| `public/photos` | Fotos da tela Início (licenças em `public/photos/LICENCAS.md`). |
| `scripts` | Scripts Python que geram os JSONs de `src/data` a partir de CSVs de coleta. |

## Dados de mercado

Os preços são fixos, do fechamento de **26/10/2026**, e aparecem sempre com a data e a fonte. Não há atualização automática.

Pontos FOB de Itaqui, Barcarena e Cascavel (soja) são provisórios (ver `src/data/fobPoints.ts`).

## Regenerar os dados (seed e referências)

Os dois scripts em `scripts/` usam só a biblioteca padrão do Python. Eles leem CSVs de coleta que ficam **fora do repositório**. A pasta é a constante `SRC` no topo de cada script (hoje um caminho local do Windows). Se a pasta mudar, edite `SRC` nos dois.

```
python scripts/build_seed.py
python scripts/build_reference.py
```

## Sobre o que está no repositório

O repositório guarda o código-fonte, os testes e a configuração. Documentos de processo (planos, relatórios de revisão, protótipos, capturas de tela e notas de memória) não são versionados desde a limpeza de 02/12/2026. Eles continuam no histórico do git.
