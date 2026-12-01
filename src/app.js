// Amarração: liga a tela aos módulos. Nenhuma regra de negócio mora aqui.
import * as store from './store.js';
import { importarDeXlsx, exportarParaXlsx } from './planilha.js';
import { montarFormEntrega, montarFormFechamento } from './formularios.js';
import * as C from './calculo.js';
import * as captura from './captura.js';

let DADOS = C.estruturaVazia();
let SUJO = false;            // há alteração ainda não gravada
// Ordem padrão por data, do mais recente para o mais antigo: é o lançamento
// de hoje que se quer ver ao abrir, não o de três meses atrás.
const ORDEM_PADRAO = { entregas: { i: 0, dir: -1 }, fechamentos: { i: 0, dir: -1 } };
let ORDEM = { entregas: ORDEM_PADRAO.entregas, fechamentos: ORDEM_PADRAO.fechamentos };
let formAberto = null;
let MODO_CAPTURA = false;   // aparelho que não grava em pasta: lança e guarda no próprio aparelho

const $ = (id) => document.getElementById(id);

/* ---------- utilidades de tela ---------- */

function recado(texto, tipo) {
  const el = $('recado');
  if (!el) return;
  el.textContent = texto;
  el.className = tipo || 'sucesso';
  el.hidden = false;
  clearTimeout(recado._t);
  recado._t = setTimeout(function () { el.hidden = true; }, tipo === 'erro' ? 9000 : 4000);
}

function celula(texto, numerica) {
  const td = document.createElement('td');
  if (numerica) td.className = 'num';
  td.textContent = texto == null ? '' : String(texto);
  return td;
}

function marca(texto) {
  const span = document.createElement('span');
  span.className = 'aviso';
  span.textContent = texto;
  return span;
}

// colunas: [{t, n, v(linha), s(linha), html(linha)}]
function desenharTabela(tabela, colunas, linhas, tag) {
  tabela.textContent = '';
  const thead = document.createElement('thead');
  const trh = document.createElement('tr');
  colunas.forEach(function (c, i) {
    const th = document.createElement('th');
    if (c.n) th.className = 'num';
    if (c.k) th.classList.add('c-' + c.k);
    th.textContent = c.t;
    if (c.s && tag) {
      th.classList.add('ordenavel');
      th.addEventListener('click', function () {
        const atual = ORDEM[tag];
        ORDEM[tag] = (atual && atual.i === i) ? { i: i, dir: -atual.dir } : { i: i, dir: 1 };
        render();
      });
      const o = ORDEM[tag];
      if (o && o.i === i) th.textContent = c.t + (o.dir === 1 ? ' ↑' : ' ↓');
    }
    trh.appendChild(th);
  });
  thead.appendChild(trh);
  tabela.appendChild(thead);

  const tb = document.createElement('tbody');
  linhas.forEach(function (l) {
    const tr = document.createElement('tr');
    colunas.forEach(function (c) {
      let td;
      if (c.html) { td = document.createElement('td'); if (c.n) td.className = 'num'; const n = c.html(l); if (n) td.appendChild(n); }
      else td = celula(c.v(l), c.n);
      if (c.k) td.classList.add('c-' + c.k);
      tr.appendChild(td);
    });
    if (l.ref) {
      tr.classList.add('clicavel');
      tr.addEventListener('click', function () {
        if (tag === 'entregas') abrirEntrega(l.id);
        else if (tag === 'fechamentos') abrirFechamento(l.id);
      });
    }
    tb.appendChild(tr);
  });
  tabela.appendChild(tb);
}

function ordenar(linhas, colunas, tag) {
  const o = ORDEM[tag];
  if (!o) return linhas;
  const c = colunas[o.i];
  if (!c || !c.s) return linhas;
  const copia = linhas.slice();
  copia.sort(function (a, b) {
    const x = c.s(a), y = c.s(b);
    if (x < y) return -o.dir;
    if (x > y) return o.dir;
    return 0;
  });
  return copia;
}

