// Pretend Stripe for local tests: makes a QR text, moves no money.
import { randomUUID } from 'node:crypto';
export default class Stripe {
  paymentIntents = {
    create: async () => ({ id: `pi_${randomUUID()}`, next_action: { promptpay_display_qr_code: { data: 'PRETEND-NOT-A-REAL-PAYMENT', image_url_png: '', image_url_svg: '' } } }),
    cancel: async () => ({}),
  };
}
