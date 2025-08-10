// supabase/functions/weekly_cleanup/index.ts
// Weekly job: remove stale audio files after transcripts are completed.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKET = Deno.env.get("PUBLIC_STORAGE_BUCKET")!;
const DAYS = Number(Deno.env.get("CLEANUP_AFTER_DAYS") || "7");

serve(async () => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const cutoff = new Date(Date.now() - DAYS*24*60*60*1000);

  const { data: trs } = await supabase
    .from("transcriptions")
    .select("id, audio_path, created_at, status")
    .eq("status","completed");

  for (const t of trs || []) {
    if (!t.audio_path) continue;
    if (new Date(t.created_at) > cutoff) continue;
    await supabase.storage.from(BUCKET).remove([t.audio_path]);
  }

  return new Response("cleanup ok", { status: 200 });
});
