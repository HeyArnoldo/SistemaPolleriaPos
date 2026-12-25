export type PrintResult = {
  success: boolean;
  error?: string;
  debugInfo?: string;
  /** Why the configured printer failed, when the browser print was used instead. */
  nativeError?: string;
};

export type PrintOptions = {
  printerName?: string;
  silent?: boolean;
  ticketWidthMm: number;
  heightOffsetMm?: number;
  debugMode?: boolean;
};
