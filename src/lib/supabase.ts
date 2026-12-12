import { createClient } from "@supabase/supabase-js";

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!SUPABASE_URL || !KEY) {
  // Shown on screen by main.tsx; the keys go in .env (see .env.example), never in the code.
  console.error("VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are missing.");
}

export const supabase = createClient(SUPABASE_URL || "http://missing.invalid", KEY || "missing", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
