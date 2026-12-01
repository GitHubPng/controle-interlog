// Teste adversarial do módulo de captura (src/captura.js).
// Rodar: node teste-captura.mjs   (de dentro de /home/claude/controle-interlog)
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import fs from 'fs';

globalThis.XLSX = (await import('xlsx')).default;

const C = await import('./src/captura.js');
const K = await import('./src/calculo.js');
const { importarDeXlsx } = await import('./src/planilha.js');

/* ---------- mini harness ---------- */
const cenarios = [];
let falhas;
function cenario(nome, fn) { cenarios.push({ nome, fn }); }
function afirmar(cond, msg) { if (!cond) falhas.push(msg); }
function igual(a, b, msg) {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) falhas.push(msg + '\n      esperado: ' + sb + '\n      obtido:   ' + sa);
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const reais = (n) => Math.round(n * 100) / 100;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
function novoIDB() { globalThis.indexedDB = new IDBFactory(); }
const emPortugues = (t) => typeof t === 'string' && t.length > 8 &&
  /[ãáéíóúçê]|não|pacote|base|arquivo|lançamento|entrega|fechamento|formato|identificador|preciso/i.test(t) &&
  !/undefined|TypeError|Cannot read|is not|DataError|object/.test(t);

function baseMinima() {
  return {
    versao: 1, config: { taxaImposto: 0.14 },
    motoristas: [{ id: 'm1', nome: 'VILSO', placas: ['ILV0285'], ativo: true },
                 { id: 'm2', nome: 'CLAUDIO', placas: [], ativo: true }],
    clientes: [{ id: 'c1', nome: 'PANATLANTICA', ativo: true }, { id: 'c2', nome: 'OUTRO', ativo: true }],
    destinatarios: [{ id: 'd1', nome: 'FOCKINK' }, { id: 'd2', nome: 'NAOUSADO' }],
    cidades: [{ id: 'ci1', nome: 'PANAMBI' }, { id: 'ci2', nome: 'NAOUSADA' }],
    entregas: [
      { id: 'e0', data: '2026-09-01', motoristaId: 'm1', placa: 'ILV0285', ctrc: '100', clienteId: 'c1',
        destinatarioId: 'd1', cidadeId: 'ci1', peso: 1000, frete: 1000, status: 'NORMAL', obs: '' }
    ],
    fechamentos: [{ id: 'f0', data: '2026-09-01', motoristaId: 'm1', negociado: 500, obs: '' }]
  };
}
function ent(id, extra) {
  return Object.assign({ id, data: '2026-10-05', motoristaId: 'm1', placa: 'ILV0285', ctrc: 'C' + id,
    clienteId: 'c1', destinatarioId: 'd1', cidadeId: 'ci1', peso: 500, frete: 1000, status: 'NORMAL', obs: '' }, extra || {});
}
function fech(id, extra) {
  return Object.assign({ id, data: '2026-10-05', motoristaId: 'm1', negociado: 700, obs: '' }, extra || {});
}
function pacoteCru(extra) {
  return Object.assign({ tipo: C.TIPO_PACOTE, versao: 1, geradoEm: '2026-10-05T10:00:00.000Z',
    entregas: [], fechamentos: [], cadastros: { motoristas: [], clientes: [], destinatarios: [], cidades: [] } }, extra || {});
}
async function pacoteDoAparelho(entregas, fechamentos, dadosParaCadastros) {
  for (const e of entregas) await C.guardar('entrega', e);
  for (const f of fechamentos || []) await C.guardar('fechamento', f);
  const r = await C.montarPacote(dadosParaCadastros);
  afirmar(r.ok, 'montarPacote deveria funcionar');
  return r.pacote;
}

/* ---------- 1 ---------- */
cenario('1. Guardar 3 entregas e 2 fechamentos, listar, contagem e ordem de criação', async () => {
  novoIDB();
  const ordem = ['e-a', 'f-a', 'e-b', 'e-c', 'f-b'];
  for (const id of ordem) {
    const r = id.startsWith('f') ? await C.guardar('fechamento', fech(id)) : await C.guardar('entrega', ent(id));
    afirmar(r.ok === true, 'guardar ' + id + ' deveria devolver ok');
    await dormir(3);
  }
  const l = await C.listar();
  afirmar(l.ok, 'listar deveria funcionar');
  igual(l.itens.length, 5, 'listar deveria devolver 5 itens');
  igual(await C.contar(), 5, 'contar deveria devolver 5');
  igual(l.itens.map((i) => i.id), ordem, 'a ordem deveria ser a de criação');
  igual(l.itens.filter((i) => i.tipo === 'entrega').length, 3, 'deveriam ser 3 entregas');
  igual(l.itens.filter((i) => i.tipo === 'fechamento').length, 2, 'deveriam ser 2 fechamentos');
  const x = ent('e-a'); x.frete = 1;
  igual(l.itens[0].dado.frete, 1000, 'o dado guardado não pode mudar quando o objeto original muda depois');
  const rm = await C.remover('entrega', 'e-b');
  igual([rm.ok, await C.contar()], [true, 4], 'remover deveria tirar 1');
  await C.limpar();
  igual(await C.contar(), 0, 'limpar deveria zerar');
});

/* ---------- 2 ---------- */
cenario('2. Pacote leva só os cadastros usados pelos lançamentos', async () => {
  novoIDB();
  const base = baseMinima();
  const pac = await pacoteDoAparelho(
    [ent('p1', { motoristaId: 'm1', clienteId: 'c1', destinatarioId: 'd1', cidadeId: 'ci1' })],
    [fech('pf1', { motoristaId: 'm2' })], base);
  igual(pac.tipo, 'interlog-captura', 'tipo do pacote');
  igual(pac.cadastros.motoristas.map((m) => m.id).sort(), ['m1', 'm2'], 'motoristas: o da entrega e o do fechamento, nada mais');
  igual(pac.cadastros.clientes.map((m) => m.id), ['c1'], 'só o cliente usado (c2 não)');
  igual(pac.cadastros.destinatarios.map((m) => m.id), ['d1'], 'só o destinatário usado (d2 não)');
  igual(pac.cadastros.cidades.map((m) => m.id), ['ci1'], 'só a cidade usada (ci2 não)');
  // roundtrip por Blob
  const txt = await C.pacoteParaBlob(pac).text();
  igual(JSON.parse(txt), JSON.parse(JSON.stringify(pac)), 'o Blob deveria carregar o mesmo pacote');
});

/* ---------- 3 ---------- */
cenario('3. Mesclar o pacote numa base: contagens antes e depois (contrato novo: base de entrada intacta, resultado em r.dados)', async () => {
  novoIDB();
  const base = baseMinima();
  const pac = await pacoteDoAparelho([ent('p1'), ent('p2'), ent('p3')], [fech('pf1'), fech('pf2', { data: '2026-10-06' })], base);
  const foto = clone(base);
  const r = C.mesclar(base, JSON.parse(JSON.stringify(pac)));
  afirmar(r.ok, 'mesclar deveria funcionar');
  igual(base, foto, 'a base recebida NÃO pode ser alterada pela mescla');
  afirmar(r.dados !== base, 'r.dados deveria ser outro objeto, não a base recebida');
  const d = r.dados;
  igual([r.entregasNovas, r.fechamentosNovos, r.entregasRepetidas, r.fechamentosRepetidos], [3, 2, 0, 0], 'relatório de novos/repetidos');
  igual([d.entregas.length, d.fechamentos.length], [foto.entregas.length + 3, foto.fechamentos.length + 2], 'contagens do resultado');
  igual(d.motoristas.length, foto.motoristas.length, 'motorista que já existia não pode ser duplicado');
  igual(r.cadastrosNovos, 0, 'nenhum cadastro novo');
  igual(r.conflitos.length + r.pendentes.length, 0, 'sem conflitos nem pendentes: ' + JSON.stringify(r.pendentes));
  afirmar(/3 entrega/.test(C.resumoDaMescla(r)) && /2 fechamento/.test(C.resumoDaMescla(r)), 'resumo em português deveria citar 3 entregas e 2 fechamentos: ' + C.resumoDaMescla(r));
  igual(d.config, foto.config, 'config preservada');
  const comExtra = Object.assign(baseMinima(), { campoDoFuturo: { a: 1 } });
  igual(C.mesclar(comExtra, pacoteCru()).dados.campoDoFuturo, { a: 1 }, 'chaves desconhecidas da base são preservadas');
});

