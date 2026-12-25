import { afterEach, describe, expect, it, vi } from 'vitest';
import { printTicket } from './index';
import type { PrintSettings } from '../print-settings';

const settings = { printerName: 'POS-80', ticketWidthMm: 80 } as PrintSettings;

const stubWindow = (nativeResult: { ok: boolean; error?: string }) => {
  const popup = {
    document: { write: vi.fn(), close: vi.fn() },
    addEventListener: vi.fn(),
    close: vi.fn(),
    closed: false,
  };
  const open = vi.fn().mockReturnValue(popup);
  vi.stubGlobal('window', {
    electronAPI: { printTicket: vi.fn().mockResolvedValue(nativeResult) },
    open,
  });
  return open;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('printTicket', () => {
  it('reports why the configured printer failed when it falls back to the browser', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const open = stubWindow({ ok: false, error: 'Printer offline' });

    const result = await printTicket('<html></html>', settings);

    expect(open).toHaveBeenCalledOnce();
    expect(result.nativeError).toBe('Printer offline');
  });

  it('does not open the browser print window when the printer works', async () => {
    const open = stubWindow({ ok: true });

    const result = await printTicket('<html></html>', settings);

    expect(open).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.nativeError).toBeUndefined();
  });
});
