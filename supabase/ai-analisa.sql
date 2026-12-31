-- Hasil analisa AI milik pengguna (1 baris per pengguna, dibatasi 1 analisa per hari).
create table if not exists public.ai_analisa (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tanggal date not null,
  hasil text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.ai_analisa enable row level security;
-- Pengguna hanya boleh membaca hasilnya sendiri. Menulis hanya lewat fungsi server (service role).
create policy "baca analisa sendiri" on public.ai_analisa for select to authenticated using (auth.uid() = user_id);
