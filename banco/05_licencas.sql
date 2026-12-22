-- ============================================================
-- ECITON · CENTRAL DE LICENÇAS DA E4M (0.35)
-- ============================================================
-- Só na NUVEM DA E4M (o projeto Supabase da E4M). Nunca no servidor de um
-- cliente: o pacote on-prem não leva este arquivo.
--
-- Clientes, contratos (plano + quantos Atta + até quando está pago),
-- instalações (cada servidor de cliente, com a chave dela) e o histórico.
-- A Edge Function "licenca" lê daqui e assina o crachá; o painel do
-- fornecedor (Eciton › E4M › Licenças) mexe aqui pelas funções lic_*.
--
-- ANTES de rodar este arquivo: o 01_esquema.sql (0.35 ou mais nova).
-- ============================================================

create table if not exists public.lic_clientes (
    id                uuid primary key default gen_random_uuid(),
    nome              text not null check (length(btrim(nome)) between 2 and 120),
    cnpj              text not null default '',
    contato_nome      text not null default '',
    contato_email     text not null default '',
    contato_telefone  text not null default '',
    cidade            text not null default '',
    obs               text not null default '',
    criado_em         timestamptz not null default now()
);

create table if not exists public.lic_contratos (
    id             uuid primary key default gen_random_uuid(),
    cliente_id     uuid not null references public.lic_clientes (id) on delete cascade,
    empresa_id     uuid references public.empresas (id) on delete set null,   -- cliente na nuvem da E4M (sem servidor próprio)
    plano          text not null references public.planos (id),
    adicionais     jsonb not null default '{}'::jsonb,                          -- {"mira_pro": true}
    atta           integer not null default 1 check (atta between 0 and 1000),
    inicio         date not null default (now() at time zone 'America/Sao_Paulo')::date,
    pago_ate       date not null,                                              -- fim do período pago (o calendário do contrato)
    carencia_dias  integer not null default 5 check (carencia_dias between 0 and 30),
    status         text not null default 'ativo' check (status in ('ativo', 'suspenso', 'cancelado')),
    valor_mensal   numeric(12, 2),                                             -- null = o preço do plano
    obs            text not null default '',
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now()
);
create index if not exists lic_contratos_cliente on public.lic_contratos (cliente_id);
create unique index if not exists lic_contratos_empresa on public.lic_contratos (empresa_id) where empresa_id is not null and status <> 'cancelado';

create table if not exists public.lic_instalacoes (
    id               uuid primary key default gen_random_uuid(),
    contrato_id      uuid not null references public.lic_contratos (id) on delete cascade,
    nome             text not null default 'Servidor',
    chave_prefixo    text not null,
    chave_hash       text not null,          -- sha256 da chave (a chave só aparece uma vez, na criação)
    canal            text not null default replace(gen_random_uuid()::text, '-', ''),   -- o "canal aberto" (tempo real)
    ativa            boolean not null default true,
    criada_em        timestamptz not null default now(),
    ultimo_contato   timestamptz,
    ultimo_token_em  timestamptz,
    versao           text not null default '',
    diagnostico      jsonb not null default '{}'::jsonb,
    pedido           text check (pedido in ('conferir', 'diagnostico'))   -- o que a E4M pediu (vai na próxima conversa)
);
create index if not exists lic_instalacoes_contrato on public.lic_instalacoes (contrato_id);

create table if not exists public.lic_eventos (
    id              bigint generated always as identity primary key,
    contrato_id     uuid references public.lic_contratos (id) on delete cascade,
    instalacao_id   uuid references public.lic_instalacoes (id) on delete set null,
    em              timestamptz not null default now(),
    tipo            text not null,
    detalhe         jsonb not null default '{}'::jsonb,
    por_nome        text not null default ''
);
create index if not exists lic_eventos_contrato on public.lic_eventos (contrato_id, em desc);