function tabelaSimples(destino, colunas, linhas, vazio) {
  destino.textContent = '';
  if (!linhas.length) {
    const p = document.createElement('p');
    p.className = 'vazio';
    p.textContent = vazio;
    destino.appendChild(p);
    return;
  }
  const t = document.createElement('table');
  t.className = 'tabela-mini';
  desenharTabela(t, colunas, linhas, null);
  destino.appendChild(t);
}

/* ---------- filtros ---------- */

function lerFiltros() {
  return {
    mes: $('fMes').value,
    motoristaId: $('fMotorista').value,
    clienteId: $('fCliente').value,
    status: $('fStatus').value,
    texto: $('fTexto').value
  };
}

function montarFiltros() {
  const ent = C.entregasEnriquecidas(DADOS);
  const fec = C.fechamentosEnriquecidos(DADOS);

  const meses = {};
  ent.forEach(function (e) { if (e.mes) meses[e.mes] = 1; });
  fec.forEach(function (f) { if (f.mes) meses[f.mes] = 1; });
  const listaMeses = Object.keys(meses).sort();

  preencher($('fMes'), 'Todos os meses',
    listaMeses.map(function (m) { return { v: m, t: C.mesBr(m) }; }));
  preencher($('fMotorista'), 'Todos os motoristas',
    (DADOS.motoristas || []).slice().sort(porNome).map(function (m) { return { v: m.id, t: m.nome }; }));
  preencher($('fCliente'), 'Todos os clientes',
    (DADOS.clientes || []).slice().sort(porNome).map(function (c) { return { v: c.id, t: c.nome }; }));
  preencher($('fStatus'), 'Todos os status',
    ['NORMAL', 'CANCELADO', 'VER OBS'].map(function (s) { return { v: s, t: s }; }));
}

function porNome(a, b) { return a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0; }

function preencher(sel, rotuloVazio, itens) {
  const antes = sel.value;
  sel.textContent = '';
  const o0 = document.createElement('option');
  o0.value = ''; o0.textContent = rotuloVazio;
  sel.appendChild(o0);
  itens.forEach(function (i) {
    const o = document.createElement('option');
    o.value = i.v; o.textContent = i.t;
    sel.appendChild(o);
  });
  if (antes) sel.value = antes;
}

/* ---------- render ---------- */

function render() {
  const todasEnt = C.entregasEnriquecidas(DADOS);
  const todasFec = C.fechamentosEnriquecidos(DADOS);
  const f = lerFiltros();
  const ent = C.aplicarFiltros(todasEnt, f, 'entregas');
  const fec = C.aplicarFiltros(todasFec, f, 'fechamentos');

  indicadores(ent, fec);
  resumos(ent, fec);
  gradeEntregas(ent, todasEnt.length);
  gradeFechamentos(fec, todasFec.length);
  pendencias(ent, fec);
  $('pasta').textContent = rotuloPasta();
}

function rotuloPasta() {
  const nome = store.nomeDaPasta();
  if (!nome) return 'Nenhuma pasta conectada';
  return 'Pasta: ' + nome + (SUJO ? ' — alterações não gravadas' : ' — tudo gravado');
}

function indicadores(ent, fec) {
  const k = C.indicadores(ent, fec, DADOS);
  const caixa = $('kpis');
  caixa.textContent = '';
  [
    ['Faturado', C.dinheiro(k.faturado), k.qtdEntregas + ' entregas'],
    ['Imposto', C.dinheiro(k.imposto), (k.taxa * 100).toFixed(1).replace('.', ',') + '% sobre o frete'],
    ['Pago aos motoristas', C.dinheiro(k.pago), k.qtdDias + ' dias fechados'],
    ['Sobra', C.dinheiro(k.sobra), k.margem == null ? '—' : (k.margem * 100).toFixed(1).replace('.', ',') + '% do faturado']
  ].forEach(function (c) {
    const div = document.createElement('div');
    div.className = 'kpi';
    const rot = document.createElement('span'); rot.className = 'kpi-rotulo'; rot.textContent = c[0];
    const val = document.createElement('b'); val.className = 'kpi-valor'; val.textContent = c[1];
    const pe = document.createElement('span'); pe.className = 'kpi-rotulo'; pe.textContent = c[2];
    div.appendChild(rot); div.appendChild(val); div.appendChild(pe);
    caixa.appendChild(div);
  });
}

