// supabase/functions/nightly_generate_insights/index.ts
// Nightly job: generate exactly 5 insights for completed transcripts using OpenAI.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import OpenAI from "https://esm.sh/openai@4.56.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY")!;

const MAX_CHARS = 12000;

function chunkText(s: string, size = MAX_CHARS): string[] {
  const chunks:string[] = [];
  for (let i=0;i<s.length;i+=size) chunks.push(s.slice(i, i+size));
  return chunks;
}

const mapPrompt = (text: string) => `You are extracting candidate insights from a YouTube transcript chunk.
Return JSON with an array "candidates", each { insight: string, evidence: string }.
Focus on non-obvious, actionable points. Max 5.
Transcript chunk:
<TRANSCRIPT>
${text}
</TRANSCRIPT>`;

const reducePrompt = (candidatesJson: any) => `You are aggregating candidates into the TOP FIVE distinct insights for the whole video.
Return JSON: { insights: [{insight, evidence, confidence}] }.
De-duplicate, merge, and keep only the five strongest.
Candidates:
${JSON.stringify(candidatesJson).slice(0, 100000)}`;

serve(async () => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const openai = new OpenAI({ apiKey: OPENAI_API_KEY });

  // Pull completed transcripts (batch size limited)
  const { data: rows } = await supabase
    .from("transcriptions")
    .select("id, video_id, text")
    .eq("status", "completed")
    .limit(10);

  if (!rows?.length) return new Response("no transcripts", { status: 200 });

  for (const tr of rows) {
    // Skip if we already have 5 insights
    const { count } = await supabase
      .from("insights")
      .select("*", { count: "exact", head: true })
      .eq("video_id", tr.video_id);
    if ((count || 0) >= 5) continue;

    const chunks = chunkText(tr.text || "");
    const mapResults:any[] = [];

    for (const c of chunks) {
      const map = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Return only JSON." },
          { role: "user", content: mapPrompt(c) }
        ]
      });
      const raw = map.choices?.[0]?.message?.content || "{}";
      try { mapResults.push(JSON.parse(raw)); } catch { mapResults.push({ candidates: [] }); }
    }

    const reduce = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Return only JSON." },
        { role: "user", content: reducePrompt(mapResults) }
      ]
    });
    const finalJson = (() => { try { return JSON.parse(reduce.choices?.[0]?.message?.content || "{}"); } catch { return {}; } })();
    const insights = Array.isArray(finalJson.insights) ? finalJson.insights.slice(0,5) : [];

    if (insights.length) {
      const payload = insights.map((it:any, idx:number) => ({
        video_id: tr.video_id,
        ordinal: idx+1,
        insight: it.insight,
        evidence: it.evidence || null,
        confidence: it.confidence ?? null
      }));
      await supabase.from("insights").upsert(payload, { onConflict: "video_id,ordinal" });
    }
  }

  return new Response("done", { status: 200 });
});