alter table public.lic_clientes enable row level security;
alter table public.lic_contratos enable row level security;
alter table public.lic_instalacoes enable row level security;
alter table public.lic_eventos enable row level security;
-- só a E4M (fornecedor) vê; mudanças só pelas funções abaixo
drop policy if exists "lic: fornecedor" on public.lic_clientes;
create policy "lic: fornecedor" on public.lic_clientes for select to authenticated using (public.e_fornecedor());
drop policy if exists "lic: fornecedor" on public.lic_contratos;
create policy "lic: fornecedor" on public.lic_contratos for select to authenticated using (public.e_fornecedor());
drop policy if exists "lic: fornecedor" on public.lic_instalacoes;
create policy "lic: fornecedor" on public.lic_instalacoes for select to authenticated using (public.e_fornecedor());
drop policy if exists "lic: fornecedor" on public.lic_eventos;
create policy "lic: fornecedor" on public.lic_eventos for select to authenticated using (public.e_fornecedor());
revoke insert, update, delete on public.lic_clientes, public.lic_contratos, public.lic_instalacoes, public.lic_eventos from anon, authenticated;

create or replace function public.lic_quem() returns text
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce(nullif(nome, ''), email) from public.perfis where usuario_id = auth.uid()
$$;

create or replace function public.lic_exigir_fornecedor() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not public.e_fornecedor() then raise exception 'Só a E4M mexe nas licenças.'; end if;
end $$;

create or replace function public.lic_log(p_contrato uuid, p_tipo text, p_detalhe jsonb default '{}'::jsonb, p_instalacao uuid default null) returns void
language sql security definer set search_path = public, pg_temp as $$
    insert into public.lic_eventos (contrato_id, instalacao_id, tipo, detalhe, por_nome) values (p_contrato, p_instalacao, p_tipo, coalesce(p_detalhe, '{}'::jsonb), coalesce(public.lic_quem(), 'E4M'))
$$;

-- Valor mensal: o combinado no contrato ou o preço do plano (fixo + por Atta)
create or replace function public.lic_valor_mensal(p_contrato public.lic_contratos) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce(p_contrato.valor_mensal,
        case when pl.preco_mensal is null and pl.preco_por_agv is null then null
             else coalesce(pl.preco_mensal, 0) + coalesce(pl.preco_por_agv, 0) * p_contrato.atta
                  + case when coalesce((p_contrato.adicionais ->> 'mira_pro')::boolean, false) and coalesce(pl.funcoes ->> 'mira_pro', '') = 'adicional'
                         then coalesce(pl.preco_mira_pro, 0) else 0 end end)
      from public.planos pl where pl.id = p_contrato.plano
$$;

-- ---------- o painel ----------
create or replace function public.lic_painel() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
    perform public.lic_exigir_fornecedor();
    return jsonb_build_object(
        'hoje', v_hoje,
        'planos', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'preco_mensal', preco_mensal, 'preco_por_agv', preco_por_agv,
                     'preco_mira_pro', preco_mira_pro, 'limites', limites, 'mira_pro', funcoes ->> 'mira_pro') order by ordem) from public.planos), '[]'::jsonb),
        'empresas', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'codigo', e.codigo) order by e.nome) from public.empresas e), '[]'::jsonb),
        'clientes', coalesce((select jsonb_agg(to_jsonb(cl) order by cl.nome) from public.lic_clientes cl), '[]'::jsonb),
        'contratos', coalesce((select jsonb_agg(jsonb_build_object(
            'id', c.id, 'cliente_id', c.cliente_id, 'cliente', cl.nome, 'empresa_id', c.empresa_id,
            'empresa', (select e.nome from public.empresas e where e.id = c.empresa_id),
            'plano', c.plano, 'plano_nome', pl.nome, 'adicionais', c.adicionais, 'atta', c.atta,
            'inicio', c.inicio, 'pago_ate', c.pago_ate, 'carencia_dias', c.carencia_dias, 'status', c.status, 'obs', c.obs,
            'valor_mensal', c.valor_mensal, 'valor_calculado', public.lic_valor_mensal(c),
            'situacao', case when c.status = 'cancelado' then 'cancelado' else public.licenca_situacao(c.pago_ate, c.carencia_dias, c.status <> 'ativo', v_hoje) end,
            'dias_para_vencer', c.pago_ate - v_hoje,
            'atta_em_uso', coalesce((select count(*) from public.agvs a where a.empresa_id = c.empresa_id),
                                    (select max((i.diagnostico ->> 'atta_cadastrados')::integer) from public.lic_instalacoes i where i.contrato_id = c.id and i.ativa)),
            'instalacoes', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'nome', i.nome, 'prefixo', i.chave_prefixo, 'canal', i.canal, 'ativa', i.ativa,
                'criada_em', i.criada_em, 'ultimo_contato', i.ultimo_contato, 'ultimo_token_em', i.ultimo_token_em, 'versao', i.versao,
                'diagnostico', i.diagnostico, 'pedido', i.pedido,
                -- 0.36: a Mira do servidor no mês (perguntas e tokens que passaram pela central)
                'mira_mes', (select jsonb_object_agg(u.modo, jsonb_build_object('n', u.n, 'entrada', u.tokens_entrada, 'saida', u.tokens_saida))
                               from public.lic_mira_uso u where u.instalacao_id = i.id and u.mes = date_trunc('month', now() at time zone 'America/Sao_Paulo')::date)
                ) order by i.criada_em) from public.lic_instalacoes i where i.contrato_id = c.id), '[]'::jsonb)
        ) order by c.pago_ate) from public.lic_contratos c join public.lic_clientes cl on cl.id = c.cliente_id join public.planos pl on pl.id = c.plano), '[]'::jsonb)
    );