function resumos(ent, fec) {
  tabelaSimples($('tabelaClientes'), [
    { t: 'Cliente', v: function (r) { return r.nome; } },
    { t: 'Frete', n: 1, v: function (r) { return C.dinheiro(r.frete); } },
    { t: 'Entregas', n: 1, v: function (r) { return r.qtd; } }
  ], C.resumoPorCliente(ent), 'Nenhuma entrega no filtro atual.');

  tabelaSimples($('tabelaMotoristas'), [
    { t: 'Motorista', v: function (r) { return r.nome; } },
    { t: 'Recebido', n: 1, v: function (r) { return C.dinheiro(r.recebido); } },
    { t: 'Dias', n: 1, v: function (r) { return r.dias; } },
    { t: 'Entregas', n: 1, v: function (r) { return r.entregas; } },
    { t: 'Sobra', n: 1, v: function (r) { return C.dinheiro(r.sobra); } }
  ], C.resumoPorMotorista(fec), 'Nenhum dia fechado no filtro atual.');

  tabelaSimples($('tabelaMeses'), [
    { t: 'Mês', v: function (r) { return C.mesBr(r.mes); } },
    { t: 'Faturado', n: 1, v: function (r) { return C.dinheiro(r.faturado); } },
    { t: 'Imposto', n: 1, v: function (r) { return C.dinheiro(r.imposto); } },
    { t: 'Pago', n: 1, v: function (r) { return C.dinheiro(r.pago); } },
    { t: 'Sobra', n: 1, v: function (r) { return C.dinheiro(r.sobra); } }
  ], C.resumoPorMes(ent, fec), 'Nada no filtro atual.');
}

function gradeEntregas(ent, total) {
  const colunas = [
    { t: 'Data', v: function (r) { return C.dataBr(r.data); }, s: function (r) { return r.data; } },
    { t: 'Motorista', v: function (r) { return r.motorista; }, s: function (r) { return r.motorista; } },
    { t: 'Placa', k: 'secundaria', v: function (r) { return r.placa; }, s: function (r) { return r.placa; } },
    { t: 'CTRC', v: function (r) { return r.ctrc; }, s: function (r) { return r.ctrc; } },
    { t: 'Cliente', v: function (r) { return r.cliente; }, s: function (r) { return r.cliente; } },
    { t: 'Destinatário', k: 'secundaria', v: function (r) { return r.destinatario; }, s: function (r) { return r.destinatario; } },
    { t: 'Cidade', k: 'secundaria', v: function (r) { return r.cidade; }, s: function (r) { return r.cidade; } },
    { t: 'Peso', k: 'secundaria', n: 1, v: function (r) { return r.peso ? C.inteiro(r.peso) : ''; }, s: function (r) { return r.peso; } },
    { t: 'Frete', n: 1, v: function (r) { return C.dinheiro(r.frete); }, s: function (r) { return r.frete; } },
    { t: 'Imposto', k: 'secundaria', n: 1, v: function (r) { return C.dinheiro(r.imposto); }, s: function (r) { return r.imposto; } },
    { t: 'Status', html: function (r) { return r.status === 'NORMAL' ? null : marca(r.status); }, s: function (r) { return r.status; } },
    { t: 'Fechado', html: function (r) { return r.semFechamento ? marca('não') : null; }, s: function (r) { return r.semFechamento ? 0 : 1; } }
  ];
  desenharTabela($('gradeEntregas'), colunas, ordenar(ent, colunas, 'entregas'), 'entregas');
  $('contaEntregas').textContent = ent.length + ' de ' + total + ' entregas. Clique numa linha para editar.';
}

