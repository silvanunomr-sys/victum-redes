-- SocialPro (nome provisório): publicações de redes sociais para qualquer empresa.
-- Multi-empresa: cada utilizador pertence a uma ou mais empresas; tudo é separado por empresa.

create extension if not exists pgcrypto;

create table if not exists public.sp_planos (
  id text primary key,
  nome text not null,
  preco_eur numeric not null default 0,
  creditos_mes int not null,
  stripe_price text,
  ordem int not null default 0
);
insert into public.sp_planos(id,nome,preco_eur,creditos_mes,ordem) values
  ('gratis','Grátis',0,15,0),('base','Base',19,150,1),('pro','Pro',39,400,2)
on conflict (id) do nothing;

create table if not exists public.sp_empresas (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  nome text not null,
  site text,
  descricao text,            -- o que a empresa faz (contexto para a IA)
  servicos text,
  publico text,              -- clientes-alvo
  localidade text,
  lema text,
  hashtags text,
  tom text default 'direto e profissional',
  idioma text default 'pt-PT',
  logo_url text,
  cor_fundo text default '#12151a',
  cor_destaque text default '#c97a3d',
  plano text not null default 'gratis' references public.sp_planos(id),
  creditos int not null default 15,
  creditos_renovam_em timestamptz not null default (now() + interval '1 month'),
  stripe_customer text,
  stripe_subscricao text
);

create table if not exists public.sp_membros (
  empresa_id uuid not null references public.sp_empresas(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  papel text not null default 'dono' check (papel in ('dono','editor')),
  primary key (empresa_id, user_id)
);

-- Páginas de Facebook e contas de Instagram ligadas (o token nunca é lido pela app)
create table if not exists public.sp_contas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.sp_empresas(id) on delete cascade,
  rede text not null check (rede in ('facebook','instagram')),
  externo_id text not null,
  nome text,
  foto_url text,
  token text,
  ligado_em timestamptz not null default now(),
  unique (empresa_id, rede)
);

create table if not exists public.sp_posts (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.sp_empresas(id) on delete cascade,
  criado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  tipo text not null default 'fotos' check (tipo in ('fotos','carrossel','texto','antes_depois','video','reel')),
  titulo text,
  legenda text not null default '',
  imagens text[] not null default '{}',
  video text,
  redes text[] not null default '{facebook,instagram}',
  agendado_para timestamptz,
  estado text not null default 'rascunho' check (estado in ('rascunho','agendado','a_publicar','publicado','erro')),
  fb_post_id text,
  ig_media_id text,
  ig_container text,
  erro text,
  publicado_em timestamptz
);
create index if not exists sp_posts_fila on public.sp_posts (estado, agendado_para);
create index if not exists sp_posts_empresa on public.sp_posts (empresa_id, created_at desc);

create table if not exists public.sp_uso (
  id bigserial primary key,
  empresa_id uuid not null references public.sp_empresas(id) on delete cascade,
  user_id uuid,
  acao text not null,
  creditos int not null,
  criado_em timestamptz not null default now()
);

-- Estados temporários do "Ligar Facebook" (OAuth)
create table if not exists public.sp_oauth (
  estado text primary key,
  empresa_id uuid not null references public.sp_empresas(id) on delete cascade,
  user_id uuid not null,
  token_utilizador text,
  paginas jsonb,
  criado_em timestamptz not null default now()
);

create table if not exists public.sp_config (key text primary key, value text);
insert into public.sp_config values ('cron_key', encode(gen_random_bytes(24),'hex')) on conflict do nothing;

-- ---------- Segurança ----------
create or replace function public.sp_membro(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.sp_membros where empresa_id = e and user_id = auth.uid());
$$;
create or replace function public.sp_dono(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.sp_membros where empresa_id = e and user_id = auth.uid() and papel = 'dono');
$$;

alter table public.sp_planos enable row level security;
alter table public.sp_empresas enable row level security;
alter table public.sp_membros enable row level security;
alter table public.sp_contas enable row level security;
alter table public.sp_posts enable row level security;
alter table public.sp_uso enable row level security;
alter table public.sp_oauth enable row level security;
alter table public.sp_config enable row level security;

create policy sp_planos_ler on public.sp_planos for select using (true);

