import { FieldPath, type Firestore, type Query, type Transaction } from 'firebase-admin/firestore';

export interface StoredRecord { id: string; data: Record<string, unknown> }
export interface StoreFilter { field: string; op: '==' | 'array-contains' | '>=' | '<='; value: string }
export interface StoreQuery { collection: string; filters: readonly StoreFilter[]; limit: number; after?: string; order?: { field: string; direction: 'asc' | 'desc' }; afterValue?: string }
export interface AcademicReader {
  get(path: string): Promise<StoredRecord | null>;
  query(input: StoreQuery): Promise<StoredRecord[]>;
}
export interface AcademicTransaction extends AcademicReader {
  delete(path: string): void;
  create(path: string, data: Record<string, unknown>): void;
  set(path: string, data: Record<string, unknown>): void;
}
export interface AcademicStore extends AcademicReader {
  count(input: Omit<StoreQuery, 'limit' | 'after'>): Promise<number>;
  transaction<T>(work: (transaction: AcademicTransaction) => Promise<T>): Promise<T>;
}
// Small IO boundary: authorization and domain validation live in the repository.
export class FirestoreAcademicStore implements AcademicStore {
  constructor(private db: Firestore) {}
  private selection(input: StoreQuery): Query {
    if (input.limit < 1 || input.limit > 1001) throw new Error('Unbounded academic query prohibited');
    let query: Query = this.db.collection(input.collection);
    for (const filter of input.filters) query = query.where(filter.field, filter.op, filter.value);
    if (input.order) {
      query = query.orderBy(input.order.field, input.order.direction).orderBy(FieldPath.documentId(), input.order.direction).limit(input.limit);
      return input.after && input.afterValue ? query.startAfter(input.afterValue, input.after) : query;
    }
    query = query.orderBy(FieldPath.documentId()).limit(input.limit);
    return input.after ? query.startAfter(input.after) : query;
  }
  private reader(transaction?: Transaction): AcademicReader {
    return {
      get: async path => {
        const ref = this.db.doc(path);
        const snapshot = transaction ? await transaction.get(ref) : await ref.get();
        const data: Record<string, unknown> | undefined = snapshot.data();
        return data ? { id: snapshot.id, data } : null;
      },
      query: async input => {
        const query = this.selection(input);
        const snapshot = transaction ? await transaction.get(query) : await query.get();
        return snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() }));
      },
    };
  }
  get(path: string) { return this.reader().get(path); }
  query(input: StoreQuery) { return this.reader().query(input); }
  async count(input: Omit<StoreQuery, 'limit' | 'after'>) {
    let query: Query = this.db.collection(input.collection);
    for (const filter of input.filters) query = query.where(filter.field, filter.op, filter.value);
    return (await query.count().get()).data().count;
  }
  transaction<T>(work: (transaction: AcademicTransaction) => Promise<T>) {
    return this.db.runTransaction(transaction => work({
      ...this.reader(transaction),
      delete: path => { transaction.delete(this.db.doc(path)); },
      create: (path, data) => { transaction.create(this.db.doc(path), data); },
      set: (path, data) => { transaction.set(this.db.doc(path), data); },
    }));
  }
}
