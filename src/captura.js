// Modo captura: guarda lançamentos no próprio aparelho quando não dá para
// gravar em pasta, que é o caso do iPhone e do iPad. Depois esses lançamentos
// são levados para o computador num pacote e mesclados na base.
//
// A mescla é só acréscimo. Nada que já existe na base é sobrescrito aqui.

const BASE = 'interlog';
const LOJA = 'captura';
const VERSAO_BASE = 2;
export const TIPO_PACOTE = 'interlog-captura';

function abrir() {
  return new Promise(function (ok, erro) {
    if (typeof indexedDB === 'undefined') { erro(new Error('Este navegador não guarda dados locais.')); return; }
    const req = indexedDB.open(BASE, VERSAO_BASE);
    req.onupgradeneeded = function () {
      const db = req.result;
      if (!db.objectStoreNames.contains(LOJA)) db.createObjectStore(LOJA, { keyPath: 'id' });
      // a loja de handles é criada pelo store.js; aqui só garantimos que existe
      if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles');
    };
    req.onsuccess = function () { ok(req.result); };
    req.onerror = function () { erro(req.error || new Error('Não consegui abrir o armazenamento local.')); };
    req.onblocked = function () { erro(new Error('Feche as outras abas deste app e tente de novo.')); };
  });
}

function transacao(modo, usar) {
  return abrir().then(function (db) {
    return new Promise(function (ok, erro) {
      let saida;
      const tx = db.transaction(LOJA, modo);
      const loja = tx.objectStore(LOJA);
      try { saida = usar(loja); } catch (e) { erro(e); return; }
      tx.oncomplete = function () { db.close(); ok(saida && saida.result !== undefined ? saida.result : saida); };
      tx.onerror = function () { db.close(); erro(tx.error || new Error('Falha ao gravar no aparelho.')); };
      tx.onabort = function () { db.close(); erro(tx.error || new Error('Gravação cancelada pelo navegador.')); };
    });
  });
}

export function disponivel() {
  return typeof indexedDB !== 'undefined';
}

// tipo: 'entrega' ou 'fechamento'. O registro guarda o objeto já pronto,
// com o mesmo id que ele terá na base, para a mescla ser idempotente.
export async function guardar(tipo, dado) {
  if (!dado || !dado.id) return { ok: false, motivo: 'Lançamento sem identificador.' };
  try {
    await transacao('readwrite', function (loja) {
      return loja.put({ id: dado.id, tipo: tipo, dado: dado, criadoEm: new Date().toISOString() });
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: mensagem(e) };
  }
}

export async function remover(id) {
  try {
    await transacao('readwrite', function (loja) { return loja.delete(id); });
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: mensagem(e) };
  }
}

export async function listar() {
  try {
    const itens = await transacao('readonly', function (loja) { return loja.getAll(); });
    const lista = itens || [];
    lista.sort(function (a, b) { return a.criadoEm < b.criadoEm ? -1 : 1; });
    return { ok: true, itens: lista };
  } catch (e) {
    return { ok: false, motivo: mensagem(e), itens: [] };
  }
}

export async function contar() {
  const r = await listar();
  return r.ok ? r.itens.length : 0;
}

export async function limpar() {
  try {
    await transacao('readwrite', function (loja) { return loja.clear(); });
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: mensagem(e) };
  }
}

// Pede ao navegador para não descartar esses dados sob pressão de espaço.
// Pode ser recusado sem explicação; não é erro.
export async function pedirPersistencia() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch (e) { /* segue sem */ }
  return false;
}

// Monta o pacote que vai do aparelho para o computador.
// Leva também os cadastros novos criados no aparelho, senão a entrega chega
// na base apontando para um destinatário que lá não existe.
export async function montarPacote(dados) {
  const r = await listar();
  if (!r.ok) return { ok: false, motivo: r.motivo };
  const entregas = [], fechamentos = [];
  r.itens.forEach(function (i) {
    if (i.tipo === 'fechamento') fechamentos.push(i.dado);
    else entregas.push(i.dado);
  });

  const usados = { destinatarios: {}, cidades: {}, motoristas: {}, clientes: {} };
  entregas.forEach(function (e) {
    if (e.destinatarioId) usados.destinatarios[e.destinatarioId] = true;
    if (e.cidadeId) usados.cidades[e.cidadeId] = true;
    if (e.motoristaId) usados.motoristas[e.motoristaId] = true;
    if (e.clienteId) usados.clientes[e.clienteId] = true;
  });
  fechamentos.forEach(function (f) { if (f.motoristaId) usados.motoristas[f.motoristaId] = true; });

  function recortar(colecao) {
    return ((dados && dados[colecao]) || []).filter(function (x) { return usados[colecao][x.id]; });
  }

  return {
    ok: true,
    pacote: {
      tipo: TIPO_PACOTE,
      versao: 1,
      geradoEm: new Date().toISOString(),
      entregas: entregas,
      fechamentos: fechamentos,
      cadastros: {
        motoristas: recortar('motoristas'),
        clientes: recortar('clientes'),
        destinatarios: recortar('destinatarios'),
        cidades: recortar('cidades')
      }
    }
  };
}

export function pacoteParaBlob(pacote) {
  return new Blob([JSON.stringify(pacote, null, 2)], { type: 'application/json' });
}

function igual(a, b) {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; }
}

function porId(lista) {
  const m = {};
  (lista || []).forEach(function (x) { if (x && x.id) m[x.id] = x; });
  return m;
}