cenario('4. Idempotência: mesclar o MESMO pacote duas vezes', async () => {
  novoIDB();
  const base = baseMinima();
  const pac = await pacoteDoAparelho([ent('p1'), ent('p2')], [fech('pf1')], base);
  const texto = JSON.stringify(pac);
  const r1 = C.mesclar(base, JSON.parse(texto));
  const b1 = r1.dados;
  const fotoDepois1 = clone(b1);
  const r2 = C.mesclar(b1, JSON.parse(texto));
  igual([r2.entregasNovas, r2.fechamentosNovos, r2.cadastrosNovos], [0, 0, 0], '2ª mescla não pode acrescentar nada');
  igual([r2.entregasRepetidas, r2.fechamentosRepetidos], [2, 1], '2ª mescla: tudo em repetidos');
  igual(r2.conflitos.length, 0, '2ª mescla não pode gerar conflito');
  igual(r2.dados, fotoDepois1, 'o resultado da 2ª mescla deve ser igual ao da 1ª');
  igual(b1, fotoDepois1, 'a entrada da 2ª mescla não pode mudar');
  const baseDisco = JSON.parse(JSON.stringify(r2.dados));
  const r3 = C.mesclar(baseDisco, JSON.parse(texto));
  igual([r3.entregasNovas, r3.entregasRepetidas, r3.conflitos.length], [0, 2, 0], '3ª mescla, base recarregada do disco');
  const reord = JSON.parse(texto);
  reord.entregas = reord.entregas.map((e) => Object.fromEntries(Object.entries(e).reverse()));
  const r4 = C.mesclar(baseDisco, reord);
  igual([r4.entregasRepetidas, r4.conflitos.length], [2, 0], 'mesmas entregas com chaves em outra ordem deveriam ser repetidas, não conflito');
  igual(r1.entregasNovas, 2, 'sanidade da 1ª mescla');
  // duplicata dentro do próprio pacote
  const pd = pacoteCru({ entregas: [ent('d1'), ent('d1')] });
  const rd = C.mesclar(baseMinima(), pd);
  igual([rd.entregasNovas, rd.entregasRepetidas], [1, 1], 'a mesma entrega duas vezes no mesmo pacote: 1 nova, 1 repetida');
});

cenario('5. Não sobrescrita: entrega existente com campo alterado vira conflito', async () => {
  novoIDB();
  const base = baseMinima();
  const alterada = clone(base.entregas[0]); alterada.frete = 9999;
  const r = C.mesclar(base, pacoteCru({ entregas: [alterada, ent('p9')] }));
  igual(r.dados.entregas.find((e) => e.id === 'e0').frete, 1000, 'a base deveria manter o frete antigo');
  igual(r.conflitos.length, 1, 'deveria haver exatamente 1 conflito relatado');
  igual([r.conflitos[0] && r.conflitos[0].tipo, r.conflitos[0] && r.conflitos[0].id], ['entrega', 'e0'], 'conflito aponta a entrega e0');
  afirmar(r.conflitos[0] && /já existe/.test(r.conflitos[0].texto), 'texto do conflito em português');
  igual(r.entregasNovas, 1, 'a outra entrega nova deve entrar normalmente');
  const f2 = clone(base.fechamentos[0]); f2.negociado = 1;
  const r2 = C.mesclar(base, pacoteCru({ fechamentos: [f2] }));
  igual([r2.dados.fechamentos[0].negociado, r2.conflitos.length], [500, 1], 'fechamento alterado: mantém o antigo e relata conflito');
  const e3 = clone(base.entregas[0]); e3.obs = 'chegou com avaria';
  const r3 = C.mesclar(base, pacoteCru({ entregas: [e3] }));
  igual([r3.dados.entregas[0].obs, r3.conflitos.length], ['', 1], 'obs diferente também é conflito e não sobrescreve');
  const pac2 = pacoteCru({ entregas: [ent('q1')] });
  const b2 = C.mesclar(baseMinima(), clone(pac2)).dados;
  b2.entregas.find((e) => e.id === 'q1').frete = 1234;
  const r4 = C.mesclar(b2, clone(pac2));
  igual([r4.dados.entregas.find((e) => e.id === 'q1').frete, r4.conflitos.length], [1234, 1], 'correção feita no PC preservada e avisada na reimportação');
});

cenario('6. Referências inexistentes viram aviso em pendentes (e a decisão de entrar)', async () => {
  novoIDB();
  const base = baseMinima();
  const pac = pacoteCru({ entregas: [
    ent('r1', { motoristaId: 'FANTASMA', ctrc: 'R1' }),
    ent('r2', { clienteId: 'FANTASMA', ctrc: 'R2' }),
    ent('r3', { destinatarioId: 'FANTASMA', ctrc: 'R3' }),
    ent('r4', { cidadeId: 'FANTASMA', ctrc: 'R4' }),
    ent('r5', { motoristaId: '', ctrc: 'R5' })
  ], fechamentos: [fech('rf1', { motoristaId: 'FANTASMA', data: '2026-10-09' })] });
  const r = C.mesclar(base, pac);
  const txt = r.pendentes.join(' | ');
  afirmar(/R1[^|]*motorista/.test(txt), 'motorista inexistente deveria gerar aviso citando o CTRC R1');
  afirmar(/R2[^|]*cliente/.test(txt), 'cliente inexistente deveria gerar aviso citando o CTRC R2');
  afirmar(/R3[^|]*destinat/.test(txt), 'destinatário inexistente deveria gerar aviso citando R3');
  afirmar(/R4[^|]*cidade/.test(txt), 'cidade inexistente deveria gerar aviso citando R4');
  afirmar(/R5[^|]*sem motorista/.test(txt), 'entrega sem motoristaId deveria gerar aviso citando R5');
  afirmar(r.pendentes.some((p) => /fechamento/i.test(p) && /motorista/.test(p)), 'fechamento com motorista inexistente deveria gerar aviso');
  igual(r.entregasNovas, 5, 'decisão: entrar com aviso é aceitável (não perde lançamento), as 5 deveriam estar na base');
  igual(r.dados.entregas.length, 6, 'a base resultante tem 6 entregas');
  const r2 = C.mesclar(r.dados, clone(pac));
  igual([r2.entregasNovas, r2.entregasRepetidas, r2.fechamentosRepetidos], [0, 5, 1], 'reimportar não duplica');
});

cenario('7. Recusas: pacote inválido/outro tipo/vazio e base sem chaves; base intacta', async () => {
  novoIDB();
  const pacotesRuins = [
    ['null', null], ['undefined', undefined], ['string', 'texto'], ['número', 42], ['array', []],
    ['objeto vazio', {}], ['tipo de outro app', { tipo: 'outra-coisa', entregas: [] }],
    ['tipo com caixa errada', { tipo: 'Interlog-Captura', entregas: [] }],
    ['a própria base como pacote', baseMinima()]
  ];
  for (const [nome, p] of pacotesRuins) {
    const base = baseMinima(); const foto = clone(base);
    let r;
    try { r = C.mesclar(base, p); } catch (e) { falhas.push('"' + nome + '": lançou exceção em vez de recusar: ' + e.message); continue; }
    afirmar(r.ok === false, '"' + nome + '": deveria recusar');
    afirmar(emPortugues(r.motivo), '"' + nome + '": motivo deveria estar em português: ' + r.motivo);
    igual(base, foto, '"' + nome + '": a base não pode mudar');
  }
  const basesRuins = [['null', null], ['undefined', undefined], ['vazia {}', {}],
    ['sem fechamentos', { entregas: [] }], ['sem entregas', { fechamentos: [] }],
    ['entregas string', { entregas: 'x', fechamentos: [] }], ['array', []]];
  for (const [nome, b] of basesRuins) {
    const foto = clone(b === undefined ? null : b);
    let r;
    try { r = C.mesclar(b, pacoteCru({ entregas: [ent('z1')] })); } catch (e) { falhas.push('base "' + nome + '": lançou exceção: ' + e.message); continue; }
    afirmar(r.ok === false, 'base "' + nome + '": deveria recusar');
    afirmar(emPortugues(r.motivo), 'base "' + nome + '": motivo em português: ' + r.motivo);
    igual(clone(b === undefined ? null : b), foto, 'base "' + nome + '": não pode mudar');
  }
  // pacote vazio, mas legítimo: aceitar e não mudar nada
  const base = baseMinima(); const foto = clone(base);
  const r = C.mesclar(base, pacoteCru());
  afirmar(r.ok, 'pacote legítimo e vazio deveria ser aceito sem efeito');
  igual(base, foto, 'pacote vazio não pode mudar a base');
  // base sem as chaves de cadastro: hoje é aceita e as chaves são criadas
  const semCad = { entregas: [], fechamentos: [] };
  const r2 = C.mesclar(semCad, pacoteCru({ entregas: [ent('z1')] }));
  afirmar(r2.ok === false, 'DECISÃO/DEFEITO: base sem "motoristas/clientes/..." (nem versao/config) foi ACEITA e remendada em silêncio; a base real sempre tem essas chaves, então ausência indica arquivo errado ou corrompido e deveria recusar');
});

