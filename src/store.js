// Persistência em disco: um arquivo JSON numa pasta escolhida pelo usuário
// (File System Access API). Nenhum dado sai do computador.

import { BD_NOME, BD_VERSAO, prepararBanco } from './bd.js';

const NOME_ARQUIVO = 'interlog-dados.json';
const NOME_PASTA_BACKUP = 'backups';
const DB_NOME = 'interlog';
const DB_STORE = 'handles';
const DB_CHAVE = 'pasta';

const CHAVES_OBRIGATORIAS = [
  'versao', 'config', 'motoristas', 'clientes',
  'destinatarios', 'cidades', 'entregas', 'fechamentos',
];

// Handle da pasta conectada (só existe depois de escolherPasta/reconectar).
let handle = null;

/* ---------- IndexedDB, escrito à mão ---------- */

function abrirDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível'));
      return;
    }
    // Versão e lojas vêm do módulo compartilhado: o captura.js abre o mesmo
    // banco, e quem abrir primeiro é quem executa a migração.
    const req = indexedDB.open(BD_NOME, BD_VERSAO);
    req.onupgradeneeded = () => { prepararBanco(req.result, req.transaction); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Falha ao abrir o IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB bloqueado por outra aba'));
  });
}

// Executa uma operação no store e fecha a conexão ao terminar.
async function comStore(modo, operacao) {
  const db = await abrirDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, modo);
      const req = operacao(tx.objectStore(DB_STORE));
      let resultado;
      req.onsuccess = () => { resultado = req.result; };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => resolve(resultado);
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || new Error('Transação cancelada'));
    });
  } finally {
    db.close();
  }
}

const lerHandleSalvo = () => comStore('readonly', (s) => s.get(DB_CHAVE));
const gravarHandleSalvo = (h) => comStore('readwrite', (s) => s.put(h, DB_CHAVE));
const apagarHandleSalvo = () => comStore('readwrite', (s) => s.delete(DB_CHAVE));

/* ---------- Utilitários ---------- */

function nomeDoErro(e) {
  return e && e.name ? e.name : '';
}

// Traduz erros de I/O para uma mensagem em português que um leigo entende.
function motivoDe(e, contexto) {
  const nome = nomeDoErro(e);
  if (nome === 'NotAllowedError' || nome === 'SecurityError') {
    return 'Sem permissão para acessar a pasta. Clique em "Reconectar pasta" e autorize o acesso.';
  }
  if (nome === 'NotFoundError') {
    return 'A pasta ou um arquivo dela não foi encontrado. Ela pode ter sido movida ou apagada. Reconecte a pasta.';
  }
  if (nome === 'QuotaExceededError') {
    return 'Não há espaço suficiente no disco para gravar. Libere espaço e tente de novo.';
  }
  if (nome === 'NoModificationAllowedError' || nome === 'InvalidStateError') {
    return 'O arquivo está em uso por outro programa. Feche-o e tente de novo.';
  }
  const detalhe = e && e.message ? ` (${e.message})` : '';
  return `${contexto}${detalhe}`;
}

// Devolve o handle do arquivo, ou null se ele não existir. Outros erros sobem.
async function arquivoOuNull(pasta, nome) {
  try {
    return await pasta.getFileHandle(nome);
  } catch (e) {
    if (nomeDoErro(e) === 'NotFoundError') return null;
    throw e;
  }
}

// Grava texto de forma segura: o navegador só troca o arquivo no close().
async function escreverTexto(pasta, nome, texto) {
  const fh = await pasta.getFileHandle(nome, { create: true });
  const w = await fh.createWritable();
  try {
    await w.write(texto);
    await w.close();
  } catch (e) {
    try { await w.abort(); } catch (_) { /* já falhou, nada a fazer */ }
    throw e;
  }
}

function dataLocalISO(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function estruturaVazia() {
  return {
    versao: 1,
    config: { taxaImposto: 0.14 },
    motoristas: [],
    clientes: [],
    destinatarios: [],
    cidades: [],
    entregas: [],
    fechamentos: [],
  };
}

// Devolve texto do problema, ou null se a estrutura é aceitável.
function problemaNosDados(dados) {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
    return 'os dados não têm o formato esperado';
  }
  for (const chave of CHAVES_OBRIGATORIAS) {
    if (!(chave in dados)) return `falta o campo "${chave}"`;
  }
  if (!Array.isArray(dados.entregas)) return 'o campo "entregas" não é uma lista';
  if (!Array.isArray(dados.fechamentos)) return 'o campo "fechamentos" não é uma lista';
  return null;
}

// Confirma que ainda temos permissão de escrita, sem abrir diálogo.
async function temPermissao(h) {
  try {
    return (await h.queryPermission({ mode: 'readwrite' })) === 'granted';
  } catch (_) {
    return false;
  }
}

const MOTIVO_SEM_PASTA = 'Nenhuma pasta conectada. Escolha a pasta onde os dados ficam guardados.';

/* ---------- API pública ---------- */

export function suportado() {
  try {
    return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  } catch (_) {
    return false;
  }
}

export async function temPastaSalva() {
  try {
    return !!(await lerHandleSalvo());
  } catch (_) {
    return false;
  }
}