/**
 * Mescla um pacote de captura dentro da base, sem sobrescrever nada.
 * Devolve o relatório e, em caso de sucesso, a base já alterada.
 * Chamar duas vezes com o mesmo pacote não duplica: o segundo cai todo em repetidos.
 */
export function mesclar(dados, pacote) {
  if (!pacote || pacote.tipo !== TIPO_PACOTE) {
    return { ok: false, motivo: 'Este arquivo não é um pacote de lançamentos do celular.' };
  }
  if (!dados || !Array.isArray(dados.entregas) || !Array.isArray(dados.fechamentos)) {
    return { ok: false, motivo: 'A base aberta aqui não está num formato que eu consiga mesclar.' };
  }

  const relatorio = {
    entregasNovas: 0, entregasRepetidas: 0,
    fechamentosNovos: 0, fechamentosRepetidos: 0,
    cadastrosNovos: 0, conflitos: [], pendentes: []
  };

  ['motoristas', 'clientes', 'destinatarios', 'cidades'].forEach(function (colecao) {
    if (!Array.isArray(dados[colecao])) dados[colecao] = [];
    const existentes = porId(dados[colecao]);
    const porNome = {};
    dados[colecao].forEach(function (x) { if (x && x.nome) porNome[String(x.nome).trim().toUpperCase()] = x; });
    ((pacote.cadastros && pacote.cadastros[colecao]) || []).forEach(function (novo) {
      if (!novo || !novo.id) return;
      if (existentes[novo.id]) return;
      // mesmo nome com id diferente: aproveita o que já existe em vez de duplicar
      const chave = novo.nome ? String(novo.nome).trim().toUpperCase() : '';
      if (chave && porNome[chave]) {
        relatorio.pendentes.push('O cadastro "' + novo.nome + '" já existia aqui com outro identificador. ' +
          'Os lançamentos do celular continuam apontando para o do celular.');
      }
      dados[colecao].push(novo);
      existentes[novo.id] = novo;
      relatorio.cadastrosNovos++;
    });
  });

  const entregasBase = porId(dados.entregas);
  (pacote.entregas || []).forEach(function (e) {
    if (!e || !e.id) { relatorio.pendentes.push('Veio uma entrega sem identificador e foi ignorada.'); return; }
    const atual = entregasBase[e.id];
    if (!atual) { dados.entregas.push(e); entregasBase[e.id] = e; relatorio.entregasNovas++; return; }
    if (igual(atual, e)) { relatorio.entregasRepetidas++; return; }
    relatorio.conflitos.push({
      tipo: 'entrega', id: e.id, data: e.data, ctrc: e.ctrc,
      texto: 'A entrega do CTRC ' + (e.ctrc || '(sem CTRC)') + ' já existe aqui com conteúdo diferente. ' +
        'Mantive a que já estava e não gravei a do celular.'
    });
  });

  const fechBase = porId(dados.fechamentos);
  (pacote.fechamentos || []).forEach(function (f) {
    if (!f || !f.id) { relatorio.pendentes.push('Veio um fechamento sem identificador e foi ignorado.'); return; }
    const atual = fechBase[f.id];
    if (!atual) { dados.fechamentos.push(f); fechBase[f.id] = f; relatorio.fechamentosNovos++; return; }
    if (igual(atual, f)) { relatorio.fechamentosRepetidos++; return; }
    relatorio.conflitos.push({
      tipo: 'fechamento', id: f.id, data: f.data,
      texto: 'O fechamento de ' + (f.data || 'data desconhecida') + ' já existe aqui com conteúdo diferente. ' +
        'Mantive o que já estava e não gravei o do celular.'
    });
  });

  // Referência que não chegou: a entrega entra, mas o nome apareceria vazio.
  const ids = {
    motoristas: porId(dados.motoristas), clientes: porId(dados.clientes),
    destinatarios: porId(dados.destinatarios), cidades: porId(dados.cidades)
  };
  (pacote.entregas || []).forEach(function (e) {
    if (e && e.motoristaId && !ids.motoristas[e.motoristaId]) {
      relatorio.pendentes.push('A entrega do CTRC ' + (e.ctrc || '(sem CTRC)') + ' aponta para um motorista que não existe nesta base.');
    }
    if (e && e.clienteId && !ids.clientes[e.clienteId]) {
      relatorio.pendentes.push('A entrega do CTRC ' + (e.ctrc || '(sem CTRC)') + ' aponta para um cliente que não existe nesta base.');
    }
  });

  relatorio.ok = true;
  relatorio.dados = dados;
  return relatorio;
}

export function resumoDaMescla(r) {
  const partes = [];
  partes.push(r.entregasNovas + ' entrega(s) nova(s)');
  if (r.entregasRepetidas) partes.push(r.entregasRepetidas + ' entrega(s) já estavam aqui');
  partes.push(r.fechamentosNovos + ' fechamento(s) novo(s)');
  if (r.fechamentosRepetidos) partes.push(r.fechamentosRepetidos + ' fechamento(s) já estavam aqui');
  if (r.cadastrosNovos) partes.push(r.cadastrosNovos + ' cadastro(s) novo(s)');
  if (r.conflitos.length) partes.push(r.conflitos.length + ' conflito(s) que eu não resolvi sozinho');
  return partes.join(', ') + '.';
}

function mensagem(e) {
  if (!e) return 'Erro desconhecido ao usar o armazenamento do aparelho.';
  if (e.name === 'QuotaExceededError') return 'O aparelho está sem espaço para guardar mais lançamentos. Passe os atuais para o computador primeiro.';
  return e.message || String(e);
}
