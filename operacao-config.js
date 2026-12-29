/* ============================================================
   REGRAS DA OPERAÇÃO (0.40): os números que mudam o jeito de operar
   ============================================================
   Cada valor tem um padrão (de fábrica), mostra de onde veio (padrão,
   operação ou exceção do posto) e quem mudou, e quando. Fica em quatro
   lugares, cada um com o que é dele:
     Operação         › Regras › Operação: despacho, prioridade, urgentes
     Modos de entrega › Regras › Modos: só os modos que a fábrica usa
     Exceções do posto› Operação › Postos › o posto › Opções
     Frota            › Frota › Modelos (o sensor do encosto, na ficha) e
                        Manutenção (ciclos para revisão, experimental)
   Nuvem: tabela config_operacao (uma linha por empresa, valores jsonb:
   { chave: { v, por, em } }) pela RPC salvar_config_operacao; os ciclos
   pela contar_ciclo. Sem nuvem: localStorage "configOperacao".
   As exceções do posto ficam no próprio posto (postos.excecoes).
*/
(function (raiz, fabrica) {
    if (typeof module === "object" && module.exports) module.exports = fabrica();
    else raiz.Configuracao = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    // grupo: "operacao" | "modo:<modo>" | "viagem" (reposição e transferência) | "manutencao"
    // escala: o valor na tela × escala = o valor usado (min -> s)
    const DEFINICOES = [
        { chave: "subirAposMin", grupo: "operacao", nome: "Pedido esperando sobe um nível de prioridade a cada", unidade: "min", padrao: 10, min: 2, max: 120, passo: 1,
          ajuda: "Ninguém fica esquecido: um pedido Baixo que espera sobe para Normal, depois Alto. Nunca passa de Alto (urgente e linha parada são outra coisa)." },
        { chave: "prazoFolgaMin", grupo: "operacao", nome: "Programação: sobe de prioridade quando o material acaba em menos de", unidade: "min", padrao: 5, min: 0, max: 60, passo: 1,
          ajuda: "Conta a viagem até o posto mais esta folga. 0 = não sobe pelo prazo." },
        { chave: "esperaAlertaMin", grupo: "operacao", nome: "Pedido esperando vira alerta no Despacho depois de", unidade: "min", padrao: 10, min: 2, max: 120, passo: 1,
          ajuda: "Aparece em “Atenção” no Despacho, com o motivo da espera." },
        { chave: "encadear", grupo: "operacao", nome: "Aproveitar a viagem (o Atta já emenda o próximo pedido que começa onde ele termina)", tipo: "bool", padrao: true },
        { chave: "bateriaMinima", grupo: "operacao", nome: "Bateria mínima para receber pedido", unidade: "%", padrao: 25, min: 10, max: 80, passo: 1,
          ajuda: "Abaixo disso o Atta só vai carregar. Vale quando o Atta informa a bateria." },
        { chave: "urgentesPorTurno", grupo: "operacao", nome: "Pedidos urgentes por posto em cada turno", unidade: "pedidos", padrao: 4, min: 0, max: 50, passo: 1, porPosto: true,
          ajuda: "0 = sem limite. Linha parada não conta. Passou do limite, o tablet pede para falar com o líder. Os Indicadores mostram quem mais usa." },
        { chave: "reatribuir", grupo: "operacao", nome: "Urgente pode ficar com um Atta prometido a outro pedido que ainda não saiu", tipo: "bool", padrao: true,
          ajuda: "Nenhum Atta fica reservado para urgência. Sem Atta livre, o urgente pega o que vai ficar livre primeiro, se o pedido dele ainda não começou (esse volta para a fila). Missão começada nunca é interrompida." },

        { chave: "preparoAlertaMin", grupo: "modo:troca", nome: "Carrinho no almoxarifado vira alerta depois de", unidade: "min", padrao: 20, min: 2, max: 240, passo: 1,
          ajuda: "Do momento em que o vazio chegou até o “pronto”. Aparece em “Atenção” no Despacho." },
        { chave: "esperaEncostoS", grupo: "modo:reposicao", nome: "Tempo encostado em cada bandeja", unidade: "s", padrao: 6, min: 0, max: 60, passo: 1, porPosto: true,
          ajuda: "A bandeja rola pelo rolete-freio e as vazias entram. Cada fluxo pode ter o seu (Postos › fluxo › Tempo encostado)." },
        // 0.42: a retirada periódica das vazias e o prazo do pedido do tablet (a ordem da lista do almoxarifado)
        { chave: "retiradaVaziasMin", grupo: "modo:reposicao", nome: "Retirar as vazias de cada posto a cada", unidade: "min", padrao: 30, min: 0, max: 240, passo: 5,
          ajuda: "O Atta passa no posto para levar as caixas vazias, mesmo sem pedido; o almoxarifado monta o que as caixas pedem. 0 = desligada. Cada fluxo de reposição pode ter o seu (Postos › fluxo › Retirar as vazias). Todo encosto no posto zera o relógio." },
        { chave: "prazoPedidoMin", grupo: "modo:reposicao", nome: "Pedido do tablet: tempo prometido ao posto", unidade: "min", padrao: 30, min: 5, max: 240, passo: 5,
          ajuda: "Dá o prazo de cada pedido na lista “Entregas, em ordem” do almoxarifado (a hora do pedido mais este tempo). As vazias usam a hora da retirada mais o intervalo do posto." },
        { chave: "esperaTransfS", grupo: "modo:transferencia", nome: "Tempo fixo padrão de um fluxo novo", unidade: "s", padrao: 60, min: 10, max: 900, passo: 5,
          ajuda: "Só para os fluxos que esperam por tempo (não pela confirmação do operador). Cada fluxo guarda o seu." },
        { chave: "encostoMm", grupo: "viagem", nome: "Distância do encosto, depois da tag da estação", unidade: "mm", padrao: 200, min: 50, max: 600, passo: 5,
          ajuda: "O Atta anda isso devagar, só pela odometria. Com o sensor indutivo, ele para antes, quando vê a lingueta." },
        { chave: "velEncostoMs", grupo: "viagem", nome: "Velocidade do encosto", unidade: "m/s", padrao: 0.05, min: 0.01, max: 0.2, passo: 0.01,
          ajuda: "Devagar: o para-choque de EPDM não pode empurrar o carrinho do posto." },

        { chave: "ciclosRevisaoAtta", grupo: "manutencao", nome: "Revisão do Atta a cada", unidade: "ciclos", padrao: 0, min: 0, max: 100000, passo: 50,
          ajuda: "Experimental. Um ciclo = um pedido concluído. 0 = desligado. Zere na Manutenção depois da revisão." },
        { chave: "ciclosRevisaoCarrinho", grupo: "manutencao", nome: "Revisão dos carrinhos a cada", unidade: "ciclos", padrao: 0, min: 0, max: 100000, passo: 50,
          ajuda: "Experimental. Carrinho de rota: uma viagem. Carrinho de troca: uma ida e volta. 0 = desligado." }
    ];
    const POR_CHAVE = new Map(DEFINICOES.map(d => [d.chave, d]));
    const GRUPOS = {
        operacao: "Operação",
        "modo:troca": "Troca de carrinho",
        "modo:reposicao": "Reposição por bandejas",
        "modo:transferencia": "Transferência",
        viagem: "Carrinho de rota (reposição e transferência)",
        manutencao: "Manutenção"
    };

    let valores = {};        // chave -> { v, por, em }
    let ciclos = {};         // "agv:A1" | "carrinho:C1" -> { n, desde }
    let carregado = false;
    const ouvintes = new Set();

    const temJanela = typeof window !== "undefined";
    const naNuvem = () => temJanela && Boolean(window.Nuvem && Nuvem.emNuvem && Nuvem.emNuvem() && Nuvem.empresa && Nuvem.empresa());
    const meuNome = () => (temJanela && window.Nuvem && Nuvem.usuario && (Nuvem.usuario()?.nome || Nuvem.usuario()?.email)) || "este navegador";
    const avisar = () => ouvintes.forEach(f => { try { f(); } catch (e) { console.error(e); } });

    function lerLocal() {
        try { const x = JSON.parse(localStorage.getItem("configOperacao") || "{}"); valores = x.valores || {}; ciclos = x.ciclos || {}; } catch (e) { valores = {}; ciclos = {}; }
    }
    function gravarLocal() {
        try { localStorage.setItem("configOperacao", JSON.stringify({ valores, ciclos })); } catch (e) { /* sem espaço */ }
    }
    async function carregar() {
        if (!naNuvem()) { if (temJanela) lerLocal(); carregado = true; avisar(); return; }
        try {
            const { data, error } = await Nuvem.cliente().from("config_operacao").select("valores, ciclos").eq("empresa_id", Nuvem.empresa().id).maybeSingle();
            if (!error && data) { valores = data.valores || {}; ciclos = data.ciclos || {}; }
        } catch (e) { /* banco antes da 0.40: fica com os padrões */ }
        carregado = true;
        avisar();
    }

    // Normaliza um valor para a definição (número dentro da faixa, booleano)
    function normalizar(d, v) {
        if (d.tipo === "bool") return v === true || v === "true" || v === 1 || v === "1";
        const n = Number(String(v ?? "").replace(",", "."));
        if (!Number.isFinite(n)) return d.padrao;
        const p = d.passo && d.passo < 1 ? Math.round(n / d.passo) * d.passo : Math.round(n);
        return Math.max(d.min, Math.min(d.max, Number(p.toFixed(4))));
    }

    // O valor que vale: a exceção do posto, senão o da operação, senão o padrão
    function valor(chave, posto) {
        const d = POR_CHAVE.get(chave);
        if (!d) return undefined;
        const ex = posto && posto.excecoes && posto.excecoes[chave];
        if (d.porPosto && ex && ex.v !== undefined && ex.v !== null) return normalizar(d, ex.v);
        const o = valores[chave];
        if (o && o.v !== undefined && o.v !== null) return normalizar(d, o.v);
        return d.padrao;
    }
    // De onde vem: { origem: "padrao" | "operacao" | "posto", por, em }
    function origem(chave, posto) {
        const d = POR_CHAVE.get(chave);
        const ex = posto && posto.excecoes && posto.excecoes[chave];
        if (d && d.porPosto && ex && ex.v !== undefined && ex.v !== null) return { origem: "posto", por: ex.por || "", em: ex.em || null };
        const o = valores[chave];
        if (o && o.v !== undefined && o.v !== null) return { origem: "operacao", por: o.por || "", em: o.em || null };
        return { origem: "padrao", por: "", em: null };
    }

    // O que o despachante usa (em segundos)
    function despachante() {
        return {
            subirAposS: valor("subirAposMin") * 60,
            prazoFolgaS: valor("prazoFolgaMin") * 60,
            esperaAlertaS: valor("esperaAlertaMin") * 60,
            encadear: valor("encadear"),
            bateriaMinima: valor("bateriaMinima"),
            reatribuir: valor("reatribuir")
        };
    }

    // Grava (null = volta ao padrão). Só quem opera muda as regras.
    async function salvar(chave, v) {
        const d = POR_CHAVE.get(chave);
        if (!d) return { ok: false, erro: "Regra desconhecida." };
        if (temJanela && window.Nuvem && Nuvem.pode && !Nuvem.pode("operar")) return { ok: false, erro: "Só operador e administrador mudam as regras da operação." };
        const novo = v === null ? null : { v: normalizar(d, v), por: meuNome(), em: Date.now() };
        if (naNuvem()) {
            const { data, error } = await Nuvem.cliente().rpc("salvar_config_operacao", { p_empresa: Nuvem.empresa().id, p_chave: chave, p_valor: novo ? novo.v : null });
            if (error) return { ok: false, erro: /config_operacao|salvar_config/.test(error.message || "") ? "O banco ainda não tem as regras da 0.40: rode o 01_esquema.sql no Supabase." : Nuvem.traduzirErro(error) };
            if (data && data.valores) valores = data.valores;
            else if (novo) valores[chave] = novo; else delete valores[chave];
        } else {
            if (novo) valores[chave] = novo; else delete valores[chave];
            gravarLocal();
        }
        avisar();
        return { ok: true };
    }

    // ---------- ciclos (experimental): conta pedidos/viagens por Atta e por carrinho ----------
    async function contarCiclo(tipo, id) {
        if (!id) return;
        const k = `${tipo}:${id}`;
        if (naNuvem()) {
            try {
                const { data } = await Nuvem.cliente().rpc("contar_ciclo", { p_empresa: Nuvem.empresa().id, p_chave: k });
                if (data && typeof data === "object") ciclos[k] = data;
            } catch (e) { /* banco antes da 0.40 */ }
        } else {
            const c = ciclos[k] || { n: 0, desde: Date.now() };
            c.n++;
            ciclos[k] = c;
            gravarLocal();
        }
        avisar();
    }
    async function zerarCiclos(tipo, id) {
        const k = `${tipo}:${id}`;
        if (naNuvem()) {
            const { error } = await Nuvem.cliente().rpc("zerar_ciclos", { p_empresa: Nuvem.empresa().id, p_chave: k });
            if (error) return { ok: false, erro: Nuvem.traduzirErro(error) };
        }
        ciclos[k] = { n: 0, desde: Date.now(), por: meuNome() };
        if (!naNuvem()) gravarLocal();
        avisar();
        return { ok: true };
    }
    const ciclosDe = (tipo, id) => ciclos[`${tipo}:${id}`] || { n: 0, desde: null };

    // ---------- a tela Regras (Operação e Modos de entrega) ----------
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const quando = t => (t ? new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
    const mostrar = (d, v) => (d.tipo === "bool" ? (v ? "sim" : "não") : `${String(v).replace(".", ",")} ${d.unidade || ""}`.trim());

    // os modos de entrega que a fábrica usa (pelos fluxos dos postos)
    function modosEmUso() {
        const postos = temJanela && window.Nuvem ? Nuvem.postosCrus() : [];
        return new Set(postos.filter(p => p.ativo !== false).flatMap(p => (p.fluxos || []).map(f => f.modo)));
    }
    function htmlLinha(d, posto) {
        const v = valor(d.chave, posto);
        const o = origem(d.chave, posto);
        const pode = !temJanela || !window.Nuvem || !Nuvem.pode || Nuvem.pode("operar");
        const id = `regra_${d.chave}`;
        const campo = d.tipo === "bool"
            ? `<label class="config-chave"><input type="checkbox" id="${id}" data-regra="${d.chave}" ${v ? "checked" : ""} ${pode ? "" : "disabled"}><span>${v ? "Ligado" : "Desligado"}</span></label>`
            : `<span class="regra-num"><input type="number" id="${id}" data-regra="${d.chave}" value="${esc(v)}" min="${d.min}" max="${d.max}" step="${d.passo || 1}" inputmode="decimal" ${pode ? "" : "disabled"}><span class="suave">${esc(d.unidade || "")}</span></span>`;
        const txtOrigem = o.origem === "padrao" ? "padrão de fábrica" : `mudado por ${esc(o.por || "alguém")}${o.em ? ` em ${quando(o.em)}` : ""}`;
        return `<div class="regra ${o.origem !== "padrao" ? "mudada" : ""}">
            <label class="regra-nome" for="${id}"><b>${esc(d.nome)}</b>${d.ajuda ? `<small class="suave">${esc(d.ajuda)}</small>` : ""}</label>
            <div class="regra-valor">${campo}
                <small class="regra-origem">${txtOrigem} · padrão ${esc(mostrar(d, d.padrao))}${d.porPosto ? " · cada posto pode ter o seu" : ""}</small>
                ${o.origem === "operacao" && pode ? `<button type="button" class="btn-link" data-regra-padrao="${d.chave}">Voltar ao padrão</button>` : ""}</div>
        </div>`;
    }
    function htmlGrupo(grupo, titulo, sub) {
        const ds = DEFINICOES.filter(d => d.grupo === grupo);
        return `<section class="card regras-grupo"><div class="card-header"><div><h3>${esc(titulo)}</h3>${sub ? `<span class="suave">${esc(sub)}</span>` : ""}</div></div>${ds.map(d => htmlLinha(d)).join("")}</section>`;
    }
    function htmlExcecoes() {
        const postos = temJanela && window.Nuvem ? Nuvem.postosCrus() : [];
        const linhas = [];
        postos.forEach(p => {
            Object.entries(p.excecoes || {}).forEach(([k, o]) => { const d = POR_CHAVE.get(k); if (d && o && o.v != null) linhas.push([p, d.nome, mostrar(d, normalizar(d, o.v)), o]); });
            (p.fluxos || []).forEach(f => { if (f.encostoS != null) linhas.push([p, `${f.nome || "Fluxo " + f.id}: tempo encostado`, `${f.encostoS} s`, null]); });
        });
        if (!linhas.length) return `<p class="suave">Nenhum posto com exceção. Elas ficam no cadastro do posto (Operação › Postos).</p>`;
        return `<ul class="regras-excecoes">${linhas.map(([p, n, v, o]) => `<li><button type="button" class="btn-link" data-regra-posto="${esc(p.id)}">${esc(p.nome || p.id)}</button> · ${esc(n)}: <b>${esc(v)}</b>${o && o.por ? ` <small class="suave">(${esc(o.por)}${o.em ? ", " + quando(o.em) : ""})</small>` : ""}</li>`).join("")}</ul>`;
    }
    let aba = "operacao";
    function desenhar() {
        const caixa = temJanela && document.getElementById("regrasConteudo");
        if (!caixa) return;
        const emUso = modosEmUso();
        const viagem = emUso.has("reposicao") || emUso.has("transferencia");
        const modos = ["troca", "reposicao", "transferencia"].filter(m => emUso.has(m));
        const abas = [["operacao", "Operação"], ["modos", "Modos de entrega"], ["excecoes", "Exceções dos postos"]];
        let corpo;
        if (aba === "operacao") corpo = htmlGrupo("operacao", "Operação", "Valem para todos os postos e todos os modos.");
        else if (aba === "modos") {
            corpo = modos.length || viagem
                ? modos.map(m => htmlGrupo("modo:" + m, GRUPOS["modo:" + m], "")).join("") + (viagem ? htmlGrupo("viagem", GRUPOS.viagem, "") : "")
                : `<section class="card"><p class="suave">Nenhum posto usa troca, reposição ou transferência ainda. As regras de cada modo aparecem aqui quando um fluxo usar o modo.</p></section>`;
            const fora = ["troca", "reposicao", "transferencia"].filter(m => !emUso.has(m));
            if (fora.length && (modos.length || viagem)) corpo += `<p class="suave regras-nota">Não aparecem (nenhum fluxo usa): ${fora.map(m => GRUPOS["modo:" + m]).join(", ")}.</p>`;
        } else corpo = `<section class="card"><div class="card-header"><div><h3>Exceções dos postos</h3><span class="suave">Valores que um posto usa no lugar do da operação</span></div></div>${htmlExcecoes()}</section>`;
        const html = `<div class="regras-abas" role="tablist">${abas.map(([k, t]) => `<button type="button" role="tab" class="${aba === k ? "ativo" : ""}" aria-selected="${aba === k}" data-regra-aba="${k}">${t}</button>`).join("")}</div>
            <div class="regras-corpo">${corpo}</div>
            <p class="suave regras-nota">O sensor do encosto fica na ficha de cada modelo (Frota › Modelos) e os ciclos para revisão, na Manutenção.</p>`;
        const foco = document.activeElement;
        if (foco && caixa.contains(foco) && foco.matches("input[type=number]")) return;   // não redesenha por cima de quem digita
        if (typeof ui !== "undefined" && ui.trocarHtml) ui.trocarHtml(caixa, html); else caixa.innerHTML = html;
    }

    if (temJanela) {
        document.addEventListener("change", async e => {
            const c = e.target.closest("[data-regra]");
            if (!c || !c.closest("#regrasConteudo")) return;
            const d = POR_CHAVE.get(c.dataset.regra);
            const v = d.tipo === "bool" ? c.checked : c.value;
            if (d.tipo !== "bool" && (c.value === "" || !Number.isFinite(Number(String(c.value).replace(",", "."))))) { ui.aviso("Digite um número.", "aviso"); desenhar(); return; }
            const r = await salvar(d.chave, v);
            if (!r.ok) ui.aviso(r.erro, "erro");
            else if (d.tipo !== "bool" && normalizar(d, v) !== Number(String(v).replace(",", "."))) ui.aviso(`Ajustado para ${mostrar(d, normalizar(d, v))} (faixa de ${d.min} a ${d.max}).`, "info");
            c.blur();
            desenhar();
        });
        document.addEventListener("click", async e => {
            const a = e.target.closest("[data-regra-aba]");
            if (a) { aba = a.dataset.regraAba; desenhar(); return; }
            const p = e.target.closest("[data-regra-padrao]");
            if (p) { const r = await salvar(p.dataset.regraPadrao, null); if (!r.ok) ui.aviso(r.erro, "erro"); desenhar(); return; }
            const q = e.target.closest("[data-regra-posto]");
            if (q) { mudarTela("postos"); setTimeout(() => Postos.abrir(q.dataset.regraPosto), 30); }
        });
        ouvintes.add(() => { if (document.getElementById("regras")?.classList.contains("ativa")) desenhar(); });
        setTimeout(() => carregar(), 0);
    }

    function abrir() { desenhar(); carregar().then(desenhar); }

    return {
        DEFINICOES, GRUPOS, valor, origem, salvar, despachante, normalizar, carregar, abrir, desenhar,
        contarCiclo, zerarCiclos, ciclosDe, ouvir: f => { ouvintes.add(f); return () => ouvintes.delete(f); },
        definicao: chave => POR_CHAVE.get(chave) || null, carregado: () => carregado
    };
});