/* ---------- 8 ---------- */
cenario('8. Cadastro do celular com nome igual a um da base, id diferente (remapeamento)', async () => {
  novoIDB();
  const pac = pacoteCru({
    entregas: [ent('n1', { motoristaId: 'm-novo' })],
    fechamentos: [fech('nf1', { motoristaId: 'm-novo' })],
    cadastros: { motoristas: [{ id: 'm-novo', nome: ' vilso ', placas: [], ativo: true }], clientes: [], destinatarios: [], cidades: [] }
  });
  const base = baseMinima();
  base.entregas[0].data = '2026-10-05'; base.fechamentos[0].data = '2026-10-05';
  const foto = clone(base);
  const r = C.mesclar(base, clone(pac));
  igual(base, foto, 'base de entrada intacta');
  afirmar(r.pendentes.some((p) => /já existia/.test(p)), 'deveria avisar que o nome já existia');
  const vilsos = r.dados.motoristas.filter((m) => m.nome.trim().toUpperCase() === 'VILSO');
  igual(vilsos.length, 1, 'a base não pode ficar com dois motoristas VILSO');
  igual(r.cadastrosNovos, 0, 'nenhum cadastro novo');
  const n1 = r.dados.entregas.find((e) => e.id === 'n1');
  igual(n1 && n1.motoristaId, 'm1', 'a entrega do celular deveria apontar para m1');
  igual(r.dados.fechamentos.find((f) => f.id === 'nf1').motoristaId, 'm1', 'o fechamento do celular deveria apontar para m1');
  igual(K.totaisDoDia(r.dados, '2026-10-05', 'm1').qtd, 2, 'o dia de VILSO deveria somar a entrega antiga e a nova');
  igual(K.nomePorId(r.dados, 'motoristas', 'm-novo'), '', 'o id do celular não pode ter virado cadastro');
  // idempotência depois do remapeamento
  const r2 = C.mesclar(r.dados, clone(pac));
  igual([r2.entregasNovas, r2.fechamentosNovos, r2.cadastrosNovos, r2.entregasRepetidas, r2.fechamentosRepetidos, r2.conflitos.length],
        [0, 0, 0, 1, 1, 0], '2ª mescla do pacote remapeado: tudo repetido, sem conflito');
  igual(r2.dados, r.dados, 'a base não muda na 2ª mescla');
  const r3 = C.mesclar(JSON.parse(JSON.stringify(r2.dados)), JSON.parse(JSON.stringify(pac)));
  igual([r3.entregasNovas, r3.cadastrosNovos, r3.conflitos.length], [0, 0, 0], '3ª mescla com base recarregada do disco');
  // dois cadastros com o mesmo nome dentro do próprio pacote
  const r4 = C.mesclar(baseMinima(), pacoteCru({ cadastros: { motoristas: [
    { id: 'x1', nome: 'NOVATO', ativo: true }, { id: 'x2', nome: 'novato', ativo: true }], clientes: [], destinatarios: [], cidades: [] } }));
  igual(r4.dados.motoristas.filter((m) => /novato/i.test(m.nome)).length, 1, 'dois cadastros NOVATO no mesmo pacote deveriam virar 1');
});

cenario('9. Lançamento sem id', async () => {
  novoIDB();
  const semId = ent('x'); delete semId.id;
  for (const [nome, dado] of [['sem id', semId], ['id vazio', ent('')], ['id 0', ent(0)], ['id null', ent(null)], ['dado null', null], ['dado undefined', undefined]]) {
    let r;
    try { r = await C.guardar('entrega', dado); } catch (e) { falhas.push(nome + ': guardar lançou exceção'); continue; }
    afirmar(r.ok === false, nome + ': guardar deveria recusar');
    afirmar(emPortugues(r.motivo), nome + ': motivo em português: ' + r.motivo);
  }
  igual(await C.contar(), 0, 'nada deveria ter sido guardado');
  const r = await C.guardar('fechamento', (() => { const f = fech('y'); delete f.id; return f; })());
  igual(r.ok, false, 'fechamento sem id também recusa');
  // no pacote: entrega e fechamento sem id são ignorados com aviso
  const base = baseMinima();
  const e = ent('q'); delete e.id; const f = fech('q'); delete f.id;
  const m = C.mesclar(base, pacoteCru({ entregas: [e, null, 'lixo', 7], fechamentos: [f] }));
  igual([m.entregasNovas, m.fechamentosNovos], [0, 0], 'sem id não entra');
  afirmar(m.pendentes.length >= 2, 'deveria avisar sobre a entrega e o fechamento sem id (avisos: ' + m.pendentes.length + ')');
  afirmar(m.pendentes.every((p) => emPortugues(p)), 'avisos em português');
});

/* ---------- 10 ---------- */
cenario('10. Mesclar numa base real da planilha: totais crescem exatamente o valor acrescentado', async () => {
  novoIDB();
  const buf = fs.readFileSync('/home/claude/build/Controle_Entregas_Interlog_v2.xlsx');
  const imp = importarDeXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  afirmar(imp.ok, 'planilha deveria importar: ' + imp.motivo);
  const base = imp.dados;
  igual([base.entregas.length, base.fechamentos.length], [151, 41], 'a planilha deveria ter 151 entregas e 41 fechamentos');
  const original = clone(base);
  const ind = (d) => K.indicadores(K.entregasEnriquecidas(d), K.fechamentosEnriquecidos(d), d);
  const antes = ind(base);

  const m1 = base.motoristas[0].id, m2 = base.motoristas[1].id;
  const cli = base.clientes[0].id;
  const fExist = base.fechamentos[0];            // dia que já está fechado
  const diaNovo = '2027-01-05';
  afirmar(K.totaisDoDia(base, diaNovo, m1).qtd === 0, 'sanidade: dia novo sem entregas');
  const comum = { clienteId: cli, placa: 'AAA0000', peso: 1000, obs: '' };
  const A = Object.assign(ent('real-A', comum), { data: diaNovo, motoristaId: m1, frete: 1000.10, ctrc: 'A' });
  const B = Object.assign(ent('real-B', comum), { data: fExist.data, motoristaId: fExist.motoristaId, frete: 2000.55, ctrc: 'B' });
  const Cc = Object.assign(ent('real-C', comum), { data: diaNovo, motoristaId: m1, frete: 999.99, status: 'CANCELADO', ctrc: 'C' });
  const D = Object.assign(ent('real-D', comum), { data: '2027-01-06', motoristaId: m2, frete: 500, status: 'VER OBS', ctrc: 'D' });
  const Nov = Object.assign(ent('real-N', comum), { data: '2027-01-07', motoristaId: 'm-celular', frete: 300, ctrc: 'N' });
  const FN = { id: 'real-FN', data: diaNovo, motoristaId: m1, negociado: 700, obs: '' };
  const repetida = clone(base.entregas[5]);

  for (const x of [A, B, Cc, D, Nov, repetida]) await C.guardar('entrega', x);
  await C.guardar('fechamento', FN);
  await C.guardar('fechamento', clone(base.fechamentos[3]));
  const lib = await C.montarPacote(base);
  afirmar(lib.ok, 'montarPacote');
  const usadosM = [...new Set([A, B, Cc, D, Nov, repetida, FN, base.fechamentos[3]].map((x) => x.motoristaId))].filter((id) => base.motoristas.some((m) => m.id === id)).sort();
  igual(lib.pacote.cadastros.motoristas.map((m) => m.id).sort(), usadosM, 'pacote deveria levar só os motoristas usados (' + usadosM.length + ' de ' + base.motoristas.length + ')');
  // motorista novo criado só no aparelho (não está na base nem na lista passada)
  lib.pacote.cadastros.motoristas.push({ id: 'm-celular', nome: 'MOTORISTA DO CELULAR', placas: [], ativo: true });
  const pacote = JSON.parse(JSON.stringify(lib.pacote));

  const r = C.mesclar(base, pacote);
  afirmar(r.ok, 'mesclar');
  igual(base, original, 'a base real recebida não pode ser alterada pela mescla');
  const dep = r.dados;
  console.log('      (info) pendentes na mescla da base real: ' + r.pendentes.length + (r.pendentes.length ? ' -> ' + r.pendentes.slice(0, 3).join(' | ') : ''));
  igual([r.entregasNovas, r.entregasRepetidas, r.fechamentosNovos, r.fechamentosRepetidos, r.cadastrosNovos],
        [5, 1, 1, 1, 1], 'relatório da mescla na base real');
  igual(r.conflitos.length, 0, 'sem conflitos');
  const depois = ind(dep);
  const t = (x) => reais(x * K.taxaDe(dep));
  const vivas = [A, B, D, Nov];
  const dFat = reais(vivas.reduce((s, e) => s + e.frete, 0));
  const dImp = reais(vivas.reduce((s, e) => s + K.impostoDe(e, dep), 0));
  const liq = (e) => reais(e.frete - K.impostoDe(e, dep));
  const dSobra = reais(liq(B) + liq(A) - FN.negociado);   // B cai num dia já fechado; A cai no dia do novo fechamento FN
  igual([reais(depois.faturado - antes.faturado), reais(depois.imposto - antes.imposto)], [dFat, dImp], 'faturado e imposto crescem exatamente pelas entregas novas não canceladas');
  igual(depois.qtdEntregas - antes.qtdEntregas, 4, 'qtd de entregas vivas cresce 4 (cancelada não conta, repetida não conta)');
  igual(reais(depois.pago - antes.pago), 700, 'pago cresce só pelo fechamento novo');
  igual(depois.qtdDias - antes.qtdDias, 1, 'qtd de dias fechados cresce 1');
  igual(reais(depois.sobra - antes.sobra), dSobra, 'sobra cresce exatamente liq(B)+liq(A)-700');
  igual(dep.entregas.length, 151 + 5, 'base com 156 entregas');
  igual(dep.fechamentos.length, 41 + 1, 'base com 42 fechamentos');
  // nada do que existia mudou
  igual(dep.entregas.slice(0, 151), original.entregas, 'as 151 entregas originais intactas e na mesma ordem');
  igual(dep.fechamentos.slice(0, 41), original.fechamentos, 'os 41 fechamentos originais intactos');
  // segunda mescla: totais idênticos
  const r2 = C.mesclar(dep, clone(pacote));
  igual([r2.entregasNovas, r2.fechamentosNovos, r2.cadastrosNovos, r2.entregasRepetidas, r2.fechamentosRepetidos],
        [0, 0, 0, 6, 2], '2ª mescla na base real: tudo repetido');
  igual(ind(r2.dados), depois, 'totais não mudam na 2ª mescla');
  // e depois de passar pelo disco (JSON) com a base real
  const r3 = C.mesclar(JSON.parse(JSON.stringify(r2.dados)), clone(pacote));
  igual([r3.entregasNovas, r3.conflitos.length], [0, 0], '3ª mescla com a base recarregada do JSON');
  void t;
});

