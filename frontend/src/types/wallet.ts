export type WalletNetwork = {
  network: string;
  networkPassphrase: string;
};

export type WalletState = {
  isInstalled: boolean | null;
  isConnected: boolean;
  address: string | null;
  network: string | null;
  networkPassphrase: string | null;
  isTestnet: boolean;
  isConnecting: boolean;
  isDisconnecting: boolean;
  error: string | null;
};

export type WalletActions = {
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
  clearError: () => void;
};

export type WalletContextValue = WalletState & WalletActions;