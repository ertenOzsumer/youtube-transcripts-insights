// worker/cloudrun/server.js
// Minimal Express service for Cloud Run: downloads MP3 via yt-dlp and uploads to Supabase Storage.
import express from "express";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import fs from "fs";

const app = express();
app.use(express.json({ limit: "2mb" }));

function safeName(s){
  return String(s || "").replace(/[^a-zA-Z0-9_\-]/g, "");
}

app.post("/fetch-audio", async (req, res) => {
  try {
    const { youtube_id, watch_url, supabaseUrl, supabaseKey, bucket } = req.body || {};
    if (!youtube_id || !watch_url || !supabaseUrl || !supabaseKey || !bucket) {
      return res.status(400).json({ error: "missing fields" });
    }

    const filename = `${safeName(youtube_id)}.mp3`;
    execSync(`yt-dlp -x --audio-format mp3 -o ${filename} ${watch_url}`, { stdio: "inherit" });

    const supabase = createClient(supabaseUrl, supabaseKey);
    const fileBuffer = fs.readFileSync(filename);
    const path = `audio/${filename}`;

    const { error } = await supabase.storage.from(bucket).upload(path, fileBuffer, {
      contentType: "audio/mpeg",
      upsert: true
    });
    fs.unlinkSync(filename);
    if (error) throw error;

    res.json({ audio_path: path });
  } catch (e) {
    console.error(e);
    res.status(500).send(String(e?.message || e));
  }
});

const port = process.env.PORT || 8080;
app.listen(port, () => console.log("worker running on", port));
