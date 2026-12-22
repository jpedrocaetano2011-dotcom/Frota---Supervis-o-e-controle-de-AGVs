import { createClient } from "jsr:@supabase/supabase-js@2";
// Edge Function "licenca" (Supabase da E4M, Deno). Duas portas:
//  - o agente de licença no servidor do cliente renova o crachá (instalação + chave);
//  - o painel da E4M gera o código de ativação para fábrica sem internet (login do fornecedor);
//  - 0.36: a Mira do servidor do cliente pede a resposta aqui (instalação + chave).
// A chave PRIVADA de assinatura fica SÓ nos segredos do Supabase da E4M
// (LICENCA_CHAVE_PRIVADA, PKCS#8 em base64). Nunca no site, nunca no cliente.

const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });

let chaveAssinatura: CryptoKey | null = null;
async function assinador() {
    const b64 = Deno.env.get("LICENCA_CHAVE_PRIVADA");
    if (!b64) return null;
    if (!chaveAssinatura) {
        const der = Uint8Array.from(atob(b64.trim()), c => c.charCodeAt(0));
        chaveAssinatura = await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
    }
    return async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, chaveAssinatura!, bytes));
}

Deno.serve(async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return resposta(405, { erro: "Use POST." });
    const URL = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SERVICO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const servico = createClient(URL, SERVICO, { auth: { persistSession: false } });
    let corpo: any;
    try { corpo = await req.json(); } catch (_) { return resposta(400, { erro: "Pedido inválido." }); }
    const auth = req.headers.get("Authorization") || "";
    const r = await atender(corpo, {
        assinar: await assinador(),
        async renovacao(inst: string, chave: string, versao: string, diag: unknown) {
            const { data, error } = await servico.rpc("lic_renovacao", { p_instalacao: inst, p_chave: chave, p_versao: versao, p_diagnostico: diag });
            if (error) return { ok: false, status: 500, erro: error.message };
            return data;
        },
        async reservarMira(inst: string, chave: string, modo: string) {
            const { data, error } = await servico.rpc("lic_mira_reservar", { p_instalacao: inst, p_chave: chave, p_modo: modo });
            if (error) return { ok: false, status: 500, erro: error.message };
            return data;
        },
        async registrarMira(inst: string, modo: string, entrada: number, saida: number) {
            await servico.rpc("lic_mira_registrar", { p_instalacao: inst, p_modo: modo, p_entrada: entrada, p_saida: saida });
        },
        // 0.36: a Mira do servidor do cliente; a chave da Anthropic fica SÓ aqui (ANTHROPIC_API_KEY, a mesma da função mira)
        claude: Deno.env.get("ANTHROPIC_API_KEY") ? async (pedido: unknown) => {
            const r = await fetch("https://api.anthropic.com/v1/messages", {
                method: "POST",
                headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
                body: JSON.stringify(pedido)
            });
            if (!r.ok) throw new Error("Anthropic " + r.status + ": " + (await r.text()).slice(0, 300));
            return await r.json();
        } : null,
        async dadosCodigo(inst: string) {
            if (!auth.startsWith("Bearer ")) throw new Error("Entre no Eciton como E4M.");
            const usuario = createClient(URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
            const { data, error } = await usuario.rpc("lic_dados_codigo", { p_instalacao: inst });
            if (error) throw new Error(error.message);
            return data;
        }
    });
    return resposta(r.status, r.corpo);
});