end $$;

create or replace function public.lic_eventos_do_contrato(p_contrato uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    perform public.lic_exigir_fornecedor();
    return coalesce((select jsonb_agg(jsonb_build_object('em', ev.em, 'tipo', ev.tipo, 'detalhe', ev.detalhe, 'por', ev.por_nome,
        'instalacao', (select i.nome from public.lic_instalacoes i where i.id = ev.instalacao_id)) order by ev.em desc)
        from (select * from public.lic_eventos where contrato_id = p_contrato order by em desc limit 200) ev), '[]'::jsonb);
end $$;

create or replace function public.lic_salvar_cliente(p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
    perform public.lic_exigir_fornecedor();
    if length(btrim(coalesce(p ->> 'nome', ''))) < 2 then raise exception 'Dê um nome ao cliente.'; end if;
    if v_id is null then
        insert into public.lic_clientes (nome, cnpj, contato_nome, contato_email, contato_telefone, cidade, obs)
        values (btrim(p ->> 'nome'), coalesce(p ->> 'cnpj', ''), coalesce(p ->> 'contato_nome', ''), coalesce(p ->> 'contato_email', ''),
                coalesce(p ->> 'contato_telefone', ''), coalesce(p ->> 'cidade', ''), coalesce(p ->> 'obs', '')) returning id into v_id;
    else
        update public.lic_clientes set nome = btrim(p ->> 'nome'), cnpj = coalesce(p ->> 'cnpj', ''), contato_nome = coalesce(p ->> 'contato_nome', ''),
            contato_email = coalesce(p ->> 'contato_email', ''), contato_telefone = coalesce(p ->> 'contato_telefone', ''),
            cidade = coalesce(p ->> 'cidade', ''), obs = coalesce(p ->> 'obs', '') where id = v_id;
        if not found then raise exception 'Cliente não existe.'; end if;
    end if;
    return v_id;
end $$;

create or replace function public.lic_salvar_contrato(p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_antes public.lic_contratos%rowtype;
begin
    perform public.lic_exigir_fornecedor();
    if not exists (select 1 from public.planos where id = p ->> 'plano') then raise exception 'Escolha um plano.'; end if;
    if coalesce((p ->> 'atta')::integer, -1) < 0 then raise exception 'Quantos Atta o contrato cobre?'; end if;
    if nullif(p ->> 'pago_ate', '') is null then raise exception 'Até quando está pago?'; end if;
    if v_id is null then
        insert into public.lic_contratos (cliente_id, empresa_id, plano, adicionais, atta, inicio, pago_ate, carencia_dias, valor_mensal, obs)
        values ((p ->> 'cliente_id')::uuid, nullif(p ->> 'empresa_id', '')::uuid, p ->> 'plano', coalesce(p -> 'adicionais', '{}'::jsonb), (p ->> 'atta')::integer,
                coalesce(nullif(p ->> 'inicio', '')::date, (now() at time zone 'America/Sao_Paulo')::date), (p ->> 'pago_ate')::date,
                coalesce((p ->> 'carencia_dias')::integer, 5), nullif(p ->> 'valor_mensal', '')::numeric, coalesce(p ->> 'obs', ''))
        returning id into v_id;
        perform public.lic_log(v_id, 'contrato_criado', jsonb_build_object('plano', p ->> 'plano', 'atta', (p ->> 'atta')::integer, 'pago_ate', p ->> 'pago_ate'));
    else
        select * into v_antes from public.lic_contratos where id = v_id;
        if not found then raise exception 'Contrato não existe.'; end if;
        update public.lic_contratos set empresa_id = nullif(p ->> 'empresa_id', '')::uuid, plano = p ->> 'plano', adicionais = coalesce(p -> 'adicionais', '{}'::jsonb),
            atta = (p ->> 'atta')::integer, inicio = coalesce(nullif(p ->> 'inicio', '')::date, inicio), pago_ate = (p ->> 'pago_ate')::date,
            carencia_dias = coalesce((p ->> 'carencia_dias')::integer, carencia_dias), valor_mensal = nullif(p ->> 'valor_mensal', '')::numeric,
            obs = coalesce(p ->> 'obs', ''), atualizado_em = now() where id = v_id;
        perform public.lic_log(v_id, 'contrato_alterado', jsonb_build_object(
            'antes', jsonb_build_object('plano', v_antes.plano, 'atta', v_antes.atta, 'pago_ate', v_antes.pago_ate, 'carencia_dias', v_antes.carencia_dias),
            'depois', jsonb_build_object('plano', p ->> 'plano', 'atta', (p ->> 'atta')::integer, 'pago_ate', p ->> 'pago_ate', 'carencia_dias', (p ->> 'carencia_dias')::integer)));
    end if;
    -- 0.36: cliente na nuvem da E4M: o plano do contrato vale na empresa (a Mira, a Mira Pro e o resto)
    update public.empresas e set plano = c.plano, adicionais = c.adicionais
      from public.lic_contratos c where c.id = v_id and c.empresa_id = e.id and c.status <> 'cancelado';
    return v_id;
end $$;

-- Pagamento recebido: o período pago anda N meses NO CALENDÁRIO DO CONTRATO
-- (pagou atrasado? o vencimento seguinte é o de sempre, não "hoje + 1 mês")
create or replace function public.lic_registrar_pagamento(p_contrato uuid, p_meses integer default 1, p_obs text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_c public.lic_contratos%rowtype; v_novo date; v_meses integer; v_idade interval;
begin
    perform public.lic_exigir_fornecedor();
    if coalesce(p_meses, 0) not between 1 and 24 then raise exception 'De 1 a 24 meses.'; end if;
    select * into v_c from public.lic_contratos where id = p_contrato for update;
    if not found then raise exception 'Contrato não existe.'; end if;
    -- conta os meses a partir do início do contrato (31/01 › 28/02 › 31/03, sem escorregar para o dia 28)
    v_idade := age(v_c.pago_ate + 1, v_c.inicio);
    v_meses := greatest(0, (extract(year from v_idade) * 12 + extract(month from v_idade))::integer);
    v_novo := (v_c.inicio + make_interval(months => v_meses + p_meses))::date - 1;
    if v_novo <= v_c.pago_ate then v_novo := (v_c.pago_ate + make_interval(months => p_meses))::date; end if;
    update public.lic_contratos set pago_ate = v_novo, atualizado_em = now() where id = p_contrato;
    perform public.lic_log(p_contrato, 'pagamento', jsonb_build_object('meses', p_meses, 'de', v_c.pago_ate, 'ate', v_novo, 'obs', coalesce(p_obs, '')));
    -- o servidor do cliente busca o crachá novo na próxima conversa (ou na hora, pelo canal)
    update public.lic_instalacoes set pedido = 'conferir' where contrato_id = p_contrato and ativa;
    return jsonb_build_object('pago_ate', v_novo);
end $$;

create or replace function public.lic_mudar_status(p_contrato uuid, p_status text, p_motivo text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_antes text;
begin
    perform public.lic_exigir_fornecedor();
    if p_status not in ('ativo', 'suspenso', 'cancelado') then raise exception 'Status inválido.'; end if;
    select status into v_antes from public.lic_contratos where id = p_contrato for update;
    if not found then raise exception 'Contrato não existe.'; end if;
    update public.lic_contratos set status = p_status, atualizado_em = now() where id = p_contrato;
    perform public.lic_log(p_contrato, case p_status when 'ativo' then 'reativado' when 'suspenso' then 'suspenso' else 'cancelado' end,
        jsonb_build_object('antes', v_antes, 'motivo', coalesce(p_motivo, '')));
    update public.lic_instalacoes set pedido = 'conferir' where contrato_id = p_contrato and ativa;
    return jsonb_build_object('status', p_status);
end $$;

-- "Reativar / conferir agora": marca a instalação; o painel também avisa pelo canal aberto
create or replace function public.lic_pedir(p_instalacao uuid, p_pedido text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_contrato uuid;
begin
    perform public.lic_exigir_fornecedor();
    if p_pedido not in ('conferir', 'diagnostico') then raise exception 'Pedido inválido.'; end if;
    update public.lic_instalacoes set pedido = p_pedido where id = p_instalacao returning contrato_id into v_contrato;
    if not found then raise exception 'Instalação não existe.'; end if;
    perform public.lic_log(v_contrato, case p_pedido when 'conferir' then 'pedido_conferir' else 'pedido_diagnostico' end, '{}'::jsonb, p_instalacao);
end $$;

-- Nova instalação (um servidor de cliente): a chave aparece UMA vez
create or replace function public.lic_nova_instalacao(p_contrato uuid, p_nome text default 'Servidor') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_chave text := 'ecl_' || public.chave_aleatoria(); v_id uuid;
begin
    perform public.lic_exigir_fornecedor();
    if not exists (select 1 from public.lic_contratos where id = p_contrato) then raise exception 'Contrato não existe.'; end if;
    insert into public.lic_instalacoes (contrato_id, nome, chave_prefixo, chave_hash)
    values (p_contrato, coalesce(nullif(btrim(p_nome), ''), 'Servidor'), left(v_chave, 10), encode(sha256(convert_to(v_chave, 'UTF8')), 'hex'))
    returning id into v_id;
    perform public.lic_log(p_contrato, 'instalacao_criada', jsonb_build_object('nome', p_nome), v_id);
    return jsonb_build_object('id', v_id, 'chave', v_chave);
end $$;

create or replace function public.lic_desativar_instalacao(p_instalacao uuid, p_ativa boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_contrato uuid;
begin
    perform public.lic_exigir_fornecedor();
    update public.lic_instalacoes set ativa = p_ativa where id = p_instalacao returning contrato_id into v_contrato;
    if not found then raise exception 'Instalação não existe.'; end if;
    perform public.lic_log(v_contrato, case when p_ativa then 'instalacao_ligada' else 'instalacao_desligada' end, '{}'::jsonb, p_instalacao);
end $$;

-- ---------- o que a Edge Function "licenca" usa (só com a chave de serviço) ----------
-- Confere a chave da instalação e devolve os dados do crachá; registra o contato.
create or replace function public.lic_renovacao(p_instalacao uuid, p_chave text, p_versao text default '', p_diagnostico jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_i public.lic_instalacoes%rowtype; v_c public.lic_contratos%rowtype; v_cl text; v_pedido text;
begin
    select * into v_i from public.lic_instalacoes where id = p_instalacao for update;
    if not found or v_i.chave_hash <> encode(sha256(convert_to(coalesce(p_chave, ''), 'UTF8')), 'hex') then
        return jsonb_build_object('ok', false, 'status', 401, 'erro', 'Instalação ou chave inválida.');
    end if;
    if not v_i.ativa then return jsonb_build_object('ok', false, 'status', 403, 'erro', 'Esta instalação foi desligada pela E4M.'); end if;
    select * into v_c from public.lic_contratos where id = v_i.contrato_id;
    select nome into v_cl from public.lic_clientes where id = v_c.cliente_id;
    v_pedido := v_i.pedido;
    update public.lic_instalacoes set ultimo_contato = now(), ultimo_token_em = now(), versao = left(coalesce(p_versao, ''), 40),
        diagnostico = case when p_diagnostico is null then diagnostico else p_diagnostico || jsonb_build_object('recebido_em', now()) end,
        pedido = null where id = p_instalacao;
    return jsonb_build_object('ok', true, 'pedido', v_pedido, 'canal', v_i.canal, 'dados', jsonb_build_object(
        'v', 1, 'inst', v_i.id, 'contrato', v_c.id, 'cliente', v_cl, 'plano', v_c.plano, 'adicionais', v_c.adicionais, 'atta', v_c.atta,
        'pago_ate', v_c.pago_ate, 'carencia_dias', v_c.carencia_dias, 'valido_ate', v_c.pago_ate + v_c.carencia_dias,
        'suspenso', v_c.status <> 'ativo', 'emitido_em', now()));
end $$;

-- Código de ativação (fábrica sem internet): os dados do crachá para o fornecedor assinar
create or replace function public.lic_dados_codigo(p_instalacao uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_i public.lic_instalacoes%rowtype; v_c public.lic_contratos%rowtype; v_cl text;
begin
    perform public.lic_exigir_fornecedor();
    select * into v_i from public.lic_instalacoes where id = p_instalacao;
    if not found then raise exception 'Instalação não existe.'; end if;
    select * into v_c from public.lic_contratos where id = v_i.contrato_id;
    select nome into v_cl from public.lic_clientes where id = v_c.cliente_id;
    perform public.lic_log(v_c.id, 'codigo_emitido', jsonb_build_object('pago_ate', v_c.pago_ate), v_i.id);
    return jsonb_build_object('v', 1, 'inst', v_i.id, 'contrato', v_c.id, 'cliente', v_cl, 'plano', v_c.plano, 'adicionais', v_c.adicionais, 'atta', v_c.atta,
        'pago_ate', v_c.pago_ate, 'carencia_dias', v_c.carencia_dias, 'valido_ate', v_c.pago_ate + v_c.carencia_dias,
        'suspenso', v_c.status <> 'ativo', 'emitido_em', now(), 'origem', 'codigo');
end $$;

revoke execute on function public.lic_renovacao(uuid, text, text, jsonb), public.lic_log(uuid, text, jsonb, uuid), public.lic_valor_mensal(public.lic_contratos) from public, anon, authenticated;
revoke execute on function public.lic_painel(), public.lic_eventos_do_contrato(uuid), public.lic_salvar_cliente(jsonb), public.lic_salvar_contrato(jsonb),
    public.lic_registrar_pagamento(uuid, integer, text), public.lic_mudar_status(uuid, text, text), public.lic_pedir(uuid, text),
    public.lic_nova_instalacao(uuid, text), public.lic_desativar_instalacao(uuid, boolean), public.lic_dados_codigo(uuid) from public, anon;
grant execute on function public.lic_painel(), public.lic_eventos_do_contrato(uuid), public.lic_salvar_cliente(jsonb), public.lic_salvar_contrato(jsonb),
    public.lic_registrar_pagamento(uuid, integer, text), public.lic_mudar_status(uuid, text, text), public.lic_pedir(uuid, text),
    public.lic_nova_instalacao(uuid, text), public.lic_desativar_instalacao(uuid, boolean), public.lic_dados_codigo(uuid) to authenticated;

-- ============================================================
-- 0.36: A MIRA DO SERVIDOR DO CLIENTE PASSA PELA CENTRAL
-- ============================================================
-- A chave da Anthropic fica só na E4M. A função mira do servidor do cliente
-- confere o login, o papel e os limites por pessoa no banco de lá, e pede a
-- resposta à central (função licenca, acao "mira") com a chave da instalação.
-- Aqui conferimos: instalação ativa, contrato não restrito, a Mira (ou a Mira
-- Pro) no plano, e o teto do mês da instalação (o limite da empresa do plano).
create table if not exists public.lic_mira_uso (
    instalacao_id uuid not null references public.lic_instalacoes (id) on delete cascade,
    mes           date not null,
    modo          text not null check (modo in ('mira', 'pro')),
    n             integer not null default 0,
    tokens_entrada bigint not null default 0,
    tokens_saida  bigint not null default 0,
    primary key (instalacao_id, mes, modo)
);
alter table public.lic_mira_uso enable row level security;
drop policy if exists "lic: fornecedor" on public.lic_mira_uso;
create policy "lic: fornecedor" on public.lic_mira_uso for select to authenticated using (public.e_fornecedor());
revoke all on public.lic_mira_uso from anon;
revoke insert, update, delete on public.lic_mira_uso from authenticated;

create or replace function public.lic_mira_reservar(p_instalacao uuid, p_chave text, p_modo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_i public.lic_instalacoes%rowtype; v_c public.lic_contratos%rowtype; v_pl public.planos%rowtype;
        v_func text := case when p_modo = 'pro' then 'mira_pro' else 'mira' end; v_tem text; v_teto integer; v_n integer;
        v_mes date := date_trunc('month', now() at time zone 'America/Sao_Paulo')::date;
begin
    if p_modo not in ('mira', 'pro') then return jsonb_build_object('ok', false, 'status', 400, 'erro', 'Modo inválido.'); end if;
    select * into v_i from public.lic_instalacoes where id = p_instalacao;
    if not found or v_i.chave_hash <> encode(sha256(convert_to(coalesce(p_chave, ''), 'UTF8')), 'hex') then
        return jsonb_build_object('ok', false, 'status', 401, 'erro', 'A Mira não reconheceu este servidor (instalação ou chave inválida). Fale com a E4M.');
    end if;
    if not v_i.ativa then return jsonb_build_object('ok', false, 'status', 403, 'erro', 'Este servidor foi desligado pela E4M.'); end if;
    select * into v_c from public.lic_contratos where id = v_i.contrato_id;
    if v_c.status = 'cancelado' or public.licenca_situacao(v_c.pago_ate, v_c.carencia_dias, v_c.status <> 'ativo') = 'restrito' then
        return jsonb_build_object('ok', false, 'status', 402, 'erro', 'A licença do Eciton está vencida: a Mira volta quando a licença for renovada.');
    end if;
    select * into v_pl from public.planos where id = v_c.plano;
    v_tem := coalesce(v_pl.funcoes ->> v_func, 'nao');
    if not (v_tem = 'sim' or (v_tem = 'adicional' and coalesce((v_c.adicionais ->> v_func)::boolean, false))) then
        return jsonb_build_object('ok', false, 'status', 403, 'erro',
            case when p_modo = 'pro' then 'A Mira Pro não está contratada para a sua empresa. Fale com a E4M.' else 'A Mira não está no plano da sua empresa. Fale com a E4M.' end);
    end if;
    v_teto := coalesce((v_pl.limites ->> (case when p_modo = 'pro' then 'mira_pro_empresa_mes' else 'mira_empresa_mes' end))::integer, 0);
    insert into public.lic_mira_uso (instalacao_id, mes, modo, n) values (v_i.id, v_mes, p_modo, 1)
    on conflict (instalacao_id, mes, modo) do update set n = lic_mira_uso.n + 1
    returning n into v_n;
    if v_n > v_teto then
        update public.lic_mira_uso set n = n - 1 where instalacao_id = v_i.id and mes = v_mes and modo = p_modo;
        return jsonb_build_object('ok', false, 'status', 429, 'erro', format('A empresa chegou ao limite de %s perguntas no mês na %s.', v_teto, case when p_modo = 'pro' then 'Mira Pro' else 'Mira' end));
    end if;
    update public.lic_instalacoes set ultimo_contato = now() where id = v_i.id;
    return jsonb_build_object('ok', true, 'mes', v_mes, 'n', v_n, 'teto', v_teto);
end $$;

-- depois da resposta: os tokens usados (para a E4M ver o custo por cliente)
create or replace function public.lic_mira_registrar(p_instalacao uuid, p_modo text, p_entrada integer, p_saida integer) returns void
language sql security definer set search_path = public, pg_temp as $$
    update public.lic_mira_uso set tokens_entrada = tokens_entrada + greatest(0, coalesce(p_entrada, 0)), tokens_saida = tokens_saida + greatest(0, coalesce(p_saida, 0))
     where instalacao_id = p_instalacao and modo = p_modo and mes = date_trunc('month', now() at time zone 'America/Sao_Paulo')::date
$$;
revoke execute on function public.lic_mira_reservar(uuid, text, text), public.lic_mira_registrar(uuid, text, integer, integer) from public, anon, authenticated;

-- Os planos para o site de vendas (sem login): nome, o que inclui, limites e preço
create or replace function public.planos_publicos() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'descricao', descricao, 'funcoes', funcoes, 'limites', limites,
        -- 0.36: o preço só sai quando a E4M liberou (Tabela da E4M › "Mostrar o preço no site")
        'preco_mensal', case when preco_publico then preco_mensal end, 'preco_por_agv', case when preco_publico then preco_por_agv end,
        'preco_mira_pro', case when preco_publico then preco_mira_pro end) order by ordem), '[]'::jsonb)
      from public.planos
$$;
grant execute on function public.planos_publicos() to anon, authenticated;

-- o PostgREST relê as funções novas
notify pgrst, 'reload schema';
