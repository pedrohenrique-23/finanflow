import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Investment, Transaction } from '../domain/types';

// ---------------------------------------------------------------------------
// Navegador e Supabase simulados: o cliente oficial roda de verdade, só a rede é falsa.
// ---------------------------------------------------------------------------

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  },
});

const USER = '11111111-1111-4111-8111-111111111111';
const URL_BASE = 'https://fake.supabase.co';
let maxRows = 1000;
let cloud: Record<string, Map<string, any>> = {};
let requests: { method: string; table: string; url: string }[] = [];
let isDown = false;
let missingTables: string[] = [];
let onRequest: (method: string, table: string) => void | Promise<void> = () => {};

const table = (name: string) => (cloud[name] ??= new Map());

globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  const method = (init.method || 'GET').toUpperCase();
  const name = url.pathname.split('/').pop()!;
  requests.push({ method, table: name, url: url.href });

  // Erro 500: o cliente não repete a requisição, ao contrário de queda de rede
  if (isDown) return new Response(JSON.stringify({ message: 'fora do ar' }), { status: 500 });

  if (missingTables.includes(name)) {
    return new Response(JSON.stringify({ code: 'PGRST205', message: 'not in the schema cache' }), { status: 404 });
  }

  if (method === 'GET') {
    let rows = [...table(name).values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    const total = rows.length;
    const after = url.searchParams.get('id');
    if (after?.startsWith('gt.')) rows = rows.filter((r) => r.id > after.slice(3));
    rows = structuredClone(rows.slice(0, Math.min(maxRows, Number(url.searchParams.get('limit') ?? Infinity))));
    await onRequest(method, name);
    return new Response(JSON.stringify(rows), {
      status: 200,
      headers: { 'content-type': 'application/json', 'content-range': `0-${rows.length}/${total}` },
    });
  }
  if (method === 'POST') {
    const body = JSON.parse(init.body);
    await onRequest(method, name);
    for (const row of Array.isArray(body) ? body : [body]) {
      const id = row.id ?? row.user_id;
      table(name).set(id, { ...table(name).get(id), ...row });
    }
    return new Response(null, { status: 201 });
  }
  if (method === 'DELETE') {
    const ids = url.searchParams.get('id')!.replace(/^in\.\(|\)$/g, '').split(',').map((s) => s.replace(/"/g, ''));
    await onRequest(method, name);
    ids.forEach((id) => table(name).delete(id));
    return new Response(null, { status: 204 });
  }
  throw new Error(`Requisição inesperada: ${method} ${url}`);
}) as typeof fetch;

store.set('finanflow_supabase_url', URL_BASE);
store.set('finanflow_supabase_anon_key', 'fake-key');
const { getSupabaseClient } = await import('./supabase');
const { DataRepository, flushPendingSync, hasPendingSync, removeLegacyStoredPasswords } = await import('./dataRepository');
const client = getSupabaseClient()!;
client.auth.getSession = (async () => ({
  data: { session: { user: { id: USER }, access_token: 'fake-token' } },
  error: null,
})) as any;
await client.auth.stopAutoRefresh();

const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id, user_id: USER, description: id, amount_cents: 100, type: 'expense', category_id: 'cat_exp_1',
  date: '2026-12-10', status: 'completed', payment_method: 'account', ...over,
});
const localTxs = (): Transaction[] => JSON.parse(store.get(`finanflow_data_${USER}_transactions`) || '[]');
const ids = (list: { id: string }[]) => list.map((t) => t.id).sort();
const cloudIds = () => [...table('transactions').keys()].sort();

beforeEach(async () => {
  await flushPendingSync(USER);
  for (const key of [...store.keys()]) if (key.includes(USER)) store.delete(key);
  store.set(`finanflow_cloud_merged_${USER}`, 'true');
  cloud = {};
  requests = [];
  maxRows = 1000;
  isDown = false;
  missingTables = [];
  onRequest = () => {};
});

const seedCloud = (count: number) => {
  for (let i = 0; i < count; i++) {
    const t = tx(`tx_${String(i).padStart(5, '0')}`);
    table('transactions').set(t.id, t);
  }
};

test('Carrega todos os lançamentos acima do limite de 1.000 linhas', async () => {
  seedCloud(2345);
  const data = await DataRepository.loadAll(USER);
  assert.equal(data.transactions.length, 2345);
  assert.equal(new Set(ids(data.transactions)).size, 2345);
});

test('Carrega tudo mesmo se o projeto tiver um limite menor, e não pede páginas à toa', async () => {
  seedCloud(250);
  maxRows = 100;
  assert.equal((await DataRepository.loadAll(USER)).transactions.length, 250);
  assert.equal(requests.filter((r) => r.table === 'transactions').length, 3);
  assert.equal(requests.filter((r) => r.table === 'credit_cards').length, 1);
});

