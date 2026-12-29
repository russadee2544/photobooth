// The look of the customer pages, chosen per booth in admin. '' = the booth's own look. A theme is one stylesheet laid over the pages.
export const SCREEN_THEMES = { '': 'หน้าตาเดิมของตู้', ioon: 'ณ บ้านใหม่ ไออุ่น (มะกอก ทอง ครีม)' };
const STAFF = /^\/(admin|dashboard|template-editor)\.html$/;      // staff pages stay as they are
export const screenTheme = (name) => (Object.hasOwn(SCREEN_THEMES, String(name || '')) ? String(name || '') : '');
export function dress(html, pathname, name) {
  const theme = screenTheme(name);
  if (!theme || STAFF.test(pathname)) return html;
  return html.replace(/<html([^>]*)>/i, `<html$1 data-theme="${theme}">`).replace(/<\/head>/i, () => `<link rel="stylesheet" href="/themes/${theme}/theme.css"></head>`);
}
