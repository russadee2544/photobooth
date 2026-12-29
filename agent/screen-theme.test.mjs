import { describe, expect, it } from 'vitest';
import { dress } from './screen-theme.mjs';
const page = '<!DOCTYPE html><html lang="th"><head><style>a{}</style></head><body></body></html>';
describe('screen theme', () => {
  it('goes on last, on customer pages', () => { expect(dress(page, '/home.html', 'ioon')).toBe('<!DOCTYPE html><html lang="th" data-theme="ioon"><head><style>a{}</style><link rel="stylesheet" href="/themes/ioon/theme.css"></head><body></body></html>'); });
  it('no theme, an unknown name or a staff page: untouched', () => { for (const [p, n] of [['/home.html', ''], ['/home.html', undefined], ['/home.html', '../x'], ['/home.html', 'toString'], ['/admin.html', 'ioon']]) expect(dress(page, p, n)).toBe(page); });
});
