-- ============================================================
-- ECITON · INTEGRAÇÃO COM MES/ERP — AVISOS (WEBHOOK) (opcional, 0.26)
-- ============================================================
-- O MES/ERP já pode pedir, consultar e cancelar pedidos só com o
-- 01_esquema.sql (funções mes_*). Este arquivo liga o caminho de volta:
-- a cada mudança de estado de um pedido, o Eciton faz um POST no endereço
-- que o administrador cadastrou em Fábrica › Integrações.
--
-- O aviso:
--   POST <endereço do MES>
--   Content-Type: application/json
--   X-Eciton-Evento: pedido.atribuido | pedido.em_execucao | pedido.concluido | ...
--   X-Eciton-Envio: número do aviso (o mesmo nas novas tentativas)
--   X-Eciton-Assinatura: sha256=<HMAC-SHA256 do corpo, com o segredo da integração>
--   corpo: {"evento": "...", "em": "...", "pedido": {id, externo_id, estado, agv, referencia, carga, ...}}
-- O MES confere a assinatura com o segredo (aparece em Integrações) e
-- responde 2xx. Sem 2xx, o Eciton tenta de novo (até 8 vezes, esperando
-- cada vez mais: 10 s, 30 s, 1 min, 2 min, 5 min, 10 min, 30 min).
--
-- ANTES de rodar este arquivo (uma vez):
--  1. Rode antes o 01_esquema.sql (0.26 ou mais nova).
--  2. Supabase › Database › Extensions: ligue pg_cron e pg_net
--     (se já usa os alertas por e-mail, já estão ligadas).
--  3. Rode este arquivo inteiro.
-- ============================================================

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
create extension if not exists pgcrypto with schema extensions;

create or replace function public.enviar_webhooks() returns integer
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
    r record;
    v_resp record;
    v_req bigint;
    v_corpo text;
    v_enviados integer := 0;
    ESPERAS constant integer[] := array[10, 30, 60, 120, 300, 600, 1800, 3600];
begin
    -- 1) respostas dos envios anteriores
    for r in select e.id, e.requisicao, e.tentativas from public.integracao_envios e
              where e.enviado_em is null and e.requisicao is not null loop
        select status_code, error_msg into v_resp from net._http_response where id = r.requisicao;
        if not found then
            -- ainda sem resposta; se passou muito tempo, a resposta se perdeu: tenta de novo
            update public.integracao_envios set requisicao = null, tentativas = tentativas + 1,
                   proxima_em = now() + make_interval(secs => ESPERAS[least(r.tentativas + 1, 8)]), erro = 'sem resposta'
             where id = r.id and criado_em < now() - interval '2 minutes' and proxima_em < now() - interval '2 minutes';
            continue;
        end if;
        if v_resp.status_code between 200 and 299 then
            update public.integracao_envios set enviado_em = now(), status = v_resp.status_code, erro = '', requisicao = null where id = r.id;
        else
            update public.integracao_envios set requisicao = null, tentativas = tentativas + 1, status = v_resp.status_code,
                   erro = left(coalesce(v_resp.error_msg, 'HTTP ' || coalesce(v_resp.status_code::text, '?')), 200),
                   proxima_em = now() + make_interval(secs => ESPERAS[least(r.tentativas + 1, 8)])
             where id = r.id;
        end if;
    end loop;

    -- 2) envios na vez (em ordem, por integração)
    for r in select e.id, e.evento, e.corpo, i.webhook_url, i.webhook_segredo
               from public.integracao_envios e join public.integracoes i on i.id = e.integracao_id
              where e.enviado_em is null and e.requisicao is null and e.tentativas < 8 and e.proxima_em <= now()
                and i.ativo and i.webhook_url is not null and public.tem_funcao(i.empresa_id, 'api_mes')
              order by e.id limit 100 loop
        v_corpo := r.corpo::text;
        begin
            v_req := net.http_post(
                url := r.webhook_url,
                body := r.corpo,
                headers := jsonb_build_object(
                    'Content-Type', 'application/json',
                    'User-Agent', 'Eciton-Webhook/0.26',
                    'X-Eciton-Evento', r.evento,
                    'X-Eciton-Envio', r.id::text,
                    'X-Eciton-Assinatura', 'sha256=' || encode(extensions.hmac(convert_to(v_corpo, 'UTF8'), convert_to(r.webhook_segredo, 'UTF8'), 'sha256'), 'hex')),
                timeout_milliseconds := 8000);
            update public.integracao_envios set requisicao = v_req, proxima_em = now() where id = r.id;
            v_enviados := v_enviados + 1;
        exception when others then
            update public.integracao_envios set tentativas = tentativas + 1, erro = left(sqlerrm, 200),
                   proxima_em = now() + interval '1 minute' where id = r.id;
        end;
    end loop;

    -- 3) faxina: avisos com mais de 30 dias
    delete from public.integracao_envios where criado_em < now() - interval '30 days';
    return v_enviados;
end $$;

revoke execute on function public.enviar_webhooks() from public, anon, authenticated;

-- agenda: a cada 10 s (pg_cron 1.5+); se o banco não aceitar segundos, a cada minuto
do $$
begin
    perform cron.unschedule(jobid) from cron.job where jobname = 'eciton-webhooks';
    begin
        perform cron.schedule('eciton-webhooks', '10 seconds', 'select public.enviar_webhooks();');
    exception when others then
        perform cron.schedule('eciton-webhooks', '* * * * *', 'select public.enviar_webhooks();');
    end;
end $$;
