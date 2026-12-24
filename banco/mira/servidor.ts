import { createClient } from "jsr:@supabase/supabase-js@2";
// Edge Function "mira" (Supabase, Deno). O navegador manda a pergunta, a
// tela e um retrato do estado; aqui conferimos quem é (com o login da
// pessoa), reservamos o uso no banco (pacote e limites), chamamos o Claude
// e guardamos o registro. A chave da Anthropic fica SÓ nos segredos do
// Supabase (ANTHROPIC_API_KEY), nunca no site. No servidor do cliente (0.36)
// não há chave: com MIRA_CENTRAL_URL o pedido vai para a central da E4M.

const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return resposta(405, { erro: "Use POST." });
    const auth = req.headers.get("Authorization") || "";
    if (!auth.startsWith("Bearer ")) return resposta(401, { erro: "Entre no Eciton para falar com a Mira." });
    const chave = Deno.env.get("ANTHROPIC_API_KEY");
    // 0.36: no servidor do cliente não há chave da Anthropic; a Mira passa pela central da E4M
    const central = Deno.env.get("MIRA_CENTRAL_URL") ? {
        url: Deno.env.get("MIRA_CENTRAL_URL")!, chave: Deno.env.get("MIRA_CENTRAL_CHAVE") || "",
        instalacao: Deno.env.get("MIRA_INSTALACAO_ID") || "", chaveInstalacao: Deno.env.get("MIRA_INSTALACAO_CHAVE") || ""
    } : null;
    if (!chave && !central) return resposta(503, { erro: "A Mira ainda não foi ligada: falta a chave da Anthropic nos segredos do Supabase." });
    const URL = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SERVICO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const usuario = createClient(URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const servico = createClient(URL, SERVICO, { auth: { persistSession: false } });
    let corpo: any;
    try { corpo = await req.json(); } catch (_) { return resposta(400, { erro: "Pedido inválido." }); }

    const r = await atender(corpo, {
        manual: MANUAL,
        async reservar(modo: string, info: any) {
            const { data, error } = await usuario.rpc("mira_reservar", { p_modo: modo, p_tela: info?.tela || "", p_pergunta: info?.pergunta || "" });
            if (error) return { ok: false, status: 403, erro: "Não foi possível conferir o seu acesso: " + error.message };
            return data;
        },
        async historico(empresa: string) {
            const desde = new Date(Date.now() - 24 * 3600e3).toISOString();
            const [ev, pr, pe, al, ac, rp, fm] = await Promise.all([
                usuario.from("eventos_frota").select("agv,em,categoria,evento,mensagem,ponto").eq("empresa_id", empresa).gte("em", desde).order("em", { ascending: false }).limit(250),
                usuario.from("programacao_eventos").select("posto,missao,em,tipo,motivo,por_nome,pessoa").eq("empresa_id", empresa).gte("em", desde).order("em", { ascending: false }).limit(120),
                // 0.41: linha parada, urgente (quando), falta de material e origem (tablet, MES, programação)
                usuario.from("pedidos").select("id,missao,posto,estado,agv,prioridade,urgente,urgente_em,parada,parada_em,parada_fim,parada_por_nome,falta,motivo,origem,criado_em,atribuido_em,iniciado_em,concluido_em,carga,referencia,externo_id,criado_por_nome").eq("empresa_id", empresa).gte("criado_em", desde).order("criado_em", { ascending: false }).limit(200),
                // 0.26: a central de alarmes (quem reconheceu, quanto durou) e quem fez o quê
                usuario.from("alarmes").select("tipo,severidade,agv,titulo,texto,inicio,fim,reconhecido_nome,reconhecido_em,nota").eq("empresa_id", empresa).gte("inicio", desde).order("inicio", { ascending: false }).limit(120),
                usuario.from("acoes").select("em,nome,automatico,agv,categoria,acao,mensagem").eq("empresa_id", empresa).gte("em", desde).order("em", { ascending: false }).limit(150),
                // 0.41: reposições/transferências (almoxarifado) e os avisos de falta de material
                usuario.from("reposicoes").select("id,posto,modo,fluxo,estado,bandejas,urgente,parada,parada_em,parada_fim,falta,origem,criado_em,entregue_em").eq("empresa_id", empresa).gte("criado_em", desde).order("criado_em", { ascending: false }).limit(120),
                usuario.from("faltas_material").select("posto,texto,em,por_nome").eq("empresa_id", empresa).gte("em", desde).order("em", { ascending: false }).limit(60)
            ]);
            // o que mais importa primeiro (se o texto passar do limite, cortam-se os eventos)
            return { alarmes: al.data || [], acoes: ac.data || [], pedidos: pe.data || [], reposicoes: rp.data || [], faltasMaterial: fm.data || [], programacao: pr.data || [], eventos: ev.data || [] };
        },
        async claude(pedido: unknown) {
            if (central) return await claudePelaCentral(central, pedido);
            const r = await fetch("https://api.anthropic.com/v1/messages", {
                method: "POST",
                headers: { "x-api-key": chave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
                body: JSON.stringify(pedido)
            });
            if (!r.ok) throw new Error("Anthropic " + r.status + ": " + (await r.text()).slice(0, 300));
            return await r.json();
        },
        async concluir(id: number, dados: unknown) {
            await servico.from("mira_conversas").update(dados).eq("id", id);
        },
        async desistir(id: number) {
            await servico.from("mira_conversas").delete().eq("id", id).is("resposta", null);
        }
    });
    return resposta(r.status, r.corpo);
});
