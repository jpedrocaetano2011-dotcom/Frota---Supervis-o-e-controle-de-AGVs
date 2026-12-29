/* ============================================================
   0.37: MODO TV
   ============================================================
   Para a TV grande no chão de fábrica: sem menu, letras grandes, só
   leitura. O mapa com os Atta ao vivo, um cartão por Atta (estado,
   missão, bateria), a fila de pedidos, os números do dia e os alarmes
   abertos. Entra pelo menu (Operação › Modo TV) ou pelo endereço com
   #tv no fim; sai com Esc ou com o botão (aparece ao mexer o mouse).
   0.41: o Modo TV do Despacho (#tv-despacho, botão "TV do Despacho"), para a
   TV da sala de controle: o mapa, a faixa de urgentes, a fila com a posição
   e o motivo, o que está em andamento (quando termina, quem espera a
   confirmação no posto) e o que pede atenção.
*/
const ModoTv = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    let mapa = null, ativo = false, timerMapa = null, timerLista = null, timerMouse = null, telaAntes = "visaoGeral", variante = "geral";
    const HASH = { geral: "#tv", despacho: "#tv-despacho" };

    function montar() {
        const caixa = document.getElementById("tvConteudo");
        if (!caixa || caixa.dataset.montado === variante) return caixa;
        caixa.dataset.montado = variante;
        const lado = variante === "despacho" ? `
                    <section class="tv-bloco"><h2>Na fila</h2><ol class="tv-fila" id="tvFila"></ol></section>
                    <section class="tv-bloco"><h2>Em andamento</h2><ol class="tv-andamento" id="tvAndamento"></ol></section>
                    <section class="tv-bloco tv-alarmes-bloco"><h2>Atenção</h2><ol class="tv-alarmes" id="tvAtencao"></ol></section>` : `
                    <section class="tv-bloco"><h2>Frota</h2><div class="tv-frota" id="tvFrota"></div></section>
                    <section class="tv-bloco"><h2>Pedidos na fila</h2><ol class="tv-pedidos" id="tvPedidos"></ol></section>
                    <section class="tv-bloco tv-alarmes-bloco"><h2>Alarmes abertos</h2><ol class="tv-alarmes" id="tvAlarmes"></ol></section>`;
        caixa.innerHTML = `
            <header class="tv-topo">
                <div class="tv-marca"><b id="tvEmpresa"></b><span id="tvPlanta" class="suave"></span></div>
                <div class="tv-numeros" id="tvNumeros"></div>
                <div class="tv-relogio mono" id="tvRelogio">--:--</div>
                <button type="button" class="btn btn-mini tv-sair" data-tv="sair">Sair do modo TV (Esc)</button>
            </header>
            <div id="tvFaixaUrgentes" hidden></div>
            <div class="tv-corpo ${variante === "despacho" ? "tv-despacho" : ""}">
                <section class="tv-mapa"><div id="tvMapa"></div></section>
                <aside class="tv-lado">${lado}
                </aside>
            </div>`;
        mapa = MapaSVG.criar(document.getElementById("tvMapa"), { rota: false, rastro: true, outros: true, mostrarTags: false, rotulos: true, grade: false, nome: "tv", tresD: false, zoomRoda: false });
        return caixa;
    }

    function marcadores(dt = 250) {
        return Object.values(typeof agvs === "object" ? agvs : {}).map(agv => {
            if (typeof Manutencao !== "undefined" && Manutencao.foraDaLinha(agv)) return null;
            const pose = typeof poseEstimadaAGV === "function" ? (typeof poseSuavizada === "function" ? poseSuavizada(agv, poseEstimadaAGV(agv), dt) : poseEstimadaAGV(agv)) : null;
            if (!pose) return null;
            const cat = typeof categoriaEstadoAGV === "function" ? categoriaEstadoAGV(agv) : { chave: "pronto" };
            return Object.assign({}, pose, { id: agv.id, rotulo: `${agv.id}${agv.missaoAtual ? " · " + agv.missaoAtual : ""}`, estado: cat.chave,
                carga: typeof garraCarregada === "function" && garraCarregada(agv), modulo: typeof Modelos !== "undefined" ? Modelos.modulo(agv) : null });
        }).filter(Boolean);
    }

    function desenharMapa() {
        if (!ativo || !mapa) return;
        const planta = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        if (planta && mapa.planta !== planta) { mapa.definirPlanta(planta); mapa.ajustar(); }
        mapa.agvs = marcadores();
        mapa.desenhar();
        ultimoCompleto = performance.now();
    }
    // 0.42.1: os Atta andam a cada quadro (~25 por segundo, só a camada deles); o mapa todo, 1 vez por segundo
    let ultimoCompleto = 0, quadroTv = null;
    function animar() {
        if (quadroTv) return;
        let ultimo = 0;
        const quadro = agora => {
            if (!ativo || !mapa) { quadroTv = null; return; }
            if (agora - ultimoCompleto >= 1000) desenharMapa();
            else if (agora - ultimo >= 40 && mapa.desenharAgvs) {
                const dt = ultimo ? Math.min(200, agora - ultimo) : 40;
                mapa.agvs = marcadores(dt);
                mapa.desenharAgvs();
                ultimo = agora;
            }
            quadroTv = requestAnimationFrame(quadro);
        };
        quadroTv = requestAnimationFrame(quadro);
    }

    function inicioDoDia() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
    const tempo = s => (typeof Despacho !== "undefined" && Despacho.textoTempo ? Despacho.textoTempo(Math.max(0, s)) : `${Math.round(s / 60)} min`);
    const hhmm = ms => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    // 0.41: a TV do Despacho
    function desenharDespacho() {
        const t = typeof Despacho !== "undefined" && Despacho.resumoTorre ? Despacho.resumoTorre() : { fila: [], andamento: [], preparando: [], ordens: [], atencao: [] };
        const fila = document.getElementById("tvFila");
        if (fila) fila.innerHTML = t.fila.length ? t.fila.slice(0, 10).map(x => `<li class="${x.parada ? "parada" : x.urgente ? "urgente" : ""}">
                <span class="tv-pos">${x.posicao}º</span><b>${esc(x.nomePosto || x.posto || "Despacho")}</b><span>${esc(x.nome)}</span>
                <span class="suave">${esc(x.prioridade)} · esperando ${tempo(x.esperaS)}${x.motivoPosicao && x.motivoPosicao.toLowerCase() !== String(x.prioridade).toLowerCase() ? ` · ${esc(x.motivoPosicao)}` : ""}</span></li>`).join("")
            + (t.fila.length > 10 ? `<li class="suave">e mais ${t.fila.length - 10}</li>` : "") : `<li class="suave">Fila vazia.</li>`;
        const and = document.getElementById("tvAndamento");
        if (and) and.innerHTML = t.andamento.length ? t.andamento.slice(0, 8).map(x => `<li class="${x.confirmacaoDesde ? "confirma" : x.parada ? "parada" : x.urgente ? "urgente" : ""}">
                <b>${esc(x.agv || "")}</b><span>${esc(x.nomePosto && !String(x.nome || "").startsWith(x.nomePosto) ? x.nomePosto + " · " : "")}${esc(x.nome)}</span>
                <span class="suave">${x.confirmacaoDesde ? `esperando a confirmação no posto há ${tempo(Math.round((Date.now() - x.confirmacaoDesde) / 1000))}` : x.faltamS != null ? `termina ~${hhmm(Date.now() + x.faltamS * 1000)}` : x.estado === "atribuido" ? "a caminho" : "em execução"}</span></li>`).join("")
            + (t.andamento.length > 8 ? `<li class="suave">e mais ${t.andamento.length - 8}</li>` : "") : `<li class="suave">Nenhum Atta em pedido.</li>`;
        const at = document.getElementById("tvAtencao");
        const prep = t.preparando.length ? [{ cor: "", texto: `${t.preparando.length} pedido${t.preparando.length > 1 ? "s" : ""} no almoxarifado` }] : [];
        const l = t.atencao.concat(prep);
        if (at) at.innerHTML = l.length ? l.slice(0, 6).map(x => `<li class="${esc(x.cor)}"><span>${esc(x.texto)}</span></li>`).join("") : `<li class="suave">Nada pedindo atenção.</li>`;
        const lista = Object.values(typeof agvs === "object" ? agvs : {});
        const livres = typeof DespachoTorre !== "undefined" ? lista.filter(a => DespachoTorre.grupoDe(a) === "livre").length : 0;
        const paradas = t.fila.concat(t.andamento, t.preparando).filter(x => x.parada).length;
        const n = document.getElementById("tvNumeros");
        if (n) n.innerHTML = `<div class="${paradas ? "alerta" : ""}"><b>${paradas}</b><span>linha${paradas === 1 ? "" : "s"} parada${paradas === 1 ? "" : "s"}</span></div>
            <div><b>${t.fila.length}</b><span>na fila</span></div><div><b>${t.andamento.length}</b><span>em andamento</span></div>
            <div><b>${livres}/${lista.length}</b><span>Atta livres</span></div>`;
    }
    function desenharListas() {
        if (!ativo) return;
        const r = document.getElementById("tvRelogio");
        if (r) r.textContent = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        const e = document.getElementById("tvEmpresa");
        if (e) e.textContent = window.Nuvem && Nuvem.emNuvem && Nuvem.emNuvem() ? (Nuvem.empresa()?.nome || "") : "Eciton";
        const pl = document.getElementById("tvPlanta");
        if (pl && typeof plantaPublicada === "function") pl.textContent = (variante === "despacho" ? "Despacho · " : "") + (plantaPublicada()?.nome || "");
        if (variante === "despacho") { desenharDespacho(); return; }
        // frota
        const lista = Object.values(typeof agvs === "object" ? agvs : {}).sort((a, b) => String(a.id).localeCompare(String(b.id), "pt-BR", { numeric: true }));
        const frota = document.getElementById("tvFrota");
        if (frota) frota.innerHTML = lista.length ? lista.map(agv => {
            const cat = typeof categoriaEstadoAGV === "function" ? categoriaEstadoAGV(agv) : { chave: "offline", texto: "" };
            const bat = agv.bateriaStatus?.pct ?? agv.bateria;
            return `<div class="tv-atta ${esc(cat.chave)}"><b>${esc(agv.id)}</b><span>${esc(cat.curto || cat.texto || "")}</span>
                <small>${agv.missaoAtual ? esc(agv.missaoAtual) + " · " : ""}${Number.isFinite(Number(bat)) && bat !== null ? `${Math.round(bat)} %` : ""}</small></div>`;
        }).join("") : `<p class="suave">Nenhum Atta cadastrado.</p>`;
        // pedidos e números do dia
        const pedidos = typeof Despacho !== "undefined" ? Despacho.lista() : [];
        const ativos = pedidos.filter(p => ["pendente", "atribuido", "em_execucao"].includes(p.estado)).sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || a.id - b.id);
        const ol = document.getElementById("tvPedidos");
        const nomeEstado = { pendente: "esperando", atribuido: "a caminho", em_execucao: "em execução" };
        if (ol) ol.innerHTML = ativos.length ? ativos.slice(0, 8).map(p => `<li class="${p.urgente ? "urgente" : ""}"><b>${esc(p.missao)}</b><span>${esc(p.posto || "")}</span><span class="suave">${esc(nomeEstado[p.estado] || p.estado)}${p.agv ? " · " + esc(p.agv) : ""}</span></li>`).join("")
            + (ativos.length > 8 ? `<li class="suave">e mais ${ativos.length - 8}</li>` : "") : `<li class="suave">Fila vazia.</li>`;
        const hoje = inicioDoDia();
        const feitos = pedidos.filter(p => p.estado === "concluido" && (p.concluidoEm || 0) >= hoje);
        const media = feitos.length ? feitos.reduce((t, p) => t + Math.max(0, (p.concluidoEm || 0) - (p.criadoEm || 0)), 0) / feitos.length / 60000 : null;
        const trabalhando = lista.filter(a => (typeof categoriaEstadoAGV === "function" ? categoriaEstadoAGV(a).chave : "") === "missao").length;
        const abertos = typeof Alarmes !== "undefined" && Alarmes.abertos ? Alarmes.abertos() : [];
        const n = document.getElementById("tvNumeros");
        if (n) n.innerHTML = `<div><b>${feitos.length}</b><span>entregas hoje</span></div><div><b>${media === null ? "—" : Math.round(media) + " min"}</b><span>do pedido à entrega</span></div>
            <div><b>${trabalhando}/${lista.length}</b><span>Atta em missão</span></div><div class="${abertos.length ? "alerta" : ""}"><b>${abertos.length}</b><span>alarmes abertos</span></div>`;
        const al = document.getElementById("tvAlarmes");
        if (al) al.innerHTML = abertos.length ? abertos.slice(0, 6).map(a => `<li class="${esc(typeof Alarmes.corSev === "function" ? Alarmes.corSev(a.sev) : "")}"><b>${esc(a.titulo || a.tipo)}</b><span class="suave">${a.agv ? esc(a.agv) + " · " : ""}desde ${new Date(a.inicio).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span></li>`).join("") : `<li class="suave">Nenhum.</li>`;
    }

    function entrar(qual) {
        const nova = qual === "despacho" ? "despacho" : "geral";
        if (ativo && nova === variante) return;
        if (ativo) { variante = nova; montar(); desenharListas(); setTimeout(() => { if (mapa) { mapa.ajustado = false; mapa.ajustar(); } desenharMapa(); }, 50); if (location.hash !== HASH[variante]) history.replaceState(null, "", HASH[variante]); return; }
        variante = nova;
        montar();
        ativo = true;
        telaAntes = (() => { try { return localStorage.getItem("telaAtual") || "visaoGeral"; } catch (e) { return "visaoGeral"; } })();
        document.body.classList.add("modo-tv");
        document.getElementById("tv")?.classList.add("ativa");
        document.querySelectorAll(".tela.ativa").forEach(t => { if (t.id !== "tv") t.classList.remove("ativa"); });
        if (document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
        if (location.hash !== HASH[variante]) history.replaceState(null, "", HASH[variante]);
        desenharListas();
        setTimeout(() => { if (mapa) { mapa.ajustado = false; mapa.ajustar(); } desenharMapa(); }, 50);
        animar();
        timerLista = setInterval(desenharListas, 3000);
        mexeu();
    }
    function sair() {
        if (!ativo) return;
        ativo = false;
        clearInterval(timerLista);
        if (quadroTv) { cancelAnimationFrame(quadroTv); quadroTv = null; }
        document.body.classList.remove("modo-tv", "tv-mouse");
        document.getElementById("tv")?.classList.remove("ativa");
        if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
        if (location.hash === "#tv" || location.hash === "#tv-despacho") history.replaceState(null, "", location.pathname + location.search);
        if (typeof mudarTela === "function") mudarTela(variante === "despacho" ? "despacho" : telaAntes === "tv" ? "visaoGeral" : telaAntes);
    }
    // o botão de sair aparece ao mexer o mouse e some depois de 3 s
    function mexeu() {
        if (!ativo) return;
        document.body.classList.add("tv-mouse");
        clearTimeout(timerMouse);
        timerMouse = setTimeout(() => document.body.classList.remove("tv-mouse"), 3000);
    }

    document.addEventListener("keydown", ev => { if (ativo && ev.key === "Escape") sair(); });
    document.addEventListener("mousemove", mexeu, { passive: true });
    document.addEventListener("click", ev => { if (ev.target.closest('[data-tv="sair"]')) sair(); });
    window.addEventListener("hashchange", () => { if (location.hash === "#tv") entrar("geral"); else if (location.hash === "#tv-despacho") entrar("despacho"); else if (ativo) sair(); });
    // abriu já com #tv (ou #tv-despacho)
    if (location.hash === "#tv" || location.hash === "#tv-despacho") setTimeout(() => entrar(location.hash === "#tv-despacho" ? "despacho" : "geral"), 300);

    return { entrar, sair, ativo: () => ativo, variante: () => variante, desenharListas, desenharMapa };
})();
if (typeof window !== "undefined") window.ModoTv = ModoTv;
