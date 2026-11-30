import type {
  CreateDepositInput,
  CreateWithdrawalInput,
  LedgerEntry,
  PaymentStubSession,
  PaymentTransaction,
} from '@tt/shared';
import { create } from 'zustand';
import { useAuthStore } from './auth.store';
import { requireEngineTransport } from './engine.store';
import { useTradingStore } from './trading.store';

interface WalletState {
  transactions: PaymentTransaction[];
  ledger: LedgerEntry[];
  loading: boolean;
  loadWallet: () => Promise<void>;
  createDeposit: (
    input: CreateDepositInput,
  ) => Promise<{ transaction: PaymentTransaction; session: PaymentStubSession }>;
  createWithdrawal: (input: CreateWithdrawalInput) => Promise<PaymentTransaction>;
  completePaymentStub: (
    sessionId: string,
    outcome: 'succeed' | 'fail' | 'cancel',
  ) => Promise<PaymentTransaction>;
  resetWallet: () => void;
}

export const useWalletStore = create<WalletState>((set, get) => ({
  transactions: [],
  ledger: [],
  loading: false,

  loadWallet: async () => {
    set({ loading: true });
    try {
      const transport = requireEngineTransport();
      const [transactions, ledger] = await Promise.all([
        transport.api.listTransactions({ limit: 200 }),
        transport.api.listLedger({ limit: 200 }),
      ]);
      set({ transactions, ledger, loading: false });
    } catch (err) {
      set({ loading: false });
      throw err;
    }
  },

  createDeposit: async (input) => {
    const transport = requireEngineTransport();
    const res = await transport.api.createDeposit(input);
    await get().loadWallet();
    return res;
  },

  createWithdrawal: async (input) => {
    const transport = requireEngineTransport();
    const tx = await transport.api.createWithdrawal(input);
    await Promise.all([get().loadWallet(), useAuthStore.getState().refreshMe(), useTradingStore.getState().loadTradingData()]);
    return tx;
  },

  completePaymentStub: async (sessionId, outcome) => {
    const transport = requireEngineTransport();
    const tx = await transport.api.completePaymentStubSession(sessionId, outcome);
    await Promise.all([get().loadWallet(), useAuthStore.getState().refreshMe(), useTradingStore.getState().loadTradingData()]);
    return tx;
  },

  resetWallet: () => {
    set({ transactions: [], ledger: [], loading: false });
  },
}));
