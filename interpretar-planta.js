/* ============================================================
   INTERPRETAR A PLANTA EM 3D (0.25)
   ============================================================
   O DXF chega 2D. Aqui os BLOCOS do AutoCAD (máquina, pilar, rack...) e
   as formas soltas (retângulos, círculos) viram objetos do layout, com
   tamanho, posição e giro do desenho — e por isso aparecem no 3D e são
   OBSTÁCULO para a fita (os tipos sólidos da biblioteca).

   1. Agrupa: cada bloco pelo nome; formas soltas pela camada + forma.
   2. Sugere o tipo: pelo perfil do cliente (o que ele já escolheu antes),
      depois pelo nome do bloco/camada (pilar, cnc, rack, esteira...) e,
      sem nome que ajude, pela forma (círculo pequeno = pilar, comprido e
      fino = parede, ~1 m de fundo e comprido = prateleira...).
   3. Mostra a tabela para conferir, com a prévia em 3D ao lado.
   4. Gera os objetos (os gerados antes por este passo são trocados) e
      guarda as escolhas no perfil do cliente.
*/
const InterpretarPlanta = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    // 0.28: o que é desenho de apoio (marcação, legenda, cota, mobília pequena) não vira objeto
    const IGNORAVEIS = /defpoints|demarc|legenda|\bcota|(^|[^a-z])dimens|texto|\btext|hach|tracejad|localiza|\binfo\b|carimbo|selo|moldura|cadeira|chair|cal[cç]ada|tapete|vegeta|arvore|árvore|planta.?baixa|viewport|^am_(?![01]$)|_clayer|hidden|aresta/i;
    const REGRAS = [
        [/operador|operator|funcion[aá]rio/i, "PESSOA"],
        [/pilar|column|coluna|\bcol\b|pillar/i, "PILAR"], [/cnc|usinag|machining/i, "CNC"], [/torno|lathe/i, "TORNO"], [/prensa|press\b/i, "PRENSA"],
        [/injet|injection/i, "INJETORA"], [/robo|robot/i, "CELULA_ROBO"], [/solda|weld/i, "SOLDA"], [/esteira|conveyor|transportador/i, "ESTEIRA"],
        [/porta.?palete|pallet.?rack|\brack/i, "PORTA_PALETE"], [/flow/i, "FLOW_RACK"], [/prat|estante|shelf/i, "PRATELEIRA"], [/palete|pallet/i, "PALETE"],
        [/inspe/i, "INSPECAO"], [/banc|bench|mesa|table/i, "BANCADA"], [/posto|workstation|estac/i, "POSTO"], [/carreg|charger/i, "CARREGADOR"],
        [/doca|dock/i, "DOCA"], [/escrit|office|sala\b/i, "ESCRITORIO"], [/portao|port[ãa]o|gate/i, "PORTAO"], [/porta|door/i, "PORTA"],
        [/grade|fence|alambrado/i, "GRADE"], [/empilhad|forklift/i, "EMPILHADEIRA"], [/pessoa|person|people|human/i, "PESSOA"],
        [/maq|m[áa]quina|machine|equip/i, "MAQUINA"], [/parede|wall|alvenaria|muro/i, "PAREDE"]
    ];
    // 0.30: AM_0/AM_1 (contorno do AutoCAD Mechanical) e "Visible" (projeção de sólidos) são desenho de verdade
    const IGNORAR = "IGNORAR", AUTO = "AUTO", ABRIR = "ABRIR";
    const MALHA_MIN = 6;      // a partir daqui, "pilar pela forma" exige estar numa malha

    function porNome(texto) {
        const r = REGRAS.find(([re]) => re.test(String(texto || "")));
        return r ? r[1] : null;
    }
    const ehApoio = texto => IGNORAVEIS.test(String(texto || ""));

    // 0.28: pilar de verdade está numa malha de vãos grandes: tem outro igual na mesma
    // coluna (mesmo x) a 3 m ou mais, e outro na mesma fila (mesmo y) a 3 m ou mais.
    // Válvulas, vasos e peças de bancada se alinham também, mas bem juntinhas.
    function alinhados(itens, tol = 0.1, vao = 3) {
        const ok = new Set();
        if (itens.length < 4) return ok;
        const marca = (eixo, outro) => {
            const ord = itens.map((o, i) => i).sort((a, b) => itens[a][eixo] - itens[b][eixo]);
            const sim = new Uint8Array(itens.length);
            let ini = 0;
            for (let k = 1; k <= ord.length; k++) {
                if (k < ord.length && itens[ord[k]][eixo] - itens[ord[k - 1]][eixo] <= tol) continue;
                // ord[ini..k-1] é uma "coluna": vale para quem tem outro dela a >= vao de distância
                if (k - ini >= 2) {
                    let menor = Infinity, maior = -Infinity;
                    for (let j = ini; j < k; j++) { const v = itens[ord[j]][outro]; if (v < menor) menor = v; if (v > maior) maior = v; }
                    for (let j = ini; j < k; j++) { const v = itens[ord[j]][outro]; if (Math.max(v - menor, maior - v) >= vao) sim[ord[j]] = 1; }
                }
                ini = k;
            }
            return sim;
        };
        const sx = marca("x", "y"), sy = marca("y", "x");
        itens.forEach((o, i) => { if (sx[i] && sy[i]) ok.add(o); });
        return ok;
    }
    // sem nome que ajude: pela forma (m)
    function porForma(o) {
        const L = Math.max(o.w, o.h), l = Math.min(o.w, o.h);
        if (o.f === "CIRC") return o.w >= 0.25 && o.w <= 1.2 ? "PILAR" : IGNORAR;   // e só se alinhado (porFormaItem)
        if (L < 0.2) return IGNORAR;
        if (L <= 1.0 && l >= 0.15 && L / l < 1.6) return "PILAR";
        if (l < 0.3 && L >= 2) return "PAREDE";
        if (l >= 0.4 && l <= 1.3 && L / l >= 2.5 && L <= 30) return "PRATELEIRA";
        if (L <= 12 && l >= 0.5) return "MAQUINA";
        return IGNORAR;
    }

    /* ---------------- perfil do cliente ---------------- */
    function chavePerfil() {
        try { if (window.Nuvem && Nuvem.empresa && Nuvem.empresa()) return "perfilInterpretacao:" + (Nuvem.empresa().id || Nuvem.empresa().codigo); } catch (e) { /* sem nuvem */ }
        return "perfilInterpretacao:local";
    }
    function lerPerfil(planta) {
        let p = {};
        try { p = JSON.parse(localStorage.getItem(chavePerfil()) || "{}") || {}; } catch (e) { p = {}; }
        return Object.assign({}, planta?.perfilInterpretacao || {}, p);   // o deste navegador vale mais
    }
    function guardarPerfil(planta, escolhas) {
        const atual = lerPerfil(planta);
        Object.assign(atual, escolhas);
        try { localStorage.setItem(chavePerfil(), JSON.stringify(atual)); } catch (e) { /* cheio */ }
        if (planta) planta.perfilInterpretacao = atual;   // vai com a planta (e para a nuvem)
    }

    /* ---------------- grupos ---------------- */
    function grupos(planta) {
        const d = planta?.desenho;
        if (!d || !Array.isArray(d.objetos) || !d.objetos.length) return [];
        const usoCamada = Object.fromEntries((d.camadas || []).map(c => [c.nome, c.uso]));
        const perfil = lerPerfil(planta);
        const mapa = new Map();
        // 0.30: blocos grandes que têm o de dentro guardado podem ser abertos
        const comFilhos = new Set(d.objetos.filter(o => o.pai).map(o => o.pai));
        d.objetos.forEach(o => {
            if (usoCamada[o.c] === "oculta") return;
            const chave = o.f === "BLOCO" ? `b:${o.b}` : `c:${o.c}|${o.f}`;
            if (!mapa.has(chave)) mapa.set(chave, { chave, rotulo: o.f === "BLOCO" ? o.b : `${o.f === "CIRC" ? "Círculos" : "Retângulos"} na camada ${o.c}`, forma: o.f, camada: o.c, itens: [] });
            mapa.get(chave).itens.push(o);
        });
        return [...mapa.values()].map(g => {
            const ws = g.itens.map(o => Math.max(o.w, o.h)).sort((a, b) => a - b), hs = g.itens.map(o => Math.min(o.w, o.h)).sort((a, b) => a - b);
            const mid = a => a[Math.floor(a.length / 2)];
            g.tamanho = { w: mid(ws), h: mid(hs) };
            g.abre = g.itens.filter(o => o.k && comFilhos.has(o.k)).length;
            g.dentro = g.itens.filter(o => o.pai).length;
            const nome = g.forma === "BLOCO" ? (porNome(g.rotulo) || porNome(g.camada)) : porNome(g.camada);
            const apoio = !nome && (g.forma === "BLOCO" ? ehApoio(g.rotulo) && ehApoio(g.camada) || ehApoio(g.rotulo) : ehApoio(g.camada));
            g.origem = perfil[g.chave] ? "perfil" : nome ? "nome" : apoio ? "apoio" : "forma";
            g.alinhados = alinhados(g.itens);
            let sug = perfil[g.chave] || nome || (apoio ? IGNORAR : g.forma === "BLOCO" ? porForma({ f: "RET", w: g.tamanho.w, h: g.tamanho.h }) : AUTO);
            // pela forma, "pilar" só se o grupo forma uma malha (senão é válvula, vaso, mesa redonda...)
            if (g.origem === "forma" && sug === "PILAR" && g.itens.length >= MALHA_MIN && g.alinhados.size < g.itens.length * 0.5) sug = IGNORAR;
            if (g.origem === "forma" && sug === AUTO && !g.itens.some(o => porFormaItem(o, g) !== IGNORAR)) sug = IGNORAR;
            // 0.30: bloco grande (estoque, mezanino, célula inteira) que ia ser ignorado ou virar um caixote só: abre
            if (g.abre && !perfil[g.chave] && (sug === IGNORAR || g.origem === "forma" || g.origem === "apoio")) sug = ABRIR;
            g.sugestao = sug;
            return g;
        }).sort((a, b) => b.itens.length - a.itens.length);
    }

    // objetos do layout para a planta, com as escolhas { chave: tipo }
    function porFormaItem(o, g) {
        const t = porForma(o);
        // grupo grande: só os alinhados numa malha; poucos (1 a 5): vale a forma
        return t === "PILAR" && g && g.alinhados && g.itens.length >= MALHA_MIN && !g.alinhados.has(o) ? IGNORAR : t;
    }

    /* ---------------- 0.31: textos do desenho ---------------- */
    // texto que é nome (não cota, número solto, código de 1 letra)
    const textoUtil = t => t && t.length >= 2 && t.length <= 60 && /[a-zà-ú]{2}/i.test(t) && !/^[\d\s.,x×Ø°±%+\-/=()mMcC]+$/.test(t) && !/^(n[ºo°]?\s*)?\d+$/i.test(t);
    const cacheTextos = new WeakMap();
    function indiceTextos(d) {
        if (!d || !Array.isArray(d.textos) || !d.textos.length) return null;
        let r = cacheTextos.get(d);
        if (r && r.n === d.textos.length) return r;
        const C = 2, grade = new Map();
        d.textos.forEach((t, i) => {
            const cam = d.camadas[t.c];
            if (!textoUtil(t.t) || (cam && cam.visivel === false)) return;
            const k = Math.floor(t.x / C) + "," + Math.floor(t.y / C);
            let l = grade.get(k); if (!l) grade.set(k, l = []); l.push(i);
        });
        r = { n: d.textos.length, C, grade };
        cacheTextos.set(d, r);
        return r;
    }
    // o texto dentro do retângulo (desenho: centro, w, h, giro em graus), com folga; o mais perto do centro
    function textoEm(d, x, y, w, h, r = 0, folga = 0.4) {
        const ix = indiceTextos(d);
        if (!ix) return null;
        const R = Math.hypot(w, h) / 2 + folga, C = ix.C;
        const a = -r * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
        let melhor = null, dMelhor = Infinity;
        for (let gx = Math.floor((x - R) / C); gx <= Math.floor((x + R) / C); gx++)
            for (let gy = Math.floor((y - R) / C); gy <= Math.floor((y + R) / C); gy++)
                (ix.grade.get(gx + "," + gy) || []).forEach(i => {
                    const t = d.textos[i], dx = t.x - x, dy = t.y - y;
                    const u = dx * ca - dy * sa, v = dx * sa + dy * ca;
                    if (Math.abs(u) > w / 2 + folga || Math.abs(v) > h / 2 + folga) return;
                    const dist = Math.hypot(u, v) - (Math.abs(u) <= w / 2 && Math.abs(v) <= h / 2 ? 100 : 0) - Math.min(1, t.h || 0) * 0.01;   // dentro ganha; empate: letra maior
                    if (dist < dMelhor) { dMelhor = dist; melhor = t.t; }
                });
        return melhor;
    }

    function gerar(planta, lista, escolhas) {
        const d = planta.desenho;
        const novos = [];
        const nomeBase = g => (g.forma === "BLOCO" ? g.rotulo : "").slice(0, 40);
        const prox = (() => { let n = 0; planta.layout.forEach(o => { const m = /^L(\d+)$/.exec(o.id); if (m) n = Math.max(n, Number(m[1])); }); return () => "L" + String(++n).padStart(2, "0"); })();
        // 0.30: o de dentro de um bloco só vira objeto se o bloco foi aberto (ou ignorado)
        const doPai = new Map();
        lista.forEach(g => { const esc = escolhas[g.chave] || g.sugestao; g.itens.forEach(o => { if (o.k) doPai.set(o.k, esc); }); });
        const paiVira = o => o.pai && doPai.has(o.pai) && ![IGNORAR, ABRIR].includes(doPai.get(o.pai));
        lista.forEach(g => {
            const escolha = escolhas[g.chave] || g.sugestao;
            if (escolha === IGNORAR || escolha === ABRIR) return;
            g.itens.forEach(o => {
                if (paiVira(o)) return;
                let tipo = escolha === AUTO ? porFormaItem(o, g) : escolha;
                // 0.31: o texto escrito no desenho (ex.: "PRENSA 200T") dá o nome e, se o tipo veio só da forma, o tipo
                // (só texto DENTRO do objeto; parede, pilar e porta não ganham nome de texto vizinho)
                const texto = ["PAREDE", "PILAR", "PORTA", "PORTAO"].includes(tipo) ? null : textoEm(d, o.x, o.y, o.w, o.h, o.r, 0);
                if (texto && (escolha === AUTO || (g.origem === "forma" && escolha === g.sugestao))) { const t2 = porNome(texto); if (t2 && t2 !== IGNORAR && !["PAREDE", "PILAR"].includes(t2)) tipo = t2; }
                if (tipo === IGNORAR || !Planta.TIPOS_LAYOUT[tipo]) return;
                const c = Dxf.paraPlanta(d, o.x, o.y);
                const e = d.escala || 1;
                // o lado maior do objeto vai na "largura" da biblioteca
                const deitado = o.w >= o.h;
                novos.push({ id: prox(), tipo, nome: (texto || nomeBase(g)).slice(0, 40), x: Planta.arred(c.x, 3), y: Planta.arred(c.y, 3),
                    largura: Planta.arred(Math.max(0.05, (deitado ? o.w : o.h) * e), 3), profundidade: Planta.arred(Math.max(0.05, (deitado ? o.h : o.w) * e), 3),
                    rotacao: Planta.arred((((o.r + (deitado ? 0 : 90) + (d.rotacao || 0)) % 360) + 360) % 360, 2), origemDxf: g.chave });
            });
        });
        return novos;
    }

    /* ---------------- tela de conferência ---------------- */
    function abrir(planta, aoAplicar) {
        const lista = grupos(planta);
        if (!lista.length) { ui.aviso("Este desenho não tem blocos nem retângulos/círculos soltos para interpretar (importe o DXF de novo para ler os blocos).", "aviso"); return; }
        const tipos = Object.entries(Planta.TIPOS_LAYOUT).map(([k, t]) => [k, t.nome]);
        const escolhas = Object.fromEntries(lista.map(g => [g.chave, g.sugestao]));
        const fundo = document.createElement("div");
        fundo.className = "modal-overlay ativo";
        const opcoes = (g, atual) => [[IGNORAR, "— ignorar —"]].concat(g.abre ? [[ABRIR, "— abrir: o que tem dentro —"]] : []).concat(g.forma === "BLOCO" ? [] : [[AUTO, "pela forma (cada um)"]]).concat(tipos)
            .map(([v, t]) => `<option value="${v}" ${v === atual ? "selected" : ""}>${esc(t)}</option>`).join("");
        const origens = { perfil: "do perfil do cliente", nome: "pelo nome", forma: "pela forma", apoio: "desenho de apoio (marcação, legenda, mobília)" };
        fundo.innerHTML = `
            <div class="modal interp-modal" role="dialog" aria-modal="true" aria-labelledby="interpTitulo">
                <div class="modal-cabecalho"><div><h2 id="interpTitulo">Interpretar a planta em 3D</h2>
                    <span class="suave">${lista.reduce((s, g) => s + g.itens.length, 0)} elementos em ${lista.length} grupos · confira o tipo de cada grupo</span></div></div>
                <div class="modal-corpo interp-corpo">
                    <div class="interp-tabela-caixa"><table class="interp-tabela">
                        <thead><tr><th>Grupo</th><th>Qtd.</th><th>Tamanho típico</th><th>Vira</th></tr></thead>
                        <tbody>${lista.map(g => `<tr>
                            <td><b>${esc(g.rotulo)}</b><small class="suave">${g.forma === "BLOCO" ? `bloco · camada ${esc(g.camada)}` : "forma solta"} · ${origens[g.origem]}${g.abre ? ` · <b>bloco grande: dá para abrir</b>` : ""}${g.dentro ? ` · ${g.dentro} dentro de blocos grandes` : ""}</small></td>
                            <td class="mono">${g.itens.length}</td>
                            <td class="mono">${g.tamanho.w.toFixed(2).replace(".", ",")} × ${g.tamanho.h.toFixed(2).replace(".", ",")} m</td>
                            <td><select data-interp="${esc(g.chave)}" aria-label="Tipo de ${esc(g.rotulo)}">${opcoes(g, g.sugestao)}</select></td></tr>`).join("")}</tbody>
                    </table></div>
                    <div class="interp-previa"><div class="interp-previa-3d" id="interpPrevia"></div><p class="suave interp-resumo" id="interpResumo"></p></div>
                </div>
                <div class="modal-acoes">
                    <label class="config-chave interp-lembrar"><input type="checkbox" id="interpLembrar" checked><span>Lembrar para este cliente (o próximo DXF já vem assim)</span></label>
                    <button type="button" class="btn" data-r="0">Cancelar</button>
                    <button type="button" class="btn btn-primario" data-r="1">Gerar objetos</button>
                </div>
            </div>`;
        document.body.appendChild(fundo);
        let vista = null, timer = null;
        const resumo = fundo.querySelector("#interpResumo");
        const previa = () => {
            const novos = gerar(planta, lista, escolhas);
            const porTipo = {};
            novos.forEach(o => { porTipo[o.tipo] = (porTipo[o.tipo] || 0) + 1; });
            resumo.textContent = novos.length ? `${novos.length} objetos: ` + Object.entries(porTipo).map(([t, n]) => `${n} ${Planta.TIPOS_LAYOUT[t].nome.toLowerCase()}`).join(", ") + ". Os sólidos viram obstáculo para a fita." : "Nada para gerar.";
            if (!vista) return;
            const copia = Planta.clonar(planta);
            copia.layout = copia.layout.filter(o => !o.origemDxf).concat(novos);
            try { vista.atualizar({ planta: copia, agvs: [] }); } catch (e) { console.error(e); }
        };
        const agendar = () => { clearTimeout(timer); timer = setTimeout(previa, 150); };
        if (typeof Planta3D !== "undefined" && Planta3D.suportado()) {
            Planta3D.criar(fundo.querySelector("#interpPrevia"), {}).then(v => { vista = v; try { v.vista("iso"); } catch (e) { /* ignora */ } previa(); })
                .catch(() => { fundo.querySelector("#interpPrevia").innerHTML = `<p class="suave">Sem 3D neste navegador: confira pela lista.</p>`; });
        } else fundo.querySelector("#interpPrevia").innerHTML = `<p class="suave">Sem 3D neste navegador: confira pela lista.</p>`;
        previa();
        fundo.addEventListener("change", e => { const s = e.target.closest("[data-interp]"); if (s) { escolhas[s.dataset.interp] = s.value; agendar(); } });
        const fechar = () => { clearTimeout(timer); try { vista && vista.destruir(); } catch (e) { /* ignora */ } fundo.remove(); };
        fundo.addEventListener("click", e => {
            const b = e.target.closest("[data-r]");
            if (!b) return;
            if (b.dataset.r === "1") {
                const novos = gerar(planta, lista, escolhas);
                const lembrar = fundo.querySelector("#interpLembrar").checked;
                fechar();
                aoAplicar(novos, lembrar ? escolhas : null);
            } else fechar();
        });
    }

    return { grupos, gerar, abrir, porNome, porForma, ehApoio, textoEm, textoUtil, lerPerfil, guardarPerfil, IGNORAR, AUTO, ABRIR };
})();
