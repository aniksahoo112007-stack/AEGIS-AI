// Test-only Firestore-shaped store. It cannot connect to Firebase or authorize a real user.
type RecordData = Record<string, unknown>;
interface Reference { path: string; id: string; get(): Promise<Snapshot> }
interface Snapshot { id: string; ref: Reference; exists: boolean; data(): RecordData | undefined }
interface Filter { field: string; operator: string; value: unknown }
export class MemoryFirestore {
  records = new Map<string, RecordData>();
  private sequence = 0;
  collection(name: string) { return new MemoryQuery(this, name); }
  doc(path: string): Reference { const ref: Reference = { path, id: path.split('/').at(-1)!, get: async () => this.snapshot(ref) }; return ref; }
  nextId() { return `test-audit-${++this.sequence}`; }
  snapshot(ref: Reference): Snapshot { const value = this.records.get(ref.path); return { id: ref.id, ref, exists: value !== undefined, data: () => value === undefined ? undefined : structuredClone(value) }; }
  async getAll(...refs: Reference[]) { return refs.map(ref => this.snapshot(ref)); }
  async runTransaction<T>(work: (tx: {
    get(ref: Reference): Promise<ReturnType<MemoryFirestore['snapshot']>>;
    set(ref: Reference, data: RecordData): void;
    create(ref: Reference, data: RecordData): void;
  }) => Promise<T>): Promise<T> {
    const pending = new Map<string, RecordData>();
    const result = await work({
      get: async ref => this.snapshot(ref),
      set: (ref, data) => { pending.set(ref.path, structuredClone(data)); },
      create: (ref, data) => { if (this.records.has(ref.path) || pending.has(ref.path)) throw new Error('Already exists'); pending.set(ref.path, structuredClone(data)); },
    });
    pending.forEach((data, key) => this.records.set(key, data));
    return result;
  }
}
class MemoryQuery {
  constructor(private store: MemoryFirestore, private collectionName: string, private filters: Filter[] = [], private maximum = Infinity) {}
  doc(id = this.store.nextId()) { return this.store.doc(`${this.collectionName}/${id}`); }
  where(field: string, operator: string, value: unknown) { return new MemoryQuery(this.store, this.collectionName, [...this.filters, { field, operator, value }], this.maximum); }
  limit(maximum: number) { return new MemoryQuery(this.store, this.collectionName, this.filters, maximum); }
  async get() {
    const docs = [...this.store.records.entries()].filter(([path, data]) => path.split('/')[0] === this.collectionName && this.filters.every(filter => {
      const actual = data[filter.field];
      return filter.operator === 'array-contains' ? Array.isArray(actual) && actual.includes(filter.value) : actual === filter.value;
    })).slice(0, this.maximum).map(([path]) => this.store.snapshot(this.store.doc(path)));
    return { docs, size: docs.length };
  }
}