/* ---------- ataques extras ---------- */

cenario('11. Entrega e fechamento com o mesmo id no aparelho: um apaga o outro?', async () => {
  novoIDB();
  await C.guardar('entrega', ent('mesmo'));
  const r = await C.guardar('fechamento', fech('mesmo'));
  const l = await C.listar();
  afirmar(l.itens.length === 2 || r.ok === false,
    'DEFEITO: guardar um fechamento com o mesmo id de uma entrega SOBRESCREVEU a entrega em silêncio no aparelho (ok=' + r.ok + ', itens=' + l.itens.length + ')');
  // guardar de novo o mesmo tipo e id é EDIÇÃO (decisão confirmada): só informativo
  novoIDB();
  await C.guardar('entrega', ent('dup', { frete: 100 }));
  await C.guardar('entrega', ent('dup', { frete: 999 }));
  const it = (await C.listar()).itens;
  igual(it.length, 1, 'mesmo tipo e id = 1 registro');
  console.log('      (info) re-guardar o mesmo id substitui (edição): frete ficou ' + it[0].dado.frete);
});

cenario('12. Tipo inválido em guardar() (typo) vira entrega em silêncio', async () => {
  novoIDB();
  const r = await C.guardar('entregas', ent('t1'));
  const r2 = await C.guardar(undefined, fech('t2'));
  afirmar(r.ok === false && r2.ok === false,
    'DEFEITO: guardar aceitou tipo inválido ("entregas"/undefined); montarPacote trata tudo que não é "fechamento" como entrega, então um fechamento gravado com tipo errado viraria entrega no pacote');
  const p = (await C.montarPacote(baseMinima())).pacote;
  afirmar(p.entregas.every((e) => e.negociado === undefined), 'DEFEITO: um fechamento (campo negociado) foi parar em pacote.entregas');
});

cenario('13. Pacote malformado com tipo correto: recusa, sem exceção, sem tocar na base', async () => {
  const casos = [
    ['entregas é objeto', { entregas: { a: 1 } }],
    ['entregas é string', { entregas: 'abc' }],
    ['fechamentos é número', { fechamentos: 5 }],
    ['cadastros.motoristas é objeto', { cadastros: { motoristas: { id: 'x' }, clientes: [], destinatarios: [], cidades: [] } }],
    ['cadastros é string', { cadastros: 'x' }]
  ];
  for (const [nome, extra] of casos) {
    const base = baseMinima();
    const pac = pacoteCru(Object.assign({ cadastros: { motoristas: [{ id: 'mNovo', nome: 'NOVO' }], clientes: [], destinatarios: [], cidades: [] } }, extra));
    const foto = clone(base);
    let r, exc = null;
    try { r = C.mesclar(base, pac); } catch (e) { exc = e; }
    if (exc) { falhas.push('"' + nome + '": lançou exceção (' + exc.message + ')'); continue; }
    afirmar(r.ok === false, '"' + nome + '": deveria recusar');
    afirmar(emPortugues(r.motivo), '"' + nome + '": motivo em português: ' + r.motivo);
    afirmar(r.dados === undefined, '"' + nome + '": não deveria devolver base alguma');
    igual(base, foto, '"' + nome + '": base de entrada intacta');
  }
});

cenario('14. Mesma entrega digitada de novo no celular (id novo, mesmo CTRC/data/motorista)', async () => {
  novoIDB();
  const base = baseMinima();
  const dupe = clone(base.entregas[0]); dupe.id = 'id-diferente';
  const r = C.mesclar(base, pacoteCru({ entregas: [dupe] }));
  const av = r.pendentes.filter((t) => /CTRC 100/.test(t));
  igual(av.length, 1, 'exatamente 1 aviso de duplicata do CTRC 100: ' + JSON.stringify(r.pendentes));
  afirmar(av[0] && /^PACOTE: /.test(av[0]) && /2026-09-01/.test(av[0]) && /\(registro [^)]+\)$/.test(av[0]) && /frete conta em dobro/.test(av[0]), 'aviso deve começar com "PACOTE: ", citar a data e terminar com "(registro xxxxxx)": ' + av[0]);
  igual(r.entregasNovas, 1, 'decisão: entra (não perde), com aviso');
  // a duplicata que já estava na base (sem nada novo) é problema da BASE, não do pacote
  const r2 = C.mesclar(r.dados, pacoteCru());
  afirmar(r2.pendentes.some((t) => /^BASE: .*CTRC 100/.test(t)) && !r2.pendentes.some((t) => /^PACOTE: /.test(t)), 'reimportar pacote vazio: duplicata antiga aparece como BASE:, nunca como PACOTE: ' + JSON.stringify(r2.pendentes));
});

cenario('15. Dois fechamentos do mesmo motorista no mesmo dia (ids diferentes)', async () => {
  novoIDB();
  const base = baseMinima();
  const f = fech('outro-id', { data: base.fechamentos[0].data, motoristaId: 'm1', negociado: 500 });
  const r = C.mesclar(base, pacoteCru({ fechamentos: [f] }));
  afirmar(r.pendentes.some((t) => /dois fechamentos/.test(t)), 'segundo fechamento do mesmo motorista e dia deveria gerar aviso (pendentes: ' + JSON.stringify(r.pendentes) + ')');
  igual(r.fechamentosNovos, 1, 'decisão: entra, com aviso');
});

cenario('16. Cadastro com mesmo id e nome diferente (renomeado) gera aviso e mantém a base', async () => {
  novoIDB();
  const base = baseMinima();
  const r = C.mesclar(base, pacoteCru({ cadastros: { motoristas: [{ id: 'm1', nome: 'VILSON CARLOS', placas: ['XXX9999'], ativo: true }], clientes: [], destinatarios: [], cidades: [] } }));
  igual(r.dados.motoristas[0].nome, 'VILSO', 'a base mantém o nome antigo (não sobrescreve)');
  afirmar(r.conflitos.length + r.pendentes.length > 0, 'cadastro com mesmo id e nome diferente deveria gerar aviso');
  // mesma diferença só na placa (nome igual): descartada sem aviso?
  const r2 = C.mesclar(base, pacoteCru({ cadastros: { motoristas: [{ id: 'm1', nome: 'VILSO', placas: ['XXX9999'], ativo: true }], clientes: [], destinatarios: [], cidades: [] } }));
  afirmar(r2.conflitos.length + r2.pendentes.length > 0, 'cadastro com mesmo id e nome, mas PLACA diferente, é descartado sem nenhum aviso (placa nova do celular some)');
});

cenario('17. Base com coleção de cadastro corrompida: recusa e não remenda', async () => {
  novoIDB();
  const base = baseMinima(); base.motoristas = 'corrompido';
  const foto = clone(base);
  const r = C.mesclar(base, pacoteCru({ entregas: [ent('k1')] }));
  afirmar(r.ok === false && emPortugues(r.motivo), 'deveria recusar com motivo em português: ' + JSON.stringify(r.motivo));
  igual(base, foto, 'base intacta');
});

cenario('18. Ids que colidem com propriedades de objeto (constructor, toString, __proto__)', async () => {
  novoIDB();
  for (const idEstranho of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    const r = C.mesclar(baseMinima(), pacoteCru({ entregas: [ent(idEstranho)], fechamentos: [fech(idEstranho)] }));
    afirmar(r.entregasNovas === 1 && r.fechamentosNovos === 1 && r.conflitos.length === 0 && r.dados.entregas.some((e) => e.id === idEstranho),
      'entrega/fechamento com id "' + idEstranho + '" deveria entrar (novas=' + r.entregasNovas + '/' + r.fechamentosNovos + ', conflitos=' + r.conflitos.length + ')');
    const r2 = C.mesclar(r.dados, pacoteCru({ entregas: [ent(idEstranho)], fechamentos: [fech(idEstranho)] }));
    igual([r2.entregasRepetidas, r2.fechamentosRepetidos, r2.entregasNovas], [1, 1, 0], 'idempotente com id "' + idEstranho + '"');
  }
  for (const idEstranho of ['constructor', '__proto__']) {
    novoIDB();
    await C.guardar('entrega', ent('u1', { motoristaId: idEstranho }));
    const p = (await C.montarPacote({ motoristas: [{ id: idEstranho, nome: 'X' }] })).pacote;
    afirmar(p.cadastros.motoristas.length === 1, 'montarPacote deveria levar o motorista de id "' + idEstranho + '"');
  }
  // cadastro com id "constructor" vindo do celular
  const r3 = C.mesclar(baseMinima(), pacoteCru({ cadastros: { motoristas: [{ id: 'constructor', nome: 'ZE' }], clientes: [], destinatarios: [], cidades: [] } }));
  igual(r3.cadastrosNovos, 1, 'cadastro com id "constructor" deveria entrar');
});

