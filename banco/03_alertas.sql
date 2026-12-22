-- ============================================================
-- FROTA AGV · ALERTAS POR E-MAIL (opcional, 0.14)
-- ============================================================
-- A cada minuto o banco confere a frota e manda um e-mail quando:
--   · um AGV fica em emergência ou falha por mais de 2 min
--   · um AGV fica sem sinal por mais de 3 min dentro do turno dele
--     (turno configurado em Frota › Rotina e berços)
--   · um pedido espera mais que o tempo escolhido (padrão 10 min)
--   · (0.23) bateria crítica, Atta que não carrega no carregador, bateria
--     quente ou para trocar (Frota › Baterias, com a lista de e-mails dela)
--   · nenhuma tela está despachando há 5 min, com AGV no turno ou
--     pedido na fila (o supervisório e os tablets fechados)
-- Um e-mail quando o problema aparece e outro quando ele se resolve.
-- AGVs em manutenção não geram alerta.
--
-- ANTES de rodar este arquivo (uma vez):
--  1. Rode antes o 01_esquema.sql (versão 0.14 ou mais nova).
--  2. Supabase › Database › Extensions: ligue pg_cron e pg_net.
--  3. Chave do Resend no cofre do banco. Se você já fez isso para o
--     formulário do site da E4M neste mesmo projeto, pule. Senão, no
--     resend.com crie uma API Key (Sending access) e rode só esta linha
--     aqui no SQL Editor, trocando re_XXXX pela chave:
--
--     select vault.create_secret('re_XXXX', 'resend_api_key');
--
--     A chave fica só no cofre do banco. Ela nunca vai para o site.
--  4. Rode este arquivo inteiro.
--  5. No site: Usuários › Alertas por e-mail (administrador): ligue e
--     coloque os e-mails.
--
-- Sem domínio próprio no Resend, o remetente é onboarding@resend.dev
-- e ele só entrega para o e-mail da conta do Resend. Com domínio
-- verificado, troque o REMETENTE abaixo e mande para quem quiser.
-- ============================================================

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create or replace function public.enviar_alertas_pendentes() returns integer
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
    REMETENTE constant text := 'Eciton · E4M <onboarding@resend.dev>';
    chave text;
    c record;
    v_abertos text;
    v_fechados text;
    v_ids_abertos bigint[];
    v_ids_fechados bigint[];
    v_assunto text;
    v_enviados integer := 0;
begin
    -- resolvido antes de avisar: nem avisa
    update public.alertas set avisado = true, avisado_fim = true where not avisado and resolvido_em is not null;

    select decrypted_secret into chave from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
    if chave is null then return 0; end if;

    -- 0.23: dois grupos por empresa: os alertas da frota (Usuários › Alertas por e-mail) e os de
    -- bateria (Frota › Baterias), cada um para a sua lista de e-mails
    for c in select ac.empresa_id, ac.emails, e.nome, false as bateria from public.alertas_config ac join public.empresas e on e.id = ac.empresa_id
              where ac.ativo and cardinality(ac.emails) > 0
             union all
             select b.empresa_id, array(select jsonb_array_elements_text(b.dados -> 'alertas' -> 'emails')), e.nome, true
               from public.bateria_config b join public.empresas e on e.id = b.empresa_id
              where coalesce((b.dados -> 'alertas' ->> 'ativo')::boolean, false) and jsonb_array_length(coalesce(b.dados -> 'alertas' -> 'emails', '[]')) > 0 loop
        select string_agg('• ' || titulo || coalesce(E'\n  ' || nullif(texto, ''), ''), E'\n' order by aberto_em), array_agg(id)
          into v_abertos, v_ids_abertos
          from public.alertas where empresa_id = c.empresa_id and not avisado and resolvido_em is null and (tipo like 'bateria_%') = c.bateria;
        select string_agg('• Resolvido: ' || titulo || ' (durou ' ||
                          greatest(1, round(extract(epoch from resolvido_em - aberto_em) / 60))::integer || ' min)', E'\n' order by resolvido_em),
               array_agg(id)
          into v_fechados, v_ids_fechados
          from public.alertas where empresa_id = c.empresa_id and avisado and not avisado_fim and resolvido_em is not null and (tipo like 'bateria_%') = c.bateria;
        if v_abertos is null and v_fechados is null then continue; end if;

        v_assunto := case
            when v_abertos is not null then (case when c.bateria then 'Bateria' else 'Alerta da frota' end) || ' · ' || c.nome || ' · ' || cardinality(v_ids_abertos) || ' novo(s)'
            else (case when c.bateria then 'Baterias normalizadas' else 'Frota normalizada' end) || ' · ' || c.nome end;
        begin
            perform net.http_post(
                url := 'https://api.resend.com/emails',
                headers := jsonb_build_object('Authorization', 'Bearer ' || chave, 'Content-Type', 'application/json'),
                body := jsonb_build_object(
                    'from', REMETENTE,
                    'to', to_jsonb(c.emails),
                    'subject', v_assunto,
                    'text', coalesce(v_abertos || E'\n\n', '') || coalesce(v_fechados || E'\n\n', '') ||
                            'Abra o supervisório para ver os detalhes.' || E'\n' ||
                            '(Você recebe um aviso quando o problema aparece e outro quando ele se resolve.)'
                )
            );
            update public.alertas set avisado = true where id = any (coalesce(v_ids_abertos, '{}'));
            update public.alertas set avisado_fim = true where id = any (coalesce(v_ids_fechados, '{}'));
            v_enviados := v_enviados + 1;
        exception when others then
            -- tenta de novo no próximo minuto
            null;
        end;
    end loop;
    return v_enviados;
end $$;

revoke execute on function public.enviar_alertas_pendentes() from public, anon, authenticated;

-- histórico antigo sai sozinho (90 dias de estados e eventos; 180 de alertas)
create or replace function public.limpar_historico_frota() returns void
language sql security definer set search_path = public, pg_temp as $$
    delete from public.estados_frota where em < now() - interval '90 days';
    delete from public.bateria_historico where em < now() - interval '180 days';   -- 0.23
    delete from public.eventos_frota where em < now() - interval '90 days';
    delete from public.trajetos_frota where em < now() - interval '30 days';   -- 0.37: o replay
    delete from public.alertas where aberto_em < now() - interval '180 days' and resolvido_em is not null;
    -- 0.26: quem fez o quê e a central de alarmes ficam um ano
    delete from public.acoes where em < now() - interval '365 days';
    delete from public.alarmes where inicio < now() - interval '365 days' and fim is not null;
$$;
revoke execute on function public.limpar_historico_frota() from public, anon, authenticated;

-- agenda (refaz se já existir)
do $$
begin
    perform cron.unschedule(jobid) from cron.job where jobname in ('frota-alertas', 'frota-limpeza');
    perform cron.schedule('frota-alertas', '* * * * *', 'select public.verificar_alertas(); select public.enviar_alertas_pendentes();');
    perform cron.schedule('frota-limpeza', '17 4 * * *', 'select public.limpar_historico_frota();');
end $$;