function gradeFechamentos(fec, total) {
  const colunas = [
    { t: 'Data', v: function (r) { return C.dataBr(r.data); }, s: function (r) { return r.data; } },
    { t: 'Motorista', v: function (r) { return r.motorista; }, s: function (r) { return r.motorista; } },
    { t: 'Entregas', n: 1, v: function (r) { return r.qtd; }, s: function (r) { return r.qtd; } },
    { t: 'Frete cliente', k: 'secundaria', n: 1, v: function (r) { return C.dinheiro(r.frete); }, s: function (r) { return r.frete; } },
    { t: 'Imposto', k: 'secundaria', n: 1, v: function (r) { return C.dinheiro(r.imposto); }, s: function (r) { return r.imposto; } },
    { t: 'Negociado', n: 1, v: function (r) { return C.dinheiro(r.negociado); }, s: function (r) { return r.negociado; } },
    { t: 'Sobra', n: 1, v: function (r) { return C.dinheiro(r.sobra); }, s: function (r) { return r.sobra; } },
    {
      t: 'Alerta', html: function (r) {
        if (r.semEntrega) return marca('sem entrega nesta data');
        if (!r.negociado) return marca('sem valor negociado');
        return null;
      }, s: function (r) { return (r.semEntrega || !r.negociado) ? 0 : 1; }
    }
  ];
  desenharTabela($('gradeFechamentos'), colunas, ordenar(fec, colunas, 'fechamentos'), 'fechamentos');
  $('contaFechamentos').textContent = fec.length + ' de ' + total + ' dias fechados. Clique numa linha para editar.';
}

function pendencias(ent, fec) {
  tabelaSimples($('pendSemFechamento'), [
    { t: 'Data', v: function (r) { return C.dataBr(r.data); } },
    { t: 'Motorista', v: function (r) { return r.motorista; } },
    { t: 'Entregas', n: 1, v: function (r) { return r.qtd; } },
    { t: 'Frete', n: 1, v: function (r) { return C.dinheiro(r.frete); } }
  ], C.diasSemFechamento(ent), 'Nenhuma. Todo dia com entrega tem fechamento.');

  tabelaSimples($('pendOrfaos'), [
    { t: 'Data', v: function (r) { return C.dataBr(r.data); } },
    { t: 'Motorista', v: function (r) { return r.motorista; } },
    { t: 'Negociado', n: 1, v: function (r) { return C.dinheiro(r.negociado); } }
  ], fec.filter(function (f) { return f.semEntrega; }), 'Nenhum. Todo fechamento achou as entregas do dia.');

  tabelaSimples($('pendNomes'), [
    { t: 'Nome', v: function (r) { return r.nome; } },
    { t: 'Situação', v: function (r) { return r.onde; } },
    { t: 'Linhas', n: 1, v: function (r) { return r.linhas || ''; } }
  ], C.nomesDesencontrados(DADOS), 'Nenhum. Os nomes batem nas duas listas.');

  tabelaSimples($('pendSemValor'), [
    { t: 'Data', v: function (r) { return C.dataBr(r.data); } },
    { t: 'Motorista', v: function (r) { return r.motorista; } },
    { t: 'Entregas', n: 1, v: function (r) { return r.qtd; } },
    { t: 'Frete cliente', k: 'secundaria', n: 1, v: function (r) { return C.dinheiro(r.frete); } }
  ], fec.filter(function (f) { return !f.negociado; }), 'Nenhum.');
}

/* ---------- modal e formulários ---------- */

function abrirModal() { $('modal').hidden = false; }

function fecharModal() {
  if (formAberto && formAberto.destruir) { try { formAberto.destruir(); } catch (e) { } }
  formAberto = null;
  $('modalCaixa').textContent = '';
  $('modal').hidden = true;
}

function abrirEntrega(id) {
  fecharModal();
  formAberto = montarFormEntrega($('modalCaixa'), DADOS, {
    entregaId: id,
    aoSalvar: function (entrega) { gravarEntrega(entrega); },
    aoExcluir: function (idAlvo) { excluir('entregas', idAlvo); }
  });
  abrirModal();
}

function abrirFechamento(id) {
  fecharModal();
  formAberto = montarFormFechamento($('modalCaixa'), DADOS, {
    fechamentoId: id,
    aoSalvar: function (f) { gravarFechamento(f); },
    aoExcluir: function (idAlvo) { excluir('fechamentos', idAlvo); }
  });
  abrirModal();
}

