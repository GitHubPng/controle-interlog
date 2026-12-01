# Controle Interlog

App web para controlar entregas e o pagamento diário dos motoristas.
Sem servidor, sem conta, sem build. Os dados ficam num arquivo JSON numa pasta
do computador do usuário.

## Como publicar

Suba estes arquivos na raiz de um repositório e ligue o GitHub Pages apontando
para a branch principal. Não há passo de build.

    index.html
    src/app.js
    src/calculo.js
    src/estilo.css
    src/formularios.js
    src/planilha.js
    src/store.js

O arquivo de dados do usuário **nunca** entra no repositório.

## Como o usuário usa

1. Abre a página no Chrome ou no Edge.
2. Clica em "Escolher pasta" e aponta uma pasta do computador, por exemplo uma
   dentro do iCloud ou do Google Drive, se quiser sincronizar entre máquinas.
3. Na primeira vez, clica em "Importar planilha" e escolhe o
   Controle_Entregas_Interlog.xlsx. O histórico inteiro é lido de uma vez.
4. Dali em diante, lança entregas e fecha dias pelos formulários. Cada
   alteração grava o arquivo na hora.

Nas vezes seguintes a página reencontra a pasta sozinha e só pede um clique de
permissão, porque o navegador exige gesto do usuário para reabrir o acesso.

## Onde ficam os dados

Dentro da pasta escolhida:

    interlog-dados.json
    backups/interlog-dados-AAAA-MM-DD.json

Antes de qualquer escrita no arquivo principal, o conteúdo anterior é copiado
para a pasta de backups, uma vez por dia. Se o backup falhar, a escrita é
abortada: é preferível não gravar a arriscar o histórico.

## Limitação conhecida

Gravar em pasta depende da File System Access API, que existe no Chrome e no
Edge e não existe no Safari nem no Firefox. Nesses dois a página abre, importa
e consulta, mas não grava. A tela avisa isso logo na entrada.

## Decisões que valem lembrar

O imposto não é gravado em lugar nenhum: é sempre `frete * config.taxaImposto`.
Os totais do fechamento também não são gravados: saem das entregas com a mesma
data e o mesmo motorista, ignorando as canceladas. Isso impede que um total
gravado fique mentindo depois que alguém corrige uma entrega.

Motorista e cliente só podem ser escolhidos de uma lista, nunca digitados. Foi
um nome digitado de dois jeitos, LUIZ WERMUT e LUIZ WERMUTH, que fez um dia de
trabalho somar zero na planilha sem ninguém perceber. Destinatário e cidade
aceitam nome novo, por um caminho explícito, porque mudam toda semana.

## Testes

    node teste-planilha.mjs      # importação e exportação contra as planilhas reais
    node teste-integracao.mjs    # carrega a página inteira num DOM e confere os números

Os dois conferem contra os valores reais da operação: 151 entregas, 41
fechamentos, 212.357,18 faturado, 29.730,07 de imposto e 108.800,00 pagos.