create policy sp_empresas_ler on public.sp_empresas for select to authenticated using (public.sp_membro(id));
create policy sp_empresas_editar on public.sp_empresas for update to authenticated using (public.sp_dono(id)) with check (public.sp_dono(id));
-- só a marca pode ser alterada pela app; plano/créditos/stripe só pelo servidor
revoke update on public.sp_empresas from authenticated;
grant update (nome, site, descricao, servicos, publico, localidade, lema, hashtags, tom, idioma, logo_url, cor_fundo, cor_destaque)
  on public.sp_empresas to authenticated;

create policy sp_membros_ler on public.sp_membros for select to authenticated using (public.sp_membro(empresa_id));

create policy sp_contas_ler on public.sp_contas for select to authenticated using (public.sp_membro(empresa_id));
create policy sp_contas_apagar on public.sp_contas for delete to authenticated using (public.sp_dono(empresa_id));
revoke select on public.sp_contas from authenticated, anon;
grant select (id, empresa_id, rede, externo_id, nome, foto_url, ligado_em) on public.sp_contas to authenticated;
grant delete on public.sp_contas to authenticated;

create policy sp_posts_tudo on public.sp_posts for all to authenticated
  using (public.sp_membro(empresa_id)) with check (public.sp_membro(empresa_id));

create policy sp_uso_ler on public.sp_uso for select to authenticated using (public.sp_membro(empresa_id));

-- Criar empresa (quem cria fica dono)
create or replace function public.sp_criar_empresa(p_nome text, p_site text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare e uuid;
begin
  if auth.uid() is null then raise exception 'Sem sessão'; end if;
  insert into public.sp_empresas(nome, site) values (p_nome, p_site) returning id into e;
  insert into public.sp_membros values (e, auth.uid(), 'dono');
  return e;
end $$;
revoke execute on function public.sp_criar_empresa(text,text) from anon;

-- Gastar créditos (só o servidor chama)
create or replace function public.sp_gastar(p_empresa uuid, p_user uuid, p_acao text, p_n int)
returns int language plpgsql security definer set search_path = public as $$
declare r int;
begin
  update public.sp_empresas set creditos = creditos - p_n where id = p_empresa and creditos >= p_n returning creditos into r;
  if r is null then return -1; end if;
  insert into public.sp_uso(empresa_id, user_id, acao, creditos) values (p_empresa, p_user, p_acao, -p_n);
  return r;
end $$;
revoke execute on function public.sp_gastar(uuid,uuid,text,int) from public, anon, authenticated;

-- Renovação mensal dos créditos (planos grátis; os pagos renovam também quando o Stripe cobra)
create or replace function public.sp_renovar() returns void language sql security definer set search_path = public as $$
  update public.sp_empresas e set creditos = greatest(e.creditos, p.creditos_mes),
    creditos_renovam_em = e.creditos_renovam_em + interval '1 month'
  from public.sp_planos p where p.id = e.plano and e.creditos_renovam_em <= now();
$$;
revoke execute on function public.sp_renovar() from public, anon, authenticated;

-- Armazenamento de imagens e vídeos: pasta por empresa
insert into storage.buckets (id, name, public, file_size_limit) values ('sp', 'sp', true, 52428800) on conflict do nothing;
create policy sp_up on storage.objects for insert to authenticated
  with check (bucket_id = 'sp' and public.sp_membro(((storage.foldername(name))[1])::uuid));
create policy sp_del on storage.objects for delete to authenticated
  using (bucket_id = 'sp' and public.sp_membro(((storage.foldername(name))[1])::uuid));

-- Permissões explícitas (o projeto não dá acesso automático às tabelas novas)
grant usage on schema public to authenticated, anon;
grant select on public.sp_planos to authenticated, anon;
grant select on public.sp_empresas to authenticated;
grant select on public.sp_membros to authenticated;
grant select, insert, update, delete on public.sp_posts to authenticated;
grant select on public.sp_uso to authenticated;
revoke execute on function public.sp_criar_empresa(text,text) from public, anon;
grant execute on function public.sp_criar_empresa(text,text) to authenticated;
grant execute on function public.sp_membro(uuid), public.sp_dono(uuid) to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Tarefas automáticas (substituir URL do projeto)
-- select cron.schedule('sp-publicar','*/5 * * * *', $$ select net.http_post(url := 'https://<PROJETO>.supabase.co/functions/v1/sp-publicar', headers := jsonb_build_object('content-type','application/json','x-cron-key',(select value from public.sp_config where key='cron_key')), body := '{}'::jsonb, timeout_milliseconds := 150000); $$);
-- select cron.schedule('sp-renovar','17 3 * * *', $$ select public.sp_renovar(); $$);
