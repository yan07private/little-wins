alter table public.wins
  add column if not exists decorations jsonb not null default '{"frame":"none","frameColor":"white","stickers":[]}'::jsonb;

alter table public.wins
  alter column decorations set default '{"frame":"none","frameColor":"white","stickers":[]}'::jsonb;

alter table public.wins
  drop constraint if exists wins_decorations_valid;

update public.wins
set decorations = jsonb_build_object(
  'frame',
  case
    when decorations->>'frame' in ('none', 'flowers', 'hearts', 'stars', 'lace') then decorations->>'frame'
    else 'none'
  end,
  'frameColor',
  case
    when decorations->>'frameColor' in ('white', 'black', 'pink', 'red', 'orange', 'yellow', 'green', 'blue', 'purple')
      then decorations->>'frameColor'
    else 'white'
  end,
  'stickers',
  case
    when jsonb_typeof(decorations->'stickers') = 'array' then decorations->'stickers'
    else '[]'::jsonb
  end
)
where decorations is distinct from jsonb_build_object(
  'frame',
  case
    when decorations->>'frame' in ('none', 'flowers', 'hearts', 'stars', 'lace') then decorations->>'frame'
    else 'none'
  end,
  'frameColor',
  case
    when decorations->>'frameColor' in ('white', 'black', 'pink', 'red', 'orange', 'yellow', 'green', 'blue', 'purple')
      then decorations->>'frameColor'
    else 'white'
  end,
  'stickers',
  case
    when jsonb_typeof(decorations->'stickers') = 'array' then decorations->'stickers'
    else '[]'::jsonb
  end
);

alter table public.wins
  add constraint wins_decorations_valid check (
    coalesce(jsonb_typeof(decorations) = 'object', false)
    and coalesce(decorations->>'frame' in ('none', 'flowers', 'hearts', 'stars', 'lace'), false)
    and coalesce(decorations->>'frameColor' in ('white', 'black', 'pink', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'), false)
    and coalesce(jsonb_typeof(decorations->'stickers') = 'array', false)
  );
