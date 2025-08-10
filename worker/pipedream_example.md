# Pipedream Worker (Download MP3 + Upload to Supabase Storage)

**Trigger:** HTTP (POST)  
**Input JSON:**
```json
{ "youtube_id": "abc123", "watch_url": "https://www.youtube.com/watch?v=abc123", "supabaseUrl": "", "supabaseKey": "", "bucket": "yt-audio" }
```

**Node.js Component (single step):**
```js
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import fs from "fs";

export default defineComponent({
  async run({ steps, $ }) {
    const { youtube_id, watch_url, supabaseUrl, supabaseKey, bucket } = steps.trigger.event.body;
    if (!youtube_id || !watch_url) throw new Error("Missing youtube_id/watch_url");

    const filename = `${youtube_id}.mp3`;
    execSync(`yt-dlp -x --audio-format mp3 -o ${filename} ${watch_url}`, { stdio: "inherit" });

    const supabase = createClient(supabaseUrl, supabaseKey);
    const fileBuffer = fs.readFileSync(filename);
    const path = `audio/${filename}`;

    const { error } = await supabase.storage.from(bucket).upload(path, fileBuffer, {
      contentType: "audio/mpeg",
      upsert: true
    });
    if (error) throw error;

    fs.unlinkSync(filename);
    return { audio_path: path };
  }
});
```
