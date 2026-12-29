/* ============================================================
   DEMONSTRAÇÃO DO ABASTECIMENTO (0.42): a Metalúrgica Orion
   ============================================================
   Uma fábrica fictícia grande (120 × 80 m, 24 postos em 4 linhas, 6 Atta virtuais) para
   apresentar o Eciton sem planta de cliente. Só no navegador (modo local ou o link de
   demonstração): nada vai para a nuvem.
     carregar()   troca os dados deste navegador pela Orion e recarrega a página
     o roteiro    pedidos dos tablets de tempos em tempos, um urgente e uma linha parada
     supermercado automático: esvazia os carrinhos que voltam, monta pela lista (inclusive
                  as vazias que chegaram) e marca "Carrinho pronto"; para a vaga que
                  alguém abriu no Almoxarifado (para mostrar à mão)
     o painel     atalhos para o Almoxarifado, o Despacho, a Programação e o tablet de
                  qualquer posto; ligar/desligar o roteiro e o supermercado; velocidade.
   Os dados ficam no localStorage, como no modo local. */
const Demonstracao = (function () {
    "use strict";

    const CHAVE = "demoOrion";                 // "1" = a demonstração está carregada neste navegador
    const CHAVE_ESTADO = "demoOrionEstado";
    const VELOCIDADE = 4;
    const esc = t => (typeof ui !== "undefined" && ui.escapar ? ui.escapar(String(t ?? "")) : String(t ?? ""));
    const agora = () => Date.now();
    const local = () => !window.Nuvem || !Nuvem.emNuvem || !Nuvem.emNuvem();
    const ativa = () => { try { return localStorage.getItem(CHAVE) === "1" && local(); } catch (e) { return false; } };
    const PE = () => (typeof PlantaExemplo !== "undefined" ? PlantaExemplo : null);
    const hhmm = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

    function lerEstado() {
        try { return Object.assign({ roteiro: true, auto: true, log: [], proxPedido: 0, proxUrgente: 0, proxParada: 0 }, JSON.parse(localStorage.getItem(CHAVE_ESTADO) || "{}")); }
        catch (e) { return { roteiro: true, auto: true, log: [] }; }
    }
    let estado = lerEstado();
    const gravarEstado = () => { try { localStorage.setItem(CHAVE_ESTADO, JSON.stringify(estado)); } catch (e) { /* sem espaço */ } };
    function registrar(texto) {
        estado.log = [`${hhmm(agora())} ${texto}`].concat(estado.log || []).slice(0, 30);
        gravarEstado();
        desenharPainel();
    }

    /* ---------------- carregar a Orion ---------------- */
    const CHAVES_LIMPAR = ["plantaAGV2", "plantaAGV2Publicada", "missoesAGV", "postosFrota", "programacoesFrota", "almoxFrota", "pedidosFrota", "agvsFrota",
        "agvSelecionado", "configOperacao", "calendarioFabrica", "historicoFrota", "manutencoesFrota", "almGuiaCarga", "pedidosSemInternet", "guardadosRecusados", CHAVE_ESTADO];
    function dados() {
        const pe = PE();
        const planta = pe.orion();
        const postos = pe.orionPostos();
        const almox = pe.orionAlmox();
        // o relógio da retirada já rodando: os postos vencem aos poucos (a primeira retirada em ~1 min)
        const t = agora();
        const comRetirada = postos.filter(p => p.fluxos.some(f => f.modo === "reposicao" && f.retiradaMin !== 0));
        comRetirada.forEach((p, i) => { const m = p.fluxos[0].retiradaMin || 15; almox.retiradas[p.id] = t - (m * 60000) + (60000 + i * 50000); });
        // o que já está acontecendo quando a demonstração abre: dois pedidos do tablet e as vazias de dois postos
        const pn = (id, k) => postos.find(p => p.id === id).fluxos[0].partNumbers[k];
        const rep = (id, o) => Object.assign({ id: ++almox.seqR, posto: id, origem: "tablet", bandejas: 1, itens: [], urgente: false, estado: "aberto", viagem: null, motivo: "",
            criadoPor: `Posto ${id}`, criadoEm: t, entregueEm: null, modo: "reposicao", fluxo: postos.find(p => p.id === id).fluxos[0].id, parada: false, paradaEm: null,
            paradaFim: null, paradaPor: "", falta: "", faltaEm: null, primeira: false, vaziasEm: null }, o);
        almox.reposicoes.push(
            rep("A2", { itens: [pn("A2", 1), pn("A2", 4)], criadoEm: t - 6 * 60000 }),
            rep("B4", { itens: [pn("B4", 0)], criadoEm: t - 3 * 60000 }),
            rep("A4", { origem: "vazias", criadoPor: "Retirada das vazias", vaziasEm: t - 9 * 60000, criadoEm: t - 2 * 60000 }),
            rep("B2", { origem: "vazias", criadoPor: "Retirada das vazias", vaziasEm: t - 8 * 60000, criadoEm: t - 2 * 60000 }));
        // a programação já rodando: o último pedido de cada botão programado, para os próximos saírem espalhados (não todos juntos)
        const progs = pe.orionProgramacoes(postos);
        const lista = [];
        progs.forEach((g, i) => {
            const posto = postos.find(x => x.id === g.posto);
            const f = posto.fluxos[0];
            const missao = g.missao === "TROCA" ? `${f.id}-T1` : g.missao;
            const ciclo = g.modo === "consumo" ? g.dura_min : g.intervalo_min;
            // o consumo desconta a viagem e a folga: começa mais para trás
            const fim = t - (ciclo - (g.modo === "consumo" ? 7 + i * 3 : 1.5 + i * 1.3)) * 60000;
            lista.push({ id: i + 1, missao, posto: g.posto, agvFixo: null, prioridade: 1, urgente: false, urgentePor: null, estado: "concluido", agv: "E" + (1 + (i % 6)), motivo: "",
                eta: null, vinculo: null, criadoPor: "Programação", criadoEm: fim - 4 * 60000, atribuidoEm: fim - 4 * 60000, iniciadoEm: fim - 3.5 * 60000, concluidoEm: fim,
                origem: "programado", devidoEm: null, acabaEm: null, adiantado: false, carga: "", referencia: "", externoId: null });
        });
        return {
            plantaAGV2Publicada: planta, plantaAGV2: planta, missoesAGV: pe.orionMissoes(), postosFrota: postos,
            programacoesFrota: progs, almoxFrota: almox, pedidosFrota: { seq: lista.length, lista },
            configOperacao: { valores: { retiradaVaziasMin: { v: 15, por: "demonstração", em: t }, prazoPedidoMin: { v: 20, por: "demonstração", em: t } }, ciclos: {} }
        };
    }
    function gravarDados() {
        try {
            CHAVES_LIMPAR.forEach(k => localStorage.removeItem(k));
            Object.keys(localStorage).filter(k => /^agvVirtual(Nvs|Arquivos|Mundo)_/.test(k)).forEach(k => localStorage.removeItem(k));
            Object.entries(dados()).forEach(([k, v]) => localStorage.setItem(k, JSON.stringify(v)));
            PE().orionFrota().forEach(f => localStorage.setItem("agvVirtualMundo_" + f.id, JSON.stringify({ velocidade: VELOCIDADE })));
            localStorage.setItem(CHAVE, "1");
            localStorage.setItem("demoOrionFrota", "criar");
            localStorage.setItem("tourVisto", "1");
            return true;
        } catch (e) { console.error(e); return false; }
    }
    async function carregar(perguntar = true) {
        if (!local()) { ui.aviso("A demonstração só abre sem a nuvem (modo local ou link de demonstração), para não mexer nos dados da sua empresa.", "aviso"); return; }
        if (perguntar && !(await ui.confirmar({ titulo: "Abrir a demonstração do abastecimento?",
            texto: "A Metalúrgica Orion (fictícia): 120 × 80 m, 24 postos em 4 linhas, supermercado com 3 vagas e 6 Atta virtuais, com pedidos acontecendo sozinhos. A planta, os postos e os dados deste navegador são trocados pelos da demonstração. Nada vai para a nuvem.",
            confirmar: "Abrir a demonstração" }))) return;
        if (!gravarDados()) { ui.aviso("Não deu para gravar a demonstração neste navegador (sem espaço?).", "erro"); return; }
        try { sessionStorage.setItem("demoOrionRecarregou", "1"); } catch (e) { /* ignora */ }
        location.reload();
    }

    /* ---------------- a frota virtual ---------------- */
    async function criarFrota() {
        if (typeof AgvVirtual === "undefined" || typeof criarAGV !== "function") return;
        const planta = plantaPublicada();
        if (!planta || planta.nome !== PE().NOME_ORION) return;
        for (const f of PE().orionFrota()) {
            if (!agvs[f.id]) {
                agvs[f.id] = criarAGV(f.id, f.nome);
                agvs[f.id].virtual = true;
                if (typeof Modelos === "undefined" || Modelos.porId(f.modelo)) agvs[f.id].modelo = f.modelo;
                const no = Planta.noPorId(planta, f.ponto);
                if (no) agvs[f.id].virtualPose = { x: no.x, y: no.y, orientacao: no.orientacaoChegada ?? 0, ponto: no.id };
            }
        }
        // os Atta que não são da Orion (cadastros antigos deste navegador) saem da demonstração
        const daOrion = new Set(PE().orionFrota().map(f => f.id));
        Object.keys(agvs).filter(id => !daOrion.has(id)).forEach(id => { try { if (agvs[id].virtual) AgvVirtual.desligar(id); } catch (e) { /* ignora */ } delete agvs[id]; });
        if (typeof salvarAgvsFrota === "function") salvarAgvsFrota();
        if (typeof renderizarFrota === "function") renderizarFrota();
        for (const f of PE().orionFrota()) {
            try {
                await AgvVirtual.ligar(f.id);
                const no = Planta.noPorId(planta, f.ponto);
                // começa no berço, com a posição conhecida (o Eciton já sabe onde ele está)
                if (no) setTimeout(() => { try { AgvVirtual.posicionar(f.id, no.x, no.y, no.orientacaoChegada ?? 0, true); } catch (e) { /* ignora */ } }, 1200);
            } catch (e) { console.warn("AGV virtual", f.id, e.message); }
        }
        // automático: o despacho manda pedidos para eles
        setTimeout(() => PE().orionFrota().forEach(f => { try { AgvVirtual.alternar(f.id, AgvVirtual.BITS.SELETORA, true); AgvVirtual.pulsar(f.id, AgvVirtual.BITS.START, 300); } catch (e) { /* ignora */ } }), 2500);
        setTimeout(() => velocidade(estado.velocidade || VELOCIDADE), 3000);
        try { localStorage.removeItem("demoOrionFrota"); } catch (e) { /* ignora */ }
        registrar("6 Atta virtuais ligados, em automático");
    }
    function velocidade(v) {
        estado.velocidade = v; gravarEstado();
        if (typeof AgvVirtual === "undefined" || !AgvVirtual.instancias) return;
        Object.values(AgvVirtual.instancias).forEach(inst => { if (inst && inst.mundo) inst.mundo.velocidade = v; });
        desenharPainel();
    }
    // garante que os Atta da Orion estão ligados e em automático (depois de recarregar a página)
    function conferirFrota() {
        if (typeof AgvVirtual === "undefined") return;
        PE().orionFrota().forEach(f => {
            const a = agvs[f.id];
            if (a && a.virtual && a.online && a.modo && a.modo !== "AUTOMATICO" && !a.emergencia) {
                try { AgvVirtual.alternar(f.id, AgvVirtual.BITS.SELETORA, true); AgvVirtual.pulsar(f.id, AgvVirtual.BITS.START, 300); } catch (e) { /* ignora */ }
            }
        });
    }

    /* ---------------- o roteiro ---------------- */
    const postosRep = () => Despacho.postos().filter(p => p.ativo !== false && (p.fluxos || []).some(f => f.modo === "reposicao"));
    const sortear = l => l[Math.floor(Math.random() * l.length)];
    function pnsSorteados(p, n) {
        const l = (p.partNumbers || []).slice();
        const r = [];
        while (l.length && r.length < n) r.push(l.splice(Math.floor(Math.random() * l.length), 1)[0]);
        return r;
    }
    async function pedidoDoTablet(urgente = false) {
        const livres = postosRep().filter(p => !Almox.reposicoes().some(r => r.posto === p.id && r.estado === "aberto" && (urgente ? r.urgente : true)));
        const p = sortear(livres.length ? livres : postosRep());
        if (!p) return;
        const f = p.fluxos.find(x => x.modo === "reposicao");
        const itens = pnsSorteados(p, urgente ? 1 : 1 + Math.floor(Math.random() * 3));
        const r = await Almox.pedirReposicao(p.id, 1, itens, "tablet", null, { fluxo: f.id, urgente });
        if (r.ok) registrar(`${p.nome}: ${urgente ? "URGENTE " : ""}pediu ${itens.map(i => i.pn).join(", ")} pelo tablet`);
    }
    async function linhaParada() {
        const ps = postosRep().filter(p => !Almox.reposicoes().some(r => r.posto === p.id && r.parada && !r.paradaFim));
        const p = sortear(ps);
        if (!p) return;
        const f = p.fluxos.find(x => x.modo === "reposicao");
        const aberto = Almox.reposicoes().find(r => r.posto === p.id && r.estado === "aberto");
        if (!aberto) await Almox.pedirReposicao(p.id, 1, pnsSorteados(p, 1), "tablet", null, { fluxo: f.id });
        const r = await Almox.linhaParada(p.id, f.id, null);
        if (r.ok) registrar(`${p.nome}: LINHA PARADA (o líder marcou no tablet)`);
    }
    async function passoRoteiro() {
        if (!estado.roteiro) return;
        const t = agora();
        if (!estado.proxPedido) estado.proxPedido = t + 40000;
        if (!estado.proxUrgente) estado.proxUrgente = t + 3 * 60000;
        if (!estado.proxParada) estado.proxParada = t + 7 * 60000;
        if (t >= estado.proxPedido) { estado.proxPedido = t + 45000 + Math.random() * 40000; gravarEstado(); await pedidoDoTablet(false); }
        if (t >= estado.proxUrgente) { estado.proxUrgente = t + 8 * 60000 + Math.random() * 4 * 60000; gravarEstado(); await pedidoDoTablet(true); }
        if (t >= estado.proxParada) { estado.proxParada = t + 15 * 60000 + Math.random() * 10 * 60000; gravarEstado(); await linhaParada(); }
    }

    /* ---------------- o supermercado automático ---------------- */
    // Um passo de cada vez (para dar para acompanhar na tela): esvaziar um carrinho que voltou,
    // pôr o próximo cartão da lista no carrinho (as vazias com os part numbers vistos nas caixas)
    // ou marcar "Carrinho pronto".
    let ultimoAuto = 0, iniciouEm = Date.now();
    async function passoSupermercado() {
        // os primeiros 20 s sem mexer: dá para ver a lista do jeito que a demonstração abriu
        if (!estado.auto || typeof Almox === "undefined" || agora() - ultimoAuto < 7000 || agora() - iniciouEm < 20000) return;
        ultimoAuto = agora();
        const aberta = Almox.vagaAberta ? Almox.vagaAberta() : null;
        // a troca: o carrinho que chegou vazio fica pronto em ~40 s
        for (const p of Despacho.lista().filter(x => x.estado === "preparando" && agora() - x.criadoEm > 40000)) {
            const r = await Despacho.marcarPronto(p.id);
            if (r && r.ok) { registrar(`Supermercado: carrinho da ${Despacho.postos().find(q => q.id === p.posto)?.nome || p.posto} pronto`); return; }
        }
        const vs = Almox.vagas().filter(v => v.id !== aberta);
        const voltou = vs.find(v => v.estado === "vazias");
        if (voltou) { const r = await Almox.definirVaga(voltou.id, voltou.carrinho, "montando"); if (r.ok) registrar(`Supermercado: tirou as vazias do carrinho ${voltou.carrinho} (${voltou.nome})`); return; }
        const viagemDe = v => (v.viagem ? Almox.viagemPorId(v.viagem) : null);
        const v = vs.find(x => x.estado === "montando" && (viagemDe(x)?.fila || []).length) || vs.find(x => x.estado === "montando" && x.carrinho);
        if (!v) return;
        const via = viagemDe(v);
        const fila = via ? via.fila.slice() : [];
        const cap = Almox.capacidade(v.carrinho);
        const lista = Almox.itensDaFila().filter(x => x.tipo === "rep" && x.r.estado === "aberto" && (!x.sup || !v.supermercado || x.sup === v.supermercado));
        const prox = lista.find(x => !fila.some(b => b.posto === x.posto) && fila.length + x.r.bandejas <= cap);
        const urgenteNaFila = fila.some(b => { const r = b.reposicao && Almox.reposicoes().find(o => o.id === b.reposicao); return r && (r.urgente || r.parada); });
        const montandoHa = via ? agora() - (via.criadoEm || agora()) : 0;
        if (prox && !(urgenteNaFila && fila.length >= 1 && prox.nivel < 2)) {
            const r0 = prox.r;
            if (r0.vaziasEm && !r0.itens.some(i => i.de === "vazia")) {
                const p = Despacho.postos().find(q => q.id === r0.posto);
                const vistos = pnsSorteados(p || {}, 1 + Math.floor(Math.random() * 3)).filter(i => !r0.itens.some(j => j.pn === i.pn)).map(i => Object.assign({}, i, { de: "vazia", qtd: 1 }));
                await Almox.reposicaoMontagem(r0.id, r0.itens.concat(vistos), r0.bandejas);
            }
            for (let i = 0; i < r0.bandejas; i++) fila.push({ posto: r0.posto, reposicao: r0.id });
            const ordenada = Almox.ordenarFila(fila, null);
            const r = await Almox.montar(v.id, { carrinho: v.carrinho, circuito: "", saida: null, fila: ordenada, pronto: false });
            if (r.ok) registrar(`Supermercado: bandeja de ${p_nome(r0.posto)} no carrinho ${v.carrinho}${r0.vaziasEm && !r0.itens.some(i => i.de !== "vazia") ? " (pelas vazias que chegaram)" : ""}`);
            return;
        }
        if (fila.length && (fila.length >= cap || !prox || urgenteNaFila || montandoHa > 90000)) {
            const recolher = Almox.recolherPara(v, fila, v.carrinho, via?.id ?? null);
            const r = await Almox.montar(v.id, { carrinho: v.carrinho, circuito: "", saida: null, fila, pronto: true, recolher });
            if (r.ok) registrar(`Supermercado: carrinho ${v.carrinho} pronto (${fila.length} bandeja${fila.length > 1 ? "s" : ""}${recolher.length ? `; recolhe as vazias de ${recolher.map(p_nome).join(", ")}` : ""})`);
        }
    }
    const p_nome = id => Despacho.postos().find(p => p.id === id)?.nome || id;

    /* ---------------- o painel ---------------- */
    let minimizado = false, abertoEm = 0;
    function desenharPainel() {
        if (!ativa()) { document.getElementById("demoPainel")?.remove(); document.getElementById("demoAba")?.remove(); return; }
        let el = document.getElementById("demoPainel");
        if (!el) {
            el = document.createElement("aside");
            el.id = "demoPainel"; el.className = "demo-painel"; el.setAttribute("aria-label", "Demonstração");
            document.body.appendChild(el);
            const aba = document.createElement("button");
            aba.id = "demoAba"; aba.type = "button"; aba.className = "btn btn-primario demo-aba"; aba.textContent = "Demonstração"; aba.hidden = true;
            aba.dataset.demo = "mostrar";
            document.body.appendChild(aba);
        }
        el.hidden = minimizado;
        document.getElementById("demoAba").hidden = !minimizado;
        if (minimizado) return;
        const ps = typeof Despacho !== "undefined" ? Despacho.postos() : [];
        const linhas = [["A", "Linha 1 · Chicotes"], ["B", "Linha 2 · Painéis"], ["C", "Linha 3 · Estamparia"], ["D", "Linha 4 · Solda, pintura e embalagem"]];
        const sel = document.getElementById("demoPosto")?.value || "A1";
        const v = estado.velocidade || VELOCIDADE;
        el.innerHTML = `<h3>Metalúrgica Orion <span class="tag">SIMULAÇÃO</span></h3>
            <p>Fábrica fictícia: 24 postos, 6 Atta virtuais. Nada daqui vai para a nuvem.</p>
            <div class="demo-sec"><span>Abrir</span><div class="demo-botoes">
                <button type="button" class="btn btn-mini" data-demo="tela" data-tela="almoxarifado">Almoxarifado</button>
                <button type="button" class="btn btn-mini" data-demo="tela" data-tela="despacho">Despacho</button>
                <button type="button" class="btn btn-mini" data-demo="tela" data-tela="programacao">Programação</button>
                <button type="button" class="btn btn-mini" data-demo="tela" data-tela="postos">Postos</button>
                <button type="button" class="btn btn-mini" data-demo="tela" data-tela="controlePlanta">Planta</button>
                <button type="button" class="btn btn-mini" data-demo="tv" title="O mapa com os Atta andando, a fila e o que está em andamento, em tela cheia (Esc sai)">Mapa ao vivo (TV)</button></div></div>
            <div class="demo-sec"><span>Tablet do posto</span>
                <select id="demoPosto" aria-label="Posto">${linhas.map(([l, nome]) => `<optgroup label="${esc(nome)}">${ps.filter(p => p.id.startsWith(l) && !/V\d$/.test(p.id)).map(p => `<option value="${esc(p.id)}" ${p.id === sel ? "selected" : ""}>${esc(p.id)} · ${esc(p.nome)}${(p.fluxos || []).some(f => f.modo === "reposicao") ? (Almox.retiradaMin(p.id) ? " (com retirada)" : " (só tablet)") : ""}</option>`).join("")}</optgroup>`).join("")}</select>
                <div class="demo-botoes"><button type="button" class="btn btn-mini btn-primario" data-demo="tablet">Abrir o tablet</button></div></div>
            <div class="demo-sec"><span>Acontecer agora</span><div class="demo-botoes">
                <button type="button" class="btn btn-mini" data-demo="pedido">Pedido de tablet</button>
                <button type="button" class="btn btn-mini" data-demo="urgente">Urgente</button>
                <button type="button" class="btn btn-mini" data-demo="parada">Linha parada</button></div></div>
            <div class="demo-sec"><span>Simulação</span>
                <label class="demo-linha"><span>Pedidos sozinhos (roteiro)</span><input type="checkbox" data-demo="roteiro" ${estado.roteiro ? "checked" : ""}></label>
                <label class="demo-linha"><span>Supermercado automático</span><input type="checkbox" data-demo="auto" ${estado.auto ? "checked" : ""}></label>
                <div class="demo-linha"><span>Velocidade dos Atta</span><span class="demo-botoes">${[1, 4, 8].map(n => `<button type="button" class="btn btn-mini ${n === v ? "btn-primario" : ""}" data-demo="vel" data-v="${n}" aria-pressed="${n === v}">${n}×</button>`).join("")}</span></div>
                <small class="suave">O supermercado automático deixa em paz a vaga que você abrir no Almoxarifado: dá para montar à mão.</small></div>
            <div class="demo-log" aria-live="polite">${(estado.log || []).slice(0, 12).map(l => `<div>${esc(l)}</div>`).join("") || "<div>—</div>"}</div>
            <div class="demo-sec"><div class="demo-botoes">
                <button type="button" class="btn btn-mini" data-demo="minimizar">Recolher o painel</button>
                <button type="button" class="btn btn-mini" data-demo="recomecar">Recomeçar</button></div></div>`;
    }
    document.addEventListener("click", async e => {
        const b = e.target.closest("[data-demo]");
        if (!b || !(b.closest("#demoPainel") || b.id === "demoAba")) return;
        const a = b.dataset.demo;
        if (a === "mostrar") { minimizado = false; abertoEm = agora(); desenharPainel(); return; }
        if (a === "minimizar") { minimizado = true; desenharPainel(); return; }
        // abrir uma tela recolhe o painel (fica só o botão "Demonstração" no canto)
        if (a === "tv") { if (typeof ModoTv !== "undefined") { document.body.classList.remove("tela-posto"); ModoTv.entrar("despacho"); minimizado = true; desenharPainel(); } return; }
        if (a === "tela") { document.body.classList.remove("tela-posto"); mudarTela(b.dataset.tela); minimizado = true; desenharPainel(); return; }
        if (a === "tablet") { const id = document.getElementById("demoPosto")?.value; if (id && typeof TelaPosto !== "undefined") { TelaPosto.abrir([id]); minimizado = true; desenharPainel(); } return; }
        if (a === "pedido") { await pedidoDoTablet(false); return; }
        if (a === "urgente") { await pedidoDoTablet(true); return; }
        if (a === "parada") { await linhaParada(); return; }
        if (a === "vel") { velocidade(Number(b.dataset.v) || VELOCIDADE); return; }
        if (a === "recomecar") { await carregar(true); return; }
    });
    document.addEventListener("change", e => {
        const c = e.target.closest("#demoPainel [data-demo]");
        if (!c) return;
        if (c.dataset.demo === "roteiro") { estado.roteiro = c.checked; gravarEstado(); registrar(c.checked ? "roteiro ligado" : "roteiro parado"); }
        if (c.dataset.demo === "auto") { estado.auto = c.checked; gravarEstado(); registrar(c.checked ? "supermercado automático ligado" : "supermercado à mão"); }
    });

    /* ---------------- início ---------------- */
    async function iniciar() {
        // o link de demonstração (?demo=) abre direto na Orion
        if (window.Nuvem && Nuvem.modo && Nuvem.modo() === "demo" && !ativa()) {
            let jaFoi = false;
            try { jaFoi = sessionStorage.getItem("demoOrionRecarregou") === "1"; } catch (e) { /* ignora */ }
            if (!jaFoi && PE() && PE().orion) { gravarDados(); try { sessionStorage.setItem("demoOrionRecarregou", "1"); } catch (e) { /* ignora */ } location.reload(); return; }
        }
        // na nuvem: some qualquer resto de demonstração deste navegador
        if (!local()) { try { if (localStorage.getItem(CHAVE)) { localStorage.removeItem(CHAVE); localStorage.removeItem(CHAVE_ESTADO); localStorage.removeItem("demoOrionFrota"); } } catch (e) { /* ignora */ } return; }
        if (!ativa()) return;
        const planta = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        if (!planta || planta.nome !== PE().NOME_ORION) { try { localStorage.removeItem(CHAVE); } catch (e) { /* ignora */ } return; }
        document.body.classList.add("demo-orion");
        iniciouEm = agora();
        estado = lerEstado();
        let criar = false;
        try { criar = localStorage.getItem("demoOrionFrota") === "criar"; } catch (e) { /* ignora */ }
        if (criar) { await criarFrota(); if (typeof mudarTela === "function") mudarTela("almoxarifado"); registrar("demonstração aberta"); }
        else setTimeout(() => velocidade(estado.velocidade || VELOCIDADE), 3000);
        desenharPainel();
        setInterval(() => { if (!document.hidden) { passoRoteiro().catch(e => console.warn(e)); passoSupermercado().catch(e => console.warn(e)); } }, 2000);
        setInterval(conferirFrota, 15000);
        // o tablet do posto ocupa a tela toda: o painel recolhe sozinho (fica o botão "Demonstração")
        setInterval(() => { if (!minimizado && document.body.classList.contains("tela-posto") && agora() - abertoEm > 4000) { minimizado = true; desenharPainel(); } }, 1000);
        // trocar de tela pelo menu também recolhe o painel (ele cobriria a direita da tela)
        document.addEventListener("click", ev => { if (!minimizado && ev.target.closest && ev.target.closest(".sidebar .menu-item[data-tela]") && document.getElementById("demoPainel")) { minimizado = true; desenharPainel(); } });
    }
    setTimeout(() => { iniciar().catch(e => console.error("Demonstração:", e)); }, 800);

    return { carregar, ativa, criarFrota, velocidade, dados, estado: () => estado, passoSupermercado: () => { ultimoAuto = 0; return passoSupermercado(); }, pedidoDoTablet, linhaParada, desenharPainel };
})();
if (typeof window !== "undefined") window.Demonstracao = Demonstracao;