cenario('19. Valores absurdos no pacote (data fora do formato, frete texto/negativo, status inventado)', async () => {
  novoIDB();
  const ruins = [
    ent('v1', { data: '05/10/2026', ctrc: 'V1' }),
    ent('v2', { frete: 'mil', ctrc: 'V2' }),
    ent('v3', { frete: -5000, ctrc: 'V3' }),
    ent('v4', { status: 'TALVEZ', ctrc: 'V4' }),
    ent('v5', { data: '2026-13-45', ctrc: 'V5' }),
    ent('v6', { data: '2026-02-31', ctrc: 'V6' }),
    ent('v7', { frete: 0, ctrc: 'V7' }),
    ent('v8', { frete: null, ctrc: 'V8' })
  ];
  const r = C.mesclar(baseMinima(), pacoteCru({ entregas: ruins }));
  const txt = r.pendentes.join(' | ');
  for (const k of ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8']) {
    afirmar(new RegExp('CTRC ' + k + ' ').test(txt), 'entrega ' + k + ' com valor inválido deveria gerar aviso citando o CTRC');
  }
  const f = C.mesclar(baseMinima(), pacoteCru({ fechamentos: [fech('w1', { negociado: 'x' }), fech('w2', { negociado: -1, data: '2026-10-06' }), fech('w3', { data: '2026-99-99' })] }));
  afirmar(f.pendentes.filter((p) => /fechamento/.test(p)).length >= 3, 'fechamentos inválidos deveriam gerar 3 avisos (obtidos ' + f.pendentes.length + ')');
});

cenario('20. Pacote de versão futura é aceito', async () => {
  novoIDB();
  const base = baseMinima();
  const r = C.mesclar(base, pacoteCru({ versao: 99, entregas: [ent('fut')] }));
  afirmar(r.ok === false, 'DEFEITO: pacote com versao 99 foi mesclado como se fosse a versão 1; formato futuro pode ter campos que este código não entende');
});

cenario('21. Rajada de lançamentos no mesmo milissegundo: a ordem de criação se mantém?', async () => {
  novoIDB();
  const ids = [];
  for (let i = 0; i < 60; i++) { ids.push('r' + String(i).padStart(2, '0')); await C.guardar('entrega', ent(ids[i])); }
  const l = (await C.listar()).itens;
  const distintos = new Set(l.map((i) => i.criadoEm)).size;
  igual(l.map((i) => i.id), ids, 'ordem de criação (' + distintos + ' carimbos distintos em 60 itens; empate depende do comparador)');
  // concorrência: 30 gravações em paralelo não podem perder nenhuma
  novoIDB();
  const res = await Promise.all(Array.from({ length: 30 }, (_, i) => C.guardar('entrega', ent('c' + i))));
  igual(res.filter((r) => r.ok).length, 30, 'as 30 gravações paralelas deveriam dar ok');
  igual(await C.contar(), 30, 'as 30 deveriam estar guardadas');
});

cenario('22. A base resultante não compartilha objetos com o pacote', async () => {
  novoIDB();
  const pac = pacoteCru({ entregas: [ent('al1')], cadastros: { motoristas: [{ id: 'mx', nome: 'NOVO', placas: ['A'] }], clientes: [], destinatarios: [], cidades: [] } });
  const r = C.mesclar(baseMinima(), pac);
  r.dados.entregas.find((e) => e.id === 'al1').frete = 77;
  r.dados.motoristas.find((m) => m.id === 'mx').placas.push('B');
  igual(pac.entregas[0].frete, 1000, 'editar a base não pode mudar o pacote');
  igual(pac.cadastros.motoristas[0].placas, ['A'], 'nem os cadastros do pacote');
});

cenario('23. Coexistência store.js x captura.js no mesmo banco, em todas as ordens de abertura', async () => {
  const store = await import('./src/store.js');
  const gravarHandleV = (versao, lojas) => new Promise((ok, erro) => {
    const rq = indexedDB.open('interlog', versao);
    rq.onupgradeneeded = () => { lojas.forEach((l) => { if (!rq.result.objectStoreNames.contains(l)) rq.result.createObjectStore(l, l === 'captura' ? { keyPath: 'id' } : undefined); }); };
    rq.onsuccess = () => { const tx = rq.result.transaction('handles', 'readwrite'); tx.objectStore('handles').put({ fake: 'handle' }, 'pasta'); tx.oncomplete = () => { rq.result.close(); ok(); }; };
    rq.onerror = () => erro(rq.error);
  });
  // (a) usuário antigo do store.js (v1, só handles) passa a usar a captura
  novoIDB(); await gravarHandleV(1, ['handles']);
  igual(await store.temPastaSalva(), true, '(a) sanidade: pasta salva visível na v1... pelo store novo');
  await C.guardar('entrega', ent('s1'));
  igual(await store.temPastaSalva(), true, '(a) depois da captura abrir o banco, o store ainda enxerga a pasta salva');
  igual(await C.contar(), 1, '(a) e a captura mantém o lançamento');
  // (b) captura abre primeiro num banco novo, depois o store
  novoIDB(); await C.guardar('entrega', ent('s2'));
  igual(await store.temPastaSalva(), false, '(b) banco novo: sem pasta, sem erro');
  igual(await C.contar(), 1, '(b) o store abrir o banco não pode apagar a loja de lançamentos');
  // (c) v2 da versão anterior do app, com handle e lançamentos pendentes, sobe para v3
  novoIDB(); await gravarHandleV(2, ['handles', 'captura']);
  await new Promise((ok, erro) => {
    const rq = indexedDB.open('interlog', 2);
    rq.onsuccess = () => { const tx = rq.result.transaction('captura', 'readwrite'); tx.objectStore('captura').put({ id: 'velho1', tipo: 'entrega', dado: ent('velho1'), criadoEm: '2026-10-01T10:00:00.000Z' }); tx.oncomplete = () => { rq.result.close(); ok(); }; };
    rq.onerror = () => erro(rq.error);
  });
  igual(await store.temPastaSalva(), true, '(c) o store, ao subir para a v3, mantém o handle salvo');
  const l = await C.listar();
  igual(l.ok && l.itens.length, 1, '(c) PERDA: lançamento pendente gravado na v2 (versão anterior do app) sumiu no upgrade para a v3: onupgradeneeded apaga a loja "captura" sem migrar');
});

cenario('24. Mensagens de erro do armazenamento em português; dado que não sobrevive à cópia é recusado', async () => {
  novoIDB();
  const r1 = await C.remover(undefined, undefined);
  afirmar(r1.ok === false && emPortugues(r1.motivo), 'remover sem tipo/id deveria recusar em português: ' + JSON.stringify(r1));
  const r2 = await C.guardar('entrega', Object.assign(ent('fn1'), { callback: function () {} }));
  afirmar(r2.ok === false && emPortugues(r2.motivo), 'dado não serializável deveria recusar em português: ' + JSON.stringify(r2));
  for (const [nome, extra] of [['frete NaN', { frete: NaN }], ['frete Infinity', { frete: Infinity }], ['data como objeto Date', { data: new Date() }], ['campo BigInt', { peso: 1n }]]) {
    let r;
    try { r = await C.guardar('entrega', ent('ns-' + nome, extra)); } catch (e) { falhas.push(nome + ': guardar lançou exceção ' + e.message); continue; }
    afirmar(r.ok === false && emPortugues(r.motivo), nome + ': deveria recusar com motivo em português: ' + JSON.stringify(r));
  }
  igual(await C.contar(), 0, 'nada guardado em caso de erro');
  const r3 = await C.guardar('entrega', ent('ok1'));
  afirmar(r3.ok, 'após erro, guardar deveria continuar funcionando');
  igual((await C.remover('entrega', 'ok1')).ok, true, 'remover(tipo,id) funciona');
  igual(await C.contar(), 0, 'removido');
  await C.guardar('entrega', ent('mm')); await C.guardar('fechamento', fech('mm'));
  await C.remover('entrega', 'mm');
  const l = await C.listar();
  igual(l.itens.map((i) => i.tipo), ['fechamento'], 'remover(entrega, mm) não pode levar o fechamento de mesmo id');
});


/* ---------- ataques novos, mirando a correção ---------- */
cenario('25. Remapeamento: motorista renomeado no computador depois da 1ª importação; reimportar o pacote antigo', async () => {
  novoIDB();
  const pac = pacoteCru({
    entregas: [ent('rn1', { motoristaId: 'm-cel' })],
    cadastros: { motoristas: [{ id: 'm-cel', nome: 'VILSO', placas: [], ativo: true }], clientes: [], destinatarios: [], cidades: [] }
  });
  const r1 = C.mesclar(baseMinima(), clone(pac));
  const b1 = r1.dados;
  igual(b1.entregas.find((e) => e.id === 'rn1').motoristaId, 'm1', 'sanidade: 1ª importação remapeou para m1');
  b1.motoristas.find((m) => m.id === 'm1').nome = 'VILSO SILVA';   // o dono corrige o nome na base
  const r2 = C.mesclar(b1, clone(pac));
  igual(r2.cadastrosNovos, 0, 'IDEMPOTÊNCIA QUEBRADA: reimportar depois de renomear criou de novo o cadastro "VILSO" (cadastrosNovos=' + r2.cadastrosNovos + ')');
  igual(r2.conflitos.length, 0, 'IDEMPOTÊNCIA QUEBRADA: a entrega já importada virou conflito falso (' + r2.conflitos.length + ')');
  igual(r2.entregasRepetidas, 1, 'a entrega deveria cair em repetidos');
});

