// Two printers on one booth: receipts go to the receipt printer, postcards to the inkjet, never the other way round.
// Two Windows entries can be one machine ("Brother X" by USB and "Brother X Printer" by Wi-Fi), so names are compared loosely.
const clean = (name) => String(name || '').trim().toLowerCase();
export function samePrinter(a, b) {
  const x = clean(a), y = clean(b);
  return !!x && !!y && (x === y || x.startsWith(y + ' ') || y.startsWith(x + ' '));
}

// The printer for a receipt. Postcards off: as always (page's choice, then the saved one, then the Windows default = '').
// Postcards on: Windows may make the inkjet its default at any time, so a receipt needs a named printer that is not the inkjet's.
export function receiptPrinter(config, requested = '') {
  const names = [requested, config.printerName].map((n) => String(n || '').trim().slice(0, 200)).filter(Boolean);
  if (config.postcard?.enabled !== true) return names[0] || '';
  const name = names.find((n) => !samePrinter(n, config.postcard.printerName));
  if (name) return name;
  throw Object.assign(new Error('receipt_printer_required'), { notPrinted: true });      // nothing was sent: the customer keeps the print
}
