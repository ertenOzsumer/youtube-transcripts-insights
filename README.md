# YouTube → Transcript → 5 Insights (Supabase + AssemblyAI + OpenAI)

Automated workflow: Zapier inserts new videos into the `videos` table → a scheduled Edge Function downloads MP3 via a worker and uploads it to Supabase Storage → AssemblyAI transcribes via signed URL → a webhook stores the transcript → another scheduled function generates **exactly 5 insights** → a weekly job cleans up old MP3 files.

---

## Architecture Overview

- **Data store**: Supabase Postgres + private Storage bucket (`yt-audio`)
- **Triggers**: Zapier (new YouTube video → insert into `videos`)
- **Workers**: Pipedream _or_ Cloud Run service using `yt-dlp` to fetch MP3
- **Transcription**: AssemblyAI with webhook callback
- **LLM**: OpenAI (default) to produce 5 insights (map–reduce for long texts)

```text
YouTube → Zapier → videos
                ↓ (nightly cron)
           worker (yt-dlp) → Storage(mp3) → signed URL → AssemblyAI
                                                     ↓ (webhook)
                                              transcriptions
                                                     ↓ (nightly cron)
                                                  insights (5 rows)
                                                     ↓ (weekly)
                                            Storage MP3 cleanup
```

---

## Prerequisites

- Supabase project with **RLS enabled**
- Private Storage bucket: `yt-audio`
- AssemblyAI API key
- OpenAI API key (or switch to your preferred LLM)
- Worker endpoint (Pipedream HTTP component or Cloud Run URL)

---

## Database Schema

Run: `supabase/migrations/0001_init.sql`

Tables:
- `videos`: source records, unique `youtube_id`, status lifecycle (`new|queued|processing|transcribed|failed`)
- `transcriptions`: link to `videos`, AssemblyAI job tracking, transcript text
- `insights`: 5 rows per video (`ordinal 1..5`) with optional `evidence` and `confidence`

---

## Environment Variables (Edge Functions)

| Name | Description |
|------|-------------|
| `SUPABASE_URL` | Your project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key (server-side only) |
| `ASSEMBLYAI_API_KEY` | AssemblyAI API key |
| `OPENAI_API_KEY` | OpenAI API key |
| `PUBLIC_STORAGE_BUCKET` | `yt-audio` |
| `SIGNED_URL_TTL_SECONDS` | Signed URL TTL for AssemblyAI (default `3600`) |
| `WORKER_FETCH_AUDIO_URL` | Worker endpoint to download & upload MP3 |
| `WEBHOOK_SECRET` | Shared token for webhook auth |
| `CLEANUP_AFTER_DAYS` | Days to keep MP3 files (default `7`) |

> Add these under **Supabase Dashboard → Project Settings → Functions → Environment Variables**.

---

## Scheduling (Europe/Istanbul)

- `nightly_audio_and_transcribe`: `15 2 * * *`
- `nightly_generate_insights`: `30 2 * * *`
- `weekly_cleanup`: `0 4 * * 1`

> Configure **Scheduled Functions** in Supabase. Each function should be deployed first.

---

## Deployment

1. **Run migration**
   - Dashboard → SQL editor → paste content of `supabase/migrations/0001_init.sql`
   - or CLI: `supabase db push` (if using a local dev setup)

2. **Deploy Edge Functions**
   - In Dashboard: Functions → Deploy each folder under `supabase/functions/*`
   - or CLI (example):  
     ```bash
     supabase functions deploy nightly_audio_and_transcribe
     supabase functions deploy assemblyai_webhook
     supabase functions deploy nightly_generate_insights
     supabase functions deploy weekly_cleanup
     ```

3. **Create the Storage bucket**
   - Dashboard → Storage → New bucket → `yt-audio` → **Private**

4. **Worker setup**
   - **Pipedream**: use `worker/pipedream_example.md` (single-step Node component)
   - **Cloud Run**: build with `worker/cloudrun/Dockerfile` and run `server.js`; expose `/fetch-audio`

5. **Zapier**
   - Trigger: New YouTube video (channel or playlist)
   - Action: Insert row into `videos` (unique `youtube_id`, title, channel, `watch_url`, `published_at`)

---

## How the Functions Work

### `nightly_audio_and_transcribe`
- Finds `videos` with status `new|queued`
- Upserts `transcriptions` row
- Calls worker → uploads MP3 to private Storage
- Creates a signed URL → starts AssemblyAI job with `webhook_url` containing `?token=WEBHOOK_SECRET`
- Updates statuses

### `assemblyai_webhook`
- Verifies `?token=`
- On `completed`: writes `text`, marks `transcriptions.completed`, sets `videos.transcribed`
- On `error`: records error and marks `failed`

### `nightly_generate_insights`
- Selects transcripts with status `completed` and `<5` existing insights
- Splits very long text into chunks
- **Map**: extract candidate insights per chunk (JSON)
- **Reduce**: merge into top 5 distinct insights
- Upserts rows `ordinal 1..5`

### `weekly_cleanup`
- Deletes MP3s older than `CLEANUP_AFTER_DAYS` **after** transcripts are completed

---

## Security Notes

- Keep the bucket **private**; AssemblyAI fetches via time-limited signed URLs
- Use the **service role** key only in server-side functions/workers
- Webhook is protected via a shared token; you may upgrade to HMAC if needed

---

## Local Testing (snippets)

**Webhook test:**
```bash
curl -X POST "https://<PROJECT>.functions.supabase.co/assemblyai_webhook?token=<WEBHOOK_SECRET>"   -H "content-type: application/json"   -d '{ "id":"aai_job_id", "status":"completed", "text":"hello world", "language_code":"en" }'
```

**Manually queue a video (SQL):**
```sql
insert into public.videos (youtube_id, title, watch_url, status)
values ('ABC123', 'Sample', 'https://www.youtube.com/watch?v=ABC123', 'new')
on conflict (youtube_id) do nothing;
```

---

## Troubleshooting

- **Worker fails**: ensure `yt-dlp` + `ffmpeg` are installed (Cloud Run image does this); verify the worker URL and auth.
- **AssemblyAI cannot fetch audio**: signed URL expired → increase `SIGNED_URL_TTL_SECONDS` or shorten cron–processing gap.
- **No insights**: check OpenAI API key and quotas; confirm `nightly_generate_insights` is scheduled and deployed.
- **Duplicate processing**: unique constraints on `youtube_id` and `(video_id, ordinal)` ensure idempotency.

---

## License
MIT