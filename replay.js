/* ============================================================
   0.37: REPLAY DO TURNO
   ============================================================
   Reproduz no mapa o que a frota fez: cada Atta passando de ponto em
   ponto (trajetos_frota), com a cor do estado (estados_frota) e os
   alarmes e pedidos do período numa lista ao lado. Linha do tempo com
   play, pausa e velocidade (×10 a ×600). Clicar num item da lista pula
   para aquele momento.
   Os dados são gravados pela tela que despacha (Registro, em indicadores.js):
   o caminho fica 30 dias na nuvem e 7 dias no navegador (sem nuvem).
*/
const Replay = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const H = 3600000;
    const VELOCIDADES = [10, 30, 60, 120, 300, 600];
    const naNuvem = () => Boolean(window.Nuvem && Nuvem.emNuvem && Nuvem.emNuvem());
    let mapa = null, dados = null, t = 0, tocando = false, vel = 60, ultimoQuadro = 0, timer = null;
    let periodo = "turnoAnterior", dia = "", deHora = "06:00", ateHora = "14:00";

    const ms = v => typeof v === "number" ? v : Date.parse(v);
    const hora = v => new Date(v).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const dataHora = v => new Date(v).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const hojeTxt = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

    // o turno do calendário que contém "t" (como nos Indicadores)
    function turnoEm(x) {
        try { const r = typeof Calendario !== "undefined" && Calendario.turnoAgora ? Calendario.turnoAgora(Calendario.atual(), x) : null; return r && r.inicioMs ? r : null; } catch (e) { return null; }
    }
    function intervalo() {
        const agora = Date.now();
        if (periodo === "turno") { const x = turnoEm(agora); return x ? { desde: x.inicioMs, ate: agora, nome: x.nome || "Turno atual" } : { desde: agora - 8 * H, ate: agora, nome: "Últimas 8 h" }; }
        if (periodo === "turnoAnterior") {
            const atual = turnoEm(agora);
            for (let x = atual ? atual.inicioMs - 60000 : agora, i = 0; i < 24 * 6; i++, x -= 10 * 60000) {
                const tr = turnoEm(x);
                if (tr && (!atual || tr.inicioMs !== atual.inicioMs)) return { desde: tr.inicioMs, ate: Math.min(tr.fimMs, agora), nome: tr.nome || "Turno anterior" };
            }
            const fim = atual ? atual.inicioMs : agora - 8 * H;
            return { desde: fim - 8 * H, ate: fim, nome: "8 h antes do turno atual" };
        }
        if (periodo === "hora") return { desde: agora - H, ate: agora, nome: "Última hora" };
        const d = dia || hojeTxt();
        const de = new Date(`${d}T${deHora}:00`).getTime(), a = new Date(`${d}T${ateHora}:00`).getTime();
        return { desde: de, ate: a > de ? Math.min(a, agora) : de + H, nome: `${new Date(de).toLocaleDateString("pt-BR")} ${deHora} às ${ateHora}` };
    }

    /* ---------------- dados ---------------- */
    async function buscar() {
        const r = intervalo();
        let trajetos = [], estados = [], alarmes = [], pedidos = [];
        if (naNuvem()) {
            const c = Nuvem.cliente(), emp = Nuvem.empresa().id;
            const de = new Date(r.desde - 30 * 60000).toISOString(), ate = new Date(r.ate).toISOString(), de0 = new Date(r.desde).toISOString();
            const [a, b, c2, d] = await Promise.all([
                c.from("trajetos_frota").select("agv, em, ponto").eq("empresa_id", emp).gte("em", de).lte("em", ate).order("em").limit(50000),
                c.from("estados_frota").select("agv, em, estado, ponto, missao").eq("empresa_id", emp).gte("em", new Date(r.desde - 12 * H).toISOString()).lte("em", ate).order("em").limit(20000),
                c.from("alarmes").select("tipo, severidade, agv, titulo, inicio, fim").eq("empresa_id", emp).gte("inicio", de0).lte("inicio", ate).order("inicio").limit(2000),
                c.from("pedidos").select("id, missao, posto, estado, agv, criado_em, concluido_em").eq("empresa_id", emp).gte("criado_em", de0).lte("criado_em", ate).order("criado_em").limit(5000)
            ]);
            if (a.error) throw a.error;
            trajetos = a.data || []; estados = b.data || []; alarmes = c2.data || []; pedidos = d.data || [];
        } else if (typeof Registro !== "undefined") {
            const l = Registro.lerLocal();
            trajetos = (l.trajetos || []).filter(x => ms(x.em) >= r.desde - 30 * 60000 && ms(x.em) <= r.ate);
            estados = (l.estados || []).filter(x => ms(x.em) >= r.desde - 12 * H && ms(x.em) <= r.ate);
        }
        const porAgv = {};
        trajetos.forEach(x => (porAgv[x.agv] = porAgv[x.agv] || { trajeto: [], estados: [] }).trajeto.push({ em: ms(x.em), ponto: x.ponto }));
        estados.forEach(x => (porAgv[x.agv] = porAgv[x.agv] || { trajeto: [], estados: [] }).estados.push({ em: ms(x.em), estado: x.estado, missao: x.missao, ponto: x.ponto }));
        // o que aconteceu (para a lista e para pular)
        const fatos = [];
        alarmes.forEach(a => fatos.push({ em: ms(a.inicio), tipo: "alarme", sev: a.severidade, texto: `${a.titulo || a.tipo}${a.agv ? " · " + a.agv : ""}` }));
        pedidos.forEach(p => fatos.push({ em: ms(p.criado_em), tipo: "pedido", texto: `Pedido #${p.id} ${p.missao}${p.posto ? " (" + p.posto + ")" : ""}${p.agv ? " → " + p.agv : ""}` }));
        Object.entries(porAgv).forEach(([agv, v]) => v.estados.filter(e => e.em >= r.desde && ["falha", "emergencia", "atencao"].includes(e.estado))
            .forEach(e => fatos.push({ em: e.em, tipo: "estado", sev: e.estado, texto: `${agv}: ${({ falha: "falha", emergencia: "emergência", atencao: "atenção" })[e.estado]}${e.ponto ? " em " + e.ponto : ""}` })));
        fatos.sort((a, b) => a.em - b.em);
        return { r, porAgv, fatos, n: trajetos.length };
    }

    /* ---------------- posição de cada Atta no instante ---------------- */
    function ultimoAte(lista, x) {
        let lo = 0, hi = lista.length - 1, r = -1;
        while (lo <= hi) { const m = (lo + hi) >> 1; if (lista[m].em <= x) { r = m; lo = m + 1; } else hi = m - 1; }
        return r;
    }
    function posicoes(planta, x) {
        const saida = [];
        Object.entries(dados.porAgv).forEach(([id, v]) => {
            const i = ultimoAte(v.trajeto, x);
            if (i < 0) return;
            const a = Planta.noPorId(planta, v.trajeto[i].ponto);
            if (!a) return;
            let px = a.x, py = a.y, ang = null;
            const prox = v.trajeto[i + 1];
            const b = prox ? Planta.noPorId(planta, prox.ponto) : null;
            if (b && prox.em - v.trajeto[i].em < 120000) {   // anda entre os dois pontos (se não ficou parado muito tempo)
                const f = Math.max(0, Math.min(1, (x - v.trajeto[i].em) / Math.max(1, prox.em - v.trajeto[i].em)));
                px = a.x + (b.x - a.x) * f; py = a.y + (b.y - a.y) * f;
                ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
            }
            const ie = ultimoAte(v.estados, x);
            const est = ie >= 0 ? v.estados[ie] : null;
            const estado = est ? ({ missao: "missao", pronto: "pronto", atencao: "atencao", falha: "falha", emergencia: "emergencia", offline: "offline", desligado: "offline", fora_turno: "offline", manutencao: "manutencao" })[est.estado] || "pronto" : "pronto";
            saida.push({ id, x: px, y: py, orientacao: ang ?? (Number(a.orientacaoChegada) || 0), estado, rotulo: `${id}${est && est.missao ? " · " + est.missao : ""}`, amb: a.amb });
        });
        return saida;
    }

    /* ---------------- tela ---------------- */
    function abrir() {
        const caixa = document.getElementById("replayConteudo");
        if (!caixa) return;
        if (!caixa.dataset.montado) montar(caixa);
        if (!dados) carregar();
    }
    function montar(caixa) {
        caixa.dataset.montado = "1";
        caixa.innerHTML = `
            <div class="barra-acoes replay-barra">
                <div class="grupo-segmentado" role="tablist" aria-label="Período">
                    ${[["hora", "Última hora"], ["turno", "Turno atual"], ["turnoAnterior", "Turno anterior"], ["dia", "Dia e horário…"]].map(([k, n]) => `<button type="button" data-rp-periodo="${k}" class="${periodo === k ? "ativo" : ""}" aria-pressed="${periodo === k}">${n}</button>`).join("")}
                </div>
                <div class="grupo replay-dia" ${periodo === "dia" ? "" : "hidden"}>
                    <input type="date" data-rp="dia" value="${esc(dia || hojeTxt())}" max="${hojeTxt()}" aria-label="Dia">
                    <input type="time" data-rp="de" value="${esc(deHora)}" aria-label="De"> <span class="suave">às</span> <input type="time" data-rp="ate" value="${esc(ateHora)}" aria-label="Até">
                    <button type="button" class="btn btn-mini" data-rp-acao="carregar">Ver</button>
                </div>
            </div>
            <div class="replay-corpo">
                <section class="card replay-mapa-card"><div id="replayMapa" class="replay-mapa"></div></section>
                <aside class="card replay-lista" aria-label="O que aconteceu"><div class="card-header"><h2>O que aconteceu</h2><span id="replayContagem"></span></div><ol id="replayFatos"></ol></aside>
            </div>
            <section class="card replay-tempo">
                <button type="button" class="btn btn-primario replay-play" data-rp-acao="play" aria-label="Tocar">▶</button>
                <input type="range" id="replayLinha" min="0" max="1000" value="0" step="1" aria-label="Linha do tempo">
                <b id="replayHora" class="mono">--:--:--</b>
                <label class="campo-inline">Velocidade <select data-rp="vel">${VELOCIDADES.map(v => `<option value="${v}" ${v === vel ? "selected" : ""}>× ${v}</option>`).join("")}</select></label>
            </section>
            <p class="suave replay-nota" id="replayNota"></p>`;
        mapa = MapaSVG.criar(document.getElementById("replayMapa"), { rota: false, rastro: true, outros: true, mostrarTags: false, rotulos: true, grade: false, nome: "replay", tresD: false });
    }

    async function carregar() {
        parar();
        const nota = document.getElementById("replayNota");
        if (nota) nota.textContent = "Carregando…";
        try { dados = await buscar(); }
        catch (e) { dados = null; if (nota) nota.textContent = "Não deu para carregar: " + (window.Nuvem ? Nuvem.traduzirErro(e) : e.message); return; }
        const planta = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        if (mapa && planta) { mapa.definirPlanta(planta); mapa.ajustar(); }
        t = dados.r.desde;
        const nAgv = Object.keys(dados.porAgv).filter(k => dados.porAgv[k].trajeto.length).length;
        if (nota) nota.textContent = dados.n
            ? `${dados.r.nome}: ${dataHora(dados.r.desde)} até ${dataHora(dados.r.ate)} · ${nAgv} Atta · ${dados.n} passagens por pontos. O caminho é gravado pela tela que despacha (fica ${naNuvem() ? "30 dias" : "7 dias neste navegador"}).`
            : `${dados.r.nome}: sem caminho gravado nesse período. O replay usa o que a tela que despacha grava a partir da versão 0.37 (supervisório ou tablet de posto abertos).`;
        desenharFatos();
        quadro();
    }

    function desenharFatos() {
        const ol = document.getElementById("replayFatos");
        if (!ol || !dados) return;
        const l = dados.fatos.slice(0, 400);
        document.getElementById("replayContagem").textContent = `${dados.fatos.length} ${dados.fatos.length === 1 ? "item" : "itens"}`;
        ol.innerHTML = l.length ? l.map((f, i) => `<li class="replay-fato ${f.tipo} ${esc(f.sev || "")}"><button type="button" data-rp-ir="${i}"><span class="mono">${hora(f.em)}</span> ${esc(f.texto)}</button></li>`).join("")
            : `<li class="suave">Nenhum alarme, falha ou pedido no período.</li>`;
    }

    function quadro() {
        if (!dados || !mapa) return;
        const planta = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        if (!planta) return;
        const lista = posicoes(planta, t);
        mapa.agvs = lista;
        // rastro: os últimos 2 minutos de cada um
        mapa.rastros = {};
        Object.entries(dados.porAgv).forEach(([id, v]) => {
            const pts = v.trajeto.filter(p => p.em <= t && p.em >= t - 120000).map(p => Planta.noPorId(planta, p.ponto)).filter(Boolean).map(n => ({ x: n.x, y: n.y }));
            const agora = lista.find(a => a.id === id);
            if (agora) pts.push({ x: agora.x, y: agora.y });
            if (pts.length > 1) mapa.rastros[id] = pts;
        });
        mapa.desenhar();
        const r = dados.r, linha = document.getElementById("replayLinha");
        if (linha && document.activeElement !== linha) linha.value = String(Math.round((t - r.desde) / Math.max(1, r.ate - r.desde) * 1000));
        const h = document.getElementById("replayHora");
        if (h) h.textContent = hora(t);
        // a lista acompanha: destaca o último que já aconteceu
        const ol = document.getElementById("replayFatos");
        if (ol) {
            const k = ultimoAte(dados.fatos, t);
            ol.querySelectorAll(".agora").forEach(x => x.classList.remove("agora"));
            const li = k >= 0 && k < 400 ? ol.children[k] : null;
            if (li) li.classList.add("agora");
        }
    }

    function passo(agora) {
        if (!tocando) return;
        const dt = ultimoQuadro ? agora - ultimoQuadro : 0;
        ultimoQuadro = agora;
        t = Math.min(dados.r.ate, t + dt * vel);
        quadro();
        if (t >= dados.r.ate) { parar(); return; }
        timer = requestAnimationFrame(passo);
    }
    function tocar() {
        if (!dados) return;
        if (t >= dados.r.ate) t = dados.r.desde;
        tocando = true; ultimoQuadro = 0;
        const b = document.querySelector('[data-rp-acao="play"]');
        if (b) { b.textContent = "❚❚"; b.setAttribute("aria-label", "Pausar"); }
        timer = requestAnimationFrame(passo);
    }
    function parar() {
        tocando = false;
        if (timer) cancelAnimationFrame(timer);
        timer = null;
        const b = document.querySelector('[data-rp-acao="play"]');
        if (b) { b.textContent = "▶"; b.setAttribute("aria-label", "Tocar"); }
    }
    function irPara(x) { if (!dados) return; t = Math.max(dados.r.desde, Math.min(dados.r.ate, x)); quadro(); }

    document.addEventListener("click", ev => {
        const c = ev.target.closest("#replayConteudo");
        if (!c) return;
        const p = ev.target.closest("[data-rp-periodo]");
        if (p) {
            periodo = p.dataset.rpPeriodo;
            c.querySelectorAll("[data-rp-periodo]").forEach(b => { b.classList.toggle("ativo", b === p); b.setAttribute("aria-pressed", b === p); });
            c.querySelector(".replay-dia").hidden = periodo !== "dia";
            if (periodo !== "dia") carregar();
            return;
        }
        const a = ev.target.closest("[data-rp-acao]");
        if (a && a.dataset.rpAcao === "play") { tocando ? parar() : tocar(); return; }
        if (a && a.dataset.rpAcao === "carregar") { carregar(); return; }
        const ir = ev.target.closest("[data-rp-ir]");
        if (ir && dados) { parar(); irPara(dados.fatos[Number(ir.dataset.rpIr)].em - 5000); }
    });
    document.addEventListener("input", ev => {
        if (ev.target.id === "replayLinha" && dados) { parar(); irPara(dados.r.desde + Number(ev.target.value) / 1000 * (dados.r.ate - dados.r.desde)); }
    });
    document.addEventListener("change", ev => {
        const k = ev.target.closest("#replayConteudo [data-rp]")?.dataset.rp;
        if (!k) return;
        if (k === "vel") vel = Number(ev.target.value) || 60;
        if (k === "dia") dia = ev.target.value;
        if (k === "de") deHora = ev.target.value || deHora;
        if (k === "ate") ateHora = ev.target.value || ateHora;
    });

    return { abrir, carregar, posicoes, tocar, parar, irPara, dados: () => dados, instante: () => t, definirPeriodo: p => { periodo = p; } };
})();
if (typeof window !== "undefined") window.Replay = Replay;
