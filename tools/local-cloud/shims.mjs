// The small part of supabase-js the functions use: database functions and file storage, answered by cloud.mjs.
const backend = () => globalThis.__localCloud;
export const createClient = () => ({
  rpc: (name, args) => backend().rpc(name, args),
  storage: { from: (bucket) => backend().bucket(bucket) },
});
export const withSupabase = (_options, handler) => (request) => handler(request, { supabaseAdmin: createClient() });
