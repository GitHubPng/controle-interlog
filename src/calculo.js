// Derivações do modelo. Nada aqui grava nem toca no DOM.

export function estruturaVazia() {
  return {
    versao: 1,
    config: { taxaImposto: 0.14 },
    motoristas: [], clientes: [], destinatarios: [], cidades: [],
    entregas: [], fechamentos: []
  };
}

export function novoId() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (e) { /* segue para o plano B */ }
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function dinheiro(v) {
  return (Number(v) || 0).toLocaleString('pt-BR',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function inteiro(v) {
  return (Number(v) || 0).toLocaleString('pt-BR');
}

// "2026-09-02" vira "02/09/2026" sem passar por Date, para não deslocar o dia.
export function dataBr(iso) {
  if (!iso || typeof iso !== 'string' || iso.length < 10) return '';
  return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function mesDe(iso) { return (iso || '').slice(0, 7); }

export function mesBr(aaaaMm) {
  if (!aaaaMm || aaaaMm.length < 7) return '';
  const m = parseInt(aaaaMm.slice(5, 7), 10);
  return (MESES[m - 1] || '') + ' / ' + aaaaMm.slice(0, 4);
}

export function taxaDe(dados) {
  const t = dados && dados.config ? Number(dados.config.taxaImposto) : 0.14;
  if (!isFinite(t) || t < 0) return 0.14;
  return t > 1 ? t / 100 : t;
}

export function impostoDe(entrega, dados) {
  const frete = Number(entrega && entrega.frete) || 0;
  return Math.round(frete * taxaDe(dados) * 100) / 100;
}

export function nomePorId(dados, colecao, id) {
  const lista = (dados && dados[colecao]) || [];
  for (let i = 0; i < lista.length; i++) if (lista[i].id === id) return lista[i].nome;
  return '';
}

export function itemPorId(dados, colecao, id) {
  const lista = (dados && dados[colecao]) || [];
  for (let i = 0; i < lista.length; i++) if (lista[i].id === id) return lista[i];
  return null;
}

export function valeDaEntrega(e) { return e && e.status !== 'CANCELADO'; }

export function entregasDoDia(dados, dataISO, motoristaId) {
  return (dados.entregas || []).filter(function (e) {
    return e.data === dataISO && e.motoristaId === motoristaId && valeDaEntrega(e);
  });
}

export function totaisDoDia(dados, dataISO, motoristaId) {
  const lista = entregasDoDia(dados, dataISO, motoristaId);
  let frete = 0, imposto = 0;
  lista.forEach(function (e) { frete += Number(e.frete) || 0; imposto += impostoDe(e, dados); });
  return { qtd: lista.length, frete: frete, imposto: Math.round(imposto * 100) / 100 };
}

export function sobraDoFechamento(dados, f) {
  const t = totaisDoDia(dados, f.data, f.motoristaId);
  return Math.round((t.frete - t.imposto - (Number(f.negociado) || 0)) * 100) / 100;
}

// Enriquece as linhas para a tela, sem gravar nada de volta no modelo.
export function entregasEnriquecidas(dados) {
  const fechados = {};
  (dados.fechamentos || []).forEach(function (f) { fechados[f.data + '|' + f.motoristaId] = true; });
  return (dados.entregas || []).map(function (e) {
    return {
      ref: e, id: e.id, data: e.data, mes: mesDe(e.data),
      motorista: nomePorId(dados, 'motoristas', e.motoristaId) || '(sem motorista)',
      motoristaId: e.motoristaId, placa: e.placa || '', ctrc: e.ctrc || '',
      cliente: nomePorId(dados, 'clientes', e.clienteId) || '(sem cliente)', clienteId: e.clienteId,
      destinatario: nomePorId(dados, 'destinatarios', e.destinatarioId),
      cidade: nomePorId(dados, 'cidades', e.cidadeId),
      peso: Number(e.peso) || 0, frete: Number(e.frete) || 0,
      imposto: impostoDe(e, dados), status: e.status || 'NORMAL', obs: e.obs || '',
      semFechamento: valeDaEntrega(e) && !fechados[e.data + '|' + e.motoristaId]
    };
  });
}

export function fechamentosEnriquecidos(dados) {
  return (dados.fechamentos || []).map(function (f) {
    const t = totaisDoDia(dados, f.data, f.motoristaId);
    const neg = Number(f.negociado) || 0;
    return {
      ref: f, id: f.id, data: f.data, mes: mesDe(f.data),
      motorista: nomePorId(dados, 'motoristas', f.motoristaId) || '(sem motorista)',
      motoristaId: f.motoristaId, qtd: t.qtd, frete: t.frete, imposto: t.imposto,
      negociado: neg, sobra: Math.round((t.frete - t.imposto - neg) * 100) / 100,
      semEntrega: t.qtd === 0, obs: f.obs || ''
    };
  });
}

export function aplicarFiltros(linhas, f, tipo) {
  const txt = (f.texto || '').trim().toUpperCase();
  return linhas.filter(function (l) {
    if (f.mes && l.mes !== f.mes) return false;
    if (f.motoristaId && l.motoristaId !== f.motoristaId) return false;
    if (tipo === 'entregas') {
      if (f.clienteId && l.clienteId !== f.clienteId) return false;
      if (f.status && l.status !== f.status) return false;
      if (txt) {
        const alvo = (l.ctrc + ' ' + l.cidade + ' ' + l.destinatario + ' ' +
          l.placa + ' ' + l.cliente + ' ' + l.obs).toUpperCase();
        if (alvo.indexOf(txt) < 0) return false;
      }
    } else {
      if (f.clienteId) return false; // fechamento não tem cliente
      if (txt && (l.motorista + ' ' + l.obs).toUpperCase().indexOf(txt) < 0) return false;
    }
    return true;
  });
}

export function resumoPorCliente(entregas) {
  const mapa = {}, saida = [];
  entregas.forEach(function (e) {
    if (e.status === 'CANCELADO') return;
    let g = mapa[e.cliente];
    if (!g) { g = mapa[e.cliente] = { nome: e.cliente, qtd: 0, frete: 0, imposto: 0 }; saida.push(g); }
    g.qtd++; g.frete += e.frete; g.imposto += e.imposto;
  });
  saida.sort(function (a, b) { return b.frete - a.frete; });
  return saida;
}

export function resumoPorMotorista(fechamentos) {
  const mapa = {}, saida = [];
  fechamentos.forEach(function (f) {
    let g = mapa[f.motorista];
    if (!g) { g = mapa[f.motorista] = { nome: f.motorista, dias: 0, recebido: 0, entregas: 0, sobra: 0 }; saida.push(g); }
    g.dias++; g.recebido += f.negociado; g.entregas += f.qtd; g.sobra += f.sobra;
  });
  saida.sort(function (a, b) { return b.recebido - a.recebido; });
  return saida;
}

export function resumoPorMes(entregas, fechamentos) {
  const mapa = {}, saida = [];
  function pega(m) {
    let g = mapa[m];
    if (!g) { g = mapa[m] = { mes: m, faturado: 0, imposto: 0, pago: 0, sobra: 0 }; saida.push(g); }
    return g;
  }
  entregas.forEach(function (e) {
    if (e.status === 'CANCELADO') return;
    const g = pega(e.mes); g.faturado += e.frete; g.imposto += e.imposto;
  });
  fechamentos.forEach(function (f) {
    const g = pega(f.mes); g.pago += f.negociado; g.sobra += f.sobra;
  });
  saida.sort(function (a, b) { return a.mes < b.mes ? -1 : 1; });
  return saida;
}

export function indicadores(entregas, fechamentos, dados) {
  const vivas = entregas.filter(function (e) { return e.status !== 'CANCELADO'; });
  const faturado = vivas.reduce(function (s, e) { return s + e.frete; }, 0);
  const imposto = vivas.reduce(function (s, e) { return s + e.imposto; }, 0);
  const pago = fechamentos.reduce(function (s, f) { return s + f.negociado; }, 0);
  const sobra = fechamentos.reduce(function (s, f) { return s + f.sobra; }, 0);
  return {
    faturado: faturado, imposto: imposto, pago: pago, sobra: sobra,
    qtdEntregas: vivas.length, qtdDias: fechamentos.length,
    taxa: taxaDe(dados),
    margem: faturado ? (sobra / faturado) : null
  };
}

// Dias com entrega e sem fechamento, agrupados.
export function diasSemFechamento(entregas) {
  const mapa = {}, saida = [];
  entregas.forEach(function (e) {
    if (!e.semFechamento) return;
    const k = e.data + '|' + e.motoristaId;
    let g = mapa[k];
    if (!g) { g = mapa[k] = { data: e.data, motorista: e.motorista, qtd: 0, frete: 0 }; saida.push(g); }
    g.qtd++; g.frete += e.frete;
  });
  saida.sort(function (a, b) { return a.data < b.data ? -1 : 1; });
  return saida;
}

// Nomes que aparecem numa aba e não na outra. Foi o erro que originou o app.
export function nomesDesencontrados(dados) {
  const usadoEnt = {}, usadoFec = {};
  (dados.entregas || []).forEach(function (e) { if (e.motoristaId) usadoEnt[e.motoristaId] = (usadoEnt[e.motoristaId] || 0) + 1; });
  (dados.fechamentos || []).forEach(function (f) { if (f.motoristaId) usadoFec[f.motoristaId] = (usadoFec[f.motoristaId] || 0) + 1; });
  const saida = [];
  (dados.motoristas || []).forEach(function (m) {
    const a = usadoEnt[m.id] || 0, b = usadoFec[m.id] || 0;
    if (a && !b) saida.push({ nome: m.nome, onde: 'só nas entregas', linhas: a });
    else if (!a && b) saida.push({ nome: m.nome, onde: 'só nos fechamentos', linhas: b });
  });
  // nomes parecidos demais, que costumam ser a mesma pessoa digitada de dois jeitos
  const nomes = (dados.motoristas || []).map(function (m) { return m.nome; });
  for (let i = 0; i < nomes.length; i++) {
    for (let j = i + 1; j < nomes.length; j++) {
      const a = nomes[i], b = nomes[j];
      if (a !== b && (a.indexOf(b) === 0 || b.indexOf(a) === 0)) {
        saida.push({ nome: a + ' e ' + b, onde: 'nomes quase iguais, confira se é a mesma pessoa', linhas: 0 });
      }
    }
  }
  return saida;
}
