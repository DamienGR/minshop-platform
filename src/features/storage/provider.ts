/**
 * Object storage port (ports-and-adapters), mirroring PaymentProvider. App code
 * stores/serves by key and never imports R2 directly — swapping to S3/another
 * bucket is one new adapter.
 */

export interface StoredObject {
  body: ReadableStream;
  contentType: string;
}

export interface StorageProvider {
  put(
    key: string,
    data: ArrayBuffer,
    contentType: string,
    options?: { cacheControl?: string },
  ): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
  /**
   * One page of the keys under a prefix, in key order, and the cursor of the
   * next page (null on the last). Only the invoices' archive lists a bucket
   * (features/invoices/floors.ts): every other reader goes by a key a row
   * holds (invariant 10).
   */
  list(prefix: string, cursor?: string | null): Promise<{ keys: string[]; cursor: string | null }>;
}
