-- The table behind "My games". Run this once in the Supabase SQL editor.
-- Running it again does no harm: it keeps the games that are already there.

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Made from the moves, the players and the date, so pasting a game twice keeps one copy.
  fingerprint text not null check (char_length(fingerprint) = 64),
  pgn text not null check (char_length(pgn) between 1 and 200000),
  white text check (char_length(white) <= 200),
  black text check (char_length(black) <= 200),
  white_rating smallint,
  black_rating smallint,
  rating_site text check (rating_site in ('chess.com', 'lichess')),
  result text check (char_length(result) <= 10),
  played_on text check (char_length(played_on) <= 20), -- as in the PGN: 2025.09.13, or 2025.??.??
  -- How deep the saved review went: 0 none yet, 1 finished early, 2 quick, 3 thorough, 4 maximum
  depth smallint not null default 0 check (depth between 0 and 4),
  -- { v, accuracy, opening, moves: [{ san, color, label, loss, best }], evals }
  review jsonb check (octet_length(review::text) <= 600000),
  saved_at timestamptz not null default now(),
  unique (user_id, fingerprint)
);

create index if not exists games_by_date on public.games (user_id, saved_at desc);

-- The site's key is public, so these rules are what keeps games private:
-- signed-out visitors can't reach the table, and everyone else only reaches their own rows.
alter table public.games enable row level security;

revoke all on public.games from anon, authenticated;
grant select, insert, update, delete on public.games to authenticated;

drop policy if exists "Own games only" on public.games;
create policy "Own games only" on public.games
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
