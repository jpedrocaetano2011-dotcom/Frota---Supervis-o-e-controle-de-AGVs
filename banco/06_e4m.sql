-- ============================================================
-- ECITON · SÓ DA E4M (rodar SÓ no Supabase da E4M, depois do 01_esquema.sql)
-- ============================================================
-- Estudos de frota de prospects (0.22), links do cliente, diário de
-- viagens, a Tabela da E4M (preços, planos, condições) e as propostas
-- comerciais (0.23). Até a 0.35 isto ficava no 01_esquema.sql; saiu de lá
-- para o banco do servidor do cliente (on-prem) não ter nada disso.
-- Rodar de novo não apaga nada (as tabelas já existentes ficam com os dados).
-- NUNCA rode no Supabase de um cliente.

-- ============================================================
-- 0.22: ESTUDOS DE FROTA PARA PROSPECTS (só o fornecedor)
-- ============================================================
-- Um prospect é um cliente em negociação: ainda não é empresa no Eciton.
-- O estudo dele (pesquisa, planta, fluxos, cenários, resultado) fica aqui.
-- O cliente entra só por links com prazo (questionário, diário de viagens,
-- relatório), conferidos por estas funções; nada é aberto para anon direto.
-- Fechou a venda: converter_prospect cria a empresa com a planta e as missões.
create table if not exists public.prospects (
    id             uuid primary key default gen_random_uuid(),
    nome           text not null check (length(btrim(nome)) between 2 and 80),
    setor          text not null default '' check (length(setor) <= 60),
    cidade         text not null default '' check (length(cidade) <= 60),
    contato        jsonb not null default '{}'::jsonb check (jsonb_typeof(contato) = 'object' and length(contato::text) <= 2000),
    etapa          text not null default 'pesquisa' check (etapa in ('pesquisa', 'estudo', 'proposta', 'fechado', 'perdido')),
    notas          text not null default '' check (length(notas) <= 4000),
    respostas      jsonb not null default '{}'::jsonb check (jsonb_typeof(respostas) = 'object' and length(respostas::text) <= 2500000),
    planta         jsonb check (planta is null or (jsonb_typeof(planta) = 'object' and length(planta::text) <= 3000000)),
    estudo         jsonb not null default '{}'::jsonb check (jsonb_typeof(estudo) = 'object' and length(estudo::text) <= 600000),
    resultado      jsonb check (resultado is null or (jsonb_typeof(resultado) = 'object' and length(resultado::text) <= 1500000)),
    rev            integer not null default 1,
    empresa_id     uuid references public.empresas (id) on delete set null,
    criado_por     uuid references auth.users (id) on delete set null,
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now(),
    respondido_em  timestamptz
);
create index if not exists prospects_atualizado on public.prospects (atualizado_em desc);

create table if not exists public.prospect_links (
    codigo      text primary key check (codigo ~ '^[A-Za-z0-9]{20,64}$'),
    prospect_id uuid not null references public.prospects (id) on delete cascade,
    tipo        text not null check (tipo in ('pesquisa', 'diario', 'relatorio')),
    criado_em   timestamptz not null default now(),
    expira_em   timestamptz not null,
    cancelado   boolean not null default false,
    usos        integer not null default 0,
    ultimo_uso  timestamptz
);
create index if not exists prospect_links_prospect on public.prospect_links (prospect_id);

create table if not exists public.prospect_viagens (
    id          bigserial primary key,
    prospect_id uuid not null references public.prospects (id) on delete cascade,
    de          text not null check (length(de) between 1 and 40),
    para        text not null check (length(para) between 1 and 40),
    saiu_em     timestamptz not null,
    chegou_em   timestamptz not null check (chegou_em >= saiu_em and chegou_em - saiu_em < interval '4 hours'),
    carga       text not null default '' check (length(carga) <= 60),
    quem        text not null default '' check (length(quem) <= 40),
    criado_em   timestamptz not null default now()
);
create index if not exists prospect_viagens_prospect on public.prospect_viagens (prospect_id, saiu_em);

-- a tabela de preços (exemplo até a E4M ter a dela): uma linha só
create table if not exists public.tabela_precos (
    id            integer primary key default 1 check (id = 1),
    dados         jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 50000),
    atualizado_em timestamptz not null default now(),
    atualizado_por uuid references auth.users (id) on delete set null
);

alter table public.prospects enable row level security;
alter table public.prospect_links enable row level security;
alter table public.prospect_viagens enable row level security;
alter table public.tabela_precos enable row level security;
drop policy if exists fornecedor on public.prospects;
create policy fornecedor on public.prospects for select to authenticated using (public.e_fornecedor());
drop policy if exists fornecedor on public.prospect_links;
create policy fornecedor on public.prospect_links for select to authenticated using (public.e_fornecedor());
drop policy if exists fornecedor on public.prospect_viagens;
create policy fornecedor on public.prospect_viagens for select to authenticated using (public.e_fornecedor());
drop policy if exists fornecedor on public.tabela_precos;
create policy fornecedor on public.tabela_precos for select to authenticated using (public.e_fornecedor());
revoke all on public.prospects, public.prospect_links, public.prospect_viagens, public.tabela_precos from anon;
revoke insert, update, delete on public.prospects, public.prospect_links, public.prospect_viagens, public.tabela_precos from authenticated;
grant select on public.prospects, public.prospect_links, public.prospect_viagens, public.tabela_precos to authenticated;

