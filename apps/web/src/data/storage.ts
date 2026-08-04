import { DexieAdapter, type StorageAdapter } from "@invoice-maker/storage";

export const storage: StorageAdapter = new DexieAdapter();
