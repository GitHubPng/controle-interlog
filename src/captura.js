// Modo captura: guarda lançamentos no próprio aparelho quando não dá para
// gravar em pasta, que é o caso do iPhone e do iPad. Depois esses lançamentos
// são levados para o computador num pacote e mesclados na base.
//
// A mescla é só acréscimo. Nada que já existe na base é sobrescrito aqui.

import { BD_NOME, BD_VERSAO, LOJA_CAPTURA, prepararBanco } from './bd.js';

const BASE = BD_NOME;
const LOJA = LOJA_CAPTURA;
const VERSAO_BASE = BD_VERSAO;
export const TIPO_PACOTE = 'interlog-captura';

function abrir() {
  return new Promise(function (ok, erro) {
    if (typeof indexedDB === 'undefined') { erro(new Error('Este navegador não guarda dados locais.')); return; }
    const req = indexedDB.open(BASE, VERSAO_BASE);
    req.onupgradeneeded = function () { prepararBanco(req.result, req.transaction); };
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
  if (tipo !== 'entrega' && tipo !== 'fechamento') {
    return { ok: false, motivo: 'Tipo de lançamento desconhecido: ' + tipo };
  }
  if (!dado || !dado.id) return { ok: false, motivo: 'Lançamento sem identificador.' };
  let limpo;
  try {
    const base = semIndefinidos(dado);
    limpo = copiar(base);
    if (!sobreviveACopia(base) || !igual(limpo, base)) {
      return { ok: false, motivo: 'Este lançamento tem conteúdo que não pode ser guardado no aparelho.' };
    }
  } catch (e) {
    return { ok: false, motivo: 'Este lançamento tem conteúdo que não pode ser guardado no aparelho.' };
  }
  try {
    await transacao('readwrite', function (loja) {
      return loja.put({
        chave: tipo + ':' + dado.id, id: dado.id, tipo: tipo,
        dado: limpo, criadoEm: new Date().toISOString()
      });
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: mensagem(e) };
  }
}

export async function remover(tipo, id) {
  if (!tipo || !id) return { ok: false, motivo: 'Preciso do tipo e do identificador para remover.' };
  try {
    await transacao('readwrite', function (loja) { return loja.delete(tipo + ':' + id); });
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: mensagem(e) };
  }
}

export async function listar() {
  try {
    const itens = await transacao('readonly', function (loja) { return loja.getAll(); });
    const lista = itens || [];
    lista.sort(function (a, b) {
      if (a.criadoEm === b.criadoEm) return a.chave < b.chave ? -1 : 1;
      return a.criadoEm < b.criadoEm ? -1 : 1;
    });
    return { ok: true, itens: lista };
  } catch (e) {
    return { ok: false, motivo: mensagem(e), itens: [] };
  }
}

export async function contar() {
  const r = await listar();
  return r.ok ? r.itens.length : 0;
}

// Conta só o que ainda não saiu em nenhum pacote.
export async function contarPendentes() {
  const r = await listar();
  if (!r.ok) return 0;
  return r.itens.filter(function (i) { return !i.enviadoEm; }).length;
}

// Apaga do aparelho apenas o que já foi para um pacote. O que nunca saiu fica.
export async function limparEnviados() {
  const r = await listar();
  if (!r.ok) return { ok: false, motivo: r.motivo, apagados: 0 };
  const alvos = r.itens.filter(function (i) { return i.enviadoEm; });
  if (!alvos.length) return { ok: true, apagados: 0 };
  try {
    await transacao('readwrite', function (loja) {
      alvos.forEach(function (i) { loja.delete(i.chave); });
    });
    return { ok: true, apagados: alvos.length };
  } catch (e) {
    return { ok: false, motivo: mensagem(e), apagados: 0 };
  }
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
export async function montarPacote(dados, marcarComoEnviado) {
  const r = await listar();
  if (!r.ok) return { ok: false, motivo: r.motivo };
  const entregas = [], fechamentos = [];
  r.itens.forEach(function (i) {
    if (i.tipo === 'fechamento') fechamentos.push(i.dado);
    else entregas.push(i.dado);
  });

  const usados = {
    destinatarios: new Set(), cidades: new Set(), motoristas: new Set(), clientes: new Set()
  };
  entregas.forEach(function (e) {
    if (e.destinatarioId) usados.destinatarios.add(String(e.destinatarioId));
    if (e.cidadeId) usados.cidades.add(String(e.cidadeId));
    if (e.motoristaId) usados.motoristas.add(String(e.motoristaId));
    if (e.clienteId) usados.clientes.add(String(e.clienteId));
  });
  fechamentos.forEach(function (f) { if (f.motoristaId) usados.motoristas.add(String(f.motoristaId)); });

  function recortar(colecao) {
    return ((dados && dados[colecao]) || [])
      .filter(function (x) { return x && usados[colecao].has(String(x.id)); })
      .map(copiar);
  }

  if (marcarComoEnviado && r.itens.length) {
    const quando = new Date().toISOString();
    try {
      await transacao('readwrite', function (loja) {
        r.itens.forEach(function (i) { i.enviadoEm = quando; loja.put(i); });
      });
    } catch (e) { /* não impede a geração do pacote */ }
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

// Cópia profunda, para a base nunca ficar apontando para o objeto do pacote.
function copiar(v) {
  return JSON.parse(JSON.stringify(v));
}

// Comparação profunda que não depende da ordem das chaves: a mesma entrega
// gravada por caminhos diferentes tem de ser reconhecida como a mesma.
function igual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!igual(a[i], b[i])) return false;
    return true;
  }
  const ca = Object.keys(a), cb = Object.keys(b);
  if (ca.length !== cb.length) return false;
  for (let i = 0; i < ca.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(b, ca[i])) return false;
    if (!igual(a[ca[i]], b[ca[i]])) return false;
  }
  return true;
}

// Map, e não objeto comum: um id chamado "constructor" não pode virar
// conflito falso e fazer o lançamento sumir.
function porId(lista) {
  const m = new Map();
  (lista || []).forEach(function (x) { if (x && x.id) m.set(String(x.id), x); });
  return m;
}

// Normaliza nome para comparar cadastros: sem acento, sem pontuação, sem
// espaço duplo. A autocorreção do iPhone escreve "Cláudio" onde a base tem
// "CLAUDIO", e sem isso nascem dois cadastros para a mesma pessoa.
function chaveNome(v) {
  if (v == null) return '';
  let t = String(v);
  try { t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* segue sem */ }
  return t.toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Remove chaves com valor indefinido, que o JSON descartaria de qualquer jeito.
function semIndefinidos(v) {
  if (Array.isArray(v)) return v.map(semIndefinidos);
  // Só objeto simples. Date, Map e afins passam inteiros, para a conferência
  // seguinte perceber que eles não sobrevivem à cópia em vez de virarem {}.
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const saida = {};
    Object.keys(v).forEach(function (k) { if (v[k] !== undefined) saida[k] = semIndefinidos(v[k]); });
    return saida;
  }
  return v;
}

// Data que existe de verdade, não só no formato certo. 2026-02-31 passa no
// formato e não existe no calendário.
// Objeto que a cópia em JSON esvaziaria sem avisar. Instância de classe com
// campos simples não é problema: perde só o protótipo, e os dados chegam
// inteiros. Map, Set, RegExp e Date são: viram {} ou texto.
function sobreviveACopia(v) {
  if (v === null || typeof v !== 'object') return true;
  if (Array.isArray(v)) return v.every(sobreviveACopia);
  const chaves = Object.keys(v);
  if (Object.getPrototypeOf(v) !== Object.prototype && chaves.length === 0) return false;
  return chaves.every(function (k) { return sobreviveACopia(v[k]); });
}

function dataValida(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const a = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10));
  if (m < 1 || m > 12 || d < 1) return false;
  const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return d <= dias;
}

