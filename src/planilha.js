// Importar e exportar planilha .xlsx. Usa a global XLSX (SheetJS), nunca import.

const ABA_ENTREGAS = 'entregas';
const ABA_FECHAMENTO = 'fechamento';
const ABA_CONFIG = 'config';
const TAXA_PADRAO = 0.14;
const MAX_LINHAS_CITADAS = 6;

/* ---------- utilitários de texto e número ---------- */

function gerarId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function texto(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return '';
  return String(v).trim();
}

// Chave para comparar cabeçalhos: sem acento, minúscula, sem espaços repetidos
function chave(v) {
  return texto(v)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

// Nome padrão do sistema: maiúsculas, sem espaço nas pontas nem repetido
function nomePadrao(v) {
  return texto(v).replace(/\s+/g, ' ').toUpperCase();
}

function placaPadrao(v) {
  return texto(v).replace(/\s+/g, '').toUpperCase();
}

function arred2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// Aceita número, "1.234,56", "1,234.56", "R$ 1234,5". Devolve null se não for número.
function lerNumero(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = texto(v).replace(/R\$/gi, '').replace(/\s+/g, '').replace(/%$/, '');
  if (s === '') return null;
  const temVirg = s.includes(',');
  const temPonto = s.includes('.');
  if (temVirg && temPonto) {
    // o último separador é o decimal
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (temVirg) {
    s = s.replace(',', '.');
  } else if (temPonto && /^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/* ---------- datas (sempre sem passar por fuso horário) ---------- */

function dataValida(a, m, d) {
  if (a < 1990 || a > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function montarISO(a, m, d) {
  if (!dataValida(a, m, d)) return null;
  return String(a).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

// Converte Date, número de série do Excel ou texto em 'YYYY-MM-DD'. Devolve null se inválida.
export function paraDataISO(v) {
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    // soma 12h para absorver deslocamentos de fuso (até +-12h) antes de ler o dia em UTC
    const t = new Date(v.getTime() + 12 * 3600 * 1000);
    return montarISO(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 20000 || v > 80000) return null;
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return montarISO(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  const s = texto(v);
  if (!s) return null;
  let m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})(?:\D.*)?$/);
  if (m) {
    let ano = Number(m[3]);
    if (m[3].length === 2) ano += 2000;
    return montarISO(ano, Number(m[2]), Number(m[1]));
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (m) return montarISO(Number(m[1]), Number(m[2]), Number(m[3]));
  if (/^\d{5}(\.\d+)?$/.test(s)) return paraDataISO(Number(s));
  return null;
}

function dataBR(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}

function serialDeISO(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000 + 25569;
}

/* ---------- leitura de abas ---------- */

function acharAba(wb, nomeChave) {
  const nome = (wb.SheetNames || []).find((n) => chave(n) === nomeChave);
  return nome ? wb.Sheets[nome] : null;
}

// Devolve as linhas (matriz) e o número da linha do Excel da primeira linha devolvida
function linhasDaAba(ws) {
  const ref = ws && ws['!ref'];
  if (!ref) return { linhas: [], primeira: 1 };
  const inicio = XLSX.utils.decode_range(ref).s.r;
  const linhas = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
  return { linhas, primeira: inicio + 1 };
}

function acharCabecalho(linhas) {
  for (let i = 0; i < linhas.length; i++) {
    const col = (linhas[i] || []).findIndex((c) => chave(c) === 'data');
    if (col >= 0) return { linha: i, colData: col };
  }
  return null;
}

// Mapeia cada campo para a coluna: primeiro pelo nome do cabeçalho, senão pela posição
function mapearColunas(cabecalho, colData, regras) {
  const mapa = {};
  Object.keys(regras).forEach((campo, i) => {
    const { prefixo, posicao } = regras[campo];
    let col = -1;
    if (prefixo) col = cabecalho.findIndex((c) => chave(c).startsWith(prefixo));
    if (col < 0) col = colData + posicao;
    mapa[campo] = col;
  });
  return mapa;
}

const REGRAS_ENTREGAS = {
  data: { prefixo: 'data', posicao: 0 },
  placa: { prefixo: 'placa', posicao: 1 },
  motorista: { prefixo: 'motorista', posicao: 2 },
  ctrc: { prefixo: 'ctrc', posicao: 3 },
  cliente: { prefixo: 'cliente', posicao: 4 },
  destinatario: { prefixo: 'destinatario', posicao: 5 },
  cidade: { prefixo: 'cidade', posicao: 6 },
  peso: { prefixo: 'peso', posicao: 7 },
  frete: { prefixo: 'frete', posicao: 8 },
  status: { prefixo: 'status', posicao: 10 },
  obs: { prefixo: 'observ', posicao: 11 },
};

const REGRAS_FECHAMENTO = {
  data: { prefixo: 'data', posicao: 0 },
  motorista: { prefixo: 'motorista', posicao: 1 },
  negociado: { prefixo: 'frete motorista', posicao: 5 },
};

function lerTaxa(ws, avisos) {
  const padrao = () => {
    avisos.push('Não encontrei a taxa de imposto na aba Config. Usei ' + (TAXA_PADRAO * 100) + '%; confira em Configurações.');
    return TAXA_PADRAO;
  };
  if (!ws) return padrao();
  const { linhas } = linhasDaAba(ws);
  for (const linha of linhas) {
    if (!linha || !chave(linha[0]).includes('imposto')) continue;
    for (let c = 1; c < linha.length; c++) {
      const n = lerNumero(linha[c]);
      // ignora datas (números grandes) que possam estar ao lado
      if (n !== null && n > 0 && n < 1000) {
        const taxa = n >= 1 ? n / 100 : n;
        if (taxa > 0 && taxa < 1) return taxa;
      }
    }
  }
  return padrao();
}

function citarLinhas(nums) {
  const parte = nums.slice(0, MAX_LINHAS_CITADAS).join(', ');
  return nums.length > MAX_LINHAS_CITADAS ? parte + ' e outras' : parte;
}

/* ---------- importação ---------- */

export function importarDeXlsx(arrayBuffer) {
  if (typeof XLSX === 'undefined') {
    return { ok: false, motivo: 'A biblioteca de leitura de planilhas não foi carregada. Verifique a conexão com a internet e recarregue a página.' };
  }
  if (!arrayBuffer || !(arrayBuffer.byteLength > 0)) {
    return { ok: false, motivo: 'O arquivo está vazio ou não pôde ser lido.' };
  }
  try {
    let wb;
    try {
      // cellDates desligado: datas chegam como número de série, sem fuso horário
      wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
    } catch (e) {
      return { ok: false, motivo: 'Não consegui abrir este arquivo como planilha do Excel (.xlsx).' };
    }
    const wsEnt = acharAba(wb, ABA_ENTREGAS);
    const wsFec = acharAba(wb, ABA_FECHAMENTO);
    const wsCfg = acharAba(wb, ABA_CONFIG);
    if (!wsEnt) return { ok: false, motivo: 'Não encontrei a aba "Entregas" nesta planilha.' };
    if (!wsFec) return { ok: false, motivo: 'Não encontrei a aba "Fechamento" nesta planilha.' };

    const avisos = [];
    const taxaImposto = lerTaxa(wsCfg, avisos);

    const lerAba = (ws, nomeAba, regras) => {
      const { linhas, primeira } = linhasDaAba(ws);
      const cab = acharCabecalho(linhas);
      if (!cab) return { erro: 'Não encontrei a linha de cabeçalho (coluna "Data") na aba "' + nomeAba + '".' };
      const col = mapearColunas(linhas[cab.linha] || [], cab.colData, regras);
      return { linhas, primeira, cab, col };
    };
    const aEnt = lerAba(wsEnt, 'Entregas', REGRAS_ENTREGAS);
    if (aEnt.erro) return { ok: false, motivo: aEnt.erro };
    const aFec = lerAba(wsFec, 'Fechamento', REGRAS_FECHAMENTO);
    if (aFec.erro) return { ok: false, motivo: aFec.erro };

    // Nomes distintos por coleção: chave padronizada -> {nome, variantes}
    const registros = { motoristas: new Map(), clientes: new Map(), destinatarios: new Map(), cidades: new Map() };
    const placasPorMotorista = new Map();
    const registrar = (colecao, bruto) => {
      const nome = nomePadrao(bruto);
      if (!nome) return null;
      const mapa = registros[colecao];
      let reg = mapa.get(nome);
      if (!reg) { reg = { id: gerarId(), nome, variantes: new Set() }; mapa.set(nome, reg); }
      // variantes de escrita só contam espaço e caixa; espaço interno repetido também
      reg.variantes.add(texto(bruto));
      return reg;
    };

    /* --- Entregas --- */
    const entregas = [];
    const descartadasEnt = [];
    const semFrete = [];
    const semMotorista = [];
    const semCliente = [];
    const statusEstranho = [];
    const motoristasEnt = new Set();
    const { linhas: lEnt, primeira: pEnt, cab: cEnt, col: kEnt } = aEnt;
    for (let i = cEnt.linha + 1; i < lEnt.length; i++) {
      const lin = lEnt[i] || [];
      const nLinha = pEnt + i;
      const cel = (campo) => lin[kEnt[campo]];
      const campos = ['data', 'placa', 'motorista', 'ctrc', 'cliente', 'destinatario', 'cidade', 'peso', 'frete', 'status', 'obs'];
      const temConteudo = campos.some((c) => texto(cel(c)) !== '');
      if (!temConteudo) continue;
      const data = paraDataISO(cel('data'));
      if (!data) { descartadasEnt.push(nLinha); continue; }

      const mot = registrar('motoristas', cel('motorista'));
      const cli = registrar('clientes', cel('cliente'));
      const des = registrar('destinatarios', cel('destinatario'));
      const cid = registrar('cidades', cel('cidade'));
      const placa = placaPadrao(cel('placa'));
      if (mot) {
        motoristasEnt.add(mot.nome);
        if (!placasPorMotorista.has(mot.id)) placasPorMotorista.set(mot.id, new Set());
        if (placa) placasPorMotorista.get(mot.id).add(placa);
      } else semMotorista.push(nLinha);
      if (!cli) semCliente.push(nLinha);

      let status = nomePadrao(cel('status'));
      let obs = texto(cel('obs'));
      if (status === '') status = 'NORMAL';
      if (!['NORMAL', 'CANCELADO', 'VER OBS'].includes(status)) {
        statusEstranho.push(nLinha);
        obs = obs ? obs + ' (status original: ' + status + ')' : 'Status original: ' + status;
        status = 'VER OBS';
      }
      const frete = lerNumero(cel('frete'));
      const peso = lerNumero(cel('peso'));
      if ((frete === null || frete === 0) && status !== 'CANCELADO') semFrete.push(nLinha);

      entregas.push({
        id: gerarId(),
        data,
        motoristaId: mot ? mot.id : null,
        placa,
        ctrc: texto(cel('ctrc')),
        clienteId: cli ? cli.id : null,
        destinatarioId: des ? des.id : null,
        cidadeId: cid ? cid.id : null,
        peso: peso === null ? 0 : peso,
        frete: frete === null ? 0 : arred2(frete),
        status,
        obs,
      });
    }

    /* --- Fechamento --- */
    const fechamentos = [];
    const descartadasFec = [];
    const fecSemMotorista = [];
    const fecSemValor = [];
    const motoristasFec = new Set();
    const { linhas: lFec, primeira: pFec, cab: cFec, col: kFec } = aFec;
    for (let i = cFec.linha + 1; i < lFec.length; i++) {
      const lin = lFec[i] || [];
      const nLinha = pFec + i;
      const cel = (campo) => lin[kFec[campo]];
      const temConteudo = ['data', 'motorista', 'negociado'].some((c) => texto(cel(c)) !== '');
      if (!temConteudo) continue;
      const data = paraDataISO(cel('data'));
      if (!data) { descartadasFec.push(nLinha); continue; }
      const mot = registrar('motoristas', cel('motorista'));
      if (mot) motoristasFec.add(mot.nome);
      else fecSemMotorista.push(dataBR(data));
      const neg = lerNumero(cel('negociado'));
      if (neg === null) fecSemValor.push(dataBR(data) + (mot ? ' (' + mot.nome + ')' : ''));
      fechamentos.push({
        id: gerarId(),
        data,
        motoristaId: mot ? mot.id : null,
        negociado: neg === null ? 0 : arred2(neg),
        obs: '',
      });
    }

    /* --- Avisos --- */
    if (descartadasEnt.length) {
      avisos.push(descartadasEnt.length + ' linha(s) da aba Entregas tinham algum conteúdo, mas nenhuma data válida, e não foram importadas (linhas ' + citarLinhas(descartadasEnt) + ').');
    }
    if (descartadasFec.length) {
      avisos.push(descartadasFec.length + ' linha(s) da aba Fechamento tinham algum conteúdo, mas nenhuma data válida, e não foram importadas (linhas ' + citarLinhas(descartadasFec) + ').');
    }
    if (semMotorista.length) avisos.push(semMotorista.length + ' entrega(s) estão sem motorista (linhas ' + citarLinhas(semMotorista) + ' da aba Entregas).');
    if (semCliente.length) avisos.push(semCliente.length + ' entrega(s) estão sem cliente (linhas ' + citarLinhas(semCliente) + ' da aba Entregas).');
    if (semFrete.length) avisos.push(semFrete.length + ' entrega(s) estão sem valor de frete (linhas ' + citarLinhas(semFrete) + ' da aba Entregas).');
    if (statusEstranho.length) avisos.push(statusEstranho.length + ' entrega(s) tinham um status desconhecido e ficaram como "VER OBS" (linhas ' + citarLinhas(statusEstranho) + ').');
    if (fecSemMotorista.length) avisos.push('Fechamento sem motorista no(s) dia(s): ' + fecSemMotorista.join(', ') + '. Preencha o motorista depois da importação.');
    if (fecSemValor.length) avisos.push('Fechamento sem valor negociado em: ' + fecSemValor.join(', ') + '. Ficou com valor zero.');

    // Nome de motorista que está só em uma das abas
    const soEntregas = [...motoristasEnt].filter((n) => !motoristasFec.has(n)).sort();
    const soFechamento = [...motoristasFec].filter((n) => !motoristasEnt.has(n)).sort();
    soEntregas.forEach((n) => avisos.push('O motorista "' + n + '" aparece nas Entregas, mas não aparece no Fechamento. Pode ser nome escrito diferente.'));
    soFechamento.forEach((n) => avisos.push('O motorista "' + n + '" aparece no Fechamento, mas não aparece nas Entregas. Pode ser nome escrito diferente.'));

    // Nomes que só diferem por maiúsculas ou espaços
    const rotulos = { motoristas: 'motorista', clientes: 'cliente', destinatarios: 'destinatário', cidades: 'cidade' };
    for (const colecao of ['motoristas', 'clientes']) {
      for (const reg of registros[colecao].values()) {
        if (reg.variantes.size > 1) {
          avisos.push('O ' + rotulos[colecao] + ' "' + reg.nome + '" estava escrito de formas diferentes (' +
            [...reg.variantes].map((v) => '"' + v + '"').join(', ') + '). Juntei tudo como "' + reg.nome + '".');
        }
      }
    }

    // Fechamento sem nenhuma entrega no mesmo dia e motorista
    const chavesEntrega = new Set(entregas.filter((e) => e.status !== 'CANCELADO' && e.motoristaId).map((e) => e.data + '|' + e.motoristaId));
    const nomePorId = new Map();
    registros.motoristas.forEach((r) => nomePorId.set(r.id, r.nome));
    fechamentos.forEach((f) => {
      if (!f.motoristaId) return;
      if (!chavesEntrega.has(f.data + '|' + f.motoristaId)) {
        avisos.push('O fechamento de ' + dataBR(f.data) + ' do motorista ' + nomePorId.get(f.motoristaId) + ' não encontrou nenhuma entrega desse dia e motorista.');
      }
    });

    /* --- Coleções finais --- */
    const ordenar = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');
    const simples = (colecao, comAtivo) =>
      [...registros[colecao].values()]
        .map((r) => (comAtivo ? { id: r.id, nome: r.nome, ativo: true } : { id: r.id, nome: r.nome }))
        .sort(ordenar);
    const motoristas = [...registros.motoristas.values()]
      .map((r) => ({
        id: r.id,
        nome: r.nome,
        placas: [...(placasPorMotorista.get(r.id) || [])].sort(),
        ativo: true,
      }))
      .sort(ordenar);

    const dados = {
      versao: 1,
      config: { taxaImposto },
      motoristas,
      clientes: simples('clientes', true),
      destinatarios: simples('destinatarios', false),
      cidades: simples('cidades', false),
      entregas,
      fechamentos,
    };
    return { ok: true, dados, avisos };
  } catch (e) {
    return { ok: false, motivo: 'Ocorreu um erro ao ler a planilha: ' + (e && e.message ? e.message : 'erro desconhecido') + '.' };
  }
}

/* ---------- exportação ---------- */

const FMT_DATA = 'dd/mm/yyyy';
const FMT_DINHEIRO = '#,##0.00';
const FMT_INTEIRO = '#,##0';

const celTexto = (v) => ({ t: 's', v: v === null || v === undefined ? '' : String(v) });
const celNum = (v, z) => ({ t: 'n', v: Number.isFinite(v) ? v : 0, z });
function celData(iso) {
  const s = serialDeISO(iso);
  return s === null ? celTexto(iso || '') : { t: 'n', v: s, z: FMT_DATA };
}

// Monta uma aba a partir de uma matriz de células já tipadas
function abaDeCelulas(linhas, larguras) {
  const ws = {};
  let maxCol = 0;
  linhas.forEach((lin, r) => {
    lin.forEach((cel, c) => {
      if (cel === null || cel === undefined) return;
      ws[XLSX.utils.encode_cell({ r, c })] = cel;
      if (c > maxCol) maxCol = c;
    });
  });
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(linhas.length - 1, 0), c: maxCol } });
  if (larguras) ws['!cols'] = larguras.map((wch) => ({ wch }));
  return ws;
}

function lista(v) { return Array.isArray(v) ? v : []; }
function numero(v) { return typeof v === 'number' && Number.isFinite(v) ? v : 0; }

export function exportarParaXlsx(dados) {
  if (typeof XLSX === 'undefined') {
    throw new Error('A biblioteca de planilhas não foi carregada. Recarregue a página e tente de novo.');
  }
  const d = dados || {};
  const taxa = d.config && typeof d.config.taxaImposto === 'number' ? d.config.taxaImposto : TAXA_PADRAO;
  const nomes = (colecao) => {
    const m = new Map();
    lista(d[colecao]).forEach((x) => { if (x) m.set(x.id, x.nome); });
    return m;
  };
  const mMot = nomes('motoristas');
  const mCli = nomes('clientes');
  const mDes = nomes('destinatarios');
  const mCid = nomes('cidades');
  const nome = (m, id) => (id && m.has(id) ? m.get(id) : '');

  const entregas = lista(d.entregas).filter(Boolean).slice()
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const fechamentos = lista(d.fechamentos).filter(Boolean).slice()
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));

  // Imposto derivado; entrega cancelada não soma em nada
  const valida = (e) => e.status !== 'CANCELADO';
  const impostoDe = (e) => (valida(e) ? arred2(numero(e.frete) * taxa) : 0);

  /* Aba Entregas */
  const cabEnt = ['Data', 'Placa', 'Motorista', 'CTRC', 'Cliente', 'Destinatário', 'Cidade', 'Peso (kg)', 'Frete Cliente (R$)', 'Imposto (R$)', 'Status', 'Observação'];
  const linEnt = [cabEnt.map(celTexto)];
  entregas.forEach((e) => {
    const ctrc = String(e.ctrc === undefined || e.ctrc === null ? '' : e.ctrc);
    linEnt.push([
      celData(e.data),
      celTexto(e.placa),
      celTexto(nome(mMot, e.motoristaId)),
      /^[1-9]\d{0,14}$/.test(ctrc) ? celNum(Number(ctrc), '0') : celTexto(ctrc),
      celTexto(nome(mCli, e.clienteId)),
      celTexto(nome(mDes, e.destinatarioId)),
      celTexto(nome(mCid, e.cidadeId)),
      celNum(numero(e.peso), FMT_INTEIRO),
      celNum(numero(e.frete), FMT_DINHEIRO),
      celNum(impostoDe(e), FMT_DINHEIRO),
      celTexto(e.status),
      celTexto(e.obs),
    ]);
  });

  /* Totais por dia e motorista */
  const totaisDia = new Map();
  entregas.filter(valida).forEach((e) => {
    const k = e.data + '|' + e.motoristaId;
    const t = totaisDia.get(k) || { qtd: 0, frete: 0, imposto: 0 };
    t.qtd += 1;
    t.frete += numero(e.frete);
    t.imposto += impostoDe(e);
    totaisDia.set(k, t);
  });
  const totalDoDia = (f) => {
    const t = totaisDia.get(f.data + '|' + f.motoristaId) || { qtd: 0, frete: 0, imposto: 0 };
    return { qtd: t.qtd, frete: arred2(t.frete), imposto: arred2(t.imposto) };
  };

  /* Aba Fechamento */
  const cabFec = ['Data', 'Motorista', 'Qtd. Entregas no Dia', 'Total Frete Cliente (R$)', 'Total Imposto (R$)', 'Frete Motorista Negociado (R$)', 'Sobra do Dia (R$)', 'Observação'];
  const linFec = [cabFec.map(celTexto)];
  fechamentos.forEach((f) => {
    const t = totalDoDia(f);
    const neg = numero(f.negociado);
    linFec.push([
      celData(f.data),
      celTexto(nome(mMot, f.motoristaId)),
      celNum(t.qtd, '0'),
      celNum(t.frete, FMT_DINHEIRO),
      celNum(t.imposto, FMT_DINHEIRO),
      celNum(neg, FMT_DINHEIRO),
      celNum(arred2(t.frete - t.imposto - neg), FMT_DINHEIRO),
      celTexto(f.obs),
    ]);
  });

  /* Aba Resumo */
  const validas = entregas.filter(valida);
  const somaFrete = validas.reduce((s, e) => s + numero(e.frete), 0);
  const somaImposto = validas.reduce((s, e) => s + impostoDe(e), 0);
  const somaPago = fechamentos.reduce((s, f) => s + numero(f.negociado), 0);
  const linRes = [];
  const sec = (titulo) => { linRes.push([]); linRes.push([celTexto(titulo)]); };

  linRes.push([celTexto('RESUMO GERAL')]);
  linRes.push([celTexto('Entregas (sem canceladas)'), celNum(validas.length, '0')]);
  linRes.push([celTexto('Faturamento (frete cliente)'), celNum(arred2(somaFrete), FMT_DINHEIRO)]);
  linRes.push([celTexto('Imposto (' + (taxa * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%)'), celNum(arred2(somaImposto), FMT_DINHEIRO)]);
  linRes.push([celTexto('Total pago aos motoristas'), celNum(arred2(somaPago), FMT_DINHEIRO)]);
  linRes.push([celTexto('Sobra'), celNum(arred2(somaFrete - somaImposto - somaPago), FMT_DINHEIRO)]);

  const agrupar = (itens, chaveDe) => {
    const m = new Map();
    itens.forEach((it) => {
      const k = chaveDe(it);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    });
    return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'pt-BR'));
  };

  sec('POR CLIENTE');
  linRes.push(['Cliente', 'Qtd. Entregas', 'Frete Cliente (R$)', 'Imposto (R$)'].map(celTexto));
  agrupar(validas, (e) => nome(mCli, e.clienteId) || '(sem cliente)').forEach(([k, itens]) => {
    linRes.push([
      celTexto(k),
      celNum(itens.length, '0'),
      celNum(arred2(itens.reduce((s, e) => s + numero(e.frete), 0)), FMT_DINHEIRO),
      celNum(arred2(itens.reduce((s, e) => s + impostoDe(e), 0)), FMT_DINHEIRO),
    ]);
  });

  sec('POR MOTORISTA');
  linRes.push(['Motorista', 'Qtd. Entregas', 'Frete Cliente (R$)', 'Imposto (R$)', 'Pago (R$)', 'Sobra (R$)'].map(celTexto));
  const nomesMot = new Set([
    ...validas.map((e) => nome(mMot, e.motoristaId) || '(sem motorista)'),
    ...fechamentos.map((f) => nome(mMot, f.motoristaId) || '(sem motorista)'),
  ]);
  [...nomesMot].sort((a, b) => a.localeCompare(b, 'pt-BR')).forEach((n) => {
    const es = validas.filter((e) => (nome(mMot, e.motoristaId) || '(sem motorista)') === n);
    const fs = fechamentos.filter((f) => (nome(mMot, f.motoristaId) || '(sem motorista)') === n);
    const fr = es.reduce((s, e) => s + numero(e.frete), 0);
    const im = es.reduce((s, e) => s + impostoDe(e), 0);
    const pg = fs.reduce((s, f) => s + numero(f.negociado), 0);
    linRes.push([
      celTexto(n), celNum(es.length, '0'), celNum(arred2(fr), FMT_DINHEIRO),
      celNum(arred2(im), FMT_DINHEIRO), celNum(arred2(pg), FMT_DINHEIRO), celNum(arred2(fr - im - pg), FMT_DINHEIRO),
    ]);
  });

  sec('POR MÊS');
  linRes.push(['Mês', 'Qtd. Entregas', 'Frete Cliente (R$)', 'Imposto (R$)', 'Pago (R$)', 'Sobra (R$)'].map(celTexto));
  const mesDe = (x) => String(x.data || '').slice(0, 7);
  const meses = new Set([...validas.map(mesDe), ...fechamentos.map(mesDe)].filter(Boolean));
  [...meses].sort().forEach((mes) => {
    const es = validas.filter((e) => mesDe(e) === mes);
    const fs = fechamentos.filter((f) => mesDe(f) === mes);
    const fr = es.reduce((s, e) => s + numero(e.frete), 0);
    const im = es.reduce((s, e) => s + impostoDe(e), 0);
    const pg = fs.reduce((s, f) => s + numero(f.negociado), 0);
    linRes.push([
      celTexto(mes.slice(5) + '/' + mes.slice(0, 4)), celNum(es.length, '0'), celNum(arred2(fr), FMT_DINHEIRO),
      celNum(arred2(im), FMT_DINHEIRO), celNum(arred2(pg), FMT_DINHEIRO), celNum(arred2(fr - im - pg), FMT_DINHEIRO),
    ]);
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, abaDeCelulas(linEnt, [12, 10, 18, 8, 18, 18, 20, 11, 18, 14, 12, 30]), 'Entregas');
  XLSX.utils.book_append_sheet(wb, abaDeCelulas(linFec, [12, 18, 12, 20, 18, 22, 16, 30]), 'Fechamento');
  XLSX.utils.book_append_sheet(wb, abaDeCelulas(linRes, [30, 16, 20, 16, 16, 16]), 'Resumo');

  const bytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