cenario('26. Remapeamento em todas as coleções + idempotência + sem pendente de referência', async () => {
  novoIDB();
  const base = baseMinima();
  const pac = pacoteCru({
    entregas: [ent('ra1', { motoristaId: 'x-m', clienteId: 'x-c', destinatarioId: 'x-d', cidadeId: 'x-ci', data: '2026-10-07' })],
    fechamentos: [fech('rfa1', { motoristaId: 'x-m', data: '2026-10-07' })],
    cadastros: {
      motoristas: [{ id: 'x-m', nome: 'claudio' }], clientes: [{ id: 'x-c', nome: 'Panatlantica ' }],
      destinatarios: [{ id: 'x-d', nome: 'fockink' }], cidades: [{ id: 'x-ci', nome: 'panambi' }]
    }
  });
  const r = C.mesclar(base, clone(pac));
  igual(r.cadastrosNovos, 0, 'nenhum cadastro novo, todos casam por nome');
  const e = r.dados.entregas.find((x) => x.id === 'ra1');
  igual([e.motoristaId, e.clienteId, e.destinatarioId, e.cidadeId], ['m2', 'c1', 'd1', 'ci1'], 'as quatro referências remapeadas');
  igual(r.dados.fechamentos.find((x) => x.id === 'rfa1').motoristaId, 'm2', 'fechamento remapeado');
  afirmar(!r.pendentes.some((p) => /não existe nesta base/.test(p)), 'não deveria sobrar aviso de referência inexistente: ' + JSON.stringify(r.pendentes));
  const r2 = C.mesclar(r.dados, clone(pac));
  igual([r2.entregasNovas, r2.entregasRepetidas, r2.fechamentosRepetidos, r2.cadastrosNovos, r2.conflitos.length], [0, 1, 1, 0, 0], '2ª mescla toda em repetidos');
  igual(K.totaisDoDia(r.dados, '2026-10-07', 'm2').qtd, 1, 'a entrega entra no total do dia de CLAUDIO');
});

cenario('27. Remapeamento revela duplicata: entrega do celular com motorista "novo" mas mesmo CTRC já na base', async () => {
  novoIDB();
  const base = baseMinima();
  const dupe = Object.assign(clone(base.entregas[0]), { id: 'outro', motoristaId: 'm-cel' });
  const r = C.mesclar(base, pacoteCru({ entregas: [dupe],
    cadastros: { motoristas: [{ id: 'm-cel', nome: 'Vilso' }], clientes: [], destinatarios: [], cidades: [] } }));
  afirmar(r.pendentes.some((t) => /^PACOTE: .*CTRC 100.*\(registro outro\)$/.test(t)), 'a duplicata (mesmo CTRC, data, e motorista após remapear) deveria ser avisada com prefixo PACOTE: e registro "outro": ' + JSON.stringify(r.pendentes));
  afirmar(r.pendentes.some((t) => /^PACOTE: .*já existia/.test(t)), 'e o remapeamento também avisado com PACOTE: ' + JSON.stringify(r.pendentes));
});

cenario('28. Remapeamento é por nome exato: acento do iOS, espaço duplo, caixa', async () => {
  novoIDB();
  const casos = [['Cláudio', 'CLAUDIO'], ['CLAUDIO  SILVA', 'CLAUDIO SILVA'], ['vilso', 'VILSO'], ['VILSO.', 'VILSO']];
  for (const [nomeCel, nomeBase] of casos) {
    const base = baseMinima(); base.motoristas.push({ id: 'mz', nome: nomeBase, placas: [], ativo: true });
    const r = C.mesclar(base, pacoteCru({ entregas: [ent('ac1', { motoristaId: 'cel-z' })],
      cadastros: { motoristas: [{ id: 'cel-z', nome: nomeCel }], clientes: [], destinatarios: [], cidades: [] } }));
    const tratou = r.cadastrosNovos === 0 || r.pendentes.some((p) => p.indexOf(nomeCel) >= 0 && /parecid|semelhan|igual|já existia/.test(p));
    afirmar(tratou, '"' + nomeCel + '" x "' + nomeBase + '": virou motorista novo SEM nenhum aviso de nome parecido (o mesmo motorista fica com dois ids e o total se divide)');
  }
});

cenario('29. Remapeamento com dois cadastros de mesmo nome já na base: escolha determinística', async () => {
  novoIDB();
  const base = baseMinima();
  base.motoristas.push({ id: 'a-dup', nome: 'VILSO', placas: [], ativo: true });
  const pac = pacoteCru({ entregas: [ent('dd1', { motoristaId: 'cel' })], cadastros: { motoristas: [{ id: 'cel', nome: 'VILSO' }], clientes: [], destinatarios: [], cidades: [] } });
  const r = C.mesclar(base, clone(pac));
  const baseInvertida = clone(base); baseInvertida.motoristas.reverse();
  const r2 = C.mesclar(baseInvertida, clone(pac));
  igual(r.dados.entregas.find((e) => e.id === 'dd1').motoristaId, r2.dados.entregas.find((e) => e.id === 'dd1').motoristaId, 'o alvo do remapeamento não pode depender da ordem da lista');
  afirmar(r.pendentes.some((p) => /já existia/.test(p)), 'avisa do remapeamento');
});

cenario('30. Conferência numa base real sem lançamento novo: só avisa o defeito que de fato existe (sem falso positivo)', async () => {
  const buf = fs.readFileSync('/home/claude/build/Controle_Entregas_Interlog_v2.xlsx');
  const imp = importarDeXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const r = C.mesclar(imp.dados, pacoteCru());
  console.log('      (info) avisos da base real com pacote vazio: ' + JSON.stringify(r.pendentes));
  // a planilha real tem 1 fechamento sem motorista em 2026-11-30 (a própria importação já avisa)
  igual(r.pendentes.length, 1, 'exatamente 1 aviso (o defeito real), nada de falso positivo: ' + JSON.stringify(r.pendentes));
  afirmar(/^BASE: o fechamento de 2026-11-30 está sem motorista\. \(registro [^)]+\)$/.test(r.pendentes[0] || ''), 'o aviso é problema da BASE, com data e registro: ' + r.pendentes[0]);
  afirmar(!r.pendentes.some((t) => /^PACOTE:/.test(t)), 'nada deveria ser atribuído ao PACOTE');
});

cenario('31. Avisos de três entregas com o mesmo problema não viram um só', async () => {
  novoIDB();
  const sem = (id) => ent(id, { ctrc: '', motoristaId: '' });
  const r = C.mesclar(baseMinima(), pacoteCru({ entregas: [sem('s1111a'), sem('s2222b'), sem('s3333c')] }));
  const av = r.pendentes.filter((t) => /sem motorista/.test(t));
  igual(av.length, 3, 'um aviso por entrega: ' + JSON.stringify(r.pendentes));
  afirmar(['s1111a', 's2222b', 's3333c'].every((id) => av.some((t) => t.includes(id.slice(-6)))), 'cada aviso traz o identificador do seu registro');
  afirmar(av.every((t) => /^PACOTE: /.test(t)), 'todos com prefixo PACOTE:');
});

cenario('32. guardar recusa lançamento legítimo com campo undefined?', async () => {
  novoIDB();
  const r = await C.guardar('entrega', ent('u-1', { obs: undefined, placa: undefined }));
  afirmar(r.ok === true, 'campo undefined (comum quando um formulário não preenche o campo) faz guardar RECUSAR o lançamento: ' + JSON.stringify(r) + '. O JSON do pacote descartaria o campo sem problema; recusar às 6h da manhã é pior');
});

cenario('33. mesclar com base de entrada congelada e com entradas hostis não lança', async () => {
  novoIDB();
  const base = Object.freeze(Object.assign(baseMinima(), {}));
  base.entregas.forEach(Object.freeze);
  let r, exc = null;
  try { r = C.mesclar(base, pacoteCru({ entregas: [ent('fz1'), null, 7, 'x', []], fechamentos: [null, 3, fech('fz2')],
    cadastros: { motoristas: [null, 7, { nome: 'sem id' }, { id: 'z', nome: null }], clientes: [], destinatarios: [], cidades: [] } })); } catch (e) { exc = e; }
  afirmar(!exc, 'lançou exceção: ' + (exc && exc.message));
  if (r) igual([r.entregasNovas, r.fechamentosNovos, r.cadastrosNovos], [1, 1, 1], 'entram o que é válido, o resto vira aviso');
  // base com entregas nulas ou lixo dentro da lista
  let r2, exc2 = null;
  const suja = baseMinima(); suja.entregas.push(null, 5, 'x');
  try { r2 = C.mesclar(suja, pacoteCru({ entregas: [ent('fz3')] })); } catch (e) { exc2 = e; }
  afirmar(!exc2, 'base com itens nulos/lixo na lista de entregas: lançou exceção em vez de recusar ou avisar: ' + (exc2 && exc2.message));
});

