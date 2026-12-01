import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire('/home/claude/');
globalThis.XLSX = require('/home/claude/node_modules/xlsx');
const { importarDeXlsx, exportarParaXlsx } = await import('/home/claude/interlog/src/planilha.js');

const arqs = ['/home/claude/build/Controle_Entregas_Interlog_v2.xlsx', '/home/claude/xl_in/bf82d7dd-Controle_Entregas_Interlog_ATUAL.xlsx'];
let falhas = 0;
const confere = (nome, obtido, esperado) => {
  const ok = obtido === esperado; if (!ok) falhas++;
  console.log((ok ? 'OK   ' : 'FALHA'), nome, obtido, ok ? '' : '(esperado ' + esperado + ')');
};
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
for (const a of arqs) {
  console.log('\n=== ' + a);
  const b = fs.readFileSync(a);
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  const r = importarDeXlsx(ab);
  if (!r.ok) { console.log('ERRO', r.motivo); falhas++; continue; }
  const d = r.dados;
  const val = d.entregas.filter((e) => e.status !== 'CANCELADO');
  confere('entregas', d.entregas.length, 151);
  confere('fechamentos', d.fechamentos.length, 41);
  confere('taxa', d.config.taxaImposto, 0.14);
  confere('faturamento', r2(val.reduce((s, e) => s + e.frete, 0)), 212357.18);
  confere('imposto', r2(val.reduce((s, e) => s + r2(e.frete * d.config.taxaImposto), 0)), 29730.07);
  confere('pago', r2(d.fechamentos.reduce((s, f) => s + f.negociado, 0)), 108800);
  confere('sem campo imposto', d.entregas.some((e) => 'imposto' in e), false);
  confere('primeira data', d.entregas[0].data, '2026-09-02');
  confere('datas ISO', d.entregas.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.data)), true);
  console.log('motoristas', d.motoristas.length, 'clientes', d.clientes.map((c) => c.nome).join(' | '));
  console.log('exemplo motorista', JSON.stringify(d.motoristas.find((m) => m.nome === 'VILSO')));
  console.log('avisos (' + r.avisos.length + '):'); r.avisos.forEach((x) => console.log('  - ' + x));
  // exportação: abrir de volta
  const blob = exportarParaXlsx(d);
  const wb = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: 'array' });
  confere('abas exportadas', wb.SheetNames.join(','), 'Entregas,Fechamento,Resumo');
  const e1 = XLSX.utils.sheet_to_json(wb.Sheets.Entregas, { header: 1, raw: false });
  console.log('export Entregas linha 2:', JSON.stringify(e1[1]));
  const f1 = XLSX.utils.sheet_to_json(wb.Sheets.Fechamento, { header: 1, raw: false });
  console.log('export Fechamento linha 2:', JSON.stringify(f1[1]));
  confere('linhas export entregas', e1.length, 152);
  confere('linhas export fechamento', f1.length, 42);
  const res = XLSX.utils.sheet_to_json(wb.Sheets.Resumo, { header: 1, raw: false });
  console.log('Resumo topo:', JSON.stringify(res.slice(0, 6)));
}
// Casos de borda
const bad = importarDeXlsx(new ArrayBuffer(0)); console.log('\nvazio:', JSON.stringify(bad));
const saveX = globalThis.XLSX; delete globalThis.XLSX;
console.log('sem XLSX:', JSON.stringify(importarDeXlsx(new ArrayBuffer(8)))); globalThis.XLSX = saveX;
console.log('\n' + (falhas ? 'FALHAS: ' + falhas : 'TUDO CERTO'));
process.exit(falhas ? 1 : 0);
