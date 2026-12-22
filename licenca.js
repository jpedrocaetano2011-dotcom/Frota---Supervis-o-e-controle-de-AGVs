/* ============================================================
   LICENÇA DO ECITON (0.35)
   ============================================================
   A situação vem do banco (minha_licenca): contrato na nuvem da E4M ou o
   crachá assinado que o agente de licença guarda no servidor do cliente.
   Aqui: confere a assinatura do crachá com a chave PÚBLICA da E4M, mostra
   a faixa (aviso, carência, restrito), o bloco "Licença" (em Usuários) e
   bloqueia o que o modo restrito não deixa: missões, pedidos, planta, Mira e
   cadastro de Atta acima do contratado. A frota, a emergência e o controle
   manual continuam sempre.
*/
(function (raiz) {
    "use strict";
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const estado = { dados: null, assinatura: null, carregado: false, ultimaSit: null, timer: null, ouvintes: new Set() };
    const BLOQUEIA = new Set(["restrito", "nao_ativada"]);
    const NOMES = { ok: "Em dia", aviso: "Vence em breve", carencia: "Vencida (carência)", restrito: "Restrito", nao_ativada: "Não ativada" };
    const QUE = { missoes: "mudar ou iniciar missões", pedidos: "pedir entregas", planta: "mudar a planta", mira: "a Mira", despacho: "despachar pedidos novos", agv: "cadastrar Atta" };

    const naNuvem = () => typeof Nuvem !== "undefined" && Nuvem.emNuvem && Nuvem.emNuvem();
    const ehAdmin = () => typeof Nuvem !== "undefined" && Nuvem.pode && Nuvem.pode("administrar");
    const dataBr = s => s ? new Date(String(s).slice(0, 10) + "T12:00:00").toLocaleDateString("pt-BR") : "—";
    const somaDias = (s, n) => { const d = new Date(String(s).slice(0, 10) + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
    const haQuanto = iso => {
        if (!iso) return "nunca";
        const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
        return s < 90 ? "agora há pouco" : s < 3600 ? `há ${Math.round(s / 60)} min` : s < 86400 ? `há ${Math.round(s / 3600)} h` : `há ${Math.round(s / 86400)} dias`;
    };

    /* ---------- a assinatura do crachá (Ed25519) ---------- */
    function deB64url(s) {
        const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
        const b = atob(t + "===".slice((t.length + 3) % 4));
        return Uint8Array.from(b, c => c.charCodeAt(0));
    }
    async function verificarToken(token) {
        const chave = String(raiz.ECITON_LICENCA_CHAVE_PUBLICA || "").trim();
        if (!chave) return null;   // sem a chave pública no site: não dá para conferir aqui (o agente já conferiu)
        const m = /^E4M1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(token || ""));
        if (!m) return false;
        const msg = new TextEncoder().encode("E4M1." + m[1]), sig = deB64url(m[2]), pub = Uint8Array.from(atob(chave), c => c.charCodeAt(0));
        try {
            const k = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
            return await crypto.subtle.verify({ name: "Ed25519" }, k, sig, msg);
        } catch (e) {
            // navegador sem Ed25519 no WebCrypto: a versão em JavaScript
            if (raiz.NobleEd25519) { try { return await raiz.NobleEd25519.verifyAsync(sig, msg, pub); } catch (e2) { return false; } }
            return null;
        }
    }

    /* ---------- a situação ---------- */
    function situacao() {
        const d = estado.dados;
        if (!d) return "ok";
        if (d.modo === "token" && estado.assinatura === false) return "restrito";
        return d.situacao || "ok";
    }
    const permite = () => !BLOQUEIA.has(situacao());
    function exigir(acao) {
        if (permite()) return true;
        const sit = situacao();
        ui.aviso(sit === "nao_ativada" ? `Este Eciton ainda não tem licença ativada: ${QUE[acao] || "isto"} fica bloqueado. Fale com a E4M.`
            : `Licença do Eciton vencida: ${QUE[acao] || "isto"} fica bloqueado até a licença ser renovada. A frota, a emergência e o controle manual continuam.`, "erro");
        return false;
    }
    // quantos Atta a licença cobre (null = sem limite)
    function limiteAtta() {
        const d = estado.dados;
        if (!d || d.modo === "livre") return null;
        const n = Number(d.atta);
        return n > 0 ? n : null;
    }
    function podeCadastrarAtta(totalAtual) {
        const n = limiteAtta();
        if (n === null || totalAtual < n) return true;
        ui.aviso(`A licença cobre ${n} Atta e todos já estão cadastrados. Para mais um, fale com a E4M.`, "erro");
        return false;
    }

    async function carregar() {
        if (!naNuvem()) { estado.dados = { modo: "livre", situacao: "ok" }; estado.carregado = true; desenhar(); return estado.dados; }
        try {
            const { data, error } = await Nuvem.cliente().rpc("minha_licenca");
            if (error) {
                // banco sem a licença (antes da 0.35): livre, como antes
                if (/minha_licenca|schema cache|does not exist/i.test(error.message || "")) estado.dados = { modo: "livre", situacao: "ok" };
                else throw error;
            } else estado.dados = data || { modo: "livre", situacao: "ok" };
        } catch (e) {
            console.warn("Licença:", e);
            if (!estado.dados) estado.dados = { modo: "livre", situacao: "ok" };
        }
        estado.assinatura = estado.dados.modo === "token" && estado.dados.token ? await verificarToken(estado.dados.token) : null;
        estado.carregado = true;
        const sit = situacao();
        if (sit !== estado.ultimaSit) {
            const antes = estado.ultimaSit;
            estado.ultimaSit = sit;
            if (antes !== null) estado.ouvintes.forEach(f => { try { f(sit, antes); } catch (e) { console.error(e); } });
            if (BLOQUEIA.has(sit)) aoFicarRestrito();
            document.body.classList.toggle("licenca-restrita", BLOQUEIA.has(sit));
            // a planta fica só para ver: o editor redesenha o painel
            if (typeof EditorPlanta !== "undefined" && EditorPlanta.selecionar && antes !== null) { try { EditorPlanta.selecionar(null); } catch (e) { /* segue */ } }
        }
        desenhar();
        return estado.dados;
    }

    // Restrito: os Atta terminam a missão atual e param. A aba que despacha
    // esvazia a fila guardada em cada Atta (uma vez por vencimento).
    function aoFicarRestrito() {
        try {
            if (typeof Despacho === "undefined" || !Despacho.lider || !Despacho.lider().eu) return;
            if (typeof agvs === "undefined" || typeof publicar !== "function") return;
            const marca = "licencaRestritoFila:" + (estado.dados?.pago_ate || "x");
            if (localStorage.getItem(marca)) return;
            Object.values(agvs).filter(a => a.online && !a.virtual).forEach(a => publicar("comando/fila", JSON.stringify({ acao: "LIMPAR" }), a.id));
            localStorage.setItem(marca, "1");
        } catch (e) { console.warn("Licença: limpar filas", e); }
    }

    /* ---------- a faixa no topo ---------- */
    function desenhar() {
        const main = document.querySelector(".main");
        if (!main) return;
        let f = document.getElementById("faixaLicenca");
        const d = estado.dados || {};
        const sit = situacao();
        const mostra = d.modo !== "livre" && (sit === "carencia" || BLOQUEIA.has(sit) || (sit === "aviso" && ehAdmin()));
        if (!mostra) { if (f) f.remove(); desenharBloco(); return; }
        if (!f) {
            f = document.createElement("div"); f.id = "faixaLicenca"; f.setAttribute("role", "status");
            const topo = main.querySelector("header.topo");
            if (topo) topo.after(f); else main.prepend(f);
        }
        const fim = d.valido_ate || (d.pago_ate ? somaDias(d.pago_ate, d.carencia_dias ?? 5) : null);
        let texto;
        if (estado.assinatura === false) texto = "<b>Licença inválida:</b> o crachá guardado neste servidor não tem a assinatura da E4M. O Eciton fica no modo restrito: fale com a E4M.";
        else if (sit === "nao_ativada") texto = "<b>Este Eciton ainda não tem licença ativada.</b> Missões, pedidos, planta e Mira ficam bloqueados até ativar. A frota, a emergência e o controle manual funcionam.";
        else if (sit === "restrito") texto = d.suspenso ? "<b>Licença suspensa pela E4M.</b> Os Atta terminam o que estão fazendo e param. Missões, pedidos, planta e Mira ficam bloqueados; a frota, a emergência e o controle manual continuam."
            : `<b>Licença vencida desde ${dataBr(d.pago_ate)}.</b> Os Atta terminam o que estão fazendo e param. Missões, pedidos, planta e Mira ficam bloqueados; a frota, a emergência e o controle manual continuam.`;
        else if (sit === "carencia") texto = `<b>Licença vencida em ${dataBr(d.pago_ate)}.</b> Tudo funciona até ${dataBr(fim)} (carência); depois, o Eciton entra no modo restrito.`;
        else texto = `A licença do Eciton vence em <b>${dataBr(d.pago_ate)}</b> (${Math.max(0, d.dias_para_vencer)} dia${d.dias_para_vencer === 1 ? "" : "s"}). Fale com a E4M para renovar.`;
        const acoes = ehAdmin() && d.modo === "token" ? `<button type="button" class="btn btn-mini" data-licenca="conferir">Conferir licença agora</button><button type="button" class="btn btn-mini" data-licenca="codigo">Colar código de ativação</button>` : "";
        f.className = "faixa-licenca " + (BLOQUEIA.has(sit) ? "restrito" : sit);
        f.innerHTML = `<span class="faixa-licenca-texto">${texto}</span>${acoes ? `<span class="faixa-licenca-acoes">${acoes}</span>` : ""}`;
        desenharBloco();
    }

    /* ---------- o bloco "Licença" (tela Usuários) ---------- */
    function htmlBloco() {
        const d = estado.dados;
        if (!d || !naNuvem()) return "";
        const sit = situacao();
        if (d.modo === "livre") return `<section class="card licenca-card"><div class="card-header"><h2>Licença</h2></div>
            <p class="suave">Sem contrato de licença nesta empresa (teste, demonstração ou piloto). Nada é bloqueado.</p></section>`;
        const agenteParado = d.modo === "token" && (!d.agente_visto_em || Date.now() - Date.parse(d.agente_visto_em) > 120e3);
        const linhas = [
            ["Situação", `<span class="chip-licenca ${BLOQUEIA.has(sit) ? "restrito" : sit}">${NOMES[sit] || sit}</span>${estado.assinatura === false ? " <b class='texto-alerta'>assinatura inválida</b>" : ""}`],
            d.cliente ? ["Cliente", esc(d.cliente)] : null,
            d.plano_nome || d.plano ? ["Plano", esc(d.plano_nome || d.plano)] : null,
            d.atta != null ? ["Atta", `${d.atta_em_uso ?? 0} cadastrados de <b>${d.atta}</b> contratados`] : null,
            d.pago_ate ? ["Pago até", dataBr(d.pago_ate)] : null,
            d.pago_ate ? ["Funciona até", `${dataBr(d.valido_ate || somaDias(d.pago_ate, d.carencia_dias ?? 5))} <small class="suave">(${d.carencia_dias ?? 5} dias de carência)</small>`] : null,
            d.modo === "token" ? ["Última conferência com a E4M", `${haQuanto(d.conferida_em)}${d.origem === "codigo" ? " (por código de ativação)" : ""}`] : ["Origem", "contrato na nuvem da E4M"],
            d.modo === "token" ? ["Agente de licença", agenteParado ? "<b class='texto-alerta'>parado</b> <small class='suave'>(o serviço e4m-licenca não está rodando neste servidor)</small>" : `rodando <small class="suave">(${haQuanto(d.agente_visto_em)})</small>`] : null,
            d.erro ? ["Último problema", `<span class="texto-alerta">${esc(d.erro)}</span>`] : null
        ].filter(Boolean);
        return `<section class="card licenca-card" id="licencaBloco"><div class="card-header"><h2>Licença do Eciton</h2><span class="card-label">E4M</span></div>
            <dl class="licenca-dados">${linhas.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
            ${ehAdmin() && d.modo === "token" ? `<div class="editor-acoes"><button type="button" class="btn btn-mini btn-primario" data-licenca="conferir">Conferir licença agora</button><button type="button" class="btn btn-mini" data-licenca="codigo">Colar código de ativação</button></div>
            <p class="suave licenca-nota">Pagou e a E4M já liberou? "Conferir agora" busca na hora. Fábrica sem internet: a E4M manda um código de ativação (por WhatsApp ou e-mail) e você cola aqui.</p>` : ""}
        </section>`;
    }
    function desenharBloco() {
        const alvo = document.getElementById("usuariosConteudo");
        if (!alvo) return;
        let el = document.getElementById("licencaBlocoHost");
        if (!el) { el = document.createElement("div"); el.id = "licencaBlocoHost"; alvo.parentNode.insertBefore(el, alvo); }
        el.innerHTML = htmlBloco();
    }

    /* ---------- conferir agora / código ---------- */
    async function esperar(cond, ms) {
        const fim = Date.now() + ms;
        while (Date.now() < fim) {
            await new Promise(r => setTimeout(r, 1000));
            const { data } = await Nuvem.cliente().rpc("minha_licenca");
            if (data && cond(data)) return data;
        }
        return null;
    }
    async function conferirAgora() {
        if (!ehAdmin()) return;
        const { data: p, error } = await Nuvem.cliente().rpc("licenca_conferir_agora");
        if (error) { ui.aviso("Não deu para pedir: " + error.message, "erro"); return; }
        ui.aviso("Conferindo a licença com a E4M…", "info");
        const pedido = Date.parse(p.pedido_em);
        const d = await esperar(x => (x.conferida_em && Date.parse(x.conferida_em) >= pedido - 1000) || (x.erro && x.agente_visto_em && Date.parse(x.agente_visto_em) >= pedido - 1000), 30000);
        await carregar();
        if (!d) ui.aviso("O agente de licença não respondeu em 30 s. Ele está rodando neste servidor (serviço e4m-licenca)?", "erro");
        else if (d.conferida_em && Date.parse(d.conferida_em) >= pedido - 1000) ui.aviso(`Licença conferida: ${NOMES[situacao()] || situacao()}${estado.dados.pago_ate ? `, paga até ${dataBr(estado.dados.pago_ate)}` : ""}.`, BLOQUEIA.has(situacao()) ? "aviso" : "sucesso");
        else ui.aviso("Não deu para falar com a E4M: " + d.erro + " Sem internet? Peça o código de ativação.", "erro");
    }
    async function colarCodigo() {
        if (!ehAdmin()) return;
        const r = await ui.formulario({
            titulo: "Código de ativação",
            texto: "Cole o código que a E4M mandou (começa com E4M1.). Serve para fábrica sem internet ou para liberar na hora.",
            confirmar: "Ativar",
            campos: [{ nome: "codigo", tipo: "textarea", rotulo: "Código", valor: "", largo: true, max: 4000 }]
        });
        if (!r || !r.codigo) return;
        const { data: p, error } = await Nuvem.cliente().rpc("licenca_registrar_codigo", { p_codigo: r.codigo });
        if (error) { ui.aviso(error.message, "erro"); return; }
        const pedido = Date.parse(p.pedido_em);
        const d = await esperar(x => x.codigo_resultado && x.codigo_pedido_em && Date.parse(x.codigo_pedido_em) >= pedido - 1000, 20000);
        await carregar();
        if (!d) ui.aviso("O agente de licença não respondeu em 20 s. Ele está rodando neste servidor (serviço e4m-licenca)?", "erro");
        else if (d.codigo_resultado === "ok") ui.aviso(`Licença ativada: paga até ${dataBr(estado.dados.pago_ate)}.`, "sucesso");
        else ui.aviso(d.codigo_resultado, "erro");
    }
    document.addEventListener("click", e => {
        const b = e.target.closest("[data-licenca]");
        if (!b) return;
        if (b.dataset.licenca === "conferir") conferirAgora();
        if (b.dataset.licenca === "codigo") colarCodigo();
    });

    function iniciar() {
        carregar();
        clearInterval(estado.timer);
        estado.timer = setInterval(() => { if (document.visibilityState !== "hidden") carregar(); }, 60000);
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") carregar(); });
    }

    raiz.Licenca = {
        iniciar, carregar, situacao, permite, exigir, limiteAtta, podeCadastrarAtta, htmlBloco, desenhar,
        dados: () => estado.dados, assinaturaOk: () => estado.assinatura, aoMudar: f => estado.ouvintes.add(f),
        conferirAgora, colarCodigo, verificarToken
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})(typeof window !== "undefined" ? window : globalThis);
