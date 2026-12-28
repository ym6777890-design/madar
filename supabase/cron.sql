-- Run once in the Supabase SQL editor after deploying the functions (retries jobs even when nobody is online).
-- 1) replace <PROJECT_REF> and <CRON_SECRET> (the same value you set as a function secret)
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('madar-transcribe', '* * * * *', $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/transcribe',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', '<CRON_SECRET>'),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
  where exists (select 1 from public.transcription_jobs
                where (status = 'queued' and next_attempt_at <= now())
                   or (status = 'processing' and locked_at < now() - interval '10 minutes'));
$$);
select cron.schedule('madar-rate-limit-cleanup', '17 3 * * *',
  $$ delete from public.rate_limits where window_start < now() - interval '2 days' $$);