function substituirOuInserir(colecao, item) {
  const lista = DADOS[colecao];
  for (let i = 0; i < lista.length; i++) {
    if (lista[i].id === item.id) { lista[i] = item; return; }
  }
  lista.push(item);
}

// O formulário pode ter criado destinatário ou cidade novos; eles já vêm
// dentro de DADOS porque o formulário trabalha sobre o mesmo objeto.
function gravarEntrega(entrega) {
  if (!entrega.id) entrega.id = C.novoId();
  substituirOuInserir('entregas', entrega);
  fecharModal();
  if (MODO_CAPTURA) {
    captura.guardar('entrega', entrega).then(function (r) {
      if (!r.ok) recado('Não consegui guardar no aparelho: ' + r.motivo, 'erro');
    });
  }
  depoisDeAlterar('Entrega lançada.');
}

function gravarFechamento(f) {
  if (!f.id) f.id = C.novoId();
  substituirOuInserir('fechamentos', f);
  fecharModal();
  if (MODO_CAPTURA) {
    captura.guardar('fechamento', f).then(function (r) {
      if (!r.ok) recado('Não consegui guardar no aparelho: ' + r.motivo, 'erro');
    });
  }
  depoisDeAlterar('Fechamento lançado.');
}

function excluir(colecao, id) {
  DADOS[colecao] = (DADOS[colecao] || []).filter(function (x) { return x.id !== id; });
  fecharModal();
  depoisDeAlterar('Linha excluída.');
}

function depoisDeAlterar(msg) {
  SUJO = true;
  montarFiltros();
  render();
  salvarAgora(msg);
}

async function salvarAgora(msg) {
  if (MODO_CAPTURA) { await atualizarFaixaCaptura(); recado(msg || 'Lançamento guardado no aparelho.'); return; }
  if (!store.nomeDaPasta()) { recado('Alterado, mas sem pasta conectada: nada foi gravado em disco.', 'erro'); return; }
  const r = await store.salvar(DADOS);
  if (r && r.ok) {
    SUJO = false;
    recado(msg ? msg + ' Gravado no arquivo.' : 'Gravado no arquivo.');
  } else {
    recado('Não consegui gravar: ' + ((r && r.motivo) || 'erro desconhecido') + ' As alterações seguem na tela, não feche sem resolver.', 'erro');
  }
  $('pasta').textContent = rotuloPasta();
}

/* ---------- conexão e importação ---------- */

function mostrarApp() {
  $('conectar').hidden = true;
  $('app').hidden = false;
  const podeGravar = !!store.nomeDaPasta() || MODO_CAPTURA;
  $('btNovaEntrega').hidden = !podeGravar;
  $('btNovoFechamento').hidden = !podeGravar;
  $('btEnviarCaptura').hidden = !MODO_CAPTURA;
  $('btReceberCaptura').hidden = MODO_CAPTURA || !store.nomeDaPasta();
  if (MODO_CAPTURA) reaplicarCaptura();
  montarFiltros();
  render();
}

async function conectar() {
  const r = await store.escolherPasta();
  if (!r.ok) { $('avisoConectar').textContent = r.motivo; return; }
  const c = await store.carregar();
  if (!c.ok) { $('avisoConectar').textContent = c.motivo; return; }
  DADOS = c.dados;
  if (c.novo) {
    $('avisoConectar').textContent = 'Pasta conectada, ainda sem dados. Use "Importar planilha" para trazer o histórico.';
    mostrarApp();
    recado('Pasta conectada. Importe a planilha para trazer o histórico.');
  } else {
    mostrarApp();
    recado('Pasta conectada e dados carregados.');
  }
}