cenario('34. Pacote real gerado pelo aparelho passa pelo JSON e remapeia na volta (fluxo ponta a ponta)', async () => {
  novoIDB();
  // aparelho tem uma base sem VILSO com id m1 da base do PC; cria cadastro local "Vilso" com id próprio
  const aparelho = baseMinima(); aparelho.motoristas = [{ id: 'cel-v', nome: 'VILSO', placas: [], ativo: true }];
  const pac = await pacoteDoAparelho([ent('pp1', { motoristaId: 'cel-v', clienteId: 'c1', destinatarioId: 'd1', cidadeId: 'ci1' })], [fech('pf9', { motoristaId: 'cel-v' })], aparelho);
  const txt = await C.pacoteParaBlob(pac).text();
  const pc = baseMinima();
  const r = C.mesclar(pc, JSON.parse(txt));
  const r2 = C.mesclar(JSON.parse(JSON.stringify(r.dados)), JSON.parse(txt));
  igual([r.entregasNovas, r.fechamentosNovos, r.cadastrosNovos], [1, 1, 0], 'novos na 1ª');
  afirmar(r.pendentes.some((p) => /já existia/.test(p)), 'avisa do remapeamento');
  igual([r2.entregasNovas, r2.fechamentosNovos, r2.cadastrosNovos, r2.conflitos.length, r2.entregasRepetidas, r2.fechamentosRepetidos], [0, 0, 0, 0, 1, 1], '2ª: tudo repetido');
  igual(r.dados.entregas.find((e) => e.id === 'pp1').motoristaId, 'm1', 'remapeada para m1');
});


/* ---------- terceira rodada ---------- */
const semprePronto = (versao, lojas, velhos) => new Promise((ok, erro) => {
  const rq = indexedDB.open('interlog', versao);
  rq.onupgradeneeded = () => {
    const db = rq.result;
    if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles');
    if (lojas.includes('captura')) db.createObjectStore('captura', { keyPath: 'id' });
  };
  rq.onsuccess = () => {
    const db = rq.result;
    const tx = db.transaction(lojas, 'readwrite');
    tx.objectStore('handles').put({ fake: 'handle' }, 'pasta');
    if (velhos) velhos.forEach((v) => tx.objectStore('captura').put(v));
    tx.oncomplete = () => { db.close(); ok(); };
  };
  rq.onerror = () => erro(rq.error);
});

cenario('35. Migração v2 para v3 preserva lançamentos, nas duas ordens de abertura', async () => {
  const store = await import('./src/store.js');
  const velhos = [
    { id: 'v-e1', tipo: 'entrega', dado: ent('v-e1', { frete: 111 }), criadoEm: '2026-10-01T10:00:00.000Z' },
    { id: 'v-f1', tipo: 'fechamento', dado: fech('v-f1'), criadoEm: '2026-10-01T11:00:00.000Z' },
    { id: 'v-e2', tipo: 'entrega', dado: ent('v-e2', { frete: 222 }), criadoEm: '2026-10-01T12:00:00.000Z' }
  ];
  for (const ordem of ['captura primeiro', 'store primeiro']) {
    novoIDB(); await semprePronto(2, ['handles', 'captura'], velhos);
    if (ordem === 'store primeiro') igual(await store.temPastaSalva(), true, ordem + ': handle preservado');
    const l = await C.listar();
    igual(l.ok && l.itens.map((i) => i.chave), ['entrega:v-e1', 'fechamento:v-f1', 'entrega:v-e2'], ordem + ': 3 lançamentos migrados, na ordem de criação, com chave composta');
    igual(l.itens.map((i) => i.criadoEm), velhos.map((v) => v.criadoEm), ordem + ': criadoEm preservado');
    if (ordem === 'captura primeiro') igual(await store.temPastaSalva(), true, ordem + ': handle preservado');
    const p = await C.montarPacote(baseMinima());
    igual([p.pacote.entregas.map((e) => e.frete), p.pacote.fechamentos.length], [[111, 222], 1], ordem + ': pacote montado a partir dos migrados');
    afirmar((await C.guardar('entrega', ent('novo-pos'))).ok, ordem + ': dá para gravar depois da migração');
    igual(await C.contar(), 4, ordem + ': 4 itens');
    afirmar((await C.remover('fechamento', 'v-f1')).ok && (await C.contar()) === 3, ordem + ': remover migrado funciona');
  }
  // entrega e fechamento de mesmo id na v2 não existem (keyPath id); id numérico e tipo desconhecido não derrubam o upgrade
  novoIDB(); await semprePronto(2, ['handles', 'captura'], [{ id: 77, tipo: 'banana', dado: ent('77'), criadoEm: '2026-10-02T00:00:00.000Z' }]);
  let l2, exc = null;
  try { l2 = await C.listar(); } catch (e) { exc = e; }
  afirmar(!exc && l2.ok, 'registro estranho na v2 não pode derrubar a abertura: ' + (exc && exc.message || (l2 && l2.motivo)));
  // abrir de novo (já na v3) não migra de novo nem duplica
  const l3 = await C.listar(); igual(l3.itens.length, 1, 'reabrir não duplica');
});

cenario('36. aliasDeIds: persistido na base, sobrevive ao JSON, renomeação e 3 rodadas', async () => {
  novoIDB();
  const pac = pacoteCru({
    entregas: [ent('al1', { motoristaId: 'cel', clienteId: 'cel-c' })], fechamentos: [fech('alf', { motoristaId: 'cel' })],
    cadastros: { motoristas: [{ id: 'cel', nome: 'Vilso' }], clientes: [{ id: 'cel-c', nome: 'PANATLÂNTICA' }], destinatarios: [], cidades: [] }
  });
  const r1 = C.mesclar(baseMinima(), clone(pac));
  igual(r1.dados.aliasDeIds, { 'motoristas:cel': 'm1', 'clientes:cel-c': 'c1' }, 'mapa gravado na base com chave colecao:id');
  const disco = JSON.parse(JSON.stringify(r1.dados));
  disco.motoristas.find((m) => m.id === 'm1').nome = 'VILSO SILVA';
  disco.clientes.find((m) => m.id === 'c1').nome = 'OUTRO NOME DE CLIENTE';
  const r2 = C.mesclar(disco, clone(pac));
  igual([r2.entregasNovas, r2.entregasRepetidas, r2.fechamentosRepetidos, r2.cadastrosNovos, r2.conflitos.length], [0, 1, 1, 0, 0], 'depois de renomear motorista e cliente, a reimportação continua toda repetida');
  igual(r2.dados.motoristas.length, 2, 'não nasceu motorista novo');
  igual(r2.dados.aliasDeIds, r1.dados.aliasDeIds, 'mapa estável');
  const r3 = C.mesclar(JSON.parse(JSON.stringify(r2.dados)), JSON.parse(JSON.stringify(pac)));
  igual([r3.entregasNovas, r3.cadastrosNovos, r3.conflitos.length], [0, 0, 0], '3ª rodada pelo disco');
});

cenario('37. aliasDeIds hostil ou desatualizado não derruba nem corrompe', async () => {
  const pac = () => pacoteCru({ entregas: [ent('h1', { motoristaId: 'cel' })], cadastros: { motoristas: [{ id: 'cel', nome: 'VILSO' }], clientes: [], destinatarios: [], cidades: [] } });
  for (const [nome, alias] of [['string', 'lixo'], ['array', ['a']], ['null', null], ['número', 5], ['valor não string', { 'motoristas:cel': { x: 1 } }], ['alias para id inexistente', { 'motoristas:cel': 'APAGADO' }]]) {
    const base = baseMinima(); base.aliasDeIds = alias;
    let r, exc = null;
    try { r = C.mesclar(base, pac()); } catch (e) { exc = e; }
    if (exc) { falhas.push('aliasDeIds ' + nome + ': lançou exceção ' + exc.message); continue; }
    afirmar(r.ok, 'aliasDeIds ' + nome + ': deveria seguir');
    if (nome === 'alias para id inexistente') {
      afirmar(r.pendentes.some((t) => /^PACOTE: .*h1|^PACOTE: .*motorista que não existe/.test(t)) , 'alias apontando para cadastro apagado: a entrega fica órfã e DEVE ser avisada: ' + JSON.stringify(r.pendentes));
    }
  }
  // o pacote não pode injetar alias
  const r = C.mesclar(baseMinima(), Object.assign(pac(), { aliasDeIds: { 'motoristas:cel': 'm2' } }));
  igual(r.dados.entregas.find((e) => e.id === 'h1').motoristaId, 'm1', 'aliasDeIds dentro do pacote é ignorado');
  // alias não pode capturar um cadastro legítimo com o mesmo id e outro nome
  const base = baseMinima(); base.aliasDeIds = { 'motoristas:m2': 'm1' };
  const r2 = C.mesclar(base, pacoteCru({ entregas: [ent('h2', { motoristaId: 'm2' })] }));
  igual(r2.dados.entregas.find((e) => e.id === 'h2').motoristaId, 'm2', 'um alias antigo não pode redirecionar para outro motorista um id que EXISTE na base (m2 = CLAUDIO)');
});

