import { HttpError, isRecord } from './http.ts';

const prefix = 'joulutori-gift:v1:';
export const isReceiptId = (id: unknown): id is string =>
  typeof id === 'string' && id.length === 36 && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
export const receiptText = (id: string) => prefix + id;

export function decodeReceipt(text: string): string | null {
  const id = text.slice(prefix.length);
  return text.startsWith(prefix) && isReceiptId(id) ? id : null;
}

interface GiftStock {
  day: string;
  remaining: number;
  reserved: number;
  redeemedToday: number;
  redeemedEvent: number;
}

function isGiftStock(value: unknown): value is GiftStock {
  return isRecord(value) && typeof value.day === 'string'
    && [value.remaining, value.reserved, value.redeemedToday, value.redeemedEvent]
      .every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0);
}

type GiftResult = { stock: GiftStock } & ({ status: 'invalid' } | {
  status: 'ready' | 'redeemed' | 'already-redeemed';
  name: string;
  day: string;
});

export async function inspectGift(receipt: string, staff: string, redeem: boolean): Promise<GiftResult> {
  const response = await fetch('/api/trail/gift-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + staff },
    body: JSON.stringify({ receipt, redeem }),
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
  });
  const result: unknown = await response.json();
  if (!response.ok) throw new HttpError(response.status, isRecord(result) && typeof result.error === 'string'
    ? result.error : 'Gift service is unavailable.');
  if (isRecord(result) && isGiftStock(result.stock)) {
    if (result.status === 'invalid') return { status: 'invalid', stock: result.stock };
    if ((result.status === 'ready' || result.status === 'redeemed' || result.status === 'already-redeemed')
        && typeof result.name === 'string' && typeof result.day === 'string') {
      return { status: result.status, name: result.name, day: result.day, stock: result.stock };
    }
  }
  throw new Error('Unrecognized gift response.');
}