async function tentarReconectar() {
  if (!store.suportado()) {
    $('btEscolherPasta').disabled = true;
    $('avisoConectar').textContent = ehAparelhoApple()
      ? 'No iPhone e no iPad nenhum navegador deixa um site gravar em pasta, nem o Chrome, porque todos usam o motor do Safari. ' +
        'Aqui dá para importar a planilha e consultar tudo, e para exportar uma planilha nova. Para lançar e gravar, use um computador com Chrome ou Edge.'
      : 'Este navegador não deixa um site gravar em pasta do computador. Abra no Chrome ou no Edge. ' +
        'Aqui dá para lançar em modo celular e passar depois para o computador.';
    await entrarEmModoCaptura();
    return;
  }

// iPhone e iPad, incluindo o iPad que se apresenta como Mac com tela sensível ao toque
function ehAparelhoApple() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua)) return true;
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
}
  if (!(await store.temPastaSalva())) return;
  const r = await store.reconectar();
  if (!r.ok) { $('avisoConectar').textContent = r.motivo + ' Escolha a pasta de novo.'; return; }
  const c = await store.carregar();
  if (!c.ok) { $('avisoConectar').textContent = c.motivo; return; }
  DADOS = c.dados;
  mostrarApp();
}

function importar(file) {
  const fr = new FileReader();
  fr.onload = function () {
    const r = importarDeXlsx(fr.result);
    if (!r.ok) { recado('Não consegui importar: ' + r.motivo, 'erro'); $('avisoConectar').textContent = r.motivo; return; }
    const tinha = (DADOS.entregas || []).length;
    if (tinha) pedirConfirmacao(tinha, function () { concluirImportacao(r); });
    else concluirImportacao(r);
  };
  fr.onerror = function () { recado('Não consegui abrir o arquivo.', 'erro'); };
  fr.readAsArrayBuffer(file);
}

function concluirImportacao(r) {
  DADOS = r.dados;
  mostrarApp();
  const avisos = r.avisos || [];
  recado('Planilha importada: ' + DADOS.entregas.length + ' entregas e ' +
    DADOS.fechamentos.length + ' fechamentos.' +
    (avisos.length ? ' ' + avisos.length + ' ponto(s) para conferir.' : ''));
  SUJO = true;
  salvarAgora('Importação concluída.');
  if (avisos.length) mostrarAvisos(avisos);
}

// Substituir dado existente é destrutivo, então confirma na própria tela.
function pedirConfirmacao(qtd, aoConfirmar) {
  fecharModal();
  const caixa = $('modalCaixa');
  const p = document.createElement('p');
  p.textContent = 'Já existem ' + qtd + ' entregas gravadas. Importar substitui tudo. ' +
    'O arquivo atual é copiado para a pasta de backups antes de qualquer escrita.';
  const acoes = document.createElement('div');
  acoes.className = 'acoes';
  const sim = document.createElement('button');
  sim.type = 'button'; sim.className = 'botao botao-perigo'; sim.textContent = 'Substituir tudo';
  const nao = document.createElement('button');
  nao.type = 'button'; nao.className = 'botao'; nao.textContent = 'Cancelar';
  acoes.appendChild(nao); acoes.appendChild(sim);
  caixa.appendChild(p); caixa.appendChild(acoes);
  abrirModal();
  sim.addEventListener('click', function () { fecharModal(); aoConfirmar(); });
  nao.addEventListener('click', function () { fecharModal(); recado('Importação cancelada.'); });
}

function mostrarAvisos(avisos) {
  const caixa = $('modalCaixa');
  fecharModal();
  const h = document.createElement('h3');
  h.textContent = 'Pontos para conferir na importação';
  const ul = document.createElement('ul');
  avisos.forEach(function (a) {
    const li = document.createElement('li');
    li.textContent = a;
    ul.appendChild(li);
  });
  caixa.appendChild(h); caixa.appendChild(ul);
  abrirModal();
}


/* ---------- modo captura: aparelho sem gravação em pasta ---------- */