cenario('38. Nome tolerante: casa o que é igual, não casa o que é diferente', async () => {
  novoIDB();
  const iguais = [['Tiágo', 'TIAGO'], ['TIAGO  SILVA', 'TIAGO SILVA'], ['marcos.', 'MARCOS'], ['J. PEREIRA', 'J PEREIRA']];
  for (const [cel, base] of iguais) {
    const b = baseMinima(); b.motoristas.push({ id: 'mz', nome: base });
    const r = C.mesclar(b, pacoteCru({ entregas: [ent('nm1', { motoristaId: 'cx' })], cadastros: { motoristas: [{ id: 'cx', nome: cel }], clientes: [], destinatarios: [], cidades: [] } }));
    igual([r.cadastrosNovos, r.dados.entregas.find((e) => e.id === 'nm1').motoristaId], [0, 'mz'], '"' + cel + '" deveria casar com "' + base + '"');
  }
  const diferentes = [['CARLOS', 'CARLOS EDUARDO'], ['MARIA SILVA', 'MARIA SILVEIRA'], ['JOAO 2', 'JOAO'], ['ZE', 'ZEZE']];
  for (const [cel, base] of diferentes) {
    const b = baseMinima(); b.motoristas.push({ id: 'mz', nome: base });
    const r = C.mesclar(b, pacoteCru({ entregas: [ent('nm2', { motoristaId: 'cx' })], cadastros: { motoristas: [{ id: 'cx', nome: cel }], clientes: [], destinatarios: [], cidades: [] } }));
    igual(r.dados.entregas.find((e) => e.id === 'nm2').motoristaId, 'cx', '"' + cel + '" NÃO pode ser fundido com "' + base + '" automaticamente');
  }
  // prefixo: entra como novo mas AVISA
  const b = baseMinima(); b.motoristas.push({ id: 'mz', nome: 'CARLOS EDUARDO' });
  const r = C.mesclar(b, pacoteCru({ cadastros: { motoristas: [{ id: 'cx', nome: 'CARLOS' }], clientes: [], destinatarios: [], cidades: [] } }));
  afirmar(r.pendentes.some((t) => /^PACOTE: .*CARLOS.*parecido/.test(t)), 'nome parecido por prefixo deve avisar com PACOTE: ' + JSON.stringify(r.pendentes));
  // nome só de pontuação ou vazio não pode casar tudo com tudo
  const b2 = baseMinima(); b2.motoristas.push({ id: 'mp', nome: '...' });
  const r2 = C.mesclar(b2, pacoteCru({ cadastros: { motoristas: [{ id: 'q1', nome: '---' }, { id: 'q2', nome: '' }, { id: 'q3', nome: '李' }], clientes: [], destinatarios: [], cidades: [] } }));
  igual(r2.cadastrosNovos, 3, 'nomes sem letras latinas não podem ser fundidos entre si nem com outros (chave vazia)');
});

cenario('39. semIndefinidos: undefined aninhado aceito, Date/Map/Set/classe recusados, sem exceção', async () => {
  novoIDB();
  const ok1 = await C.guardar('entrega', ent('si1', { obs: undefined, extra: { a: undefined, b: 1 } }));
  afirmar(ok1.ok, 'undefined (inclusive aninhado) deve ser aceito e descartado: ' + JSON.stringify(ok1));
  const g = (await C.listar()).itens.find((i) => i.id === 'si1');
  afirmar(g && !('obs' in g.dado) && !('a' in g.dado.extra) && g.dado.extra.b === 1, 'guardado sem as chaves undefined');
  class X { constructor() { this.a = 1; } }
  let aceitos = 0;
  for (const [nome, v] of [['Date', new Date()], ['Map', new Map([[1, 2]])], ['Set', new Set([1])], ['RegExp', /x/], ['Date aninhado', { d: new Date() }], ['Map aninhado', { m: new Map([[1, 2]]) }], ['array com função', [() => 1]]]) {
    let r;
    try { r = await C.guardar('entrega', ent('si-' + nome, { campo: v })); } catch (e) { falhas.push(nome + ': lançou ' + e.message); continue; }
    if (r.ok) aceitos++;
    afirmar(r.ok === false && emPortugues(r.motivo), nome + ': deveria recusar com motivo em português (perderia o conteúdo na cópia: vira {}): ' + JSON.stringify(r));
  }
  // instância de classe com dados serializáveis sobrevive intacta: pode entrar
  const rc = await C.guardar('entrega', ent('si-classe', { campo: new X() }));
  afirmar(rc.ok, 'instância de classe com campo simples deveria entrar: ' + JSON.stringify(rc));
  aceitos += rc.ok ? 1 : 0;
  const r = await C.guardar('entrega', ent('si-arr', { placas: [undefined, 'A'] }));
  console.log('      (info) array com undefined: ' + JSON.stringify(r));
  igual(await C.contar(), 1 + aceitos + (r.ok ? 1 : 0), 'contagem coerente com o que foi aceito');
});

cenario('40. BASE x PACOTE: problema antigo da base nunca é atribuído ao pacote', async () => {
  const base = baseMinima();
  base.entregas.push(ent('velha1', { ctrc: 'VELHA', frete: -5 }), ent('velha2', { ctrc: 'VELHA', frete: 10 }));   // base já suja (frete negativo, CTRC repetido)
  const r = C.mesclar(base, pacoteCru({ entregas: [ent('boa1', { ctrc: 'BOA' })] }));
  afirmar(r.pendentes.length >= 2, 'a sujeira da base deveria aparecer: ' + JSON.stringify(r.pendentes));
  afirmar(r.pendentes.every((t) => /^BASE: /.test(t)), 'todos os avisos devem ser BASE: (o pacote é limpo): ' + JSON.stringify(r.pendentes));
  const r2 = C.mesclar(base, pacoteCru({ entregas: [ent('ruim1', { ctrc: 'RUIM', frete: -1 })] }));
  afirmar(r2.pendentes.some((t) => /^PACOTE: .*RUIM.*frete/.test(t)), 'frete inválido vindo do pacote é PACOTE: ' + JSON.stringify(r2.pendentes));
  afirmar(r2.pendentes.some((t) => /^BASE: .*VELHA/.test(t)), 'e o antigo continua BASE:');
  // entrega cancelada com frete 0 não gera aviso
  const r3 = C.mesclar(baseMinima(), pacoteCru({ entregas: [ent('c0', { ctrc: 'CANC', frete: 0, status: 'CANCELADO' })] }));
  igual(r3.pendentes.length, 0, 'cancelada com frete 0 é normal: ' + JSON.stringify(r3.pendentes));
  const r4 = C.mesclar(baseMinima(), pacoteCru({ entregas: [ent('n0', { ctrc: 'ZERO', frete: 0 })] }));
  afirmar(r4.pendentes.some((t) => /ZERO/.test(t)), 'não cancelada com frete 0 deve avisar');
  // mesma entrega ruim reimportada: continua avisando e não duplica
  const r5 = C.mesclar(r2.dados, pacoteCru({ entregas: [ent('ruim1', { ctrc: 'RUIM', frete: -1 })] }));
  igual([r5.entregasNovas, r5.entregasRepetidas], [0, 1], 'reimportar a entrega ruim não duplica');
});

cenario('41. Fluxo completo com aliasDeIds: 2 aparelhos, mesmo motorista novo com ids diferentes', async () => {
  novoIDB();
  const mk = (cel, eid) => pacoteCru({ entregas: [ent(eid, { motoristaId: cel, ctrc: 'X' + eid })],
    cadastros: { motoristas: [{ id: cel, nome: 'Novo Motorista' }], clientes: [], destinatarios: [], cidades: [] } });
  const pA = mk('iphone-a', 'ea'), pB = mk('ipad-b', 'eb');
  const r1 = C.mesclar(baseMinima(), clone(pA));
  const r2 = C.mesclar(r1.dados, clone(pB));
  igual(r2.dados.motoristas.filter((m) => /NOVO MOTORISTA/i.test(m.nome)).length, 1, 'dois aparelhos criando o mesmo motorista novo: 1 cadastro só');
  igual(new Set(r2.dados.entregas.filter((e) => /^e[ab]$/.test(e.id)).map((e) => e.motoristaId)).size, 1, 'as duas entregas apontam para o mesmo motorista');
  const r3 = C.mesclar(r2.dados, clone(pA)); const r4 = C.mesclar(r3.dados, clone(pB));
  igual([r3.entregasNovas, r3.cadastrosNovos, r3.conflitos.length, r4.entregasNovas, r4.cadastrosNovos, r4.conflitos.length], [0, 0, 0, 0, 0, 0], 'reimportar A e B em qualquer ordem: nada novo');
});

/* ---------- execução ---------- */
let passou = 0, falhou = 0;
const resumo = [];
for (const c of cenarios) {
  falhas = [];
  try { await c.fn(); } catch (e) { falhas.push('EXCEÇÃO NO TESTE: ' + (e && e.stack || e)); }
  if (falhas.length) {
    falhou++; resumo.push('FALHOU  ' + c.nome);
    console.log('\nFALHOU  ' + c.nome);
    falhas.forEach((f) => console.log('   - ' + f));
  } else {
    passou++; resumo.push('PASSOU  ' + c.nome);
    console.log('PASSOU  ' + c.nome);
  }
}
console.log('\n===== RESUMO =====');
resumo.forEach((l) => console.log(l));
console.log('\nCenários: ' + cenarios.length + ' | passaram: ' + passou + ' | falharam: ' + falhou);
process.exit(falhou ? 1 : 0);
