# Controle Interlog — app web, sem build, sem servidor

Projeto real: controla entregas de uma transportadora e o pagamento diário dos
motoristas. Hoje vive numa planilha Excel. Vira um app estático hospedado no
GitHub Pages. Os dados NUNCA vão para servidor nenhum: ficam num arquivo JSON
numa pasta do computador do usuário, acessada pela File System Access API.

Público: um único usuário, dono de transportadora, em Mac, pouco íntimo de
tecnologia. Ele lança entregas durante a semana e fecha o dia de cada motorista.

## Regras duras do projeto

- JavaScript puro no navegador. Sem framework, sem bundler, sem npm, sem TypeScript.
- Cada arquivo é um ES module (`export`/`import`), carregado por `<script type="module">`.
- Sem dependência externa, com UMA exceção: SheetJS, já carregado globalmente
  como `XLSX` a partir de `https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js`.
  Nunca faça `import` do SheetJS; use a global `XLSX` e verifique `typeof XLSX === 'undefined'`.
- Nada de `alert`, `confirm` ou `prompt`.
- Todo texto visível ao usuário em português do Brasil.
- Dinheiro sempre formatado com `toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2})`.
- Nunca mencione cores em comentários, nomes de variáveis ou texto de interface.
- Comentários em português, curtos, só onde a intenção não é óbvia.
- Código defensivo: este app guarda dinheiro. Nenhuma operação pode perder dado silenciosamente.

## Modelo de dados (contrato — não invente campos nem renomeie)

Arquivo gravado: `interlog-dados.json`, UTF-8, um único objeto:

```json
{
  "versao": 1,
  "config": { "taxaImposto": 0.14 },
  "motoristas": [ { "id": "m1", "nome": "VILSO", "placas": ["ILV0285"], "ativo": true } ],
  "clientes":   [ { "id": "c1", "nome": "PANATLANTICA", "ativo": true } ],
  "destinatarios": [ { "id": "d1", "nome": "FOCKINK" } ],
  "cidades":    [ { "id": "ci1", "nome": "PANAMBI" } ],
  "entregas": [
    { "id": "e1", "data": "2026-09-02", "motoristaId": "m1", "placa": "ILV0285",
      "ctrc": "2942", "clienteId": "c1", "destinatarioId": "d1", "cidadeId": "ci1",
      "peso": 21840, "frete": 5435, "status": "NORMAL", "obs": "" }
  ],
  "fechamentos": [
    { "id": "f1", "data": "2026-09-02", "motoristaId": "m1", "negociado": 3200, "obs": "" }
  ]
}
```

Notas do modelo, valem para todos:
- `data` é sempre string `YYYY-MM-DD`. Nunca objeto Date dentro do JSON.
- `status` é `"NORMAL"`, `"CANCELADO"` ou `"VER OBS"`. Entrega `CANCELADO` não soma em nada.
- `imposto` NÃO é gravado. É sempre derivado: `frete * config.taxaImposto`, arredondado a 2 casas.
- Fechamento não guarda totais. Os totais do dia são derivados das entregas
  com a mesma `data` e o mesmo `motoristaId`, ignorando as canceladas.
- `sobra = totalFrete - totalImposto - negociado`.
- `id` é string gerada por `crypto.randomUUID()` quando disponível, com fallback
  para `'x' + Date.now().toString(36) + Math.random().toString(36).slice(2,8)`.
- Nomes de motorista, cliente, destinatário e cidade são guardados em MAIÚSCULAS, sem espaço nas pontas.

## Divisão de arquivos

- `src/store.js` — persistência em disco (agente A)
- `src/planilha.js` — importar do .xlsx e exportar para .xlsx (agente B)
- `src/formularios.js` — formulários de lançamento e de fechamento (agente C)
- `index.html` + `src/estilo.css` — casca e estilo (agente D)
- `src/calculo.js` e `src/app.js` — derivações, filtros, resumo e amarração (feitos pelo integrador, não pelos agentes)

Cada agente escreve SOMENTE o seu arquivo. Não crie, edite nem assuma o conteúdo
dos arquivos dos outros. Se precisar de algo de outro módulo, use exatamente a
assinatura publicada abaixo.

## Assinaturas públicas (contrato entre os módulos)

### src/store.js
```js
export function suportado()            // → boolean: a File System Access API existe neste navegador
export async function temPastaSalva()  // → boolean: existe handle guardado no IndexedDB
export async function escolherPasta()  // → {ok:true} | {ok:false, motivo:string}  (abre o seletor; só chamar em clique)
export async function reconectar()     // → {ok:true} | {ok:false, motivo:string}  (usa o handle salvo, repede permissão)
export async function carregar()       // → {ok:true, dados:Object, novo:boolean} | {ok:false, motivo:string}
export async function salvar(dados)    // → {ok:true, backup:string|null} | {ok:false, motivo:string}
export async function esquecerPasta()  // → void  (apaga o handle do IndexedDB)
export function nomeDaPasta()          // → string|null  (nome da pasta conectada, para mostrar na tela)
```

### src/planilha.js
```js
export function importarDeXlsx(arrayBuffer)  // → {ok:true, dados:Object, avisos:string[]} | {ok:false, motivo:string}
export function exportarParaXlsx(dados)      // → Blob  (workbook .xlsx)
```

### src/formularios.js
```js
export function montarFormEntrega(container, dados, opcoes)     // → {destruir():void}
export function montarFormFechamento(container, dados, opcoes)  // → {destruir():void}
```

### src/calculo.js  (feito pelo integrador; os agentes podem usar)
```js
export function impostoDe(entrega, dados)   // → number
export function totaisDoDia(dados, dataISO, motoristaId)  // → {qtd, frete, imposto}
export function nomePorId(dados, colecao, id)             // → string
```