async function atualizarFaixaCaptura() {
  const faixa = $('faixaCaptura');
  if (!MODO_CAPTURA) { faixa.hidden = true; return; }
  const total = await captura.contar();
  const pendentes = await captura.contarPendentes();
  const enviados = total - pendentes;
  faixa.textContent = '';
  faixa.hidden = false;
  faixa.className = 'faixa-captura' + (pendentes > 0 ? ' pendente' : '');

  const texto = document.createElement('span');
  if (total === 0) {
    texto.textContent = 'Modo celular: o que você lançar aqui fica guardado no aparelho até você passar para o computador.';
  } else if (pendentes > 0) {
    texto.textContent = pendentes + ' lançamento(s) ainda não saíram daqui. Não limpe os dados do navegador antes de passar para o computador.';
  } else {
    texto.textContent = 'Os ' + enviados + ' lançamento(s) daqui já foram para um pacote. Apague do aparelho só depois de conferir que chegaram no computador.';
  }
  faixa.appendChild(texto);

  if (enviados > 0) {
    const bt = document.createElement('button');
    bt.type = 'button';
    bt.className = 'botao';
    bt.style.marginLeft = '10px';
    bt.textContent = 'Apagar do aparelho os ' + enviados + ' já enviados';
    bt.addEventListener('click', function () { confirmarLimpeza(enviados); });
    faixa.appendChild(bt);
  }
}

// Apagar lançamento do aparelho é irreversível, então pergunta antes e nunca
// toca no que ainda não saiu daqui.
function confirmarLimpeza(quantos) {
  fecharModal();
  const caixa = $('modalCaixa');
  const p = document.createElement('p');
  p.textContent = 'Apagar deste aparelho ' + quantos + ' lançamento(s) que já foram para um pacote? ' +
    'Só faça isso depois de abrir o pacote no computador e ver os lançamentos lá. ' +
    'O que ainda não foi enviado não será apagado.';
  const acoes = document.createElement('div');
  acoes.className = 'acoes';
  const sim = document.createElement('button');
  sim.type = 'button'; sim.className = 'botao botao-perigo'; sim.textContent = 'Apagar os já enviados';
  const nao = document.createElement('button');
  nao.type = 'button'; nao.className = 'botao'; nao.textContent = 'Cancelar';
  acoes.appendChild(nao); acoes.appendChild(sim);
  caixa.appendChild(p); caixa.appendChild(acoes);
  abrirModal();
  nao.addEventListener('click', fecharModal);
  sim.addEventListener('click', async function () {
    fecharModal();
    const r = await captura.limparEnviados();
    if (!r.ok) { recado('Não consegui apagar: ' + r.motivo, 'erro'); return; }
    recado(r.apagados + ' lançamento(s) apagados do aparelho.');
    await atualizarFaixaCaptura();
  });
}

async function entrarEmModoCaptura() {
  MODO_CAPTURA = true;
  if (!captura.disponivel()) {
    MODO_CAPTURA = false;
    recado('Este navegador não guarda dados locais, então aqui só dá para consultar.', 'erro');
    return;
  }
  await captura.pedirPersistencia();
  await atualizarFaixaCaptura();
}

// Devolve para a tela o que já estava guardado no aparelho. Precisa rodar
// depois de a base estar carregada, senão a importação apaga da tela o que
// continua guardado no IndexedDB.
async function reaplicarCaptura() {
  if (!MODO_CAPTURA) return;
  const r = await captura.listar();
  if (!r.ok) { recado('Não consegui ler os lançamentos guardados no aparelho: ' + r.motivo, 'erro'); return; }
  let mudou = false;
  r.itens.forEach(function (i) {
    const colecao = i.tipo === 'fechamento' ? 'fechamentos' : 'entregas';
    const ja = (DADOS[colecao] || []).some(function (x) { return x.id === i.dado.id; });
    if (!ja) { substituirOuInserir(colecao, i.dado); mudou = true; }
  });
  if (mudou) { montarFiltros(); render(); }
  await atualizarFaixaCaptura();
}

async function enviarCaptura() {
  const r = await captura.montarPacote(DADOS, true);
  if (!r.ok) { recado('Não consegui montar o pacote: ' + r.motivo, 'erro'); return; }
  const total = r.pacote.entregas.length + r.pacote.fechamentos.length;
  if (!total) { recado('Não há nada guardado no aparelho para passar.'); return; }
  const blob = captura.pacoteParaBlob(r.pacote);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'lancamentos-do-celular-' + r.pacote.geradoEm.slice(0, 10) + '.json';
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
  recado('Arquivo com ' + total + ' lançamento(s) gerado. Guarde no iCloud ou mande para você mesmo, e abra no computador. ' +
    'Só apague do aparelho depois de confirmar que chegou lá.');
  await atualizarFaixaCaptura();
}