// Abre o seletor de pasta. Só pode ser chamado a partir de um clique.
export async function escolherPasta() {
  if (!suportado()) {
    return { ok: false, motivo: 'Este navegador não permite gravar numa pasta do computador. Use o Chrome ou o Edge.' };
  }
  let escolhida;
  try {
    escolhida = await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch (e) {
    if (nomeDoErro(e) === 'AbortError') {
      return { ok: false, motivo: 'Nenhuma pasta escolhida.' };
    }
    return { ok: false, motivo: motivoDe(e, 'Não foi possível abrir o seletor de pastas.') };
  }
  handle = escolhida;
  try {
    await gravarHandleSalvo(escolhida);
  } catch (_) {
    // A pasta funciona nesta sessão; só não será lembrada ao reabrir o app.
  }
  return { ok: true };
}

// Recupera a pasta guardada e confere a permissão.
// ATENÇÃO: requestPermission exige gesto do usuário, então quando a permissão
// estiver em 'prompt' esta função só funciona se chamada a partir de um clique.
export async function reconectar() {
  let salvo;
  try {
    salvo = await lerHandleSalvo();
  } catch (e) {
    return { ok: false, motivo: motivoDe(e, 'Não foi possível ler a pasta lembrada pelo navegador.') };
  }
  if (!salvo) return { ok: false, motivo: MOTIVO_SEM_PASTA };

  try {
    let estado = await salvo.queryPermission({ mode: 'readwrite' });
    if (estado === 'prompt') {
      estado = await salvo.requestPermission({ mode: 'readwrite' });
    }
    if (estado === 'granted') {
      handle = salvo;
      return { ok: true };
    }
    return {
      ok: false,
      motivo: 'O acesso à pasta foi negado. Você precisa reconectar a pasta e permitir o acesso quando o navegador perguntar.',
    };
  } catch (e) {
    return { ok: false, motivo: motivoDe(e, 'Não foi possível reconectar a pasta. Escolha a pasta de novo.') };
  }
}

export async function carregar() {
  if (!handle) return { ok: false, motivo: MOTIVO_SEM_PASTA };

  let texto;
  try {
    const fh = await arquivoOuNull(handle, NOME_ARQUIVO);
    if (!fh) return { ok: true, dados: estruturaVazia(), novo: true };
    texto = await (await fh.getFile()).text();
  } catch (e) {
    return { ok: false, motivo: motivoDe(e, 'Não foi possível ler o arquivo de dados.') };
  }

  // Arquivo existe mas está ilegível: nunca devolver vazio, para não
  // sobrescrever o histórico do usuário.
  let dados;
  try {
    dados = JSON.parse(texto);
  } catch (_) {
    return {
      ok: false,
      motivo: `O arquivo ${NOME_ARQUIVO} está corrompido e não pôde ser lido. Nada foi alterado. Restaure uma cópia da pasta "${NOME_PASTA_BACKUP}" ou chame quem cuida do sistema.`,
    };
  }
  const problema = problemaNosDados(dados);
  if (problema) {
    return {
      ok: false,
      motivo: `O arquivo ${NOME_ARQUIVO} existe, mas está incompleto (${problema}). Nada foi alterado. Restaure uma cópia da pasta "${NOME_PASTA_BACKUP}".`,
    };
  }
  return { ok: true, dados, novo: false };
}

export async function salvar(dados) {
  // a. validar antes de tocar no disco
  const problema = problemaNosDados(dados);
  if (problema) {
    return { ok: false, motivo: `Os dados não foram gravados porque estão inválidos: ${problema}.` };
  }
  if (!handle) return { ok: false, motivo: MOTIVO_SEM_PASTA };

  let texto;
  try {
    texto = JSON.stringify(dados, null, 2);
  } catch (e) {
    return { ok: false, motivo: motivoDe(e, 'Os dados não puderam ser convertidos para gravação.') };
  }

  if (!(await temPermissao(handle))) {
    return { ok: false, motivo: 'A permissão de acesso à pasta expirou. Reconecte a pasta para continuar salvando.' };
  }

  // b. backup diário do arquivo atual, antes de qualquer escrita
  let backup = null;
  try {
    const atual = await arquivoOuNull(handle, NOME_ARQUIVO);
    if (atual) {
      const nomeBackup = `interlog-dados-${dataLocalISO()}.json`;
      const subpasta = await handle.getDirectoryHandle(NOME_PASTA_BACKUP, { create: true });
      const jaTem = await arquivoOuNull(subpasta, nomeBackup);
      if (!jaTem) {
        const conteudoAtual = await (await atual.getFile()).text();
        await escreverTexto(subpasta, nomeBackup, conteudoAtual);
        backup = nomeBackup;
      }
    }
  } catch (e) {
    // Sem backup, não sobrescreve: dado antigo vale mais que dado novo perdido.
    return { ok: false, motivo: `Não foi possível fazer a cópia de segurança, então nada foi gravado. ${motivoDe(e, 'Verifique a pasta e tente de novo.')}` };
  }

  // c. só agora escreve o arquivo principal
  try {
    await escreverTexto(handle, NOME_ARQUIVO, texto);
  } catch (e) {
    return { ok: false, motivo: `Não foi possível gravar os dados. ${motivoDe(e, 'Tente de novo.')}` };
  }

  // d.
  return { ok: true, backup };
}

export async function esquecerPasta() {
  handle = null;
  try {
    await apagarHandleSalvo();
  } catch (_) {
    // Sem handle em memória o app já se comporta como desconectado.
  }
}

export function nomeDaPasta() {
  return handle ? handle.name : null;
}
