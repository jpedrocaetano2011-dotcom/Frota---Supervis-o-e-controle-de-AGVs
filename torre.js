/* ============================================================
   0.41: DESPACHO COMO TORRE DE CONTROLE
   ============================================================
   O que o despachante precisa ver e fazer sem sair do Despacho:
   - em cima, a FROTA AGORA: quantos Atta livres, em missão, carregando,
     com problema, em manutenção e sem conexão; trechos fechados e alarmes
     sem reconhecer; Pausar a frota, Modo devagar, Fechar um trecho e a
     TV do Despacho;
   - ao lado do mapa (que fica parado na tela enquanto a fila rola):
     ATTA AGORA, um por linha (estado, o pedido e quando termina, a
     bateria e se ela fecha a próxima viagem, Berço e Ir para…), e as
     PORTAS, ELEVADORES E CRUZAMENTOS do Eciton I/O.
   Os pedidos (fila, segurar, trocar o Atta, esperando confirmação) ficam
   no despacho.js; aqui é só a moldura.
*/
const DespachoTorre = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const pode = nivel => !window.Nuvem || !Nuvem.emNuvem || !Nuvem.emNuvem() || Nuvem.pode(nivel);
    const hhmm = ms => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const visivel = () => document.getElementById("despacho")?.classList.contains("ativa") && !document.hidden;
    const listaAttas = () => Object.values(typeof agvs === "object" ? agvs : {}).sort((a, b) => String(a.id).localeCompare(String(b.id), "pt-BR", { numeric: true }));
    const categoria = a => (typeof categoriaEstadoAGV === "function" ? categoriaEstadoAGV(a) : { chave: a.online ? "pronto" : "offline", texto: a.online ? "PRONTO" : "OFFLINE" });

    // em que grupo o Atta entra no resumo
    function grupoDe(a) {
        const c = categoria(a).chave;
        if (c === "manutencao") return "manutencao";
        if (c === "offline") return "offline";
        if (["falha", "emergencia", "atencao"].includes(c)) return "problema";
        const b = bateriaDe(a);
        if (b && (b.carregando || b.indo)) return "carregando";
        if (c === "missao" || (typeof FrotaControle !== "undefined" && FrotaControle.ocupadoDe && FrotaControle.ocupadoDe(a))) return "missao";
        // livre = pode receber pedido: ligado e no automático
        if (c === "desligado" || a.modo === "MANUAL") return "parado";
        return "livre";
    }
    // a bateria do Atta: %, se está carregando e se fecha a próxima viagem
    function bateriaDe(a) {
        const pct = a.bateriaStatus?.pct ?? a.bateria;
        const plano = typeof BateriaTela !== "undefined" && BateriaTela.plano ? BateriaTela.plano() : null;
        const info = plano && plano.porAtta ? plano.porAtta[a.id] : null;
        const desp = typeof BateriaTela !== "undefined" && BateriaTela.paraDespacho ? BateriaTela.paraDespacho(a) : null;
        const num = Number.isFinite(Number(desp?.pct ?? pct)) && (desp?.pct ?? pct) !== null ? Math.round(Number(desp?.pct ?? pct)) : null;
        if (num === null) return null;
        const situacao = info?.situacao || "";
        const missoes = info?.autonomia?.missoes;
        let alerta = "";
        if (desp?.impedimento) alerta = desp.impedimento;
        else if (missoes != null && missoes < 1) alerta = "não fecha a próxima viagem";
        else if (missoes != null && missoes < 2) alerta = "fecha só mais uma viagem";
        return { pct: num, carregando: situacao === "carregando", indo: situacao === "indo carregar", alerta, nivel: alerta ? (missoes != null && missoes < 1 || /baixa|precisa/.test(alerta) ? "vermelho" : "ambar") : "" };
    }
    // por que o Atta não aparece no mapa (o "Fora do mapa" de antes, agora na linha dele)
    function foraDoMapa(a) {
        if (!a.online) return "";
        if (typeof Manutencao !== "undefined" && Manutencao.foraDaLinha && Manutencao.foraDaLinha(a)) return "fora da linha";
        if (!a.posicaoConhecida || !a.pontoAtual) return "sem posição: use Informar posição";
        const pl = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        if (pl && typeof Planta !== "undefined" && !Planta.noPorId(pl, a.pontoAtual)) return `em ${a.pontoAtual}, que não está na planta`;
        return "";
    }
    // o pedido que o Atta está fazendo (ou o próximo prometido a ele)
    function pedidoDe(a) {
        if (typeof Despacho === "undefined") return null;
        const l = Despacho.lista().filter(p => p.agv === a.id && ["atribuido", "em_execucao"].includes(p.estado));
        return l.find(p => p.estado === "em_execucao") || l.sort((x, y) => (x.atribuidoEm || 0) - (y.atribuidoEm || 0))[0] || null;
    }

    /* ---------------- a faixa da frota (em cima) ---------------- */
    const NOMES_GRUPO = { livre: ["livre", "livres", "verde"], missao: ["em missão", "em missão", "azul"], carregando: ["carregando", "carregando", "ciano"],
        parado: ["parado (manual ou desligado)", "parados (manual ou desligados)", "cinza"],
        problema: ["com problema", "com problema", "vermelho"], manutencao: ["em manutenção", "em manutenção", "cinza"], offline: ["sem conexão", "sem conexão", "cinza"] };
    function htmlFrota() {
        const l = listaAttas();
        const cont = {};
        l.forEach(a => { const g = grupoDe(a); cont[g] = (cont[g] || 0) + 1; });
        const chips = Object.entries(NOMES_GRUPO).filter(([g]) => cont[g] || g === "livre" || g === "missao")
            .map(([g, [um, varios, cor]]) => `<span class="df-chip ${cor}"><b>${cont[g] || 0}</b> ${(cont[g] || 0) === 1 ? um : varios}</span>`).join("");
        const fechados = typeof TrafegoOperacao !== "undefined" ? TrafegoOperacao.ativos() : [];
        const automaticos = typeof TrafegoOperacao !== "undefined" && TrafegoOperacao.automaticos ? TrafegoOperacao.automaticos() : [];
        const nFechados = new Set(fechados.map(f => f.segmento).concat(automaticos.map(f => f.segmento))).size;
        const alarmes = typeof Alarmes !== "undefined" && Alarmes.abertos ? Alarmes.abertos().filter(x => !x.recEm) : [];
        const fc = typeof FrotaControle !== "undefined" ? FrotaControle.estado() : {};
        const pausa = Boolean(fc.pausa), lento = typeof FrotaControle !== "undefined" && FrotaControle.lentoValendo && FrotaControle.lentoValendo();
        const podeFrota = typeof FrotaControle !== "undefined" && FrotaControle.pode && FrotaControle.pode();
        return `<div class="df-numeros" role="status">${l.length ? chips : `<span class="suave">Nenhum Atta cadastrado.</span>`}
                <button type="button" class="df-chip ${nFechados ? "ambar" : ""}" data-torre="trechos" title="Controle de Tráfego, no fim desta tela"><b>${nFechados}</b> ${nFechados === 1 ? "trecho fechado" : "trechos fechados"}</button>
                <button type="button" class="df-chip ${alarmes.length ? "vermelho" : ""}" data-torre="alarmes"><b>${alarmes.length}</b> ${alarmes.length === 1 ? "alarme sem reconhecer" : "alarmes sem reconhecer"}</button>
            </div>
            <div class="df-acoes">
                ${pausa ? `<span class="pilula vermelho">Frota pausada</span>` : lento ? `<span class="pilula ambar">Devagar · ${Math.round((fc.lento || 1) * 100)}%</span>` : ""}
                ${podeFrota ? `<button type="button" class="btn btn-mini ${pausa ? "btn-primario" : ""}" data-frota-controle="${pausa ? "retomar" : "pausar"}">${pausa ? "Retomar a frota" : "Pausar a frota"}</button>
                    <button type="button" class="btn btn-mini" data-frota-controle="devagar">Modo devagar</button>` : ""}
                ${pode("trafego") ? `<button type="button" class="btn btn-mini" data-torre="fecharTrecho">Fechar um trecho</button>` : ""}
                <button type="button" class="btn btn-mini" data-torre="tv" title="Tela cheia para a TV da sala de controle">TV do Despacho</button>
            </div>`;
    }

    /* ---------------- Atta agora (ao lado do mapa) ---------------- */
    function htmlAttas() {
        const l = listaAttas();
        if (!l.length) return "";
        const podeMandar = pode("operar");
        const linhas = l.map(a => {
            const cat = categoria(a);
            const b = bateriaDe(a);
            const p = pedidoDe(a);
            const nomeM = p && typeof Despacho !== "undefined" ? Despacho.nomeMissao(p.missao) : "";
            const f = p && typeof Despacho !== "undefined" ? Despacho.faltam(p) : null;
            const conf = p && Despacho.esperaConfirmacao ? Despacho.esperaConfirmacao(p) : null;
            const berco = typeof rotinaDoAGV === "function" ? rotinaDoAGV(a).berco : "";
            const fora = foraDoMapa(a);
            const fazendo = p ? `#${p.id} ${esc(nomeM)}${f != null ? ` · termina ~${hhmm(Date.now() + f * 1000)}` : ""}`
                : a.missaoAtual ? esc(a.missaoAtual) : a.pontoAtual ? `parado em ${esc(a.pontoAtual)}` : "";
            return `<li class="da-atta ${esc(grupoDe(a))}" data-torre-atta="${esc(a.id)}" ${p ? `data-pedido-atta="${p.id}"` : ""} tabindex="0">
                <span class="da-ponto ${esc(cat.chave)}" aria-hidden="true"></span>
                <span class="da-nome"><b>${esc(a.id)}</b>${a.nome && a.nome !== a.id ? `<small>${esc(a.nome)}</small>` : ""}</span>
                <span class="da-estado"><span>${esc(cat.curto || cat.texto || "")}</span>${fazendo ? `<small>${fazendo}</small>` : ""}${conf ? `<small class="da-conf">espera a confirmação há ${Despacho.textoTempo(Math.round((Date.now() - conf) / 1000))}</small>` : ""}${fora ? `<small>fora do mapa: ${esc(fora)}</small>` : ""}</span>
                <span class="da-bat ${b ? esc(b.nivel) : ""}" title="${b && b.alerta ? esc(b.alerta) : ""}">${b ? `${b.pct}%${b.carregando ? " · carregando" : b.indo ? " · indo carregar" : ""}${b.alerta ? `<small>${esc(b.alerta)}</small>` : ""}` : `<small class="suave" title="O Atta não mandou a carga da bateria">—</small>`}</span>
                ${podeMandar && a.online && cat.chave !== "manutencao" ? `<span class="da-acoes">
                    ${berco ? `<button type="button" class="btn btn-mini" data-torre="berco" data-agv="${esc(a.id)}" title="Vai ao berço ${esc(berco)}${typeof FrotaControle !== "undefined" && FrotaControle.ocupadoDe && FrotaControle.ocupadoDe(a) ? " quando terminar o que está fazendo" : ""}">Berço</button>` : ""}
                    <button type="button" class="btn btn-mini" data-ir-ponto="${esc(a.id)}">Ir para…</button></span>` : ""}
            </li>`;
        }).join("");
        return `<div class="da-cab"><h3>Atta agora</h3><span class="suave">tocar mostra o pedido no mapa</span></div><ul class="da-lista">${linhas}</ul>`;
    }

    /* ---------------- Eciton I/O: portas, elevadores, cruzamentos ---------------- */
    // os mesmos nomes da tela Dispositivos
    const NOME_PORTA = { ABERTA: "aberta", FECHADA: "fechada", ABRINDO: "abrindo", FECHANDO: "fechando", FALHA: "em falha" };
    const NOME_ELEV = { LIVRE: "livre", CHAMANDO: "chamando a cabine", ABERTO: "porta aberta", VIAJANDO: "cabine andando", FALHA: "em falha" };
    function htmlIO() {
        const d = typeof Dispositivos !== "undefined" && Dispositivos.resumo ? Dispositivos.resumo() : [];
        const itens = [];
        d.forEach(x => {
            const off = !x.online && !x.virtual;
            x.portas.forEach(p => itens.push({ falha: Boolean(p.falha) || p.estado === "FALHA" || off, html: `<b>Porta ${esc(p.id)}</b><span>${off ? "sem conexão" : esc(NOME_PORTA[p.estado] || String(p.estado || "").toLowerCase())}${p.quem ? ` · ${esc(p.quem)}` : ""}${p.falha ? ` · ${esc(p.falha)}` : ""}</span>` }));
            x.elevadores.forEach(e => itens.push({ falha: Boolean(e.falha) || e.estado === "FALHA" || off, html: `<b>Elevador ${esc(e.id)}</b><span>${off ? "sem conexão" : esc(NOME_ELEV[e.estado] || String(e.estado || "").toLowerCase())}${e.andar ? ` · ${esc(e.andar)}` : ""}${e.dono ? ` · com o ${esc(e.dono)}` : ""}${e.falha ? ` · ${esc(e.falha)}` : ""}</span>` }));
            x.cruzamentos.forEach(c => itens.push({ falha: off, html: `<b>Cruzamento ${esc(c.id)}</b><span>${off ? "sem conexão" : c.ocupa ? `ocupado${c.agv ? ` pelo ${esc(c.agv)}` : ""}` : "livre"}</span>` }));
        });
        if (!itens.length) return "";
        itens.sort((a, b) => b.falha - a.falha);
        return `<div class="da-cab"><h3>Portas, elevadores e cruzamentos</h3><span class="suave">Eciton I/O</span></div>
            <ul class="dio-lista">${itens.map(i => `<li class="${i.falha ? "falha" : ""}">${i.html}</li>`).join("")}</ul>`;
    }

    /* ---------------- desenhar ---------------- */
    function ajustarTopo() {
        const topo = document.querySelector("header.topo");
        const fixo = topo && /sticky|fixed/.test(getComputedStyle(topo).position) ? Math.max(0, Math.round(topo.getBoundingClientRect().height)) : 0;
        const faixa = document.getElementById("alertaControleFrota");
        const extra = faixa ? Math.round(faixa.getBoundingClientRect().height) : 0;
        document.documentElement.style.setProperty("--topo-despacho", (fixo + extra) + "px");
    }
    function trocar(id, html) {
        const el = document.getElementById(id);
        if (!el) return;
        if (el.__html !== html) { el.__html = html; if (typeof ui !== "undefined" && ui.trocarHtml) ui.trocarHtml(el, html); else el.innerHTML = html; }
        el.hidden = !html;
    }
    // tela estreita (mapa em cima, pedidos embaixo): o Atta agora e o I/O vão para depois dos pedidos,
    // senão empurram a fila para fora da tela
    const ESTREITO = typeof matchMedia === "function" ? matchMedia("(max-width: 1100px)") : null;
    function posicionar() {
        const baixo = document.getElementById("despachoTorreBaixo");
        const lado = document.querySelector("#despacho .desp-lado");
        const attas = document.getElementById("despachoAttas"), io = document.getElementById("despachoIO");
        if (!baixo || !lado || !attas || !io) return;
        const destino = ESTREITO && ESTREITO.matches ? baixo : lado;
        if (attas.parentElement !== destino) destino.appendChild(attas);
        if (io.parentElement !== destino) destino.appendChild(io);
        baixo.hidden = destino !== baixo || (attas.hidden && io.hidden);
    }
    function desenhar() {
        if (!document.getElementById("despacho")?.classList.contains("ativa")) return;
        trocar("despachoFrota", htmlFrota());
        const attas = htmlAttas();
        trocar("despachoAttas", attas);
        // com o Atta agora, o "Fora do mapa" vira uma linha em cada Atta
        document.querySelector("#despacho .desp-lado")?.classList.toggle("com-torre", Boolean(attas));
        trocar("despachoIO", htmlIO());
        posicionar();
        ajustarTopo();
    }

    /* ---------------- ações ---------------- */
    async function fecharTrecho() {
        const p = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        if (!p || typeof TrafegoOperacao === "undefined") return;
        const fechados = new Set(TrafegoOperacao.ativos().map(f => f.segmento));
        const nome = id => (Planta.nomeDoPonto ? Planta.nomeDoPonto(p, id) : id);
        const segs = (p.segmentos || []).filter(s => !fechados.has(s.id) && (Planta.temFita ? Planta.temFita(s) || Planta.tipoSegmento(s) === "LATERAL" : true))
            .sort((a, b) => a.id.localeCompare(b.id, "pt-BR", { numeric: true }));
        if (!segs.length) { ui.aviso("Não há trecho aberto para fechar.", "aviso"); return; }
        const v = await ui.formulario({ titulo: "Fechar um trecho", confirmar: "Fechar o trecho",
            texto: "O Atta em missão refaz a rota no próximo ponto e as próximas missões já saem desviando. Sem outro caminho, o pedido espera. Não precisa republicar a planta.",
            campos: [{ nome: "trecho", rotulo: "Trecho", valor: segs[0].id, opcoes: segs.slice(0, 300).map(s => [s.id, `${s.id} · ${nome(s.a)} ↔ ${nome(s.b)}`]) },
                     { nome: "motivo", rotulo: "Motivo", max: 120, placeholder: "Ex.: limpeza do piso" },
                     { nome: "min", rotulo: "Reabre", tipo: "radio", valor: "60", opcoes: [["30", "em 30 min"], ["60", "em 1 h"], ["120", "em 2 h"], ["240", "em 4 h"], ["0", "quando alguém reabrir"]] }] });
        if (!v || !v.trecho) return;
        const s = Planta.segmentoPorId(p, v.trecho);
        const gemeo = s && Planta.segmentoGemeo ? Planta.segmentoGemeo(p, s) : null;
        await TrafegoOperacao.fechar(gemeo ? [v.trecho, gemeo.id] : [v.trecho], v.motivo || "", Number(v.min) || 0);
        desenhar();
    }
    async function mandarAoBerco(agvId) {
        const a = agvs[agvId];
        const berco = a && typeof rotinaDoAGV === "function" ? rotinaDoAGV(a).berco : "";
        if (!berco) { ui.aviso(`O ${agvId} não tem berço (Turnos e berços).`, "aviso"); return; }
        if (typeof FrotaControle === "undefined" || !FrotaControle.irPara) return;
        await FrotaControle.irPara(agvId, berco);
        desenhar();
    }

    document.addEventListener("click", e => {
        const b = e.target.closest("[data-torre]");
        if (b) {
            const acao = b.dataset.torre;
            if (acao === "tv" && typeof ModoTv !== "undefined") ModoTv.entrar("despacho");
            if (acao === "alarmes" && typeof mudarTela === "function") mudarTela("alarmes");
            if (acao === "trechos") document.getElementById("trafegoOperacao")?.scrollIntoView({ behavior: "smooth", block: "start" });
            if (acao === "fecharTrecho") fecharTrecho();
            if (acao === "berco") mandarAoBerco(b.dataset.agv);
            return;
        }
        // tocar no Atta: mostra o pedido dele no mapa
        const li = e.target.closest("#despachoAttas [data-torre-atta]");
        if (li && !e.target.closest("button") && li.dataset.pedidoAtta && typeof Despacho !== "undefined") Despacho.selecionar(Number(li.dataset.pedidoAtta));
    });
    document.addEventListener("keydown", e => {
        if (e.key !== "Enter") return;
        const li = e.target.closest && e.target.closest("#despachoAttas [data-torre-atta]");
        if (li && li.dataset.pedidoAtta && typeof Despacho !== "undefined") Despacho.selecionar(Number(li.dataset.pedidoAtta));
    });
    // a bateria, os estados e as portas mudam sem pedido novo
    setInterval(() => { if (visivel()) desenhar(); }, 2000);
    window.addEventListener("resize", () => { if (visivel()) ajustarTopo(); });
    if (ESTREITO) { const mudou = () => posicionar(); if (ESTREITO.addEventListener) ESTREITO.addEventListener("change", mudou); else if (ESTREITO.addListener) ESTREITO.addListener(mudou); }

    return { desenhar, bateriaDe, grupoDe, pedidoDe, htmlAttas, posicionar };
})();
if (typeof window !== "undefined") window.DespachoTorre = DespachoTorre;
