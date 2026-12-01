// Formulários de lançamento de entrega e de fechamento do dia.
// Regra central: nada que exista numa lista é digitado livremente.
// Todo o DOM é montado com createElement/textContent (sem innerHTML).

import { totaisDoDia, nomePorId } from './calculo.js';

const NOVO = '__novo__';
const STATUS = ['NORMAL', 'CANCELADO', 'VER OBS'];
const MSG_FORMATO = 'Valor inválido. Use o formato 1.234,56.';

// Última data usada num formulário nesta sessão (só em memória, de propósito).
let ultimaData = null;
let contador = 0;

/* ---------- utilitários ---------- */

function el(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
}

function opt(valor, texto) {
  const o = document.createElement('option');
  o.value = valor;
  o.textContent = texto;
  return o;
}

function gerarId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function brl(n) {
  return Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function hojeISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function dataPadrao() {
  return ultimaData || hojeISO();
}

function dataValida(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return false;
  const a = +m[1], me = +m[2], d = +m[3];
  if (a < 2000 || a > 2100) return false;
  const dt = new Date(Date.UTC(a, me - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === me - 1 && dt.getUTCDate() === d;
}

function dataBR(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
}

// Lê número no formato brasileiro. Devolve null se vazio, NaN se inválido.
// Rejeita formatos ambíguos (ex.: "12.5") em vez de adivinhar: aqui é dinheiro.
function lerNumeroBR(texto) {
  let s = String(texto == null ? '' : texto).trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (s === '') return null;
  let neg = false;
  if (s[0] === '-') { neg = true; s = s.slice(1); }
  let normal;
  if (s.includes(',')) {
    if (!/^(\d{1,3}(\.\d{3})*|\d+),\d{1,2}$/.test(s)) return NaN;
    normal = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes('.')) {
    if (!/^\d{1,3}(\.\d{3})+$/.test(s)) return NaN;
    normal = s.replace(/\./g, '');
  } else if (/^\d+$/.test(s)) {
    normal = s;
  } else {
    return NaN;
  }
  const v = Math.round(Number(normal) * 100) / 100;
  if (!Number.isFinite(v)) return NaN;
  return neg ? (-v || 0) : v;
}

// Nome novo: maiúsculas, sem espaço nas pontas e sem espaços repetidos.
function normalizarNome(t) {
  return String(t || '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR');
}

function ordenarPorNome(lista) {
  return [...(lista || [])].sort((a, b) =>
    String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
}

// Ciclo de vida: registra ouvintes e temporizadores para destruir tudo de uma vez.
function criarCiclo(container) {
  const ouvintes = [];
  const timers = [];
  let destruido = false;
  return {
    ouvir(alvo, evento, fn) {
      alvo.addEventListener(evento, fn);
      ouvintes.push([alvo, evento, fn]);
    },
    timer(fn, ms) {
      const t = setTimeout(fn, ms);
      timers.push(t);
      return t;
    },
    destruir() {
      if (destruido) return;
      destruido = true;
      ouvintes.forEach(([alvo, ev, fn]) => alvo.removeEventListener(ev, fn));
      ouvintes.length = 0;
      timers.forEach((t) => clearTimeout(t));
      timers.length = 0;
      container.replaceChildren();
    },
  };
}

// Campo: rótulo + controle(s) + mensagem de erro + nota de aviso.
function criarCampo(rotulo, idCtl, ...controles) {
  const wrap = el('div', 'campo');
  const lab = el('label', 'rotulo', rotulo);
  lab.htmlFor = idCtl;
  const erro = el('span', 'aviso');
  erro.setAttribute('role', 'alert');
  erro.hidden = true;
  const nota = el('span', 'aviso');
  nota.hidden = true;
  wrap.append(lab, ...controles, erro, nota);
  return { wrap, controle: controles[0], erro, nota };
}

function mostrarErro(campo, texto) {
  campo.wrap.classList.toggle('campo-erro', !!texto);
  campo.erro.textContent = texto || '';
  campo.erro.hidden = !texto;
  campo.controle.setAttribute('aria-invalid', texto ? 'true' : 'false');
}

function mostrarNota(campo, texto) {
  campo.nota.textContent = texto || '';
  campo.nota.hidden = !texto;
}

// Select a partir de uma coleção, ordenado por nome.
// Mantém o valor atual mesmo se o cadastro sumiu ou está inativo, para não perder dado ao editar.
function criarSelectLista(colecao, valorAtual, { somenteAtivos = false, permitirNovo = false, placeholder = 'Selecione...' } = {}) {
  const sel = el('select');
  sel.append(opt('', placeholder));
  const itens = ordenarPorNome(colecao).filter((i) => !somenteAtivos || i.ativo !== false || i.id === valorAtual);
  itens.forEach((i) => sel.append(opt(i.id, i.nome)));
  if (valorAtual && !itens.some((i) => i.id === valorAtual)) {
    sel.append(opt(valorAtual, '(cadastro não encontrado)'));
  }
  if (permitirNovo) sel.append(opt(NOVO, '+ novo'));
  sel.value = valorAtual || '';
  return sel;
}

// Botão de excluir com confirmação em dois cliques (sem confirm()).
function criarBotaoExcluir(ciclo, acoes, id, aoExcluir) {
  const btn = el('button', 'botao botao-perigo', 'Excluir');
  btn.type = 'button';
  const aviso = el('span', 'aviso');
  aviso.hidden = true;
  let armado = false;
  let tAviso = null;
  const desarmar = () => {
    armado = false;
    btn.textContent = 'Excluir';
    aviso.hidden = true;
  };
  ciclo.ouvir(btn, 'click', () => {
    if (!armado) {
      armado = true;
      btn.textContent = 'Confirmar exclusão';
      aviso.textContent = 'Clique de novo para excluir de vez.';
      aviso.hidden = false;
      tAviso = ciclo.timer(desarmar, 6000);
      return;
    }
    if (tAviso) clearTimeout(tAviso);
    desarmar();
    if (typeof aoExcluir === 'function') aoExcluir(id);
  });
  acoes.append(btn, aviso);
}

function montarNaoEncontrado(container, ciclo, texto) {
  container.replaceChildren();
  container.append(el('p', 'aviso', texto));
  return { destruir: ciclo.destruir };
}

/* ---------- formulário de entrega ---------- */

export function montarFormEntrega(container, dados, opcoes) {
  const op = opcoes || {};
  const ciclo = criarCiclo(container);
  container.replaceChildren();

  const base = ++contador;
  const idc = (n) => 'fe' + base + '-' + n;
  const entregas = Array.isArray(dados.entregas) ? dados.entregas : [];
  const existente = op.entregaId ? entregas.find((e) => e.id === op.entregaId) : null;
  if (op.entregaId && !existente) {
    return montarNaoEncontrado(container, ciclo, 'Entrega não encontrada. Ela pode já ter sido excluída.');
  }
  const idNovo = gerarId(); // um id por formulário: salvar duas vezes não duplica

  const form = el('form', 'form');
  form.noValidate = true;

  // data
  const inData = el('input');
  inData.type = 'date';
  inData.id = idc('data');
  inData.value = existente ? existente.data : dataPadrao();
  const cData = criarCampo('Data', inData.id, inData);

  // motorista e placa
  const selMot = criarSelectLista(dados.motoristas, existente ? existente.motoristaId : '', { somenteAtivos: true });
  selMot.id = idc('motorista');
  const cMot = criarCampo('Motorista', selMot.id, selMot);

  let placaCtl = el('input');
  const cPlaca = criarCampo('Placa', idc('placa'), placaCtl);

  function atualizarPlaca(motoristaId, placaAtual) {
    const mot = (dados.motoristas || []).find((m) => m.id === motoristaId);
    let placas = mot && Array.isArray(mot.placas) ? mot.placas.filter(Boolean) : [];
    if (placaAtual && !placas.includes(placaAtual)) placas = [placaAtual, ...placas];
    let novo;
    if (placas.length > 1) {
      novo = el('select');
      placas.forEach((p) => novo.append(opt(p, p)));
      novo.value = placaAtual && placas.includes(placaAtual) ? placaAtual : placas[0];
    } else {
      novo = el('input');
      novo.type = 'text';
      novo.readOnly = true; // nunca campo livre
      novo.value = placas[0] || '';
      novo.placeholder = motoristaId ? 'Motorista sem placa cadastrada' : 'Escolha o motorista';
    }
    novo.id = idc('placa');
    cPlaca.wrap.replaceChild(novo, placaCtl);
    placaCtl = novo;
    cPlaca.controle = novo;
  }
  atualizarPlaca(selMot.value, existente ? existente.placa : '');

  // CTRC
  const inCtrc = el('input');
  inCtrc.type = 'text';
  inCtrc.id = idc('ctrc');
  inCtrc.value = existente ? String(existente.ctrc == null ? '' : existente.ctrc) : '';
  const cCtrc = criarCampo('CTRC', inCtrc.id, inCtrc);

  // cliente
  const selCli = criarSelectLista(dados.clientes, existente ? existente.clienteId : '', { somenteAtivos: true });
  selCli.id = idc('cliente');
  const cCli = criarCampo('Cliente', selCli.id, selCli);

  // destinatário e cidade: lista + caminho explícito "+ novo"
  function criarListaComNovo(colecao, valorAtual, nomeCampo, rotulo) {
    const sel = criarSelectLista(colecao, valorAtual, { permitirNovo: true });
    sel.id = idc(nomeCampo);
    const inNovo = el('input');
    inNovo.type = 'text';
    inNovo.id = idc(nomeCampo + '-novo');
    inNovo.placeholder = 'Digite o nome novo';
    inNovo.hidden = true;
    inNovo.setAttribute('aria-label', rotulo + ' novo');
    const campo = criarCampo(rotulo, sel.id, sel, inNovo);
    ciclo.ouvir(sel, 'change', () => {
      const novo = sel.value === NOVO;
      inNovo.hidden = !novo;
      mostrarErro(campo, '');
      if (novo) inNovo.focus();
    });
    ciclo.ouvir(inNovo, 'input', () => mostrarErro(campo, ''));
    return { sel, inNovo, campo };
  }
  const dest = criarListaComNovo(dados.destinatarios, existente ? existente.destinatarioId : '', 'destinatario', 'Destinatário');
  const cid = criarListaComNovo(dados.cidades, existente ? existente.cidadeId : '', 'cidade', 'Cidade');

  // peso e frete
  const inPeso = el('input');
  inPeso.type = 'text';
  inPeso.inputMode = 'decimal';
  inPeso.id = idc('peso');
  inPeso.placeholder = 'Opcional';
  inPeso.value = existente && existente.peso ? Number(existente.peso).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '';
  const cPeso = criarCampo('Peso (kg)', inPeso.id, inPeso);

  const inFrete = el('input');
  inFrete.type = 'text';
  inFrete.inputMode = 'decimal';
  inFrete.id = idc('frete');
  inFrete.placeholder = 'Ex.: 5.435,00';
  inFrete.value = existente ? brl(existente.frete) : '';
  const cFrete = criarCampo('Frete (R$)', inFrete.id, inFrete);

  // status
  const selStatus = el('select');
  STATUS.forEach((s) => selStatus.append(opt(s, s)));
  selStatus.value = existente && STATUS.includes(existente.status) ? existente.status : 'NORMAL';
  selStatus.id = idc('status');
  const cStatus = criarCampo('Status', selStatus.id, selStatus);

  // observação
  const taObs = el('textarea');
  taObs.id = idc('obs');
  taObs.rows = 3;
  taObs.value = existente ? existente.obs || '' : '';
  const cObs = criarCampo('Observação', taObs.id, taObs);

  // ações
  const acoes = el('div', 'acoes');
  const btnSalvar = el('button', 'botao', 'Salvar');
  btnSalvar.type = 'submit';
  acoes.append(btnSalvar);
  if (existente) criarBotaoExcluir(ciclo, acoes, existente.id, op.aoExcluir);

  form.append(cData.wrap, cMot.wrap, cPlaca.wrap, cCtrc.wrap, cCli.wrap, dest.campo.wrap,
    cid.campo.wrap, cPeso.wrap, cFrete.wrap, cStatus.wrap, cObs.wrap, acoes);
  container.append(form);

  // aviso de CTRC repetido (não bloqueia)
  function avisarCtrc() {
    const alvo = inCtrc.value.trim().toUpperCase();
    if (!alvo) { mostrarNota(cCtrc, ''); return; }
    const iguais = entregas.filter((e) =>
      (!existente || e.id !== existente.id) && String(e.ctrc == null ? '' : e.ctrc).trim().toUpperCase() === alvo);
    if (!iguais.length) { mostrarNota(cCtrc, ''); return; }
    const e = iguais[0];
    const quem = nomePorId(dados, 'motoristas', e.motoristaId) || '(motorista não encontrado)';
    const extra = iguais.length > 1 ? ' (e mais ' + (iguais.length - 1) + ')' : '';
    mostrarNota(cCtrc, 'Atenção: este CTRC já existe em outra entrega (' + dataBR(e.data) + ', ' + quem + ')' + extra +
      '. Pode ser lançamento duplicado.');
  }

  ciclo.ouvir(inData, 'change', () => {
    mostrarErro(cData, '');
    if (dataValida(inData.value)) ultimaData = inData.value;
  });
  ciclo.ouvir(selMot, 'change', () => {
    mostrarErro(cMot, '');
    atualizarPlaca(selMot.value, '');
  });
  ciclo.ouvir(inCtrc, 'input', () => { mostrarErro(cCtrc, ''); avisarCtrc(); });
  ciclo.ouvir(selCli, 'change', () => mostrarErro(cCli, ''));
  ciclo.ouvir(inPeso, 'input', () => mostrarErro(cPeso, ''));
  ciclo.ouvir(inFrete, 'input', () => mostrarErro(cFrete, ''));
  avisarCtrc();

  // Resolve "+ novo": reaproveita o cadastro se o nome já existir, senão cria na coleção.
  function resolverNovo(colecaoNome, grupo) {
    if (grupo.sel.value !== NOVO) return grupo.sel.value;
    const nome = normalizarNome(grupo.inNovo.value);
    if (!Array.isArray(dados[colecaoNome])) dados[colecaoNome] = [];
    const achado = dados[colecaoNome].find((i) => normalizarNome(i.nome) === nome);
    if (achado) return achado.id;
    const item = { id: gerarId(), nome };
    dados[colecaoNome].push(item);
    return item.id;
  }

  ciclo.ouvir(form, 'submit', (ev) => {
    ev.preventDefault();
    const invalidos = [];
    const erro = (campo, texto) => { mostrarErro(campo, texto); invalidos.push(campo); };

    if (!dataValida(inData.value)) erro(cData, 'Informe uma data válida.');
    else mostrarErro(cData, '');

    if (!selMot.value) erro(cMot, 'Escolha o motorista.'); else mostrarErro(cMot, '');
    if (!inCtrc.value.trim()) erro(cCtrc, 'Informe o CTRC.'); else mostrarErro(cCtrc, '');
    if (!selCli.value) erro(cCli, 'Escolha o cliente.'); else mostrarErro(cCli, '');

    [[dest, 'destinatário'], [cid, 'cidade']].forEach(([g, nome]) => {
      if (g.sel.value === NOVO && !normalizarNome(g.inNovo.value)) {
        erro(g.campo, 'Digite o nome do ' + nome + ' novo ou escolha um da lista.');
      } else {
        mostrarErro(g.campo, '');
      }
    });

    const peso = lerNumeroBR(inPeso.value);
    if (Number.isNaN(peso)) erro(cPeso, MSG_FORMATO);
    else if (peso !== null && peso < 0) erro(cPeso, 'O peso não pode ser negativo.');
    else mostrarErro(cPeso, '');

    const frete = lerNumeroBR(inFrete.value);
    if (frete === null) erro(cFrete, 'Informe o frete.');
    else if (Number.isNaN(frete)) erro(cFrete, MSG_FORMATO);
    else if (frete <= 0) erro(cFrete, 'O frete deve ser maior que zero.');
    else mostrarErro(cFrete, '');

    if (invalidos.length) {
      invalidos[0].controle.focus();
      return;
    }

    const entrega = {
      id: existente ? existente.id : idNovo,
      data: inData.value,
      motoristaId: selMot.value,
      placa: placaCtl.value || '',
      ctrc: inCtrc.value.trim(),
      clienteId: selCli.value,
      destinatarioId: resolverNovo('destinatarios', dest),
      cidadeId: resolverNovo('cidades', cid),
      peso: peso === null ? 0 : peso,
      frete,
      status: selStatus.value,
      obs: taObs.value.trim(),
    };
    ultimaData = entrega.data;
    if (typeof op.aoSalvar === 'function') op.aoSalvar(entrega);
  });

  return { destruir: ciclo.destruir };
}

/* ---------- formulário de fechamento ---------- */

export function montarFormFechamento(container, dados, opcoes) {
  const op = opcoes || {};
  const ciclo = criarCiclo(container);
  container.replaceChildren();

  const base = ++contador;
  const idc = (n) => 'ff' + base + '-' + n;
  const fechamentos = Array.isArray(dados.fechamentos) ? dados.fechamentos : [];
  const existente = op.fechamentoId ? fechamentos.find((f) => f.id === op.fechamentoId) : null;
  if (op.fechamentoId && !existente) {
    return montarNaoEncontrado(container, ciclo, 'Fechamento não encontrado. Ele pode já ter sido excluído.');
  }
  const idNovo = gerarId();

  const form = el('form', 'form');
  form.noValidate = true;

  const inData = el('input');
  inData.type = 'date';
  inData.id = idc('data');
  inData.value = existente ? existente.data : dataPadrao();
  const cData = criarCampo('Data', inData.id, inData);

  const selMot = criarSelectLista(dados.motoristas, existente ? existente.motoristaId : '', { somenteAtivos: true });
  selMot.id = idc('motorista');
  const cMot = criarCampo('Motorista', selMot.id, selMot);

  const inNeg = el('input');
  inNeg.type = 'text';
  inNeg.inputMode = 'decimal';
  inNeg.id = idc('negociado');
  inNeg.placeholder = 'Ex.: 3.200,00';
  inNeg.value = existente ? brl(existente.negociado) : '';
  const cNeg = criarCampo('Valor negociado (R$)', inNeg.id, inNeg);

  const taObs = el('textarea');
  taObs.id = idc('obs');
  taObs.rows = 3;
  taObs.value = existente ? existente.obs || '' : '';
  const cObs = criarCampo('Observação', taObs.id, taObs);

  const avisoDup = el('p', 'aviso');
  avisoDup.hidden = true;
  const preview = el('div');

  const acoes = el('div', 'acoes');
  const btnSalvar = el('button', 'botao', 'Salvar');
  btnSalvar.type = 'submit';
  acoes.append(btnSalvar);
  if (existente) criarBotaoExcluir(ciclo, acoes, existente.id, op.aoExcluir);

  form.append(cData.wrap, cMot.wrap, avisoDup, preview, cNeg.wrap, cObs.wrap, acoes);
  container.append(form);

  function linhaResumo(corpo, rotulo, valor) {
    const tr = el('tr');
    tr.append(el('td', null, rotulo), el('td', null, valor));
    corpo.append(tr);
  }

  function atualizarDuplicado() {
    const dup = fechamentos.some((f) =>
      (!existente || f.id !== existente.id) && f.data === inData.value && f.motoristaId === selMot.value);
    avisoDup.hidden = !dup || !selMot.value;
    avisoDup.textContent = dup
      ? 'Atenção: já existe um fechamento deste motorista nesta data. Salvar vai duplicar.'
      : '';
  }

  function atualizarPreview() {
    preview.replaceChildren();
    const data = inData.value;
    const motId = selMot.value;
    if (!dataValida(data) || !motId) {
      preview.append(el('p', 'aviso', 'Escolha a data e o motorista para ver as entregas do dia.'));
      return;
    }
    const nomeMot = nomePorId(dados, 'motoristas', motId) || '(motorista não encontrado)';
    const doDia = (dados.entregas || []).filter((e) => e.data === data && e.motoristaId === motId);
    const validas = doDia.filter((e) => e.status !== 'CANCELADO');
    const canceladas = doDia.length - validas.length;

    preview.append(el('p', 'rotulo', 'Entregas de ' + nomeMot + ' em ' + dataBR(data)));

    if (!validas.length) {
      preview.append(el('p', 'aviso',
        'Nenhuma entrega encontrada para este motorista nesta data. Confira se a data e o motorista estão certos. ' +
        'Se for um adiantamento, pode salvar assim mesmo.'));
      if (canceladas) {
        preview.append(el('p', 'aviso', canceladas + (canceladas === 1 ? ' entrega cancelada não entra' : ' entregas canceladas não entram') + ' na conta.'));
      }
      return;
    }

    const tabela = el('table', 'tabela-mini');
    const cab = el('thead');
    const trCab = el('tr');
    ['CTRC', 'Cliente', 'Destinatário', 'Frete'].forEach((t) => trCab.append(el('th', null, t)));
    cab.append(trCab);
    const corpo = el('tbody');
    validas.forEach((e) => {
      const tr = el('tr');
      tr.append(
        el('td', null, String(e.ctrc == null ? '' : e.ctrc)),
        el('td', null, nomePorId(dados, 'clientes', e.clienteId) || ''),
        el('td', null, nomePorId(dados, 'destinatarios', e.destinatarioId) || ''),
        el('td', null, brl(e.frete)),
      );
      corpo.append(tr);
    });
    tabela.append(cab, corpo);
    preview.append(tabela);

    if (canceladas) {
      preview.append(el('p', 'aviso', canceladas + (canceladas === 1 ? ' entrega cancelada não entra' : ' entregas canceladas não entram') + ' na conta.'));
    }

    const tot = totaisDoDia(dados, data, motId);
    const taxa = Number(dados.config && dados.config.taxaImposto) || 0;
    const taxaTxt = (taxa * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
    const resumo = el('table', 'tabela-mini');
    const rc = el('tbody');
    linhaResumo(rc, 'Total de frete (' + tot.qtd + (tot.qtd === 1 ? ' entrega)' : ' entregas)'), 'R$ ' + brl(tot.frete));
    linhaResumo(rc, 'Total de imposto (' + taxaTxt + ')', 'R$ ' + brl(tot.imposto));
    const neg = lerNumeroBR(inNeg.value);
    if (neg === null || Number.isNaN(neg)) {
      linhaResumo(rc, 'Sobra', 'Digite o valor negociado para ver a sobra.');
    } else {
      linhaResumo(rc, 'Valor negociado', 'R$ ' + brl(neg));
      linhaResumo(rc, 'Sobra', 'R$ ' + brl(tot.frete - tot.imposto - neg));
    }
    resumo.append(rc);
    preview.append(resumo);
  }

  function aoMudarDataOuMotorista() {
    mostrarErro(cData, '');
    mostrarErro(cMot, '');
    if (dataValida(inData.value)) ultimaData = inData.value;
    atualizarDuplicado();
    atualizarPreview();
  }
  ciclo.ouvir(inData, 'change', aoMudarDataOuMotorista);
  ciclo.ouvir(selMot, 'change', aoMudarDataOuMotorista);
  ciclo.ouvir(inNeg, 'input', () => { mostrarErro(cNeg, ''); atualizarPreview(); });
  atualizarDuplicado();
  atualizarPreview();

  ciclo.ouvir(form, 'submit', (ev) => {
    ev.preventDefault();
    const invalidos = [];
    const erro = (campo, texto) => { mostrarErro(campo, texto); invalidos.push(campo); };

    if (!dataValida(inData.value)) erro(cData, 'Informe uma data válida.'); else mostrarErro(cData, '');
    if (!selMot.value) erro(cMot, 'Escolha o motorista.'); else mostrarErro(cMot, '');

    const negociado = lerNumeroBR(inNeg.value);
    if (negociado === null) erro(cNeg, 'Informe o valor negociado.');
    else if (Number.isNaN(negociado)) erro(cNeg, MSG_FORMATO);
    else if (negociado < 0) erro(cNeg, 'O valor negociado não pode ser negativo.');
    else mostrarErro(cNeg, '');

    if (invalidos.length) {
      invalidos[0].controle.focus();
      return;
    }

    const fechamento = {
      id: existente ? existente.id : idNovo,
      data: inData.value,
      motoristaId: selMot.value,
      negociado,
      obs: taObs.value.trim(),
    };
    ultimaData = fechamento.data;
    if (typeof op.aoSalvar === 'function') op.aoSalvar(fechamento);
  });

  return { destruir: ciclo.destruir };
}
