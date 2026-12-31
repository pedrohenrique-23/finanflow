import type { SupabaseClient } from '@supabase/supabase-js';

export type Row = Record<string, any> & { id: string };

/** O Supabase devolve no máximo 1.000 linhas por consulta (configuração padrão). */
const PAGE_SIZE = 1000;

/**
 * Reads every row of the user in a table, page by page. Pages continue from the last id read, so
 * rows added or removed meanwhile do not shift the next page. It only stops on an empty page,
 * which also covers projects configured with a smaller row limit.
 */
export async function fetchAllRows(supabase: SupabaseClient, table: string, userId: string): Promise<Row[]> {
  const rows: Row[] = [];
  let total = Infinity;

  while (rows.length < total) {
    const isFirstPage = rows.length === 0;
    let query = supabase
      .from(table)
      .select('*', isFirstPage ? { count: 'exact' } : undefined)
      .eq('user_id', userId)
      .order('id')
      .limit(PAGE_SIZE);
    if (!isFirstPage) query = query.gt('id', rows[rows.length - 1].id);

    const { data, error, count } = await query;
    if (error) throw error;
    if (isFirstPage && count !== null) total = count;
    if (!data || data.length === 0) break;
    rows.push(...(data as Row[]));
  }

  return rows;
}

/**
 * Applies the difference between `previous` and `next` on top of `current` (what is stored now,
 * possibly changed by another tab). Only rows this change really touched are reported.
 */
export function mergeEntityChange<T extends { id: string }>(
  current: T[],
  previous: T[],
  next: T[]
): { merged: T[]; changed: string[]; removed: string[] } {
  const currentById = new Map(current.map((item) => [item.id, item]));
  const previousById = new Map(previous.map((item) => [item.id, item]));
  const nextIds = new Set(next.map((item) => item.id));

  const removed = previous.filter((item) => !nextIds.has(item.id)).map((item) => item.id);
  const removedIds = new Set(removed);
  const changed: string[] = [];
  const merged: T[] = [];

  for (const item of next) {
    const before = previousById.get(item.id);
    if (!before || (before !== item && JSON.stringify(before) !== JSON.stringify(item))) {
      changed.push(item.id);
      merged.push(item);
    } else if (currentById.has(item.id)) {
      merged.push(currentById.get(item.id)!); // pode ter sido editado em outra aba
    } // ausente em current: foi excluído em outra aba
  }
  for (const item of current) {
    if (!nextIds.has(item.id) && !removedIds.has(item.id)) merged.push(item); // criado em outra aba
  }

  return { merged, changed, removed };
}
