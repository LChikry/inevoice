/**
 * Cache keys. Internal to the data module — nothing outside `data/` names one.
 */
export const keys = {
  invoices: () => ["invoices"] as const,
  invoice: (id: string) => ["invoice", id] as const,
  annexBytes: (invoiceId: string) => ["annexBytes", invoiceId] as const,
  clients: () => ["clients"] as const,
  profile: () => ["profile"] as const,
  templates: () => ["templates"] as const,
};
