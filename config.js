/* ApexOS Phase 2 configuration — fill these three values after the
   Supabase project and Cloudflare Worker exist (see README "Phase 2").

   SUPABASE_PUBLISHABLE_KEY is public-safe by design (row-level security
   protects the data). NEVER put a service-role/secret key, database
   password, or LLM API key in this file — those live only in Cloudflare
   Worker secrets.

   Leave all three empty to run Phase 1 (local PIN + local engine). */
window.APEX_CONFIG = {
  SUPABASE_URL: "https://ofqjocexqezmygicxazd.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_Hw66_HsGu0qPT_NRLvg3sg_Y9A6Kiy8",
  BACKEND_URL: "https://apexos-api.mahadiksiddheshbmx.workers.dev"
};
