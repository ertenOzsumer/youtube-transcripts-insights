// supabase/functions/assemblyai_webhook/index.ts
// Webhook endpoint for AssemblyAI. Verifies a shared token and writes transcript rows.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WEBHOOK_SECRET = Deno.env.get("WEBHOOK_SECRET")!;

serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const url = new URL(req.url);
  const token = url.searchParams.get("token");
  if (token !== WEBHOOK_SECRET) return new Response("Forbidden", { status: 403 });

  const payload = await req.json();
  const { id: assemblyai_id, status, text, language_code, error } = payload;

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const { data: tr, error: findErr } = await supabase
    .from("transcriptions")
    .select("id, video_id")
    .eq("assemblyai_id", assemblyai_id)
    .single();

  if (findErr || !tr) {
    console.error("unknown job", assemblyai_id, findErr);
    return new Response("unknown job", { status: 404 });
  }

  if (status === "completed") {
    await supabase.from("transcriptions").update({
      text,
      status: "completed",
      language: language_code,
      updated_at: new Date().toISOString()
    }).eq("id", tr.id);

    await supabase.from("videos").update({ status: "transcribed" }).eq("id", tr.video_id);
  } else if (status === "error") {
    await supabase.from("transcriptions").update({
      status: "failed",
      error: error || "assemblyai error",
      updated_at: new Date().toISOString()
    }).eq("id", tr.id);
    await supabase.from("videos").update({ status: "failed", last_error: error || "assemblyai error" }).eq("id", tr.video_id);
  }

  return new Response("ok", { status: 200 });
});
