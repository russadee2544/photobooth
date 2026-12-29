// Lets Node run the real edge functions: their three imports are answered by shims.mjs.
const SHIMS = { '@supabase/supabase-js': 'shims.mjs', '@supabase/server': 'shims.mjs', stripe: 'stripe.mjs', '@supabase/functions-js/edge-runtime.d.ts': 'empty.mjs' };
export async function resolve(specifier, context, next) {
  if (SHIMS[specifier] && context.parentURL?.includes('/supabase/functions/')) return { url: new URL(SHIMS[specifier], import.meta.url).href, shortCircuit: true, format: 'module' };
  return next(specifier, context);
}
