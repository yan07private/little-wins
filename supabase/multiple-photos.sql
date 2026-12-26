alter table public.wins
  add column if not exists photos jsonb not null default '[]'::jsonb;

alter table public.wins
  drop constraint if exists wins_photos_limit;

alter table public.wins
  add constraint wins_photos_limit
  check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 4);
