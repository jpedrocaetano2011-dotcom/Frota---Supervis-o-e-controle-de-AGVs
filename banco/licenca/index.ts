// GERADO por montar.py a partir de nucleo.mjs e servidor.ts. Não edite aqui.
// @ts-nocheck
import { createClient } from "jsr:@supabase/supabase-js@2";

// Núcleo da licença do Eciton (0.35): o "crachá" assinado pela E4M.
// O mesmo arquivo roda na Edge Function (Deno), no gateway dos testes e no
// agente de licença (Node). Sem dependências.
//
// Crachá: E4M1.<dados em base64url>.<assinatura Ed25519 em base64url>
// A assinatura cobre "E4M1.<dados>". Quem confere só precisa da chave pública.

export const PREFIXO = "E4M1";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function b64url(bytes) {
    let s = "", i = 0;
    for (; i + 2 < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        s += B64[n >> 18 & 63] + B64[n >> 12 & 63] + B64[n >> 6 & 63] + B64[n & 63];
    }
    if (i < bytes.length) {
        const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8);
        s += B64[n >> 18 & 63] + B64[n >> 12 & 63] + (i + 1 < bytes.length ? B64[n >> 6 & 63] : "");
    }
    return s;
}
export function deB64url(s) {
    const limpo = String(s || "").replace(/[^A-Za-z0-9_-]/g, "");
    const out = new Uint8Array(Math.floor(limpo.length * 3 / 4));
    let bits = 0, acc = 0, j = 0;
    for (const c of limpo) {
        acc = (acc << 6) | B64.indexOf(c); bits += 6;
        if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 255; }
    }
    return out.slice(0, j);
}
const utf8 = s => new TextEncoder().encode(s);
const deUtf8 = b => new TextDecoder().decode(b);

// assinar: async (Uint8Array) => Uint8Array (64 bytes)
export async function montarToken(dados, assinar) {
    const corpo = PREFIXO + "." + b64url(utf8(JSON.stringify(dados)));
    const assinatura = await assinar(utf8(corpo));
    return corpo + "." + b64url(assinatura);
}

// Lê sem conferir (para mostrar). null se não tem a cara de um crachá.
export function lerToken(token) {
    const t = String(token || "").replace(/\s+/g, "");
    const m = /^E4M1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(t);
    if (!m) return null;
    try {
        return { dados: JSON.parse(deUtf8(deB64url(m[1]))), mensagem: utf8(PREFIXO + "." + m[1]), assinatura: deB64url(m[2]), token: t };
    } catch (e) { return null; }
}

// verificar: async (mensagem, assinatura) => boolean
export async function conferirToken(token, verificar) {
    const l = lerToken(token);
    if (!l) return { ok: false, motivo: "O código não tem o formato de um crachá da E4M." };
    if (l.assinatura.length !== 64) return { ok: false, motivo: "Assinatura incompleta." };
    let ok = false;
    try { ok = await verificar(l.mensagem, l.assinatura); } catch (e) { ok = false; }
    if (!ok) return { ok: false, motivo: "A assinatura não confere: este código não foi emitido pela E4M (ou foi alterado)." };
    const d = l.dados || {};
    if (d.v !== 1 || !d.inst || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.pago_ate || ""))) return { ok: false, motivo: "Crachá de uma versão que este Eciton não conhece." };
    return { ok: true, dados: d, token: l.token };
}

// A situação pelo calendário (igual a licenca_situacao no banco)
export function situacao(dados, hoje) {
    if (!dados) return "nao_ativada";
    if (dados.suspenso) return "restrito";
    const dia = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
    const h = dia(hoje), p = dia(String(dados.pago_ate)), c = Math.max(0, Number(dados.carencia_dias ?? 5));
    if (h <= p - 15) return "ok";
    if (h <= p) return "aviso";
    if (h <= p + c) return "carencia";
    return "restrito";
}

