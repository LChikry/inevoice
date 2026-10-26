import { DexieAdapter, type StorageAdapter } from "@inevoice/storage";

export const storage: StorageAdapter = new DexieAdapter();
