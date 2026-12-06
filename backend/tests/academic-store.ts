import type { AcademicStore, AcademicTransaction, StoredRecord, StoreQuery } from '../src/repositories/academic-store.js';

// Transactional test double; explicitly rejects reads after writes like Firestore.
export class MemoryAcademicStore implements AcademicStore {
  records = new Map<string, Record<string, unknown>>();
  private pending: Promise<unknown> = Promise.resolve();
  private read(records: Map<string, Record<string, unknown>>, path: string): StoredRecord | null {
    const data = records.get(path);
    return data ? { id: path.split('/').at(-1) ?? '', data: structuredClone(data) } : null;
  }
  private select(records: Map<string, Record<string, unknown>>, input: StoreQuery): StoredRecord[] {
    return [...records.keys()].filter(path => path.startsWith(`${input.collection}/`)).sort()
      .map(path => this.read(records, path)).filter((row): row is StoredRecord => row !== null)
      .filter(row => input.filters.every(filter => {
        const value = row.data[filter.field];
        if (filter.op === 'array-contains') return Array.isArray(value) && value.includes(filter.value);
        if (filter.op === '>=') return typeof value === 'string' && value >= filter.value;
        if (filter.op === '<=') return typeof value === 'string' && value <= filter.value;
        return value === filter.value;
      })).sort((a, b) => {
        if (!input.order) return a.id.localeCompare(b.id);
        const comparison = String(a.data[input.order.field]).localeCompare(String(b.data[input.order.field])) || a.id.localeCompare(b.id);
        return input.order.direction === 'desc' ? -comparison : comparison;
      }).filter(row => {
        if (!input.after) return true;
        if (!input.order || !input.afterValue) return row.id > input.after;
        const comparison = String(row.data[input.order.field]).localeCompare(input.afterValue) || row.id.localeCompare(input.after);
        return input.order.direction === 'desc' ? comparison < 0 : comparison > 0;
      }).slice(0, input.limit);
  }
  async get(path: string) { return this.read(this.records, path); }
  async query(input: StoreQuery) { return this.select(this.records, input); }
  async count(input: Omit<StoreQuery, 'limit' | 'after'>) { return this.select(this.records, { ...input, limit: Number.MAX_SAFE_INTEGER }).length; }
  transaction<T>(work: (transaction: AcademicTransaction) => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      const draft = structuredClone(this.records);
      let writing = false;
      const checkRead = () => { if (writing) throw new Error('Firestore requires all reads before writes'); };
      const value = await work({
        get: async path => { checkRead(); return this.read(draft, path); },
        query: async input => { checkRead(); return this.select(draft, input); },
        set: (path, data) => { writing = true; draft.set(path, structuredClone(data)); },
        delete: path => { writing = true; draft.delete(path); },
        create: (path, data) => { writing = true; if (draft.has(path)) throw new Error('Duplicate document'); draft.set(path, structuredClone(data)); },
      });
      this.records = draft;
      return value;
    });
    this.pending = result.catch(() => {});
    return result;
  }
}