function receberCaptura(file) {
  const fr = new FileReader();
  fr.onload = function () {
    let pacote;
    try { pacote = JSON.parse(fr.result); }
    catch (e) { recado('Esse arquivo não é um pacote de lançamentos válido.', 'erro'); return; }
    const r = captura.mesclar(DADOS, pacote);
    if (!r.ok) { recado(r.motivo, 'erro'); return; }
    DADOS = r.dados;
    montarFiltros();
    render();
    SUJO = true;
    salvarAgora('Lançamentos recebidos: ' + captura.resumoDaMescla(r));
    if (r.conflitos.length || r.pendentes.length) {
      mostrarAvisos(r.conflitos.map(function (c) { return c.texto; }).concat(r.pendentes));
    }
  };
  fr.onerror = function () { recado('Não consegui abrir o arquivo.', 'erro'); };
  fr.readAsText(file);
}

function exportar() {
  try {
    const blob = exportarParaXlsx(DADOS);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Controle_Entregas_Interlog.xlsx';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
    recado('Planilha gerada. Se o download não começar, o navegador bloqueou; abra a página direto no endereço dela.');
  } catch (e) {
    recado('Não consegui gerar a planilha: ' + (e && e.message ? e.message : e), 'erro');
  }
}

/* ---------- partida ---------- */

function ligarEventos() {
  $('btEscolherPasta').addEventListener('click', conectar);
  $('btImportar').addEventListener('click', function () { $('arquivoXlsx').click(); });
  $('arquivoXlsx').addEventListener('change', function (ev) {
    const f = ev.target.files && ev.target.files[0];
    if (f) importar(f);
    ev.target.value = '';
  });

  document.querySelectorAll('[data-aba]').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('[data-aba]').forEach(function (x) {
        x.classList.remove('ativa'); x.setAttribute('aria-selected', 'false');
      });
      b.classList.add('ativa'); b.setAttribute('aria-selected', 'true');
      ['resumo', 'entregas', 'fechamento', 'pendencias'].forEach(function (nome) {
        const sec = $('aba-' + nome);
        if (sec) sec.hidden = (nome !== b.dataset.aba);
      });
    });
  });

  ['fMes', 'fMotorista', 'fCliente', 'fStatus'].forEach(function (id) {
    $(id).addEventListener('change', render);
  });
  $('fTexto').addEventListener('input', render);
  $('btLimpar').addEventListener('click', function () {
    ['fMes', 'fMotorista', 'fCliente', 'fStatus'].forEach(function (id) { $(id).value = ''; });
    $('fTexto').value = '';
    ORDEM = { entregas: ORDEM_PADRAO.entregas, fechamentos: ORDEM_PADRAO.fechamentos };
    render();
  });

  $('btNovaEntrega').addEventListener('click', function () { abrirEntrega(null); });
  $('btNovoFechamento').addEventListener('click', function () { abrirFechamento(null); });
  $('btExportar').addEventListener('click', exportar);
  $('btEnviarCaptura').addEventListener('click', enviarCaptura);
  $('btReceberCaptura').addEventListener('click', function () { $('arquivoCaptura').click(); });
  $('arquivoCaptura').addEventListener('change', function (ev) {
    const f = ev.target.files && ev.target.files[0];
    if (f) receberCaptura(f);
    ev.target.value = '';
  });
  $('btFechaModal').addEventListener('click', fecharModal);
  $('modal').addEventListener('click', function (ev) { if (ev.target === $('modal')) fecharModal(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !$('modal').hidden) fecharModal(); });

  window.addEventListener('beforeunload', function (ev) {
    if (SUJO) { ev.preventDefault(); ev.returnValue = ''; }
  });
}

ligarEventos();
tentarReconectar();
