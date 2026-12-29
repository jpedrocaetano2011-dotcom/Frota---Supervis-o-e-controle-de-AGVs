-- ============================================================
-- FROTA AGV · ESQUEMA DO BANCO (Supabase)
-- ============================================================
-- Rode este arquivo inteiro no Supabase: SQL Editor › New query ›
-- colar › Run. Pode rodar de novo depois (atualiza sem apagar dados).
--
-- Modelo: várias empresas (clientes) no mesmo sistema. Cada usuário
-- pertence a uma empresa e tem um papel:
--   fornecedor   você: vê e administra todas as empresas
--   admin        administra a própria empresa (usuários, AGVs, planta,
--                configurações) e opera
--   operador     opera os AGVs e cria/edita missões
--   lider        acompanha e autoriza pedido urgente (PIN no tablet do posto)
--   posto        só a tela do posto: pede as missões dos postos dele
--   manutencao   manutenção: tira e volta AGVs da operação, controle
--                manual, diagnóstico, calibração, cópias de configuração
--   visualizador só acompanha
-- O banco garante a separação: uma empresa nunca lê nem grava dados
-- de outra, mesmo que alguém mexa no código do site.
-- ============================================================


-- ------------------------------------------------------------
-- TABELAS
-- ------------------------------------------------------------

create table if not exists public.empresas (
    id          uuid primary key default gen_random_uuid(),
    nome        text not null check (length(btrim(nome)) between 2 and 80),
    -- curto e fixo: vai nos tópicos MQTT (parte 2), ex.: agv/<codigo>/01/...
    codigo      text not null unique check (codigo ~ '^[a-z0-9][a-z0-9-]{1,23}$'),
    ativa       boolean not null default true,
    criada_em   timestamptz not null default now()
);

create table if not exists public.perfis (
    usuario_id  uuid primary key references auth.users (id) on delete cascade,
    email       text not null,
    nome        text not null default '',
    empresa_id  uuid references public.empresas (id) on delete set null,
    papel       text not null default 'visualizador'
                check (papel in ('fornecedor', 'admin', 'operador', 'lider', 'posto', 'manutencao', 'visualizador', 'almoxarifado')),
    criado_em   timestamptz not null default now()
);
create index if not exists perfis_empresa on public.perfis (empresa_id);
create index if not exists perfis_email on public.perfis (lower(email));

-- Convite = e-mail liberado para uma empresa/papel. Quando a pessoa cria
-- a conta com esse e-mail, entra direto na empresa.
create table if not exists public.convites (
    email       text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
    empresa_id  uuid references public.empresas (id) on delete cascade,
    papel       text not null check (papel in ('fornecedor', 'admin', 'operador', 'lider', 'posto', 'manutencao', 'visualizador', 'almoxarifado')),
    criado_por  uuid references auth.users (id) on delete set null,
    criado_em   timestamptz not null default now(),
    check ((papel = 'fornecedor') = (empresa_id is null))
);

create table if not exists public.agvs (
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    id             text not null check (id ~ '^[A-Za-z0-9_-]{1,12}$'),   -- AGV_ID do firmware
    nome           text not null check (length(btrim(nome)) between 1 and 40),
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null,
    primary key (empresa_id, id)
);

-- Uma planta por empresa: o rascunho (em edição) e a publicada (em uso).
create table if not exists public.plantas (
    empresa_id     uuid primary key references public.empresas (id) on delete cascade,
    rascunho       jsonb,
    publicada      jsonb,
    revisao        integer not null default 0,
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null
);

-- Cada publicação fica guardada (quem publicou, quando, como era).
create table if not exists public.plantas_revisoes (
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    revisao        integer not null,
    planta         jsonb not null,
    publicada_em   timestamptz not null default now(),
    publicada_por  uuid references auth.users (id) on delete set null,
    primary key (empresa_id, revisao)
);

create table if not exists public.missoes (
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    id             text not null check (id ~ '^[A-Za-z0-9_-]{1,16}$'),
    nome           text not null default '',
    etapas         jsonb not null default '[]'::jsonb check (jsonb_typeof(etapas) = 'array'),
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null,
    primary key (empresa_id, id)
);
-- Papéis líder e posto (0.13) e manutenção (0.14): atualiza a regra de quem já tinha o banco
alter table public.perfis drop constraint if exists perfis_papel_check;
alter table public.perfis add constraint perfis_papel_check
    check (papel in ('fornecedor', 'admin', 'operador', 'lider', 'posto', 'manutencao', 'visualizador', 'almoxarifado'));
alter table public.convites drop constraint if exists convites_papel_check;
alter table public.convites add constraint convites_papel_check
    check (papel in ('fornecedor', 'admin', 'operador', 'lider', 'posto', 'manutencao', 'visualizador', 'almoxarifado'));

-- Prioridade no trafego (0 baixa, 1 normal, 2 alta, 3 urgente) — parte 3
alter table public.missoes add column if not exists prioridade smallint not null default 1
    check (prioridade between 0 and 3);
-- Rotina de cada AGV: berço e turno (0.12). O site manda para o AGV.
alter table public.agvs add column if not exists rotina jsonb not null default '{}'::jsonb;


-- ------------------------------------------------------------
-- QUEM É QUEM (funções usadas pelas regras)
-- ------------------------------------------------------------

create or replace function public.meu_perfil_papel() returns text
language sql stable security definer set search_path = public, pg_temp as $$
    select papel from public.perfis where usuario_id = auth.uid()
$$;

create or replace function public.minha_empresa() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
    select empresa_id from public.perfis where usuario_id = auth.uid()
$$;

create or replace function public.e_fornecedor() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce((select papel = 'fornecedor' from public.perfis where usuario_id = auth.uid()), false)
$$;

-- pode(empresa, 'ver' | 'operar' | 'administrar')
create or replace function public.pode(p_empresa uuid, p_nivel text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select case
        when auth.uid() is null or p_empresa is null then false
        when public.e_fornecedor() then true
        when p_empresa is distinct from public.minha_empresa() then false
        when not exists (select 1 from public.empresas e where e.id = p_empresa and e.ativa) then false
        when p_nivel = 'ver' then public.meu_perfil_papel() in ('admin', 'operador', 'visualizador', 'lider', 'posto', 'manutencao', 'almoxarifado')
        when p_nivel = 'operar' then public.meu_perfil_papel() in ('admin', 'operador')
        -- pedir missões (tela do posto, Despacho) e rodar o despachante
        when p_nivel = 'pedir' then public.meu_perfil_papel() in ('admin', 'operador', 'posto')
        when p_nivel = 'despachar' then public.meu_perfil_papel() in ('admin', 'operador', 'posto')
        -- tornar um pedido urgente sem PIN
        when p_nivel = 'urgente' then public.meu_perfil_papel() in ('admin', 'operador', 'lider')
        when p_nivel = 'administrar' then public.meu_perfil_papel() = 'admin'
        -- 0.14: pôr/tirar da manutenção; documentação dos modelos; guardar cópias de configuração
        when p_nivel = 'manutencao' then public.meu_perfil_papel() in ('admin', 'operador', 'manutencao')
        when p_nivel = 'documentacao' then public.meu_perfil_papel() in ('admin', 'manutencao')
        when p_nivel = 'copiar_config' then public.meu_perfil_papel() in ('admin', 'operador', 'posto', 'manutencao')
        -- 0.19: fechar e reabrir corredores (sem republicar a planta)
        when p_nivel = 'trafego' then public.meu_perfil_papel() in ('admin', 'operador', 'lider')
        -- 0.20: calendário da fábrica (o líder também lança a parada do dia)
        when p_nivel = 'calendario' then public.meu_perfil_papel() in ('admin', 'lider')
        -- 0.23: baterias (carregar agora, liberar o carregador, pular a fila); as regras são do administrador
        when p_nivel = 'bateria' then public.meu_perfil_papel() in ('admin', 'operador', 'lider')
        -- 0.21: estudo de frota (simulação, relatório)
        -- 0.22: o estudo de frota é só da E4M (o fornecedor passa acima); o cliente vê o relatório pelo link
        when p_nivel = 'estudo' then false
        -- 0.39: almoxarifado (montar os carrinhos de rota, vagas, pedidos de reposição)
        when p_nivel = 'almoxarifado' then public.meu_perfil_papel() in ('admin', 'operador', 'almoxarifado')
        else false
    end
$$;


-- ------------------------------------------------------------
-- CARIMBO (quem alterou e quando)
-- ------------------------------------------------------------

create or replace function public.carimbar() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
    new.atualizado_em := now();
    new.atualizado_por := auth.uid();
    return new;
end $$;

drop trigger if exists carimbar on public.agvs;
create trigger carimbar before insert or update on public.agvs for each row execute function public.carimbar();
drop trigger if exists carimbar on public.plantas;
create trigger carimbar before insert or update on public.plantas for each row execute function public.carimbar();
drop trigger if exists carimbar on public.missoes;
create trigger carimbar before insert or update on public.missoes for each row execute function public.carimbar();


-- ------------------------------------------------------------
-- CONTA NOVA: cria o perfil e aplica o convite, se houver
-- ------------------------------------------------------------

create or replace function public.ao_criar_usuario() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    c public.convites%rowtype;
begin
    select * into c from public.convites where email = lower(btrim(new.email));
    insert into public.perfis (usuario_id, email, nome, empresa_id, papel)
    values (new.id, lower(btrim(new.email)),
            left(coalesce(new.raw_user_meta_data ->> 'nome', ''), 80),
            c.empresa_id, coalesce(c.papel, 'visualizador'))
    on conflict (usuario_id) do nothing;
    if c.email is not null then
        delete from public.convites where email = c.email;
    end if;
    return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users
    for each row execute function public.ao_criar_usuario();


-- ------------------------------------------------------------
-- AÇÕES (chamadas pelo site; cada uma confere a permissão)
-- ------------------------------------------------------------

-- Libera um e-mail para a empresa. Se a pessoa já tem conta sem empresa,
-- entra na hora; se não, entra quando criar a conta.
-- Retorna 'vinculado', 'atualizado' ou 'convidado'.
create or replace function public.convidar(p_email text, p_papel text, p_empresa uuid)
returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_email text := lower(btrim(p_email));
    v_perfil public.perfis%rowtype;
begin
    if auth.uid() is null then raise exception 'Entre no sistema primeiro.'; end if;
    if p_papel not in ('fornecedor', 'admin', 'operador', 'lider', 'posto', 'manutencao', 'visualizador', 'almoxarifado') then
        raise exception 'Papel inválido.';
    end if;
    if p_papel = 'fornecedor' then
        if not public.e_fornecedor() then raise exception 'Só o fornecedor cria outro fornecedor.'; end if;
        p_empresa := null;
    elsif not public.pode(p_empresa, 'administrar') then
        raise exception 'Sem permissão para convidar nesta empresa.';
    end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido.'; end if;

    select * into v_perfil from public.perfis where lower(email) = v_email;
    if v_perfil.usuario_id is not null then
        if v_perfil.usuario_id = auth.uid() then raise exception 'Você não pode mudar o próprio acesso.'; end if;
        if v_perfil.papel = 'fornecedor' and not public.e_fornecedor() then
            raise exception 'Este e-mail é do fornecedor.';
        end if;
        if v_perfil.empresa_id is not null and v_perfil.empresa_id is distinct from p_empresa
           and not public.e_fornecedor() then
            raise exception 'Este e-mail já pertence a outra empresa.';
        end if;
        update public.perfis set empresa_id = p_empresa, papel = p_papel where usuario_id = v_perfil.usuario_id;
        delete from public.convites where email = v_email;
        return case when v_perfil.empresa_id is not distinct from p_empresa then 'atualizado' else 'vinculado' end;
    end if;

    insert into public.convites (email, empresa_id, papel, criado_por)
    values (v_email, p_empresa, p_papel, auth.uid())
    on conflict (email) do update
        set empresa_id = excluded.empresa_id, papel = excluded.papel,
            criado_por = excluded.criado_por, criado_em = now()
    where public.e_fornecedor() or public.convites.empresa_id = excluded.empresa_id;
    if not found then raise exception 'Este e-mail já tem convite de outra empresa.'; end if;
    return 'convidado';
end $$;

create or replace function public.cancelar_convite(p_email text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    c public.convites%rowtype;
begin
    select * into c from public.convites where email = lower(btrim(p_email));
    if c.email is null then return; end if;
    if not (public.e_fornecedor() or public.pode(c.empresa_id, 'administrar')) then
        raise exception 'Sem permissão.';
    end if;
    delete from public.convites where email = c.email;
end $$;

create or replace function public.alterar_papel(p_usuario uuid, p_papel text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.perfis%rowtype;
begin
    select * into v from public.perfis where usuario_id = p_usuario;
    if v.usuario_id is null then raise exception 'Usuário não encontrado.'; end if;
    if p_usuario = auth.uid() then raise exception 'Você não pode mudar o próprio papel.'; end if;
    if p_papel not in ('admin', 'operador', 'lider', 'posto', 'manutencao', 'visualizador', 'almoxarifado') then raise exception 'Papel inválido.'; end if;
    if v.papel = 'fornecedor' then raise exception 'O papel do fornecedor não muda por aqui.'; end if;
    if not public.pode(v.empresa_id, 'administrar') then raise exception 'Sem permissão.'; end if;
    update public.perfis set papel = p_papel where usuario_id = p_usuario;
end $$;

-- Tira a pessoa da empresa (a conta continua existindo, sem acesso).
create or replace function public.remover_da_empresa(p_usuario uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.perfis%rowtype;
begin
    select * into v from public.perfis where usuario_id = p_usuario;
    if v.usuario_id is null then return; end if;
    if p_usuario = auth.uid() then raise exception 'Você não pode remover a si mesmo.'; end if;
    if v.papel = 'fornecedor' then raise exception 'O fornecedor não pertence a uma empresa.'; end if;
    if not public.pode(v.empresa_id, 'administrar') then raise exception 'Sem permissão.'; end if;
    update public.perfis set empresa_id = null, papel = 'visualizador' where usuario_id = p_usuario;
end $$;

create or replace function public.atualizar_meu_nome(p_nome text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if auth.uid() is null then raise exception 'Entre no sistema primeiro.'; end if;
    update public.perfis set nome = left(btrim(coalesce(p_nome, '')), 80) where usuario_id = auth.uid();
end $$;

-- Rotina (berço e turno) de um AGV: operador também pode mudar (o resto do
-- cadastro do AGV continua só para o administrador).
create or replace function public.salvar_rotina(p_empresa uuid, p_agv text, p_rotina jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.pode(p_empresa, 'operar') then raise exception 'Seu perfil não permite mudar a rotina dos AGVs.'; end if;
    if p_rotina is null or jsonb_typeof(p_rotina) <> 'object' or length(p_rotina::text) > 4000 then
        raise exception 'Rotina inválida.';
    end if;
    update public.agvs set rotina = p_rotina where empresa_id = p_empresa and id = p_agv;
    if not found then raise exception 'AGV % não cadastrado.', p_agv; end if;
end $$;

-- Fornecedor: cria a empresa e já convida o administrador dela.
create or replace function public.criar_empresa(p_nome text, p_codigo text, p_email_admin text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid;
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor cria empresas.'; end if;
    insert into public.empresas (nome, codigo) values (btrim(p_nome), lower(btrim(p_codigo)))
    returning id into v_id;
    if coalesce(btrim(p_email_admin), '') <> '' then
        perform public.convidar(p_email_admin, 'admin', v_id);
    end if;
    return v_id;
exception
    when unique_violation then raise exception 'Já existe uma empresa com o código %.', lower(btrim(p_codigo));
    when check_violation then raise exception 'Nome (2 a 80 letras) ou código inválido (2 a 24: letras minúsculas, números e -).';
end $$;

-- Publica a planta. A revisão nova tem de ser a próxima: se outra pessoa
-- publicou antes, avisa em vez de sobrescrever.
create or replace function public.publicar_planta(p_empresa uuid, p_planta jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_atual integer;
    v_nova integer := (p_planta ->> 'revisao')::integer;
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Sem permissão para publicar a planta.'; end if;
    select revisao into v_atual from public.plantas where empresa_id = p_empresa for update;
    v_atual := coalesce(v_atual, 0);
    if v_nova is null or v_nova <> v_atual + 1 then
        raise exception 'A planta foi publicada por outra pessoa (revisão %). Recarregue a página.', v_atual
            using errcode = 'P0001', hint = 'conflito';
    end if;
    insert into public.plantas (empresa_id, publicada, revisao) values (p_empresa, p_planta, v_nova)
    on conflict (empresa_id) do update set publicada = excluded.publicada, revisao = excluded.revisao;
    insert into public.plantas_revisoes (empresa_id, revisao, planta, publicada_por)
    values (p_empresa, v_nova, p_planta, auth.uid());
    return v_nova;
end $$;


-- ------------------------------------------------------------
-- REGRAS DE ACESSO (Row Level Security)
-- ------------------------------------------------------------

alter table public.empresas enable row level security;
alter table public.perfis enable row level security;
alter table public.convites enable row level security;
alter table public.agvs enable row level security;
alter table public.plantas enable row level security;
alter table public.plantas_revisoes enable row level security;
alter table public.missoes enable row level security;

drop policy if exists ver on public.empresas;
create policy ver on public.empresas for select to authenticated using (public.pode(id, 'ver'));
drop policy if exists fornecedor on public.empresas;
create policy fornecedor on public.empresas for all to authenticated
    using (public.e_fornecedor()) with check (public.e_fornecedor());

drop policy if exists ver on public.perfis;
create policy ver on public.perfis for select to authenticated
    using (usuario_id = auth.uid() or public.pode(empresa_id, 'administrar') or public.e_fornecedor());

drop policy if exists ver on public.convites;
create policy ver on public.convites for select to authenticated
    using (public.e_fornecedor() or public.pode(empresa_id, 'administrar'));

drop policy if exists ver on public.agvs;
create policy ver on public.agvs for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists criar on public.agvs;
create policy criar on public.agvs for insert to authenticated with check (public.pode(empresa_id, 'administrar'));
drop policy if exists alterar on public.agvs;
create policy alterar on public.agvs for update to authenticated
    using (public.pode(empresa_id, 'administrar')) with check (public.pode(empresa_id, 'administrar'));
drop policy if exists apagar on public.agvs;
create policy apagar on public.agvs for delete to authenticated using (public.pode(empresa_id, 'administrar'));

drop policy if exists ver on public.plantas;
create policy ver on public.plantas for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists criar on public.plantas;
create policy criar on public.plantas for insert to authenticated with check (public.pode(empresa_id, 'administrar'));
drop policy if exists alterar on public.plantas;
create policy alterar on public.plantas for update to authenticated
    using (public.pode(empresa_id, 'administrar')) with check (public.pode(empresa_id, 'administrar'));

drop policy if exists ver on public.plantas_revisoes;
create policy ver on public.plantas_revisoes for select to authenticated using (public.pode(empresa_id, 'ver'));

drop policy if exists ver on public.missoes;
create policy ver on public.missoes for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists criar on public.missoes;
create policy criar on public.missoes for insert to authenticated with check (public.pode(empresa_id, 'operar'));
drop policy if exists alterar on public.missoes;
create policy alterar on public.missoes for update to authenticated
    using (public.pode(empresa_id, 'operar')) with check (public.pode(empresa_id, 'operar'));
drop policy if exists apagar on public.missoes;
create policy apagar on public.missoes for delete to authenticated using (public.pode(empresa_id, 'operar'));


-- ------------------------------------------------------------
-- PERMISSÕES DAS TABELAS E FUNÇÕES
-- (visitante sem login não acessa nada; as regras acima filtram o resto)
-- ------------------------------------------------------------

revoke all on public.empresas, public.perfis, public.convites, public.agvs,
              public.plantas, public.plantas_revisoes, public.missoes from anon;
grant select, insert, update, delete on public.empresas, public.agvs, public.plantas, public.missoes to authenticated;
grant select on public.perfis, public.convites, public.plantas_revisoes to authenticated;
revoke insert, update, delete on public.perfis, public.convites, public.plantas_revisoes from authenticated;

revoke execute on function public.convidar(text, text, uuid), public.cancelar_convite(text),
    public.alterar_papel(uuid, text), public.remover_da_empresa(uuid), public.atualizar_meu_nome(text),
    public.criar_empresa(text, text, text), public.publicar_planta(uuid, jsonb),
    public.salvar_rotina(uuid, text, jsonb) from public, anon;
grant execute on function public.convidar(text, text, uuid), public.cancelar_convite(text),
    public.alterar_papel(uuid, text), public.remover_da_empresa(uuid), public.atualizar_meu_nome(text),
    public.criar_empresa(text, text, text), public.publicar_planta(uuid, jsonb),
    public.salvar_rotina(uuid, text, jsonb) to authenticated;
revoke execute on function public.ao_criar_usuario() from public, anon, authenticated;


-- ------------------------------------------------------------
-- TEMPO REAL: avisa os outros usuários quando algo muda
-- ------------------------------------------------------------

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        begin alter publication supabase_realtime add table public.agvs;     exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.plantas;  exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.missoes;  exception when duplicate_object then null; end;
    end if;
end $$;


-- ============================================================
-- MQTT POR EMPRESA (parte 2)
-- ============================================================
-- Cada empresa tem o próprio usuário no broker, que só enxerga
-- agv/<codigo>/#. O site recebe a credencial depois do login (nunca
-- fica no código). Cada AGV tem o seu usuário, só para agv/<codigo>/<id>/#.
-- Só o fornecedor cadastra; os usuários da empresa só recebem a da
-- própria empresa, pela função conexao_mqtt.

create table if not exists public.mqtt_empresas (
    empresa_id      uuid primary key references public.empresas (id) on delete cascade,
    url             text not null check (url ~ '^wss?://[^/]+'),
    usuario         text not null check (length(usuario) between 1 and 64),
    senha           text not null check (length(senha) between 1 and 128),
    -- opcional: credencial só de leitura para visualizadores (brokers que
    -- permitem "só assinar" com filtro de tópico; o HiveMQ Serverless não).
    leitura_usuario text,
    leitura_senha   text,
    atualizado_em   timestamptz not null default now(),
    atualizado_por  uuid references auth.users (id) on delete set null
);

create table if not exists public.mqtt_agvs (
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    agv_id      text not null check (agv_id ~ '^[A-Za-z0-9_-]{1,12}$'),
    usuario     text not null,
    senha       text not null,
    criado_em   timestamptz not null default now(),
    primary key (empresa_id, agv_id)
);

drop trigger if exists carimbar on public.mqtt_empresas;
create trigger carimbar before insert or update on public.mqtt_empresas for each row execute function public.carimbar();

-- O código vai nos tópicos e no firmware: depois do MQTT configurado, não muda.
create or replace function public.travar_codigo() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
    if new.codigo is distinct from old.codigo
       and exists (select 1 from public.mqtt_empresas where empresa_id = old.id) then
        raise exception 'O código % já está nos tópicos MQTT e no firmware dos AGVs; não pode mudar.', old.codigo;
    end if;
    return new;
end $$;
drop trigger if exists travar_codigo on public.empresas;
create trigger travar_codigo before update on public.empresas for each row execute function public.travar_codigo();

-- Credencial para o site: operação (admin/operador) ou leitura (visualizador,
-- se houver uma de leitura cadastrada). Nula se a empresa ainda não tem MQTT.
create or replace function public.conexao_mqtt(p_empresa uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    m public.mqtt_empresas%rowtype;
    v_codigo text;
begin
    if not public.pode(p_empresa, 'ver') then raise exception 'Sem permissão.'; end if;
    select * into m from public.mqtt_empresas where empresa_id = p_empresa;
    if m.empresa_id is null then return null; end if;
    select codigo into v_codigo from public.empresas where id = p_empresa;
    -- o tablet do posto também roda o despachante (manda as missões aos AGVs)
    if not public.pode(p_empresa, 'operar') and public.meu_perfil_papel() not in ('posto', 'manutencao')
       and coalesce(m.leitura_usuario, '') <> '' then
        return jsonb_build_object('url', m.url, 'usuario', m.leitura_usuario, 'senha', m.leitura_senha,
                                  'empresa', v_codigo, 'nivel', 'leitura');
    end if;
    return jsonb_build_object('url', m.url, 'usuario', m.usuario, 'senha', m.senha,
                              'empresa', v_codigo, 'nivel', 'operacao');
end $$;

alter table public.mqtt_empresas enable row level security;
alter table public.mqtt_agvs enable row level security;
drop policy if exists fornecedor on public.mqtt_empresas;
create policy fornecedor on public.mqtt_empresas for all to authenticated
    using (public.e_fornecedor()) with check (public.e_fornecedor());
drop policy if exists fornecedor on public.mqtt_agvs;
create policy fornecedor on public.mqtt_agvs for all to authenticated
    using (public.e_fornecedor()) with check (public.e_fornecedor());

revoke all on public.mqtt_empresas, public.mqtt_agvs from anon;
grant select, insert, update, delete on public.mqtt_empresas, public.mqtt_agvs to authenticated;
revoke execute on function public.conexao_mqtt(uuid) from public, anon;
grant execute on function public.conexao_mqtt(uuid) to authenticated;


-- ============================================================
-- DESPACHO (0.13): postos, pedidos e o despachante
-- ============================================================
-- Um pedido é "preciso da missão X" (de um posto ou do Despacho), com
-- ou sem AGV fixo. O despachante (uma aba do site eleita líder; depois,
-- um serviço) escolhe o AGV na hora em que algum fica livre, grava aqui
-- e manda para a fila do AGV pelo MQTT.

create table if not exists public.postos (
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    id             text not null check (id ~ '^[A-Za-z0-9_-]{1,16}$'),
    nome           text not null check (length(btrim(nome)) between 1 and 60),
    ponto          text not null default '',
    -- [{ "rotulo": "Pedir kit", "missao": "M010" }, ...] (até 6)
    botoes         jsonb not null default '[]'::jsonb
                   check (jsonb_typeof(botoes) = 'array' and jsonb_array_length(botoes) <= 6),
    permite_urgente boolean not null default false,
    usuarios       uuid[] not null default '{}',
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null,
    primary key (empresa_id, id)
);
drop trigger if exists carimbar on public.postos;
create trigger carimbar before insert or update on public.postos for each row execute function public.carimbar();

create table if not exists public.pedidos (
    id             bigint generated always as identity primary key,
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    missao         text not null,
    posto          text,
    agv_fixo       text,
    prioridade     smallint not null default 1 check (prioridade between 0 and 3),
    urgente        boolean not null default false,
    urgente_por    uuid references auth.users (id) on delete set null,
    urgente_em     timestamptz,
    estado         text not null default 'pendente'
                   check (estado in ('pendente', 'atribuido', 'em_execucao', 'concluido', 'cancelado', 'falhou')),
    agv            text,
    motivo         text not null default '',
    eta_s          integer,
    vinculo        bigint references public.pedidos (id) on delete set null,
    criado_por     uuid references auth.users (id) on delete set null,
    criado_por_nome text not null default '',
    criado_em      timestamptz not null default now(),
    atribuido_em   timestamptz,
    iniciado_em    timestamptz,
    concluido_em   timestamptz,
    atualizado_em  timestamptz not null default now()
);
create index if not exists pedidos_ativos on public.pedidos (empresa_id, estado, criado_em);
-- 0.26: o que o pedido leva (rastreabilidade), o número no MES/ERP e a chave
-- que o tablet manda para o mesmo pedido não entrar duas vezes (fila sem internet)
alter table public.pedidos add column if not exists referencia text not null default '';
alter table public.pedidos add column if not exists carga text not null default '';
alter table public.pedidos add column if not exists externo_id text;
alter table public.pedidos add column if not exists integracao_id uuid;
alter table public.pedidos add column if not exists idem text;
create unique index if not exists pedidos_idem on public.pedidos (empresa_id, idem) where idem is not null;
create unique index if not exists pedidos_externo on public.pedidos (empresa_id, externo_id) where externo_id is not null;
create index if not exists pedidos_referencia on public.pedidos (empresa_id, referencia) where referencia <> '';

-- Quem está despachando agora (uma aba por empresa; renova a cada poucos segundos)
create table if not exists public.despacho_lider (
    empresa_id  uuid primary key references public.empresas (id) on delete cascade,
    sessao      text not null,
    nome        text not null default '',
    ate         timestamptz not null
);

-- PIN do líder (só o resumo com sal; o site nunca lê esta tabela)
create table if not exists public.pins (
    usuario_id  uuid primary key references auth.users (id) on delete cascade,
    sal         text not null,
    resumo      text not null,
    definido_em timestamptz not null default now()
);
create table if not exists public.tentativas_pin (
    usuario_id  uuid not null,
    em          timestamptz not null default now()
);
create index if not exists tentativas_pin_usuario on public.tentativas_pin (usuario_id, em);

create or replace function public.resumo_pin(p_sal text, p_pin text) returns text
language sql immutable set search_path = public, pg_temp as $$
    select encode(sha256(convert_to(p_sal || ':' || p_pin, 'UTF8')), 'hex')
$$;

-- Admin define o PIN de um líder, operador ou admin da empresa; cada um também pode trocar o próprio.
create or replace function public.definir_pin(p_usuario uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.perfis%rowtype;
    v_sal text := replace(gen_random_uuid()::text, '-', '');
begin
    select * into v from public.perfis where usuario_id = p_usuario;
    if v.usuario_id is null then raise exception 'Usuário não encontrado.'; end if;
    if p_usuario is distinct from auth.uid() and not public.pode(v.empresa_id, 'administrar') then raise exception 'Sem permissão.'; end if;
    if v.papel not in ('lider', 'admin', 'operador') then raise exception 'Só líder, operador ou administrador têm PIN.'; end if;
    if coalesce(p_pin, '') !~ '^[0-9]{4,8}$' then raise exception 'O PIN tem de 4 a 8 números.'; end if;
    insert into public.pins (usuario_id, sal, resumo) values (p_usuario, v_sal, public.resumo_pin(v_sal, p_pin))
    on conflict (usuario_id) do update set sal = excluded.sal, resumo = excluded.resumo, definido_em = now();
end $$;

-- Quem da empresa tem PIN (para a tela de usuários)
create or replace function public.usuarios_com_pin(p_empresa uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
    select p.usuario_id from public.pins p join public.perfis f on f.usuario_id = p.usuario_id
     where f.empresa_id = p_empresa and public.pode(p_empresa, 'administrar')
$$;

-- Confere o PIN de um líder/operador/admin da empresa. Devolve quem autorizou
-- (nulo se não confere: quem chama responde sem erro, para a tentativa ficar
-- gravada). Cinco erros em 10 minutos travam quem está tentando.
create or replace function public.conferir_pin(p_empresa uuid, p_pin text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_quem uuid;
begin
    if (select count(*) from public.tentativas_pin where usuario_id = auth.uid() and em > now() - interval '10 minutes') >= 5 then
        raise exception 'Muitas tentativas de PIN. Espere alguns minutos.';
    end if;
    select p.usuario_id into v_quem
      from public.pins p join public.perfis f on f.usuario_id = p.usuario_id
     where f.empresa_id = p_empresa and f.papel in ('lider', 'operador', 'admin')
       and p.resumo = public.resumo_pin(p.sal, coalesce(p_pin, ''))
     limit 1;
    if v_quem is null then
        insert into public.tentativas_pin (usuario_id) values (auth.uid());
        return null;
    end if;
    delete from public.tentativas_pin where usuario_id = auth.uid();
    return v_quem;
end $$;

create or replace function public.posto_e_meu(p_empresa uuid, p_posto text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select exists (select 1 from public.postos where empresa_id = p_empresa and id = p_posto and auth.uid() = any (usuarios))
$$;

-- Pede uma missão. Do posto: só as missões dos botões dele, sem AGV fixo.
-- Pedido igual em aberto é recusado (a não ser com p_repetir).
-- 0.26: referência e carga (o que vai no Atta) e p_idem: o tablet que ficou sem
-- internet manda de novo com a mesma chave e recebe o mesmo pedido.
drop function if exists public.criar_pedido(uuid, text, text, text, bigint, boolean, text);
create or replace function public.criar_pedido(p_empresa uuid, p_missao text, p_posto text default null,
        p_agv text default null, p_vinculo bigint default null, p_repetir boolean default false, p_pin text default null,
        p_referencia text default null, p_carga text default null, p_idem text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_papel text := public.meu_perfil_papel();
    v_prio smallint;
    v_urgente_por uuid;
    v_igual bigint;
    v_novo public.pedidos%rowtype;
begin
    if not public.pode(p_empresa, 'pedir') then raise exception 'Seu perfil não permite pedir missões.'; end if;
    if p_idem is not null then
        if p_idem !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'Chave do pedido inválida.'; end if;
        select * into v_novo from public.pedidos where empresa_id = p_empresa and idem = p_idem;
        if v_novo.id is not null then return to_jsonb(v_novo) || jsonb_build_object('ja_existia', true); end if;
    end if;
    select prioridade into v_prio from public.missoes where empresa_id = p_empresa and id = p_missao;
    if v_prio is null then raise exception 'A missão % não existe.', p_missao; end if;
    if p_posto is not null and not exists (select 1 from public.postos where empresa_id = p_empresa and id = p_posto) then
        raise exception 'O posto % não existe.', p_posto;
    end if;
    if v_papel = 'posto' then
        if p_posto is null or not public.posto_e_meu(p_empresa, p_posto) then raise exception 'Este posto não é seu.'; end if;
        if not exists (select 1 from public.postos, jsonb_array_elements(botoes) b
                        where empresa_id = p_empresa and id = p_posto and b ->> 'missao' = p_missao) then
            raise exception 'A missão % não é um botão deste posto.', p_missao;
        end if;
        p_agv := null;
    end if;
    if p_pin is not null then
        if p_posto is not null and not coalesce((select permite_urgente from public.postos where empresa_id = p_empresa and id = p_posto), false) then
            raise exception 'Este posto não aceita pedido urgente.';
        end if;
        v_urgente_por := public.conferir_pin(p_empresa, p_pin);
        if v_urgente_por is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    end if;
    if not coalesce(p_repetir, false) then
        select id into v_igual from public.pedidos
         where empresa_id = p_empresa and missao = p_missao and posto is not distinct from p_posto
           and agv_fixo is not distinct from nullif(p_agv, '') and estado in ('pendente', 'atribuido')
         limit 1;
        if v_igual is not null then
            raise exception 'Já existe um pedido igual aguardando (#%).', v_igual using hint = 'repetido';
        end if;
    end if;
    insert into public.pedidos (empresa_id, missao, posto, agv_fixo, prioridade, urgente, urgente_por, urgente_em,
                                vinculo, criado_por, criado_por_nome, referencia, carga, idem)
    values (p_empresa, p_missao, p_posto, nullif(p_agv, ''), case when v_urgente_por is null then v_prio else 3 end,
            v_urgente_por is not null, v_urgente_por, case when v_urgente_por is null then null else now() end,
            p_vinculo, auth.uid(), coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = auth.uid()), ''),
            left(btrim(coalesce(p_referencia, '')), 60), left(btrim(coalesce(p_carga, '')), 120), p_idem)
    returning * into v_novo;
    -- 0.15: pedido à mão num botão que tem programação ativa = adiantou o programado
    if p_posto is not null and exists (select 1 from public.programacoes g where g.empresa_id = p_empresa and g.posto = p_posto
                                          and g.missao = p_missao and g.ativo and not g.pausado) then
        update public.pedidos set adiantado = true where id = v_novo.id returning * into v_novo;
        insert into public.programacao_eventos (empresa_id, posto, missao, tipo, pedido, por, por_nome)
        values (p_empresa, p_posto, p_missao, 'adiantada', v_novo.id, auth.uid(), public.nome_de_quem());
    end if;
    return to_jsonb(v_novo);
end $$;

-- Urgente: líder, operador e admin direto; o tablet do posto com o PIN de um deles.
-- Responde 'ok' ou o motivo (PIN errado não é erro, para a tentativa contar).
drop function if exists public.tornar_urgente(bigint, text);
create or replace function public.tornar_urgente(p_pedido bigint, p_pin text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
    v_quem uuid;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if public.pode(v.empresa_id, 'urgente') then
        v_quem := auth.uid();
    elsif public.meu_perfil_papel() = 'posto' and public.pode(v.empresa_id, 'pedir') and public.posto_e_meu(v.empresa_id, v.posto) then
        if not coalesce((select permite_urgente from public.postos where empresa_id = v.empresa_id and id = v.posto), false) then
            raise exception 'Este posto não aceita pedido urgente.';
        end if;
        v_quem := public.conferir_pin(v.empresa_id, p_pin);
        if v_quem is null then return 'PIN não confere.'; end if;
    else
        raise exception 'Sem permissão para tornar o pedido urgente.';
    end if;
    if v.estado <> 'pendente' then raise exception 'O pedido já saiu para o AGV %; não dá mais para mudar a prioridade.', coalesce(v.agv, ''); end if;
    update public.pedidos set prioridade = 3, urgente = true, urgente_por = v_quem, urgente_em = now(), atualizado_em = now()
     where id = p_pedido;
    return 'ok';
end $$;

create or replace function public.alterar_prioridade(p_pedido bigint, p_prioridade smallint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not public.pode(v.empresa_id, 'operar') then raise exception 'Seu perfil não permite mudar a prioridade.'; end if;
    if p_prioridade not between 0 and 3 then raise exception 'Prioridade inválida.'; end if;
    if v.estado <> 'pendente' then raise exception 'O pedido já saiu para o AGV %.', coalesce(v.agv, ''); end if;
    update public.pedidos set prioridade = p_prioridade, urgente = (p_prioridade = 3),
           urgente_por = case when p_prioridade = 3 then auth.uid() end,
           urgente_em = case when p_prioridade = 3 then now() end, atualizado_em = now()
     where id = p_pedido;
end $$;

-- Cancela: operador/admin qualquer pedido que ainda não começou; o posto, os dele ainda pendentes.
create or replace function public.cancelar_pedido(p_pedido bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if public.pode(v.empresa_id, 'operar') then
        if v.estado not in ('pendente', 'atribuido') then raise exception 'O pedido já começou; cancele a missão no AGV.'; end if;
    elsif public.meu_perfil_papel() = 'posto' and public.pode(v.empresa_id, 'pedir') and public.posto_e_meu(v.empresa_id, v.posto) then
        if v.estado <> 'pendente' then raise exception 'O AGV já está a caminho; peça ao operador para cancelar.'; end if;
    else
        raise exception 'Sem permissão para cancelar.';
    end if;
    update public.pedidos set estado = 'cancelado', concluido_em = now(), atualizado_em = now(),
           motivo = 'cancelado por ' || coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = auth.uid()), '?')
     where id = p_pedido;
end $$;

-- Pedido com AGV fixo que não pode ser atendido: vira "qualquer AGV".
create or replace function public.liberar_pedido(p_pedido bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not public.pode(v.empresa_id, 'operar') then raise exception 'Seu perfil não permite liberar o pedido.'; end if;
    if v.estado <> 'pendente' then raise exception 'O pedido já saiu para o AGV %.', coalesce(v.agv, ''); end if;
    update public.pedidos set agv_fixo = null, motivo = 'liberado para automático (era do AGV ' || coalesce(v.agv_fixo, '') || ')',
           atualizado_em = now()
     where id = p_pedido;
end $$;

-- Liderança do despachante: quem chama e não há líder válido (ou já é ele) assume por 10 s.
create or replace function public.assumir_despacho(p_empresa uuid, p_sessao text, p_nome text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.despacho_lider%rowtype;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if coalesce(p_sessao, '') !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'Sessão inválida.'; end if;
    insert into public.despacho_lider (empresa_id, sessao, nome, ate)
    values (p_empresa, p_sessao, left(coalesce(p_nome, ''), 60), now() + interval '10 seconds')
    on conflict (empresa_id) do update set sessao = excluded.sessao, nome = excluded.nome, ate = excluded.ate
     where public.despacho_lider.sessao = excluded.sessao or public.despacho_lider.ate < now();
    select * into v from public.despacho_lider where empresa_id = p_empresa;
    return jsonb_build_object('lider', v.sessao = p_sessao, 'nome', v.nome, 'ate', v.ate);
end $$;

create or replace function public.e_lider_despacho(p_empresa uuid, p_sessao text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select exists (select 1 from public.despacho_lider where empresa_id = p_empresa and sessao = p_sessao and ate > now() - interval '5 seconds')
$$;

-- O despachante entrega o pedido a um AGV (só se ainda estiver pendente: dois
-- despachantes ao mesmo tempo não mandam o mesmo pedido para dois AGVs).
create or replace function public.despachar_pedido(p_pedido bigint, p_agv text, p_motivo text, p_eta integer, p_sessao text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then return false; end if;
    if not public.pode(v.empresa_id, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(v.empresa_id, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    update public.pedidos set estado = 'atribuido', agv = p_agv, motivo = left(coalesce(p_motivo, ''), 200), eta_s = p_eta,
           atribuido_em = now(), atualizado_em = now()
     where id = p_pedido and estado = 'pendente' and (agv_fixo is null or agv_fixo = p_agv);
    return found;
end $$;

-- O despachante acompanha o pedido pelo que o AGV publica.
create or replace function public.atualizar_pedido(p_pedido bigint, p_estado text, p_motivo text, p_sessao text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then return false; end if;
    if not public.pode(v.empresa_id, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(v.empresa_id, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    if not ((v.estado = 'atribuido' and p_estado in ('em_execucao', 'pendente', 'falhou', 'concluido'))
         or (v.estado = 'em_execucao' and p_estado in ('concluido', 'falhou'))) then
        return false;
    end if;
    update public.pedidos set estado = p_estado,
           motivo = case when coalesce(p_motivo, '') = '' then motivo else left(p_motivo, 200) end,
           agv = case when p_estado = 'pendente' then null else agv end,
           atribuido_em = case when p_estado = 'pendente' then null else atribuido_em end,
           iniciado_em = case when p_estado = 'em_execucao' then now() else iniciado_em end,
           concluido_em = case when p_estado in ('concluido', 'falhou') then now() else concluido_em end,
           atualizado_em = now()
     where id = p_pedido;
    return true;
end $$;

alter table public.postos enable row level security;
alter table public.pedidos enable row level security;
alter table public.despacho_lider enable row level security;
alter table public.pins enable row level security;
alter table public.tentativas_pin enable row level security;

drop policy if exists ver on public.postos;
create policy ver on public.postos for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists criar on public.postos;
create policy criar on public.postos for insert to authenticated with check (public.pode(empresa_id, 'administrar'));
drop policy if exists alterar on public.postos;
create policy alterar on public.postos for update to authenticated
    using (public.pode(empresa_id, 'administrar')) with check (public.pode(empresa_id, 'administrar'));
drop policy if exists apagar on public.postos;
create policy apagar on public.postos for delete to authenticated using (public.pode(empresa_id, 'administrar'));

-- pedidos: todos da empresa leem (o tablet vê a fila); mudança só pelas funções acima
drop policy if exists ver on public.pedidos;
create policy ver on public.pedidos for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.despacho_lider;
create policy ver on public.despacho_lider for select to authenticated using (public.pode(empresa_id, 'ver'));

revoke all on public.postos, public.pedidos, public.despacho_lider, public.pins, public.tentativas_pin from anon;
revoke all on public.pins, public.tentativas_pin from authenticated;
grant select, insert, update, delete on public.postos to authenticated;
grant select on public.pedidos, public.despacho_lider to authenticated;
revoke insert, update, delete on public.pedidos, public.despacho_lider from authenticated;

revoke execute on function public.definir_pin(uuid, text), public.usuarios_com_pin(uuid), public.conferir_pin(uuid, text),
    public.posto_e_meu(uuid, text), public.criar_pedido(uuid, text, text, text, bigint, boolean, text, text, text, text),
    public.tornar_urgente(bigint, text), public.alterar_prioridade(bigint, smallint), public.cancelar_pedido(bigint),
    public.liberar_pedido(bigint), public.assumir_despacho(uuid, text, text), public.e_lider_despacho(uuid, text),
    public.despachar_pedido(bigint, text, text, integer, text), public.atualizar_pedido(bigint, text, text, text),
    public.resumo_pin(text, text) from public, anon;
grant execute on function public.definir_pin(uuid, text), public.usuarios_com_pin(uuid),
    public.criar_pedido(uuid, text, text, text, bigint, boolean, text, text, text, text),
    public.tornar_urgente(bigint, text), public.alterar_prioridade(bigint, smallint), public.cancelar_pedido(bigint),
    public.liberar_pedido(bigint), public.assumir_despacho(uuid, text, text),
    public.despachar_pedido(bigint, text, text, integer, text), public.atualizar_pedido(bigint, text, text, text)
    to authenticated;

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        begin alter publication supabase_realtime add table public.pedidos; exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.postos;  exception when duplicate_object then null; end;
    end if;
end $$;


-- ============================================================
-- 0.14: MODELOS, MANUTENÇÃO, CÓPIAS DE CONFIGURAÇÃO, HISTÓRICO DA
-- FROTA E ALERTAS
-- ============================================================

-- ------------------------------------------------------------
-- MODELOS (catálogo do fornecedor)
-- ------------------------------------------------------------
-- O fornecedor cadastra os modelos (Atta G-O, ...) com a ficha técnica
-- que interessa à operação e libera cada modelo para as empresas que
-- usam. Cada empresa só vê os modelos liberados para ela. O link da
-- documentação (desenhos, FEA, esquema elétrico) fica numa tabela à
-- parte, que só o fornecedor lê; administrador e manutenção recebem o
-- link pela função documentacao_modelo.

create table if not exists public.modelos (
    id             text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,31}$'),
    nome           text not null check (length(btrim(nome)) between 2 and 40),
    modulo         text not null check (modulo in ('G', 'T', 'R', 'E')),   -- garra, rebocador, roletes, elevação
    guiamento      text not null default 'O' check (guiamento in ('O', 'M', 'L')),   -- óptico, magnético, LiDAR
    descricao      text not null default '' check (length(descricao) <= 400),
    ficha          jsonb not null default '{}'::jsonb check (jsonb_typeof(ficha) = 'object' and length(ficha::text) <= 20000),
    -- parâmetros do firmware que valem para o modelo (ponto de partida de um AGV novo)
    parametros     jsonb not null default '{}'::jsonb check (jsonb_typeof(parametros) = 'object' and length(parametros::text) <= 20000),
    foto           text not null default '' check (length(foto) <= 400000),
    ativo          boolean not null default true,
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null
);
drop trigger if exists carimbar on public.modelos;
create trigger carimbar before insert or update on public.modelos for each row execute function public.carimbar();

create table if not exists public.modelos_empresas (
    modelo_id   text not null references public.modelos (id) on delete cascade on update cascade,
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    primary key (modelo_id, empresa_id)
);

create table if not exists public.modelos_docs (
    modelo_id      text primary key references public.modelos (id) on delete cascade on update cascade,
    url            text not null check (url ~ '^https?://\S+$' and length(url) <= 600),
    atualizado_em  timestamptz not null default now()
);

alter table public.agvs add column if not exists modelo text references public.modelos (id) on update cascade on delete set null;
alter table public.agvs add column if not exists serie text check (serie is null or length(serie) <= 40);

-- O modelo do AGV tem de estar liberado para a empresa (o fornecedor libera na hora)
create or replace function public.conferir_modelo_agv() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if new.modelo is null then return new; end if;
    if exists (select 1 from public.modelos_empresas where modelo_id = new.modelo and empresa_id = new.empresa_id) then
        return new;
    end if;
    if public.e_fornecedor() then
        insert into public.modelos_empresas (modelo_id, empresa_id) values (new.modelo, new.empresa_id) on conflict do nothing;
        return new;
    end if;
    raise exception 'O modelo % não está liberado para esta empresa. Peça ao fornecedor.', new.modelo;
end $$;
drop trigger if exists conferir_modelo on public.agvs;
create trigger conferir_modelo before insert or update of modelo on public.agvs
    for each row execute function public.conferir_modelo_agv();

create or replace function public.documentacao_modelo(p_empresa uuid, p_modelo text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not (public.e_fornecedor() or (public.pode(p_empresa, 'documentacao')
            and exists (select 1 from public.modelos_empresas where modelo_id = p_modelo and empresa_id = p_empresa))) then
        return null;
    end if;
    return (select url from public.modelos_docs where modelo_id = p_modelo);
end $$;

-- Primeiro modelo: o protótipo. "a medir" = ainda não medido no protótipo.
insert into public.modelos (id, nome, modulo, guiamento, descricao, ficha, parametros)
values ('atta-g-o', 'Atta G-O', 'G', 'O',
        'Garra que ergue o carrinho por baixo, guiado por fita óptica no chão. Protótipo funcional (TCC).',
        '{"comprimento_mm": "a medir", "largura_mm": "a medir", "altura_mm": "a medir", "giro_diametro_mm": "a medir",
          "corredor_min_mm": "a medir", "massa_kg": 5, "vel_max_ms": 0.10, "vel_lateral_ms": 0.03, "aceleracao_ms2": 0.20,
          "parada_mm": "a medir", "rampa_max_pct": 0, "motor": "4 × NEMA 17 (passo)", "torque_nm": 0.52, "raio_roda_m": 0.036,
          "rodas": "4 mecanum", "carga_kg": 10, "indexacao": "Garra por baixo do carrinho (fuso TR8x8)",
          "garra_curso_mm": "a medir", "garra_altura_min_mm": "a medir", "garra_altura_max_mm": "a medir",
          "garra_tempo_s": "a medir", "garra_orientacao": "Frente do AGV", "garra_lados": "Entra por baixo, pela frente",
          "torque_elevacao_nm": 0.52, "fuso": "TR8x8 (avanço 8 mm)", "guiamento": "Fita óptica no chão (QTR-8A) e tags RFID nos pontos",
          "precisao_parada_mm": "a medir", "sensores": "QTR-8A (linha), 2 × VL53L0X (frente), leitor RFID",
          "cobertura": "Frente, até ~1,2 m", "energia": "a definir", "autonomia_h": "a medir", "recarga": "a definir",
          "piso": "Liso e plano, fita contrastante", "desnivel_max_mm": "a medir"}'::jsonb,
        '{"RAIO_RODA": 0.036, "VELOCIDADE_MAXIMA": 0.10, "ACELERACAO_LINEAR": 0.20}'::jsonb)
on conflict (id) do nothing;

alter table public.modelos enable row level security;
alter table public.modelos_empresas enable row level security;
alter table public.modelos_docs enable row level security;

drop policy if exists ver on public.modelos;
create policy ver on public.modelos for select to authenticated
    using (public.e_fornecedor() or exists (select 1 from public.modelos_empresas me
            where me.modelo_id = modelos.id and me.empresa_id = public.minha_empresa() and public.pode(me.empresa_id, 'ver')));
drop policy if exists fornecedor on public.modelos;
create policy fornecedor on public.modelos for all to authenticated
    using (public.e_fornecedor()) with check (public.e_fornecedor());

drop policy if exists ver on public.modelos_empresas;
create policy ver on public.modelos_empresas for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists fornecedor on public.modelos_empresas;
create policy fornecedor on public.modelos_empresas for all to authenticated
    using (public.e_fornecedor()) with check (public.e_fornecedor());

drop policy if exists fornecedor on public.modelos_docs;
create policy fornecedor on public.modelos_docs for all to authenticated
    using (public.e_fornecedor()) with check (public.e_fornecedor());


-- ------------------------------------------------------------
-- MANUTENÇÃO
-- ------------------------------------------------------------
-- AGV em manutenção sai do despacho e da rotina, os alertas dele
-- ficam mudos e o tempo conta como parada planejada. Uma linha por
-- manutenção (aberta = sem fim); o histórico fica.

create table if not exists public.manutencoes (
    id              bigint generated always as identity primary key,
    empresa_id      uuid not null references public.empresas (id) on delete cascade,
    agv             text not null,
    motivo          text not null check (length(btrim(motivo)) between 2 and 200),
    previsao        timestamptz,
    fora_da_linha   boolean not null default false,
    ponto           text not null default '',
    inicio          timestamptz not null default now(),
    fim             timestamptz,
    aberta_por      uuid references auth.users (id) on delete set null,
    aberta_por_nome text not null default '',
    encerrada_por   uuid references auth.users (id) on delete set null,
    encerrada_por_nome text not null default '',
    nota_fim        text not null default '' check (length(nota_fim) <= 300)
);
create unique index if not exists manutencoes_aberta on public.manutencoes (empresa_id, agv) where fim is null;
create index if not exists manutencoes_empresa on public.manutencoes (empresa_id, inicio desc);

create or replace function public.nome_de_quem() returns text
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = auth.uid()), '')
$$;

-- Põe o AGV em manutenção (ou muda motivo, previsão e "fora da linha" da que está aberta)
create or replace function public.abrir_manutencao(p_empresa uuid, p_agv text, p_motivo text, p_previsao timestamptz,
        p_fora_da_linha boolean, p_ponto text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.manutencoes%rowtype;
begin
    if not public.pode(p_empresa, 'manutencao') then raise exception 'Seu perfil não permite pôr AGVs em manutenção.'; end if;
    if not exists (select 1 from public.agvs where empresa_id = p_empresa and id = p_agv) then
        raise exception 'AGV % não cadastrado.', p_agv;
    end if;
    if length(btrim(coalesce(p_motivo, ''))) < 2 then raise exception 'Escreva o motivo da manutenção.'; end if;
    update public.manutencoes set motivo = left(btrim(p_motivo), 200), previsao = p_previsao,
           fora_da_linha = coalesce(p_fora_da_linha, false)
     where empresa_id = p_empresa and agv = p_agv and fim is null
    returning * into v;
    if v.id is null then
        insert into public.manutencoes (empresa_id, agv, motivo, previsao, fora_da_linha, ponto, aberta_por, aberta_por_nome)
        values (p_empresa, p_agv, left(btrim(p_motivo), 200), p_previsao, coalesce(p_fora_da_linha, false),
                left(coalesce(p_ponto, ''), 40), auth.uid(), public.nome_de_quem())
        returning * into v;
    end if;
    return to_jsonb(v);
end $$;

create or replace function public.encerrar_manutencao(p_empresa uuid, p_agv text, p_nota text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.manutencoes%rowtype;
begin
    if not public.pode(p_empresa, 'manutencao') then raise exception 'Seu perfil não permite tirar AGVs da manutenção.'; end if;
    update public.manutencoes set fim = now(), encerrada_por = auth.uid(), encerrada_por_nome = public.nome_de_quem(),
           nota_fim = left(coalesce(p_nota, ''), 300)
     where empresa_id = p_empresa and agv = p_agv and fim is null
    returning * into v;
    return to_jsonb(v);
end $$;


-- ------------------------------------------------------------
-- CÓPIAS DA CONFIGURAÇÃO DE CADA AGV
-- ------------------------------------------------------------
-- Cada vez que os parâmetros de um AGV mudam, o site guarda uma cópia
-- (as 20 últimas por AGV). Serve para voltar atrás e para uma placa
-- nova ou com a memória apagada. A calibração do QTR não entra (é de
-- cada sensor e do piso).

create table if not exists public.copias_config (
    id              bigint generated always as identity primary key,
    empresa_id      uuid not null references public.empresas (id) on delete cascade,
    agv             text not null,
    criada_em       timestamptz not null default now(),
    criada_por      uuid references auth.users (id) on delete set null,
    criada_por_nome text not null default '',
    origem          text not null default 'agv' check (origem in ('agv', 'restaurada', 'modelo', 'importada')),
    firmware        text not null default '',
    placa           text not null default '',
    resumo          text not null default '',
    parametros      jsonb not null check (jsonb_typeof(parametros) = 'object' and length(parametros::text) <= 20000)
);
create index if not exists copias_config_agv on public.copias_config (empresa_id, agv, criada_em desc);

-- Guarda se for diferente da última cópia do AGV. Responde {gravada, id, resumo}.
create or replace function public.guardar_copia_config(p_empresa uuid, p_agv text, p_parametros jsonb,
        p_firmware text default '', p_placa text default '', p_origem text default 'agv') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_ultima public.copias_config%rowtype;
    v_mudou text[];
    v_id bigint;
    v_resumo text;
begin
    if not public.pode(p_empresa, 'copiar_config') then raise exception 'Sem permissão para guardar a configuração.'; end if;
    if p_parametros is null or jsonb_typeof(p_parametros) <> 'object' or p_parametros = '{}'::jsonb then
        raise exception 'Configuração vazia.';
    end if;
    if not exists (select 1 from public.agvs where empresa_id = p_empresa and id = p_agv) then
        raise exception 'AGV % não cadastrado.', p_agv;
    end if;
    perform pg_advisory_xact_lock(hashtext(p_empresa::text || '/' || p_agv));
    select * into v_ultima from public.copias_config where empresa_id = p_empresa and agv = p_agv
     order by criada_em desc, id desc limit 1;
    if v_ultima.id is not null and v_ultima.parametros = p_parametros and v_ultima.placa = coalesce(p_placa, '') then
        return jsonb_build_object('gravada', false, 'id', v_ultima.id);
    end if;
    if v_ultima.id is not null then
        select array_agg(k order by k) into v_mudou from (
            select key as k from jsonb_each(p_parametros) n
             where (v_ultima.parametros -> n.key) is distinct from n.value
            union
            select key from jsonb_each(v_ultima.parametros) a where not (p_parametros ? a.key)
        ) x;
        v_resumo := case when coalesce(array_length(v_mudou, 1), 0) = 0 then 'outra placa'
                         when array_length(v_mudou, 1) <= 4 then array_to_string(v_mudou, ', ')
                         else array_to_string(v_mudou[1:4], ', ') || ' e mais ' || (array_length(v_mudou, 1) - 4) end;
    else
        v_resumo := 'primeira cópia';
    end if;
    insert into public.copias_config (empresa_id, agv, criada_por, criada_por_nome, origem, firmware, placa, resumo, parametros)
    values (p_empresa, p_agv, auth.uid(), public.nome_de_quem(),
            case when p_origem in ('agv', 'restaurada', 'modelo', 'importada') then p_origem else 'agv' end,
            left(coalesce(p_firmware, ''), 20), left(coalesce(p_placa, ''), 32), left(v_resumo, 200), p_parametros)
    returning id into v_id;
    delete from public.copias_config where id in (
        select id from public.copias_config where empresa_id = p_empresa and agv = p_agv
         order by criada_em desc, id desc offset 20);
    return jsonb_build_object('gravada', true, 'id', v_id, 'resumo', v_resumo);
end $$;


-- ------------------------------------------------------------
-- HISTÓRICO DA FROTA (para os Indicadores)
-- ------------------------------------------------------------
-- A aba que despacha (líder) grava quando o estado de um AGV muda e os
-- eventos que os AGVs publicam. Os pedidos já têm os próprios horários.

create table if not exists public.estados_frota (
    id          bigint generated always as identity primary key,
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    agv         text not null,
    em          timestamptz not null,
    estado      text not null check (estado in ('missao', 'pronto', 'atencao', 'falha', 'emergencia', 'offline',
                                                 'desligado', 'manutencao', 'fora_turno')),
    ponto       text not null default '',
    missao      text not null default ''
);
create index if not exists estados_frota_empresa on public.estados_frota (empresa_id, em);
create index if not exists estados_frota_agv on public.estados_frota (empresa_id, agv, em desc);

create table if not exists public.eventos_frota (
    id          bigint generated always as identity primary key,
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    agv         text not null,
    em          timestamptz not null,
    categoria   text not null default '',
    evento      text not null default '',
    mensagem    text not null default '',
    ponto       text not null default ''
);
create index if not exists eventos_frota_empresa on public.eventos_frota (empresa_id, em);

-- 0.37: o caminho de cada Atta (cada ponto por onde passou), para o replay do turno.
-- Fica 30 dias (a aba que despacha apaga o mais velho de vez em quando).
create table if not exists public.trajetos_frota (
    id          bigint generated always as identity primary key,
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    agv         text not null,
    em          timestamptz not null,
    ponto       text not null
);
create index if not exists trajetos_frota_empresa on public.trajetos_frota (empresa_id, em);
alter table public.trajetos_frota enable row level security;
drop policy if exists ver on public.trajetos_frota;
create policy ver on public.trajetos_frota for select to authenticated using (public.pode(empresa_id, 'ver'));
revoke all on public.trajetos_frota from anon;
revoke insert, update, delete on public.trajetos_frota from authenticated;
grant select on public.trajetos_frota to authenticated;

-- Lote da aba líder: {estados: [{agv, em, estado, ponto, missao}], eventos: [{agv, em, categoria, evento, mensagem, ponto}]}
-- 0.37: e trajetos: [{agv, em, ponto}]
create or replace function public.registrar_frota(p_empresa uuid, p_sessao text, p_lote jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    n1 integer := 0;
    n2 integer := 0;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    if jsonb_array_length(coalesce(p_lote -> 'estados', '[]')) + jsonb_array_length(coalesce(p_lote -> 'eventos', '[]')) > 400
       or jsonb_array_length(coalesce(p_lote -> 'trajetos', '[]')) > 1500 then
        raise exception 'Lote grande demais.';
    end if;
    insert into public.trajetos_frota (empresa_id, agv, em, ponto)
    select p_empresa, left(x.agv, 12), least(coalesce(x.em, now()), now()), left(x.ponto, 40)
      from jsonb_to_recordset(coalesce(p_lote -> 'trajetos', '[]')) as x(agv text, em timestamptz, ponto text)
     where x.agv is not null and coalesce(x.ponto, '') <> '';
    -- de vez em quando, o que passou de 30 dias sai
    if random() < 0.01 then delete from public.trajetos_frota where empresa_id = p_empresa and em < now() - interval '30 days'; end if;
    insert into public.estados_frota (empresa_id, agv, em, estado, ponto, missao)
    select p_empresa, left(x.agv, 12), least(coalesce(x.em, now()), now()), x.estado, left(coalesce(x.ponto, ''), 40), left(coalesce(x.missao, ''), 16)
      from jsonb_to_recordset(coalesce(p_lote -> 'estados', '[]')) as x(agv text, em timestamptz, estado text, ponto text, missao text)
     where x.agv is not null and x.estado in ('missao', 'pronto', 'atencao', 'falha', 'emergencia', 'offline', 'desligado', 'manutencao', 'fora_turno');
    get diagnostics n1 = row_count;
    insert into public.eventos_frota (empresa_id, agv, em, categoria, evento, mensagem, ponto)
    select p_empresa, left(x.agv, 12), least(coalesce(x.em, now()), now()), left(coalesce(x.categoria, ''), 20),
           left(coalesce(x.evento, ''), 40), left(coalesce(x.mensagem, ''), 200), left(coalesce(x.ponto, ''), 40)
      from jsonb_to_recordset(coalesce(p_lote -> 'eventos', '[]')) as x(agv text, em timestamptz, categoria text, evento text, mensagem text, ponto text)
     where x.agv is not null;
    get diagnostics n2 = row_count;
    return n1 + n2;
end $$;


-- ------------------------------------------------------------
-- ALERTAS POR E-MAIL
-- ------------------------------------------------------------
-- verificar_alertas() abre e fecha alertas; o envio do e-mail e o
-- agendamento (a cada minuto) estão no 03_alertas.sql, que precisa das
-- extensões pg_cron e pg_net e da chave do Resend no Vault.

create table if not exists public.alertas_config (
    empresa_id         uuid primary key references public.empresas (id) on delete cascade,
    ativo              boolean not null default false,
    emails             text[] not null default '{}' check (cardinality(emails) <= 5),
    pedido_espera_min  integer not null default 10 check (pedido_espera_min between 2 and 240),
    atualizado_em      timestamptz not null default now()
);

create table if not exists public.alertas (
    id            bigint generated always as identity primary key,
    empresa_id    uuid not null references public.empresas (id) on delete cascade,
    chave         text not null,
    tipo          text not null,
    agv           text,
    titulo        text not null,
    texto         text not null default '',
    aberto_em     timestamptz not null default now(),
    resolvido_em  timestamptz,
    avisado       boolean not null default false,
    avisado_fim   boolean not null default false
);
create unique index if not exists alertas_abertos on public.alertas (empresa_id, chave) where resolvido_em is null;
create index if not exists alertas_empresa on public.alertas (empresa_id, aberto_em desc);

create or replace function public.salvar_alertas_config(p_empresa uuid, p_ativo boolean, p_emails text[], p_espera integer)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_emails text[];
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador muda os alertas.'; end if;
    select coalesce(array_agg(distinct lower(btrim(e))), '{}') into v_emails
      from unnest(coalesce(p_emails, '{}')) e where btrim(e) <> '';
    if exists (select 1 from unnest(v_emails) e where e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then raise exception 'E-mail inválido.'; end if;
    if cardinality(v_emails) > 5 then raise exception 'No máximo 5 e-mails.'; end if;
    insert into public.alertas_config (empresa_id, ativo, emails, pedido_espera_min, atualizado_em)
    values (p_empresa, coalesce(p_ativo, false), v_emails, greatest(2, least(240, coalesce(p_espera, 10))), now())
    on conflict (empresa_id) do update set ativo = excluded.ativo, emails = excluded.emails,
        pedido_espera_min = excluded.pedido_espera_min, atualizado_em = now();
end $$;

-- O AGV está dentro do turno agora? null = sem turno configurado (não dá para saber)
create or replace function public.agv_em_turno(p_rotina jsonb, p_agora timestamptz default now()) returns boolean
language plpgsql stable set search_path = public, pg_temp as $$
declare
    t jsonb := p_rotina -> 'turno';
    v_fuso integer := -3;
    v_local timestamp;
    v_dia integer;
    v_min integer;
    v_ini integer;
    v_fim integer;
    v_dias integer[];
begin
    if t is null or not coalesce((t ->> 'ativo')::boolean, false) then return null; end if;
    if coalesce(p_rotina ->> 'fuso', '') ~ '^<[+-][0-9]{2}>' then
        v_fuso := substring(p_rotina ->> 'fuso' from '^<([+-][0-9]{2})>')::integer;
    end if;
    v_local := (p_agora at time zone 'UTC') + make_interval(hours => v_fuso);
    v_dia := extract(dow from v_local)::integer;
    v_min := extract(hour from v_local)::integer * 60 + extract(minute from v_local)::integer;
    begin
        v_ini := split_part(t ->> 'inicio', ':', 1)::integer * 60 + split_part(t ->> 'inicio', ':', 2)::integer;
        v_fim := split_part(t ->> 'fim', ':', 1)::integer * 60 + split_part(t ->> 'fim', ':', 2)::integer;
    exception when others then return null;
    end;
    select coalesce(array_agg(x::integer), '{}') into v_dias from jsonb_array_elements_text(coalesce(t -> 'dias', '[]')) x;
    if v_ini = v_fim then return false; end if;
    if v_ini < v_fim then return v_dia = any (v_dias) and v_min >= v_ini and v_min < v_fim; end if;
    return (v_dia = any (v_dias) and v_min >= v_ini) or (((v_dia + 6) % 7) = any (v_dias) and v_min < v_fim);
end $$;

-- Abre o que está acontecendo e fecha o que passou. Um aviso quando abre e outro quando resolve.
create or replace function public.verificar_alertas(p_agora timestamptz default now()) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    c record;
    a record;
    v_cond jsonb;
    v_mudou integer := 0;
    v_tem_turno boolean;
begin
    -- 0.23: também as empresas que só ligaram os alertas de bateria
    for c in select e.id as empresa_id, e.nome as empresa_nome, coalesce(ac.ativo, false) as ativo, coalesce(ac.pedido_espera_min, 10) as pedido_espera_min
               from public.empresas e left join public.alertas_config ac on ac.empresa_id = e.id
              where e.ativa and (coalesce(ac.ativo, false) or exists (select 1 from public.bateria_config b where b.empresa_id = e.id
                                    and coalesce((b.dados -> 'alertas' ->> 'ativo')::boolean, false))) loop
        -- condições verdadeiras agora: {chave: {tipo, agv, titulo, texto}}
        v_cond := '{}'::jsonb;
        if c.ativo then

        -- último estado de cada AGV (sem os que estão em manutenção)
        for a in
            select distinct on (s.agv) s.agv, s.estado, s.em, s.ponto, g.nome, g.rotina
              from public.estados_frota s
              join public.agvs g on g.empresa_id = s.empresa_id and g.id = s.agv
             where s.empresa_id = c.empresa_id and s.em > p_agora - interval '7 days'
               and not exists (select 1 from public.manutencoes m where m.empresa_id = s.empresa_id and m.agv = s.agv and m.fim is null)
             order by s.agv, s.em desc, s.id desc
        loop
            if a.estado in ('emergencia', 'falha') and a.em < p_agora - interval '2 minutes' then
                v_cond := v_cond || jsonb_build_object('parado:' || a.agv, jsonb_build_object(
                    'tipo', a.estado, 'agv', a.agv,
                    'titulo', format('AGV %s %s em %s há mais de 2 min', a.agv, a.nome, case when a.estado = 'emergencia' then 'emergência' else 'falha' end),
                    'texto', format('Desde %s%s.', to_char(a.em at time zone 'America/Sao_Paulo', 'HH24:MI'),
                                    case when a.ponto <> '' then ', no ponto ' || a.ponto else '' end)));
            elsif a.estado = 'offline' and a.em < p_agora - interval '3 minutes' and public.agv_em_turno(a.rotina, p_agora) then
                v_cond := v_cond || jsonb_build_object('sinal:' || a.agv, jsonb_build_object(
                    'tipo', 'sem_sinal', 'agv', a.agv,
                    'titulo', format('AGV %s %s sem sinal dentro do turno', a.agv, a.nome),
                    'texto', format('Sem notícias desde %s%s.', to_char(a.em at time zone 'America/Sao_Paulo', 'HH24:MI'),
                                    case when a.ponto <> '' then '; último ponto ' || a.ponto else '' end)));
            end if;
        end loop;

        -- pedido esperando demais
        for a in select p.id, p.missao, p.posto, p.criado_em, p.motivo from public.pedidos p
                  where p.empresa_id = c.empresa_id and p.estado = 'pendente'
                    and p.criado_em < p_agora - make_interval(mins => c.pedido_espera_min)
                  order by p.criado_em limit 10 loop
            v_cond := v_cond || jsonb_build_object('pedido:' || a.id, jsonb_build_object(
                'tipo', 'pedido', 'agv', null,
                'titulo', format('Pedido #%s (%s%s) esperando há mais de %s min', a.id, a.missao,
                                 case when a.posto is not null then ', posto ' || a.posto else '' end, c.pedido_espera_min),
                'texto', coalesce(nullif(a.motivo, ''), 'Sem AGV disponível.')));
        end loop;

        -- ninguém supervisionando (nenhuma aba despachando) com AGV dentro do turno ou pedido na fila
        select exists (select 1 from public.agvs g where g.empresa_id = c.empresa_id and coalesce(public.agv_em_turno(g.rotina, p_agora), false)
                        and not exists (select 1 from public.manutencoes m where m.empresa_id = g.empresa_id and m.agv = g.id and m.fim is null))
            or exists (select 1 from public.pedidos p where p.empresa_id = c.empresa_id and p.estado = 'pendente')
          into v_tem_turno;
        if v_tem_turno and not exists (select 1 from public.despacho_lider l where l.empresa_id = c.empresa_id and l.ate > p_agora - interval '5 minutes')
           and exists (select 1 from public.despacho_lider l where l.empresa_id = c.empresa_id) then
            v_cond := v_cond || jsonb_build_object('supervisao', jsonb_build_object(
                'tipo', 'supervisao', 'agv', null,
                'titulo', 'Supervisão sem notícias há mais de 5 min',
                'texto', 'Nenhum supervisório nem tablet aberto despachando. Os pedidos esperam na fila e o histórico não é gravado.'));
        end if;
        end if;
        -- 0.23: bateria (crítica, falha de carga, temperatura, saúde)
        v_cond := v_cond || public.condicoes_bateria(c.empresa_id, p_agora);

        -- abre os novos
        insert into public.alertas (empresa_id, chave, tipo, agv, titulo, texto, aberto_em)
        select c.empresa_id, k.key, k.value ->> 'tipo', k.value ->> 'agv', k.value ->> 'titulo', coalesce(k.value ->> 'texto', ''), p_agora
          from jsonb_each(v_cond) k
         where not exists (select 1 from public.alertas x where x.empresa_id = c.empresa_id and x.chave = k.key and x.resolvido_em is null);
        get diagnostics v_mudou = row_count;

        -- fecha os que passaram
        update public.alertas set resolvido_em = p_agora
         where empresa_id = c.empresa_id and resolvido_em is null and not (v_cond ? chave);
    end loop;
    return v_mudou;
end $$;


-- ------------------------------------------------------------
-- REGRAS DE ACESSO (0.14)
-- ------------------------------------------------------------

alter table public.manutencoes enable row level security;
alter table public.copias_config enable row level security;
alter table public.estados_frota enable row level security;
alter table public.eventos_frota enable row level security;
alter table public.alertas_config enable row level security;
alter table public.alertas enable row level security;

drop policy if exists ver on public.manutencoes;
create policy ver on public.manutencoes for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.copias_config;
create policy ver on public.copias_config for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.estados_frota;
create policy ver on public.estados_frota for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.eventos_frota;
create policy ver on public.eventos_frota for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.alertas_config;
create policy ver on public.alertas_config for select to authenticated using (public.pode(empresa_id, 'administrar'));
drop policy if exists ver on public.alertas;
create policy ver on public.alertas for select to authenticated using (public.pode(empresa_id, 'ver'));

revoke all on public.modelos, public.modelos_empresas, public.modelos_docs, public.manutencoes, public.copias_config,
              public.estados_frota, public.eventos_frota, public.alertas_config, public.alertas from anon;
grant select, insert, update, delete on public.modelos, public.modelos_empresas, public.modelos_docs to authenticated;
grant select on public.manutencoes, public.copias_config, public.estados_frota, public.eventos_frota,
                public.alertas_config, public.alertas to authenticated;
revoke insert, update, delete on public.manutencoes, public.copias_config, public.estados_frota, public.eventos_frota,
                public.alertas_config, public.alertas from authenticated;

revoke execute on function public.documentacao_modelo(uuid, text), public.abrir_manutencao(uuid, text, text, timestamptz, boolean, text),
    public.encerrar_manutencao(uuid, text, text), public.guardar_copia_config(uuid, text, jsonb, text, text, text),
    public.registrar_frota(uuid, text, jsonb), public.salvar_alertas_config(uuid, boolean, text[], integer),
    public.verificar_alertas(timestamptz), public.agv_em_turno(jsonb, timestamptz), public.nome_de_quem(),
    public.conferir_modelo_agv() from public, anon;
grant execute on function public.documentacao_modelo(uuid, text), public.abrir_manutencao(uuid, text, text, timestamptz, boolean, text),
    public.encerrar_manutencao(uuid, text, text), public.guardar_copia_config(uuid, text, jsonb, text, text, text),
    public.registrar_frota(uuid, text, jsonb), public.salvar_alertas_config(uuid, boolean, text[], integer)
    to authenticated;
revoke execute on function public.verificar_alertas(timestamptz) from authenticated;

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        begin alter publication supabase_realtime add table public.manutencoes; exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.modelos;     exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.alertas;     exception when duplicate_object then null; end;
    end if;
end $$;


-- ============================================================
-- PROGRAMAÇÃO (0.15): pedidos que saem sozinhos
-- ============================================================
-- Cada botão de um posto (posto + missão) pode pedir sozinho:
--   consumo    o material dura X min: pede de novo para o próximo chegar
--              antes de acabar (o relógio começa quando o pedido termina)
--   intervalo  a cada X min
--   horarios   em horários fixos
-- Só dentro da janela (início, fim, dias). Nunca mais de um pedido em
-- aberto por botão. Quem cria o pedido é a aba que despacha (líder),
-- pela função criar_pedido_programado. Operador e administrador
-- programam; o posto (o tablet dele), o líder, o operador e o
-- administrador pausam, retomam e pulam. Tudo fica registrado.

alter table public.pedidos add column if not exists origem text not null default 'manual';
alter table public.pedidos add column if not exists devido_em timestamptz;
alter table public.pedidos add column if not exists acaba_em timestamptz;
alter table public.pedidos add column if not exists adiantado boolean not null default false;
alter table public.pedidos drop constraint if exists pedidos_origem_check;
-- 0.26: MES/ERP. 0.40: a lista final já aqui (rodar o arquivo de novo num banco com viagens não pode falhar)
alter table public.pedidos add constraint pedidos_origem_check check (origem in ('manual', 'programado', 'integracao', 'viagem'));

-- Pessoas do posto (opcional, por posto): nome, matrícula e PIN, sem conta no Eciton
alter table public.postos add column if not exists pin_pessoal boolean not null default false;

create table if not exists public.programacoes (
    empresa_id      uuid not null references public.empresas (id) on delete cascade,
    posto           text not null,
    missao          text not null,
    ativo           boolean not null default true,
    modo            text not null default 'consumo' check (modo in ('consumo', 'intervalo', 'horarios')),
    dura_min        numeric(6,1) check (dura_min is null or dura_min between 0.5 and 1440),
    folga_min       numeric(6,1) not null default 1 check (folga_min between 0 and 600),
    intervalo_min   numeric(6,1) check (intervalo_min is null or intervalo_min between 1 and 1440),
    horarios        text[] not null default '{}',
    inicio          text not null default '07:00' check (inicio ~ '^[0-2][0-9]:[0-5][0-9]$'),
    fim             text not null default '17:00' check (fim ~ '^[0-2][0-9]:[0-5][0-9]$'),
    dias            smallint[] not null default '{1,2,3,4,5}',
    fuso            text not null default 'America/Sao_Paulo',
    primeiro        text not null default 'janela' check (primeiro in ('janela', 'manual')),
    pausado         boolean not null default false,
    pausado_em      timestamptz,
    pausado_por_nome text not null default '',
    pausa_motivo    text not null default '',
    pular_proximo   boolean not null default false,
    pulado_em       timestamptz,
    atualizado_em   timestamptz not null default now(),
    atualizado_por  uuid references auth.users (id) on delete set null,
    primary key (empresa_id, posto, missao),
    foreign key (empresa_id, posto) references public.postos (empresa_id, id) on delete cascade on update cascade
);

create table if not exists public.programacao_eventos (
    id          bigint generated always as identity primary key,
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    posto       text not null,
    missao      text not null,
    em          timestamptz not null default now(),
    tipo        text not null check (tipo in ('criada', 'editada', 'desligada', 'pausada', 'retomada', 'pulada',
                                              'pulou', 'adiantada', 'pedido')),
    motivo      text not null default '',
    pedido      bigint,
    por         uuid references auth.users (id) on delete set null,
    por_nome    text not null default '',
    pessoa      text not null default ''
);
create index if not exists programacao_eventos_em on public.programacao_eventos (empresa_id, em desc);

create table if not exists public.pessoas_posto (
    id          bigint generated always as identity primary key,
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    posto       text not null,
    nome        text not null check (length(btrim(nome)) between 1 and 60),
    matricula   text not null default '' check (length(matricula) <= 20),
    sal         text not null,
    resumo      text not null,
    criado_em   timestamptz not null default now(),
    foreign key (empresa_id, posto) references public.postos (empresa_id, id) on delete cascade on update cascade
);
create table if not exists public.tentativas_pin_posto (
    empresa_id uuid not null,
    posto      text not null,
    em         timestamptz not null default now()
);

-- Confere o PIN de uma pessoa do posto. Devolve "Nome (matr. 123)" ou null.
-- Cinco erros em 10 minutos travam o posto por um tempo.
create or replace function public.conferir_pin_pessoa(p_empresa uuid, p_posto text, p_pin text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pessoas_posto%rowtype;
begin
    if (select count(*) from public.tentativas_pin_posto where empresa_id = p_empresa and posto = p_posto and em > now() - interval '10 minutes') >= 5 then
        raise exception 'Muitas tentativas de PIN. Espere alguns minutos.';
    end if;
    select * into v from public.pessoas_posto
     where empresa_id = p_empresa and posto = p_posto and resumo = public.resumo_pin(sal, coalesce(p_pin, '')) limit 1;
    if v.id is null then
        insert into public.tentativas_pin_posto (empresa_id, posto) values (p_empresa, p_posto);
        return null;
    end if;
    delete from public.tentativas_pin_posto where empresa_id = p_empresa and posto = p_posto;
    return v.nome || case when v.matricula <> '' then ' (matr. ' || v.matricula || ')' else '' end;
end $$;

-- Administrador cadastra (ou troca o PIN de) uma pessoa do posto. Responde o id.
create or replace function public.salvar_pessoa_posto(p_empresa uuid, p_posto text, p_id bigint, p_nome text, p_matricula text, p_pin text)
returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_sal text := replace(gen_random_uuid()::text, '-', '');
    v_id bigint;
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador cadastra as pessoas do posto.'; end if;
    if p_pin is not null and p_pin !~ '^[0-9]{4,8}$' then raise exception 'O PIN tem de 4 a 8 números.'; end if;
    if p_pin is not null and exists (select 1 from public.pessoas_posto where empresa_id = p_empresa and posto = p_posto
                                        and id is distinct from p_id and resumo = public.resumo_pin(sal, p_pin)) then
        raise exception 'Outra pessoa deste posto já usa esse PIN.';
    end if;
    if p_id is null then
        if p_pin is null then raise exception 'Defina o PIN da pessoa.'; end if;
        insert into public.pessoas_posto (empresa_id, posto, nome, matricula, sal, resumo)
        values (p_empresa, p_posto, btrim(p_nome), left(coalesce(btrim(p_matricula), ''), 20), v_sal, public.resumo_pin(v_sal, p_pin))
        returning id into v_id;
    else
        update public.pessoas_posto set nome = btrim(p_nome), matricula = left(coalesce(btrim(p_matricula), ''), 20),
               sal = case when p_pin is null then sal else v_sal end,
               resumo = case when p_pin is null then resumo else public.resumo_pin(v_sal, p_pin) end
         where id = p_id and empresa_id = p_empresa and posto = p_posto returning id into v_id;
        if v_id is null then raise exception 'Pessoa não encontrada.'; end if;
    end if;
    return v_id;
end $$;

create or replace function public.remover_pessoa_posto(p_empresa uuid, p_id bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador cadastra as pessoas do posto.'; end if;
    delete from public.pessoas_posto where id = p_id and empresa_id = p_empresa;
end $$;

-- Quem pode pausar, retomar e pular: operador, administrador, líder e o próprio posto
create or replace function public.pode_pausar_programacao(p_empresa uuid, p_posto text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select public.pode(p_empresa, 'operar') or (public.pode(p_empresa, 'ver') and public.meu_perfil_papel() = 'lider')
        or (public.meu_perfil_papel() = 'posto' and public.pode(p_empresa, 'ver') and public.posto_e_meu(p_empresa, p_posto))
$$;

-- Operador e administrador criam, mudam ou desligam a programação de um botão
create or replace function public.salvar_programacao(p_empresa uuid, p_posto text, p_missao text, p_cfg jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_antes public.programacoes%rowtype;
    v public.programacoes%rowtype;
    v_modo text := coalesce(p_cfg ->> 'modo', 'consumo');
    v_horarios text[];
    v_dias smallint[];
begin
    if not public.pode(p_empresa, 'operar') then raise exception 'Só operador e administrador programam pedidos.'; end if;
    if not exists (select 1 from public.postos, jsonb_array_elements(botoes) b
                    where empresa_id = p_empresa and id = p_posto and b ->> 'missao' = p_missao) then
        raise exception 'A missão % não é um botão do posto %.', p_missao, p_posto;
    end if;
    select coalesce(array_agg(h order by h), '{}') into v_horarios
      from (select distinct jsonb_array_elements_text(coalesce(p_cfg -> 'horarios', '[]'::jsonb)) h) x where h ~ '^[0-2][0-9]:[0-5][0-9]$';
    select coalesce(array_agg(d::smallint order by d::smallint), '{}') into v_dias
      from (select distinct jsonb_array_elements_text(coalesce(p_cfg -> 'dias', '[1,2,3,4,5]'::jsonb)) d) x where d ~ '^[0-6]$';
    if v_modo = 'consumo' and coalesce((p_cfg ->> 'dura_min')::numeric, 0) < 0.5 then raise exception 'Diga quanto tempo o material dura.'; end if;
    if v_modo = 'intervalo' and coalesce((p_cfg ->> 'intervalo_min')::numeric, 0) < 1 then raise exception 'Diga de quanto em quanto tempo pedir.'; end if;
    if v_modo = 'horarios' and coalesce(array_length(v_horarios, 1), 0) = 0 then raise exception 'Coloque pelo menos um horário.'; end if;
    if coalesce(array_length(v_dias, 1), 0) = 0 then raise exception 'Escolha pelo menos um dia da semana.'; end if;
    select * into v_antes from public.programacoes where empresa_id = p_empresa and posto = p_posto and missao = p_missao;
    insert into public.programacoes (empresa_id, posto, missao, ativo, modo, dura_min, folga_min, intervalo_min, horarios,
                                     inicio, fim, dias, fuso, primeiro, atualizado_em, atualizado_por)
    values (p_empresa, p_posto, p_missao, coalesce((p_cfg ->> 'ativo')::boolean, true), v_modo,
            nullif(p_cfg ->> 'dura_min', '')::numeric, coalesce(nullif(p_cfg ->> 'folga_min', '')::numeric, 1),
            nullif(p_cfg ->> 'intervalo_min', '')::numeric, v_horarios,
            coalesce(p_cfg ->> 'inicio', '07:00'), coalesce(p_cfg ->> 'fim', '17:00'), v_dias,
            coalesce(nullif(p_cfg ->> 'fuso', ''), 'America/Sao_Paulo'), coalesce(p_cfg ->> 'primeiro', 'janela'), now(), auth.uid())
    on conflict (empresa_id, posto, missao) do update set
        ativo = excluded.ativo, modo = excluded.modo, dura_min = excluded.dura_min, folga_min = excluded.folga_min,
        intervalo_min = excluded.intervalo_min, horarios = excluded.horarios, inicio = excluded.inicio, fim = excluded.fim,
        dias = excluded.dias, fuso = excluded.fuso, primeiro = excluded.primeiro, atualizado_em = now(), atualizado_por = auth.uid()
    returning * into v;
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, por, por_nome)
    values (p_empresa, p_posto, p_missao,
            case when v_antes.posto is null then 'criada' when not v.ativo then 'desligada' else 'editada' end,
            auth.uid(), public.nome_de_quem());
    return to_jsonb(v);
end $$;

-- Pausa ou retoma (p_missao nulo = todos os botões do posto). Com "PIN pessoal"
-- ligado no posto, o tablet manda o PIN da pessoa, que fica no registro.
create or replace function public.pausar_programacao(p_empresa uuid, p_posto text, p_missao text, p_pausar boolean,
        p_motivo text default '', p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_pessoa text := '';
    v_n integer;
begin
    if not public.pode_pausar_programacao(p_empresa, p_posto) then raise exception 'Sem permissão para pausar este posto.'; end if;
    if public.meu_perfil_papel() = 'posto' and coalesce((select pin_pessoal from public.postos where empresa_id = p_empresa and id = p_posto), false) then
        v_pessoa := public.conferir_pin_pessoa(p_empresa, p_posto, p_pin);
        if v_pessoa is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    end if;
    with mudou as (
        update public.programacoes set pausado = p_pausar,
               pausado_em = case when p_pausar then now() else null end,
               pausado_por_nome = case when p_pausar then coalesce(nullif(v_pessoa, ''), public.nome_de_quem()) else '' end,
               pausa_motivo = case when p_pausar then left(coalesce(p_motivo, ''), 60) else '' end,
               atualizado_em = now()
         where empresa_id = p_empresa and posto = p_posto and (p_missao is null or missao = p_missao) and ativo and pausado is distinct from p_pausar
        returning missao
    )
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, motivo, por, por_nome, pessoa)
    select p_empresa, p_posto, m.missao, case when p_pausar then 'pausada' else 'retomada' end, left(coalesce(p_motivo, ''), 60),
           auth.uid(), public.nome_de_quem(), coalesce(v_pessoa, '')
      from mudou m;
    get diagnostics v_n = row_count;
    return jsonb_build_object('ok', true, 'mudou', v_n, 'pessoa', v_pessoa);
end $$;

-- "Pular este": o próximo pedido programado deste botão não sai
create or replace function public.pular_programacao(p_empresa uuid, p_posto text, p_missao text, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_pessoa text := '';
begin
    if not public.pode_pausar_programacao(p_empresa, p_posto) then raise exception 'Sem permissão para este posto.'; end if;
    if public.meu_perfil_papel() = 'posto' and coalesce((select pin_pessoal from public.postos where empresa_id = p_empresa and id = p_posto), false) then
        v_pessoa := public.conferir_pin_pessoa(p_empresa, p_posto, p_pin);
        if v_pessoa is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    end if;
    update public.programacoes set pular_proximo = true, atualizado_em = now()
     where empresa_id = p_empresa and posto = p_posto and missao = p_missao and ativo;
    if not found then raise exception 'Este botão não tem programação.'; end if;
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, por, por_nome, pessoa)
    values (p_empresa, p_posto, p_missao, 'pulada', auth.uid(), public.nome_de_quem(), coalesce(v_pessoa, ''));
    return jsonb_build_object('ok', true, 'pessoa', v_pessoa);
end $$;

-- A aba que despacha cria o pedido programado. Confere tudo de novo aqui
-- (programação ligada, não pausada, sem pedido em aberto do botão), para
-- duas abas nunca criarem dois. Com "pular" marcado: não cria, só anota.
create or replace function public.criar_pedido_programado(p_empresa uuid, p_sessao text, p_posto text, p_missao text,
        p_devido timestamptz, p_acaba timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    g public.programacoes%rowtype;
    v_prio smallint;
    v_novo public.pedidos%rowtype;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    select * into g from public.programacoes where empresa_id = p_empresa and posto = p_posto and missao = p_missao for update;
    if g.posto is null or not g.ativo or g.pausado then return jsonb_build_object('criado', false, 'motivo', 'programação desligada ou pausada'); end if;
    if exists (select 1 from public.pedidos where empresa_id = p_empresa and posto = p_posto and missao = p_missao
                 and estado in ('pendente', 'atribuido', 'em_execucao')) then
        return jsonb_build_object('criado', false, 'motivo', 'já tem pedido em aberto');
    end if;
    if g.pular_proximo then
        update public.programacoes set pular_proximo = false, pulado_em = now() where empresa_id = p_empresa and posto = p_posto and missao = p_missao;
        insert into public.programacao_eventos (empresa_id, posto, missao, tipo, por_nome) values (p_empresa, p_posto, p_missao, 'pulou', 'Programação');
        return jsonb_build_object('criado', false, 'pulou', true);
    end if;
    select prioridade into v_prio from public.missoes where empresa_id = p_empresa and id = p_missao;
    if v_prio is null then return jsonb_build_object('criado', false, 'motivo', 'a missão não existe mais'); end if;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, criado_por, criado_por_nome, origem, devido_em, acaba_em)
    values (p_empresa, p_missao, p_posto, least(v_prio, 2), auth.uid(), 'Programação do posto ' || p_posto, 'programado', p_devido, p_acaba)
    returning * into v_novo;
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, pedido, por_nome)
    values (p_empresa, p_posto, p_missao, 'pedido', v_novo.id, 'Programação');
    return jsonb_build_object('criado', true, 'pedido', to_jsonb(v_novo));
end $$;

-- ------------------------------------------------------------
-- LINKS DE DEMONSTRAÇÃO (0.15)
-- ------------------------------------------------------------
-- Sem botão público: o fornecedor cria um link com prazo para quem vai ver
-- a demonstração. O site confere o código aqui toda vez que abre.

create table if not exists public.links_demo (
    codigo      text primary key check (codigo ~ '^[A-Za-z0-9]{20,64}$'),
    para        text not null default '' check (length(para) <= 80),
    criado_em   timestamptz not null default now(),
    criado_por  uuid references auth.users (id) on delete set null,
    expira_em   timestamptz not null,
    cancelado   boolean not null default false,
    usos        integer not null default 0,
    ultimo_uso  timestamptz
);

create or replace function public.criar_link_demo(p_para text, p_dias integer) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
    v_codigo text;
    v public.links_demo%rowtype;
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor cria links de demonstração.'; end if;
    if coalesce(p_dias, 0) not between 1 and 60 then raise exception 'O link vale de 1 a 60 dias.'; end if;
    v_codigo := replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
    insert into public.links_demo (codigo, para, criado_por, expira_em)
    values (v_codigo, left(btrim(coalesce(p_para, '')), 80), auth.uid(), now() + make_interval(days => p_dias))
    returning * into v;
    return to_jsonb(v);
end $$;

create or replace function public.cancelar_link_demo(p_codigo text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor cancela links de demonstração.'; end if;
    update public.links_demo set cancelado = true where codigo = p_codigo;
end $$;

-- Chamado por quem abriu o link (sem conta). Só diz se vale; conta o uso.
create or replace function public.entrar_demo(p_codigo text, p_contar boolean default true) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.links_demo%rowtype;
begin
    if coalesce(p_codigo, '') !~ '^[A-Za-z0-9]{20,64}$' then return jsonb_build_object('ok', false, 'motivo', 'invalido'); end if;
    select * into v from public.links_demo where codigo = p_codigo;
    if v.codigo is null then return jsonb_build_object('ok', false, 'motivo', 'invalido'); end if;
    if v.cancelado then return jsonb_build_object('ok', false, 'motivo', 'cancelado'); end if;
    if v.expira_em < now() then return jsonb_build_object('ok', false, 'motivo', 'expirado'); end if;
    if p_contar then update public.links_demo set usos = usos + 1, ultimo_uso = now() where codigo = p_codigo; end if;
    return jsonb_build_object('ok', true, 'expira_em', v.expira_em);
end $$;

-- ------------------------------------------------------------
-- REGRAS DE ACESSO (0.15)
-- ------------------------------------------------------------
alter table public.programacoes enable row level security;
alter table public.programacao_eventos enable row level security;
alter table public.pessoas_posto enable row level security;
alter table public.tentativas_pin_posto enable row level security;
alter table public.links_demo enable row level security;

drop policy if exists ver on public.programacoes;
create policy ver on public.programacoes for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.programacao_eventos;
create policy ver on public.programacao_eventos for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.pessoas_posto;
create policy ver on public.pessoas_posto for select to authenticated using (public.pode(empresa_id, 'administrar'));
drop policy if exists fornecedor on public.links_demo;
create policy fornecedor on public.links_demo for select to authenticated using (public.e_fornecedor());

revoke all on public.programacoes, public.programacao_eventos, public.pessoas_posto, public.tentativas_pin_posto, public.links_demo from anon;
revoke all on public.pessoas_posto, public.tentativas_pin_posto from authenticated;
grant select on public.programacoes, public.programacao_eventos, public.links_demo to authenticated;
-- das pessoas do posto, o site só lê nome e matrícula (o PIN nunca sai do banco)
grant select (id, empresa_id, posto, nome, matricula, criado_em) on public.pessoas_posto to authenticated;
revoke insert, update, delete on public.programacoes, public.programacao_eventos, public.links_demo from authenticated;

revoke execute on function public.conferir_pin_pessoa(uuid, text, text), public.salvar_pessoa_posto(uuid, text, bigint, text, text, text),
    public.remover_pessoa_posto(uuid, bigint), public.pode_pausar_programacao(uuid, text), public.salvar_programacao(uuid, text, text, jsonb),
    public.pausar_programacao(uuid, text, text, boolean, text, text), public.pular_programacao(uuid, text, text, text),
    public.criar_pedido_programado(uuid, text, text, text, timestamptz, timestamptz),
    public.criar_link_demo(text, integer), public.cancelar_link_demo(text), public.entrar_demo(text, boolean) from public, anon;
grant execute on function public.salvar_pessoa_posto(uuid, text, bigint, text, text, text), public.remover_pessoa_posto(uuid, bigint),
    public.salvar_programacao(uuid, text, text, jsonb), public.pausar_programacao(uuid, text, text, boolean, text, text),
    public.pular_programacao(uuid, text, text, text), public.criar_pedido_programado(uuid, text, text, text, timestamptz, timestamptz),
    public.criar_link_demo(text, integer), public.cancelar_link_demo(text) to authenticated;
grant execute on function public.entrar_demo(text, boolean) to anon, authenticated;

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        begin alter publication supabase_realtime add table public.programacoes;        exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.programacao_eventos; exception when duplicate_object then null; end;
    end if;
end $$;

-- ============================================================
-- 0.16: FAMÍLIA ATTA (E, G, R, T) E QUEM ATENDE CADA BOTÃO
-- ============================================================
-- O protótipo ergue o carrinho por baixo: é um Atta E (elevação). O
-- código "atta-g-o" passa a ser a família de garras. A troca de código
-- leva junto os AGVs, as liberações e a documentação (on update cascade).
update public.modelos
   set id = 'atta-e-o', nome = 'Atta E-O', modulo = 'E',
       descricao = 'Entra embaixo do carrinho e ergue por um fuso, guiado por fita óptica no chão. Protótipo funcional (TCC).',
       ficha = ficha || '{"indexacao": "Elevação por baixo do carrinho (fuso TR8x8)", "comprimento_carregado_mm": "tamanho do carrinho",
                         "gira_carregado": "sim", "lateral_carregado": "sim", "situacao": "Pronto para piloto"}'::jsonb
 where id = 'atta-g-o' and modulo = 'G' and descricao like 'Garra que ergue o carrinho%'
   and not exists (select 1 from public.modelos where id = 'atta-e-o');

-- Modelos de referência dos outros módulos (o fornecedor libera para cada empresa)
insert into public.modelos (id, nome, modulo, guiamento, descricao, ficha, parametros) values
 ('atta-g-o', 'Atta G-O', 'G', 'O', 'Família de garras feitas para cada carga (caixa, KLT, kit). Pega e solta sozinho na estação.',
  '{"indexacao": "Garra sob medida para a carga", "gira_carregado": "sim", "lateral_carregado": "sim", "rodas": "4 mecanum",
    "guiamento": "Fita óptica no chão e tags RFID nos pontos", "situacao": "Sob encomenda"}'::jsonb, '{}'::jsonb),
 ('atta-r-o', 'Atta R-O', 'R', 'O', 'Rolos no topo: encosta na esteira e transfere a carga pelos rolos.',
  '{"indexacao": "Rolos motorizados, troca com a esteira", "gira_carregado": "sim", "lateral_carregado": "sim", "rodas": "4 mecanum",
    "precisao_parada_mm": 10, "guiamento": "Fita óptica no chão e tags RFID nos pontos", "situacao": "Sob encomenda"}'::jsonb, '{}'::jsonb),
 ('atta-t-o', 'Atta T-O', 'T', 'O', 'Rebocador: engata carrinhos em comboio e faz o milk-run pelos ramais.',
  '{"indexacao": "Engate traseiro para comboio", "gira_carregado": "não", "lateral_carregado": "não", "raio_min_carregado_m": 1.5,
    "comboio_m": 6, "rodas": "4 mecanum", "guiamento": "Fita óptica no chão e tags RFID nos pontos", "situacao": "Em desenvolvimento"}'::jsonb, '{}'::jsonb)
on conflict (id) do nothing;

-- Quem atende cada botão do posto fica no próprio botão (jsonb), sem
-- coluna nova: { rotulo, missao, modelos: [ids], preferidos: [AGVs],
-- soEstes: bool, esperaPreferidoS: s }. O despacho (no navegador líder)
-- só escolhe entre os modelos marcados; preferidos primeiro.


-- ============================================================
-- 0.17: MODELOS 3D (GLB) DA PLANTA NO STORAGE
-- ============================================================
-- A planta guarda só a referência ({ id, nome, tamanho }); o arquivo
-- fica no bucket privado "modelos3d", na pasta da empresa:
--   modelos3d/<empresa_id>/<id de 20 letras hex>.glb
-- Quem vê a empresa baixa; só o administrador envia, troca e apaga.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('modelos3d', 'modelos3d', false, 15728640, array['model/gltf-binary', 'application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- A empresa é a primeira pasta do caminho (sem erro se não for um uuid)
create or replace function public.empresa_do_arquivo(p_caminho text) returns uuid
language plpgsql immutable set search_path = public, pg_temp as $$
begin
    return split_part(p_caminho, '/', 1)::uuid;
exception when others then
    return null;
end $$;

drop policy if exists "modelos3d: ver" on storage.objects;
create policy "modelos3d: ver" on storage.objects for select to authenticated
    using (bucket_id = 'modelos3d' and public.pode(public.empresa_do_arquivo(name), 'ver'));
drop policy if exists "modelos3d: enviar" on storage.objects;
create policy "modelos3d: enviar" on storage.objects for insert to authenticated
    with check (bucket_id = 'modelos3d' and name ~ '^[0-9a-f-]{36}/[0-9a-f]{20}\.glb$'
                and public.pode(public.empresa_do_arquivo(name), 'administrar'));
drop policy if exists "modelos3d: trocar" on storage.objects;
create policy "modelos3d: trocar" on storage.objects for update to authenticated
    using (bucket_id = 'modelos3d' and public.pode(public.empresa_do_arquivo(name), 'administrar'))
    with check (bucket_id = 'modelos3d' and name ~ '^[0-9a-f-]{36}/[0-9a-f]{20}\.glb$'
                and public.pode(public.empresa_do_arquivo(name), 'administrar'));
drop policy if exists "modelos3d: apagar" on storage.objects;
create policy "modelos3d: apagar" on storage.objects for delete to authenticated
    using (bucket_id = 'modelos3d' and public.pode(public.empresa_do_arquivo(name), 'administrar'));

-- ============================================================
-- 0.37: O DESENHO DO DXF FORA DA PLANTA (no Storage)
-- ============================================================
-- A geometria do DXF (linhas, blocos, textos, arcos) é grande (MB) e não muda
-- quando se mexe na planta. Ela fica no bucket privado "desenhos", pelo
-- resumo do conteúdo (o mesmo desenho, um arquivo só):
--   desenhos/<empresa_id>/<20 letras hex>.json(.gz)
-- A planta guarda só a referência (desenho.geo) e o que se ajusta (camadas,
-- posição, escala, o que foi conferido). Cada publicação fica leve.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('desenhos', 'desenhos', false, 52428800, array['application/json', 'application/gzip', 'application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "desenhos: ver" on storage.objects;
create policy "desenhos: ver" on storage.objects for select to authenticated
    using (bucket_id = 'desenhos' and public.pode(public.empresa_do_arquivo(name), 'ver'));
drop policy if exists "desenhos: enviar" on storage.objects;
create policy "desenhos: enviar" on storage.objects for insert to authenticated
    with check (bucket_id = 'desenhos' and name ~ '^[0-9a-f-]{36}/[0-9a-f]{20}\.json(\.gz)?$'
                and public.pode(public.empresa_do_arquivo(name), 'administrar'));
drop policy if exists "desenhos: trocar" on storage.objects;
create policy "desenhos: trocar" on storage.objects for update to authenticated
    using (bucket_id = 'desenhos' and public.pode(public.empresa_do_arquivo(name), 'administrar'))
    with check (bucket_id = 'desenhos' and name ~ '^[0-9a-f-]{36}/[0-9a-f]{20}\.json(\.gz)?$'
                and public.pode(public.empresa_do_arquivo(name), 'administrar'));

-- ============================================================
-- 0.18: PACOTES DO ECITON (0.36: Silver, Gold, Platinum) E A MIRA
-- ============================================================
-- Cada empresa tem um pacote. O pacote diz as funções e os limites;
-- o preço fica aqui também (vazio = a definir). Hoje o banco trava só a
-- Mira e a Mira Pro; as outras funções estão na tabela para a hora de
-- vender por pacote (o site já mostra o que cada um tem).
create table if not exists public.planos (
    id            text primary key check (id ~ '^[a-z0-9-]{2,24}$'),
    nome          text not null,
    ordem         integer not null default 0,
    preco_mensal  numeric(12, 2),          -- por empresa; null = a definir
    preco_por_agv numeric(12, 2),          -- por Atta na frota; null = a definir
    preco_mira_pro numeric(12, 2),         -- o adicional, quando o pacote não inclui
    -- "sim" (incluída), "adicional" (contrata à parte) ou "nao"
    funcoes       jsonb not null default '{}'::jsonb,
    limites       jsonb not null default '{}'::jsonb,
    descricao     text not null default ''
);
alter table public.planos enable row level security;
drop policy if exists "planos: todos leem" on public.planos;
create policy "planos: todos leem" on public.planos for select to authenticated using (true);

-- 0.36: o catálogo é Silver, Gold e Platinum (o mesmo da Tabela da E4M, dos
-- estudos, das propostas, da licença e do site de vendas). Silver sem a Mira;
-- Gold com a Mira (Mira Pro à parte); Platinum com a Mira Pro.
-- preco_publico: o site de vendas só mostra o preço quando a E4M libera.
alter table public.planos add column if not exists preco_publico boolean not null default false;

insert into public.planos (id, nome, ordem, funcoes, limites, descricao) values
 ('silver', 'Eciton Silver', 1,
  '{"despacho":"sim","fila_turnos_trafego":"sim","mapa_3d":"sim","manutencao":"sim","historico":"sim","simulacao":"sim",
    "programacao":"nao","indicadores":"sim","relatorio_pdf":"nao","alertas_email":"nao","importar_dxf_glb":"nao",
    "despacho_servidor":"nao","api_mes":"nao","mira":"nao","mira_pro":"nao"}'::jsonb,
  '{"agvs":5,"usuarios":10,"historico_dias":30,"mira_usuario_dia":30,"mira_empresa_mes":1500,"mira_pro_usuario_dia":15,"mira_pro_empresa_mes":300}'::jsonb,
  'Para o piloto e frotas pequenas: despacho pelos postos, fila, turnos, tráfego, planta 2D e 3D, manutenção e indicadores. Sem a Mira.'),
 ('gold', 'Eciton Gold', 2,
  '{"despacho":"sim","fila_turnos_trafego":"sim","mapa_3d":"sim","manutencao":"sim","historico":"sim","simulacao":"sim",
    "programacao":"sim","indicadores":"sim","relatorio_pdf":"sim","alertas_email":"sim","importar_dxf_glb":"sim",
    "despacho_servidor":"nao","api_mes":"nao","mira":"sim","mira_pro":"adicional"}'::jsonb,
  '{"agvs":20,"usuarios":40,"historico_dias":180,"mira_usuario_dia":60,"mira_empresa_mes":4000,"mira_pro_usuario_dia":25,"mira_pro_empresa_mes":1000}'::jsonb,
  'Para a operação no dia a dia: tudo do Silver, mais pedidos programados, relatório em PDF, alertas por e-mail, a planta do DXF e a Mira.'),
 ('platinum', 'Eciton Platinum', 3,
  '{"despacho":"sim","fila_turnos_trafego":"sim","mapa_3d":"sim","manutencao":"sim","historico":"sim","simulacao":"sim",
    "programacao":"sim","indicadores":"sim","relatorio_pdf":"sim","alertas_email":"sim","importar_dxf_glb":"sim",
    "despacho_servidor":"sim","api_mes":"sim","mira":"sim","mira_pro":"sim"}'::jsonb,
  '{"agvs":200,"usuarios":300,"historico_dias":730,"mira_usuario_dia":100,"mira_empresa_mes":12000,"mira_pro_usuario_dia":40,"mira_pro_empresa_mes":4000}'::jsonb,
  'Para frotas grandes e integração: tudo do Gold, mais o despachante 24 h no servidor, a integração com o MES/ERP e a Mira Pro.')
on conflict (id) do nothing;

alter table public.empresas add column if not exists plano text not null default 'gold' references public.planos (id);
alter table public.empresas alter column plano set default 'gold';

-- 0.36: quem estava nos pacotes antigos passa para o novo (Base e Pro → Gold, que
-- mantém a Mira; Fábrica → Platinum) e os antigos saem do catálogo
do $$
declare v_mapa jsonb := '{"base":"gold","pro":"gold","fabrica":"platinum"}';
begin
    if exists (select 1 from public.planos where id in ('base', 'pro', 'fabrica')) then
        update public.empresas set plano = v_mapa ->> plano where plano in ('base', 'pro', 'fabrica');
        if to_regclass('public.lic_contratos') is not null then
            execute 'update public.lic_contratos set plano = ($1 ->> plano) where plano in (''base'', ''pro'', ''fabrica'')' using v_mapa;
        end if;
        delete from public.planos where id in ('base', 'pro', 'fabrica');
    end if;
end $$;
alter table public.empresas add column if not exists adicionais jsonb not null default '{}'::jsonb;   -- {"mira_pro": true}

-- A função vale para esta empresa? (pacote, mais o adicional contratado)
create or replace function public.tem_funcao(p_empresa uuid, p_funcao text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce((
        select case coalesce(pl.funcoes ->> p_funcao, 'nao')
                   when 'sim' then true
                   when 'adicional' then coalesce((e.adicionais ->> p_funcao)::boolean, false)
                   else false end
          from public.empresas e join public.planos pl on pl.id = e.plano
         where e.id = p_empresa and e.ativa), false)
$$;

-- O pacote da minha empresa, para o site mostrar (funções já resolvidas e limites)
create or replace function public.meu_plano() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object('id', pl.id, 'nome', pl.nome, 'limites', pl.limites, 'adicionais', e.adicionais,
           'funcoes', (select jsonb_object_agg(k, public.tem_funcao(e.id, k)) from jsonb_object_keys(pl.funcoes) k),
           'mira_pro_adicional', coalesce(pl.funcoes ->> 'mira_pro', 'nao') = 'adicional')
      from public.empresas e join public.planos pl on pl.id = e.plano
     where e.id = public.minha_empresa()
$$;

-- Só o fornecedor (E4M) muda o pacote e os adicionais de uma empresa
create or replace function public.definir_plano(p_empresa uuid, p_plano text, p_adicionais jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor muda o pacote.'; end if;
    if not exists (select 1 from public.planos where id = p_plano) then raise exception 'Pacote não existe.'; end if;
    update public.empresas set plano = p_plano, adicionais = coalesce(p_adicionais, adicionais) where id = p_empresa;
    if not found then raise exception 'Empresa não existe.'; end if;
    return (select jsonb_build_object('plano', plano, 'adicionais', adicionais) from public.empresas where id = p_empresa);
end $$;
-- (a tabela empresas só é alterada pelo fornecedor: política "fornecedor" acima)

-- ------------------------------------------------------------
-- MIRA: registro das conversas (90 dias) e os limites de uso
-- ------------------------------------------------------------
create table if not exists public.mira_conversas (
    id              bigint generated always as identity primary key,
    empresa_id      uuid not null references public.empresas (id) on delete cascade,
    usuario_id      uuid references auth.users (id) on delete set null,
    em              timestamptz not null default now(),
    modo            text not null check (modo in ('mira', 'pro')),
    tela            text not null default '',
    pergunta        text not null default '',
    resposta        text,                       -- null = ainda respondendo (conta no limite)
    acoes_sugeridas jsonb not null default '[]'::jsonb,
    acoes_feitas    jsonb not null default '[]'::jsonb,   -- [{tipo, args, em, por_nome}]: "sugerido pela Mira, confirmado por X"
    modelo          text not null default '',
    tokens_entrada  integer not null default 0,
    tokens_saida    integer not null default 0,
    custo_usd       numeric(10, 6) not null default 0
);
create index if not exists mira_conversas_empresa on public.mira_conversas (empresa_id, em desc);
create index if not exists mira_conversas_usuario on public.mira_conversas (usuario_id, em desc);
alter table public.mira_conversas enable row level security;
-- cada um vê as próprias conversas; o administrador vê as da empresa (e o fornecedor, para suporte)
drop policy if exists "mira: ver" on public.mira_conversas;
create policy "mira: ver" on public.mira_conversas for select to authenticated
    using (usuario_id = auth.uid() or public.pode(empresa_id, 'administrar'));
-- ninguém grava direto: só pelas funções abaixo e pela Edge Function (chave de serviço)

-- Reserva uma pergunta: confere papel, pacote e limites e abre a linha do registro.
-- Chamada pela Edge Function com o login da pessoa (auth.uid() é ela).
create or replace function public.mira_reservar(p_modo text, p_tela text default '', p_pergunta text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_empresa uuid := public.minha_empresa();
    v_papel text := public.meu_perfil_papel();
    v_lim jsonb;
    v_hoje timestamptz := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
    v_mes timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
    v_dia integer; v_mes_n integer; v_lim_dia integer; v_lim_mes integer;
    v_id bigint;
    v_sufixo text := case when p_modo = 'pro' then 'mira_pro_' else 'mira_' end;
begin
    if auth.uid() is null then return jsonb_build_object('ok', false, 'status', 401, 'erro', 'Entre no Eciton para falar com a Mira.'); end if;
    if p_modo not in ('mira', 'pro') then return jsonb_build_object('ok', false, 'status', 400, 'erro', 'Modo inválido.'); end if;
    if v_papel = 'fornecedor' then
        return jsonb_build_object('ok', false, 'status', 403, 'erro', 'Para o fornecedor, a Mira responde dentro da empresa do cliente (entre com um usuário dela).');
    end if;
    if v_empresa is null or not public.pode(v_empresa, 'ver') then return jsonb_build_object('ok', false, 'status', 403, 'erro', 'Sem empresa no Eciton.'); end if;
    if v_papel = 'posto' then return jsonb_build_object('ok', false, 'status', 403, 'erro', 'A Mira não fica no tablet do posto.'); end if;
    -- 0.35: licença vencida (modo restrito): a Mira volta quando a licença for renovada
    if not public.licenca_permite(v_empresa) then
        return jsonb_build_object('ok', false, 'status', 403, 'erro', 'A licença do Eciton está vencida: a Mira volta quando a licença for renovada.');
    end if;
    if not public.tem_funcao(v_empresa, case when p_modo = 'pro' then 'mira_pro' else 'mira' end) then
        return jsonb_build_object('ok', false, 'status', 403, 'erro',
            case when p_modo = 'pro' then 'A Mira Pro não está contratada para a sua empresa. Fale com a E4M.' else 'A Mira não está no plano da sua empresa (o Silver não tem a Mira). Fale com a E4M.' end);
    end if;
    select pl.limites into v_lim from public.empresas e join public.planos pl on pl.id = e.plano where e.id = v_empresa;
    v_lim_dia := coalesce((v_lim ->> (v_sufixo || 'usuario_dia'))::integer, 0);
    v_lim_mes := coalesce((v_lim ->> (v_sufixo || 'empresa_mes'))::integer, 0);
    -- uma de cada vez (por empresa), para o limite não estourar com cliques seguidos
    perform pg_advisory_xact_lock(hashtext('mira:' || v_empresa::text));
    select count(*) into v_dia from public.mira_conversas where usuario_id = auth.uid() and modo = p_modo and em >= v_hoje;
    select count(*) into v_mes_n from public.mira_conversas where empresa_id = v_empresa and modo = p_modo and em >= v_mes;
    if v_dia >= v_lim_dia then
        return jsonb_build_object('ok', false, 'status', 429, 'erro', format('Você chegou ao limite de %s %s por dia na %s. Amanhã libera de novo.', v_lim_dia, case when v_lim_dia = 1 then 'pergunta' else 'perguntas' end, case when p_modo = 'pro' then 'Mira Pro' else 'Mira' end));
    end if;
    if v_mes_n >= v_lim_mes then
        return jsonb_build_object('ok', false, 'status', 429, 'erro', format('A empresa chegou ao limite de %s %s no mês na %s. Fale com o administrador.', v_lim_mes, case when v_lim_mes = 1 then 'pergunta' else 'perguntas' end, case when p_modo = 'pro' then 'Mira Pro' else 'Mira' end));
    end if;
    -- limpeza: o registro guarda 90 dias
    delete from public.mira_conversas where empresa_id = v_empresa and em < now() - interval '90 days';
    insert into public.mira_conversas (empresa_id, usuario_id, modo, tela, pergunta)
    values (v_empresa, auth.uid(), p_modo, left(coalesce(p_tela, ''), 80), left(coalesce(p_pergunta, ''), 2000))
    returning id into v_id;
    return jsonb_build_object('ok', true, 'id', v_id, 'empresa', v_empresa, 'papel', v_papel,
        'nome', (select nome from public.perfis where usuario_id = auth.uid()),
        'restantes', jsonb_build_object('usuario_dia', v_lim_dia - v_dia - 1, 'empresa_mes', v_lim_mes - v_mes_n - 1));
end $$;

-- A pessoa confirmou uma ação sugerida: fica no registro da conversa
create or replace function public.mira_confirmou(p_conversa bigint, p_acao jsonb) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    update public.mira_conversas
       set acoes_feitas = acoes_feitas || jsonb_build_array(jsonb_build_object(
               'tipo', left(coalesce(p_acao ->> 'tipo', ''), 30), 'args', coalesce(p_acao -> 'args', '{}'::jsonb),
               'em', now(), 'por_nome', (select nome from public.perfis where usuario_id = auth.uid())))
     where id = p_conversa and usuario_id = auth.uid() and modo = 'pro'
       and acoes_sugeridas @> jsonb_build_array(jsonb_build_object('tipo', p_acao ->> 'tipo'));
    return found;
end $$;

-- Uso da Mira no mês (para o administrador e o fornecedor)
create or replace function public.mira_uso(p_empresa uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select case when not public.pode(p_empresa, 'administrar') then null else jsonb_build_object(
        'mira', (select count(*) from public.mira_conversas where empresa_id = p_empresa and modo = 'mira' and em >= date_trunc('month', now())),
        'pro', (select count(*) from public.mira_conversas where empresa_id = p_empresa and modo = 'pro' and em >= date_trunc('month', now())),
        'custo_usd', (select coalesce(sum(custo_usd), 0) from public.mira_conversas where empresa_id = p_empresa and em >= date_trunc('month', now())),
        'acoes', (select coalesce(sum(jsonb_array_length(acoes_feitas)), 0) from public.mira_conversas where empresa_id = p_empresa and em >= date_trunc('month', now()))) end
$$;


-- ------------------------------------------------------------
-- 0.19: CORREDORES FECHADOS (sem republicar a planta)
-- ------------------------------------------------------------
-- O líder fecha um trecho (limpeza, derramamento, manutenção): as próximas
-- missões desviam; sem outro caminho, o pedido espera. "ate" nulo = até
-- alguém reabrir. Cada site relê a lista a cada 20 s.
create table if not exists public.trechos_fechados (
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    segmento    text not null check (segmento ~ '^[A-Za-z0-9_~-]{1,16}$'),
    motivo      text not null default '' check (length(motivo) <= 120),
    ate         timestamptz,
    por         uuid references auth.users (id) on delete set null,
    por_nome    text not null default '',
    em          timestamptz not null default now(),
    primary key (empresa_id, segmento)
);
alter table public.trechos_fechados enable row level security;
drop policy if exists "fechados: ver" on public.trechos_fechados;
create policy "fechados: ver" on public.trechos_fechados for select to authenticated using (public.pode(empresa_id, 'ver'));
revoke insert, update, delete on public.trechos_fechados from authenticated, anon;
grant select on public.trechos_fechados to authenticated;

create or replace function public.fechar_trechos(p_empresa uuid, p_segmentos text[], p_motivo text default '', p_ate timestamptz default null) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_nome text;
    v_n integer;
begin
    if not public.pode(p_empresa, 'trafego') then raise exception 'Seu perfil não pode fechar corredores.'; end if;
    if coalesce(array_length(p_segmentos, 1), 0) = 0 or array_length(p_segmentos, 1) > 50 then raise exception 'Escolha de 1 a 50 trechos.'; end if;
    if p_ate is not null and p_ate <= now() then raise exception 'O horário para reabrir já passou.'; end if;
    select coalesce(nullif(nome, ''), email, '') into v_nome from public.perfis where usuario_id = auth.uid();
    delete from public.trechos_fechados where empresa_id = p_empresa and ate is not null and ate < now();
    insert into public.trechos_fechados (empresa_id, segmento, motivo, ate, por, por_nome)
    select p_empresa, s, left(coalesce(p_motivo, ''), 120), p_ate, auth.uid(), coalesce(v_nome, '')
      from unnest(p_segmentos) s
    on conflict (empresa_id, segmento) do update
       set motivo = excluded.motivo, ate = excluded.ate, por = excluded.por, por_nome = excluded.por_nome, em = now();
    get diagnostics v_n = row_count;
    return v_n;
end $$;

create or replace function public.reabrir_trechos(p_empresa uuid, p_segmentos text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n integer;
begin
    if not public.pode(p_empresa, 'trafego') then raise exception 'Seu perfil não pode reabrir corredores.'; end if;
    delete from public.trechos_fechados where empresa_id = p_empresa and segmento = any (p_segmentos);
    get diagnostics v_n = row_count;
    return v_n;
end $$;
revoke all on function public.fechar_trechos(uuid, text[], text, timestamptz), public.reabrir_trechos(uuid, text[]) from public, anon;
grant execute on function public.fechar_trechos(uuid, text[], text, timestamptz), public.reabrir_trechos(uuid, text[]) to authenticated;

-- 0.24.1: as regras do Controle de Tráfego (uma linha por empresa; sem a linha, valem os padrões)
--   fechar_parado_s: um Atta parado no caminho (sem bateria, falha, emergência) fecha os trechos dele depois desse tempo (0 = nunca)
--   desviar_obstaculo_s: um obstáculo que segura um Atta em missão por esse tempo fecha o trecho para os outros (0 = nunca)
create table if not exists public.trafego_config (
    empresa_id          uuid primary key references public.empresas (id) on delete cascade,
    fechar_parado_s     integer not null default 60 check (fechar_parado_s = 0 or fechar_parado_s between 10 and 1800),
    desviar_obstaculo_s integer not null default 0 check (desviar_obstaculo_s = 0 or desviar_obstaculo_s between 15 and 600),
    atualizado_em       timestamptz not null default now(),
    atualizado_por      uuid references auth.users (id) on delete set null
);
alter table public.trafego_config enable row level security;
drop policy if exists "trafego_config: ver" on public.trafego_config;
create policy "trafego_config: ver" on public.trafego_config for select to authenticated using (public.pode(empresa_id, 'ver'));
revoke insert, update, delete on public.trafego_config from authenticated, anon;
grant select on public.trafego_config to authenticated;

create or replace function public.salvar_trafego_config(p_empresa uuid, p_fechar_parado_s integer, p_desviar_obstaculo_s integer) returns timestamptz
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_em timestamptz;
begin
    if not public.pode(p_empresa, 'trafego') then raise exception 'Seu perfil não muda as regras do tráfego.'; end if;
    if p_fechar_parado_s is null or not (p_fechar_parado_s = 0 or p_fechar_parado_s between 10 and 1800) then raise exception 'Atta parado: de 10 s a 30 min (ou 0 para nunca).'; end if;
    if p_desviar_obstaculo_s is null or not (p_desviar_obstaculo_s = 0 or p_desviar_obstaculo_s between 15 and 600) then raise exception 'Obstáculo: de 15 s a 10 min (ou 0 para nunca).'; end if;
    insert into public.trafego_config (empresa_id, fechar_parado_s, desviar_obstaculo_s, atualizado_em, atualizado_por)
    values (p_empresa, p_fechar_parado_s, p_desviar_obstaculo_s, now(), auth.uid())
    on conflict (empresa_id) do update set fechar_parado_s = excluded.fechar_parado_s, desviar_obstaculo_s = excluded.desviar_obstaculo_s, atualizado_em = now(), atualizado_por = auth.uid()
    returning atualizado_em into v_em;
    return v_em;
end $$;
revoke all on function public.salvar_trafego_config(uuid, integer, integer) from public, anon;
grant execute on function public.salvar_trafego_config(uuid, integer, integer) to authenticated;

-- ============================================================
-- 0.20: VELOCIDADE PELO MODELO (protótipo separado do de produção)
-- ============================================================
-- O código "atta-e-o" continua sendo o protótipo (as plantas, os postos e os
-- AGVs que usam esse código não mudam); o de produção é "atta-e-o-serie".
-- Valores de produção = os do site de vendas: 0,8 m/s perto de pessoas,
-- 1,2 m/s em corredor só da frota, 0,4 m/s², faixas típicas de carga.
update public.modelos
   set nome = 'Atta E-O protótipo',
       descricao = 'Protótipo funcional (TCC): entra embaixo do carrinho e ergue por um fuso, guiado por fita óptica no chão. Até 0,10 m/s e 10 kg.'
 where id = 'atta-e-o' and nome = 'Atta E-O';

insert into public.modelos (id, nome, modulo, guiamento, descricao, ficha, parametros) values
 ('atta-e-o-serie', 'Atta E-O', 'E', 'O', 'Entra embaixo do carrinho e ergue, guiado por fita óptica no chão. Modelo de produção: 0,8 a 1,5 m/s, 300 a 1.000 kg.',
  '{"vel_max_ms": 1.5, "vel_cruzeiro_ms": 1.2, "vel_pessoas_ms": 0.8, "vel_lateral_ms": "a definir", "aceleracao_ms2": 0.4,
    "carga_kg": 1000, "carga_tipica": "300 a 1.000 kg", "indexacao": "Elevação por baixo do carrinho", "comprimento_carregado_mm": "tamanho do carrinho",
    "gira_carregado": "sim", "lateral_carregado": "sim", "rodas": "4 mecanum", "guiamento": "Fita óptica no chão e tags RFID nos pontos",
    "situacao": "Em desenvolvimento"}'::jsonb,
  '{"VELOCIDADE_MAXIMA": 1.5, "FRACAO_CRUZEIRO": 0.8, "FRACAO_APROXIMACAO": 0.3, "ACELERACAO_LINEAR": 0.4, "VELOCIDADE_LATERAL": 0.3}'::jsonb)
on conflict (id) do nothing;

-- Os modelos de referência G, R e T ganham os valores de produção (só se ninguém mexeu)
update public.modelos set
    ficha = ficha || '{"vel_max_ms": 1.5, "vel_cruzeiro_ms": 1.2, "vel_pessoas_ms": 0.8, "vel_lateral_ms": "a definir", "aceleracao_ms2": 0.4, "carga_kg": 250, "carga_tipica": "50 a 250 kg"}'::jsonb,
    parametros = '{"VELOCIDADE_MAXIMA": 1.5, "FRACAO_CRUZEIRO": 0.8, "FRACAO_APROXIMACAO": 0.3, "ACELERACAO_LINEAR": 0.4, "VELOCIDADE_LATERAL": 0.3}'::jsonb
 where id = 'atta-g-o' and parametros = '{}'::jsonb;
update public.modelos set
    ficha = ficha || '{"vel_max_ms": 1.2, "vel_cruzeiro_ms": 1.2, "vel_pessoas_ms": 0.8, "vel_lateral_ms": "a definir", "aceleracao_ms2": 0.4, "carga_kg": 1000, "carga_tipica": "100 a 1.000 kg"}'::jsonb,
    parametros = '{"VELOCIDADE_MAXIMA": 1.2, "FRACAO_CRUZEIRO": 1.0, "FRACAO_APROXIMACAO": 0.3, "ACELERACAO_LINEAR": 0.4, "VELOCIDADE_LATERAL": 0.3}'::jsonb
 where id = 'atta-r-o' and parametros = '{}'::jsonb;
update public.modelos set
    ficha = ficha || '{"vel_max_ms": 2.0, "vel_cruzeiro_ms": 1.2, "vel_pessoas_ms": 0.8, "vel_lateral_ms": "a definir", "aceleracao_ms2": 0.4, "carga_kg": 3000, "carga_tipica": "500 a 3.000 kg rebocados (vazio 1 a 2 m/s, menos com comboio)"}'::jsonb,
    parametros = '{"VELOCIDADE_MAXIMA": 2.0, "FRACAO_CRUZEIRO": 0.6, "FRACAO_APROXIMACAO": 0.3, "ACELERACAO_LINEAR": 0.4, "VELOCIDADE_LATERAL": 0.3}'::jsonb
 where id = 'atta-t-o' and parametros = '{}'::jsonb;

-- Quem já tem o protótipo liberado passa a ver o de produção também
insert into public.modelos_empresas (modelo_id, empresa_id)
select 'atta-e-o-serie', empresa_id from public.modelos_empresas where modelo_id = 'atta-e-o'
on conflict do nothing;

-- ============================================================
-- 0.20: CALENDÁRIO DA FÁBRICA (turnos, intervalos, paradas planejadas)
-- ============================================================
-- Uma linha por empresa. Quem vê a frota lê; administrador e líder salvam
-- (pela função, que confere a revisão para ninguém apagar a mudança do outro).
create table if not exists public.calendarios (
    empresa_id     uuid primary key references public.empresas (id) on delete cascade,
    dados          jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 60000),
    rev            integer not null default 0,
    por_nome       text not null default '',
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null
);
alter table public.calendarios enable row level security;
drop policy if exists calendarios_ver on public.calendarios;
create policy calendarios_ver on public.calendarios for select using (public.pode(empresa_id, 'ver'));
revoke insert, update, delete on public.calendarios from authenticated, anon;
grant select on public.calendarios to authenticated;

create or replace function public.salvar_calendario(p_empresa uuid, p_dados jsonb, p_rev integer) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_rev integer;
    v_nome text;
begin
    if not public.pode(p_empresa, 'calendario') then raise exception 'Só o administrador e o líder mudam o calendário.'; end if;
    if jsonb_typeof(p_dados) is distinct from 'object' then raise exception 'Calendário inválido.'; end if;
    if jsonb_array_length(coalesce(p_dados->'turnos', '[]'::jsonb)) > 6
       or jsonb_array_length(coalesce(p_dados->'intervalos', '[]'::jsonb)) > 10
       or jsonb_array_length(coalesce(p_dados->'paradas', '[]'::jsonb)) > 40 then
        raise exception 'Calendário grande demais (até 6 turnos, 10 intervalos e 40 paradas).';
    end if;
    perform pg_advisory_xact_lock(hashtext('calendario:' || p_empresa::text));
    select rev into v_rev from public.calendarios where empresa_id = p_empresa;
    if coalesce(v_rev, 0) <> coalesce(p_rev, 0) then
        raise exception 'Outra pessoa mudou o calendário agora há pouco (rev %). Recarregue e faça de novo.', v_rev;
    end if;
    select coalesce(nullif(nome, ''), email, '') into v_nome from public.perfis where usuario_id = auth.uid();
    insert into public.calendarios (empresa_id, dados, rev, por_nome, atualizado_em, atualizado_por)
    values (p_empresa, jsonb_build_object('turnos', coalesce(p_dados->'turnos', '[]'::jsonb), 'intervalos', coalesce(p_dados->'intervalos', '[]'::jsonb),
            'paradas', coalesce(p_dados->'paradas', '[]'::jsonb)), 1, coalesce(v_nome, ''), now(), auth.uid())
    on conflict (empresa_id) do update
       set dados = excluded.dados, rev = public.calendarios.rev + 1, por_nome = excluded.por_nome,
           atualizado_em = now(), atualizado_por = excluded.atualizado_por
    returning rev into v_rev;
    return v_rev;
end $$;
revoke all on function public.salvar_calendario(uuid, jsonb, integer) from public, anon;
grant execute on function public.salvar_calendario(uuid, jsonb, integer) to authenticated;

-- 0.20: a programação escolhe os turnos do calendário (em vez de digitar o
-- horário), pausa nos intervalos (padrão) e pode abastecer X min antes da volta
alter table public.programacoes add column if not exists turnos text[] not null default '{}';
alter table public.programacoes add column if not exists pausar_intervalos boolean not null default true;
alter table public.programacoes add column if not exists abastecer_min numeric not null default 0;
create or replace function public.salvar_programacao(p_empresa uuid, p_posto text, p_missao text, p_cfg jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_antes public.programacoes%rowtype;
    v public.programacoes%rowtype;
    v_modo text := coalesce(p_cfg ->> 'modo', 'consumo');
    v_horarios text[];
    v_dias smallint[];
    v_turnos text[];
begin
    if not public.pode(p_empresa, 'operar') then raise exception 'Só operador e administrador programam pedidos.'; end if;
    if not exists (select 1 from public.postos, jsonb_array_elements(botoes) b
                    where empresa_id = p_empresa and id = p_posto and b ->> 'missao' = p_missao)
       and not (p_missao = 'TROCA' and exists (select 1 from public.postos where empresa_id = p_empresa and id = p_posto and tipo = 'troca')) then
        raise exception 'A missão % não é um botão do posto %.', p_missao, p_posto;
    end if;
    select coalesce(array_agg(h order by h), '{}') into v_horarios
      from (select distinct jsonb_array_elements_text(coalesce(p_cfg -> 'horarios', '[]'::jsonb)) h) x where h ~ '^[0-2][0-9]:[0-5][0-9]$';
    select coalesce(array_agg(d::smallint order by d::smallint), '{}') into v_dias
      from (select distinct jsonb_array_elements_text(coalesce(p_cfg -> 'dias', '[1,2,3,4,5]'::jsonb)) d) x where d ~ '^[0-6]$';
    select coalesce(array_agg(t order by t), '{}') into v_turnos
      from (select distinct jsonb_array_elements_text(coalesce(p_cfg -> 'turnos', '[]'::jsonb)) t) x where t ~ '^[A-Za-z0-9]{1,8}$';
    if v_modo = 'consumo' and coalesce((p_cfg ->> 'dura_min')::numeric, 0) < 0.5 then raise exception 'Diga quanto tempo o material dura.'; end if;
    if v_modo = 'intervalo' and coalesce((p_cfg ->> 'intervalo_min')::numeric, 0) < 1 then raise exception 'Diga de quanto em quanto tempo pedir.'; end if;
    if v_modo = 'horarios' and coalesce(array_length(v_horarios, 1), 0) = 0 then raise exception 'Coloque pelo menos um horário.'; end if;
    if coalesce(array_length(v_dias, 1), 0) = 0 and coalesce(array_length(v_turnos, 1), 0) = 0 then raise exception 'Escolha pelo menos um dia da semana.'; end if;
    select * into v_antes from public.programacoes where empresa_id = p_empresa and posto = p_posto and missao = p_missao;
    insert into public.programacoes (empresa_id, posto, missao, ativo, modo, dura_min, folga_min, intervalo_min, horarios,
                                     inicio, fim, dias, fuso, primeiro, turnos, pausar_intervalos, abastecer_min, atualizado_em, atualizado_por)
    values (p_empresa, p_posto, p_missao, coalesce((p_cfg ->> 'ativo')::boolean, true), v_modo,
            nullif(p_cfg ->> 'dura_min', '')::numeric, coalesce(nullif(p_cfg ->> 'folga_min', '')::numeric, 1),
            nullif(p_cfg ->> 'intervalo_min', '')::numeric, v_horarios,
            coalesce(p_cfg ->> 'inicio', '07:00'), coalesce(p_cfg ->> 'fim', '17:00'), v_dias,
            coalesce(nullif(p_cfg ->> 'fuso', ''), 'America/Sao_Paulo'), coalesce(p_cfg ->> 'primeiro', 'janela'),
            v_turnos, coalesce((p_cfg ->> 'pausar_intervalos')::boolean, true),
            least(60, greatest(0, coalesce(nullif(p_cfg ->> 'abastecer_min', '')::numeric, 0))), now(), auth.uid())
    on conflict (empresa_id, posto, missao) do update set
        ativo = excluded.ativo, modo = excluded.modo, dura_min = excluded.dura_min, folga_min = excluded.folga_min,
        intervalo_min = excluded.intervalo_min, horarios = excluded.horarios, inicio = excluded.inicio, fim = excluded.fim,
        dias = excluded.dias, fuso = excluded.fuso, primeiro = excluded.primeiro, turnos = excluded.turnos,
        pausar_intervalos = excluded.pausar_intervalos, abastecer_min = excluded.abastecer_min, atualizado_em = now(), atualizado_por = auth.uid()
    returning * into v;
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, por, por_nome)
    values (p_empresa, p_posto, p_missao,
            case when v_antes.posto is null then 'criada' when not v.ativo then 'desligada' else 'editada' end,
            auth.uid(), public.nome_de_quem());
    return to_jsonb(v);
end $$;

-- ============================================================
-- 0.20: SINALIZAÇÃO DA EMPRESA (cores dos sinais de operação)
-- ============================================================
-- Uma tabela só para a planta inteira. Todos leem; só o administrador
-- salva. Os sinais de segurança não entram (o site e o firmware recusam).
create table if not exists public.sinalizacao (
    empresa_id     uuid primary key references public.empresas (id) on delete cascade,
    dados          jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 8000),
    rev            integer not null default 0,
    por_nome       text not null default '',
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null
);
alter table public.sinalizacao enable row level security;
drop policy if exists sinalizacao_ver on public.sinalizacao;
create policy sinalizacao_ver on public.sinalizacao for select using (public.pode(empresa_id, 'ver'));
revoke insert, update, delete on public.sinalizacao from authenticated, anon;
grant select on public.sinalizacao to authenticated;

create or replace function public.salvar_sinalizacao(p_empresa uuid, p_dados jsonb, p_rev integer) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_rev integer;
    v_nome text;
    v_sinais jsonb := '{}'::jsonb;
    v_k text;
    v_v jsonb;
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador muda a sinalização.'; end if;
    -- só os sinais de operação, com as cores e os efeitos permitidos
    for v_k, v_v in select key, value from jsonb_each(coalesce(p_dados -> 'sinais', '{}'::jsonb)) loop
        if v_k in ('EMERGENCIA', 'REARME', 'FALHA', 'OBSTACULO', 'FAIXA', 'PARTINDO', 'PARTINDO_BERCO', 'TESTE_LEDS') then
            raise exception 'O sinal % é de segurança e não muda.', v_k;
        end if;
        if v_k !~ '^[A-Z_]{3,24}$' or coalesce(v_v ->> 'cor', '') not in ('00FF28', '00FFA0', '00D8FF', '3C9BFF', '0040FF', '7A00FF', 'B070FF', 'FFFFFF')
           or coalesce(v_v ->> 'efeito', '') not in ('FIXO', 'PISCA', 'CORRE', 'RESPIRA', 'FLASH3') then
            raise exception 'Cor ou efeito não permitido em %.', v_k;
        end if;
        v_sinais := v_sinais || jsonb_build_object(v_k, jsonb_build_object('cor', v_v ->> 'cor', 'efeito', v_v ->> 'efeito'));
    end loop;
    perform pg_advisory_xact_lock(hashtext('sinalizacao:' || p_empresa::text));
    select rev into v_rev from public.sinalizacao where empresa_id = p_empresa;
    if coalesce(v_rev, 0) <> coalesce(p_rev, 0) then
        raise exception 'Outra pessoa mudou a sinalização agora há pouco (rev %). Recarregue e faça de novo.', v_rev;
    end if;
    select coalesce(nullif(nome, ''), email, '') into v_nome from public.perfis where usuario_id = auth.uid();
    insert into public.sinalizacao (empresa_id, dados, rev, por_nome, atualizado_em, atualizado_por)
    values (p_empresa, jsonb_build_object('sinais', v_sinais), 1, coalesce(v_nome, ''), now(), auth.uid())
    on conflict (empresa_id) do update
       set dados = excluded.dados, rev = public.sinalizacao.rev + 1, por_nome = excluded.por_nome,
           atualizado_em = now(), atualizado_por = excluded.atualizado_por
    returning rev into v_rev;
    return v_rev;
end $$;
revoke all on function public.salvar_sinalizacao(uuid, jsonb, integer) from public, anon;
grant execute on function public.salvar_sinalizacao(uuid, jsonb, integer) to authenticated;


-- ============================================================
-- 0.21: ESTUDO DE FROTA
-- ============================================================
-- Cada estudo guarda o cenário (fluxos, premissas, frotas a testar) e o
-- último resultado da simulação (que roda no navegador). Administrador e
-- líder criam e mudam; o fornecedor vê e faz para qualquer empresa.
create table if not exists public.estudos (
    id             uuid primary key default gen_random_uuid(),
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    nome           text not null check (char_length(nome) between 1 and 80),
    dados          jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 200000),
    resultado      jsonb check (resultado is null or (jsonb_typeof(resultado) = 'object' and length(resultado::text) <= 400000)),
    por_nome       text not null default '',
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null
);
create index if not exists estudos_empresa on public.estudos (empresa_id, atualizado_em desc);
alter table public.estudos enable row level security;
drop policy if exists estudos_ver on public.estudos;
create policy estudos_ver on public.estudos for select using (public.pode(empresa_id, 'estudo'));
revoke insert, update, delete on public.estudos from authenticated, anon;
grant select on public.estudos to authenticated;

-- cria (p_id nulo) ou atualiza; até 50 estudos por empresa
create or replace function public.salvar_estudo(p_empresa uuid, p_id uuid, p_nome text, p_dados jsonb, p_resultado jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid;
    v_nome text;
begin
    if not public.pode(p_empresa, 'estudo') then raise exception 'Só a E4M faz estudos de frota.'; end if;
    if coalesce(trim(p_nome), '') = '' then raise exception 'Dê um nome ao estudo.'; end if;
    if jsonb_typeof(p_dados) is distinct from 'object' then raise exception 'Estudo inválido.'; end if;
    if jsonb_array_length(coalesce(p_dados -> 'fluxos', '[]'::jsonb)) > 60 then raise exception 'Até 60 fluxos por estudo.'; end if;
    select coalesce(nullif(nome, ''), email, '') into v_nome from public.perfis where usuario_id = auth.uid();
    if p_id is null then
        if (select count(*) from public.estudos where empresa_id = p_empresa) >= 50 then
            raise exception 'Já são 50 estudos nesta empresa: apague os antigos.';
        end if;
        insert into public.estudos (empresa_id, nome, dados, resultado, por_nome, atualizado_por)
        values (p_empresa, left(trim(p_nome), 80), p_dados, p_resultado, coalesce(v_nome, ''), auth.uid())
        returning id into v_id;
    else
        update public.estudos set nome = left(trim(p_nome), 80), dados = p_dados, resultado = p_resultado,
               por_nome = coalesce(v_nome, ''), atualizado_em = now(), atualizado_por = auth.uid()
         where id = p_id and empresa_id = p_empresa
        returning id into v_id;
        if v_id is null then raise exception 'Estudo não encontrado.'; end if;
    end if;
    return v_id;
end $$;
revoke all on function public.salvar_estudo(uuid, uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.salvar_estudo(uuid, uuid, text, jsonb, jsonb) to authenticated;

create or replace function public.apagar_estudo(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_empresa uuid;
begin
    select empresa_id into v_empresa from public.estudos where id = p_id;
    if v_empresa is null then raise exception 'Estudo não encontrado.'; end if;
    if not public.pode(v_empresa, 'estudo') then raise exception 'Só a E4M apaga estudos de frota.'; end if;
    delete from public.estudos where id = p_id;
end $$;
revoke all on function public.apagar_estudo(uuid) from public, anon;
grant execute on function public.apagar_estudo(uuid) to authenticated;

-- ============================================================
-- 0.21: CAMADAS DO MAPA NA NUVEM (Wi-Fi, espera, obstáculos, tags, fita)
-- ============================================================
-- Um registro por empresa e dia, juntado pela aba que despacha (a líder) e
-- lido por todas: o mapa de calor deixa de depender de um navegador só.
create table if not exists public.camadas_mapa (
    empresa_id    uuid not null references public.empresas (id) on delete cascade,
    dia           date not null,
    dados         jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 600000),
    atualizado_em timestamptz not null default now(),
    primary key (empresa_id, dia)
);
alter table public.camadas_mapa enable row level security;
drop policy if exists camadas_mapa_ver on public.camadas_mapa;
create policy camadas_mapa_ver on public.camadas_mapa for select using (public.pode(empresa_id, 'ver'));
revoke insert, update, delete on public.camadas_mapa from authenticated, anon;
grant select on public.camadas_mapa to authenticated;

create or replace function public.salvar_camadas_dia(p_empresa uuid, p_dia date, p_dados jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para gravar as camadas do mapa.'; end if;
    if jsonb_typeof(p_dados) is distinct from 'object' then raise exception 'Camadas inválidas.'; end if;
    if p_dia < current_date - 2 or p_dia > current_date + 1 then raise exception 'Só o dia de hoje (ou ontem).'; end if;
    insert into public.camadas_mapa (empresa_id, dia, dados, atualizado_em) values (p_empresa, p_dia, p_dados, now())
    on conflict (empresa_id, dia) do update set dados = excluded.dados, atualizado_em = now();
    delete from public.camadas_mapa where empresa_id = p_empresa and dia < current_date - 45;
end $$;
revoke all on function public.salvar_camadas_dia(uuid, date, jsonb) from public, anon;
grant execute on function public.salvar_camadas_dia(uuid, date, jsonb) to authenticated;

-- (0.36: os estudos de prospects, a Tabela da E4M e as propostas — 0.22 e
-- 0.23 — foram para o 06_e4m.sql, que só roda no Supabase da E4M)

-- ============================================================
-- 0.23: BATERIAS
-- ============================================================
-- bateria_config: o perfil de cada modelo, a regra própria de cada Atta,
-- recarga de oportunidade, fila de carregadores, horário de ponta e os
-- alertas por e-mail (o administrador muda). Os comandos do dia (carregar
-- agora, pular a fila) ficam em "agora" (administrador, operador e líder).
-- bateria_historico: uma amostra a cada 5 min por Atta, gravada pela aba que
-- despacha: carga, de onde veio (medida ou estimada), energia gasta e
-- carregada desde a anterior e o alerta da hora (crítica, falha de carga,
-- temperatura, saúde). Fica 180 dias.
create table if not exists public.bateria_config (
    empresa_id     uuid primary key references public.empresas (id) on delete cascade,
    dados          jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object' and length(dados::text) < 60000),
    agora          jsonb not null default '{}'::jsonb check (jsonb_typeof(agora) = 'object' and length(agora::text) < 8000),
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid
);
create table if not exists public.bateria_historico (
    id             bigint generated always as identity primary key,
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    agv            text not null check (length(agv) between 1 and 16),
    em             timestamptz not null default now(),
    pct            real check (pct between 0 and 100),
    fonte          text not null default 'estimado' check (fonte in ('medido', 'estimado')),
    wh_gasto       real not null default 0 check (wh_gasto >= 0),
    wh_carregado   real not null default 0 check (wh_carregado >= 0),
    carregando     boolean not null default false,
    temperatura    real,
    saude          real,
    alerta         text not null default '' check (alerta in ('', 'critica', 'carga_falhou', 'temperatura', 'saude')),
    texto          text not null default '' check (length(texto) <= 200)
);
create index if not exists bateria_historico_empresa on public.bateria_historico (empresa_id, em desc);
create index if not exists bateria_historico_agv on public.bateria_historico (empresa_id, agv, em desc);
alter table public.bateria_config enable row level security;
alter table public.bateria_historico enable row level security;
drop policy if exists ver on public.bateria_config;
create policy ver on public.bateria_config for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.bateria_historico;
create policy ver on public.bateria_historico for select to authenticated using (public.pode(empresa_id, 'ver'));
revoke all on public.bateria_config, public.bateria_historico from anon;
revoke insert, update, delete on public.bateria_config, public.bateria_historico from authenticated;
grant select on public.bateria_config, public.bateria_historico to authenticated;

create or replace function public.salvar_bateria_config(p_empresa uuid, p_dados jsonb) returns timestamptz
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_em timestamptz;
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador muda as regras das baterias.'; end if;
    if jsonb_typeof(p_dados) is distinct from 'object' then raise exception 'Configuração inválida.'; end if;
    if exists (select 1 from jsonb_array_elements_text(coalesce(p_dados -> 'alertas' -> 'emails', '[]')) e where e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
        raise exception 'E-mail inválido nos alertas.';
    end if;
    if jsonb_array_length(coalesce(p_dados -> 'alertas' -> 'emails', '[]')) > 10 then raise exception 'No máximo 10 e-mails nos alertas.'; end if;
    insert into public.bateria_config (empresa_id, dados, atualizado_em, atualizado_por) values (p_empresa, p_dados, now(), auth.uid())
    on conflict (empresa_id) do update set dados = excluded.dados, atualizado_em = now(), atualizado_por = auth.uid()
    returning atualizado_em into v_em;
    return v_em;
end $$;

-- comando do dia para um Atta: {acao: "carregar" | "cheia" | "pular" | "nenhum", ate}
create or replace function public.bateria_comando(p_empresa uuid, p_agv text, p_acao text, p_minutos integer default 60) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
    if not public.pode(p_empresa, 'bateria') then raise exception 'Seu perfil não comanda a carga dos Atta.'; end if;
    if coalesce(p_agv, '') !~ '^[A-Za-z0-9_-]{1,16}$' then raise exception 'Atta inválido.'; end if;
    if p_acao not in ('carregar', 'cheia', 'pular', 'liberar', 'nenhum') then raise exception 'Comando inválido.'; end if;
    insert into public.bateria_config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing;
    update public.bateria_config set agora = case when p_acao = 'nenhum' then agora - p_agv
        else agora || jsonb_build_object(p_agv, jsonb_build_object('acao', p_acao, 'em', now(),
             'ate', now() + make_interval(mins => greatest(1, least(720, coalesce(p_minutos, 60)))))) end
     where empresa_id = p_empresa returning agora into v;
    return v;
end $$;

-- a aba que despacha grava as amostras (até 50 por chamada)
create or replace function public.registrar_bateria(p_empresa uuid, p_amostras jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Só quem despacha grava o histórico das baterias.'; end if;
    if jsonb_typeof(p_amostras) is distinct from 'array' or jsonb_array_length(p_amostras) > 50 then raise exception 'Amostras inválidas.'; end if;
    insert into public.bateria_historico (empresa_id, agv, em, pct, fonte, wh_gasto, wh_carregado, carregando, temperatura, saude, alerta, texto)
    select p_empresa, a ->> 'agv', least(now(), coalesce((a ->> 'em')::timestamptz, now())),
           case when a ? 'pct' and a ->> 'pct' is not null then greatest(0, least(100, (a ->> 'pct')::real)) end,
           case when a ->> 'fonte' = 'medido' then 'medido' else 'estimado' end,
           greatest(0, coalesce((a ->> 'whGasto')::real, 0)), greatest(0, coalesce((a ->> 'whCarregado')::real, 0)),
           coalesce((a ->> 'carregando')::boolean, false), (a ->> 't')::real, (a ->> 'saude')::real,
           case when a ->> 'alerta' in ('critica', 'carga_falhou', 'temperatura', 'saude') then a ->> 'alerta' else '' end,
           left(coalesce(a ->> 'texto', ''), 200)
      from jsonb_array_elements(p_amostras) a
     where coalesce(a ->> 'agv', '') ~ '^[A-Za-z0-9_-]{1,16}$'
       and exists (select 1 from public.agvs g where g.empresa_id = p_empresa and g.id = a ->> 'agv');
    get diagnostics n = row_count;
    return n;
end $$;

-- a linha do tempo: a carga média de cada Atta e a energia da frota por faixa de tempo
create or replace function public.bateria_resumo(p_empresa uuid, p_de timestamptz, p_ate timestamptz, p_passo_min integer) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not public.pode(p_empresa, 'ver') then raise exception 'Sem acesso.'; end if;
    if p_ate <= p_de or p_ate - p_de > interval '62 days' then raise exception 'Período inválido (até 62 dias).'; end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('em', g.faixa, 'agv', g.agv, 'pct', g.pct, 'whGasto', g.wh_gasto, 'whCarregado', g.wh_carregado, 'carregando', g.carregando) order by g.faixa, g.agv)
          from (select x.faixa, x.agv, round(avg(x.pct)::numeric, 1) as pct, round(sum(x.wh_gasto)::numeric, 1) as wh_gasto,
                       round(sum(x.wh_carregado)::numeric, 1) as wh_carregado, bool_or(x.carregando) as carregando
                  from (select date_bin(make_interval(mins => greatest(5, least(1440, p_passo_min))), h.em, timestamptz '2000-01-01') as faixa, h.agv, h.pct, h.wh_gasto, h.wh_carregado, h.carregando
                          from public.bateria_historico h where h.empresa_id = p_empresa and h.em >= p_de and h.em < p_ate) x
                 group by x.faixa, x.agv) g), '[]'::jsonb);
end $$;

create or replace function public.limpar_bateria_historico() returns void
language sql security definer set search_path = public, pg_temp as $$
    delete from public.bateria_historico where em < now() - interval '180 days';
$$;

revoke all on function public.salvar_bateria_config(uuid, jsonb), public.bateria_comando(uuid, text, text, integer),
    public.registrar_bateria(uuid, jsonb), public.bateria_resumo(uuid, timestamptz, timestamptz, integer), public.limpar_bateria_historico() from public, anon;
grant execute on function public.salvar_bateria_config(uuid, jsonb), public.bateria_comando(uuid, text, text, integer),
    public.registrar_bateria(uuid, jsonb), public.bateria_resumo(uuid, timestamptz, timestamptz, integer) to authenticated;

-- Os alertas de bateria (abertos pela verificar_alertas, a cada minuto, com o 03_alertas.sql):
-- a última amostra de cada Atta nos últimos 15 min com alerta, se a empresa ligou o evento.
create or replace function public.condicoes_bateria(p_empresa uuid, p_agora timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    cfg jsonb;
    v jsonb := '{}'::jsonb;
    a record;
    TITULOS constant jsonb := '{"critica": "bateria crítica", "carga_falhou": "não está carregando no carregador", "temperatura": "bateria quente", "saude": "bateria para trocar"}';
begin
    select dados -> 'alertas' into cfg from public.bateria_config where empresa_id = p_empresa;
    if cfg is null or not coalesce((cfg ->> 'ativo')::boolean, false) then return v; end if;
    for a in select distinct on (h.agv) h.agv, h.alerta, h.texto, h.pct, h.em, g.nome
               from public.bateria_historico h join public.agvs g on g.empresa_id = h.empresa_id and g.id = h.agv
              where h.empresa_id = p_empresa and h.em > p_agora - interval '15 minutes'
              order by h.agv, h.em desc loop
        if a.alerta <> '' and coalesce((cfg -> 'eventos' ->> a.alerta)::boolean, true) then
            v := v || jsonb_build_object('bateria:' || a.alerta || ':' || a.agv, jsonb_build_object(
                'tipo', 'bateria_' || a.alerta, 'agv', a.agv,
                'titulo', format('Atta %s %s: %s%s', a.agv, a.nome, TITULOS ->> a.alerta, case when a.pct is not null then format(' (%s%%)', round(a.pct)) else '' end),
                'texto', coalesce(nullif(a.texto, ''), format('Desde %s.', to_char(a.em at time zone 'America/Sao_Paulo', 'HH24:MI')))));
        end if;
    end loop;
    return v;
end $$;
revoke all on function public.condicoes_bateria(uuid, timestamptz) from public, anon, authenticated;

-- ============================================================
-- 0.25: AMBIENTE DO CLIENTE (visual novo)
-- ============================================================
-- O nome que aparece na marca do supervisório, o nome da planta, a sigla ou
-- o logo, o tema padrão e a cor de destaque da empresa. Todos da empresa
-- veem; só o administrador (e o fornecedor) muda. O site reduz o logo antes
-- de mandar (até ~90 KB; só PNG, JPEG ou WebP). As cores são só tons frios:
-- verde, âmbar, vermelho e roxo ficam para os estados (pronto, atenção,
-- falha, manutenção) e não podem virar a cor da marca.
create table if not exists public.ambiente_config (
    empresa_id     uuid primary key references public.empresas (id) on delete cascade,
    nome_exibido   text check (nome_exibido is null or length(btrim(nome_exibido)) between 1 and 60),
    planta         text check (planta is null or length(btrim(planta)) between 1 and 60),
    sigla          text check (sigla is null or sigla ~ '^[A-Za-z0-9]{1,3}$'),
    logo           text check (logo is null or (length(logo) <= 120000 and logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')),
    tema           text not null default 'auto' check (tema in ('auto', 'claro', 'escuro')),
    cor            text not null default 'azul' check (cor in ('azul', 'ceu', 'petroleo', 'indigo', 'marinho')),
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null
);
alter table public.ambiente_config enable row level security;
drop policy if exists "ambiente_config: ver" on public.ambiente_config;
create policy "ambiente_config: ver" on public.ambiente_config for select to authenticated using (public.pode(empresa_id, 'ver'));
revoke insert, update, delete on public.ambiente_config from authenticated, anon;
grant select on public.ambiente_config to authenticated;

create or replace function public.salvar_ambiente_config(p_empresa uuid, p_cfg jsonb) returns timestamptz
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_em timestamptz;
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador muda o ambiente da empresa.'; end if;
    if p_cfg is null or jsonb_typeof(p_cfg) <> 'object' or length(p_cfg::text) > 130000 then raise exception 'Configuração inválida.'; end if;
    insert into public.ambiente_config (empresa_id, nome_exibido, planta, sigla, logo, tema, cor, atualizado_em, atualizado_por)
    values (p_empresa, nullif(btrim(p_cfg ->> 'empresa'), ''), nullif(btrim(p_cfg ->> 'planta'), ''), nullif(btrim(p_cfg ->> 'sigla'), ''),
            nullif(p_cfg ->> 'logo', ''), coalesce(nullif(p_cfg ->> 'tema', ''), 'auto'), coalesce(nullif(p_cfg ->> 'cor', ''), 'azul'), now(), auth.uid())
    on conflict (empresa_id) do update set nome_exibido = excluded.nome_exibido, planta = excluded.planta, sigla = excluded.sigla,
        logo = excluded.logo, tema = excluded.tema, cor = excluded.cor, atualizado_em = now(), atualizado_por = auth.uid()
    returning atualizado_em into v_em;
    return v_em;
end $$;
revoke all on function public.salvar_ambiente_config(uuid, jsonb) from public, anon;
grant execute on function public.salvar_ambiente_config(uuid, jsonb) to authenticated;


-- ============================================================
-- 0.26: SUPERVISÃO — QUEM FEZ O QUÊ, CENTRAL DE ALARMES E
-- INTEGRAÇÃO COM MES/ERP
-- ============================================================

-- ------------------------------------------------------------
-- QUEM FEZ O QUÊ (linha do tempo da frota)
-- ------------------------------------------------------------
-- Cada ação de uma pessoa no site (tirou da manutenção, mandou configuração,
-- reconheceu alarme, pausou a frota...) e as ações automáticas do Eciton
-- (mandou carregar, desviou) ficam aqui, com o nome de quem fez. Os pedidos
-- e as manutenções já guardam quem fez nas próprias tabelas.

create table if not exists public.acoes (
    id          bigint generated always as identity primary key,
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    em          timestamptz not null default now(),
    usuario_id  uuid references auth.users (id) on delete set null,
    nome        text not null default '',
    automatico  boolean not null default false,
    agv         text not null default '',
    categoria   text not null default '',
    acao        text not null default '',
    mensagem    text not null default ''
);
create index if not exists acoes_empresa on public.acoes (empresa_id, em desc);

-- Quem chama é quem fez (o nome vem do perfil, não do site). Automática: só a
-- aba que despacha registra, como "Eciton". Visualizador não age, não registra.
create or replace function public.registrar_acao(p_empresa uuid, p_agv text, p_categoria text, p_acao text, p_mensagem text,
        p_automatico boolean default false, p_sessao text default null) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id bigint;
    v_auto boolean := coalesce(p_automatico, false);
begin
    if not public.pode(p_empresa, 'ver') then raise exception 'Sem permissão.'; end if;
    if not public.e_fornecedor() and public.meu_perfil_papel() = 'visualizador' then raise exception 'Sem permissão.'; end if;
    if v_auto and not public.e_lider_despacho(p_empresa, coalesce(p_sessao, '')) then return null; end if;
    if coalesce(p_acao, '') !~ '^[A-Za-z0-9_]{1,40}$' then raise exception 'Ação inválida.'; end if;
    -- uma aba com defeito não enche a tabela
    if (select count(*) from public.acoes where empresa_id = p_empresa and usuario_id is not distinct from auth.uid()
           and em > now() - interval '1 minute') >= 90 then
        return null;
    end if;
    insert into public.acoes (empresa_id, usuario_id, nome, automatico, agv, categoria, acao, mensagem)
    values (p_empresa, auth.uid(), case when v_auto then 'Eciton' else public.nome_de_quem() end, v_auto,
            left(coalesce(p_agv, ''), 12), left(coalesce(p_categoria, ''), 20), p_acao, left(coalesce(p_mensagem, ''), 240))
    returning id into v_id;
    return v_id;
end $$;

-- ------------------------------------------------------------
-- CENTRAL DE ALARMES
-- ------------------------------------------------------------
-- A aba que despacha (ela enxerga os Atta) abre e fecha os alarmes; quem opera
-- reconhece ("estou vendo"). Fica o tempo até reconhecer e até resolver.

create table if not exists public.alarmes (
    id                bigint generated always as identity primary key,
    empresa_id        uuid not null references public.empresas (id) on delete cascade,
    chave             text not null,
    tipo              text not null,
    severidade        text not null default 'medio' check (severidade in ('critico', 'alto', 'medio', 'baixo')),
    agv               text not null default '',
    titulo            text not null,
    texto             text not null default '',
    inicio            timestamptz not null default now(),
    fim               timestamptz,
    reconhecido_por   uuid references auth.users (id) on delete set null,
    reconhecido_nome  text not null default '',
    reconhecido_em    timestamptz,
    nota              text not null default ''
);
create unique index if not exists alarmes_abertos on public.alarmes (empresa_id, chave) where fim is null;
create index if not exists alarmes_empresa on public.alarmes (empresa_id, inicio desc);

-- Lote da aba líder: {abrir: [{chave, tipo, severidade, agv, titulo, texto, inicio}], fechar: [{chave, fim}]}
create or replace function public.registrar_alarmes(p_empresa uuid, p_sessao text, p_lote jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    n1 integer := 0;
    n2 integer := 0;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    if jsonb_array_length(coalesce(p_lote -> 'abrir', '[]')) + jsonb_array_length(coalesce(p_lote -> 'fechar', '[]')) > 200 then
        raise exception 'Lote grande demais.';
    end if;
    insert into public.alarmes (empresa_id, chave, tipo, severidade, agv, titulo, texto, inicio)
    select p_empresa, left(x.chave, 80), left(x.tipo, 30),
           case when x.severidade in ('critico', 'alto', 'medio', 'baixo') then x.severidade else 'medio' end,
           left(coalesce(x.agv, ''), 12), left(x.titulo, 160), left(coalesce(x.texto, ''), 300),
           least(greatest(coalesce(x.inicio, now()), now() - interval '1 day'), now())
      from jsonb_to_recordset(coalesce(p_lote -> 'abrir', '[]')) as x(chave text, tipo text, severidade text, agv text, titulo text, texto text, inicio timestamptz)
     where coalesce(x.chave, '') <> '' and coalesce(x.tipo, '') <> '' and coalesce(x.titulo, '') <> ''
    on conflict (empresa_id, chave) where fim is null do nothing;
    get diagnostics n1 = row_count;
    update public.alarmes a set fim = least(greatest(coalesce(x.fim, now()), a.inicio), now())
      from jsonb_to_recordset(coalesce(p_lote -> 'fechar', '[]')) as x(chave text, fim timestamptz)
     where a.empresa_id = p_empresa and a.chave = x.chave and a.fim is null;
    get diagnostics n2 = row_count;
    return n1 + n2;
end $$;

-- Reconhecer: admin, operador, líder e manutenção. Se a aba líder ainda não
-- gravou o alarme, ele entra agora (com p_dados), já reconhecido.
create or replace function public.reconhecer_alarme(p_empresa uuid, p_chave text, p_dados jsonb default '{}', p_nota text default '')
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.alarmes%rowtype;
    d jsonb := coalesce(p_dados, '{}');
begin
    if not public.pode(p_empresa, 'ver') then raise exception 'Sem permissão.'; end if;
    if not public.e_fornecedor() and public.meu_perfil_papel() not in ('admin', 'operador', 'lider', 'manutencao') then
        raise exception 'Seu perfil não reconhece alarmes.';
    end if;
    if coalesce(p_chave, '') = '' then raise exception 'Alarme inválido.'; end if;
    update public.alarmes set reconhecido_por = auth.uid(), reconhecido_nome = public.nome_de_quem(), reconhecido_em = now(),
           nota = left(coalesce(nullif(btrim(p_nota), ''), nota), 200)
     where empresa_id = p_empresa and chave = p_chave and fim is null and reconhecido_em is null
    returning * into v;
    if v.id is null then
        select * into v from public.alarmes where empresa_id = p_empresa and chave = p_chave and fim is null;
        if v.id is not null then return to_jsonb(v); end if;   -- alguém já reconheceu
        if coalesce(d ->> 'tipo', '') = '' or coalesce(d ->> 'titulo', '') = '' then raise exception 'Alarme não encontrado.'; end if;
        insert into public.alarmes (empresa_id, chave, tipo, severidade, agv, titulo, texto, inicio,
                                    reconhecido_por, reconhecido_nome, reconhecido_em, nota)
        values (p_empresa, left(p_chave, 80), left(d ->> 'tipo', 30),
                case when d ->> 'severidade' in ('critico', 'alto', 'medio', 'baixo') then d ->> 'severidade' else 'medio' end,
                left(coalesce(d ->> 'agv', ''), 12), left(d ->> 'titulo', 160), left(coalesce(d ->> 'texto', ''), 300),
                least(greatest(coalesce((d ->> 'inicio')::timestamptz, now()), now() - interval '1 day'), now()),
                auth.uid(), public.nome_de_quem(), now(), left(coalesce(p_nota, ''), 200))
        on conflict (empresa_id, chave) where fim is null do nothing
        returning * into v;
        if v.id is null then select * into v from public.alarmes where empresa_id = p_empresa and chave = p_chave and fim is null; end if;
    end if;
    insert into public.acoes (empresa_id, usuario_id, nome, agv, categoria, acao, mensagem)
    values (p_empresa, auth.uid(), public.nome_de_quem(), v.agv, 'alarme', 'ALARME_RECONHECIDO',
            left(v.titulo || coalesce(' · ' || nullif(btrim(p_nota), ''), ''), 240));
    return to_jsonb(v);
end $$;

-- Linha do tempo da frota num período: ações, eventos dos Atta, alarmes e pedidos.
-- Roda com as permissões de quem chama (as regras de cada tabela valem).
create or replace function public.linha_do_tempo(p_empresa uuid, p_de timestamptz, p_ate timestamptz default now(), p_limite integer default 1500)
returns jsonb
language sql stable set search_path = public, pg_temp as $$
    select coalesce(jsonb_agg(x order by em desc), '[]'::jsonb) from (
        select x, em from (
            select jsonb_build_object('k', 'a' || id, 'tipo', 'acao', 'em', em, 'quem', nome, 'auto', automatico, 'agv', agv,
                                      'cat', categoria, 'codigo', acao, 'texto', mensagem) x, em
              from public.acoes where empresa_id = p_empresa and em between p_de and p_ate
            union all
            select jsonb_build_object('k', 'e' || id, 'tipo', 'evento', 'em', em, 'agv', agv, 'cat', categoria, 'codigo', evento,
                                      'texto', mensagem, 'ponto', ponto), em
              from public.eventos_frota where empresa_id = p_empresa and em between p_de and p_ate
            union all
            select jsonb_build_object('k', 'l' || id, 'tipo', 'alarme', 'em', inicio, 'agv', agv, 'codigo', tipo, 'sev', severidade,
                                      'texto', titulo, 'detalhe', texto, 'fim', fim, 'rec_nome', reconhecido_nome, 'rec_em', reconhecido_em,
                                      'chave', chave), inicio
              from public.alarmes where empresa_id = p_empresa and inicio between p_de and p_ate
            union all
            select jsonb_build_object('k', 'p' || id || 'c', 'tipo', 'pedido', 'em', criado_em, 'quem', criado_por_nome, 'agv', coalesce(agv_fixo, ''),
                                      'codigo', 'PEDIDO_CRIADO', 'pedido', id, 'missao', missao, 'posto', coalesce(posto, ''),
                                      'referencia', referencia, 'carga', carga, 'origem', origem, 'estado', estado), criado_em
              from public.pedidos where empresa_id = p_empresa and criado_em between p_de and p_ate
            union all
            select jsonb_build_object('k', 'p' || id || 'f', 'tipo', 'pedido', 'em', concluido_em, 'agv', coalesce(agv, ''),
                                      'codigo', case estado when 'concluido' then 'PEDIDO_ENTREGUE' when 'falhou' then 'PEDIDO_FALHOU' else 'PEDIDO_CANCELADO' end,
                                      'pedido', id, 'missao', missao, 'posto', coalesce(posto, ''), 'texto', motivo,
                                      'referencia', referencia, 'carga', carga, 'estado', estado), concluido_em
              from public.pedidos where empresa_id = p_empresa and concluido_em between p_de and p_ate
                and estado in ('concluido', 'falhou', 'cancelado')
        ) u order by em desc limit greatest(1, least(coalesce(p_limite, 1500), 5000))
    ) v
$$;

alter table public.acoes enable row level security;
alter table public.alarmes enable row level security;
drop policy if exists ver on public.acoes;
create policy ver on public.acoes for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.alarmes;
create policy ver on public.alarmes for select to authenticated using (public.pode(empresa_id, 'ver'));
revoke all on public.acoes, public.alarmes from anon;
grant select on public.acoes, public.alarmes to authenticated;
revoke insert, update, delete on public.acoes, public.alarmes from authenticated;
revoke execute on function public.registrar_acao(uuid, text, text, text, text, boolean, text),
    public.registrar_alarmes(uuid, text, jsonb), public.reconhecer_alarme(uuid, text, jsonb, text),
    public.linha_do_tempo(uuid, timestamptz, timestamptz, integer) from public, anon;
grant execute on function public.registrar_acao(uuid, text, text, text, text, boolean, text),
    public.registrar_alarmes(uuid, text, jsonb), public.reconhecer_alarme(uuid, text, jsonb, text),
    public.linha_do_tempo(uuid, timestamptz, timestamptz, integer) to authenticated;

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        begin alter publication supabase_realtime add table public.acoes;   exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.alarmes; exception when duplicate_object then null; end;
    end if;
end $$;

-- ------------------------------------------------------------
-- INTEGRAÇÃO COM MES/ERP
-- ------------------------------------------------------------
-- O MES (ou o ERP) pede, consulta e cancela pedidos pela API do Supabase
-- (POST /rest/v1/rpc/mes_...) com uma chave da empresa no cabeçalho
-- X-Eciton-Chave. A chave aparece uma vez só, quando é criada; aqui fica só o
-- resumo (sha256). A cada mudança de estado de um pedido, o Eciton avisa o
-- MES (webhook com assinatura HMAC): ver 04_integracoes.sql.

create table if not exists public.integracoes (
    id               uuid primary key default gen_random_uuid(),
    empresa_id       uuid not null references public.empresas (id) on delete cascade,
    nome             text not null check (length(btrim(nome)) between 1 and 60),
    prefixo          text not null,
    chave_resumo     text not null unique,
    ativo            boolean not null default true,
    webhook_url      text check (webhook_url is null or webhook_url ~ '^https://[^/\s]+'),
    webhook_segredo  text not null,
    webhook_todos    boolean not null default false,
    criado_em        timestamptz not null default now(),
    criado_por       uuid references auth.users (id) on delete set null,
    ultimo_uso       timestamptz,
    janela_em        timestamptz,
    janela_n         integer not null default 0
);
create index if not exists integracoes_empresa on public.integracoes (empresa_id);

-- Fila de avisos ao MES (o envio está no 04_integracoes.sql)
create table if not exists public.integracao_envios (
    id             bigint generated always as identity primary key,
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    integracao_id  uuid not null references public.integracoes (id) on delete cascade,
    pedido_id      bigint,
    evento         text not null,
    corpo          jsonb not null,
    criado_em      timestamptz not null default now(),
    proxima_em     timestamptz not null default now(),
    tentativas     integer not null default 0,
    requisicao     bigint,
    enviado_em     timestamptz,
    status         integer,
    erro           text not null default ''
);
create index if not exists integracao_envios_pendentes on public.integracao_envios (proxima_em) where enviado_em is null;
create index if not exists integracao_envios_empresa on public.integracao_envios (empresa_id, criado_em desc);

create or replace function public.chave_aleatoria() returns text
language sql volatile set search_path = public, pg_temp as $$
    select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

-- O pedido como o MES vê
create or replace function public.pedido_para_mes(p public.pedidos) returns jsonb
language sql stable set search_path = public, pg_temp as $$
    select jsonb_build_object('id', p.id, 'externo_id', p.externo_id, 'missao', p.missao, 'posto', p.posto,
        'agv', coalesce(p.agv, p.agv_fixo), 'estado', p.estado, 'prioridade', p.prioridade, 'urgente', p.urgente,
        'referencia', p.referencia, 'carga', p.carga, 'motivo', p.motivo, 'eta_s', p.eta_s, 'origem', p.origem,
        'criado_em', p.criado_em, 'atribuido_em', p.atribuido_em, 'iniciado_em', p.iniciado_em, 'concluido_em', p.concluido_em)
$$;

-- Administrador cria a integração: a chave volta UMA vez (guarde no MES)
create or replace function public.criar_integracao(p_empresa uuid, p_nome text, p_webhook_url text default null, p_todos boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_chave text := 'ecn_' || public.chave_aleatoria();
    v public.integracoes%rowtype;
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador cria integrações.'; end if;
    if not public.tem_funcao(p_empresa, 'api_mes') then raise exception 'A integração com MES/ERP é do plano Platinum. Fale com a E4M.'; end if;
    if (select count(*) from public.integracoes where empresa_id = p_empresa) >= 10 then raise exception 'No máximo 10 integrações.'; end if;
    if nullif(btrim(p_webhook_url), '') is not null and btrim(p_webhook_url) !~ '^https://[^/\s]+' then
        raise exception 'O endereço do aviso precisa começar com https://';
    end if;
    insert into public.integracoes (empresa_id, nome, prefixo, chave_resumo, webhook_url, webhook_segredo, webhook_todos, criado_por)
    values (p_empresa, btrim(p_nome), left(v_chave, 10), encode(sha256(convert_to(v_chave, 'UTF8')), 'hex'),
            nullif(btrim(p_webhook_url), ''), 'whs_' || public.chave_aleatoria(), coalesce(p_todos, false), auth.uid())
    returning * into v;
    insert into public.acoes (empresa_id, usuario_id, nome, categoria, acao, mensagem)
    values (p_empresa, auth.uid(), public.nome_de_quem(), 'integracao', 'INTEGRACAO_CRIADA', 'Integração ' || v.nome);
    return jsonb_build_object('id', v.id, 'chave', v_chave, 'segredo', v.webhook_segredo);
end $$;

create or replace function public.alterar_integracao(p_id uuid, p_nome text, p_webhook_url text, p_todos boolean, p_ativo boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.integracoes%rowtype;
begin
    select * into v from public.integracoes where id = p_id;
    if v.id is null or not public.pode(v.empresa_id, 'administrar') then raise exception 'Só o administrador muda integrações.'; end if;
    if nullif(btrim(p_webhook_url), '') is not null and btrim(p_webhook_url) !~ '^https://[^/\s]+' then
        raise exception 'O endereço do aviso precisa começar com https://';
    end if;
    update public.integracoes set nome = coalesce(nullif(btrim(p_nome), ''), nome), webhook_url = nullif(btrim(p_webhook_url), ''),
           webhook_todos = coalesce(p_todos, webhook_todos), ativo = coalesce(p_ativo, ativo)
     where id = p_id;
    insert into public.acoes (empresa_id, usuario_id, nome, categoria, acao, mensagem)
    values (v.empresa_id, auth.uid(), public.nome_de_quem(), 'integracao', 'INTEGRACAO_ALTERADA',
            'Integração ' || coalesce(nullif(btrim(p_nome), ''), v.nome) || case when p_ativo is false then ' (desligada)' when p_ativo then ' (ligada)' else '' end);
end $$;

-- Chave nova (a antiga para de valer na hora)
create or replace function public.nova_chave_integracao(p_id uuid) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.integracoes%rowtype;
    v_chave text := 'ecn_' || public.chave_aleatoria();
begin
    select * into v from public.integracoes where id = p_id;
    if v.id is null or not public.pode(v.empresa_id, 'administrar') then raise exception 'Só o administrador muda integrações.'; end if;
    update public.integracoes set prefixo = left(v_chave, 10), chave_resumo = encode(sha256(convert_to(v_chave, 'UTF8')), 'hex') where id = p_id;
    insert into public.acoes (empresa_id, usuario_id, nome, categoria, acao, mensagem)
    values (v.empresa_id, auth.uid(), public.nome_de_quem(), 'integracao', 'INTEGRACAO_CHAVE_NOVA', 'Integração ' || v.nome);
    return v_chave;
end $$;

create or replace function public.apagar_integracao(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.integracoes%rowtype;
begin
    select * into v from public.integracoes where id = p_id;
    if v.id is null or not public.pode(v.empresa_id, 'administrar') then raise exception 'Só o administrador apaga integrações.'; end if;
    delete from public.integracoes where id = p_id;
    insert into public.acoes (empresa_id, usuario_id, nome, categoria, acao, mensagem)
    values (v.empresa_id, auth.uid(), public.nome_de_quem(), 'integracao', 'INTEGRACAO_APAGADA', 'Integração ' || v.nome);
end $$;

-- A chave do MES: no cabeçalho X-Eciton-Chave (ou em p_chave). Até 120 chamadas por minuto.
create or replace function public.integracao_da_chave(p_chave text) returns public.integracoes
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_chave text := coalesce(nullif(btrim(p_chave), ''),
                             nullif(btrim(coalesce(current_setting('request.headers', true), '{}')::json ->> 'x-eciton-chave'), ''));
    v public.integracoes%rowtype;
begin
    if v_chave is null or v_chave !~ '^ecn_[0-9a-f]{64}$' then raise exception 'Chave da integração ausente ou inválida.' using errcode = '28000'; end if;
    select i.* into v from public.integracoes i join public.empresas e on e.id = i.empresa_id
     where i.chave_resumo = encode(sha256(convert_to(v_chave, 'UTF8')), 'hex') and i.ativo and e.ativa;
    if v.id is null then raise exception 'Chave da integração ausente ou inválida.' using errcode = '28000'; end if;
    -- a API do MES é do pacote Fábrica (tabela planos › api_mes)
    if not public.tem_funcao(v.empresa_id, 'api_mes') then raise exception 'A integração com MES/ERP não está no plano desta empresa (é do Platinum).' using errcode = '28000'; end if;
    if v.janela_em is null or v.janela_em < now() - interval '1 minute' then
        update public.integracoes set janela_em = now(), janela_n = 1, ultimo_uso = now() where id = v.id;
    elsif v.janela_n >= 120 then
        raise exception 'Muitas chamadas: no máximo 120 por minuto.' using errcode = '54000';
    else
        update public.integracoes set janela_n = janela_n + 1, ultimo_uso = now() where id = v.id;
    end if;
    return v;
end $$;

-- MES pede uma missão. Mesmo externo_id = mesmo pedido (pode repetir a chamada sem medo).
create or replace function public.mes_criar_pedido(p_missao text, p_posto text default null, p_agv text default null,
        p_referencia text default null, p_carga text default null, p_prioridade integer default null,
        p_externo_id text default null, p_chave text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
    v_prio smallint;
    v public.pedidos%rowtype;
begin
    i := public.integracao_da_chave(p_chave);
    if p_externo_id is not null and btrim(p_externo_id) !~ '^[A-Za-z0-9_./:#-]{1,64}$' then raise exception 'externo_id inválido (até 64 letras, números e _ . / : # -).'; end if;
    if nullif(btrim(p_externo_id), '') is not null then
        select * into v from public.pedidos where empresa_id = i.empresa_id and externo_id = btrim(p_externo_id);
        if v.id is not null then return public.pedido_para_mes(v) || jsonb_build_object('ja_existia', true); end if;
    end if;
    select prioridade into v_prio from public.missoes where empresa_id = i.empresa_id and id = p_missao;
    if v_prio is null then raise exception 'A missão % não existe.', coalesce(p_missao, ''); end if;
    if nullif(p_posto, '') is not null and not exists (select 1 from public.postos where empresa_id = i.empresa_id and id = p_posto) then
        raise exception 'O posto % não existe.', p_posto;
    end if;
    if nullif(p_agv, '') is not null and not exists (select 1 from public.agvs where empresa_id = i.empresa_id and id = p_agv) then
        raise exception 'O Atta % não existe.', p_agv;
    end if;
    if p_prioridade is not null and p_prioridade not between 0 and 3 then raise exception 'Prioridade de 0 (baixa) a 3 (urgente).'; end if;
    insert into public.pedidos (empresa_id, missao, posto, agv_fixo, prioridade, urgente, urgente_em, criado_por_nome,
                                referencia, carga, externo_id, integracao_id, origem)
    values (i.empresa_id, p_missao, nullif(p_posto, ''), nullif(p_agv, ''), coalesce(p_prioridade, v_prio), coalesce(p_prioridade, v_prio) = 3,
            case when coalesce(p_prioridade, v_prio) = 3 then now() end, 'MES · ' || i.nome,
            left(btrim(coalesce(p_referencia, '')), 60), left(btrim(coalesce(p_carga, '')), 120), nullif(btrim(p_externo_id), ''), i.id, 'integracao')
    returning * into v;
    return public.pedido_para_mes(v);
end $$;

create or replace function public.mes_consultar_pedido(p_id bigint default null, p_externo_id text default null, p_chave text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
    v public.pedidos%rowtype;
begin
    i := public.integracao_da_chave(p_chave);
    if p_id is not null then
        select * into v from public.pedidos where empresa_id = i.empresa_id and id = p_id;
    elsif nullif(btrim(p_externo_id), '') is not null then
        select * into v from public.pedidos where empresa_id = i.empresa_id and externo_id = btrim(p_externo_id);
    else
        raise exception 'Informe p_id ou p_externo_id.';
    end if;
    if v.id is null then raise exception 'Pedido não encontrado.' using errcode = 'P0002'; end if;
    return public.pedido_para_mes(v);
end $$;

-- Lista (até 200): por referência (onde está o kit X?), estado ou desde quando
create or replace function public.mes_listar_pedidos(p_referencia text default null, p_estado text default null,
        p_desde timestamptz default null, p_limite integer default 50, p_chave text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
begin
    i := public.integracao_da_chave(p_chave);
    return coalesce((select jsonb_agg(public.pedido_para_mes(p) order by p.id desc) from (
        select * from public.pedidos p
         where p.empresa_id = i.empresa_id
           and (nullif(btrim(p_referencia), '') is null or p.referencia = btrim(p_referencia))
           and (nullif(p_estado, '') is null or p.estado = p_estado)
           and p.criado_em >= coalesce(p_desde, now() - interval '7 days')
         order by p.id desc limit greatest(1, least(coalesce(p_limite, 50), 200))) p), '[]'::jsonb);
end $$;

-- Cancela só o que ainda não saiu para um Atta (o que já saiu, só pelo supervisório)
create or replace function public.mes_cancelar_pedido(p_id bigint default null, p_externo_id text default null, p_motivo text default null, p_chave text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
    v public.pedidos%rowtype;
begin
    i := public.integracao_da_chave(p_chave);
    select * into v from public.pedidos where empresa_id = i.empresa_id
       and ((p_id is not null and id = p_id) or (p_id is null and externo_id = btrim(coalesce(p_externo_id, ''))));
    if v.id is null then raise exception 'Pedido não encontrado.' using errcode = 'P0002'; end if;
    if v.estado in ('cancelado', 'concluido', 'falhou') then return public.pedido_para_mes(v); end if;
    if v.estado <> 'pendente' then
        raise exception 'O pedido já saiu para o Atta %: cancele pelo supervisório.', coalesce(v.agv, '') using errcode = '55000';
    end if;
    update public.pedidos set estado = 'cancelado', concluido_em = now(), atualizado_em = now(),
           motivo = left('cancelado pelo MES' || coalesce(': ' || nullif(btrim(p_motivo), ''), ''), 200)
     where id = v.id returning * into v;
    return public.pedido_para_mes(v);
end $$;

-- O que o MES pode pedir: missões e postos
create or replace function public.mes_cadastro(p_chave text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
begin
    i := public.integracao_da_chave(p_chave);
    return jsonb_build_object(
        'missoes', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'prioridade', prioridade) order by id)
                               from public.missoes where empresa_id = i.empresa_id), '[]'::jsonb),
        'postos', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'ponto', ponto) order by id)
                              from public.postos where empresa_id = i.empresa_id), '[]'::jsonb),
        'atta', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome) order by id)
                            from public.agvs where empresa_id = i.empresa_id), '[]'::jsonb));
end $$;

-- Cada mudança de estado de pedido entra na fila de avisos das integrações com
-- webhook (as que pediram "todos os pedidos" ou a que criou o pedido)
create or replace function public.pedido_para_webhook() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if tg_op = 'UPDATE' and new.estado is not distinct from old.estado then return new; end if;
    insert into public.integracao_envios (empresa_id, integracao_id, pedido_id, evento, corpo)
    select new.empresa_id, i.id, new.id, 'pedido.' || new.estado,
           jsonb_build_object('evento', 'pedido.' || new.estado, 'em', now(), 'pedido', public.pedido_para_mes(new))
      from public.integracoes i
     where i.empresa_id = new.empresa_id and i.ativo and i.webhook_url is not null
       and (i.webhook_todos or i.id = new.integracao_id)
       and public.tem_funcao(new.empresa_id, 'api_mes');
    return new;
end $$;
drop trigger if exists pedido_para_webhook on public.pedidos;
create trigger pedido_para_webhook after insert or update of estado on public.pedidos
    for each row execute function public.pedido_para_webhook();

-- Situação dos avisos (para a tela Integrações)
create or replace function public.integracao_resumo(p_empresa uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador vê as integrações.'; end if;
    return coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'nome', i.nome, 'prefixo', i.prefixo, 'ativo', i.ativo, 'webhook_url', i.webhook_url, 'webhook_todos', i.webhook_todos,
        'segredo', i.webhook_segredo, 'criado_em', i.criado_em, 'ultimo_uso', i.ultimo_uso,
        'pedidos_24h', (select count(*) from public.pedidos p where p.integracao_id = i.id and p.criado_em > now() - interval '24 hours'),
        'avisos_pendentes', (select count(*) from public.integracao_envios v where v.integracao_id = i.id and v.enviado_em is null and v.tentativas < 8),
        'avisos_falhos', (select count(*) from public.integracao_envios v where v.integracao_id = i.id and v.enviado_em is null and v.tentativas >= 8),
        'ultimo_aviso', (select jsonb_build_object('em', v.criado_em, 'status', v.status, 'erro', v.erro, 'enviado_em', v.enviado_em)
                           from public.integracao_envios v where v.integracao_id = i.id order by v.id desc limit 1)
    ) order by i.criado_em) from public.integracoes i where i.empresa_id = p_empresa), '[]'::jsonb);
end $$;

alter table public.integracoes enable row level security;
alter table public.integracao_envios enable row level security;
-- nada direto: o site usa integracao_resumo (só administrador)
revoke all on public.integracoes, public.integracao_envios from anon, authenticated;

revoke execute on function public.chave_aleatoria(), public.pedido_para_mes(public.pedidos), public.pedido_para_webhook(),
    public.integracao_da_chave(text), public.criar_integracao(uuid, text, text, boolean),
    public.alterar_integracao(uuid, text, text, boolean, boolean), public.nova_chave_integracao(uuid), public.apagar_integracao(uuid),
    public.integracao_resumo(uuid),
    public.mes_criar_pedido(text, text, text, text, text, integer, text, text), public.mes_consultar_pedido(bigint, text, text),
    public.mes_listar_pedidos(text, text, timestamptz, integer, text), public.mes_cancelar_pedido(bigint, text, text, text),
    public.mes_cadastro(text) from public;
grant execute on function public.criar_integracao(uuid, text, text, boolean), public.alterar_integracao(uuid, text, text, boolean, boolean),
    public.nova_chave_integracao(uuid), public.apagar_integracao(uuid), public.integracao_resumo(uuid) to authenticated;
-- a API do MES: entra com a chave publicável do projeto + a chave da integração
grant execute on function public.mes_criar_pedido(text, text, text, text, text, integer, text, text), public.mes_consultar_pedido(bigint, text, text),
    public.mes_listar_pedidos(text, text, timestamptz, integer, text), public.mes_cancelar_pedido(bigint, text, text, text),
    public.mes_cadastro(text) to anon, authenticated;


-- ============================================================
-- 0.37: CÓPIA DOS DADOS DA EMPRESA (exportar e importar)
-- ============================================================
-- O administrador baixa um arquivo com a configuração da empresa (frota,
-- planta, missões, postos, programação, calendário, sinalização, baterias,
-- tráfego, aparência, alertas) e, se quiser, o histórico. O mesmo arquivo
-- volta em outra empresa ou em outro Eciton (da nuvem para o servidor da
-- fábrica, por exemplo). Senhas (MQTT, integrações, PIN) não vão no arquivo.
-- A planta volta pelo site (para o rascunho), o resto por importar_empresa.
create or replace function public.exportar_empresa(p_empresa uuid, p_historico_dias integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    r jsonb;
    v_dias integer := greatest(0, least(coalesce(p_historico_dias, 0), 400));
    v_desde timestamptz := now() - make_interval(days => greatest(0, least(coalesce(p_historico_dias, 0), 400)));
    tira constant text[] := array['empresa_id', 'atualizado_por', 'usuarios'];
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador exporta os dados da empresa.'; end if;
    r := jsonb_build_object(
        'formato', 'eciton-copia', 'versao', 1, 'gerado_em', now(),
        'empresa', (select jsonb_build_object('nome', nome, 'codigo', codigo, 'plano', plano) from public.empresas where id = p_empresa),
        'agvs', coalesce((select jsonb_agg((to_jsonb(a) - tira) order by a.id) from public.agvs a where a.empresa_id = p_empresa), '[]'::jsonb),
        'planta', (select jsonb_build_object('rascunho', rascunho, 'publicada', publicada, 'revisao', revisao) from public.plantas where empresa_id = p_empresa),
        'missoes', coalesce((select jsonb_agg((to_jsonb(m) - tira) order by m.id) from public.missoes m where m.empresa_id = p_empresa), '[]'::jsonb),
        'postos', coalesce((select jsonb_agg((to_jsonb(x) - tira) order by x.id) from public.postos x where x.empresa_id = p_empresa), '[]'::jsonb),
        'programacoes', coalesce((select jsonb_agg((to_jsonb(x) - tira) order by x.posto, x.missao) from public.programacoes x where x.empresa_id = p_empresa), '[]'::jsonb),
        'calendario', (select to_jsonb(x) - tira from public.calendarios x where x.empresa_id = p_empresa),
        'sinalizacao', (select to_jsonb(x) - tira from public.sinalizacao x where x.empresa_id = p_empresa),
        'bateria', (select (to_jsonb(x) - tira) - 'agora' from public.bateria_config x where x.empresa_id = p_empresa),
        'trafego', (select to_jsonb(x) - tira from public.trafego_config x where x.empresa_id = p_empresa),
        'ambiente', (select to_jsonb(x) - tira from public.ambiente_config x where x.empresa_id = p_empresa),
        'alertas', (select to_jsonb(x) - tira from public.alertas_config x where x.empresa_id = p_empresa)
    );
    if v_dias > 0 then
        r := r || jsonb_build_object('historico', jsonb_build_object('desde', v_desde, 'dias', v_dias,
            'pedidos', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.pedidos where empresa_id = p_empresa and criado_em >= v_desde order by criado_em limit 50000) x), '[]'::jsonb),
            'alarmes', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.alarmes where empresa_id = p_empresa and inicio >= v_desde order by inicio limit 20000) x), '[]'::jsonb),
            'acoes', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.acoes where empresa_id = p_empresa and em >= v_desde order by em limit 50000) x), '[]'::jsonb),
            'manutencoes', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.manutencoes where empresa_id = p_empresa and inicio >= v_desde order by inicio limit 10000) x), '[]'::jsonb),
            'eventos_frota', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.eventos_frota where empresa_id = p_empresa and em >= v_desde order by em limit 50000) x), '[]'::jsonb)));
    end if;
    return r;
end $$;

-- grava uma linha de cópia numa tabela da empresa (só as colunas que existem;
-- a chave decide se troca ou cria). Interna: só importar_empresa chama.
create or replace function public.copia_gravar(p_tabela text, p_empresa uuid, p_linha jsonb, p_chave text[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_cols text; v_upd text; v_linha jsonb := (p_linha - 'empresa_id' - 'atualizado_por' - 'atualizado_em' - 'criado_em' - 'usuarios') || jsonb_build_object('empresa_id', p_empresa);
begin
    select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position),
           string_agg(format('%1$I = excluded.%1$I', c.column_name), ', ' order by c.ordinal_position) filter (where not c.column_name = any(p_chave))
      into v_cols, v_upd
      from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = p_tabela and v_linha ? c.column_name and c.is_generated = 'NEVER' and c.is_identity = 'NO';
    if v_cols is null then return; end if;
    execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) on conflict (%s) do %s',
        p_tabela, v_cols, v_cols, p_tabela, array_to_string(p_chave, ', '), coalesce('update set ' || v_upd, 'nothing')) using v_linha;
end $$;
revoke all on function public.copia_gravar(text, uuid, jsonb, text[]) from public, anon, authenticated;

-- partes: agvs, missoes, postos, programacoes, calendario, sinalizacao, bateria, trafego, ambiente, alertas
create or replace function public.importar_empresa(p_empresa uuid, p_dados jsonb, p_partes text[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare x jsonb; n jsonb := '{}'::jsonb; k integer;
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador importa dados para a empresa.'; end if;
    if coalesce(p_dados ->> 'formato', '') <> 'eciton-copia' then raise exception 'Este arquivo não é uma cópia do Eciton.'; end if;
    if 'agvs' = any(p_partes) then
        k := 0;
        for x in select * from jsonb_array_elements(coalesce(p_dados -> 'agvs', '[]'::jsonb)) loop
            if x ->> 'modelo' is not null and not exists (select 1 from public.modelos where id = x ->> 'modelo') then x := x - 'modelo'; end if;
            perform public.copia_gravar('agvs', p_empresa, x, array['empresa_id', 'id']); k := k + 1;
        end loop;
        n := n || jsonb_build_object('agvs', k);
    end if;
    if 'missoes' = any(p_partes) then
        k := 0;
        for x in select * from jsonb_array_elements(coalesce(p_dados -> 'missoes', '[]'::jsonb)) loop
            perform public.copia_gravar('missoes', p_empresa, x, array['empresa_id', 'id']); k := k + 1;
        end loop;
        n := n || jsonb_build_object('missoes', k);
    end if;
    if 'postos' = any(p_partes) then
        k := 0;
        for x in select * from jsonb_array_elements(coalesce(p_dados -> 'postos', '[]'::jsonb)) loop
            perform public.copia_gravar('postos', p_empresa, x, array['empresa_id', 'id']); k := k + 1;
        end loop;
        n := n || jsonb_build_object('postos', k);
    end if;
    if 'programacoes' = any(p_partes) then
        k := 0;
        for x in select * from jsonb_array_elements(coalesce(p_dados -> 'programacoes', '[]'::jsonb)) loop
            perform public.copia_gravar('programacoes', p_empresa, x - 'id', array['empresa_id', 'posto', 'missao']); k := k + 1;
        end loop;
        n := n || jsonb_build_object('programacoes', k);
    end if;
    if 'calendario' = any(p_partes) and jsonb_typeof(p_dados -> 'calendario') = 'object' then perform public.copia_gravar('calendarios', p_empresa, (p_dados -> 'calendario') - 'rev' - 'por_nome', array['empresa_id']); n := n || '{"calendario": 1}'; end if;
    if 'sinalizacao' = any(p_partes) and jsonb_typeof(p_dados -> 'sinalizacao') = 'object' then perform public.copia_gravar('sinalizacao', p_empresa, (p_dados -> 'sinalizacao') - 'rev' - 'por_nome', array['empresa_id']); n := n || '{"sinalizacao": 1}'; end if;
    if 'bateria' = any(p_partes) and jsonb_typeof(p_dados -> 'bateria') = 'object' then perform public.copia_gravar('bateria_config', p_empresa, p_dados -> 'bateria', array['empresa_id']); n := n || '{"bateria": 1}'; end if;
    if 'trafego' = any(p_partes) and jsonb_typeof(p_dados -> 'trafego') = 'object' then perform public.copia_gravar('trafego_config', p_empresa, p_dados -> 'trafego', array['empresa_id']); n := n || '{"trafego": 1}'; end if;
    if 'ambiente' = any(p_partes) and jsonb_typeof(p_dados -> 'ambiente') = 'object' then perform public.copia_gravar('ambiente_config', p_empresa, p_dados -> 'ambiente', array['empresa_id']); n := n || '{"ambiente": 1}'; end if;
    if 'alertas' = any(p_partes) and jsonb_typeof(p_dados -> 'alertas') = 'object' then perform public.copia_gravar('alertas_config', p_empresa, p_dados -> 'alertas', array['empresa_id']); n := n || '{"alertas": 1}'; end if;
    return n;
end $$;
revoke all on function public.exportar_empresa(uuid, integer), public.importar_empresa(uuid, jsonb, text[]) from public, anon;
grant execute on function public.exportar_empresa(uuid, integer), public.importar_empresa(uuid, jsonb, text[]) to authenticated;


-- ============================================================
-- LICENÇA (0.35)
-- ============================================================
-- Cada Eciton (na nuvem da E4M ou no servidor do cliente) sabe a situação da
-- própria licença:
--  - nuvem da E4M: a empresa tem um contrato em lic_contratos (05_licencas.sql),
--    lido direto do banco;
--  - servidor do cliente: o agente de licença guarda aqui o "crachá" assinado
--    pela E4M (licenca_local), renovado pela internet ou por código de ativação;
--  - sem contrato nem crachá: livre (teste, demonstração, piloto sem contrato),
--    a não ser que instalacao_config diga que a licença é obrigatória (on-prem).
-- Situação: ok › aviso (15 dias antes de vencer) › carência (os dias depois do
-- vencimento, 5 por padrão) › restrito. Restrito: os Atta terminam o que estão
-- fazendo; missão, pedido, planta e Mira ficam bloqueados. Frota, emergência e
-- controle manual continuam. O mês pago segue o calendário do contrato: pagar
-- atrasado não empurra o vencimento.

create table if not exists public.instalacao_config (
    chave  text primary key check (chave ~ '^[a-z_]{2,40}$'),
    valor  jsonb not null
);
alter table public.instalacao_config enable row level security;
drop policy if exists "instalacao_config: ler" on public.instalacao_config;
create policy "instalacao_config: ler" on public.instalacao_config for select to authenticated using (true);

create table if not exists public.licenca_local (
    empresa_id        uuid primary key references public.empresas (id) on delete cascade,
    instalacao        text,                 -- id da instalação na E4M
    token             text,                 -- o crachá: E4M1.<dados>.<assinatura>
    payload           jsonb,                -- os dados do crachá (conferidos pelo agente)
    origem            text check (origem in ('agente', 'codigo')),
    conferida_em      timestamptz,          -- última conversa com a E4M (ou o código aplicado)
    erro              text,                 -- última falha do agente (sem internet, chave errada...)
    pedido_conferir   timestamptz,          -- "Conferir licença agora" (o agente atende em segundos)
    codigo_pendente   text,                 -- código de ativação colado pelo administrador
    codigo_pedido_em  timestamptz,
    codigo_resultado  text,                 -- 'ok' ou o motivo da recusa
    agente_visto_em   timestamptz           -- o agente passa por aqui a cada poucos segundos
);
alter table public.licenca_local enable row level security;
drop policy if exists "licenca_local: ver" on public.licenca_local;
create policy "licenca_local: ver" on public.licenca_local for select to authenticated using (public.pode(empresa_id, 'ver'));
-- ninguém do site grava direto: só o agente (chave de serviço) e as funções abaixo
revoke insert, update, delete on public.licenca_local from anon, authenticated;

-- A situação pelo calendário (hoje no horário de Brasília)
create or replace function public.licenca_situacao(p_pago_ate date, p_carencia integer, p_suspenso boolean,
                                                   p_hoje date default (now() at time zone 'America/Sao_Paulo')::date) returns text
language sql immutable as $$
    select case
        when p_suspenso then 'restrito'
        when p_pago_ate is null then 'restrito'
        when p_hoje <= p_pago_ate - 15 then 'ok'
        when p_hoje <= p_pago_ate then 'aviso'
        when p_hoje <= p_pago_ate + greatest(0, coalesce(p_carencia, 5)) then 'carencia'
        else 'restrito' end
$$;

create or replace function public.licenca_estado(p_empresa uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
    v_c jsonb;
    v_l public.licenca_local%rowtype;
    v_p jsonb;
    v_pago date; v_car integer; v_susp boolean; v_sit text;
    v_em_uso integer := (select count(*) from public.agvs a where a.empresa_id = p_empresa);
    v_obrig boolean := coalesce((select (valor)::text::boolean from public.instalacao_config where chave = 'licenca_obrigatoria'), false);
    v_plano text; v_base jsonb;
begin
    if p_empresa is null then return null; end if;
    -- 1) contrato na mesma base (nuvem da E4M)
    if to_regclass('public.lic_contratos') is not null then
        execute $q$
            select jsonb_build_object('contrato', c.id, 'cliente', cl.nome, 'plano', c.plano, 'adicionais', c.adicionais, 'atta', c.atta,
                                      'pago_ate', c.pago_ate, 'carencia_dias', c.carencia_dias, 'suspenso', c.status <> 'ativo')
              from public.lic_contratos c join public.lic_clientes cl on cl.id = c.cliente_id
             where c.empresa_id = $1 and c.status <> 'cancelado'
             order by c.criado_em desc limit 1 $q$ into v_c using p_empresa;
    end if;
    if v_c is not null then
        v_pago := (v_c ->> 'pago_ate')::date; v_car := (v_c ->> 'carencia_dias')::integer; v_susp := (v_c ->> 'suspenso')::boolean;
        v_plano := v_c ->> 'plano';
        v_base := jsonb_build_object('modo', 'contrato', 'cliente', v_c ->> 'cliente', 'adicionais', v_c -> 'adicionais', 'atta', (v_c ->> 'atta')::integer);
    else
        select * into v_l from public.licenca_local where empresa_id = p_empresa;
        v_p := v_l.payload;
        if v_p is not null then
            v_pago := (v_p ->> 'pago_ate')::date; v_car := (v_p ->> 'carencia_dias')::integer; v_susp := coalesce((v_p ->> 'suspenso')::boolean, false);
            v_plano := v_p ->> 'plano';
            v_base := jsonb_build_object('modo', 'token', 'cliente', v_p ->> 'cliente', 'adicionais', coalesce(v_p -> 'adicionais', '{}'::jsonb),
                'atta', (v_p ->> 'atta')::integer, 'token', v_l.token, 'instalacao', v_l.instalacao, 'origem', v_l.origem,
                'conferida_em', v_l.conferida_em, 'erro', v_l.erro, 'agente_visto_em', v_l.agente_visto_em,
                'pedido_conferir', v_l.pedido_conferir, 'codigo_resultado', v_l.codigo_resultado, 'codigo_pedido_em', v_l.codigo_pedido_em);
        elsif v_obrig then
            return jsonb_build_object('modo', 'token', 'situacao', 'nao_ativada', 'atta_em_uso', v_em_uso,
                'instalacao', v_l.instalacao, 'erro', v_l.erro, 'agente_visto_em', v_l.agente_visto_em, 'pedido_conferir', v_l.pedido_conferir,
                'codigo_resultado', v_l.codigo_resultado, 'codigo_pedido_em', v_l.codigo_pedido_em, 'conferida_em', v_l.conferida_em);
        else
            return jsonb_build_object('modo', 'livre', 'situacao', 'ok', 'atta_em_uso', v_em_uso);
        end if;
    end if;
    v_sit := public.licenca_situacao(v_pago, v_car, v_susp, v_hoje);
    return v_base || jsonb_build_object(
        'situacao', v_sit, 'plano', v_plano, 'plano_nome', (select nome from public.planos where id = v_plano),
        'pago_ate', v_pago, 'carencia_dias', coalesce(v_car, 5), 'valido_ate', v_pago + coalesce(v_car, 5), 'suspenso', coalesce(v_susp, false),
        'dias_para_vencer', v_pago - v_hoje, 'atta_em_uso', v_em_uso, 'hoje', v_hoje);
end $$;

create or replace function public.licenca_permite(p_empresa uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce(public.licenca_estado(p_empresa) ->> 'situacao', 'ok') not in ('restrito', 'nao_ativada')
$$;

-- O que o site mostra (qualquer pessoa da empresa)
create or replace function public.minha_licenca() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_empresa uuid := public.minha_empresa();
begin
    if v_empresa is null or not public.pode(v_empresa, 'ver') then return null; end if;
    return public.licenca_estado(v_empresa);
end $$;

-- "Conferir licença agora" (administrador): o agente vê em segundos e chama a E4M
create or replace function public.licenca_conferir_agora() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_empresa uuid := public.minha_empresa();
begin
    if not public.pode(v_empresa, 'administrar') then raise exception 'Só o administrador confere a licença.'; end if;
    insert into public.licenca_local (empresa_id, pedido_conferir) values (v_empresa, now())
    on conflict (empresa_id) do update set pedido_conferir = now();
    return jsonb_build_object('pedido_em', now());
end $$;

-- Código de ativação colado pelo administrador (o agente confere a assinatura e aplica)
create or replace function public.licenca_registrar_codigo(p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_empresa uuid := public.minha_empresa(); v_c text := regexp_replace(coalesce(p_codigo, ''), '\s+', '', 'g');
begin
    if not public.pode(v_empresa, 'administrar') then raise exception 'Só o administrador ativa a licença.'; end if;
    if v_c !~ '^E4M1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or length(v_c) > 4000 then raise exception 'Esse código não parece um código de ativação da E4M (começa com E4M1.).'; end if;
    insert into public.licenca_local (empresa_id, codigo_pendente, codigo_pedido_em, codigo_resultado) values (v_empresa, v_c, now(), null)
    on conflict (empresa_id) do update set codigo_pendente = v_c, codigo_pedido_em = now(), codigo_resultado = null;
    return jsonb_build_object('pedido_em', now());
end $$;

-- Bloqueios no banco (o site também bloqueia, com explicação): quem grava com a
-- chave de serviço (agente, E4M) passa; o resto não muda missão, pedido nem planta
create or replace function public.licenca_chamador_servico() returns boolean
language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
        or nullif(current_setting('request.jwt.claims', true), '') is null
$$;

create or replace function public.licenca_barrar() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_empresa uuid;
begin
    if public.licenca_chamador_servico() then return coalesce(new, old); end if;
    v_empresa := case when tg_op = 'DELETE' then old.empresa_id else new.empresa_id end;
    if not public.licenca_permite(v_empresa) then
        raise exception 'Licença do Eciton vencida: % bloqueado até a licença ser renovada. A frota, a emergência e o controle manual continuam.',
            case tg_table_name when 'missoes' then 'mudar missões fica' when 'pedidos' then 'pedir entrega fica' when 'plantas' then 'mudar a planta fica' else 'isto fica' end
            using errcode = 'P0001', hint = 'licenca';
    end if;
    return coalesce(new, old);
end $$;

drop trigger if exists licenca_missoes on public.missoes;
create trigger licenca_missoes before insert or update or delete on public.missoes for each row execute function public.licenca_barrar();
drop trigger if exists licenca_pedidos on public.pedidos;
create trigger licenca_pedidos before insert on public.pedidos for each row execute function public.licenca_barrar();
drop trigger if exists licenca_plantas on public.plantas;
create trigger licenca_plantas before insert or update on public.plantas for each row execute function public.licenca_barrar();

-- Atta além do contratado: o cadastro para no limite da licença
create or replace function public.licenca_limite_agvs() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_l jsonb; v_max integer;
begin
    if public.licenca_chamador_servico() then return new; end if;
    if tg_op = 'UPDATE' and new.id = old.id then return new; end if;   -- renomear não conta
    v_l := public.licenca_estado(new.empresa_id);
    if coalesce(v_l ->> 'modo', 'livre') = 'livre' then return new; end if;
    v_max := coalesce((v_l ->> 'atta')::integer, 0);
    if v_max > 0 and (select count(*) from public.agvs where empresa_id = new.empresa_id and id <> new.id) >= v_max then
        raise exception 'A licença cobre % Atta e todos já estão cadastrados. Para mais um, fale com a E4M.', v_max using errcode = 'P0001', hint = 'licenca';
    end if;
    return new;
end $$;
drop trigger if exists licenca_agvs on public.agvs;
create trigger licenca_agvs before insert or update on public.agvs for each row execute function public.licenca_limite_agvs();

revoke execute on function public.licenca_estado(uuid), public.licenca_barrar(), public.licenca_limite_agvs(), public.licenca_chamador_servico() from public, anon;
grant execute on function public.minha_licenca(), public.licenca_conferir_agora(), public.licenca_registrar_codigo(text), public.licenca_permite(uuid) to authenticated;

-- A Mira também respeita a licença (o site já esconde; aqui é a garantia)
create or replace function public.mira_licenca_ok() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select public.licenca_permite(public.minha_empresa())
$$;

-- ------------------------------------------------------------
-- 0.38: TIPOS DE POSTO, CARRINHOS DA TROCA E A PROGRAMAÇÃO ALTERNADA
-- ------------------------------------------------------------
-- tipo: chamada (botões que chamam missões), transferencia (o carrinho do posto recebe
-- as caixas do carrinho geral) ou troca (dois carrinhos que o Atta reveza).
-- carrinhos (troca): [{ "id": "C1", "nome": "Carrinho 1", "tag": "0C00000001", "vaga": "P14A",
--   "missao": "M201" (buscar o vazio), "devolver": "M202" (trazer cheio) }]
alter table public.postos add column if not exists tipo text not null default 'chamada';
alter table public.postos drop constraint if exists postos_tipo_check;
-- 0.40: com 'reposicao' já aqui (rodar o arquivo de novo num banco da 0.39 não pode falhar)
alter table public.postos add constraint postos_tipo_check check (tipo in ('chamada', 'transferencia', 'troca', 'reposicao')) not valid;
alter table public.postos add column if not exists carrinhos jsonb not null default '[]'::jsonb;
alter table public.postos drop constraint if exists postos_carrinhos_check;
alter table public.postos add constraint postos_carrinhos_check check (jsonb_typeof(carrinhos) = 'array' and jsonb_array_length(carrinhos) <= 4);

-- Missões: grupo (para a lista não virar uma parede com 100 missões) e o modelo de que nasceram
alter table public.missoes add column if not exists grupo text not null default '';
alter table public.missoes drop constraint if exists missoes_grupo_check;
alter table public.missoes add constraint missoes_grupo_check check (length(grupo) <= 40);
alter table public.missoes add column if not exists modelo text not null default '';
alter table public.missoes drop constraint if exists missoes_modelo_check;
alter table public.missoes add constraint missoes_modelo_check check (modelo in ('', 'transferencia', 'troca'));

-- A troca é programada para o posto (missao = 'TROCA'); cada pedido vai para o carrinho da vez.
-- carrinho_atual = o carrinho em uso (o próximo a ser trocado).
alter table public.programacoes add column if not exists carrinho_atual text not null default '';
alter table public.programacao_eventos drop constraint if exists programacao_eventos_tipo_check;
alter table public.programacao_eventos add constraint programacao_eventos_tipo_check check (tipo in ('criada', 'editada', 'desligada', 'pausada', 'retomada', 'pulada',
    'pulou', 'adiantada', 'pedido', 'carrinho'));

drop function if exists public.criar_pedido_programado(uuid, text, text, text, timestamptz, timestamptz);
create or replace function public.criar_pedido_programado(p_empresa uuid, p_sessao text, p_posto text, p_missao text,
        p_devido timestamptz, p_acaba timestamptz default null, p_missao_pedido text default null, p_proximo text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    g public.programacoes%rowtype;
    v_prio smallint;
    v_novo public.pedidos%rowtype;
    v_missao text := coalesce(nullif(p_missao_pedido, ''), p_missao);
    v_dos_carrinhos text[];
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    select * into g from public.programacoes where empresa_id = p_empresa and posto = p_posto and missao = p_missao for update;
    if g.posto is null or not g.ativo or g.pausado then return jsonb_build_object('criado', false, 'motivo', 'programação desligada ou pausada'); end if;
    -- troca: nunca mais de uma troca em aberto no posto (qualquer carrinho)
    select coalesce(array_agg(c ->> 'missao'), '{}') into v_dos_carrinhos
      from public.postos x, jsonb_array_elements(x.carrinhos) c where x.empresa_id = p_empresa and x.id = p_posto;
    if exists (select 1 from public.pedidos where empresa_id = p_empresa and posto = p_posto
                 and (missao = v_missao or (p_missao = 'TROCA' and missao = any(v_dos_carrinhos)))
                 and estado in ('pendente', 'atribuido', 'em_execucao')) then
        return jsonb_build_object('criado', false, 'motivo', 'já tem pedido em aberto');
    end if;
    if g.pular_proximo then
        update public.programacoes set pular_proximo = false, pulado_em = now() where empresa_id = p_empresa and posto = p_posto and missao = p_missao;
        insert into public.programacao_eventos (empresa_id, posto, missao, tipo, por_nome) values (p_empresa, p_posto, p_missao, 'pulou', 'Programação');
        return jsonb_build_object('criado', false, 'pulou', true);
    end if;
    select prioridade into v_prio from public.missoes where empresa_id = p_empresa and id = v_missao;
    if v_prio is null then return jsonb_build_object('criado', false, 'motivo', 'a missão não existe mais'); end if;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, criado_por, criado_por_nome, origem, devido_em, acaba_em)
    values (p_empresa, v_missao, p_posto, least(v_prio, 2), auth.uid(), 'Programação do posto ' || p_posto, 'programado', p_devido, p_acaba)
    returning * into v_novo;
    if p_proximo is not null then
        update public.programacoes set carrinho_atual = left(p_proximo, 16) where empresa_id = p_empresa and posto = p_posto and missao = p_missao;
    end if;
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, pedido, por_nome)
    values (p_empresa, p_posto, p_missao, 'pedido', v_novo.id, 'Programação');
    return jsonb_build_object('criado', true, 'pedido', to_jsonb(v_novo));
end $$;

-- "Estou usando o carrinho 2": corrige a vez da troca (quem pode pausar o posto pode)
create or replace function public.definir_carrinho_em_uso(p_empresa uuid, p_posto text, p_carrinho text, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_pessoa text := '';
begin
    if not public.pode_pausar_programacao(p_empresa, p_posto) then raise exception 'Sem permissão para este posto.'; end if;
    if not exists (select 1 from public.postos x, jsonb_array_elements(x.carrinhos) c
                    where x.empresa_id = p_empresa and x.id = p_posto and c ->> 'id' = p_carrinho) then
        raise exception 'Este posto não tem o carrinho %.', p_carrinho;
    end if;
    if public.meu_perfil_papel() = 'posto' and coalesce((select pin_pessoal from public.postos where empresa_id = p_empresa and id = p_posto), false) then
        v_pessoa := public.conferir_pin_pessoa(p_empresa, p_posto, p_pin);
        if v_pessoa is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    end if;
    update public.programacoes set carrinho_atual = p_carrinho, atualizado_em = now()
     where empresa_id = p_empresa and posto = p_posto and missao = 'TROCA';
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, motivo, por, por_nome, pessoa)
    values (p_empresa, p_posto, 'TROCA', 'carrinho', left(p_carrinho, 16), auth.uid(), public.nome_de_quem(), coalesce(v_pessoa, ''));
    return jsonb_build_object('ok', true, 'pessoa', v_pessoa);
end $$;

revoke all on function public.criar_pedido_programado(uuid, text, text, text, timestamptz, timestamptz, text, text),
    public.definir_carrinho_em_uso(uuid, text, text, text) from public, anon;
grant execute on function public.criar_pedido_programado(uuid, text, text, text, timestamptz, timestamptz, text, text),
    public.definir_carrinho_em_uso(uuid, text, text, text) to authenticated;

-- ============================================================
-- 0.39: ABASTECIMENTO POR BANDEJAS
-- (posto Reposição, almoxarifado, circuitos, carrinhos de rota, vagas e viagens)
-- ============================================================
-- O posto de reposição pede bandejas (com os part numbers que acabaram). O
-- almoxarifado monta a viagem num carrinho de rota parado numa vaga, na ordem
-- de entrega (a primeira bandeja que entra é a primeira que sai). Ao marcar
-- "Carrinho pronto", o despachante pede a viagem: um Atta pega o carrinho na
-- vaga, encosta em cada posto uma vez por bandeja e devolve o carrinho na
-- mesma vaga (com as vazias). A viagem é indivisível: as missões vão juntas
-- para a fila do mesmo Atta.

alter table public.postos drop constraint if exists postos_tipo_check;
alter table public.postos add constraint postos_tipo_check check (tipo in ('chamada', 'transferencia', 'troca', 'reposicao')) not valid;
-- part_numbers: [{ "pn": "3922907", "nome": "Anel de retenção", "cor": "amarelo" }] (a cor é a do cartão da estante)
alter table public.postos add column if not exists part_numbers jsonb not null default '[]'::jsonb;
alter table public.postos drop constraint if exists postos_part_numbers_check;
alter table public.postos add constraint postos_part_numbers_check check (jsonb_typeof(part_numbers) = 'array' and jsonb_array_length(part_numbers) <= 120);
alter table public.postos add column if not exists circuito text not null default '';

-- Circuito (milk run): sempre a mesma ordem de postos, com saídas a cada N minutos.
-- programados: postos que recebem 1 bandeja em toda saída, mesmo sem pedir.
create table if not exists public.circuitos (
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    id             text not null check (id ~ '^[A-Za-z0-9_-]{1,16}$'),
    nome           text not null check (length(btrim(nome)) between 1 and 40),
    postos         text[] not null default '{}' check (cardinality(postos) <= 12),
    programados    text[] not null default '{}' check (cardinality(programados) <= 12),
    cada_min       smallint not null default 30 check (cada_min between 5 and 480),
    primeira       text not null default '07:00' check (primeira ~ '^[0-2][0-9]:[0-5][0-9]$'),
    ultima         text not null default '22:00' check (ultima ~ '^[0-2][0-9]:[0-5][0-9]$'),
    ativo          boolean not null default true,
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null,
    primary key (empresa_id, id)
);
drop trigger if exists carimbar on public.circuitos;
create trigger carimbar before insert or update on public.circuitos for each row execute function public.carimbar();

-- Carrinho de rota: a tag (RFID) que o Atta confere ao pegar; níveis × bandejas por nível = capacidade
create table if not exists public.carrinhos_rota (
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    id             text not null check (id ~ '^[A-Za-z0-9_-]{1,16}$'),
    nome           text not null default '' check (length(nome) <= 40),
    tag            text not null default '' check (tag ~ '^[0-9A-Fa-f]{0,10}$'),
    niveis         smallint not null default 2 check (niveis between 1 and 2),
    por_nivel      smallint not null default 2 check (por_nivel between 1 and 4),
    ativo          boolean not null default true,
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null,
    primary key (empresa_id, id)
);
drop trigger if exists carimbar on public.carrinhos_rota;
create trigger carimbar before insert or update on public.carrinhos_rota for each row execute function public.carimbar();

-- Vaga do almoxarifado (ponto da planta onde o Atta pega e devolve o carrinho de rota)
create table if not exists public.vagas (
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    id             text not null check (id ~ '^[A-Za-z0-9_-]{1,16}$'),
    nome           text not null check (length(btrim(nome)) between 1 and 40),
    ponto          text not null default '',
    ordem          smallint not null default 0,
    carrinho       text not null default '',
    estado         text not null default 'livre' check (estado in ('livre', 'montando', 'pronto', 'na_rua', 'vazias')),
    viagem         bigint,
    vazias         smallint not null default 0 check (vazias between 0 and 8),
    atualizado_em  timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null,
    primary key (empresa_id, id)
);
drop trigger if exists carimbar on public.vagas;
create trigger carimbar before insert or update on public.vagas for each row execute function public.carimbar();

-- Pedido de reposição (do tablet do posto, da programação do circuito ou do almoxarifado)
create table if not exists public.reposicoes (
    id             bigint generated always as identity primary key,
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    posto          text not null,
    origem         text not null default 'tablet' check (origem in ('tablet', 'programacao', 'almoxarifado')),
    bandejas       smallint not null default 1 check (bandejas between 1 and 4),
    itens          jsonb not null default '[]'::jsonb check (jsonb_typeof(itens) = 'array' and jsonb_array_length(itens) <= 40),
    urgente        boolean not null default false,
    estado         text not null default 'aberto' check (estado in ('aberto', 'no_carrinho', 'na_rua', 'entregue', 'cancelado')),
    viagem         bigint,
    motivo         text not null default '' check (length(motivo) <= 200),
    idem           text,
    criado_por     uuid references auth.users (id) on delete set null,
    criado_por_nome text not null default '',
    criado_em      timestamptz not null default now(),
    entregue_em    timestamptz,
    atualizado_em  timestamptz not null default now()
);
create index if not exists reposicoes_abertas on public.reposicoes (empresa_id, estado, criado_em);
create unique index if not exists reposicoes_idem on public.reposicoes (empresa_id, idem) where idem is not null;

-- Viagem: o que vai no carrinho de rota, na ordem de entrega.
-- fila: [{ "posto": "B", "reposicao": 123 }] (uma entrada por bandeja; o mesmo posto fica seguido)
create table if not exists public.viagens (
    id             bigint generated always as identity primary key,
    empresa_id     uuid not null references public.empresas (id) on delete cascade,
    circuito       text not null default '',
    saida_prevista timestamptz,
    vaga           text not null default '',
    carrinho       text not null default '',
    estado         text not null default 'montando' check (estado in ('montando', 'pronto', 'na_rua', 'concluida', 'cancelada')),
    fila           jsonb not null default '[]'::jsonb check (jsonb_typeof(fila) = 'array' and jsonb_array_length(fila) <= 8),
    entregues      smallint not null default 0 check (entregues between 0 and 8),
    agv            text,
    pedidos        bigint[] not null default '{}',
    vazias         smallint not null default 0 check (vazias between 0 and 8),
    motivo         text not null default '' check (length(motivo) <= 200),
    criado_por     uuid references auth.users (id) on delete set null,
    criado_em      timestamptz not null default now(),
    pronto_em      timestamptz,
    saiu_em        timestamptz,
    concluida_em   timestamptz,
    atualizado_em  timestamptz not null default now()
);
create index if not exists viagens_empresa on public.viagens (empresa_id, estado, criado_em);

-- os pedidos de uma viagem têm origem 'viagem' (missões VG<id>-<n>, montadas pelo site)
alter table public.pedidos drop constraint if exists pedidos_origem_check;
alter table public.pedidos add constraint pedidos_origem_check check (origem in ('manual', 'programado', 'integracao', 'viagem'));

alter table public.circuitos enable row level security;
alter table public.carrinhos_rota enable row level security;
alter table public.vagas enable row level security;
alter table public.reposicoes enable row level security;
alter table public.viagens enable row level security;

drop policy if exists ver on public.circuitos;
create policy ver on public.circuitos for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists editar on public.circuitos;
create policy editar on public.circuitos for all to authenticated using (public.pode(empresa_id, 'operar')) with check (public.pode(empresa_id, 'operar'));
drop policy if exists ver on public.carrinhos_rota;
create policy ver on public.carrinhos_rota for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists editar on public.carrinhos_rota;
create policy editar on public.carrinhos_rota for all to authenticated using (public.pode(empresa_id, 'operar')) with check (public.pode(empresa_id, 'operar'));
drop policy if exists ver on public.vagas;
create policy ver on public.vagas for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists editar on public.vagas;
create policy editar on public.vagas for all to authenticated using (public.pode(empresa_id, 'operar')) with check (public.pode(empresa_id, 'operar'));
drop policy if exists ver on public.reposicoes;
create policy ver on public.reposicoes for select to authenticated using (public.pode(empresa_id, 'ver'));
drop policy if exists ver on public.viagens;
create policy ver on public.viagens for select to authenticated using (public.pode(empresa_id, 'ver'));
grant select on public.reposicoes, public.viagens to authenticated;
grant select, insert, update, delete on public.circuitos, public.carrinhos_rota, public.vagas to authenticated;
-- reposições, viagens e o estado das vagas mudam só pelas funções abaixo
revoke insert, update, delete on public.reposicoes, public.viagens from authenticated;

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        begin alter publication supabase_realtime add table public.reposicoes; exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.viagens; exception when duplicate_object then null; end;
        begin alter publication supabase_realtime add table public.vagas; exception when duplicate_object then null; end;
    end if;
end $$;

-- Pede reposição. Do tablet: só o posto dele (e o posto tem de ser do tipo reposição).
-- Já tem pedido aberto (ainda não foi para um carrinho) do mesmo posto: junta os itens nele.
create or replace function public.pedir_reposicao(p_empresa uuid, p_posto text, p_bandejas integer default 1,
        p_itens jsonb default '[]'::jsonb, p_idem text default null, p_origem text default 'tablet') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_papel text := public.meu_perfil_papel();
    v_posto public.postos%rowtype;
    v_aberto public.reposicoes%rowtype;
    v_novo public.reposicoes%rowtype;
    v_itens jsonb := coalesce(p_itens, '[]'::jsonb);
    v_origem text := case when p_origem in ('tablet', 'programacao', 'almoxarifado') then p_origem else 'tablet' end;
begin
    if not (public.pode(p_empresa, 'pedir') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Seu perfil não permite pedir reposição.'; end if;
    if v_papel = 'posto' and not public.posto_e_meu(p_empresa, p_posto) then raise exception 'Este tablet não é deste posto.'; end if;
    select * into v_posto from public.postos where empresa_id = p_empresa and id = p_posto;
    if v_posto.id is null then raise exception 'O posto % não existe.', p_posto; end if;
    if v_posto.tipo <> 'reposicao' then raise exception 'O posto % não é de reposição.', p_posto; end if;
    if jsonb_typeof(v_itens) <> 'array' or jsonb_array_length(v_itens) > 40 then raise exception 'Itens inválidos.'; end if;
    if p_idem is not null then
        select * into v_novo from public.reposicoes where empresa_id = p_empresa and idem = p_idem;
        if v_novo.id is not null then return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo), 'repetido', true); end if;
    end if;
    select * into v_aberto from public.reposicoes
     where empresa_id = p_empresa and posto = p_posto and estado = 'aberto' order by criado_em limit 1 for update;
    if v_aberto.id is not null then
        update public.reposicoes
           set itens = (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(v_aberto.itens || v_itens) x),
               bandejas = greatest(v_aberto.bandejas, least(4, greatest(1, coalesce(p_bandejas, 1)))),
               origem = case when v_aberto.origem = 'programacao' then v_origem else v_aberto.origem end,
               atualizado_em = now()
         where id = v_aberto.id returning * into v_novo;
        return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo), 'juntou', true);
    end if;
    insert into public.reposicoes (empresa_id, posto, origem, bandejas, itens, idem, criado_por, criado_por_nome)
    values (p_empresa, p_posto, v_origem, least(4, greatest(1, coalesce(p_bandejas, 1))), v_itens, p_idem, auth.uid(),
            case when v_papel = 'posto' then 'Posto ' || p_posto else public.nome_de_quem() end)
    returning * into v_novo;
    return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo));
end $$;

-- Cancela um pedido de reposição que ainda não saiu (o almoxarifado, ou o próprio posto)
create or replace function public.cancelar_reposicao(p_empresa uuid, p_id bigint, p_motivo text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.reposicoes%rowtype;
begin
    select * into v from public.reposicoes where empresa_id = p_empresa and id = p_id for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not (public.pode(p_empresa, 'almoxarifado') or (public.meu_perfil_papel() = 'posto' and public.posto_e_meu(p_empresa, v.posto))) then
        raise exception 'Sem permissão.';
    end if;
    if v.estado not in ('aberto', 'no_carrinho') then raise exception 'Este pedido já saiu.'; end if;
    update public.reposicoes set estado = 'cancelado', motivo = left(coalesce(p_motivo, ''), 200), atualizado_em = now() where id = p_id;
    return jsonb_build_object('ok', true);
end $$;

-- O almoxarifado monta (ou remonta) a viagem de uma vaga.
-- p_fila: [{ "posto": "B", "reposicao": 123 }] na ordem de entrega. p_pronto: marca "Carrinho pronto".
create or replace function public.montar_viagem(p_empresa uuid, p_vaga text, p_carrinho text, p_circuito text,
        p_saida timestamptz, p_fila jsonb, p_pronto boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_vaga public.vagas%rowtype;
    v_car public.carrinhos_rota%rowtype;
    v_viagem public.viagens%rowtype;
    v_cap integer;
    v_ids bigint[];
    v_ultimo text := null;
    v_vistos text[] := '{}';
    x jsonb;
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Seu perfil não permite montar carrinhos.'; end if;
    select * into v_vaga from public.vagas where empresa_id = p_empresa and id = p_vaga for update;
    if v_vaga.id is null then raise exception 'A vaga % não existe.', p_vaga; end if;
    if v_vaga.estado in ('na_rua') then raise exception 'O carrinho desta vaga está na rua.'; end if;
    select * into v_car from public.carrinhos_rota where empresa_id = p_empresa and id = p_carrinho and ativo;
    if v_car.id is null then raise exception 'O carrinho % não existe.', p_carrinho; end if;
    if exists (select 1 from public.vagas where empresa_id = p_empresa and id <> p_vaga and carrinho = p_carrinho) then
        raise exception 'O carrinho % está em outra vaga.', p_carrinho;
    end if;
    if exists (select 1 from public.viagens where empresa_id = p_empresa and carrinho = p_carrinho and estado = 'na_rua') then
        raise exception 'O carrinho % está na rua.', p_carrinho;
    end if;
    v_cap := v_car.niveis * v_car.por_nivel;
    if jsonb_typeof(p_fila) <> 'array' then raise exception 'Fila inválida.'; end if;
    if jsonb_array_length(p_fila) > v_cap then raise exception 'O carrinho % leva no máximo % bandejas.', p_carrinho, v_cap; end if;
    if p_pronto and jsonb_array_length(p_fila) = 0 then raise exception 'O carrinho está vazio.'; end if;
    -- o mesmo posto fica seguido (cada encosto solta a próxima bandeja)
    for x in select * from jsonb_array_elements(p_fila) loop
        if not exists (select 1 from public.postos where empresa_id = p_empresa and id = x ->> 'posto' and tipo = 'reposicao') then
            raise exception 'O posto % não é de reposição.', x ->> 'posto';
        end if;
        if (x ->> 'posto') is distinct from v_ultimo and (x ->> 'posto') = any (v_vistos) then
            raise exception 'As bandejas do posto % têm de ficar seguidas.', x ->> 'posto';
        end if;
        v_ultimo := x ->> 'posto';
        v_vistos := array_append(v_vistos, v_ultimo);
    end loop;
    select coalesce(array_agg(distinct (e ->> 'reposicao')::bigint), '{}') into v_ids
      from jsonb_array_elements(p_fila) e where (e ->> 'reposicao') is not null;
    if v_vaga.viagem is not null then
        select * into v_viagem from public.viagens where id = v_vaga.viagem and empresa_id = p_empresa for update;
        if v_viagem.estado not in ('montando', 'pronto') then v_viagem.id := null; end if;
    end if;
    -- solta o que saiu desta viagem
    if v_viagem.id is not null then
        update public.reposicoes set estado = 'aberto', viagem = null, atualizado_em = now()
         where empresa_id = p_empresa and viagem = v_viagem.id and estado = 'no_carrinho' and not (id = any (v_ids));
        update public.viagens set circuito = coalesce(p_circuito, ''), saida_prevista = p_saida, carrinho = p_carrinho, fila = p_fila,
               estado = case when p_pronto then 'pronto' else 'montando' end,
               pronto_em = case when p_pronto then now() else null end, atualizado_em = now()
         where id = v_viagem.id returning * into v_viagem;
    else
        insert into public.viagens (empresa_id, circuito, saida_prevista, vaga, carrinho, estado, fila, criado_por, pronto_em)
        values (p_empresa, coalesce(p_circuito, ''), p_saida, p_vaga, p_carrinho, case when p_pronto then 'pronto' else 'montando' end, p_fila, auth.uid(),
                case when p_pronto then now() else null end)
        returning * into v_viagem;
    end if;
    if exists (select 1 from public.reposicoes where empresa_id = p_empresa and id = any (v_ids)
                 and (estado not in ('aberto', 'no_carrinho') or (viagem is not null and viagem <> v_viagem.id))) then
        raise exception 'Um dos pedidos já está em outro carrinho ou já saiu.';
    end if;
    update public.reposicoes set estado = 'no_carrinho', viagem = v_viagem.id, atualizado_em = now()
     where empresa_id = p_empresa and id = any (v_ids);
    update public.vagas set carrinho = p_carrinho, viagem = v_viagem.id, vazias = 0,
           estado = case when p_pronto then 'pronto' else 'montando' end
     where empresa_id = p_empresa and id = p_vaga;
    return jsonb_build_object('ok', true, 'viagem', to_jsonb(v_viagem));
end $$;

-- Esvaziou as vazias (vaga livre ou pronta para montar de novo) ou trocou o carrinho da vaga à mão
create or replace function public.definir_vaga(p_empresa uuid, p_vaga text, p_carrinho text, p_estado text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.vagas%rowtype;
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Sem permissão.'; end if;
    if p_estado not in ('livre', 'montando', 'vazias') then raise exception 'Estado inválido.'; end if;
    select * into v from public.vagas where empresa_id = p_empresa and id = p_vaga for update;
    if v.id is null then raise exception 'A vaga % não existe.', p_vaga; end if;
    if v.estado = 'na_rua' then raise exception 'O carrinho desta vaga está na rua.'; end if;
    if coalesce(p_carrinho, '') <> '' and exists (select 1 from public.vagas where empresa_id = p_empresa and id <> p_vaga and carrinho = p_carrinho) then
        raise exception 'O carrinho % está em outra vaga.', p_carrinho;
    end if;
    -- a viagem que estava sendo montada nesta vaga é desfeita (os pedidos voltam para a fila)
    if v.viagem is not null and exists (select 1 from public.viagens where id = v.viagem and estado in ('montando', 'pronto')) then
        update public.reposicoes set estado = 'aberto', viagem = null, atualizado_em = now() where viagem = v.viagem and estado = 'no_carrinho';
        update public.viagens set estado = 'cancelada', motivo = 'desfeita no almoxarifado', atualizado_em = now() where id = v.viagem;
    end if;
    update public.vagas set carrinho = case when p_estado = 'livre' then '' else coalesce(p_carrinho, '') end, estado = p_estado,
           viagem = null, vazias = case when p_estado = 'vazias' then vazias else 0 end
     where empresa_id = p_empresa and id = p_vaga;
    return jsonb_build_object('ok', true);
end $$;

-- O despachante (a aba líder) cria os pedidos da viagem pronta, um por missão VG<id>-<n>:
-- 0 = pegar o carrinho na vaga; 1..k = um por posto (encosta uma vez por bandeja); k+1 = devolver na vaga.
create or replace function public.criar_pedidos_viagem(p_empresa uuid, p_sessao text, p_viagem bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.viagens%rowtype;
    v_postos text[] := '{}';
    v_ids bigint[] := '{}';
    v_id bigint;
    v_ant text := null;
    x jsonb;
    i integer := 0;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    select * into v from public.viagens where empresa_id = p_empresa and id = p_viagem for update;
    if v.id is null then raise exception 'Viagem não encontrada.'; end if;
    if v.estado <> 'pronto' then return jsonb_build_object('criado', false, 'motivo', 'a viagem não está pronta'); end if;
    if cardinality(v.pedidos) > 0 then return jsonb_build_object('criado', false, 'motivo', 'os pedidos já foram criados', 'pedidos', to_jsonb(v.pedidos)); end if;
    for x in select * from jsonb_array_elements(v.fila) loop
        if (x ->> 'posto') is distinct from v_ant then v_postos := array_append(v_postos, x ->> 'posto'); end if;
        v_ant := x ->> 'posto';
    end loop;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, criado_por, criado_por_nome, origem, referencia)
    values (p_empresa, 'VG' || v.id || '-0', null, 2, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id) returning id into v_id;
    v_ids := array_append(v_ids, v_id);
    foreach v_ant in array v_postos loop
        i := i + 1;
        insert into public.pedidos (empresa_id, missao, posto, prioridade, criado_por, criado_por_nome, origem, referencia, vinculo)
        values (p_empresa, 'VG' || v.id || '-' || i, v_ant, 2, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id, v_ids[1]) returning id into v_id;
        v_ids := array_append(v_ids, v_id);
    end loop;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, criado_por, criado_por_nome, origem, referencia, vinculo)
    values (p_empresa, 'VG' || v.id || '-' || (i + 1), null, 2, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id, v_ids[1]) returning id into v_id;
    v_ids := array_append(v_ids, v_id);
    update public.viagens set pedidos = v_ids, atualizado_em = now() where id = v.id;
    return jsonb_build_object('criado', true, 'pedidos', (select jsonb_agg(to_jsonb(p) order by p.id) from public.pedidos p where p.id = any (v_ids)));
end $$;

-- O despachante avança a viagem pelo que o Atta fez (pegou, encostou no posto n, devolveu)
-- p_passo: 0 = pegou o carrinho; 1..k = entregou no k-ésimo posto; -1 = devolveu na vaga; -2 = falhou/cancelou
create or replace function public.avancar_viagem(p_empresa uuid, p_viagem bigint, p_passo integer, p_agv text default null, p_motivo text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.viagens%rowtype;
    v_postos text[] := '{}';
    v_ant text := null;
    v_qtd integer;
    x jsonb;
begin
    if not (public.pode(p_empresa, 'despachar') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Sem permissão.'; end if;
    select * into v from public.viagens where empresa_id = p_empresa and id = p_viagem for update;
    if v.id is null then raise exception 'Viagem não encontrada.'; end if;
    for x in select * from jsonb_array_elements(v.fila) loop
        if (x ->> 'posto') is distinct from v_ant then v_postos := array_append(v_postos, x ->> 'posto'); end if;
        v_ant := x ->> 'posto';
    end loop;
    if p_passo = 0 then
        if v.estado = 'pronto' then
            update public.viagens set estado = 'na_rua', saiu_em = now(), agv = coalesce(p_agv, agv), atualizado_em = now() where id = v.id;
            update public.vagas set estado = 'na_rua' where empresa_id = p_empresa and id = v.vaga;
            update public.reposicoes set estado = 'na_rua', atualizado_em = now() where viagem = v.id and estado = 'no_carrinho';
        end if;
    elsif p_passo > 0 and p_passo <= cardinality(v_postos) then
        select count(*) into v_qtd from jsonb_array_elements(v.fila) e where e ->> 'posto' = v_postos[p_passo];
        update public.viagens
           set entregues = least(jsonb_array_length(fila), (select count(*) from jsonb_array_elements(fila) y
                                   where array_position(v_postos, y ->> 'posto') <= p_passo)),
               vazias = least(8, vazias + 1), estado = case when estado = 'pronto' then 'na_rua' else estado end, atualizado_em = now()
         where id = v.id;
        update public.reposicoes set estado = 'entregue', entregue_em = now(), atualizado_em = now()
         where viagem = v.id and posto = v_postos[p_passo] and estado in ('no_carrinho', 'na_rua');
    elsif p_passo = -1 then
        update public.viagens set estado = 'concluida', concluida_em = now(), atualizado_em = now() where id = v.id and estado <> 'cancelada';
        update public.vagas set estado = 'vazias', viagem = null, carrinho = v.carrinho, vazias = least(8, greatest(1, v.vazias))
         where empresa_id = p_empresa and id = v.vaga;
    elsif p_passo = -2 then
        update public.viagens set motivo = left(coalesce(p_motivo, ''), 200), atualizado_em = now() where id = v.id;
    end if;
    select * into v from public.viagens where id = p_viagem;
    return jsonb_build_object('ok', true, 'viagem', to_jsonb(v));
end $$;

revoke all on function public.pedir_reposicao(uuid, text, integer, jsonb, text, text), public.cancelar_reposicao(uuid, bigint, text),
    public.montar_viagem(uuid, text, text, text, timestamptz, jsonb, boolean), public.definir_vaga(uuid, text, text, text),
    public.criar_pedidos_viagem(uuid, text, bigint), public.avancar_viagem(uuid, bigint, integer, text, text) from public, anon;
grant execute on function public.pedir_reposicao(uuid, text, integer, jsonb, text, text), public.cancelar_reposicao(uuid, bigint, text),
    public.montar_viagem(uuid, text, text, text, timestamptz, jsonb, boolean), public.definir_vaga(uuid, text, text, text),
    public.criar_pedidos_viagem(uuid, text, bigint), public.avancar_viagem(uuid, bigint, integer, text, text) to authenticated;


-- ============================================================
-- 0.40: FLUXOS DOS POSTOS, PREPARO, LINHA PARADA, REGRAS DA OPERAÇÃO
-- ============================================================
-- O posto nasce de uma estação "Posto de linha" da planta e tem FLUXOS (o material
-- que chega ou sai): troca, transferência, reposição, entre postos, retirada. As
-- missões dos fluxos são montadas pelo site na hora, com código fixo:
--   F<n>-L<k> troca: levar o carrinho k vazio     F<n>-T<k> troca: trazer o carrinho k cheio
--   F<n>-E    entre postos                          F<n>-R    retirada
-- (transferência e reposição saem na viagem do carrinho de rota: VG<viagem>-<n>).
-- "botoes" do posto guarda só os botões extras (missão livre). O pedido que espera
-- o almoxarifado fica "preparando" até o "pronto". Linha parada fica acima de urgente
-- e o tempo conta até o material chegar. Ordem de frota (OF-<ponto>) vai para um Atta
-- só, depois do que ele estiver fazendo.

-- ---------- postos ----------
alter table public.postos add column if not exists estacao text not null default '';
alter table public.postos add column if not exists fluxos jsonb not null default '[]'::jsonb;
alter table public.postos drop constraint if exists postos_fluxos_check;
alter table public.postos add constraint postos_fluxos_check check (jsonb_typeof(fluxos) = 'array' and jsonb_array_length(fluxos) <= 8);
alter table public.postos add column if not exists tablet jsonb not null default '{}'::jsonb;
alter table public.postos drop constraint if exists postos_tablet_check;
alter table public.postos add constraint postos_tablet_check check (jsonb_typeof(tablet) = 'object');
alter table public.postos add column if not exists ativo boolean not null default true;
alter table public.postos add column if not exists excecoes jsonb not null default '{}'::jsonb;
alter table public.postos drop constraint if exists postos_excecoes_check;
alter table public.postos add constraint postos_excecoes_check check (jsonb_typeof(excecoes) = 'object');
-- o "tipo" de antes (chamada, troca...) não manda mais: fica só para leitura das versões antigas
alter table public.postos drop constraint if exists postos_tipo_check;
update public.postos set estacao = ponto where estacao = '' and ponto <> '';

-- ---------- pedidos ----------
alter table public.pedidos drop constraint if exists pedidos_estado_check;
alter table public.pedidos add constraint pedidos_estado_check
    check (estado in ('preparando', 'pendente', 'atribuido', 'em_execucao', 'concluido', 'cancelado', 'falhou'));
alter table public.pedidos add column if not exists pronto_em timestamptz;
alter table public.pedidos add column if not exists falta text not null default '';
alter table public.pedidos add column if not exists falta_em timestamptz;
alter table public.pedidos add column if not exists adiado_ate timestamptz;
alter table public.pedidos add column if not exists parada boolean not null default false;
alter table public.pedidos add column if not exists parada_em timestamptz;
alter table public.pedidos add column if not exists parada_fim timestamptz;
alter table public.pedidos add column if not exists parada_por uuid references auth.users (id) on delete set null;
alter table public.pedidos add column if not exists parada_por_nome text not null default '';
alter table public.pedidos add column if not exists ordem_frota boolean not null default false;
create index if not exists pedidos_parada on public.pedidos (empresa_id, parada_em) where parada;

-- ---------- reposição, viagem e vaga ----------
alter table public.reposicoes add column if not exists modo text not null default 'reposicao';
alter table public.reposicoes drop constraint if exists reposicoes_modo_check;
alter table public.reposicoes add constraint reposicoes_modo_check check (modo in ('reposicao', 'transferencia'));
alter table public.reposicoes add column if not exists fluxo text not null default '';
alter table public.reposicoes add column if not exists parada boolean not null default false;
alter table public.reposicoes add column if not exists parada_em timestamptz;
alter table public.reposicoes add column if not exists parada_fim timestamptz;
alter table public.reposicoes add column if not exists parada_por uuid references auth.users (id) on delete set null;
alter table public.reposicoes add column if not exists parada_por_nome text not null default '';
alter table public.reposicoes add column if not exists falta text not null default '';
alter table public.reposicoes add column if not exists falta_em timestamptz;
alter table public.reposicoes add column if not exists primeira boolean not null default false;
alter table public.viagens add column if not exists expressa boolean not null default false;
alter table public.vagas add column if not exists supermercado text not null default '';

-- "Falta material": cada aviso fica no histórico
create table if not exists public.faltas_material (
    id          bigint generated always as identity primary key,
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    pedido      bigint,
    reposicao   bigint,
    posto       text not null default '',
    texto       text not null check (length(texto) between 1 and 120),
    por         uuid references auth.users (id) on delete set null,
    por_nome    text not null default '',
    em          timestamptz not null default now()
);
create index if not exists faltas_material_empresa on public.faltas_material (empresa_id, em);
alter table public.faltas_material enable row level security;
drop policy if exists ver on public.faltas_material;
create policy ver on public.faltas_material for select to authenticated using (public.pode(empresa_id, 'ver'));
grant select on public.faltas_material to authenticated;
revoke insert, update, delete on public.faltas_material from authenticated;

-- ---------- regras da operação (uma linha por empresa) ----------
-- valores: { "<chave>": { "v": <valor>, "por": "<nome>", "em": <ms> } }; ciclos: { "agv:A1": { "n": 12, "desde": <ms> } }
create table if not exists public.config_operacao (
    empresa_id     uuid primary key references public.empresas (id) on delete cascade,
    valores        jsonb not null default '{}'::jsonb check (jsonb_typeof(valores) = 'object'),
    ciclos         jsonb not null default '{}'::jsonb check (jsonb_typeof(ciclos) = 'object'),
    atualizado_em  timestamptz not null default now()
);
alter table public.config_operacao enable row level security;
drop policy if exists ver on public.config_operacao;
create policy ver on public.config_operacao for select to authenticated using (public.pode(empresa_id, 'ver'));
grant select on public.config_operacao to authenticated;
revoke insert, update, delete on public.config_operacao from authenticated;

-- ---------- as missões dos fluxos ----------
-- O fluxo dono de uma missão F<n>-x (posto ativo)
create or replace function public.fluxo_da_missao(p_empresa uuid, p_missao text) returns table (posto text, fluxo jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
    select p.id, f
      from public.postos p, jsonb_array_elements(p.fluxos) f
     where p.empresa_id = p_empresa and p.ativo
       and coalesce(p_missao, '') ~ '^F[0-9]{1,5}-(L[0-9]|T[0-9]|E|R)$'
       and f ->> 'id' = split_part(p_missao, '-', 1)
     limit 1
$$;

-- A prioridade da missão (nula = não existe): cadastrada, gerada por um fluxo ou ordem de frota
create or replace function public.prioridade_da_missao(p_empresa uuid, p_missao text) returns smallint
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    v_posto text;
    v_fluxo jsonb;
    v_var text;
    v_k integer;
begin
    if coalesce(p_missao, '') ~ '^F[0-9]{1,5}-(L[0-9]|T[0-9]|E|R)$' then
        select x.posto, x.fluxo into v_posto, v_fluxo from public.fluxo_da_missao(p_empresa, p_missao) x;
        if v_posto is null then return null; end if;
        v_var := split_part(p_missao, '-', 2);
        if v_var ~ '^[LT][0-9]$' then
            v_k := substr(v_var, 2)::integer;
            if v_fluxo ->> 'modo' <> 'troca' or v_k < 1 or v_k > jsonb_array_length(coalesce(v_fluxo -> 'carrinhos', '[]'::jsonb)) then return null; end if;
        elsif v_var = 'E' and v_fluxo ->> 'modo' <> 'entre_postos' then return null;
        elsif v_var = 'R' and v_fluxo ->> 'modo' <> 'retirada' then return null;
        end if;
        return least(2, greatest(0, coalesce(nullif(v_fluxo ->> 'prioridade', '')::smallint, 1)));
    end if;
    if coalesce(p_missao, '') ~ '^OF-[A-Za-z0-9_-]{1,16}$' then return 0; end if;
    return (select prioridade from public.missoes where empresa_id = p_empresa and id = p_missao);
end $$;

-- A missão é um botão deste posto? (um botão extra, ou gerada por um fluxo dele; o "trazer cheio"
-- da troca só nasce sozinho, nunca pelo tablet)
create or replace function public.missao_do_posto(p_empresa uuid, p_posto text, p_missao text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select exists (select 1 from public.postos p, jsonb_array_elements(p.botoes) b
                    where p.empresa_id = p_empresa and p.id = p_posto and p.ativo and b ->> 'missao' = p_missao)
        or (coalesce(p_missao, '') ~ '^F[0-9]{1,5}-(L[0-9]|E|R)$'
            and exists (select 1 from public.fluxo_da_missao(p_empresa, p_missao) x where x.posto = p_posto)
            and public.prioridade_da_missao(p_empresa, p_missao) is not null)
$$;

-- ---------- pedir (0.40: missões dos fluxos e posto desativado) ----------
create or replace function public.criar_pedido(p_empresa uuid, p_missao text, p_posto text default null,
        p_agv text default null, p_vinculo bigint default null, p_repetir boolean default false, p_pin text default null,
        p_referencia text default null, p_carga text default null, p_idem text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_papel text := public.meu_perfil_papel();
    v_prio smallint;
    v_urgente_por uuid;
    v_igual bigint;
    v_novo public.pedidos%rowtype;
begin
    if not public.pode(p_empresa, 'pedir') then raise exception 'Seu perfil não permite pedir missões.'; end if;
    if p_idem is not null then
        if p_idem !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'Chave do pedido inválida.'; end if;
        select * into v_novo from public.pedidos where empresa_id = p_empresa and idem = p_idem;
        if v_novo.id is not null then return to_jsonb(v_novo) || jsonb_build_object('ja_existia', true); end if;
    end if;
    if coalesce(p_missao, '') ~ '^OF-' then raise exception 'Ordem de frota é dada pela frota (Ir para o ponto).'; end if;
    v_prio := public.prioridade_da_missao(p_empresa, p_missao);
    if v_prio is null then raise exception 'A missão % não existe.', p_missao; end if;
    if p_posto is not null and not exists (select 1 from public.postos where empresa_id = p_empresa and id = p_posto) then
        raise exception 'O posto % não existe.', p_posto;
    end if;
    if p_posto is not null and not coalesce((select ativo from public.postos where empresa_id = p_empresa and id = p_posto), true) then
        raise exception 'O posto % está desativado (a estação saiu da planta).', p_posto;
    end if;
    if v_papel = 'posto' then
        if p_posto is null or not public.posto_e_meu(p_empresa, p_posto) then raise exception 'Este posto não é seu.'; end if;
        if not public.missao_do_posto(p_empresa, p_posto, p_missao) then
            raise exception 'A missão % não é um botão deste posto.', p_missao;
        end if;
        p_agv := null;
    end if;
    if p_pin is not null then
        if p_posto is not null and not coalesce((select permite_urgente from public.postos where empresa_id = p_empresa and id = p_posto), false) then
            raise exception 'Este posto não aceita pedido urgente.';
        end if;
        v_urgente_por := public.conferir_pin(p_empresa, p_pin);
        if v_urgente_por is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    end if;
    if not coalesce(p_repetir, false) then
        select id into v_igual from public.pedidos
         where empresa_id = p_empresa and missao = p_missao and posto is not distinct from p_posto
           and agv_fixo is not distinct from nullif(p_agv, '') and estado in ('preparando', 'pendente', 'atribuido')
         limit 1;
        if v_igual is not null then
            raise exception 'Já existe um pedido igual aguardando (#%).', v_igual using hint = 'repetido';
        end if;
    end if;
    insert into public.pedidos (empresa_id, missao, posto, agv_fixo, prioridade, urgente, urgente_por, urgente_em,
                                vinculo, criado_por, criado_por_nome, referencia, carga, idem)
    values (p_empresa, p_missao, p_posto, nullif(p_agv, ''), case when v_urgente_por is null then v_prio else 3 end,
            v_urgente_por is not null, v_urgente_por, case when v_urgente_por is null then null else now() end,
            p_vinculo, auth.uid(), coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = auth.uid()), ''),
            left(btrim(coalesce(p_referencia, '')), 60), left(btrim(coalesce(p_carga, '')), 120), p_idem)
    returning * into v_novo;
    if p_posto is not null and exists (select 1 from public.programacoes g where g.empresa_id = p_empresa and g.posto = p_posto
                                          and g.missao = p_missao and g.ativo and not g.pausado) then
        update public.pedidos set adiantado = true where id = v_novo.id returning * into v_novo;
        insert into public.programacao_eventos (empresa_id, posto, missao, tipo, pedido, por, por_nome)
        values (p_empresa, p_posto, p_missao, 'adiantada', v_novo.id, auth.uid(), public.nome_de_quem());
    end if;
    return to_jsonb(v_novo);
end $$;

-- Urgente: também o pedido que ainda está no almoxarifado (preparando)
create or replace function public.tornar_urgente(p_pedido bigint, p_pin text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
    v_quem uuid;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if public.pode(v.empresa_id, 'urgente') then
        v_quem := auth.uid();
    elsif public.meu_perfil_papel() = 'posto' and public.pode(v.empresa_id, 'pedir') and public.posto_e_meu(v.empresa_id, v.posto) then
        if not coalesce((select permite_urgente from public.postos where empresa_id = v.empresa_id and id = v.posto), false) then
            raise exception 'Este posto não aceita pedido urgente.';
        end if;
        v_quem := public.conferir_pin(v.empresa_id, p_pin);
        if v_quem is null then return 'PIN não confere.'; end if;
    else
        raise exception 'Sem permissão para tornar o pedido urgente.';
    end if;
    if v.estado not in ('pendente', 'preparando') then raise exception 'O pedido já saiu para o AGV %; não dá mais para mudar a prioridade.', coalesce(v.agv, ''); end if;
    update public.pedidos set prioridade = 3, urgente = true, urgente_por = v_quem, urgente_em = now(), atualizado_em = now()
     where id = p_pedido;
    return 'ok';
end $$;

-- Cancela: também o que está no almoxarifado
create or replace function public.cancelar_pedido(p_pedido bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if public.pode(v.empresa_id, 'operar') then
        if v.estado not in ('preparando', 'pendente', 'atribuido') then raise exception 'O pedido já começou; cancele a missão no AGV.'; end if;
    elsif public.meu_perfil_papel() = 'posto' and public.pode(v.empresa_id, 'pedir') and public.posto_e_meu(v.empresa_id, v.posto) then
        if v.estado not in ('preparando', 'pendente') then raise exception 'O AGV já está a caminho; peça ao operador para cancelar.'; end if;
    else
        raise exception 'Sem permissão para cancelar.';
    end if;
    update public.pedidos set estado = 'cancelado', concluido_em = now(), atualizado_em = now(),
           parada_fim = case when parada and parada_fim is null then now() else parada_fim end,
           motivo = 'cancelado por ' || coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = auth.uid()), '?')
     where id = p_pedido;
end $$;

-- O despachante acompanha o pedido. 0.40: a linha parada acaba quando o material chega
-- (na troca, no "trazer cheio": o "levar vazio" não fecha).
create or replace function public.atualizar_pedido(p_pedido bigint, p_estado text, p_motivo text, p_sessao text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then return false; end if;
    if not public.pode(v.empresa_id, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(v.empresa_id, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    if not ((v.estado = 'atribuido' and p_estado in ('em_execucao', 'pendente', 'falhou', 'concluido'))
         or (v.estado = 'em_execucao' and p_estado in ('concluido', 'falhou'))) then
        return false;
    end if;
    update public.pedidos set estado = p_estado,
           motivo = case when coalesce(p_motivo, '') = '' then motivo else left(p_motivo, 200) end,
           agv = case when p_estado = 'pendente' then null else agv end,
           atribuido_em = case when p_estado = 'pendente' then null else atribuido_em end,
           iniciado_em = case when p_estado = 'em_execucao' then now() else iniciado_em end,
           concluido_em = case when p_estado in ('concluido', 'falhou') then now() else concluido_em end,
           parada_fim = case when p_estado = 'concluido' and parada and parada_fim is null and missao !~ '^F[0-9]{1,5}-L[0-9]$' then now() else parada_fim end,
           atualizado_em = now()
     where id = p_pedido;
    return true;
end $$;

-- ---------- preparo no almoxarifado ----------
-- A aba que despacha cria o próximo pedido do fluxo (troca: trazer o carrinho cheio), esperando o "pronto".
-- Herda a urgência e a linha parada do pedido anterior.
create or replace function public.criar_pedido_preparo(p_empresa uuid, p_sessao text, p_missao text, p_posto text, p_vinculo bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_ant public.pedidos%rowtype;
    v_novo public.pedidos%rowtype;
    v_prio smallint;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    if coalesce(p_missao, '') !~ '^F[0-9]{1,5}-T[0-9]$' then raise exception 'Só o "trazer cheio" da troca espera o almoxarifado.'; end if;
    v_prio := public.prioridade_da_missao(p_empresa, p_missao);
    if v_prio is null then raise exception 'A missão % não existe.', p_missao; end if;
    select * into v_novo from public.pedidos where empresa_id = p_empresa and missao = p_missao and posto is not distinct from p_posto
       and estado in ('preparando', 'pendente', 'atribuido', 'em_execucao') limit 1;
    if v_novo.id is not null then return to_jsonb(v_novo) || jsonb_build_object('ja_existia', true); end if;
    select * into v_ant from public.pedidos where id = p_vinculo and empresa_id = p_empresa;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_por, urgente_em, estado, vinculo,
                                criado_por, criado_por_nome, parada, parada_em, parada_por, parada_por_nome)
    values (p_empresa, p_missao, p_posto, case when coalesce(v_ant.urgente, false) then 3 else v_prio end,
            coalesce(v_ant.urgente, false), v_ant.urgente_por, v_ant.urgente_em, 'preparando', v_ant.id,
            auth.uid(), 'Troca (automático)', coalesce(v_ant.parada, false) and v_ant.parada_fim is null,
            case when coalesce(v_ant.parada, false) and v_ant.parada_fim is null then v_ant.parada_em end,
            case when coalesce(v_ant.parada, false) and v_ant.parada_fim is null then v_ant.parada_por end,
            case when coalesce(v_ant.parada, false) and v_ant.parada_fim is null then v_ant.parada_por_nome else '' end)
    returning * into v_novo;
    return to_jsonb(v_novo);
end $$;

-- O almoxarifado terminou: o pedido entra na fila do despachante
create or replace function public.pedido_pronto(p_pedido bigint) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not public.pode(v.empresa_id, 'almoxarifado') then raise exception 'Seu perfil não permite marcar pronto.'; end if;
    if v.estado <> 'preparando' then return 'Este pedido não está esperando o almoxarifado.'; end if;
    update public.pedidos set estado = 'pendente', pronto_em = now(), falta = '', falta_em = null, adiado_ate = null, atualizado_em = now()
     where id = p_pedido;
    return 'ok';
end $$;

-- Falta material: o pedido fica parado, o posto vê o aviso e fica no histórico (texto vazio tira o aviso)
create or replace function public.pedido_falta(p_pedido bigint, p_texto text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
    v_t text := left(btrim(coalesce(p_texto, '')), 120);
begin
    select * into v from public.pedidos where id = p_pedido for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not public.pode(v.empresa_id, 'almoxarifado') then raise exception 'Sem permissão.'; end if;
    if v.estado <> 'preparando' then return 'Este pedido não está esperando o almoxarifado.'; end if;
    update public.pedidos set falta = v_t, falta_em = case when v_t = '' then null else now() end, atualizado_em = now() where id = p_pedido;
    if v_t <> '' then
        insert into public.faltas_material (empresa_id, pedido, posto, texto, por, por_nome)
        values (v.empresa_id, v.id, coalesce(v.posto, ''), v_t, auth.uid(), public.nome_de_quem());
    end if;
    return 'ok';
end $$;

-- Adiar: desce na fila do almoxarifado por alguns minutos (0 tira o adiamento)
create or replace function public.pedido_adiar(p_pedido bigint, p_minutos integer) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
    v_m integer := least(240, greatest(0, coalesce(p_minutos, 0)));
begin
    select * into v from public.pedidos where id = p_pedido for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not public.pode(v.empresa_id, 'almoxarifado') then raise exception 'Sem permissão.'; end if;
    if v.estado <> 'preparando' then return 'Este pedido não está esperando o almoxarifado.'; end if;
    update public.pedidos set adiado_ate = case when v_m = 0 then null else now() + make_interval(mins => v_m) end, atualizado_em = now()
     where id = p_pedido;
    return 'ok';
end $$;

-- ---------- linha parada ----------
-- Acima de urgente. Quem tem "urgente" marca direto; o tablet do posto com o PIN de um líder.
-- Promove o pedido aberto da missão (na troca, também o "trazer cheio" do mesmo carrinho);
-- sem pedido aberto, cria um. O tempo conta até o material chegar.
create or replace function public.marcar_linha_parada(p_empresa uuid, p_posto text, p_missao text, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_quem uuid;
    v_prio smallint;
    v public.pedidos%rowtype;
    v_irmaos text[] := array[p_missao];
begin
    if not exists (select 1 from public.postos where empresa_id = p_empresa and id = p_posto and ativo) then raise exception 'O posto % não existe.', p_posto; end if;
    if not coalesce((select permite_urgente from public.postos where empresa_id = p_empresa and id = p_posto), false) then
        raise exception 'Este posto não aceita pedido urgente.';
    end if;
    if public.pode(p_empresa, 'urgente') then
        v_quem := auth.uid();
    elsif public.meu_perfil_papel() = 'posto' and public.pode(p_empresa, 'pedir') and public.posto_e_meu(p_empresa, p_posto) then
        v_quem := public.conferir_pin(p_empresa, p_pin);
        if v_quem is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    else
        raise exception 'Sem permissão para marcar linha parada.';
    end if;
    if coalesce(p_missao, '') ~ '^F[0-9]{1,5}-L[0-9]$' then
        v_irmaos := array_append(v_irmaos, split_part(p_missao, '-', 1) || '-T' || substr(split_part(p_missao, '-', 2), 2));
    end if;
    select * into v from public.pedidos where empresa_id = p_empresa and posto = p_posto and missao = any (v_irmaos)
       and estado in ('preparando', 'pendente', 'atribuido', 'em_execucao') order by id desc limit 1 for update;
    if v.id is not null and v.parada and v.parada_fim is null then
        return jsonb_build_object('erro', 'A linha parada já está marcada no pedido #' || v.id || '.');
    end if;
    if v.id is null then
        if p_missao !~ '^F[0-9]{1,5}-(L[0-9]|E|R)$' and not public.missao_do_posto(p_empresa, p_posto, p_missao) then
            raise exception 'A missão % não é deste posto.', p_missao;
        end if;
        v_prio := public.prioridade_da_missao(p_empresa, p_missao);
        if v_prio is null then raise exception 'A missão % não existe.', p_missao; end if;
        insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_por, urgente_em, criado_por, criado_por_nome)
        values (p_empresa, p_missao, p_posto, 3, true, v_quem, now(), auth.uid(), 'Posto ' || p_posto || ' (linha parada)')
        returning * into v;
    end if;
    update public.pedidos set parada = true, parada_em = now(), parada_fim = null, parada_por = v_quem,
           parada_por_nome = coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = v_quem), ''),
           urgente = true, urgente_por = coalesce(urgente_por, v_quem), urgente_em = coalesce(urgente_em, now()), prioridade = 3, atualizado_em = now()
     where id = v.id returning * into v;
    return to_jsonb(v);
end $$;

-- ---------- reposição e transferência (pelo fluxo do posto) ----------
drop function if exists public.pedir_reposicao(uuid, text, integer, jsonb, text, text);
create or replace function public.pedir_reposicao(p_empresa uuid, p_posto text, p_bandejas integer default 1,
        p_itens jsonb default '[]'::jsonb, p_idem text default null, p_origem text default 'tablet',
        p_fluxo text default '', p_urgente boolean default false, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_papel text := public.meu_perfil_papel();
    v_posto public.postos%rowtype;
    v_fluxo jsonb;
    v_aberto public.reposicoes%rowtype;
    v_novo public.reposicoes%rowtype;
    v_itens jsonb := coalesce(p_itens, '[]'::jsonb);
    v_origem text := case when p_origem in ('tablet', 'programacao', 'almoxarifado') then p_origem else 'tablet' end;
    v_urgente boolean := coalesce(p_urgente, false);
    v_quem uuid;
begin
    if not (public.pode(p_empresa, 'pedir') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Seu perfil não permite pedir reposição.'; end if;
    if v_papel = 'posto' and not public.posto_e_meu(p_empresa, p_posto) then raise exception 'Este tablet não é deste posto.'; end if;
    select * into v_posto from public.postos where empresa_id = p_empresa and id = p_posto;
    if v_posto.id is null then raise exception 'O posto % não existe.', p_posto; end if;
    if not v_posto.ativo then raise exception 'O posto % está desativado.', p_posto; end if;
    select f into v_fluxo from jsonb_array_elements(v_posto.fluxos) f
     where f ->> 'modo' in ('reposicao', 'transferencia') and (coalesce(p_fluxo, '') = '' or f ->> 'id' = p_fluxo)
     order by (f ->> 'modo' = 'reposicao') desc limit 1;
    if v_fluxo is null then raise exception 'O posto % não tem fluxo de reposição nem de transferência.', p_posto; end if;
    if jsonb_typeof(v_itens) <> 'array' or jsonb_array_length(v_itens) > 40 then raise exception 'Itens inválidos.'; end if;
    if v_urgente then
        if not v_posto.permite_urgente then raise exception 'Este posto não aceita pedido urgente.'; end if;
        if not public.pode(p_empresa, 'urgente') then
            v_quem := public.conferir_pin(p_empresa, p_pin);
            if v_quem is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
        end if;
    end if;
    if p_idem is not null then
        select * into v_novo from public.reposicoes where empresa_id = p_empresa and idem = p_idem;
        if v_novo.id is not null then return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo), 'repetido', true); end if;
    end if;
    select * into v_aberto from public.reposicoes
     where empresa_id = p_empresa and posto = p_posto and estado = 'aberto' and modo = v_fluxo ->> 'modo' order by criado_em limit 1 for update;
    if v_aberto.id is not null then
        update public.reposicoes
           set itens = (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(v_aberto.itens || v_itens) x),
               bandejas = greatest(v_aberto.bandejas, least(4, greatest(1, coalesce(p_bandejas, 1)))),
               origem = case when v_aberto.origem = 'programacao' then v_origem else v_aberto.origem end,
               urgente = v_aberto.urgente or v_urgente, atualizado_em = now()
         where id = v_aberto.id returning * into v_novo;
        return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo), 'juntou', true);
    end if;
    insert into public.reposicoes (empresa_id, posto, origem, bandejas, itens, idem, criado_por, criado_por_nome, modo, fluxo, urgente)
    values (p_empresa, p_posto, v_origem, least(4, greatest(1, coalesce(p_bandejas, 1))), v_itens, p_idem, auth.uid(),
            case when v_papel = 'posto' then 'Posto ' || p_posto else public.nome_de_quem() end,
            v_fluxo ->> 'modo', coalesce(v_fluxo ->> 'id', ''), v_urgente)
    returning * into v_novo;
    return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo));
end $$;

-- Linha parada num fluxo de viagem: o pedido aberto do posto vai para o topo (ou nasce um de 1 bandeja)
create or replace function public.reposicao_linha_parada(p_empresa uuid, p_posto text, p_fluxo text default '', p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_posto public.postos%rowtype;
    v_fluxo jsonb;
    v_quem uuid;
    v public.reposicoes%rowtype;
begin
    select * into v_posto from public.postos where empresa_id = p_empresa and id = p_posto;
    if v_posto.id is null or not v_posto.ativo then raise exception 'O posto % não existe.', p_posto; end if;
    if not v_posto.permite_urgente then raise exception 'Este posto não aceita pedido urgente.'; end if;
    if public.pode(p_empresa, 'urgente') then
        v_quem := auth.uid();
    elsif public.meu_perfil_papel() = 'posto' and public.pode(p_empresa, 'pedir') and public.posto_e_meu(p_empresa, p_posto) then
        v_quem := public.conferir_pin(p_empresa, p_pin);
        if v_quem is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    else
        raise exception 'Sem permissão para marcar linha parada.';
    end if;
    select f into v_fluxo from jsonb_array_elements(v_posto.fluxos) f
     where f ->> 'modo' in ('reposicao', 'transferencia') and (coalesce(p_fluxo, '') = '' or f ->> 'id' = p_fluxo)
     order by (f ->> 'modo' = 'reposicao') desc limit 1;
    if v_fluxo is null then raise exception 'Este posto não tem fluxo de reposição nem de transferência.'; end if;
    select * into v from public.reposicoes where empresa_id = p_empresa and posto = p_posto and modo = v_fluxo ->> 'modo'
       and estado in ('aberto', 'no_carrinho', 'na_rua') order by id limit 1 for update;
    if v.id is not null and v.parada and v.parada_fim is null then return jsonb_build_object('erro', 'A linha parada já está marcada no pedido ' || v.id || '.'); end if;
    if v.id is null then
        insert into public.reposicoes (empresa_id, posto, origem, bandejas, urgente, criado_por, criado_por_nome, modo, fluxo)
        values (p_empresa, p_posto, 'tablet', 1, true, auth.uid(), 'Posto ' || p_posto || ' (linha parada)', v_fluxo ->> 'modo', coalesce(v_fluxo ->> 'id', ''))
        returning * into v;
    end if;
    update public.reposicoes set parada = true, parada_em = now(), parada_fim = null, parada_por = v_quem,
           parada_por_nome = coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = v_quem), ''),
           urgente = true, primeira = true, atualizado_em = now()
     where id = v.id returning * into v;
    return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v));
end $$;

create or replace function public.reposicao_falta(p_empresa uuid, p_id bigint, p_texto text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.reposicoes%rowtype;
    v_t text := left(btrim(coalesce(p_texto, '')), 120);
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Sem permissão.'; end if;
    select * into v from public.reposicoes where empresa_id = p_empresa and id = p_id for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if v.estado <> 'aberto' then raise exception 'Só um pedido que ainda não foi para o carrinho.'; end if;
    update public.reposicoes set falta = v_t, falta_em = case when v_t = '' then null else now() end, atualizado_em = now() where id = p_id;
    if v_t <> '' then
        insert into public.faltas_material (empresa_id, reposicao, posto, texto, por, por_nome)
        values (p_empresa, p_id, v.posto, v_t, auth.uid(), public.nome_de_quem());
    end if;
    return jsonb_build_object('ok', true);
end $$;

create or replace function public.reposicao_primeira(p_empresa uuid, p_id bigint, p_valor boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Sem permissão.'; end if;
    update public.reposicoes set primeira = coalesce(p_valor, false), atualizado_em = now()
     where empresa_id = p_empresa and id = p_id and estado = 'aberto';
    if not found then raise exception 'Só um pedido que ainda não foi para o carrinho.'; end if;
    return jsonb_build_object('ok', true);
end $$;

-- Montar a viagem: o posto precisa de fluxo de reposição ou transferência; p_expressa: viagem só deste pedido, urgente
drop function if exists public.montar_viagem(uuid, text, text, text, timestamptz, jsonb, boolean);
create or replace function public.montar_viagem(p_empresa uuid, p_vaga text, p_carrinho text, p_circuito text,
        p_saida timestamptz, p_fila jsonb, p_pronto boolean default false, p_expressa boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_vaga public.vagas%rowtype;
    v_car public.carrinhos_rota%rowtype;
    v_viagem public.viagens%rowtype;
    v_cap integer;
    v_ids bigint[];
    v_ultimo text := null;
    v_vistos text[] := '{}';
    x jsonb;
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Seu perfil não permite montar carrinhos.'; end if;
    select * into v_vaga from public.vagas where empresa_id = p_empresa and id = p_vaga for update;
    if v_vaga.id is null then raise exception 'A vaga % não existe.', p_vaga; end if;
    if v_vaga.estado in ('na_rua') then raise exception 'O carrinho desta vaga está na rua.'; end if;
    select * into v_car from public.carrinhos_rota where empresa_id = p_empresa and id = p_carrinho and ativo;
    if v_car.id is null then raise exception 'O carrinho % não existe.', p_carrinho; end if;
    if exists (select 1 from public.vagas where empresa_id = p_empresa and id <> p_vaga and carrinho = p_carrinho) then
        raise exception 'O carrinho % está em outra vaga.', p_carrinho;
    end if;
    if exists (select 1 from public.viagens where empresa_id = p_empresa and carrinho = p_carrinho and estado = 'na_rua') then
        raise exception 'O carrinho % está na rua.', p_carrinho;
    end if;
    v_cap := v_car.niveis * v_car.por_nivel;
    if jsonb_typeof(p_fila) <> 'array' then raise exception 'Fila inválida.'; end if;
    if jsonb_array_length(p_fila) > v_cap then raise exception 'O carrinho % leva no máximo % bandejas.', p_carrinho, v_cap; end if;
    if p_pronto and jsonb_array_length(p_fila) = 0 then raise exception 'O carrinho está vazio.'; end if;
    for x in select * from jsonb_array_elements(p_fila) loop
        if not exists (select 1 from public.postos p, jsonb_array_elements(p.fluxos) f where p.empresa_id = p_empresa and p.id = x ->> 'posto'
                          and p.ativo and f ->> 'modo' in ('reposicao', 'transferencia')) then
            raise exception 'O posto % não tem fluxo de reposição nem de transferência.', x ->> 'posto';
        end if;
        if (x ->> 'posto') is distinct from v_ultimo and (x ->> 'posto') = any (v_vistos) then
            raise exception 'As bandejas do posto % têm de ficar seguidas.', x ->> 'posto';
        end if;
        v_ultimo := x ->> 'posto';
        v_vistos := array_append(v_vistos, v_ultimo);
    end loop;
    select coalesce(array_agg(distinct (e ->> 'reposicao')::bigint), '{}') into v_ids
      from jsonb_array_elements(p_fila) e where (e ->> 'reposicao') is not null;
    if v_vaga.viagem is not null then
        select * into v_viagem from public.viagens where id = v_vaga.viagem and empresa_id = p_empresa for update;
        if v_viagem.estado not in ('montando', 'pronto') then v_viagem.id := null; end if;
    end if;
    if v_viagem.id is not null then
        update public.reposicoes set estado = 'aberto', viagem = null, atualizado_em = now()
         where empresa_id = p_empresa and viagem = v_viagem.id and estado = 'no_carrinho' and not (id = any (v_ids));
        update public.viagens set circuito = coalesce(p_circuito, ''), saida_prevista = p_saida, carrinho = p_carrinho, fila = p_fila,
               estado = case when p_pronto then 'pronto' else 'montando' end, expressa = expressa or coalesce(p_expressa, false),
               pronto_em = case when p_pronto then now() else null end, atualizado_em = now()
         where id = v_viagem.id returning * into v_viagem;
    else
        insert into public.viagens (empresa_id, circuito, saida_prevista, vaga, carrinho, estado, fila, criado_por, pronto_em, expressa)
        values (p_empresa, coalesce(p_circuito, ''), p_saida, p_vaga, p_carrinho, case when p_pronto then 'pronto' else 'montando' end, p_fila, auth.uid(),
                case when p_pronto then now() else null end, coalesce(p_expressa, false))
        returning * into v_viagem;
    end if;
    if exists (select 1 from public.reposicoes where empresa_id = p_empresa and id = any (v_ids)
                 and (estado not in ('aberto', 'no_carrinho') or (viagem is not null and viagem <> v_viagem.id))) then
        raise exception 'Um dos pedidos já está em outro carrinho ou já saiu.';
    end if;
    update public.reposicoes set estado = 'no_carrinho', viagem = v_viagem.id, atualizado_em = now()
     where empresa_id = p_empresa and id = any (v_ids);
    update public.vagas set carrinho = p_carrinho, viagem = v_viagem.id, vazias = 0,
           estado = case when p_pronto then 'pronto' else 'montando' end
     where empresa_id = p_empresa and id = p_vaga;
    return jsonb_build_object('ok', true, 'viagem', to_jsonb(v_viagem));
end $$;

-- Os pedidos da viagem: urgentes se a viagem é expressa ou leva pedido urgente / de linha parada
create or replace function public.criar_pedidos_viagem(p_empresa uuid, p_sessao text, p_viagem bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.viagens%rowtype;
    v_postos text[] := '{}';
    v_ids bigint[] := '{}';
    v_id bigint;
    v_ant text := null;
    v_urg boolean;
    v_prio smallint;
    x jsonb;
    i integer := 0;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    select * into v from public.viagens where empresa_id = p_empresa and id = p_viagem for update;
    if v.id is null then raise exception 'Viagem não encontrada.'; end if;
    if v.estado <> 'pronto' then return jsonb_build_object('criado', false, 'motivo', 'a viagem não está pronta'); end if;
    if cardinality(v.pedidos) > 0 then return jsonb_build_object('criado', false, 'motivo', 'os pedidos já foram criados', 'pedidos', to_jsonb(v.pedidos)); end if;
    for x in select * from jsonb_array_elements(v.fila) loop
        if (x ->> 'posto') is distinct from v_ant then v_postos := array_append(v_postos, x ->> 'posto'); end if;
        v_ant := x ->> 'posto';
    end loop;
    v_urg := v.expressa or exists (select 1 from public.reposicoes r where r.viagem = v.id and (r.urgente or r.parada));
    v_prio := case when v_urg then 3 else 2 end;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_em, criado_por, criado_por_nome, origem, referencia)
    values (p_empresa, 'VG' || v.id || '-0', null, v_prio, v_urg, case when v_urg then now() end, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id) returning id into v_id;
    v_ids := array_append(v_ids, v_id);
    foreach v_ant in array v_postos loop
        i := i + 1;
        insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_em, criado_por, criado_por_nome, origem, referencia, vinculo)
        values (p_empresa, 'VG' || v.id || '-' || i, v_ant, v_prio, v_urg, case when v_urg then now() end, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id, v_ids[1]) returning id into v_id;
        v_ids := array_append(v_ids, v_id);
    end loop;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_em, criado_por, criado_por_nome, origem, referencia, vinculo)
    values (p_empresa, 'VG' || v.id || '-' || (i + 1), null, v_prio, v_urg, case when v_urg then now() end, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id, v_ids[1]) returning id into v_id;
    v_ids := array_append(v_ids, v_id);
    update public.viagens set pedidos = v_ids, atualizado_em = now() where id = v.id;
    return jsonb_build_object('criado', true, 'pedidos', (select jsonb_agg(to_jsonb(p) order by p.id) from public.pedidos p where p.id = any (v_ids)));
end $$;

-- Avança a viagem. 0.40: a linha parada do posto acaba quando a bandeja chega.
create or replace function public.avancar_viagem(p_empresa uuid, p_viagem bigint, p_passo integer, p_agv text default null, p_motivo text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.viagens%rowtype;
    v_postos text[] := '{}';
    v_ant text := null;
    x jsonb;
begin
    if not (public.pode(p_empresa, 'despachar') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Sem permissão.'; end if;
    select * into v from public.viagens where empresa_id = p_empresa and id = p_viagem for update;
    if v.id is null then raise exception 'Viagem não encontrada.'; end if;
    for x in select * from jsonb_array_elements(v.fila) loop
        if (x ->> 'posto') is distinct from v_ant then v_postos := array_append(v_postos, x ->> 'posto'); end if;
        v_ant := x ->> 'posto';
    end loop;
    if p_passo = 0 then
        if v.estado = 'pronto' then
            update public.viagens set estado = 'na_rua', saiu_em = now(), agv = coalesce(p_agv, agv), atualizado_em = now() where id = v.id;
            update public.vagas set estado = 'na_rua' where empresa_id = p_empresa and id = v.vaga;
            update public.reposicoes set estado = 'na_rua', atualizado_em = now() where viagem = v.id and estado = 'no_carrinho';
        end if;
    elsif p_passo > 0 and p_passo <= cardinality(v_postos) then
        update public.viagens
           set entregues = least(jsonb_array_length(fila), (select count(*) from jsonb_array_elements(fila) y
                                   where array_position(v_postos, y ->> 'posto') <= p_passo)),
               vazias = least(8, vazias + 1), estado = case when estado = 'pronto' then 'na_rua' else estado end, atualizado_em = now()
         where id = v.id;
        update public.reposicoes set estado = 'entregue', entregue_em = now(), atualizado_em = now(),
               parada_fim = case when parada and parada_fim is null then now() else parada_fim end
         where viagem = v.id and posto = v_postos[p_passo] and estado in ('no_carrinho', 'na_rua');
    elsif p_passo = -1 then
        update public.viagens set estado = 'concluida', concluida_em = now(), atualizado_em = now() where id = v.id and estado <> 'cancelada';
        update public.vagas set estado = 'vazias', viagem = null, carrinho = v.carrinho, vazias = least(8, greatest(1, v.vazias))
         where empresa_id = p_empresa and id = v.vaga;
    elsif p_passo = -2 then
        update public.viagens set motivo = left(coalesce(p_motivo, ''), 200), atualizado_em = now() where id = v.id;
    end if;
    select * into v from public.viagens where id = p_viagem;
    return jsonb_build_object('ok', true, 'viagem', to_jsonb(v));
end $$;

-- ---------- programação (0.40: botões dos fluxos e a troca do fluxo) ----------
create or replace function public.salvar_programacao(p_empresa uuid, p_posto text, p_missao text, p_cfg jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_antes public.programacoes%rowtype;
    v public.programacoes%rowtype;
    v_modo text := coalesce(p_cfg ->> 'modo', 'consumo');
    v_horarios text[];
    v_dias smallint[];
    v_turnos text[];
begin
    if not public.pode(p_empresa, 'operar') then raise exception 'Só operador e administrador programam pedidos.'; end if;
    if not public.missao_do_posto(p_empresa, p_posto, p_missao)
       and not (p_missao = 'TROCA' and exists (select 1 from public.postos p, jsonb_array_elements(p.fluxos) f
                                                where p.empresa_id = p_empresa and p.id = p_posto and f ->> 'modo' = 'troca')) then
        raise exception 'A missão % não é um botão do posto %.', p_missao, p_posto;
    end if;
    select coalesce(array_agg(h order by h), '{}') into v_horarios
      from (select distinct jsonb_array_elements_text(coalesce(p_cfg -> 'horarios', '[]'::jsonb)) h) x where h ~ '^[0-2][0-9]:[0-5][0-9]$';
    select coalesce(array_agg(d::smallint order by d::smallint), '{}') into v_dias
      from (select distinct jsonb_array_elements_text(coalesce(p_cfg -> 'dias', '[1,2,3,4,5]'::jsonb)) d) x where d ~ '^[0-6]$';
    select coalesce(array_agg(t order by t), '{}') into v_turnos
      from (select distinct jsonb_array_elements_text(coalesce(p_cfg -> 'turnos', '[]'::jsonb)) t) x where t ~ '^[A-Za-z0-9]{1,8}$';
    if v_modo = 'consumo' and coalesce((p_cfg ->> 'dura_min')::numeric, 0) < 0.5 then raise exception 'Diga quanto tempo o material dura.'; end if;
    if v_modo = 'intervalo' and coalesce((p_cfg ->> 'intervalo_min')::numeric, 0) < 1 then raise exception 'Diga de quanto em quanto tempo pedir.'; end if;
    if v_modo = 'horarios' and coalesce(array_length(v_horarios, 1), 0) = 0 then raise exception 'Coloque pelo menos um horário.'; end if;
    if coalesce(array_length(v_dias, 1), 0) = 0 and coalesce(array_length(v_turnos, 1), 0) = 0 then raise exception 'Escolha pelo menos um dia da semana.'; end if;
    select * into v_antes from public.programacoes where empresa_id = p_empresa and posto = p_posto and missao = p_missao;
    insert into public.programacoes (empresa_id, posto, missao, ativo, modo, dura_min, folga_min, intervalo_min, horarios,
                                     inicio, fim, dias, fuso, primeiro, turnos, pausar_intervalos, abastecer_min, atualizado_em, atualizado_por)
    values (p_empresa, p_posto, p_missao, coalesce((p_cfg ->> 'ativo')::boolean, true), v_modo,
            nullif(p_cfg ->> 'dura_min', '')::numeric, coalesce(nullif(p_cfg ->> 'folga_min', '')::numeric, 1),
            nullif(p_cfg ->> 'intervalo_min', '')::numeric, v_horarios,
            coalesce(p_cfg ->> 'inicio', '07:00'), coalesce(p_cfg ->> 'fim', '17:00'), v_dias,
            coalesce(nullif(p_cfg ->> 'fuso', ''), 'America/Sao_Paulo'), coalesce(p_cfg ->> 'primeiro', 'janela'),
            v_turnos, coalesce((p_cfg ->> 'pausar_intervalos')::boolean, true),
            least(60, greatest(0, coalesce(nullif(p_cfg ->> 'abastecer_min', '')::numeric, 0))), now(), auth.uid())
    on conflict (empresa_id, posto, missao) do update set
        ativo = excluded.ativo, modo = excluded.modo, dura_min = excluded.dura_min, folga_min = excluded.folga_min,
        intervalo_min = excluded.intervalo_min, horarios = excluded.horarios, inicio = excluded.inicio, fim = excluded.fim,
        dias = excluded.dias, fuso = excluded.fuso, primeiro = excluded.primeiro, turnos = excluded.turnos,
        pausar_intervalos = excluded.pausar_intervalos, abastecer_min = excluded.abastecer_min, atualizado_em = now(), atualizado_por = auth.uid()
    returning * into v;
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, por, por_nome)
    values (p_empresa, p_posto, p_missao,
            case when v_antes.posto is null then 'criada' when not v.ativo then 'desligada' else 'editada' end,
            auth.uid(), public.nome_de_quem());
    return to_jsonb(v);
end $$;

create or replace function public.criar_pedido_programado(p_empresa uuid, p_sessao text, p_posto text, p_missao text,
        p_devido timestamptz, p_acaba timestamptz default null, p_missao_pedido text default null, p_proximo text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    g public.programacoes%rowtype;
    v_prio smallint;
    v_novo public.pedidos%rowtype;
    v_missao text := coalesce(nullif(p_missao_pedido, ''), p_missao);
    v_dos_carrinhos text[];
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    select * into g from public.programacoes where empresa_id = p_empresa and posto = p_posto and missao = p_missao for update;
    if g.posto is null or not g.ativo or g.pausado then return jsonb_build_object('criado', false, 'motivo', 'programação desligada ou pausada'); end if;
    -- troca: nunca mais de uma troca em aberto no posto (levar ou trazer, qualquer carrinho do fluxo)
    select coalesce(array_agg((f ->> 'id') || v.var || n), '{}') into v_dos_carrinhos
      from public.postos x, jsonb_array_elements(x.fluxos) f,
           generate_series(1, greatest(1, jsonb_array_length(coalesce(f -> 'carrinhos', '[]'::jsonb)))) n, (values ('-L'), ('-T')) v(var)
     where x.empresa_id = p_empresa and x.id = p_posto and f ->> 'modo' = 'troca';
    if exists (select 1 from public.pedidos where empresa_id = p_empresa and posto = p_posto
                 and (missao = v_missao or (p_missao = 'TROCA' and missao = any(v_dos_carrinhos)))
                 and estado in ('preparando', 'pendente', 'atribuido', 'em_execucao')) then
        return jsonb_build_object('criado', false, 'motivo', 'já tem pedido em aberto');
    end if;
    if g.pular_proximo then
        update public.programacoes set pular_proximo = false, pulado_em = now() where empresa_id = p_empresa and posto = p_posto and missao = p_missao;
        insert into public.programacao_eventos (empresa_id, posto, missao, tipo, por_nome) values (p_empresa, p_posto, p_missao, 'pulou', 'Programação');
        return jsonb_build_object('criado', false, 'pulou', true);
    end if;
    v_prio := public.prioridade_da_missao(p_empresa, v_missao);
    if v_prio is null then return jsonb_build_object('criado', false, 'motivo', 'a missão não existe mais'); end if;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, criado_por, criado_por_nome, origem, devido_em, acaba_em)
    values (p_empresa, v_missao, p_posto, least(v_prio, 2), auth.uid(), 'Programação do posto ' || p_posto, 'programado', p_devido, p_acaba)
    returning * into v_novo;
    if p_proximo is not null then
        update public.programacoes set carrinho_atual = left(p_proximo, 16) where empresa_id = p_empresa and posto = p_posto and missao = p_missao;
    end if;
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, pedido, por_nome)
    values (p_empresa, p_posto, p_missao, 'pedido', v_novo.id, 'Programação');
    return jsonb_build_object('criado', true, 'pedido', to_jsonb(v_novo));
end $$;

create or replace function public.definir_carrinho_em_uso(p_empresa uuid, p_posto text, p_carrinho text, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_pessoa text := '';
begin
    if not public.pode_pausar_programacao(p_empresa, p_posto) then raise exception 'Sem permissão para este posto.'; end if;
    if coalesce(p_carrinho, '') !~ '^C[1-4]$' or not exists (
        select 1 from public.postos x, jsonb_array_elements(x.fluxos) f
         where x.empresa_id = p_empresa and x.id = p_posto and f ->> 'modo' = 'troca'
           and jsonb_array_length(coalesce(f -> 'carrinhos', '[]'::jsonb)) >= substr(p_carrinho, 2)::integer) then
        raise exception 'Este posto não tem o carrinho %.', p_carrinho;
    end if;
    if public.meu_perfil_papel() = 'posto' and coalesce((select pin_pessoal from public.postos where empresa_id = p_empresa and id = p_posto), false) then
        v_pessoa := public.conferir_pin_pessoa(p_empresa, p_posto, p_pin);
        if v_pessoa is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    end if;
    update public.programacoes set carrinho_atual = p_carrinho, atualizado_em = now()
     where empresa_id = p_empresa and posto = p_posto and missao = 'TROCA';
    insert into public.programacao_eventos (empresa_id, posto, missao, tipo, motivo, por, por_nome, pessoa)
    values (p_empresa, p_posto, 'TROCA', 'carrinho', left(p_carrinho, 16), auth.uid(), public.nome_de_quem(), coalesce(v_pessoa, ''));
    return jsonb_build_object('ok', true, 'pessoa', v_pessoa);
end $$;

-- ---------- ordem de frota ----------
create or replace function public.criar_ordem_frota(p_empresa uuid, p_agv text, p_ponto text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_novo public.pedidos%rowtype;
begin
    if not public.pode(p_empresa, 'operar') then raise exception 'Só operador e administrador dão ordens à frota.'; end if;
    if coalesce(p_ponto, '') !~ '^[A-Za-z0-9_-]{1,16}$' then raise exception 'Ponto inválido.'; end if;
    if coalesce(p_agv, '') = '' then raise exception 'Escolha o Atta.'; end if;
    if exists (select 1 from public.pedidos where empresa_id = p_empresa and ordem_frota and agv_fixo = p_agv and estado in ('pendente', 'atribuido')) then
        return jsonb_build_object('erro', 'O ' || p_agv || ' já tem uma ordem de frota esperando. Cancele a outra no Despacho para dar uma nova.');
    end if;
    insert into public.pedidos (empresa_id, missao, agv_fixo, prioridade, ordem_frota, criado_por, criado_por_nome)
    values (p_empresa, 'OF-' || p_ponto, p_agv, 0, true, auth.uid(), 'Ordem de frota · ' || public.nome_de_quem())
    returning * into v_novo;
    return to_jsonb(v_novo);
end $$;

-- ---------- regras da operação e ciclos ----------
create or replace function public.salvar_config_operacao(p_empresa uuid, p_chave text, p_valor jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.config_operacao%rowtype;
begin
    if not public.pode(p_empresa, 'operar') then raise exception 'Só operador e administrador mudam as regras da operação.'; end if;
    if coalesce(p_chave, '') !~ '^[A-Za-z0-9_]{1,40}$' then raise exception 'Regra inválida.'; end if;
    if p_valor is not null and jsonb_typeof(p_valor) not in ('number', 'boolean') then raise exception 'Valor inválido.'; end if;
    insert into public.config_operacao (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing;
    update public.config_operacao
       set valores = case when p_valor is null then valores - p_chave
                          else valores || jsonb_build_object(p_chave, jsonb_build_object('v', p_valor, 'por', public.nome_de_quem(),
                                                                'em', floor(extract(epoch from now()) * 1000))) end,
           atualizado_em = now()
     where empresa_id = p_empresa returning * into v;
    return to_jsonb(v);
end $$;

create or replace function public.contar_ciclo(p_empresa uuid, p_chave text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_c jsonb;
begin
    if not (public.pode(p_empresa, 'despachar') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Sem permissão.'; end if;
    if coalesce(p_chave, '') !~ '^(agv|carrinho):[A-Za-z0-9_/-]{1,40}$' then raise exception 'Chave inválida.'; end if;
    insert into public.config_operacao (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing;
    update public.config_operacao
       set ciclos = ciclos || jsonb_build_object(p_chave, jsonb_build_object(
               'n', coalesce((ciclos -> p_chave ->> 'n')::bigint, 0) + 1,
               'desde', coalesce(ciclos -> p_chave -> 'desde', to_jsonb(floor(extract(epoch from now()) * 1000)))))
     where empresa_id = p_empresa
    returning ciclos -> p_chave into v_c;
    return v_c;
end $$;

create or replace function public.zerar_ciclos(p_empresa uuid, p_chave text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not (public.pode(p_empresa, 'manutencao') or public.pode(p_empresa, 'operar')) then raise exception 'Sem permissão.'; end if;
    if coalesce(p_chave, '') !~ '^(agv|carrinho):[A-Za-z0-9_/-]{1,40}$' then raise exception 'Chave inválida.'; end if;
    insert into public.config_operacao (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing;
    update public.config_operacao
       set ciclos = ciclos || jsonb_build_object(p_chave, jsonb_build_object('n', 0, 'desde', floor(extract(epoch from now()) * 1000), 'por', public.nome_de_quem()))
     where empresa_id = p_empresa;
    return jsonb_build_object('ok', true);
end $$;

-- a cópia da empresa leva as regras da operação (0.40); os ciclos não (são da frota daquela fábrica)
create or replace function public.exportar_empresa(p_empresa uuid, p_historico_dias integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    r jsonb;
    v_dias integer := greatest(0, least(coalesce(p_historico_dias, 0), 400));
    v_desde timestamptz := now() - make_interval(days => greatest(0, least(coalesce(p_historico_dias, 0), 400)));
    tira constant text[] := array['empresa_id', 'atualizado_por', 'usuarios'];
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador exporta os dados da empresa.'; end if;
    r := jsonb_build_object(
        'formato', 'eciton-copia', 'versao', 1, 'gerado_em', now(),
        'empresa', (select jsonb_build_object('nome', nome, 'codigo', codigo, 'plano', plano) from public.empresas where id = p_empresa),
        'agvs', coalesce((select jsonb_agg((to_jsonb(a) - tira) order by a.id) from public.agvs a where a.empresa_id = p_empresa), '[]'::jsonb),
        'planta', (select jsonb_build_object('rascunho', rascunho, 'publicada', publicada, 'revisao', revisao) from public.plantas where empresa_id = p_empresa),
        'missoes', coalesce((select jsonb_agg((to_jsonb(m) - tira) order by m.id) from public.missoes m where m.empresa_id = p_empresa), '[]'::jsonb),
        'postos', coalesce((select jsonb_agg((to_jsonb(x) - tira) order by x.id) from public.postos x where x.empresa_id = p_empresa), '[]'::jsonb),
        'programacoes', coalesce((select jsonb_agg((to_jsonb(x) - tira) order by x.posto, x.missao) from public.programacoes x where x.empresa_id = p_empresa), '[]'::jsonb),
        'calendario', (select to_jsonb(x) - tira from public.calendarios x where x.empresa_id = p_empresa),
        'sinalizacao', (select to_jsonb(x) - tira from public.sinalizacao x where x.empresa_id = p_empresa),
        'bateria', (select (to_jsonb(x) - tira) - 'agora' from public.bateria_config x where x.empresa_id = p_empresa),
        'trafego', (select to_jsonb(x) - tira from public.trafego_config x where x.empresa_id = p_empresa),
        'ambiente', (select to_jsonb(x) - tira from public.ambiente_config x where x.empresa_id = p_empresa),
        'alertas', (select to_jsonb(x) - tira from public.alertas_config x where x.empresa_id = p_empresa),
        'regras', (select valores from public.config_operacao x where x.empresa_id = p_empresa)
    );
    if v_dias > 0 then
        r := r || jsonb_build_object('historico', jsonb_build_object('desde', v_desde, 'dias', v_dias,
            'pedidos', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.pedidos where empresa_id = p_empresa and criado_em >= v_desde order by criado_em limit 50000) x), '[]'::jsonb),
            'alarmes', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.alarmes where empresa_id = p_empresa and inicio >= v_desde order by inicio limit 20000) x), '[]'::jsonb),
            'acoes', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.acoes where empresa_id = p_empresa and em >= v_desde order by em limit 50000) x), '[]'::jsonb),
            'manutencoes', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.manutencoes where empresa_id = p_empresa and inicio >= v_desde order by inicio limit 10000) x), '[]'::jsonb),
            'eventos_frota', coalesce((select jsonb_agg(to_jsonb(x) - 'empresa_id') from (select * from public.eventos_frota where empresa_id = p_empresa and em >= v_desde order by em limit 50000) x), '[]'::jsonb)));
    end if;
    return r;
end $$;

create or replace function public.importar_empresa(p_empresa uuid, p_dados jsonb, p_partes text[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare x jsonb; n jsonb := '{}'::jsonb; k integer;
begin
    if not public.pode(p_empresa, 'administrar') then raise exception 'Só o administrador importa dados para a empresa.'; end if;
    if coalesce(p_dados ->> 'formato', '') <> 'eciton-copia' then raise exception 'Este arquivo não é uma cópia do Eciton.'; end if;
    if 'agvs' = any(p_partes) then
        k := 0;
        for x in select * from jsonb_array_elements(coalesce(p_dados -> 'agvs', '[]'::jsonb)) loop
            if x ->> 'modelo' is not null and not exists (select 1 from public.modelos where id = x ->> 'modelo') then x := x - 'modelo'; end if;
            perform public.copia_gravar('agvs', p_empresa, x, array['empresa_id', 'id']); k := k + 1;
        end loop;
        n := n || jsonb_build_object('agvs', k);
    end if;
    if 'missoes' = any(p_partes) then
        k := 0;
        for x in select * from jsonb_array_elements(coalesce(p_dados -> 'missoes', '[]'::jsonb)) loop
            perform public.copia_gravar('missoes', p_empresa, x, array['empresa_id', 'id']); k := k + 1;
        end loop;
        n := n || jsonb_build_object('missoes', k);
    end if;
    if 'postos' = any(p_partes) then
        k := 0;
        for x in select * from jsonb_array_elements(coalesce(p_dados -> 'postos', '[]'::jsonb)) loop
            perform public.copia_gravar('postos', p_empresa, x, array['empresa_id', 'id']); k := k + 1;
        end loop;
        n := n || jsonb_build_object('postos', k);
    end if;
    if 'programacoes' = any(p_partes) then
        k := 0;
        for x in select * from jsonb_array_elements(coalesce(p_dados -> 'programacoes', '[]'::jsonb)) loop
            perform public.copia_gravar('programacoes', p_empresa, x - 'id', array['empresa_id', 'posto', 'missao']); k := k + 1;
        end loop;
        n := n || jsonb_build_object('programacoes', k);
    end if;
    if 'calendario' = any(p_partes) and jsonb_typeof(p_dados -> 'calendario') = 'object' then perform public.copia_gravar('calendarios', p_empresa, (p_dados -> 'calendario') - 'rev' - 'por_nome', array['empresa_id']); n := n || '{"calendario": 1}'; end if;
    if 'sinalizacao' = any(p_partes) and jsonb_typeof(p_dados -> 'sinalizacao') = 'object' then perform public.copia_gravar('sinalizacao', p_empresa, (p_dados -> 'sinalizacao') - 'rev' - 'por_nome', array['empresa_id']); n := n || '{"sinalizacao": 1}'; end if;
    if 'bateria' = any(p_partes) and jsonb_typeof(p_dados -> 'bateria') = 'object' then perform public.copia_gravar('bateria_config', p_empresa, p_dados -> 'bateria', array['empresa_id']); n := n || '{"bateria": 1}'; end if;
    if 'trafego' = any(p_partes) and jsonb_typeof(p_dados -> 'trafego') = 'object' then perform public.copia_gravar('trafego_config', p_empresa, p_dados -> 'trafego', array['empresa_id']); n := n || '{"trafego": 1}'; end if;
    if 'ambiente' = any(p_partes) and jsonb_typeof(p_dados -> 'ambiente') = 'object' then perform public.copia_gravar('ambiente_config', p_empresa, p_dados -> 'ambiente', array['empresa_id']); n := n || '{"ambiente": 1}'; end if;
    if 'alertas' = any(p_partes) and jsonb_typeof(p_dados -> 'alertas') = 'object' then perform public.copia_gravar('alertas_config', p_empresa, p_dados -> 'alertas', array['empresa_id']); n := n || '{"alertas": 1}'; end if;
    if 'regras' = any(p_partes) and jsonb_typeof(p_dados -> 'regras') = 'object' then
        insert into public.config_operacao (empresa_id, valores) values (p_empresa, p_dados -> 'regras')
        on conflict (empresa_id) do update set valores = excluded.valores, atualizado_em = now();
        n := n || '{"regras": 1}';
    end if;
    return n;
end $$;

revoke all on function public.fluxo_da_missao(uuid, text), public.prioridade_da_missao(uuid, text), public.missao_do_posto(uuid, text, text),
    public.criar_pedido_preparo(uuid, text, text, text, bigint), public.pedido_pronto(bigint), public.pedido_falta(bigint, text),
    public.pedido_adiar(bigint, integer), public.marcar_linha_parada(uuid, text, text, text),
    public.pedir_reposicao(uuid, text, integer, jsonb, text, text, text, boolean, text), public.reposicao_linha_parada(uuid, text, text, text),
    public.reposicao_falta(uuid, bigint, text), public.reposicao_primeira(uuid, bigint, boolean),
    public.montar_viagem(uuid, text, text, text, timestamptz, jsonb, boolean, boolean),
    public.criar_ordem_frota(uuid, text, text), public.salvar_config_operacao(uuid, text, jsonb),
    public.contar_ciclo(uuid, text), public.zerar_ciclos(uuid, text) from public, anon;
grant execute on function public.fluxo_da_missao(uuid, text), public.prioridade_da_missao(uuid, text), public.missao_do_posto(uuid, text, text),
    public.criar_pedido_preparo(uuid, text, text, text, bigint), public.pedido_pronto(bigint), public.pedido_falta(bigint, text),
    public.pedido_adiar(bigint, integer), public.marcar_linha_parada(uuid, text, text, text),
    public.pedir_reposicao(uuid, text, integer, jsonb, text, text, text, boolean, text), public.reposicao_linha_parada(uuid, text, text, text),
    public.reposicao_falta(uuid, bigint, text), public.reposicao_primeira(uuid, bigint, boolean),
    public.montar_viagem(uuid, text, text, text, timestamptz, jsonb, boolean, boolean),
    public.criar_ordem_frota(uuid, text, text), public.salvar_config_operacao(uuid, text, jsonb),
    public.contar_ciclo(uuid, text), public.zerar_ciclos(uuid, text) to authenticated;

-- o PostgREST relê as funções novas (no Supabase isso já é automático)
notify pgrst, 'reload schema';

-- ============================================================
-- 0.41: LIMITE DE URGENTES NO BANCO, MES POR POSTO E FLUXO, LINHA PARADA SEM INTERNET
-- ============================================================
-- Limite de urgentes por posto em cada turno: conferido aqui, para todos os caminhos
-- (tablet, Despacho, Mira, MES/ERP, pedido guardado sem internet). Linha parada não conta.
-- O MES/ERP pede pelo posto e pelo fluxo (mes_pedir), sem saber o código F<n>-x.
-- O tablet sem internet guarda a linha parada com a hora do aperto e o PIN digitado; a
-- nuvem confere o PIN quando a conexão volta (o tablet não guarda cópia de PIN nenhum).

-- ---------- o turno de agora (calendário da fábrica, no fuso da fábrica) ----------
create or replace function public.inicio_do_turno(p_empresa uuid, p_agora timestamptz default now()) returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    v_fuso constant text := 'America/Sao_Paulo';
    v_local timestamp := p_agora at time zone v_fuso;
    v_min integer := extract(hour from v_local)::integer * 60 + extract(minute from v_local)::integer;
    v_dia integer := extract(dow from v_local)::integer;
    v_hoje timestamp := date_trunc('day', v_local);
    t jsonb;
    v_ini integer;
    v_fim integer;
    v_dias integer[];
begin
    for t in select x from public.calendarios c, jsonb_array_elements(coalesce(c.dados -> 'turnos', '[]'::jsonb)) x where c.empresa_id = p_empresa loop
        if coalesce(t ->> 'inicio', '') !~ '^[0-2][0-9]:[0-5][0-9]$' or coalesce(t ->> 'fim', '') !~ '^[0-2][0-9]:[0-5][0-9]$' then continue; end if;
        v_ini := split_part(t ->> 'inicio', ':', 1)::integer * 60 + split_part(t ->> 'inicio', ':', 2)::integer;
        v_fim := split_part(t ->> 'fim', ':', 1)::integer * 60 + split_part(t ->> 'fim', ':', 2)::integer;
        if v_ini = v_fim then continue; end if;
        select coalesce(array_agg(d::integer), '{}') into v_dias from jsonb_array_elements_text(coalesce(t -> 'dias', '[]'::jsonb)) d where d ~ '^[0-6]$';
        if v_ini < v_fim then
            if v_dia = any (v_dias) and v_min >= v_ini and v_min < v_fim then return (v_hoje + make_interval(mins => v_ini)) at time zone v_fuso; end if;
        else
            -- vira a noite: vale pelo dia em que começa
            if v_dia = any (v_dias) and v_min >= v_ini then return (v_hoje + make_interval(mins => v_ini)) at time zone v_fuso; end if;
            if ((v_dia + 6) % 7) = any (v_dias) and v_min < v_fim then return (v_hoje - interval '1 day' + make_interval(mins => v_ini)) at time zone v_fuso; end if;
        end if;
    end loop;
    -- fora de turno (ou sem calendário): conta desde a meia-noite
    return v_hoje at time zone v_fuso;
end $$;

-- O limite do posto: a exceção do posto, senão o da operação (Regras), senão 4. 0 = sem limite.
create or replace function public.limite_urgentes(p_empresa uuid, p_posto text) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
    select least(50, greatest(0, coalesce(
        (select case when (p.excecoes -> 'urgentesPorTurno' ->> 'v') ~ '^[0-9]{1,3}$' then (p.excecoes -> 'urgentesPorTurno' ->> 'v')::integer end
           from public.postos p where p.empresa_id = p_empresa and p.id = p_posto),
        (select case when (c.valores -> 'urgentesPorTurno' ->> 'v') ~ '^[0-9]{1,3}$' then (c.valores -> 'urgentesPorTurno' ->> 'v')::integer end
           from public.config_operacao c where c.empresa_id = p_empresa),
        4)))
$$;

-- Urgentes do posto no turno de agora (pedidos e reposições; cancelados e linha parada não contam)
create or replace function public.urgentes_no_turno(p_empresa uuid, p_posto text) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
    select (select count(*) from public.pedidos
             where empresa_id = p_empresa and posto = p_posto and urgente and not parada and estado <> 'cancelado'
               and coalesce(urgente_em, criado_em) >= public.inicio_do_turno(p_empresa))::integer
         + (select count(*) from public.reposicoes
             where empresa_id = p_empresa and posto = p_posto and urgente and not parada and estado <> 'cancelado'
               and criado_em >= public.inicio_do_turno(p_empresa))::integer
$$;

-- Passou do limite? Levanta o erro (hint 'limite_urgentes'). A trava faz dois pedidos no
-- mesmo segundo entrarem um depois do outro (o segundo já vê o primeiro).
create or replace function public.conferir_limite_urgente(p_empresa uuid, p_posto text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_lim integer;
begin
    if p_posto is null then return; end if;
    perform pg_advisory_xact_lock(hashtext('urgente:' || p_empresa::text || ':' || p_posto));
    v_lim := public.limite_urgentes(p_empresa, p_posto);
    if v_lim > 0 and public.urgentes_no_turno(p_empresa, p_posto) >= v_lim then
        raise exception 'Limite de % pedido% urgente% por turno neste posto. Fale com o líder (linha parada não conta).',
            v_lim, case when v_lim > 1 then 's' else '' end, case when v_lim > 1 then 's' else '' end
            using hint = 'limite_urgentes', errcode = 'P0001';
    end if;
end $$;

-- Para as telas: quantos urgentes o posto já usou no turno e o limite
create or replace function public.urgentes_do_turno(p_empresa uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select case when not public.pode(p_empresa, 'ver') then '{}'::jsonb else jsonb_build_object(
        'desde', public.inicio_do_turno(p_empresa),
        'postos', coalesce((select jsonb_object_agg(p.id, jsonb_build_object('usados', public.urgentes_no_turno(p_empresa, p.id), 'limite', public.limite_urgentes(p_empresa, p.id)))
                              from public.postos p where p.empresa_id = p_empresa and p.ativo), '{}'::jsonb)) end
$$;

-- A hora que o tablet guardou (sem internet): só vale dentro das últimas 12 h
create or replace function public.hora_guardada(p_em timestamptz) returns timestamptz
language sql stable set search_path = public, pg_temp as $$
    select case when p_em is not null and p_em between now() - interval '12 hours' and now() + interval '1 minute' then least(p_em, now()) else now() end
$$;

-- Ações que o tablet manda de novo (sem internet): a mesma chave devolve o mesmo resultado
create table if not exists public.acoes_idem (
    empresa_id  uuid not null references public.empresas (id) on delete cascade,
    idem        text not null check (idem ~ '^[A-Za-z0-9_-]{8,64}$'),
    resultado   jsonb not null default '{}'::jsonb,
    em          timestamptz not null default now(),
    primary key (empresa_id, idem)
);
alter table public.acoes_idem enable row level security;
revoke all on public.acoes_idem from anon, authenticated;
create index if not exists acoes_idem_em on public.acoes_idem (em);

-- ---------- pedir (0.41: limite de urgentes e a hora guardada) ----------
drop function if exists public.criar_pedido(uuid, text, text, text, bigint, boolean, text, text, text, text);
create or replace function public.criar_pedido(p_empresa uuid, p_missao text, p_posto text default null,
        p_agv text default null, p_vinculo bigint default null, p_repetir boolean default false, p_pin text default null,
        p_referencia text default null, p_carga text default null, p_idem text default null, p_em timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_papel text := public.meu_perfil_papel();
    v_prio smallint;
    v_urgente_por uuid;
    v_igual bigint;
    v_em timestamptz := public.hora_guardada(p_em);
    v_novo public.pedidos%rowtype;
begin
    if not public.pode(p_empresa, 'pedir') then raise exception 'Seu perfil não permite pedir missões.'; end if;
    if p_idem is not null then
        if p_idem !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'Chave do pedido inválida.'; end if;
        select * into v_novo from public.pedidos where empresa_id = p_empresa and idem = p_idem;
        if v_novo.id is not null then return to_jsonb(v_novo) || jsonb_build_object('ja_existia', true); end if;
    end if;
    if coalesce(p_missao, '') ~ '^OF-' then raise exception 'Ordem de frota é dada pela frota (Ir para o ponto).'; end if;
    v_prio := public.prioridade_da_missao(p_empresa, p_missao);
    if v_prio is null then raise exception 'A missão % não existe.', p_missao; end if;
    if p_posto is not null and not exists (select 1 from public.postos where empresa_id = p_empresa and id = p_posto) then
        raise exception 'O posto % não existe.', p_posto;
    end if;
    if p_posto is not null and not coalesce((select ativo from public.postos where empresa_id = p_empresa and id = p_posto), true) then
        raise exception 'O posto % está desativado (a estação saiu da planta).', p_posto;
    end if;
    if v_papel = 'posto' then
        if p_posto is null or not public.posto_e_meu(p_empresa, p_posto) then raise exception 'Este posto não é seu.'; end if;
        if not public.missao_do_posto(p_empresa, p_posto, p_missao) then
            raise exception 'A missão % não é um botão deste posto.', p_missao;
        end if;
        p_agv := null;
    end if;
    if p_pin is not null then
        if p_posto is not null and not coalesce((select permite_urgente from public.postos where empresa_id = p_empresa and id = p_posto), false) then
            raise exception 'Este posto não aceita pedido urgente.';
        end if;
        v_urgente_por := public.conferir_pin(p_empresa, p_pin);
        if v_urgente_por is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
        perform public.conferir_limite_urgente(p_empresa, p_posto);
    end if;
    if not coalesce(p_repetir, false) then
        select id into v_igual from public.pedidos
         where empresa_id = p_empresa and missao = p_missao and posto is not distinct from p_posto
           and agv_fixo is not distinct from nullif(p_agv, '') and estado in ('preparando', 'pendente', 'atribuido')
         limit 1;
        if v_igual is not null then
            raise exception 'Já existe um pedido igual aguardando (#%).', v_igual using hint = 'repetido';
        end if;
    end if;
    insert into public.pedidos (empresa_id, missao, posto, agv_fixo, prioridade, urgente, urgente_por, urgente_em,
                                vinculo, criado_por, criado_por_nome, referencia, carga, idem, criado_em)
    values (p_empresa, p_missao, p_posto, nullif(p_agv, ''), case when v_urgente_por is null then v_prio else 3 end,
            v_urgente_por is not null, v_urgente_por, case when v_urgente_por is null then null else v_em end,
            p_vinculo, auth.uid(), coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = auth.uid()), ''),
            left(btrim(coalesce(p_referencia, '')), 60), left(btrim(coalesce(p_carga, '')), 120), p_idem, v_em)
    returning * into v_novo;
    if p_posto is not null and exists (select 1 from public.programacoes g where g.empresa_id = p_empresa and g.posto = p_posto
                                          and g.missao = p_missao and g.ativo and not g.pausado) then
        update public.pedidos set adiantado = true where id = v_novo.id returning * into v_novo;
        insert into public.programacao_eventos (empresa_id, posto, missao, tipo, pedido, por, por_nome)
        values (p_empresa, p_posto, p_missao, 'adiantada', v_novo.id, auth.uid(), public.nome_de_quem());
    end if;
    return to_jsonb(v_novo);
end $$;

create or replace function public.tornar_urgente(p_pedido bigint, p_pin text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
    v_quem uuid;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if public.pode(v.empresa_id, 'urgente') then
        v_quem := auth.uid();
    elsif public.meu_perfil_papel() = 'posto' and public.pode(v.empresa_id, 'pedir') and public.posto_e_meu(v.empresa_id, v.posto) then
        if not coalesce((select permite_urgente from public.postos where empresa_id = v.empresa_id and id = v.posto), false) then
            raise exception 'Este posto não aceita pedido urgente.';
        end if;
        v_quem := public.conferir_pin(v.empresa_id, p_pin);
        if v_quem is null then return 'PIN não confere.'; end if;
    else
        raise exception 'Sem permissão para tornar o pedido urgente.';
    end if;
    if v.estado not in ('pendente', 'preparando') then raise exception 'O pedido já saiu para o AGV %; não dá mais para mudar a prioridade.', coalesce(v.agv, ''); end if;
    if v.urgente then return 'ok'; end if;
    perform public.conferir_limite_urgente(v.empresa_id, v.posto);
    update public.pedidos set prioridade = 3, urgente = true, urgente_por = v_quem, urgente_em = now(), atualizado_em = now()
     where id = p_pedido;
    return 'ok';
end $$;

create or replace function public.alterar_prioridade(p_pedido bigint, p_prioridade smallint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
begin
    select * into v from public.pedidos where id = p_pedido;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not public.pode(v.empresa_id, 'operar') then raise exception 'Seu perfil não permite mudar a prioridade.'; end if;
    if p_prioridade not between 0 and 3 then raise exception 'Prioridade inválida.'; end if;
    if v.estado <> 'pendente' then raise exception 'O pedido já saiu para o AGV %.', coalesce(v.agv, ''); end if;
    if v.parada and v.parada_fim is null then raise exception 'Este pedido é de linha parada: a prioridade só volta quando o material chegar.'; end if;
    if p_prioridade = 3 and not v.urgente then perform public.conferir_limite_urgente(v.empresa_id, v.posto); end if;
    update public.pedidos set prioridade = p_prioridade, urgente = (p_prioridade = 3),
           urgente_por = case when p_prioridade = 3 then coalesce(urgente_por, auth.uid()) end,
           urgente_em = case when p_prioridade = 3 then coalesce(urgente_em, now()) end, atualizado_em = now()
     where id = p_pedido;
end $$;

-- ---------- linha parada (0.41: chave e hora do aperto, para o tablet sem internet) ----------
drop function if exists public.marcar_linha_parada(uuid, text, text, text);
create or replace function public.marcar_linha_parada(p_empresa uuid, p_posto text, p_missao text, p_pin text default null,
        p_idem text default null, p_em timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_quem uuid;
    v_prio smallint;
    v public.pedidos%rowtype;
    v_irmaos text[] := array[p_missao];
    v_em timestamptz := public.hora_guardada(p_em);
    v_feito jsonb;
    v_chegou timestamptz;
begin
    if p_idem is not null then
        if p_idem !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'Chave inválida.'; end if;
        select resultado into v_feito from public.acoes_idem where empresa_id = p_empresa and idem = p_idem;
        if v_feito is not null then return v_feito || jsonb_build_object('repetido', true); end if;
    end if;
    if not exists (select 1 from public.postos where empresa_id = p_empresa and id = p_posto and ativo) then raise exception 'O posto % não existe.', p_posto; end if;
    if not coalesce((select permite_urgente from public.postos where empresa_id = p_empresa and id = p_posto), false) then
        raise exception 'Este posto não aceita pedido urgente.';
    end if;
    if public.pode(p_empresa, 'urgente') then
        v_quem := auth.uid();
    elsif public.meu_perfil_papel() = 'posto' and public.pode(p_empresa, 'pedir') and public.posto_e_meu(p_empresa, p_posto) then
        v_quem := public.conferir_pin(p_empresa, p_pin);
        if v_quem is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    else
        raise exception 'Sem permissão para marcar linha parada.';
    end if;
    if coalesce(p_missao, '') ~ '^F[0-9]{1,5}-L[0-9]$' then
        v_irmaos := array_append(v_irmaos, split_part(p_missao, '-', 1) || '-T' || substr(split_part(p_missao, '-', 2), 2));
    end if;
    select * into v from public.pedidos where empresa_id = p_empresa and posto = p_posto and missao = any (v_irmaos)
       and estado in ('preparando', 'pendente', 'atribuido', 'em_execucao') order by id desc limit 1 for update;
    if v.id is not null and v.parada and v.parada_fim is null then
        v_feito := jsonb_build_object('erro', 'A linha parada já está marcada no pedido #' || v.id || '.', 'ja_marcada', true, 'pedido', v.id);
    elsif v.id is null and p_em is not null and v_em < now() - interval '1 minute' then
        -- guardada sem internet: se o material chegou depois do aperto, não marca de novo
        select max(concluido_em) into v_chegou from public.pedidos
         where empresa_id = p_empresa and posto = p_posto and missao = any (v_irmaos) and estado = 'concluido' and concluido_em > v_em;
        if v_chegou is not null then
            v_feito := jsonb_build_object('erro', 'O material chegou às ' || to_char(v_chegou at time zone 'America/Sao_Paulo', 'HH24:MI')
                       || ', depois do aperto: a linha parada guardada não foi marcada.', 'chegou_depois', true);
        end if;
    end if;
    if v_feito is null then
        if v.id is null then
            if p_missao !~ '^F[0-9]{1,5}-(L[0-9]|E|R)$' and not public.missao_do_posto(p_empresa, p_posto, p_missao) then
                raise exception 'A missão % não é deste posto.', p_missao;
            end if;
            v_prio := public.prioridade_da_missao(p_empresa, p_missao);
            if v_prio is null then raise exception 'A missão % não existe.', p_missao; end if;
            insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_por, urgente_em, criado_por, criado_por_nome, criado_em)
            values (p_empresa, p_missao, p_posto, 3, true, v_quem, v_em, auth.uid(), 'Posto ' || p_posto || ' (linha parada)', v_em)
            returning * into v;
        end if;
        update public.pedidos set parada = true, parada_em = v_em, parada_fim = null, parada_por = v_quem,
               parada_por_nome = coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = v_quem), ''),
               urgente = true, urgente_por = coalesce(urgente_por, v_quem), urgente_em = coalesce(urgente_em, v_em), prioridade = 3, atualizado_em = now()
         where id = v.id returning * into v;
        v_feito := to_jsonb(v);
    end if;
    if p_idem is not null then
        insert into public.acoes_idem (empresa_id, idem, resultado) values (p_empresa, p_idem, v_feito) on conflict do nothing;
    end if;
    return v_feito;
end $$;

drop function if exists public.reposicao_linha_parada(uuid, text, text, text);
create or replace function public.reposicao_linha_parada(p_empresa uuid, p_posto text, p_fluxo text default '', p_pin text default null,
        p_idem text default null, p_em timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_posto public.postos%rowtype;
    v_fluxo jsonb;
    v_quem uuid;
    v public.reposicoes%rowtype;
    v_em timestamptz := public.hora_guardada(p_em);
    v_feito jsonb;
    v_chegou timestamptz;
begin
    if p_idem is not null then
        if p_idem !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'Chave inválida.'; end if;
        select resultado into v_feito from public.acoes_idem where empresa_id = p_empresa and idem = p_idem;
        if v_feito is not null then return v_feito || jsonb_build_object('repetido', true); end if;
    end if;
    select * into v_posto from public.postos where empresa_id = p_empresa and id = p_posto;
    if v_posto.id is null or not v_posto.ativo then raise exception 'O posto % não existe.', p_posto; end if;
    if not v_posto.permite_urgente then raise exception 'Este posto não aceita pedido urgente.'; end if;
    if public.pode(p_empresa, 'urgente') then
        v_quem := auth.uid();
    elsif public.meu_perfil_papel() = 'posto' and public.pode(p_empresa, 'pedir') and public.posto_e_meu(p_empresa, p_posto) then
        v_quem := public.conferir_pin(p_empresa, p_pin);
        if v_quem is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
    else
        raise exception 'Sem permissão para marcar linha parada.';
    end if;
    select f into v_fluxo from jsonb_array_elements(v_posto.fluxos) f
     where f ->> 'modo' in ('reposicao', 'transferencia') and (coalesce(p_fluxo, '') = '' or f ->> 'id' = p_fluxo)
     order by (f ->> 'modo' = 'reposicao') desc limit 1;
    if v_fluxo is null then raise exception 'Este posto não tem fluxo de reposição nem de transferência.'; end if;
    select * into v from public.reposicoes where empresa_id = p_empresa and posto = p_posto and modo = v_fluxo ->> 'modo'
       and estado in ('aberto', 'no_carrinho', 'na_rua') order by id limit 1 for update;
    if v.id is not null and v.parada and v.parada_fim is null then
        v_feito := jsonb_build_object('erro', 'A linha parada já está marcada no pedido ' || v.id || '.', 'ja_marcada', true);
    elsif v.id is null and p_em is not null and v_em < now() - interval '1 minute' then
        select max(entregue_em) into v_chegou from public.reposicoes
         where empresa_id = p_empresa and posto = p_posto and modo = v_fluxo ->> 'modo' and estado = 'entregue' and entregue_em > v_em;
        if v_chegou is not null then
            v_feito := jsonb_build_object('erro', 'O material chegou às ' || to_char(v_chegou at time zone 'America/Sao_Paulo', 'HH24:MI')
                       || ', depois do aperto: a linha parada guardada não foi marcada.', 'chegou_depois', true);
        end if;
    end if;
    if v_feito is null then
        if v.id is null then
            insert into public.reposicoes (empresa_id, posto, origem, bandejas, urgente, criado_por, criado_por_nome, modo, fluxo, criado_em)
            values (p_empresa, p_posto, 'tablet', 1, true, auth.uid(), 'Posto ' || p_posto || ' (linha parada)', v_fluxo ->> 'modo', coalesce(v_fluxo ->> 'id', ''), v_em)
            returning * into v;
        end if;
        update public.reposicoes set parada = true, parada_em = v_em, parada_fim = null, parada_por = v_quem,
               parada_por_nome = coalesce((select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = v_quem), ''),
               urgente = true, primeira = true, atualizado_em = now()
         where id = v.id returning * into v;
        v_feito := jsonb_build_object('ok', true, 'reposicao', to_jsonb(v));
    end if;
    if p_idem is not null then
        insert into public.acoes_idem (empresa_id, idem, resultado) values (p_empresa, p_idem, v_feito) on conflict do nothing;
    end if;
    return v_feito;
end $$;

-- ---------- reposição e transferência (0.41: limite de urgentes, hora guardada, MES) ----------
alter table public.reposicoes drop constraint if exists reposicoes_origem_check;
alter table public.reposicoes add constraint reposicoes_origem_check check (origem in ('tablet', 'programacao', 'almoxarifado', 'integracao'));

drop function if exists public.pedir_reposicao(uuid, text, integer, jsonb, text, text, text, boolean, text);
create or replace function public.pedir_reposicao(p_empresa uuid, p_posto text, p_bandejas integer default 1,
        p_itens jsonb default '[]'::jsonb, p_idem text default null, p_origem text default 'tablet',
        p_fluxo text default '', p_urgente boolean default false, p_pin text default null, p_em timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_papel text := public.meu_perfil_papel();
    v_posto public.postos%rowtype;
    v_fluxo jsonb;
    v_aberto public.reposicoes%rowtype;
    v_novo public.reposicoes%rowtype;
    v_itens jsonb := coalesce(p_itens, '[]'::jsonb);
    v_origem text := case when p_origem in ('tablet', 'programacao', 'almoxarifado') then p_origem else 'tablet' end;
    v_urgente boolean := coalesce(p_urgente, false);
    v_quem uuid;
    v_em timestamptz := public.hora_guardada(p_em);
begin
    if not (public.pode(p_empresa, 'pedir') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Seu perfil não permite pedir reposição.'; end if;
    if v_papel = 'posto' and not public.posto_e_meu(p_empresa, p_posto) then raise exception 'Este tablet não é deste posto.'; end if;
    select * into v_posto from public.postos where empresa_id = p_empresa and id = p_posto;
    if v_posto.id is null then raise exception 'O posto % não existe.', p_posto; end if;
    if not v_posto.ativo then raise exception 'O posto % está desativado.', p_posto; end if;
    select f into v_fluxo from jsonb_array_elements(v_posto.fluxos) f
     where f ->> 'modo' in ('reposicao', 'transferencia') and (coalesce(p_fluxo, '') = '' or f ->> 'id' = p_fluxo)
     order by (f ->> 'modo' = 'reposicao') desc limit 1;
    if v_fluxo is null then raise exception 'O posto % não tem fluxo de reposição nem de transferência.', p_posto; end if;
    if jsonb_typeof(v_itens) <> 'array' or jsonb_array_length(v_itens) > 40 then raise exception 'Itens inválidos.'; end if;
    if p_idem is not null then
        select * into v_novo from public.reposicoes where empresa_id = p_empresa and idem = p_idem;
        if v_novo.id is not null then return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo), 'repetido', true); end if;
    end if;
    if v_urgente then
        if not v_posto.permite_urgente then raise exception 'Este posto não aceita pedido urgente.'; end if;
        if not public.pode(p_empresa, 'urgente') then
            v_quem := public.conferir_pin(p_empresa, p_pin);
            if v_quem is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
        end if;
    end if;
    select * into v_aberto from public.reposicoes
     where empresa_id = p_empresa and posto = p_posto and estado = 'aberto' and modo = v_fluxo ->> 'modo' order by criado_em limit 1 for update;
    if v_urgente and not coalesce(v_aberto.urgente, false) then perform public.conferir_limite_urgente(p_empresa, p_posto); end if;
    if v_aberto.id is not null then
        update public.reposicoes
           set itens = (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(v_aberto.itens || v_itens) x),
               bandejas = greatest(v_aberto.bandejas, least(4, greatest(1, coalesce(p_bandejas, 1)))),
               origem = case when v_aberto.origem = 'programacao' then v_origem else v_aberto.origem end,
               urgente = v_aberto.urgente or v_urgente, atualizado_em = now()
         where id = v_aberto.id returning * into v_novo;
        return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo), 'juntou', true);
    end if;
    insert into public.reposicoes (empresa_id, posto, origem, bandejas, itens, idem, criado_por, criado_por_nome, modo, fluxo, urgente, criado_em)
    values (p_empresa, p_posto, v_origem, least(4, greatest(1, coalesce(p_bandejas, 1))), v_itens, p_idem, auth.uid(),
            case when v_papel = 'posto' then 'Posto ' || p_posto else public.nome_de_quem() end,
            v_fluxo ->> 'modo', coalesce(v_fluxo ->> 'id', ''), v_urgente, v_em)
    returning * into v_novo;
    return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo));
end $$;

-- ---------- MES/ERP (0.41): missões dos fluxos e o pedido por posto + fluxo ----------
-- Grava o pedido de uma integração (uso interno das funções mes_*)
create or replace function public.mes_gravar_pedido(p_integracao uuid, p_missao text, p_posto text, p_agv text,
        p_referencia text, p_carga text, p_prioridade integer, p_externo_id text) returns public.pedidos
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
    v_prio smallint;
    v_posto text := nullif(btrim(coalesce(p_posto, '')), '');
    v public.pedidos%rowtype;
begin
    select * into i from public.integracoes where id = p_integracao;
    if coalesce(p_missao, '') ~ '^OF-' then raise exception 'Ordem de frota não se pede pela integração.'; end if;
    if coalesce(p_missao, '') ~ '^F[0-9]{1,5}-T[0-9]$' then
        raise exception 'A missão % (trazer o carrinho cheio) nasce sozinha depois do "levar vazio": peça a % .', p_missao, replace(p_missao, '-T', '-L');
    end if;
    v_prio := public.prioridade_da_missao(i.empresa_id, p_missao);
    if v_prio is null then raise exception 'A missão % não existe.', coalesce(p_missao, ''); end if;
    -- a missão de um fluxo já diz o posto
    if p_missao ~ '^F[0-9]{1,5}-' then
        select x.posto into v_posto from public.fluxo_da_missao(i.empresa_id, p_missao) x;
        if nullif(btrim(coalesce(p_posto, '')), '') is not null and btrim(p_posto) <> v_posto then
            raise exception 'A missão % é do posto %, não do %.', p_missao, v_posto, btrim(p_posto);
        end if;
    end if;
    if v_posto is not null and not exists (select 1 from public.postos where empresa_id = i.empresa_id and id = v_posto and ativo) then
        raise exception 'O posto % não existe ou está desativado.', v_posto;
    end if;
    if nullif(p_agv, '') is not null and not exists (select 1 from public.agvs where empresa_id = i.empresa_id and id = p_agv) then
        raise exception 'O Atta % não existe.', p_agv;
    end if;
    if p_prioridade is not null and p_prioridade not between 0 and 3 then raise exception 'Prioridade de 0 (baixa) a 3 (urgente).'; end if;
    if coalesce(p_prioridade, v_prio) = 3 then perform public.conferir_limite_urgente(i.empresa_id, v_posto); end if;
    insert into public.pedidos (empresa_id, missao, posto, agv_fixo, prioridade, urgente, urgente_em, criado_por_nome,
                                referencia, carga, externo_id, integracao_id, origem)
    values (i.empresa_id, p_missao, v_posto, nullif(p_agv, ''), coalesce(p_prioridade, v_prio), coalesce(p_prioridade, v_prio) = 3,
            case when coalesce(p_prioridade, v_prio) = 3 then now() end, 'MES · ' || i.nome,
            left(btrim(coalesce(p_referencia, '')), 60), left(btrim(coalesce(p_carga, '')), 120), nullif(btrim(p_externo_id), ''), i.id, 'integracao')
    returning * into v;
    return v;
end $$;

-- MES pede uma missão (livre ou de um fluxo: F3-L1, F5-E, F6-R). Mesmo externo_id = mesmo pedido.
create or replace function public.mes_criar_pedido(p_missao text, p_posto text default null, p_agv text default null,
        p_referencia text default null, p_carga text default null, p_prioridade integer default null,
        p_externo_id text default null, p_chave text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
    v public.pedidos%rowtype;
begin
    i := public.integracao_da_chave(p_chave);
    if p_externo_id is not null and btrim(p_externo_id) !~ '^[A-Za-z0-9_./:#-]{1,64}$' then raise exception 'externo_id inválido (até 64 letras, números e _ . / : # -).'; end if;
    if nullif(btrim(p_externo_id), '') is not null then
        select * into v from public.pedidos where empresa_id = i.empresa_id and externo_id = btrim(p_externo_id);
        if v.id is not null then return public.pedido_para_mes(v) || jsonb_build_object('ja_existia', true); end if;
    end if;
    v := public.mes_gravar_pedido(i.id, p_missao, p_posto, p_agv, p_referencia, p_carga, p_prioridade, p_externo_id);
    return public.pedido_para_mes(v);
end $$;

-- A reposição como o MES vê
create or replace function public.reposicao_para_mes(r public.reposicoes) returns jsonb
language sql stable set search_path = public, pg_temp as $$
    select jsonb_build_object('tipo', 'reposicao', 'id', r.id, 'externo_id', case when r.idem like 'mes-%' then substr(r.idem, 5) end,
        'posto', r.posto, 'fluxo', r.fluxo, 'modo', r.modo, 'estado', r.estado, 'bandejas', r.bandejas, 'itens', r.itens,
        'urgente', r.urgente, 'linha_parada', r.parada, 'viagem', r.viagem, 'motivo', r.motivo, 'falta', r.falta,
        'criado_em', r.criado_em, 'entregue_em', r.entregue_em)
$$;

-- MES pede pelo posto e pelo fluxo, como o tablet:
--   p_posto     o posto (id, estação ou nome)
--   p_fluxo     o fluxo (F3) ou o nome dele ("Chapa"); sem ele, p_modo
--   p_modo      troca | transferencia | reposicao | entre_postos | retirada (quando o posto tem um só daquele modo)
--   p_carrinho  só na troca com mais de um carrinho: C1..C4, o número ou o nome (sem ele, o carrinho em uso)
--   p_bandejas, p_itens  reposição e transferência: bandejas (1 a 4) e os part numbers [{"pn": "..."}]
-- Devolve o pedido (troca, entre postos, retirada) ou a reposição (reposição, transferência: vai na viagem do Almoxarifado).
create or replace function public.mes_pedir(p_posto text, p_fluxo text default null, p_modo text default null,
        p_carrinho text default null, p_bandejas integer default 1, p_itens jsonb default '[]'::jsonb,
        p_referencia text default null, p_carga text default null, p_prioridade integer default null,
        p_externo_id text default null, p_chave text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
    v_posto public.postos%rowtype;
    v_fluxo jsonb;
    v_n integer;
    v_lista text;
    v_k integer;
    v_cars jsonb;
    v_missao text;
    v_ext text := nullif(btrim(coalesce(p_externo_id, '')), '');
    v public.pedidos%rowtype;
    r public.reposicoes%rowtype;
    v_aberto public.reposicoes%rowtype;
    v_itens jsonb := '[]'::jsonb;
    v_urg boolean := coalesce(p_prioridade, 0) = 3;
begin
    i := public.integracao_da_chave(p_chave);
    if v_ext is not null and v_ext !~ '^[A-Za-z0-9_./:#-]{1,60}$' then raise exception 'externo_id inválido (até 60 letras, números e _ . / : # -).'; end if;
    if v_ext is not null then
        select * into v from public.pedidos where empresa_id = i.empresa_id and externo_id = v_ext;
        if v.id is not null then return public.pedido_para_mes(v) || jsonb_build_object('tipo', 'pedido', 'ja_existia', true); end if;
        select * into r from public.reposicoes where empresa_id = i.empresa_id and idem = 'mes-' || v_ext;
        if r.id is not null then return public.reposicao_para_mes(r) || jsonb_build_object('ja_existia', true); end if;
    end if;
    if p_prioridade is not null and p_prioridade not between 0 and 3 then raise exception 'Prioridade de 0 (baixa) a 3 (urgente).'; end if;
    -- o posto: pelo id, pela estação ou pelo nome
    select * into v_posto from public.postos p where p.empresa_id = i.empresa_id
       and (p.id = btrim(coalesce(p_posto, '')) or p.estacao = btrim(coalesce(p_posto, '')) or lower(p.nome) = lower(btrim(coalesce(p_posto, ''))))
     order by (p.id = btrim(coalesce(p_posto, ''))) desc, p.ativo desc limit 1;
    if v_posto.id is null then raise exception 'O posto % não existe.', coalesce(p_posto, ''); end if;
    if not v_posto.ativo then raise exception 'O posto % está desativado (a estação saiu da planta).', v_posto.id; end if;
    if p_modo is not null and p_modo not in ('troca', 'transferencia', 'reposicao', 'entre_postos', 'retirada') then
        raise exception 'Modo % não existe: troca, transferencia, reposicao, entre_postos ou retirada.', p_modo;
    end if;
    -- o fluxo
    select count(*), string_agg(format('%s (%s%s)', f ->> 'id', f ->> 'modo', coalesce(', ' || nullif(f ->> 'nome', ''), '')), '; ')
      into v_n, v_lista
      from jsonb_array_elements(v_posto.fluxos) f
     where (nullif(btrim(coalesce(p_fluxo, '')), '') is null or f ->> 'id' = btrim(p_fluxo) or lower(f ->> 'nome') = lower(btrim(p_fluxo)))
       and (p_modo is null or f ->> 'modo' = p_modo);
    if v_n = 0 then
        select string_agg(format('%s (%s%s)', f ->> 'id', f ->> 'modo', coalesce(', ' || nullif(f ->> 'nome', ''), '')), '; ') into v_lista
          from jsonb_array_elements(v_posto.fluxos) f;
        raise exception 'O posto % não tem esse fluxo. Fluxos dele: %.', v_posto.id, coalesce(v_lista, 'nenhum');
    end if;
    if v_n > 1 then raise exception 'O posto % tem mais de um fluxo assim: diga qual em p_fluxo (%).', v_posto.id, v_lista; end if;
    select f into v_fluxo from jsonb_array_elements(v_posto.fluxos) f
     where (nullif(btrim(coalesce(p_fluxo, '')), '') is null or f ->> 'id' = btrim(p_fluxo) or lower(f ->> 'nome') = lower(btrim(p_fluxo)))
       and (p_modo is null or f ->> 'modo' = p_modo)
     limit 1;

    if v_fluxo ->> 'modo' in ('reposicao', 'transferencia') then
        -- vai na viagem do carrinho de rota (Almoxarifado)
        if p_itens is not null and jsonb_typeof(p_itens) = 'array' then
            select coalesce(jsonb_agg(jsonb_build_object('pn', left(coalesce(x ->> 'pn', ''), 30), 'nome', left(coalesce(x ->> 'nome', ''), 60), 'cor', left(coalesce(x ->> 'cor', ''), 12))), '[]'::jsonb)
              into v_itens from (select x from jsonb_array_elements(p_itens) x where coalesce(x ->> 'pn', '') <> '' limit 40) s;
        end if;
        if v_urg and not v_posto.permite_urgente then raise exception 'Este posto não aceita pedido urgente.'; end if;
        select * into v_aberto from public.reposicoes
         where empresa_id = i.empresa_id and posto = v_posto.id and estado = 'aberto' and modo = v_fluxo ->> 'modo' order by criado_em limit 1 for update;
        if v_urg and not coalesce(v_aberto.urgente, false) then perform public.conferir_limite_urgente(i.empresa_id, v_posto.id); end if;
        if v_aberto.id is not null then
            update public.reposicoes
               set itens = (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(v_aberto.itens || v_itens) x),
                   bandejas = greatest(v_aberto.bandejas, least(4, greatest(1, coalesce(p_bandejas, 1)))),
                   urgente = v_aberto.urgente or v_urg, atualizado_em = now()
             where id = v_aberto.id returning * into r;
            return public.reposicao_para_mes(r) || jsonb_build_object('juntou', true);
        end if;
        insert into public.reposicoes (empresa_id, posto, origem, bandejas, itens, idem, criado_por_nome, modo, fluxo, urgente)
        values (i.empresa_id, v_posto.id, 'integracao', least(4, greatest(1, coalesce(p_bandejas, 1))), v_itens,
                case when v_ext is not null then 'mes-' || v_ext end, 'MES · ' || i.nome, v_fluxo ->> 'modo', coalesce(v_fluxo ->> 'id', ''), v_urg)
        returning * into r;
        return public.reposicao_para_mes(r);
    end if;

    if v_fluxo ->> 'modo' = 'troca' then
        v_cars := coalesce(v_fluxo -> 'carrinhos', '[]'::jsonb);
        if jsonb_array_length(v_cars) = 0 then raise exception 'O fluxo % ainda não tem carrinho.', v_fluxo ->> 'id'; end if;
        if nullif(btrim(coalesce(p_carrinho, '')), '') is not null then
            select k into v_k from jsonb_array_elements(v_cars) with ordinality c(x, k)
             where upper(btrim(p_carrinho)) in ('C' || k, k::text) or lower(x ->> 'nome') = lower(btrim(p_carrinho)) limit 1;
            if v_k is null then raise exception 'O fluxo % não tem o carrinho %.', v_fluxo ->> 'id', p_carrinho; end if;
        elsif jsonb_array_length(v_cars) = 1 then
            v_k := 1;
        else
            select substr(carrinho_atual, 2)::integer into v_k from public.programacoes
             where empresa_id = i.empresa_id and posto = v_posto.id and missao = 'TROCA' and carrinho_atual ~ '^C[1-4]$';
            if v_k is null or v_k > jsonb_array_length(v_cars) then
                raise exception 'O posto % tem % carrinhos: diga qual vai ser trocado em p_carrinho (C1 a C%).', v_posto.id, jsonb_array_length(v_cars), jsonb_array_length(v_cars);
            end if;
        end if;
        v_missao := (v_fluxo ->> 'id') || '-L' || v_k;
    elsif v_fluxo ->> 'modo' = 'entre_postos' then
        v_missao := (v_fluxo ->> 'id') || '-E';
    else
        v_missao := (v_fluxo ->> 'id') || '-R';
    end if;
    if public.prioridade_da_missao(i.empresa_id, v_missao) is null then
        raise exception 'O fluxo % do posto % ainda não está completo (veja Operação › Postos).', v_fluxo ->> 'id', v_posto.id;
    end if;
    if v_urg and not v_posto.permite_urgente then raise exception 'Este posto não aceita pedido urgente.'; end if;
    v := public.mes_gravar_pedido(i.id, v_missao, v_posto.id, null, p_referencia, p_carga, p_prioridade, v_ext);
    return public.pedido_para_mes(v) || jsonb_build_object('tipo', 'pedido', 'fluxo', v_fluxo ->> 'id', 'modo', v_fluxo ->> 'modo');
end $$;

-- MES consulta uma reposição (pelo id ou pelo externo_id que mandou)
create or replace function public.mes_consultar_reposicao(p_id bigint default null, p_externo_id text default null, p_chave text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
    r public.reposicoes%rowtype;
begin
    i := public.integracao_da_chave(p_chave);
    if p_id is not null then
        select * into r from public.reposicoes where empresa_id = i.empresa_id and id = p_id;
    elsif nullif(btrim(p_externo_id), '') is not null then
        select * into r from public.reposicoes where empresa_id = i.empresa_id and idem = 'mes-' || btrim(p_externo_id);
    else
        raise exception 'Informe p_id ou p_externo_id.';
    end if;
    if r.id is null then raise exception 'Reposição não encontrada.' using errcode = 'P0002'; end if;
    return public.reposicao_para_mes(r);
end $$;

-- O que o MES pode pedir: missões livres, postos com os fluxos e os Atta
create or replace function public.mes_cadastro(p_chave text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    i public.integracoes;
begin
    i := public.integracao_da_chave(p_chave);
    return jsonb_build_object(
        'missoes', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'prioridade', prioridade) order by id)
                               from public.missoes where empresa_id = i.empresa_id), '[]'::jsonb),
        'postos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome, 'ponto', p.ponto, 'estacao', p.estacao,
                               'urgente', p.permite_urgente, 'limite_urgentes_turno', public.limite_urgentes(i.empresa_id, p.id),
                               'urgentes_no_turno', public.urgentes_no_turno(i.empresa_id, p.id),
                               'fluxos', coalesce((select jsonb_agg(jsonb_build_object('fluxo', f ->> 'id', 'nome', coalesce(f ->> 'nome', ''), 'modo', f ->> 'modo',
                                          'missao', case f ->> 'modo' when 'entre_postos' then (f ->> 'id') || '-E' when 'retirada' then (f ->> 'id') || '-R' end,
                                          'carrinhos', case when f ->> 'modo' = 'troca' then coalesce((select jsonb_agg(jsonb_build_object('carrinho', 'C' || k, 'nome', c ->> 'nome', 'missao', (f ->> 'id') || '-L' || k) order by k)
                                                                                                     from jsonb_array_elements(coalesce(f -> 'carrinhos', '[]'::jsonb)) with ordinality x(c, k)), '[]'::jsonb) end,
                                          'part_numbers', case when f ->> 'modo' in ('reposicao', 'transferencia') then coalesce((select jsonb_agg(x ->> 'pn')
                                                                                                     from jsonb_array_elements(coalesce(f -> 'partNumbers', '[]'::jsonb)) x), '[]'::jsonb) end)
                                          - (case when f ->> 'modo' = 'troca' then 'part_numbers' else 'carrinhos' end)
                                          - (case when f ->> 'modo' in ('troca', 'reposicao', 'transferencia') then 'missao' else '' end))
                                     from jsonb_array_elements(p.fluxos) f), '[]'::jsonb))
                             order by p.id)
                              from public.postos p where p.empresa_id = i.empresa_id and p.ativo), '[]'::jsonb),
        'atta', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome) order by id)
                            from public.agvs where empresa_id = i.empresa_id), '[]'::jsonb));
end $$;

revoke all on function public.inicio_do_turno(uuid, timestamptz), public.limite_urgentes(uuid, text), public.urgentes_no_turno(uuid, text),
    public.conferir_limite_urgente(uuid, text), public.hora_guardada(timestamptz),
    public.mes_gravar_pedido(uuid, text, text, text, text, text, integer, text), public.reposicao_para_mes(public.reposicoes) from public, anon, authenticated;
revoke all on function public.urgentes_do_turno(uuid),
    public.criar_pedido(uuid, text, text, text, bigint, boolean, text, text, text, text, timestamptz),
    public.marcar_linha_parada(uuid, text, text, text, text, timestamptz), public.reposicao_linha_parada(uuid, text, text, text, text, timestamptz),
    public.pedir_reposicao(uuid, text, integer, jsonb, text, text, text, boolean, text, timestamptz) from public, anon;
grant execute on function public.urgentes_do_turno(uuid),
    public.criar_pedido(uuid, text, text, text, bigint, boolean, text, text, text, text, timestamptz),
    public.tornar_urgente(bigint, text), public.alterar_prioridade(bigint, smallint),
    public.marcar_linha_parada(uuid, text, text, text, text, timestamptz), public.reposicao_linha_parada(uuid, text, text, text, text, timestamptz),
    public.pedir_reposicao(uuid, text, integer, jsonb, text, text, text, boolean, text, timestamptz) to authenticated;
revoke all on function public.mes_pedir(text, text, text, text, integer, jsonb, text, text, integer, text, text),
    public.mes_consultar_reposicao(bigint, text, text) from public;
grant execute on function public.mes_pedir(text, text, text, text, integer, jsonb, text, text, integer, text, text),
    public.mes_consultar_reposicao(bigint, text, text), public.mes_criar_pedido(text, text, text, text, text, integer, text, text),
    public.mes_cadastro(text) to anon, authenticated;

notify pgrst, 'reload schema';

-- ---------- Despacho como torre de controle (0.41) ----------
-- Segurar um pedido na fila até uma hora (o despachante não manda ninguém antes)
alter table public.pedidos add column if not exists segurado_motivo text not null default '';
alter table public.pedidos add column if not exists segurado_por_nome text not null default '';
create or replace function public.segurar_pedido(p_pedido bigint, p_minutos integer, p_motivo text default '') returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
    v_m integer := least(720, greatest(0, coalesce(p_minutos, 0)));
begin
    select * into v from public.pedidos where id = p_pedido for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not public.pode(v.empresa_id, 'operar') then raise exception 'Só operador e administrador seguram pedidos.'; end if;
    if v.estado <> 'pendente' then return 'Só um pedido que ainda está na fila.'; end if;
    if v_m > 0 and v.parada and v.parada_fim is null then return 'Pedido de linha parada não se segura.'; end if;
    update public.pedidos set adiado_ate = case when v_m = 0 then null else now() + make_interval(mins => v_m) end,
           segurado_motivo = case when v_m = 0 then '' else left(btrim(coalesce(p_motivo, '')), 120) end,
           segurado_por_nome = case when v_m = 0 then '' else public.nome_de_quem() end, atualizado_em = now()
     where id = p_pedido;
    insert into public.acoes (empresa_id, usuario_id, nome, categoria, acao, mensagem)
    values (v.empresa_id, auth.uid(), public.nome_de_quem(), 'missao', case when v_m = 0 then 'PEDIDO_SOLTO' else 'PEDIDO_SEGURADO' end,
            'Pedido #' || v.id || case when v_m = 0 then ' solto' else ' segurado por ' || v_m || ' min' || coalesce(': ' || nullif(btrim(p_motivo), ''), '') end);
    return 'ok';
end $$;

-- Passar o pedido para outro Atta (ou de volta ao automático), com o motivo. O pedido que
-- já estava prometido a um Atta volta para a fila: quem chama já tirou a missão da fila dele.
create or replace function public.trocar_atta_pedido(p_pedido bigint, p_agv text, p_motivo text default '') returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.pedidos%rowtype;
    v_novo text := nullif(btrim(coalesce(p_agv, '')), '');
    v_texto text;
begin
    select * into v from public.pedidos where id = p_pedido for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if not public.pode(v.empresa_id, 'operar') then raise exception 'Só operador e administrador trocam o Atta de um pedido.'; end if;
    if v.estado not in ('pendente', 'atribuido') then return 'O pedido já começou: não dá mais para trocar o Atta.'; end if;
    if v.ordem_frota then return 'Ordem de frota é de um Atta só: cancele e dê outra.'; end if;
    if v_novo is not null and not exists (select 1 from public.agvs where empresa_id = v.empresa_id and id = v_novo) then
        raise exception 'O Atta % não existe.', v_novo;
    end if;
    v_texto := case when v_novo is null then 'liberado para automático' else 'passado para o ' || v_novo end
            || case when v.agv is not null then ' (era do ' || v.agv || ')' when v.agv_fixo is not null then ' (era só do ' || v.agv_fixo || ')' else '' end
            || coalesce(': ' || nullif(left(btrim(coalesce(p_motivo, '')), 120), ''), '');
    update public.pedidos set agv_fixo = v_novo, estado = 'pendente', agv = null, atribuido_em = null, eta_s = null,
           motivo = left(v_texto, 200), atualizado_em = now()
     where id = p_pedido;
    insert into public.acoes (empresa_id, usuario_id, nome, categoria, acao, mensagem)
    values (v.empresa_id, auth.uid(), public.nome_de_quem(), 'missao', 'PEDIDO_TROCOU_ATTA', 'Pedido #' || v.id || ': ' || v_texto);
    return 'ok';
end $$;

revoke all on function public.segurar_pedido(bigint, integer, text), public.trocar_atta_pedido(bigint, text, text) from public, anon;
grant execute on function public.segurar_pedido(bigint, integer, text), public.trocar_atta_pedido(bigint, text, text) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================
-- 0.42: RETIRADA PERIÓDICA DAS VAZIAS E O EDITOR DO CARRINHO
-- ============================================================
-- Cada posto de reposição pode ter um relógio de retirada: todo encosto do Atta no posto
-- (entrega ou só recolher) zera o relógio. Quando ele passa do intervalo (ou vence em até
-- 10 min), o posto entra na próxima viagem que ficar pronta, depois das entregas, ou numa
-- viagem só de retirada (carrinho vazio). Na volta, o almoxarifado vê "chegaram as vazias
-- de A, B" e monta o que as caixas pedem (cada caixa é de um part number só).
-- O intervalo: o fluxo de reposição do posto (retiradaMin; 0 = desligada), senão a regra
-- retiradaVaziasMin (config_operacao), senão 30 min.
alter table public.reposicoes add column if not exists vazias_em timestamptz;
alter table public.reposicoes drop constraint if exists reposicoes_origem_check;
alter table public.reposicoes add constraint reposicoes_origem_check check (origem in ('tablet', 'programacao', 'almoxarifado', 'integracao', 'vazias'));
alter table public.viagens add column if not exists recolher text[] not null default '{}';
alter table public.viagens add column if not exists retirada boolean not null default false;
alter table public.viagens add column if not exists encostos jsonb not null default '{}'::jsonb;
alter table public.viagens drop constraint if exists viagens_recolher_check;
alter table public.viagens add constraint viagens_recolher_check check (cardinality(recolher) <= 8);
alter table public.viagens drop constraint if exists viagens_encostos_check;
alter table public.viagens add constraint viagens_encostos_check check (jsonb_typeof(encostos) = 'object');

-- o relógio de cada posto: o último encosto (entrega ou retirada)
create table if not exists public.retiradas_postos (
    empresa_id uuid not null references public.empresas (id) on delete cascade,
    posto      text not null,
    ultima     timestamptz not null default now(),
    viagem     bigint,
    primary key (empresa_id, posto)
);
alter table public.retiradas_postos enable row level security;
drop policy if exists ver on public.retiradas_postos;
create policy ver on public.retiradas_postos for select to authenticated using (public.pode(empresa_id, 'ver'));
grant select on public.retiradas_postos to authenticated;
revoke insert, update, delete on public.retiradas_postos from authenticated;

-- O intervalo da retirada do posto, em minutos (0 = desligada ou o posto não é de reposição)
create or replace function public.retirada_min(p_empresa uuid, p_posto text) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce((
        select case when (f ->> 'retiradaMin') ~ '^[0-9]{1,3}$' then least(240, (f ->> 'retiradaMin')::integer)
                    else least(240, greatest(0, coalesce(
                        (select case when (c.valores -> 'retiradaVaziasMin' ->> 'v') ~ '^[0-9]{1,3}$' then (c.valores -> 'retiradaVaziasMin' ->> 'v')::integer end
                           from public.config_operacao c where c.empresa_id = p_empresa), 30))) end
          from public.postos p, jsonb_array_elements(p.fluxos) f
         where p.empresa_id = p_empresa and p.id = p_posto and p.ativo and f ->> 'modo' = 'reposicao'
         limit 1), 0)
$$;

-- O posto já está numa viagem que ainda vai passar nele?
create or replace function public.posto_em_viagem(p_empresa uuid, p_posto text, p_menos bigint default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select exists (select 1 from public.viagens v
                    where v.empresa_id = p_empresa and v.id is distinct from p_menos and v.estado in ('montando', 'pronto', 'na_rua')
                      and (p_posto = any (v.recolher) or exists (select 1 from jsonb_array_elements(v.fila) x where x ->> 'posto' = p_posto))
                      and not (v.encostos ? p_posto))
$$;

-- Montar a viagem (0.42: p_recolher, os postos que só recolhem as vazias, depois das entregas)
drop function if exists public.montar_viagem(uuid, text, text, text, timestamptz, jsonb, boolean, boolean);
create or replace function public.montar_viagem(p_empresa uuid, p_vaga text, p_carrinho text, p_circuito text,
        p_saida timestamptz, p_fila jsonb, p_pronto boolean default false, p_expressa boolean default false,
        p_recolher text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_vaga public.vagas%rowtype;
    v_car public.carrinhos_rota%rowtype;
    v_viagem public.viagens%rowtype;
    v_cap integer;
    v_ids bigint[];
    v_ultimo text := null;
    v_vistos text[] := '{}';
    v_rec text[] := coalesce(p_recolher, '{}');
    v_p text;
    x jsonb;
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Seu perfil não permite montar carrinhos.'; end if;
    select * into v_vaga from public.vagas where empresa_id = p_empresa and id = p_vaga for update;
    if v_vaga.id is null then raise exception 'A vaga % não existe.', p_vaga; end if;
    if v_vaga.estado in ('na_rua') then raise exception 'O carrinho desta vaga está na rua.'; end if;
    select * into v_car from public.carrinhos_rota where empresa_id = p_empresa and id = p_carrinho and ativo;
    if v_car.id is null then raise exception 'O carrinho % não existe.', p_carrinho; end if;
    if exists (select 1 from public.vagas where empresa_id = p_empresa and id <> p_vaga and carrinho = p_carrinho) then
        raise exception 'O carrinho % está em outra vaga.', p_carrinho;
    end if;
    if exists (select 1 from public.viagens where empresa_id = p_empresa and carrinho = p_carrinho and estado = 'na_rua') then
        raise exception 'O carrinho % está na rua.', p_carrinho;
    end if;
    v_cap := v_car.niveis * v_car.por_nivel;
    if jsonb_typeof(p_fila) <> 'array' then raise exception 'Fila inválida.'; end if;
    if jsonb_array_length(p_fila) > v_cap then raise exception 'O carrinho % leva no máximo % bandejas.', p_carrinho, v_cap; end if;
    if p_pronto and jsonb_array_length(p_fila) = 0 then raise exception 'O carrinho está vazio.'; end if;
    for x in select * from jsonb_array_elements(p_fila) loop
        if not exists (select 1 from public.postos p, jsonb_array_elements(p.fluxos) f where p.empresa_id = p_empresa and p.id = x ->> 'posto'
                          and p.ativo and f ->> 'modo' in ('reposicao', 'transferencia')) then
            raise exception 'O posto % não tem fluxo de reposição nem de transferência.', x ->> 'posto';
        end if;
        if (x ->> 'posto') is distinct from v_ultimo and (x ->> 'posto') = any (v_vistos) then
            raise exception 'As bandejas do posto % têm de ficar seguidas.', x ->> 'posto';
        end if;
        v_ultimo := x ->> 'posto';
        v_vistos := array_append(v_vistos, v_ultimo);
    end loop;
    -- os que só recolhem: cada encosto traz no máximo uma bandeja vazia
    if cardinality(v_rec) > greatest(0, v_cap - jsonb_array_length(p_fila)) then
        raise exception 'O carrinho % só tem lugar para % bandeja(s) vazia(s) a mais nesta viagem.', p_carrinho, greatest(0, v_cap - jsonb_array_length(p_fila));
    end if;
    if (select count(distinct r) from unnest(v_rec) r) <> cardinality(v_rec) then raise exception 'Posto repetido na retirada.'; end if;
    foreach v_p in array v_rec loop
        if v_p = any (v_vistos) then raise exception 'O posto % já recebe bandeja nesta viagem: as vazias dele vêm no mesmo encosto.', v_p; end if;
        if public.retirada_min(p_empresa, v_p) = 0 then raise exception 'O posto % não tem retirada das vazias.', v_p; end if;
    end loop;
    select coalesce(array_agg(distinct (e ->> 'reposicao')::bigint), '{}') into v_ids
      from jsonb_array_elements(p_fila) e where (e ->> 'reposicao') is not null;
    if v_vaga.viagem is not null then
        select * into v_viagem from public.viagens where id = v_vaga.viagem and empresa_id = p_empresa for update;
        if v_viagem.estado not in ('montando', 'pronto') then v_viagem.id := null; end if;
    end if;
    if v_viagem.id is not null then
        update public.reposicoes set estado = 'aberto', viagem = null, atualizado_em = now()
         where empresa_id = p_empresa and viagem = v_viagem.id and estado = 'no_carrinho' and not (id = any (v_ids));
        update public.viagens set circuito = coalesce(p_circuito, ''), saida_prevista = p_saida, carrinho = p_carrinho, fila = p_fila,
               estado = case when p_pronto then 'pronto' else 'montando' end, expressa = expressa or coalesce(p_expressa, false),
               recolher = v_rec, retirada = false,
               pronto_em = case when p_pronto then now() else null end, atualizado_em = now()
         where id = v_viagem.id returning * into v_viagem;
    else
        insert into public.viagens (empresa_id, circuito, saida_prevista, vaga, carrinho, estado, fila, criado_por, pronto_em, expressa, recolher)
        values (p_empresa, coalesce(p_circuito, ''), p_saida, p_vaga, p_carrinho, case when p_pronto then 'pronto' else 'montando' end, p_fila, auth.uid(),
                case when p_pronto then now() else null end, coalesce(p_expressa, false), v_rec)
        returning * into v_viagem;
    end if;
    if exists (select 1 from public.reposicoes where empresa_id = p_empresa and id = any (v_ids)
                 and (estado not in ('aberto', 'no_carrinho') or (viagem is not null and viagem <> v_viagem.id))) then
        raise exception 'Um dos pedidos já está em outro carrinho ou já saiu.';
    end if;
    update public.reposicoes set estado = 'no_carrinho', viagem = v_viagem.id, atualizado_em = now()
     where empresa_id = p_empresa and id = any (v_ids);
    update public.vagas set carrinho = p_carrinho, viagem = v_viagem.id, vazias = 0,
           estado = case when p_pronto then 'pronto' else 'montando' end
     where empresa_id = p_empresa and id = p_vaga;
    return jsonb_build_object('ok', true, 'viagem', to_jsonb(v_viagem));
end $$;

-- Viagem só de retirada: o carrinho vazio parado na vaga sai para recolher as vazias
create or replace function public.montar_retirada(p_empresa uuid, p_vaga text, p_postos text[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_vaga public.vagas%rowtype;
    v_car public.carrinhos_rota%rowtype;
    v_viagem public.viagens%rowtype;
    v_ps text[] := coalesce(p_postos, '{}');
    v_p text;
begin
    if not (public.pode(p_empresa, 'despachar') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Sem permissão.'; end if;
    select * into v_vaga from public.vagas where empresa_id = p_empresa and id = p_vaga for update;
    if v_vaga.id is null then raise exception 'A vaga % não existe.', p_vaga; end if;
    if v_vaga.estado <> 'montando' or coalesce(v_vaga.carrinho, '') = '' then raise exception 'A vaga % não tem um carrinho vazio parado.', p_vaga; end if;
    select * into v_car from public.carrinhos_rota where empresa_id = p_empresa and id = v_vaga.carrinho and ativo;
    if v_car.id is null then raise exception 'O carrinho % não existe.', v_vaga.carrinho; end if;
    if v_vaga.viagem is not null then
        select * into v_viagem from public.viagens where id = v_vaga.viagem and empresa_id = p_empresa for update;
        if v_viagem.estado not in ('montando', 'pronto') then v_viagem.id := null;
        elsif jsonb_array_length(v_viagem.fila) > 0 or v_viagem.estado = 'pronto' then raise exception 'O carrinho desta vaga está sendo montado.';
        end if;
    end if;
    if cardinality(v_ps) = 0 then raise exception 'Nenhum posto para recolher.'; end if;
    if cardinality(v_ps) > v_car.niveis * v_car.por_nivel then raise exception 'O carrinho % leva no máximo % bandejas vazias.', v_car.id, v_car.niveis * v_car.por_nivel; end if;
    if (select count(distinct r) from unnest(v_ps) r) <> cardinality(v_ps) then raise exception 'Posto repetido na retirada.'; end if;
    foreach v_p in array v_ps loop
        if public.retirada_min(p_empresa, v_p) = 0 then raise exception 'O posto % não tem retirada das vazias.', v_p; end if;
        if public.posto_em_viagem(p_empresa, v_p, v_viagem.id) then raise exception 'O posto % já está numa viagem.', v_p; end if;
    end loop;
    if v_viagem.id is not null then
        update public.viagens set estado = 'pronto', retirada = true, recolher = v_ps, fila = '[]'::jsonb, circuito = '', saida_prevista = null,
               expressa = false, pronto_em = now(), atualizado_em = now()
         where id = v_viagem.id returning * into v_viagem;
    else
        insert into public.viagens (empresa_id, vaga, carrinho, estado, fila, recolher, retirada, criado_por, pronto_em)
        values (p_empresa, p_vaga, v_car.id, 'pronto', '[]'::jsonb, v_ps, true, auth.uid(), now()) returning * into v_viagem;
    end if;
    update public.vagas set viagem = v_viagem.id, estado = 'pronto', vazias = 0 where empresa_id = p_empresa and id = p_vaga;
    return jsonb_build_object('ok', true, 'viagem', to_jsonb(v_viagem));
end $$;

-- Os pedidos da viagem: pegar, um por posto (entregas e depois os que só recolhem), devolver
create or replace function public.criar_pedidos_viagem(p_empresa uuid, p_sessao text, p_viagem bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.viagens%rowtype;
    v_postos text[] := '{}';
    v_ids bigint[] := '{}';
    v_id bigint;
    v_ant text := null;
    v_urg boolean;
    v_prio smallint;
    x jsonb;
    i integer := 0;
begin
    if not public.pode(p_empresa, 'despachar') then raise exception 'Sem permissão para despachar.'; end if;
    if not public.e_lider_despacho(p_empresa, p_sessao) then raise exception 'Outra aba está despachando.'; end if;
    select * into v from public.viagens where empresa_id = p_empresa and id = p_viagem for update;
    if v.id is null then raise exception 'Viagem não encontrada.'; end if;
    if v.estado <> 'pronto' then return jsonb_build_object('criado', false, 'motivo', 'a viagem não está pronta'); end if;
    if cardinality(v.pedidos) > 0 then return jsonb_build_object('criado', false, 'motivo', 'os pedidos já foram criados', 'pedidos', to_jsonb(v.pedidos)); end if;
    for x in select * from jsonb_array_elements(v.fila) loop
        if (x ->> 'posto') is distinct from v_ant then v_postos := array_append(v_postos, x ->> 'posto'); end if;
        v_ant := x ->> 'posto';
    end loop;
    v_postos := v_postos || coalesce(v.recolher, '{}');
    if cardinality(v_postos) = 0 then return jsonb_build_object('criado', false, 'motivo', 'a viagem não tem parada'); end if;
    v_urg := v.expressa or exists (select 1 from public.reposicoes r where r.viagem = v.id and (r.urgente or r.parada));
    v_prio := case when v_urg then 3 else 2 end;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_em, criado_por, criado_por_nome, origem, referencia)
    values (p_empresa, 'VG' || v.id || '-0', null, v_prio, v_urg, case when v_urg then now() end, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id) returning id into v_id;
    v_ids := array_append(v_ids, v_id);
    foreach v_ant in array v_postos loop
        i := i + 1;
        insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_em, criado_por, criado_por_nome, origem, referencia, vinculo)
        values (p_empresa, 'VG' || v.id || '-' || i, v_ant, v_prio, v_urg, case when v_urg then now() end, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id, v_ids[1]) returning id into v_id;
        v_ids := array_append(v_ids, v_id);
    end loop;
    insert into public.pedidos (empresa_id, missao, posto, prioridade, urgente, urgente_em, criado_por, criado_por_nome, origem, referencia, vinculo)
    values (p_empresa, 'VG' || v.id || '-' || (i + 1), null, v_prio, v_urg, case when v_urg then now() end, auth.uid(), 'Viagem ' || v.id, 'viagem', 'viagem ' || v.id, v_ids[1]) returning id into v_id;
    v_ids := array_append(v_ids, v_id);
    update public.viagens set pedidos = v_ids, atualizado_em = now() where id = v.id;
    return jsonb_build_object('criado', true, 'pedidos', (select jsonb_agg(to_jsonb(p) order by p.id) from public.pedidos p where p.id = any (v_ids)));
end $$;

-- Avança a viagem. 0.42: cada encosto zera o relógio do posto; na volta, as vazias dos
-- postos com retirada viram "chegaram as vazias" no almoxarifado.
create or replace function public.avancar_viagem(p_empresa uuid, p_viagem bigint, p_passo integer, p_agv text default null, p_motivo text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.viagens%rowtype;
    r public.reposicoes%rowtype;
    v_postos text[] := '{}';
    v_ant text := null;
    v_p text;
    v_t text;
    v_fluxo text;
    x jsonb;
begin
    if not (public.pode(p_empresa, 'despachar') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Sem permissão.'; end if;
    select * into v from public.viagens where empresa_id = p_empresa and id = p_viagem for update;
    if v.id is null then raise exception 'Viagem não encontrada.'; end if;
    for x in select * from jsonb_array_elements(v.fila) loop
        if (x ->> 'posto') is distinct from v_ant then v_postos := array_append(v_postos, x ->> 'posto'); end if;
        v_ant := x ->> 'posto';
    end loop;
    v_postos := v_postos || coalesce(v.recolher, '{}');
    if p_passo = 0 then
        if v.estado = 'pronto' then
            update public.viagens set estado = 'na_rua', saiu_em = now(), agv = coalesce(p_agv, agv), atualizado_em = now() where id = v.id;
            update public.vagas set estado = 'na_rua' where empresa_id = p_empresa and id = v.vaga;
            update public.reposicoes set estado = 'na_rua', atualizado_em = now() where viagem = v.id and estado = 'no_carrinho';
        end if;
    elsif p_passo > 0 and p_passo <= cardinality(v_postos) then
        v_p := v_postos[p_passo];
        update public.viagens
           set entregues = least(jsonb_array_length(fila), (select count(*) from jsonb_array_elements(fila) y
                                   where array_position(v_postos, y ->> 'posto') <= p_passo)),
               vazias = least(8, vazias + 1), estado = case when estado = 'pronto' then 'na_rua' else estado end,
               encostos = encostos || jsonb_build_object(v_p, now()), atualizado_em = now()
         where id = v.id;
        update public.reposicoes set estado = 'entregue', entregue_em = now(), atualizado_em = now(),
               parada_fim = case when parada and parada_fim is null then now() else parada_fim end
         where viagem = v.id and posto = v_p and estado in ('no_carrinho', 'na_rua');
        insert into public.retiradas_postos (empresa_id, posto, ultima, viagem) values (p_empresa, v_p, now(), v.id)
        on conflict (empresa_id, posto) do update set ultima = excluded.ultima, viagem = excluded.viagem;
    elsif p_passo = -1 then
        if v.estado not in ('concluida', 'cancelada') then
            update public.viagens set estado = 'concluida', concluida_em = now(), atualizado_em = now() where id = v.id;
            -- as vazias de cada posto com retirada: o almoxarifado vê e monta o que as caixas pedem
            for v_p, v_t in select key, value from jsonb_each_text(v.encostos) loop
                if public.retirada_min(p_empresa, v_p) > 0 then
                    select * into r from public.reposicoes
                     where empresa_id = p_empresa and posto = v_p and estado = 'aberto' and modo = 'reposicao' order by criado_em limit 1 for update;
                    if r.id is not null then
                        update public.reposicoes set vazias_em = least(coalesce(vazias_em, v_t::timestamptz), v_t::timestamptz), atualizado_em = now() where id = r.id;
                    else
                        select f ->> 'id' into v_fluxo from public.postos p, jsonb_array_elements(p.fluxos) f
                         where p.empresa_id = p_empresa and p.id = v_p and f ->> 'modo' = 'reposicao' limit 1;
                        insert into public.reposicoes (empresa_id, posto, origem, bandejas, itens, criado_por_nome, modo, fluxo, vazias_em)
                        values (p_empresa, v_p, 'vazias', 1, '[]'::jsonb, 'Retirada das vazias', 'reposicao', coalesce(v_fluxo, ''), v_t::timestamptz);
                    end if;
                end if;
            end loop;
        end if;
        update public.vagas set estado = 'vazias', viagem = null, carrinho = v.carrinho, vazias = least(8, greatest(1, v.vazias))
         where empresa_id = p_empresa and id = v.vaga;
    elsif p_passo = -2 then
        update public.viagens set motivo = left(coalesce(p_motivo, ''), 200), atualizado_em = now() where id = v.id;
    end if;
    select * into v from public.viagens where id = p_viagem;
    return jsonb_build_object('ok', true, 'viagem', to_jsonb(v));
end $$;

-- Pede reposição (0.42: o pedido do tablet que junta numa "chegaram as vazias" passa a ser do tablet)
create or replace function public.pedir_reposicao(p_empresa uuid, p_posto text, p_bandejas integer default 1,
        p_itens jsonb default '[]'::jsonb, p_idem text default null, p_origem text default 'tablet',
        p_fluxo text default '', p_urgente boolean default false, p_pin text default null, p_em timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_papel text := public.meu_perfil_papel();
    v_posto public.postos%rowtype;
    v_fluxo jsonb;
    v_aberto public.reposicoes%rowtype;
    v_novo public.reposicoes%rowtype;
    v_itens jsonb := coalesce(p_itens, '[]'::jsonb);
    v_origem text := case when p_origem in ('tablet', 'programacao', 'almoxarifado') then p_origem else 'tablet' end;
    v_urgente boolean := coalesce(p_urgente, false);
    v_quem uuid;
    v_em timestamptz := public.hora_guardada(p_em);
begin
    if not (public.pode(p_empresa, 'pedir') or public.pode(p_empresa, 'almoxarifado')) then raise exception 'Seu perfil não permite pedir reposição.'; end if;
    if v_papel = 'posto' and not public.posto_e_meu(p_empresa, p_posto) then raise exception 'Este tablet não é deste posto.'; end if;
    select * into v_posto from public.postos where empresa_id = p_empresa and id = p_posto;
    if v_posto.id is null then raise exception 'O posto % não existe.', p_posto; end if;
    if not v_posto.ativo then raise exception 'O posto % está desativado.', p_posto; end if;
    select f into v_fluxo from jsonb_array_elements(v_posto.fluxos) f
     where f ->> 'modo' in ('reposicao', 'transferencia') and (coalesce(p_fluxo, '') = '' or f ->> 'id' = p_fluxo)
     order by (f ->> 'modo' = 'reposicao') desc limit 1;
    if v_fluxo is null then raise exception 'O posto % não tem fluxo de reposição nem de transferência.', p_posto; end if;
    if jsonb_typeof(v_itens) <> 'array' or jsonb_array_length(v_itens) > 40 then raise exception 'Itens inválidos.'; end if;
    if p_idem is not null then
        select * into v_novo from public.reposicoes where empresa_id = p_empresa and idem = p_idem;
        if v_novo.id is not null then return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo), 'repetido', true); end if;
    end if;
    if v_urgente then
        if not v_posto.permite_urgente then raise exception 'Este posto não aceita pedido urgente.'; end if;
        if not public.pode(p_empresa, 'urgente') then
            v_quem := public.conferir_pin(p_empresa, p_pin);
            if v_quem is null then return jsonb_build_object('erro', 'PIN não confere.'); end if;
        end if;
    end if;
    select * into v_aberto from public.reposicoes
     where empresa_id = p_empresa and posto = p_posto and estado = 'aberto' and modo = v_fluxo ->> 'modo' order by criado_em limit 1 for update;
    if v_urgente and not coalesce(v_aberto.urgente, false) then perform public.conferir_limite_urgente(p_empresa, p_posto); end if;
    if v_aberto.id is not null then
        if jsonb_array_length(v_aberto.itens || v_itens) > 40 then raise exception 'O pedido aberto deste posto já tem 40 itens.'; end if;
        update public.reposicoes
           set itens = (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(v_aberto.itens || v_itens) x),
               bandejas = greatest(v_aberto.bandejas, least(4, greatest(1, coalesce(p_bandejas, 1)))),
               origem = case when v_aberto.origem in ('programacao', 'vazias') then v_origem else v_aberto.origem end,
               urgente = v_aberto.urgente or v_urgente, atualizado_em = now()
         where id = v_aberto.id returning * into v_novo;
        return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo), 'juntou', true);
    end if;
    insert into public.reposicoes (empresa_id, posto, origem, bandejas, itens, idem, criado_por, criado_por_nome, modo, fluxo, urgente, criado_em)
    values (p_empresa, p_posto, v_origem, least(4, greatest(1, coalesce(p_bandejas, 1))), v_itens, p_idem, auth.uid(),
            case when v_papel = 'posto' then 'Posto ' || p_posto else public.nome_de_quem() end,
            v_fluxo ->> 'modo', coalesce(v_fluxo ->> 'id', ''), v_urgente, v_em)
    returning * into v_novo;
    return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v_novo));
end $$;

-- O supermercado diz o que montou na bandeja: os part numbers (os das vazias com "de": "vazia"
-- e a quantidade de caixas) e quantas bandejas.
create or replace function public.reposicao_montagem(p_empresa uuid, p_id bigint, p_itens jsonb, p_bandejas integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.reposicoes%rowtype;
    v_itens jsonb;
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Seu perfil não permite montar carrinhos.'; end if;
    select * into v from public.reposicoes where empresa_id = p_empresa and id = p_id for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if v.estado not in ('aberto', 'no_carrinho') then raise exception 'Este pedido já saiu.'; end if;
    if jsonb_typeof(coalesce(p_itens, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_itens, '[]'::jsonb)) > 40 then raise exception 'Itens inválidos.'; end if;
    if exists (select 1 from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) x where jsonb_typeof(x) <> 'object' or coalesce(btrim(x ->> 'pn'), '') = '') then
        raise exception 'Cada item precisa do part number.';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('pn', left(btrim(x ->> 'pn'), 30), 'cor', left(coalesce(x ->> 'cor', ''), 12), 'nome', left(coalesce(x ->> 'nome', ''), 60))
                              || case when x ->> 'de' = 'vazia' then jsonb_build_object('de', 'vazia', 'qtd',
                                      case when (x ->> 'qtd') ~ '^[0-9]{1,2}$' then least(20, greatest(1, (x ->> 'qtd')::integer)) else 1 end) else '{}'::jsonb end), '[]'::jsonb)
      into v_itens from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) x;
    update public.reposicoes set itens = v_itens, bandejas = least(4, greatest(1, coalesce(p_bandejas, v.bandejas))), atualizado_em = now()
     where id = p_id returning * into v;
    return jsonb_build_object('ok', true, 'reposicao', to_jsonb(v));
end $$;

-- "Nenhuma vazia veio deste posto": tira a marca das vazias (o cartão só de vazias é cancelado)
create or replace function public.reposicao_sem_vazias(p_empresa uuid, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.reposicoes%rowtype;
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Sem permissão.'; end if;
    select * into v from public.reposicoes where empresa_id = p_empresa and id = p_id for update;
    if v.id is null then raise exception 'Pedido não encontrado.'; end if;
    if v.estado not in ('aberto', 'no_carrinho') then raise exception 'Este pedido já saiu.'; end if;
    if v.origem = 'vazias' and not exists (select 1 from jsonb_array_elements(v.itens) x where coalesce(x ->> 'de', '') <> 'vazia') then
        update public.reposicoes set estado = 'cancelado', viagem = null, motivo = 'nenhuma vazia veio deste posto', atualizado_em = now() where id = p_id;
    else
        update public.reposicoes set vazias_em = null,
               itens = (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(v.itens) x where coalesce(x ->> 'de', '') <> 'vazia'),
               atualizado_em = now()
         where id = p_id;
    end if;
    return jsonb_build_object('ok', true);
end $$;

-- Junta um pedido novo na bandeja do mesmo posto que já está no carrinho (ou aberta)
create or replace function public.juntar_reposicao(p_empresa uuid, p_de bigint, p_para bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    a public.reposicoes%rowtype;
    b public.reposicoes%rowtype;
begin
    if not public.pode(p_empresa, 'almoxarifado') then raise exception 'Sem permissão.'; end if;
    if p_de = p_para then raise exception 'É o mesmo pedido.'; end if;
    perform 1 from public.reposicoes where empresa_id = p_empresa and id in (p_de, p_para) order by id for update;
    select * into a from public.reposicoes where empresa_id = p_empresa and id = p_de;
    select * into b from public.reposicoes where empresa_id = p_empresa and id = p_para;
    if a.id is null or b.id is null then raise exception 'Pedido não encontrado.'; end if;
    if a.posto <> b.posto or a.modo <> b.modo then raise exception 'Só pedidos do mesmo posto.'; end if;
    if a.estado <> 'aberto' then raise exception 'O pedido % já foi para um carrinho.', a.id; end if;
    if b.estado not in ('aberto', 'no_carrinho') then raise exception 'O pedido % já saiu.', b.id; end if;
    if jsonb_array_length(a.itens || b.itens) > 40 then raise exception 'Itens demais para uma bandeja só (máximo 40).'; end if;
    update public.reposicoes
       set itens = (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(b.itens || a.itens) x),
           urgente = b.urgente or a.urgente, primeira = b.primeira or a.primeira,
           parada = b.parada or a.parada, parada_em = coalesce(b.parada_em, a.parada_em),
           parada_por_nome = case when b.parada then b.parada_por_nome else a.parada_por_nome end,
           vazias_em = least(b.vazias_em, a.vazias_em),
           origem = case when b.origem in ('programacao', 'vazias') then a.origem else b.origem end,
           atualizado_em = now()
     where id = b.id returning * into b;
    update public.reposicoes set estado = 'cancelado', motivo = 'juntou no pedido ' || b.id, atualizado_em = now() where id = a.id;
    return jsonb_build_object('ok', true, 'reposicao', to_jsonb(b));
end $$;

revoke all on function public.retirada_min(uuid, text), public.posto_em_viagem(uuid, text, bigint),
    public.montar_viagem(uuid, text, text, text, timestamptz, jsonb, boolean, boolean, text[]), public.montar_retirada(uuid, text, text[]),
    public.reposicao_montagem(uuid, bigint, jsonb, integer), public.reposicao_sem_vazias(uuid, bigint), public.juntar_reposicao(uuid, bigint, bigint)
    from public, anon;
grant execute on function public.retirada_min(uuid, text), public.posto_em_viagem(uuid, text, bigint),
    public.montar_viagem(uuid, text, text, text, timestamptz, jsonb, boolean, boolean, text[]), public.montar_retirada(uuid, text, text[]),
    public.reposicao_montagem(uuid, bigint, jsonb, integer), public.reposicao_sem_vazias(uuid, bigint), public.juntar_reposicao(uuid, bigint, bigint)
    to authenticated;

notify pgrst, 'reload schema';
