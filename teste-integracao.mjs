import { JSDOM } from 'jsdom';
import * as XLSXmod from 'xlsx';
import fs from 'fs';

const html = fs.readFileSync('index.html', 'utf8');
const dom = new JSDOM(html, { url: 'https://exemplo.test/', pretendToBeVisual: true });
global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.Node = dom.window.Node;
global.FileReader = dom.window.FileReader;
global.XLSX = XLSXmod.default || XLSXmod;
dom.window.XLSX = global.XLSX;

const app = await import('./src/app.js');
const { importarDeXlsx } = await import('./src/planilha.js');
const C = await import('./src/calculo.js');

const buf = fs.readFileSync('/home/claude/build/Controle_Entregas_Interlog_v2.xlsx');
const r = importarDeXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
if (!r.ok) { console.error('FALHOU importar:', r.motivo); process.exit(1); }

const dados = r.dados;
const ent = C.entregasEnriquecidas(dados);
const fec = C.fechamentosEnriquecidos(dados);
const vivas = ent.filter(e => e.status !== 'CANCELADO');
const k = C.indicadores(ent, fec, dados);

function chk(nome, got, esp) {
  const ok = Math.abs((+got) - (+esp)) < 0.005;
  console.log((ok ? 'OK  ' : 'ERRO') + ' ' + nome + ': ' + got + (ok ? '' : ' (esperado ' + esp + ')'));
  if (!ok) process.exitCode = 1;
}
chk('entregas', ent.length, 151);
chk('fechamentos', fec.length, 41);
chk('faturado', k.faturado, 212357.18);
chk('imposto', k.imposto, 29730.07);
chk('pago', k.pago, 108800);
chk('sobra', k.sobra, 66180.08);
chk('sem fechamento', C.diasSemFechamento(ent).reduce((s, g) => s + g.qtd, 0), 9);

const cli = C.resumoPorCliente(vivas);
console.log('clientes:', cli.map(c => c.nome + '=' + c.frete.toFixed(2)).join(' | '));
const mot = C.resumoPorMotorista(fec);
chk('motoristas no resumo', mot.length, 16); // 15 nomes + o fechamento de 30/11 sem motorista
chk('soma recebido', mot.reduce((s, m) => s + m.recebido, 0), 108800);
const meses = C.resumoPorMes(vivas, fec);
console.log('meses:', meses.map(m => C.mesBr(m.mes) + '=' + m.faturado.toFixed(2)).join(' | '));
chk('datas em ISO', dados.entregas.every(e => /^\d{4}-\d{2}-\d{2}$/.test(e.data)) ? 1 : 0, 1);
chk('data br da primeira', C.dataBr(dados.entregas[0].data) === '02/09/2026' ? 1 : 0, 1);
console.log('nomes desencontrados:', JSON.stringify(C.nomesDesencontrados(dados)));

// render de verdade sobre o DOM
const alvo = dom.window.document;
global.__DADOS = dados;
console.log('--- DOM antes:', alvo.getElementById('kpis').children.length, 'indicadores');

// --- exercita o caminho real da tela: usuário escolhe o arquivo
const file = new dom.window.File([buf], 'planilha.xlsx',
  { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
const input = alvo.getElementById('arquivoXlsx');
Object.defineProperty(input, 'files', { value: [file], writable: true, configurable: true });
input.dispatchEvent(new dom.window.Event('change'));

await new Promise(res => setTimeout(res, 800));

const kpis = alvo.getElementById('kpis');
const linhasEnt = alvo.querySelectorAll('#gradeEntregas tbody tr').length;
const linhasFec = alvo.querySelectorAll('#gradeFechamentos tbody tr').length;
console.log('--- apos importar pela tela');
console.log('app visivel:', alvo.getElementById('app').hidden === false);
console.log('indicadores:', kpis.children.length,
  '|', [...kpis.querySelectorAll('.kpi-valor')].map(n => n.textContent).join(' / '));
console.log('linhas entregas:', linhasEnt, '| linhas fechamento:', linhasFec);
console.log('conta:', alvo.getElementById('contaEntregas').textContent);
console.log('opcoes mes:', alvo.getElementById('fMes').options.length,
  '| motoristas:', alvo.getElementById('fMotorista').options.length,
  '| clientes:', alvo.getElementById('fCliente').options.length);
console.log('pend sem fechamento linhas:',
  alvo.querySelectorAll('#pendSemFechamento tbody tr').length);

// filtra por um mês e confere que tudo recalcula
const sel = alvo.getElementById('fMes');
sel.value = '2026-11';
sel.dispatchEvent(new dom.window.Event('change'));
console.log('--- filtrado em novembro');
console.log('indicadores:', [...kpis.querySelectorAll('.kpi-valor')].map(n => n.textContent).join(' / '));
console.log('linhas entregas:', alvo.querySelectorAll('#gradeEntregas tbody tr').length);
if (linhasEnt !== 151 || linhasFec !== 41) { console.log('ERRO nas grades'); process.exitCode = 1; }
