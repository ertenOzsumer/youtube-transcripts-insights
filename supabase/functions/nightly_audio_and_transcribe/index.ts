// supabase/functions/nightly_audio_and_transcribe/index.ts
// Nightly job: for pending videos, fetch audio via worker, upload to Storage, and start AssemblyAI job.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const WORKER = Deno.env.get("WORKER_FETCH_AUDIO_URL")!;
const BUCKET = Deno.env.get("PUBLIC_STORAGE_BUCKET")!;
const SIGNED_TTL = Number(Deno.env.get("SIGNED_URL_TTL_SECONDS") || "3600");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ASSEMBLYAI_API_KEY = Deno.env.get("ASSEMBLYAI_API_KEY")!;
const WEBHOOK_SECRET = Deno.env.get("WEBHOOK_SECRET")!;

serve(async () => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // 1) Select pending videos
  const { data: vids, error: vErr } = await supabase
    .from("videos")
    .select("*")
    .in("status", ["new", "queued"])
    .order("created_at", { ascending: true })
    .limit(20);

  if (vErr) {
    console.error(vErr);
    return new Response("error selecting videos", { status: 500 });
  }
  if (!vids?.length) return new Response("no pending videos", { status: 200 });

  for (const v of vids) {
    try {
      // Ensure a transcription row exists (idempotent)
      await supabase.from("transcriptions").upsert(
        { video_id: v.id, status: "queued" },
        { onConflict: "video_id" }
      );

      // 2) Call worker to download audio and upload to Storage
      const res = await fetch(WORKER, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          youtube_id: v.youtube_id,
          watch_url: v.watch_url,
          supabaseUrl: SUPABASE_URL,
          supabaseKey: SUPABASE_SERVICE_ROLE_KEY,
          bucket: BUCKET
        })
      });
      if (!res.ok) throw new Error(`worker failed: ${await res.text()}`);
      const { audio_path } = await res.json();

      // 3) Create a signed URL for AssemblyAI to fetch
      const { data: signed, error: sErr } = await supabase
        .storage
        .from(BUCKET)
        .createSignedUrl(audio_path, SIGNED_TTL);
      if (sErr) throw sErr;

      // 4) Start AssemblyAI transcription job
      const webhookUrl = `${SUPABASE_URL.replace(".co", ".co/functions/v1")}/assemblyai_webhook?token=${WEBHOOK_SECRET}`;

      const aai = await fetch("https://api.assemblyai.com/v2/transcript", {
        method: "POST",
        headers: {
          "authorization": ASSEMBLYAI_API_KEY,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          audio_url: signed.signedUrl,
          speaker_labels: false,
          webhook_url: webhookUrl
        })
      });
      if (!aai.ok) throw new Error(`AAI start failed: ${await aai.text()}`);
      const { id: assemblyai_id } = await aai.json();

      // 5) Update state
      await supabase.from("transcriptions")
        .update({
          assemblyai_id,
          audio_path,
          audio_signed_url: signed.signedUrl,
          status: "processing",
          updated_at: new Date().toISOString()
        })
        .eq("video_id", v.id);

      await supabase.from("videos").update({ status: "processing" }).eq("id", v.id);
    } catch (e) {
      const msg = String(e?.message || e);
      console.error("video failed", v.youtube_id, msg);
      await supabase.from("videos").update({ status: "failed", last_error: msg }).eq("id", v.id);
      await supabase.from("transcriptions").update({ status: "failed", error: msg }).eq("video_id", v.id);
    }
  }

  return new Response("queued", { status: 200 });
});
