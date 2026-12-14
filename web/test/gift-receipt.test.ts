import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeReceipt, receiptText } from '../src/services/gift-receipt.ts';

test('gift receipts round-trip and cannot be mistaken for checkpoint or URL codes', () => {
  const id = 'a6454abd-7a41-4213-a269-fab568a0693d';
  assert.equal(decodeReceipt(receiptText(id)), id);
  assert.equal(decodeReceipt('https://localhost/?scan=stall-4'), null);
  assert.equal(decodeReceipt('joulutori:stall-4'), null);
  assert.equal(decodeReceipt(receiptText(id + '\n')), null);
  assert.equal(decodeReceipt(receiptText('ABC1234567')), null);
});