test('Aba desatualizada não apaga o que outra aba criou, editou ou excluiu', async () => {
  const start = await DataRepository.saveTransaction(USER, tx('a'), []);
  const base = await DataRepository.saveTransaction(USER, tx('b'), start);

  // Aba 1 cria c, edita a e exclui b; a aba 2 ainda mostra a lista antiga
  let tab1 = await DataRepository.saveTransaction(USER, tx('c'), base);
  tab1 = await DataRepository.saveTransaction(USER, tx('a', { amount_cents: 999 }), tab1);
  tab1 = await DataRepository.deleteTransaction(USER, 'b', tab1);

  const tab2 = await DataRepository.saveTransaction(USER, tx('d'), base);
  assert.deepEqual(ids(tab2), ['a', 'c', 'd']);
  assert.equal(tab2.find((t) => t.id === 'a')!.amount_cents, 999);
  assert.deepEqual(ids(localTxs()), ['a', 'c', 'd']);

  assert.equal(await flushPendingSync(USER), true);
  assert.deepEqual(cloudIds(), ['a', 'c', 'd']);
  assert.equal(table('transactions').get('a').amount_cents, 999);
});

test('Edição feita durante o envio não se perde', async () => {
  let list: Transaction[] = [];
  let edited = false;
  onRequest = async (method, name) => {
    if (method === 'POST' && name === 'transactions' && !edited) {
      edited = true;
      list = await DataRepository.saveTransaction(USER, tx('a', { amount_cents: 200 }), list);
    }
  };
  list = await DataRepository.saveTransaction(USER, tx('a'), []);
  await flushPendingSync(USER);
  await flushPendingSync(USER);
  assert.equal(edited, true);
  assert.equal(table('transactions').get('a').amount_cents, 200);
  assert.equal(hasPendingSync(USER), false);
});

test('Lançamento criado durante o carregamento continua na tela', async () => {
  seedCloud(3);
  let created: Promise<unknown> | undefined;
  onRequest = async (method, name) => {
    if (method === 'GET' && name === 'transactions' && !created) {
      created = DataRepository.saveTransaction(USER, tx('novo'), []);
      await created;
      // o envio termina antes de a leitura antiga chegar
      await flushPendingSync(USER);
    }
  };
  const during = await DataRepository.loadAll(USER);
  assert.ok(ids(during.transactions).includes('novo'));
  const after = await DataRepository.loadAll(USER);
  assert.equal(after.transactions.length, 4);
});

test('Supabase fora do ar mantém a alteração na fila e no aparelho', async () => {
  isDown = true;
  await DataRepository.saveTransaction(USER, tx('a'), []);
  assert.equal(await flushPendingSync(USER), false);
  assert.deepEqual(ids((await DataRepository.loadAll(USER)).transactions), ['a']);

  isDown = false;
  assert.equal(await flushPendingSync(USER), true);
  assert.deepEqual(cloudIds(), ['a']);
});

test('Exclusões em massa são enviadas em lotes', async () => {
  seedCloud(250);
  const { transactions } = await DataRepository.loadAll(USER);
  const { saveLocalEntity } = await import('./dataRepository');
  saveLocalEntity(USER, 'transactions', [], transactions);
  assert.equal(await flushPendingSync(USER), true);
  assert.equal(cloudIds().length, 0);
  assert.equal(requests.filter((r) => r.method === 'DELETE').length, 3);
});

const investment = (id: string): Investment => ({
  id, user_id: USER, name: id, invested_amount_cents: 1000, current_value_cents: 1000, is_archived: false,
} as Investment);

test('Investimentos: aba desatualizada não apaga o ativo criado em outra', async () => {
  await DataRepository.saveInvestment(USER, investment('a'), []);
  const tab2 = await DataRepository.saveInvestment(USER, investment('b'), []);
  assert.deepEqual(ids(tab2), ['a', 'b']);
  assert.equal(await flushPendingSync(USER), true);
  assert.deepEqual([...table('investments').keys()].sort(), ['a', 'b']);
});

test('Sem as tabelas de investimentos, o resto sincroniza e os ativos ficam no aparelho', async () => {
  missingTables = ['investments', 'investment_movements'];
  seedCloud(2);
  await DataRepository.saveInvestment(USER, investment('a'), []);
  const data = await DataRepository.loadAll(USER);
  assert.equal(data.transactions.length, 2);
  assert.deepEqual(ids(data.investments), ['a']);
});

test('Importação em lote não apaga lançamento feito em outra aba', async () => {
  await DataRepository.saveTransaction(USER, tx('a'), []);
  const imported = await DataRepository.saveTransactionsBatch(USER, [tx('b'), tx('c')], []);
  assert.deepEqual(ids(imported), ['a', 'b', 'c']);
});

test('Aparelho novo não envia dados locais quando a nuvem já tem dados', async () => {
  store.delete(`finanflow_cloud_merged_${USER}`);
  store.set(`finanflow_data_${USER}_transactions`, JSON.stringify([tx('antigo')]));
  seedCloud(2);
  const data = await DataRepository.loadAll(USER);
  assert.equal(data.transactions.length, 2);
  assert.equal(cloudIds().includes('antigo'), false);
});

test('Senhas salvas por versões antigas são removidas do navegador', () => {
  store.set('finanflow_registered_accounts', JSON.stringify({ 'a@b.c': { id: 'x', displayName: 'A', password: 'segredo' } }));
  removeLegacyStoredPasswords();
  assert.deepEqual(JSON.parse(store.get('finanflow_registered_accounts')!), { 'a@b.c': { id: 'x', displayName: 'A' } });
});
