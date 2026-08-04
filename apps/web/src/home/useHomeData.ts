import { useCallback, useEffect, useState } from "react";
import type { Client, Invoice } from "@invoice-maker/core";
import { storage } from "../data/storage";

export interface HomeData {
  clients: Client[];
  invoices: Invoice[];
  loading: boolean;
  refresh: () => Promise<void>;
}

export function useHomeData(): HomeData {
  const [clients, setClients] = useState<Client[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const [cs, is] = await Promise.all([storage.listClients(), storage.listInvoices()]);
    setClients(cs);
    setInvoices(is);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { clients, invoices, loading, refresh };
}
