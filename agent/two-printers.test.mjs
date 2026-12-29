import { describe, expect, it } from 'vitest';
import { receiptPrinter, samePrinter } from './two-printers.mjs';
const both = { printerName: 'POS-80', postcard: { enabled: true, printerName: 'Brother MFC-J2340DW' } };
describe('two printers', () => {
  it('receipts use the receipt printer', () => { expect(receiptPrinter(both)).toBe('POS-80'); expect(receiptPrinter(both, 'XP-58C')).toBe('XP-58C'); });
  it('a page asking for the inkjet still gets the receipt printer', () => { expect(receiptPrinter(both, 'Brother MFC-J2340DW')).toBe('POS-80'); expect(receiptPrinter(both, 'Brother MFC-J2340DW Printer')).toBe('POS-80'); });
  it('never falls back to the Windows default while postcards are on', () => {
    for (const printerName of ['', 'Brother MFC-J2340DW Printer']) { let e; try { receiptPrinter({ ...both, printerName }); } catch (x) { e = x; } expect(e).toMatchObject({ message: 'receipt_printer_required', notPrinted: true }); }
  });
  it('postcards off: as before', () => { expect(receiptPrinter({ printerName: '' })).toBe(''); expect(receiptPrinter({ ...both, postcard: { ...both.postcard, enabled: false } }, 'Brother MFC-J2340DW')).toBe('Brother MFC-J2340DW'); });
  it('same machine under two names', () => { expect(samePrinter('Brother X Printer', 'brother x')).toBe(true); expect(samePrinter('XP-58C', 'XP-58')).toBe(false); expect(samePrinter('', '')).toBe(false); });
});
