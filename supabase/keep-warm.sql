-- Keeps the Vercel functions awake: the database pings the site every 4 minutes.
-- Remove with: select cron.unschedule('fd-keep-warm');
create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.schedule('fd-keep-warm', '*/4 * * * *', $$
  select net.http_post(url := 'https://frontdesk-dental-ai.vercel.app/api/ask', body := '{"warm":true,"region":"india"}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 25000);
  select net.http_post(url := 'https://frontdesk-dental-ai.vercel.app/api/ask', body := '{"warm":true,"region":"dubai"}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 25000);
  select net.http_get(url := 'https://frontdesk-dental-ai.vercel.app/api/clinic?region=india', timeout_milliseconds := 25000);
  select net.http_get(url := 'https://frontdesk-dental-ai.vercel.app/api/tickets?region=india', timeout_milliseconds := 25000);
$$);