const COLECOES = ['motoristas', 'clientes', 'destinatarios', 'cidades'];

function listaValida(v) { return Array.isArray(v); }

/**
 * Mescla um pacote de captura dentro da base, sem sobrescrever nada.
 *
 * Trabalha sobre uma cópia: ou devolve a base inteira já alterada, ou não
 * devolve nada. Base pela metade por causa de pacote torto é o pior desfecho
 * possível aqui, pior do que recusar o arquivo.
 *
 * Chamar duas vezes com o mesmo pacote não acrescenta nada na segunda vez.
 */
export function mesclar(dadosOriginais, pacote) {
  if (!pacote || typeof pacote !== 'object' || pacote.tipo !== TIPO_PACOTE) {
    return { ok: false, motivo: 'Este arquivo não é um pacote de lançamentos do celular.' };
  }
  if (!listaValida(pacote.entregas) || !listaValida(pacote.fechamentos)) {
    return { ok: false, motivo: 'O pacote está corrompido: a lista de lançamentos não está no formato esperado.' };
  }
  if (pacote.cadastros != null && typeof pacote.cadastros !== 'object') {
    return { ok: false, motivo: 'O pacote está corrompido: os cadastros não estão no formato esperado.' };
  }
  for (let i = 0; i < COLECOES.length; i++) {
    const c = pacote.cadastros ? pacote.cadastros[COLECOES[i]] : undefined;
    if (c != null && !listaValida(c)) {
      return { ok: false, motivo: 'O pacote está corrompido: a lista de ' + COLECOES[i] + ' não está no formato esperado.' };
    }
  }
  if (!dadosOriginais || typeof dadosOriginais !== 'object' ||
      !listaValida(dadosOriginais.entregas) || !listaValida(dadosOriginais.fechamentos)) {
    return { ok: false, motivo: 'A base aberta aqui não está num formato que eu consiga mesclar.' };
  }
  for (let i = 0; i < COLECOES.length; i++) {
    const c = dadosOriginais[COLECOES[i]];
    // Base de verdade sempre tem as quatro listas. Faltar uma significa
    // arquivo errado ou corrompido, e remendar em silêncio esconde isso.
    if (c == null) {
      return { ok: false, motivo: 'A base aberta aqui não tem a lista de ' + COLECOES[i] + '. Parece arquivo errado ou corrompido.' };
    }
    if (!listaValida(c)) {
      return { ok: false, motivo: 'A base aberta aqui tem a lista de ' + COLECOES[i] + ' fora do formato esperado.' };
    }
  }

  if (pacote.versao != null && Number(pacote.versao) > 1) {
    return { ok: false, motivo: 'Este pacote foi gerado por uma versão mais nova do app. Atualize a página no computador antes de receber.' };
  }

  const dados = copiar(dadosOriginais);
  COLECOES.forEach(function (c) { if (!Array.isArray(dados[c])) dados[c] = []; });
  if (!dados.aliasDeIds || typeof dados.aliasDeIds !== 'object') dados.aliasDeIds = {};

  const relatorio = {
    entregasNovas: 0, entregasRepetidas: 0,
    fechamentosNovos: 0, fechamentosRepetidos: 0,
    cadastrosNovos: 0, conflitos: [], pendentes: []
  };

  // 1. Cadastros. Nome igual já existente reaproveita o cadastro da base, e os
  // lançamentos do pacote passam a apontar para ele. A regra é determinística,
  // então a segunda importação do mesmo pacote chega ao mesmo resultado e
  // continua caindo em repetidos.
  // O mapa fica guardado na própria base. Sem isso, renomear um motorista
  // depois de importar faria a reimportação do mesmo pacote criar o cadastro
  // de novo e transformar lançamento já importado em conflito falso.
  const remapa = new Map();
  Object.keys(dados.aliasDeIds).forEach(function (k) { remapa.set(k, String(dados.aliasDeIds[k])); });

  COLECOES.forEach(function (colecao) {
    const existentes = porId(dados[colecao]);
    const porNome = new Map();
    dados[colecao].slice().sort(function (a, b) {
      return String(a && a.id) < String(b && b.id) ? -1 : 1;
    }).forEach(function (x) {
      const k = chaveNome(x && x.nome);
      if (k && !porNome.has(k)) porNome.set(k, x);
    });

    ((pacote.cadastros && pacote.cadastros[colecao]) || []).forEach(function (novo) {
      if (!novo || !novo.id) { relatorio.pendentes.push('Veio um cadastro sem identificador e foi ignorado.'); return; }
      const id = String(novo.id);
      // Já remapeado numa importação anterior: nada a decidir de novo.
      if (remapa.has(colecao + ':' + id)) return;

      const jaTem = existentes.get(id);
      if (jaTem) {
        if (chaveNome(jaTem.nome) !== chaveNome(novo.nome)) {
          relatorio.pendentes.push('PACOTE: o cadastro "' + novo.nome + '" vindo do celular tem o mesmo identificador de "' +
            jaTem.nome + '" aqui. Mantive o nome desta base.');
        } else if (!igual(semIndefinidos(jaTem), semIndefinidos(novo))) {
          relatorio.pendentes.push('PACOTE: o cadastro "' + novo.nome + '" veio do celular com dados diferentes dos daqui, ' +
            'por exemplo outra placa. Mantive o cadastro desta base.');
        }
        return;
      }

      const k = chaveNome(novo.nome);
      const daBase = k ? porNome.get(k) : null;
      if (daBase) {
        remapa.set(colecao + ':' + id, String(daBase.id));
        dados.aliasDeIds[colecao + ':' + id] = String(daBase.id);
        relatorio.pendentes.push('PACOTE: "' + novo.nome + '" já existia nesta base com outro identificador. ' +
          'Usei o cadastro daqui, para os totais não se dividirem em dois.');
        return;
      }

      // Nome parecido com um já existente costuma ser a mesma pessoa escrita
      // de dois jeitos. Entra, mas avisando.
      if (k) {
        const parecido = acharParecido(k, porNome);
        if (parecido) {
          relatorio.pendentes.push('PACOTE: "' + novo.nome + '" entrou como cadastro novo, mas é parecido com "' +
            parecido.nome + '" que já existe aqui. Se for o mesmo, junte os dois antes de fechar o mês.');
        }
      }

      const copia = copiar(novo);
      dados[colecao].push(copia);
      existentes.set(id, copia);
      if (k) porNome.set(k, copia);
      relatorio.cadastrosNovos++;
    });
  });

    function acharParecido(k, porNome) {
    let achado = null;
    porNome.forEach(function (x, chave) {
      if (achado || !chave) return;
      if (chave === k) { achado = x; return; }
      if (chave.indexOf(k) === 0 || k.indexOf(chave) === 0) achado = x;
    });
    return achado;
  }

  function trocar(colecao, id) {
    if (!id) return id;
    // Se o id já tem cadastro próprio nesta base, ele manda, e não um alias
    // antigo. Alias velho sequestrando id real seria troca silenciosa de
    // motorista num lançamento.
    const proprio = porId(dados[colecao]).get(String(id));
    if (proprio) return id;
    const alvo = remapa.get(colecao + ':' + String(id));
    return alvo || id;
  }

  // 2. Lançamentos, já com as referências remapeadas.
  const entregasBase = porId(dados.entregas);
  (pacote.entregas || []).forEach(function (bruta) {
    if (!bruta || !bruta.id) { relatorio.pendentes.push('Veio uma entrega sem identificador e foi ignorada.'); return; }
    const e = copiar(bruta);
    e.motoristaId = trocar('motoristas', e.motoristaId);
    e.clienteId = trocar('clientes', e.clienteId);
    e.destinatarioId = trocar('destinatarios', e.destinatarioId);
    e.cidadeId = trocar('cidades', e.cidadeId);

    const atual = entregasBase.get(String(e.id));
    if (!atual) { dados.entregas.push(e); entregasBase.set(String(e.id), e); relatorio.entregasNovas++; return; }
    if (igual(atual, e)) { relatorio.entregasRepetidas++; return; }
    relatorio.conflitos.push({
      tipo: 'entrega', id: e.id, data: e.data, ctrc: e.ctrc,
      texto: 'A entrega do CTRC ' + (e.ctrc || '(sem CTRC)') + ' já existe aqui com conteúdo diferente. ' +
        'Mantive a que já estava e não gravei a do celular.'
    });
  });

  const fechBase = porId(dados.fechamentos);
  (pacote.fechamentos || []).forEach(function (bruto) {
    if (!bruto || !bruto.id) { relatorio.pendentes.push('Veio um fechamento sem identificador e foi ignorado.'); return; }
    const f = copiar(bruto);
    f.motoristaId = trocar('motoristas', f.motoristaId);

    const atual = fechBase.get(String(f.id));
    if (!atual) { dados.fechamentos.push(f); fechBase.set(String(f.id), f); relatorio.fechamentosNovos++; return; }
    if (igual(atual, f)) { relatorio.fechamentosRepetidos++; return; }
    relatorio.conflitos.push({
      tipo: 'fechamento', id: f.id, data: f.data,
      texto: 'O fechamento de ' + (f.data || 'data desconhecida') + ' já existe aqui com conteúdo diferente. ' +
        'Mantive o que já estava e não gravei o do celular.'
    });
  });

  const idsDoPacote = new Set();
  (pacote.entregas || []).forEach(function (e) { if (e && e.id) idsDoPacote.add('entrega:' + String(e.id)); });
  (pacote.fechamentos || []).forEach(function (f) { if (f && f.id) idsDoPacote.add('fechamento:' + String(f.id)); });
  conferir(dados, relatorio, idsDoPacote);
  relatorio.ok = true;
  relatorio.dados = dados;
  return relatorio;
}