-- cria (p_id nulo) ou atualiza os campos mandados; p_rev evita gravar por cima de outra aba
create or replace function public.salvar_prospect(p_id uuid, p_campos jsonb, p_rev integer default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.prospects%rowtype;
    k text;
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor faz estudos de prospects.'; end if;
    if jsonb_typeof(p_campos) is distinct from 'object' then raise exception 'Dados inválidos.'; end if;
    for k in select jsonb_object_keys(p_campos) loop
        if k not in ('nome', 'setor', 'cidade', 'contato', 'etapa', 'notas', 'respostas', 'planta', 'estudo', 'resultado') then
            raise exception 'Campo desconhecido: %', k;
        end if;
    end loop;
    if p_id is null then
        insert into public.prospects (nome, setor, cidade, contato, etapa, notas, respostas, planta, estudo, resultado, criado_por)
        values (btrim(coalesce(p_campos ->> 'nome', '')), coalesce(p_campos ->> 'setor', ''), coalesce(p_campos ->> 'cidade', ''),
                coalesce(p_campos -> 'contato', '{}'), coalesce(p_campos ->> 'etapa', 'pesquisa'), coalesce(p_campos ->> 'notas', ''),
                coalesce(p_campos -> 'respostas', '{}'), p_campos -> 'planta', coalesce(p_campos -> 'estudo', '{}'), p_campos -> 'resultado', auth.uid())
        returning * into v;
    else
        select * into v from public.prospects where id = p_id for update;
        if v.id is null then raise exception 'Prospect não encontrado.'; end if;
        if p_rev is not null and p_rev <> v.rev then
            raise exception 'O estudo foi alterado em outra aba (versão %). Recarregue.', v.rev using hint = 'conflito';
        end if;
        update public.prospects set
            nome = case when p_campos ? 'nome' then btrim(p_campos ->> 'nome') else nome end,
            setor = case when p_campos ? 'setor' then coalesce(p_campos ->> 'setor', '') else setor end,
            cidade = case when p_campos ? 'cidade' then coalesce(p_campos ->> 'cidade', '') else cidade end,
            contato = case when p_campos ? 'contato' then coalesce(p_campos -> 'contato', '{}') else contato end,
            etapa = case when p_campos ? 'etapa' then p_campos ->> 'etapa' else etapa end,
            notas = case when p_campos ? 'notas' then coalesce(p_campos ->> 'notas', '') else notas end,
            respostas = case when p_campos ? 'respostas' then coalesce(p_campos -> 'respostas', '{}') else respostas end,
            planta = case when p_campos ? 'planta' then nullif(p_campos -> 'planta', 'null'::jsonb) else planta end,
            estudo = case when p_campos ? 'estudo' then coalesce(p_campos -> 'estudo', '{}') else estudo end,
            resultado = case when p_campos ? 'resultado' then nullif(p_campos -> 'resultado', 'null'::jsonb) else resultado end,
            rev = rev + 1, atualizado_em = now()
        where id = p_id returning * into v;
    end if;
    return jsonb_build_object('id', v.id, 'rev', v.rev, 'atualizado_em', v.atualizado_em);
exception
    when check_violation then raise exception 'Dados do prospect inválidos (nome de 2 a 80 letras, tamanho dos dados).';
end $$;

create or replace function public.apagar_prospect(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor apaga prospects.'; end if;
    delete from public.prospects where id = p_id;
end $$;

create or replace function public.criar_link_prospect(p_id uuid, p_tipo text, p_dias integer) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
    v public.prospect_links%rowtype;
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor cria links de estudo.'; end if;
    if not exists (select 1 from public.prospects where id = p_id) then raise exception 'Prospect não encontrado.'; end if;
    if p_tipo not in ('pesquisa', 'diario', 'relatorio') then raise exception 'Tipo de link inválido.'; end if;
    if coalesce(p_dias, 0) not between 1 and 90 then raise exception 'O link vale de 1 a 90 dias.'; end if;
    insert into public.prospect_links (codigo, prospect_id, tipo, expira_em)
    values (replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), p_id, p_tipo, now() + make_interval(days => p_dias))
    returning * into v;
    return to_jsonb(v);
end $$;

create or replace function public.cancelar_link_prospect(p_codigo text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor cancela links de estudo.'; end if;
    update public.prospect_links set cancelado = true where codigo = p_codigo;
end $$;

-- confere o link (por dentro das funções públicas)
create or replace function public.link_prospect_valido(p_codigo text, p_tipo text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.prospect_links%rowtype;
begin
    if coalesce(p_codigo, '') !~ '^[A-Za-z0-9]{20,64}$' then raise exception 'Link inválido.'; end if;
    select * into v from public.prospect_links where codigo = p_codigo;
    if v.codigo is null or v.tipo <> p_tipo then raise exception 'Link inválido.'; end if;
    if v.cancelado then raise exception 'Este link foi cancelado. Peça um novo à E4M.'; end if;
    if v.expira_em < now() then raise exception 'Este link venceu. Peça um novo à E4M.'; end if;
    update public.prospect_links set usos = usos + 1, ultimo_uso = now() where codigo = p_codigo;
    return v.prospect_id;
end $$;

-- o cliente abre o questionário: o nome da empresa e o que já respondeu
create or replace function public.ler_pesquisa_prospect(p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid := public.link_prospect_valido(p_codigo, 'pesquisa');
    v public.prospects%rowtype;
begin
    select * into v from public.prospects where id = v_id;
    return jsonb_build_object('nome', v.nome, 'setor', v.setor, 'respostas', v.respostas, 'respondido_em', v.respondido_em,
        'expira_em', (select expira_em from public.prospect_links where codigo = p_codigo));
end $$;

-- o cliente grava (rascunho ou final); só a parte "cliente" das respostas
create or replace function public.salvar_pesquisa_prospect(p_codigo text, p_respostas jsonb, p_final boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid := public.link_prospect_valido(p_codigo, 'pesquisa');
begin
    if jsonb_typeof(p_respostas) is distinct from 'object' then raise exception 'Respostas inválidas.'; end if;
    if length(p_respostas::text) > 2400000 then raise exception 'Respostas grandes demais (o desenho da planta passa do limite: use um DXF mais simples ou uma imagem).'; end if;
    update public.prospects
       set respostas = p_respostas, rev = rev + 1, atualizado_em = now(),
           respondido_em = case when p_final then now() else respondido_em end
     where id = v_id;
    return jsonb_build_object('ok', true, 'em', now());
end $$;

-- diário de viagens: os pontos do questionário e o registro de cada viagem
create or replace function public.ler_diario_prospect(p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid := public.link_prospect_valido(p_codigo, 'diario');
    v public.prospects%rowtype;
begin
    select * into v from public.prospects where id = v_id;
    -- só o nome e o id de cada ponto (o desenho da planta fica de fora)
    return jsonb_build_object('nome', v.nome, 'pontos', coalesce((
            select jsonb_agg(jsonb_build_object('id', p ->> 'id', 'nome', p ->> 'nome', 'tipo', coalesce(p ->> 'tipo', 'ambos')))
              from jsonb_array_elements(case
                   when jsonb_typeof(v.respostas -> 'pontos') = 'array' then v.respostas -> 'pontos'
                   when jsonb_typeof(v.respostas -> 'pontos' -> 'lista') = 'array' then v.respostas -> 'pontos' -> 'lista'
                   else '[]'::jsonb end) p
             where coalesce(p ->> 'id', '') <> ''), '[]'::jsonb),
        'hoje', (select count(*) from public.prospect_viagens where prospect_id = v_id and saiu_em::date = current_date));
end $$;

create or replace function public.registrar_viagem_prospect(p_codigo text, p_de text, p_para text, p_saiu timestamptz, p_chegou timestamptz, p_carga text, p_quem text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid := public.link_prospect_valido(p_codigo, 'diario');
begin
    if (select count(*) from public.prospect_viagens where prospect_id = v_id) >= 20000 then raise exception 'O diário já tem viagens demais.'; end if;
    if p_saiu < now() - interval '3 days' or p_chegou > now() + interval '10 minutes' then raise exception 'Horário fora do diário.'; end if;
    insert into public.prospect_viagens (prospect_id, de, para, saiu_em, chegou_em, carga, quem)
    values (v_id, left(btrim(p_de), 40), left(btrim(p_para), 40), p_saiu, p_chegou, left(coalesce(p_carga, ''), 60), left(coalesce(p_quem, ''), 40));
    return jsonb_build_object('ok', true);
exception
    when check_violation then raise exception 'Viagem inválida (de, para e horários).';
end $$;

-- o relatório pelo link: só o que vai no relatório
create or replace function public.ler_relatorio_prospect(p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid := public.link_prospect_valido(p_codigo, 'relatorio');
    v public.prospects%rowtype;
begin
    select * into v from public.prospects where id = v_id;
    if v.resultado is null then raise exception 'O relatório ainda não está pronto.'; end if;
    -- o cliente não vê o que é só da E4M: o equilíbrio de preço, a comparação dos planos, a tabela inteira
    return jsonb_build_object('nome', v.nome, 'setor', v.setor, 'cidade', v.cidade, 'resultado',
        ((v.resultado - 'planos') #- '{financeiro,equilibrio}')
        || jsonb_build_object('precos', jsonb_build_object('atta', v.resultado->'precos'->'atta', 'implantacaoPct', v.resultado->'precos'->'implantacaoPct',
            'manutencaoPct', v.resultado->'precos'->'manutencaoPct', 'locacaoPctMes', v.resultado->'precos'->'locacaoPctMes', 'locacaoMeses', v.resultado->'precos'->'locacaoMeses')));
end $$;

create or replace function public.salvar_tabela_precos(p_dados jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor muda a tabela de preços.'; end if;
    if jsonb_typeof(p_dados) is distinct from 'object' then raise exception 'Tabela inválida.'; end if;
    insert into public.tabela_precos (id, dados, atualizado_em, atualizado_por) values (1, p_dados, now(), auth.uid())
    on conflict (id) do update set dados = excluded.dados, atualizado_em = now(), atualizado_por = auth.uid();
    perform public.planos_da_tabela(p_dados -> 'planos');   -- 0.36: os planos da tabela são os da licença
end $$;

-- fechou a venda: a empresa nasce com a planta e as missões do estudo
create or replace function public.converter_prospect(p_id uuid, p_codigo text, p_email_admin text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.prospects%rowtype;
    v_empresa uuid;
    v_planta jsonb;
    m jsonb;
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor converte prospects.'; end if;
    select * into v from public.prospects where id = p_id for update;
    if v.id is null then raise exception 'Prospect não encontrado.'; end if;
    if v.empresa_id is not null then raise exception 'Este prospect já virou empresa.'; end if;
    v_empresa := public.criar_empresa(v.nome, p_codigo, p_email_admin);
    -- 0.36: a empresa já nasce no plano escolhido no estudo (sem escolha: o padrão, Gold)
    update public.empresas set plano = v.estudo -> 'opcoes' ->> 'plano'
     where id = v_empresa and exists (select 1 from public.planos where id = v.estudo -> 'opcoes' ->> 'plano');
    if v.planta is not null then
        v_planta := jsonb_set(v.planta, '{revisao}', '1'::jsonb);
        insert into public.plantas (empresa_id, rascunho, publicada, revisao) values (v_empresa, v_planta, v_planta, 1);
        insert into public.plantas_revisoes (empresa_id, revisao, planta, publicada_por) values (v_empresa, 1, v_planta, auth.uid());
    end if;
    for m in select * from jsonb_array_elements(coalesce(v.estudo -> 'missoes', '[]'::jsonb)) loop
        if coalesce(m ->> 'id', '') ~ '^[A-Za-z0-9_-]{1,16}$' then
            insert into public.missoes (empresa_id, id, nome, etapas) values (v_empresa, m ->> 'id', left(coalesce(m ->> 'nome', ''), 80), coalesce(m -> 'etapas', '[]'::jsonb))
            on conflict do nothing;
        end if;
    end loop;
    for m in select * from jsonb_array_elements(coalesce(v.estudo -> 'postos', '[]'::jsonb)) loop
        if coalesce(m ->> 'id', '') ~ '^[A-Za-z0-9_-]{1,16}$' and length(btrim(coalesce(m ->> 'nome', ''))) between 1 and 60 then
            insert into public.postos (empresa_id, id, nome, ponto, botoes) values (v_empresa, m ->> 'id', btrim(m ->> 'nome'), coalesce(m ->> 'ponto', ''),
                case when jsonb_typeof(m -> 'botoes') = 'array' and jsonb_array_length(m -> 'botoes') <= 6 then m -> 'botoes' else '[]'::jsonb end)
            on conflict do nothing;
        end if;
    end loop;
    update public.prospects set empresa_id = v_empresa, etapa = 'fechado', rev = rev + 1, atualizado_em = now() where id = p_id;
    return v_empresa;
end $$;

revoke all on function public.salvar_prospect(uuid, jsonb, integer), public.apagar_prospect(uuid), public.criar_link_prospect(uuid, text, integer),
    public.cancelar_link_prospect(text), public.link_prospect_valido(text, text), public.ler_pesquisa_prospect(text),
    public.salvar_pesquisa_prospect(text, jsonb, boolean), public.ler_diario_prospect(text),
    public.registrar_viagem_prospect(text, text, text, timestamptz, timestamptz, text, text), public.ler_relatorio_prospect(text),
    public.salvar_tabela_precos(jsonb), public.converter_prospect(uuid, text, text) from public, anon;
grant execute on function public.salvar_prospect(uuid, jsonb, integer), public.apagar_prospect(uuid), public.criar_link_prospect(uuid, text, integer),
    public.cancelar_link_prospect(text), public.salvar_tabela_precos(jsonb), public.converter_prospect(uuid, text, text) to authenticated;
-- as do link: quem abre o link não tem conta
grant execute on function public.ler_pesquisa_prospect(text), public.salvar_pesquisa_prospect(text, jsonb, boolean), public.ler_diario_prospect(text),
    public.registrar_viagem_prospect(text, text, text, timestamptz, timestamptz, text, text), public.ler_relatorio_prospect(text) to anon, authenticated;

-- ============================================================
-- 0.23: PROPOSTA COMERCIAL
-- A proposta é uma foto: o que foi emitido não muda quando a tabela
-- muda. Mudou? Nova revisão do mesmo número (P-2026-001 rev. B);
-- a anterior fica "substituída". O cliente abre pelo link (tipo
-- proposta, de uma revisão) e pode aceitar: nome, cargo, e-mail, data.
-- ============================================================
create table if not exists public.propostas_numeracao (
    ano     integer primary key,
    ultimo  integer not null default 0
);
create table if not exists public.propostas (
    id           uuid primary key default gen_random_uuid(),
    prospect_id  uuid not null references public.prospects (id) on delete cascade,
    numero       text not null check (numero ~ '^P-[0-9]{4}-[0-9]{3,5}$'),
    revisao      integer not null default 1 check (revisao between 1 and 26),
    dados        jsonb not null check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 400000),
    status       text not null default 'emitida' check (status in ('emitida', 'aceita', 'substituida', 'cancelada')),
    valida_ate   date not null,
    emitida_em   timestamptz not null default now(),
    emitida_por  uuid references auth.users (id) on delete set null,
    aceite       jsonb check (aceite is null or (jsonb_typeof(aceite) = 'object' and length(aceite::text) <= 2000)),
    aceita_em    timestamptz,
    unique (numero, revisao)
);
create index if not exists propostas_prospect on public.propostas (prospect_id, emitida_em desc);
alter table public.propostas enable row level security;
alter table public.propostas_numeracao enable row level security;
drop policy if exists fornecedor on public.propostas;
create policy fornecedor on public.propostas for select to authenticated using (public.e_fornecedor());
revoke all on public.propostas, public.propostas_numeracao from anon;
revoke insert, update, delete on public.propostas, public.propostas_numeracao from authenticated;
grant select on public.propostas to authenticated;

-- o link do cliente aponta para uma revisão da proposta
alter table public.prospect_links add column if not exists proposta_id uuid references public.propostas (id) on delete cascade;
do $$
declare c text;
begin
    for c in select conname from pg_constraint where conrelid = 'public.prospect_links'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%tipo%' loop
        execute format('alter table public.prospect_links drop constraint %I', c);
    end loop;
    alter table public.prospect_links add constraint prospect_links_tipo_check check (tipo in ('pesquisa', 'diario', 'relatorio', 'proposta'));
end $$;

-- emite a proposta (p_numero vazio = número novo; com número = nova revisão dele)
create or replace function public.emitir_proposta(p_prospect uuid, p_dados jsonb, p_numero text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v public.propostas%rowtype;
    v_ano integer := extract(year from now() at time zone 'America/Sao_Paulo')::integer;
    v_seq integer;
    v_rev integer := 1;
    v_numero text := nullif(btrim(coalesce(p_numero, '')), '');
    v_dias integer := least(180, greatest(1, coalesce((p_dados ->> 'validadeDias')::integer, 30)));
begin
    if not public.e_fornecedor() then raise exception 'Só a E4M emite propostas.'; end if;
    if not exists (select 1 from public.prospects where id = p_prospect) then raise exception 'Prospect não encontrado.'; end if;
    if jsonb_typeof(p_dados) is distinct from 'object' then raise exception 'Proposta inválida.'; end if;
    if v_numero is null then
        insert into public.propostas_numeracao (ano, ultimo) values (v_ano, 1)
        on conflict (ano) do update set ultimo = public.propostas_numeracao.ultimo + 1
        returning ultimo into v_seq;
        v_numero := 'P-' || v_ano || '-' || lpad(v_seq::text, 3, '0');
    else
        if not exists (select 1 from public.propostas where numero = v_numero and prospect_id = p_prospect) then raise exception 'Essa proposta não é deste prospect.'; end if;
        if exists (select 1 from public.propostas where numero = v_numero and status = 'aceita') then raise exception 'Essa proposta já foi aceita: emita uma proposta nova.'; end if;
        select coalesce(max(revisao), 0) + 1 into v_rev from public.propostas where numero = v_numero;
        if v_rev > 26 then raise exception 'Revisões demais nesta proposta.'; end if;
        update public.propostas set status = 'substituida' where numero = v_numero and status = 'emitida';
    end if;
    insert into public.propostas (prospect_id, numero, revisao, dados, valida_ate, emitida_por)
    values (p_prospect, v_numero, v_rev,
            p_dados || jsonb_build_object('numero', v_numero, 'revisao', v_rev, 'emitidaEm', now(), 'validaAte', (now() at time zone 'America/Sao_Paulo')::date + v_dias),
            (now() at time zone 'America/Sao_Paulo')::date + v_dias, auth.uid())
    returning * into v;
    update public.prospects set etapa = case when etapa in ('pesquisa', 'estudo') then 'proposta' else etapa end, atualizado_em = now(), rev = rev + 1 where id = p_prospect;
    return to_jsonb(v);
exception
    when check_violation then raise exception 'Proposta inválida (tamanho dos dados).';
end $$;

create or replace function public.cancelar_proposta(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só a E4M cancela propostas.'; end if;
    if exists (select 1 from public.propostas where id = p_id and status = 'aceita') then raise exception 'A proposta já foi aceita.'; end if;
    update public.propostas set status = 'cancelada' where id = p_id;
    update public.prospect_links set cancelado = true where proposta_id = p_id;
end $$;

create or replace function public.criar_link_proposta(p_proposta uuid, p_dias integer) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
    v public.prospect_links%rowtype;
    p public.propostas%rowtype;
begin
    if not public.e_fornecedor() then raise exception 'Só o fornecedor cria links de estudo.'; end if;
    select * into p from public.propostas where id = p_proposta;
    if p.id is null then raise exception 'Proposta não encontrada.'; end if;
    if p.status not in ('emitida', 'aceita') then raise exception 'Esta revisão foi substituída ou cancelada.'; end if;
    if coalesce(p_dias, 0) not between 1 and 90 then raise exception 'O link vale de 1 a 90 dias.'; end if;
    insert into public.prospect_links (codigo, prospect_id, tipo, expira_em, proposta_id)
    values (replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), p.prospect_id, 'proposta', now() + make_interval(days => p_dias), p.id)
    returning * into v;
    return to_jsonb(v);
end $$;

-- o cliente abre a proposta pelo link
create or replace function public.ler_proposta_prospect(p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid := public.link_prospect_valido(p_codigo, 'proposta');
    p public.propostas%rowtype;
    v_nova boolean;
begin
    select pr.* into p from public.propostas pr join public.prospect_links l on l.proposta_id = pr.id where l.codigo = p_codigo;
    if p.id is null or p.prospect_id <> v_id then raise exception 'Link inválido.'; end if;
    if p.status = 'cancelada' then raise exception 'Esta proposta foi cancelada. Fale com a E4M.'; end if;
    v_nova := exists (select 1 from public.propostas where numero = p.numero and revisao > p.revisao and status <> 'cancelada');
    return jsonb_build_object('dados', p.dados, 'status', p.status, 'numero', p.numero, 'revisao', p.revisao, 'validaAte', p.valida_ate,
        'vencida', p.valida_ate < (now() at time zone 'America/Sao_Paulo')::date, 'temRevisaoNova', v_nova,
        'aceite', case when p.aceite is null then null else jsonb_build_object('nome', p.aceite ->> 'nome', 'cargo', p.aceite ->> 'cargo', 'em', p.aceita_em) end);
end $$;

-- o aviso por e-mail do aceite (opcional: pg_net e a chave do Resend no cofre; sem eles, só registra)
create or replace function public.avisar_aceite_proposta(p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
    p public.propostas%rowtype;
    chave text;
    v_para text;
begin
    select * into p from public.propostas where id = p_id;
    v_para := nullif(btrim(coalesce((select dados -> 'comercial' ->> 'avisoAceite' from public.tabela_precos where id = 1), '')), '');
    if v_para is null or v_para !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return; end if;
    select decrypted_secret into chave from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
    if chave is null then return; end if;
    perform net.http_post(
        url := 'https://api.resend.com/emails',
        headers := jsonb_build_object('Authorization', 'Bearer ' || chave, 'Content-Type', 'application/json'),
        body := jsonb_build_object('from', 'Eciton · E4M <onboarding@resend.dev>', 'to', jsonb_build_array(v_para),
            'subject', 'Proposta aceita: ' || p.numero || ' rev. ' || chr(64 + p.revisao) || ' (' || coalesce(p.dados -> 'cliente' ->> 'nome', '') || ')',
            'text', 'A proposta ' || p.numero || ' rev. ' || chr(64 + p.revisao) || ' foi aceita pelo link.' || E'\n\n' ||
                'Nome: ' || coalesce(p.aceite ->> 'nome', '') || E'\nCargo: ' || coalesce(p.aceite ->> 'cargo', '') || E'\nE-mail: ' || coalesce(p.aceite ->> 'email', '') ||
                E'\n\nVeja em E4M › Estudos de frota › ' || coalesce(p.dados -> 'cliente' ->> 'nome', '') || ' › Proposta.'));
exception when others then
    return;   -- o e-mail nunca atrapalha o aceite
end $$;

create or replace function public.aceitar_proposta(p_codigo text, p_nome text, p_cargo text, p_email text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_id uuid := public.link_prospect_valido(p_codigo, 'proposta');
    p public.propostas%rowtype;
begin
    select pr.* into p from public.propostas pr join public.prospect_links l on l.proposta_id = pr.id where l.codigo = p_codigo for update of pr;
    if p.id is null or p.prospect_id <> v_id then raise exception 'Link inválido.'; end if;
    if p.status = 'aceita' then raise exception 'Esta proposta já foi aceita.'; end if;
    if p.status <> 'emitida' then raise exception 'Esta revisão não vale mais: peça a revisão nova à E4M.'; end if;
    if p.valida_ate < (now() at time zone 'America/Sao_Paulo')::date then raise exception 'A validade desta proposta venceu. Peça uma revisão à E4M.'; end if;
    if length(btrim(coalesce(p_nome, ''))) not between 3 and 80 then raise exception 'Escreva o seu nome completo.'; end if;
    if length(btrim(coalesce(p_cargo, ''))) not between 2 and 80 then raise exception 'Escreva o seu cargo.'; end if;
    if coalesce(p_email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 120 then raise exception 'E-mail inválido.'; end if;
    update public.propostas set status = 'aceita', aceita_em = now(),
        aceite = jsonb_build_object('nome', btrim(p_nome), 'cargo', btrim(p_cargo), 'email', lower(btrim(p_email)), 'revisao', p.revisao, 'numero', p.numero)
    where id = p.id returning * into p;
    update public.prospects set atualizado_em = now(), rev = rev + 1 where id = p.prospect_id;
    perform public.avisar_aceite_proposta(p.id);
    return jsonb_build_object('status', p.status, 'em', p.aceita_em, 'nome', p.aceite ->> 'nome');
end $$;

revoke all on function public.emitir_proposta(uuid, jsonb, text), public.cancelar_proposta(uuid), public.criar_link_proposta(uuid, integer),
    public.ler_proposta_prospect(text), public.avisar_aceite_proposta(uuid), public.aceitar_proposta(text, text, text, text) from public, anon;
grant execute on function public.emitir_proposta(uuid, jsonb, text), public.cancelar_proposta(uuid), public.criar_link_proposta(uuid, integer) to authenticated;
grant execute on function public.ler_proposta_prospect(text), public.aceitar_proposta(text, text, text, text) to anon, authenticated;


-- ============================================================
-- 0.36: A TABELA DA E4M E OS PLANOS SÃO UMA COISA SÓ
-- ============================================================
-- Os planos da Tabela da E4M (Silver, Gold, Platinum) são as linhas da tabela
-- planos: o mesmo preço vale no estudo, na proposta, na licença e no site de
-- vendas. Salvar a Tabela da E4M grava nome, o que inclui, preços, a Mira e
-- se o preço aparece no site. Funções e limites de cada plano ficam na tabela
-- planos (os mesmos da planilha comercial).
create or replace function public.planos_da_tabela(p_planos jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare x jsonb;
begin
    for x in select * from jsonb_array_elements(coalesce(p_planos, '[]'::jsonb)) loop
        update public.planos set
            nome = coalesce(nullif(btrim(x ->> 'nome'), ''), nome),
            descricao = coalesce(x ->> 'inclui', descricao),
            preco_mensal = case when x ? 'fixoMes' then nullif(x ->> 'fixoMes', '')::numeric else preco_mensal end,
            preco_por_agv = case when x ? 'porAttaMes' then nullif(x ->> 'porAttaMes', '')::numeric else preco_por_agv end,
            preco_mira_pro = case when x ? 'miraProMes' then nullif(x ->> 'miraProMes', '')::numeric else preco_mira_pro end,
            preco_publico = coalesce((x ->> 'noSite')::boolean, preco_publico),
            funcoes = case x ->> 'mira'
                when 'nao' then funcoes || '{"mira":"nao","mira_pro":"nao"}'::jsonb
                when 'mira' then funcoes || '{"mira":"sim","mira_pro":"adicional"}'::jsonb
                when 'pro' then funcoes || '{"mira":"sim","mira_pro":"sim"}'::jsonb
                else funcoes end
         where id = x ->> 'id';
    end loop;
end $$;
revoke all on function public.planos_da_tabela(jsonb) from public, anon, authenticated;

-- (salvar_tabela_precos, lá em cima, chama planos_da_tabela)

-- Uma vez: a tabela que a E4M já tinha salvo passa os preços para os planos
-- (só os planos com o mesmo id e ainda sem preço; o site continua sem mostrar)
do $$
declare v jsonb;
begin
    select dados -> 'planos' into v from public.tabela_precos where id = 1;
    if v is not null and not exists (select 1 from public.planos where preco_mensal is not null or preco_por_agv is not null) then
        perform public.planos_da_tabela((select jsonb_agg(x - 'noSite' - 'nome' - 'inclui' - 'mira') from jsonb_array_elements(v) x));
    end if;
end $$;

-- ============================================================
-- 0.39: AVISO DE ESTUDO RESPONDIDO (e-mail + número no menu Estudos)
-- ============================================================
-- Quando o cliente envia o questionário pelo link, entra um aviso na fila.
-- A cada minuto, se o pg_cron, o pg_net e a chave do Resend (vault
-- 'resend_api_key', a mesma dos alertas) existirem, sai um e-mail para os
-- endereços de Estudos › Avisos. Sem isso, o aviso fica só no menu.
alter table public.prospects add column if not exists resposta_vista_em timestamptz;

create table if not exists public.e4m_avisos (
    id              integer primary key default 1 check (id = 1),
    emails          text[] not null default '{}' check (cardinality(emails) <= 10),
    resposta_estudo boolean not null default true,
    atualizado_em   timestamptz not null default now()
);
insert into public.e4m_avisos (id) values (1) on conflict (id) do nothing;

create table if not exists public.prospect_avisos (
    id          bigserial primary key,
    prospect_id uuid not null references public.prospects (id) on delete cascade,
    nome        text not null default '',
    criado_em   timestamptz not null default now(),
    enviado_em  timestamptz
);
alter table public.e4m_avisos enable row level security;
alter table public.prospect_avisos enable row level security;
drop policy if exists fornecedor on public.e4m_avisos;
create policy fornecedor on public.e4m_avisos for select to authenticated using (public.e_fornecedor());
revoke all on public.e4m_avisos, public.prospect_avisos from anon;
revoke insert, update, delete on public.e4m_avisos from authenticated;
revoke all on public.prospect_avisos from authenticated;

create or replace function public.aviso_resposta_prospect() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if new.respondido_em is not null and new.respondido_em is distinct from old.respondido_em then
        insert into public.prospect_avisos (prospect_id, nome) values (new.id, new.nome);
    end if;
    return new;
end $$;
drop trigger if exists aviso_resposta on public.prospects;
create trigger aviso_resposta after update of respondido_em on public.prospects for each row execute function public.aviso_resposta_prospect();

-- a E4M abriu o estudo: some do número do menu
create or replace function public.marcar_resposta_vista(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só a E4M.'; end if;
    update public.prospects set resposta_vista_em = now() where id = p_id;
end $$;

create or replace function public.salvar_avisos_e4m(p_emails text[], p_resposta_estudo boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só a E4M.'; end if;
    if exists (select 1 from unnest(coalesce(p_emails, '{}')) e where e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then raise exception 'E-mail inválido.'; end if;
    update public.e4m_avisos set emails = coalesce(p_emails, '{}'), resposta_estudo = coalesce(p_resposta_estudo, true), atualizado_em = now() where id = 1;
end $$;
revoke all on function public.marcar_resposta_vista(uuid), public.salvar_avisos_e4m(text[], boolean) from public, anon;
grant execute on function public.marcar_resposta_vista(uuid), public.salvar_avisos_e4m(text[], boolean) to authenticated;

-- manda os avisos pendentes (o pg_cron chama a cada minuto)
create or replace function public.enviar_avisos_e4m() returns integer
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
    REMETENTE constant text := 'Eciton · E4M <onboarding@resend.dev>';
    chave text;
    cfg public.e4m_avisos%rowtype;
    v_lista text;
    v_ids bigint[];
begin
    select * into cfg from public.e4m_avisos where id = 1;
    if cfg.id is null or not cfg.resposta_estudo or cardinality(cfg.emails) = 0 then
        update public.prospect_avisos set enviado_em = now() where enviado_em is null;
        return 0;
    end if;
    begin
        select decrypted_secret into chave from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
    exception when others then chave := null;
    end;
    if chave is null then return 0; end if;
    select string_agg('• ' || nome || ' (enviou às ' || to_char(criado_em at time zone 'America/Sao_Paulo', 'HH24:MI') || ')', E'\n' order by criado_em), array_agg(id)
      into v_lista, v_ids from public.prospect_avisos where enviado_em is null;
    if v_ids is null then return 0; end if;
    begin
        perform net.http_post(
            url := 'https://api.resend.com/emails',
            headers := jsonb_build_object('Authorization', 'Bearer ' || chave, 'Content-Type', 'application/json'),
            body := jsonb_build_object('from', REMETENTE, 'to', to_jsonb(cfg.emails),
                'subject', 'Estudo de frota respondido · ' || cardinality(v_ids) || ' novo(s)',
                'text', 'O cliente enviou o questionário do estudo de frota:' || E'\n\n' || v_lista || E'\n\n' ||
                        'Abra o Eciton › Estudos para ver as respostas.'));
        update public.prospect_avisos set enviado_em = now() where id = any (v_ids);
        return cardinality(v_ids);
    exception when others then
        return 0;
    end;
end $$;
revoke execute on function public.enviar_avisos_e4m() from public, anon, authenticated;

-- agenda (só se o pg_cron estiver ligado; sem ele, o aviso fica só no menu)
do $$
begin
    perform cron.unschedule(jobid) from cron.job where jobname = 'e4m-avisos';
    perform cron.schedule('e4m-avisos', '* * * * *', 'select public.enviar_avisos_e4m();');
exception when others then
    raise notice 'pg_cron não está ligado: o aviso de estudo respondido fica só no menu.';
end $$;

notify pgrst, 'reload schema';