/* ---------- a Edge Function ----------
   corpo:
     { acao: "renovar", instalacao, chave, versao, diagnostico }   (o agente do cliente)
     { acao: "codigo", instalacao }                                (o painel da E4M, com o login do fornecedor)
     { acao: "mira", instalacao, chave, pedido }                   (0.36: a Mira do servidor do cliente)
   ctx:
     renovacao(instalacao, chave, versao, diagnostico) -> o jsonb de lic_renovacao
     dadosCodigo(instalacao) -> o jsonb de lic_dados_codigo (erro se não for o fornecedor)
     assinar(Uint8Array) -> Uint8Array
     reservarMira(instalacao, chave, modo) -> o jsonb de lic_mira_reservar
     registrarMira(instalacao, modo, entrada, saida)                (opcional)
     claude(pedido) -> a resposta da Anthropic (null = a central não tem a chave)
*/
// Os modelos que a central aceita (os mesmos de mira/nucleo.mjs › MODELOS): outro modelo é recusado
export const MODELOS_MIRA = { "claude-haiku-5-5": "mira", "claude-sonnet-5-5": "pro" };
const TETO_TOKENS = 3000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function atender(corpo, ctx) {
    const c = corpo || {};
    const semChave = { status: 503, corpo: { erro: "A central de licenças ainda não tem a chave de assinatura (LICENCA_CHAVE_PRIVADA)." } };
    if (c.acao === "mira") {
        if (!UUID.test(String(c.instalacao || "")) || !/^ecl_[0-9a-f]{64}$/.test(String(c.chave || ""))) return { status: 401, corpo: { erro: "A Mira não reconheceu este servidor (instalação ou chave inválida). Fale com a E4M." } };
        const p = c.pedido;
        if (!p || typeof p !== "object" || !Array.isArray(p.messages) || !p.messages.length) return { status: 400, corpo: { erro: "Pedido da Mira inválido." } };
        const modo = MODELOS_MIRA[p.model];
        if (!modo) return { status: 400, corpo: { erro: "Modelo não permitido pela central." } };
        if (JSON.stringify(p).length > 600000) return { status: 413, corpo: { erro: "Pergunta grande demais para a Mira." } };
        if (!ctx.claude) return { status: 503, corpo: { erro: "A Mira da central da E4M ainda não foi ligada." } };
        const r = await ctx.reservarMira(c.instalacao, c.chave, modo);
        if (!r || !r.ok) return { status: (r && r.status) || 403, corpo: { erro: (r && r.erro) || "A Mira não está liberada para este servidor." } };
        const pedido = Object.assign({}, p, { max_tokens: Math.min(Math.max(1, Number(p.max_tokens) || 700), TETO_TOKENS) });
        delete pedido.stream;
        let resposta;
        try { resposta = await ctx.claude(pedido); } catch (e) { return { status: 502, corpo: { erro: "A Mira não respondeu agora. Tente de novo em instantes." } }; }
        if (ctx.registrarMira) { try { await ctx.registrarMira(c.instalacao, modo, resposta?.usage?.input_tokens || 0, resposta?.usage?.output_tokens || 0); } catch (e) { /* só a conta */ } }
        return { status: 200, corpo: { resposta } };
    }
    if (!ctx.assinar) return semChave;
    if (c.acao === "renovar") {
        if (!UUID.test(String(c.instalacao || "")) || !/^ecl_[0-9a-f]{64}$/.test(String(c.chave || ""))) return { status: 401, corpo: { erro: "Instalação ou chave inválida." } };
        let diag = null;
        if (c.diagnostico && typeof c.diagnostico === "object") {
            const texto = JSON.stringify(c.diagnostico);
            diag = texto.length <= 20000 ? c.diagnostico : { truncado: true, tamanho: texto.length };
        }
        const r = await ctx.renovacao(c.instalacao, c.chave, String(c.versao || "").slice(0, 40), diag);
        if (!r || !r.ok) return { status: (r && r.status) || 401, corpo: { erro: (r && r.erro) || "Instalação ou chave inválida." } };
        const token = await montarToken(r.dados, ctx.assinar);
        return { status: 200, corpo: { token, dados: r.dados, pedido: r.pedido || null, canal: r.canal } };
    }
    if (c.acao === "codigo") {
        if (!UUID.test(String(c.instalacao || ""))) return { status: 400, corpo: { erro: "Instalação inválida." } };
        let dados;
        try { dados = await ctx.dadosCodigo(c.instalacao); } catch (e) { return { status: 403, corpo: { erro: e.message || "Só a E4M gera código de ativação." } }; }
        if (!dados) return { status: 404, corpo: { erro: "Instalação não existe." } };
        return { status: 200, corpo: { codigo: await montarToken(dados, ctx.assinar), dados } };
    }
    return { status: 400, corpo: { erro: "Ação desconhecida." } };
}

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