// Confere a base depois da mescla. Nada aqui recusa lançamento: tudo vira
// aviso, porque perder lançamento é pior do que mostrar um alerta a mais.
function conferir(dados, relatorio, doPacote) {
  const ids = {};
  COLECOES.forEach(function (c) { ids[c] = porId(dados[c]); });

  // Separa o que veio agora do que já estava com problema. Misturar os dois
  // faz o aviso que importa se perder no meio dos antigos.
  function avisar(chave, texto) {
    const curto = String(chave).split(':')[1] || '';
    const marca = curto ? ' (registro ' + curto.slice(-6) + ')' : '';
    relatorio.pendentes.push((doPacote && doPacote.has(chave) ? 'PACOTE: ' : 'BASE: ') + texto + marca);
  }

  // Mesma entrega lançada duas vezes com identificadores diferentes. É o caso
  // provável: ele lança no celular algo que já lançou no computador.
  const vistas = new Map();
  dados.entregas.forEach(function (e) {
    if (!e || !e.ctrc) return;
    const k = chaveNome(e.ctrc) + '|' + (e.data || '') + '|' + (e.motoristaId || '');
    const antes = vistas.get(k);
    if (antes && antes !== e.id) {
      avisar('entrega:' + String(e.id),
        'o CTRC ' + e.ctrc + ' de ' + (e.data || 'data desconhecida') + ' aparece em dois registros. ' +
        'Se for a mesma entrega, apague uma, senão o frete conta em dobro.');
    } else if (!antes) {
      vistas.set(k, e.id);
    }
  });

  const dias = new Map();
  dados.fechamentos.forEach(function (f) {
    if (!f || !f.motoristaId) return;
    const k = (f.data || '') + '|' + f.motoristaId;
    const antes = dias.get(k);
    if (antes && antes !== f.id) {
      avisar('fechamento:' + String(f.id),
        'há dois fechamentos para ' + (nomeDe(ids.motoristas, f.motoristaId) || 'o mesmo motorista') +
        ' em ' + (f.data || 'data desconhecida') + '. Confira, senão o valor pago conta duas vezes.');
    } else if (!antes) {
      dias.set(k, f.id);
    }
  });

  // Referências que não existem e valores fora do formato. Cada aviso carrega
  // data e CTRC, senão o usuário não descobre qual linha tem o problema.
  dados.entregas.forEach(function (e) {
    if (!e) return;
    const chave = 'entrega:' + String(e.id);
    const quem = 'a entrega do CTRC ' + (e.ctrc || '(sem CTRC)') + ' de ' + (e.data || 'data desconhecida');
    if (!e.ctrc) avisar(chave, quem + ' está sem CTRC.');
    if (!e.motoristaId) avisar(chave, quem + ' está sem motorista.');
    else if (!ids.motoristas.has(String(e.motoristaId))) avisar(chave, quem + ' aponta para um motorista que não existe nesta base.');
    if (e.clienteId && !ids.clientes.has(String(e.clienteId))) avisar(chave, quem + ' aponta para um cliente que não existe nesta base.');
    if (e.destinatarioId && !ids.destinatarios.has(String(e.destinatarioId))) avisar(chave, quem + ' aponta para um destinatário que não existe nesta base.');
    if (e.cidadeId && !ids.cidades.has(String(e.cidadeId))) avisar(chave, quem + ' aponta para uma cidade que não existe nesta base.');
    if (!dataValida(e.data)) avisar(chave, quem + ' está com data inválida.');
    if (typeof e.frete !== 'number' || !isFinite(e.frete) || e.frete <= 0) {
      if (e.status !== 'CANCELADO') avisar(chave, quem + ' está sem frete válido.');
    }
    if (e.status && ['NORMAL', 'CANCELADO', 'VER OBS'].indexOf(e.status) < 0) avisar(chave, quem + ' está com um status desconhecido: ' + e.status);
  });

  dados.fechamentos.forEach(function (f) {
    if (!f) return;
    const chave = 'fechamento:' + String(f.id);
    const quem = 'o fechamento de ' + (f.data || 'data desconhecida') +
      (f.motoristaId ? ' de ' + (nomeDe(ids.motoristas, f.motoristaId) || 'motorista desconhecido') : '');
    if (!f.motoristaId) avisar(chave, quem + ' está sem motorista.');
    else if (!ids.motoristas.has(String(f.motoristaId))) avisar(chave, quem + ' aponta para um motorista que não existe nesta base.');
    if (!dataValida(f.data)) avisar(chave, quem + ' está com data inválida.');
    if (typeof f.negociado !== 'number' || !isFinite(f.negociado) || f.negociado < 0) avisar(chave, quem + ' está com o valor negociado inválido.');
  });

  relatorio.pendentes = relatorio.pendentes.filter(function (x, i, arr) { return arr.indexOf(x) === i; });
}

function nomeDe(mapa, id) {
  const x = mapa.get(String(id));
  return x ? x.nome : '';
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
