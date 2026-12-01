// Banco local do navegador, compartilhado por dois módulos: o store.js guarda
// o acesso à pasta e o captura.js guarda os lançamentos feitos no aparelho.
//
// Os dois precisam abrir na MESMA versão e criar as MESMAS lojas. Versões
// diferentes fazem um derrubar o outro, e foi o que já aconteceu uma vez.

export const BD_NOME = 'interlog';
export const BD_VERSAO = 3;
export const LOJA_HANDLES = 'handles';
export const LOJA_CAPTURA = 'captura';

/**
 * Executa a criação e a migração das lojas. Chamado dentro de onupgradeneeded,
 * por quem quer que tenha aberto o banco primeiro.
 *
 * A migração da versão 2 para a 3 troca a chave da loja de captura. Apagar e
 * recriar seria mais simples e perderia os lançamentos ainda não transferidos
 * de quem já usou a versão anterior. São justamente os lançamentos que ninguém
 * mais tem em lugar nenhum.
 */
export function prepararBanco(db, tx) {
  if (!db.objectStoreNames.contains(LOJA_HANDLES)) db.createObjectStore(LOJA_HANDLES);

  if (!db.objectStoreNames.contains(LOJA_CAPTURA)) {
    db.createObjectStore(LOJA_CAPTURA, { keyPath: 'chave' });
    return;
  }

  const antiga = tx ? tx.objectStore(LOJA_CAPTURA) : null;
  if (!antiga || antiga.keyPath === 'chave') return;

  const pedido = antiga.getAll();
  pedido.onsuccess = function () {
    const velhos = pedido.result || [];
    db.deleteObjectStore(LOJA_CAPTURA);
    const nova = db.createObjectStore(LOJA_CAPTURA, { keyPath: 'chave' });
    velhos.forEach(function (r) {
      if (!r || !r.id) return;
      const tipo = r.tipo === 'fechamento' ? 'fechamento' : 'entrega';
      nova.put({
        chave: tipo + ':' + r.id,
        id: r.id,
        tipo: tipo,
        dado: r.dado,
        criadoEm: r.criadoEm || new Date().toISOString()
      });
    });
  };
}
