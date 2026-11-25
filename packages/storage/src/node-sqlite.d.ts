// The part of Node's `node:sqlite` the SQLite adapter uses. Declared here
// because this package has no Node types, on purpose: everything else in it
// runs in a browser too, and Node's globals must not type-check there.
declare module "node:sqlite" {
  type SQLValue = null | number | bigint | string | Uint8Array;
  export interface StatementSync {
    run(...params: SQLValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    get(...params: SQLValue[]): Record<string, SQLValue> | undefined;
    all(...params: SQLValue[]): Array<Record<string, SQLValue>>;
  }
  export class DatabaseSync {
    constructor(path: string);
    readonly isTransaction: boolean;
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
