/* ============================================================
   IMPORTAR DXF (0.17) — o desenho 2D do AutoCAD por baixo da planta
   ============================================================
   Lê DXF em texto (ASCII), de qualquer versão: LINE, LWPOLYLINE e
   POLYLINE (com arcos por "bulge"), CIRCLE, ARC, ELLIPSE, SPLINE e
   INSERT (blocos, com escala, rotação e blocos dentro de blocos).
   Textos, cotas e hachuras ficam de fora (só poluem o fundo).
   DWG não dá para ler no navegador: no AutoCAD, Salvar como › DXF
   (ou o ODA File Converter, grátis).

   O resultado vai para planta.desenho, em metros, simplificado:
     { nome, unidade, fator, camadas: [{ nome, visivel, uso, linhas }],
       linhas: [{ c: índice da camada, p: [x0, y0, x1, y1, ...] }],
       x, y, rotacao, escala, opacidade, limites }
   uso da camada: "fundo" (só desenho) | "paredes" (sólido: a fita não
   atravessa, e no 3D vira parede) | "oculta".
   (x, y, rotacao, escala): onde o desenho fica na planta (alinhar).
   Funciona no navegador e no Node (testes).

   DXF GRANDE (0.25): o arquivo é lido em fluxo, aos pedaços, e cada entidade é
   interpretada assim que termina. A memória acompanha o tamanho do DESENHO e não o
   do arquivo: num DXF de 160 MB quase tudo é texto, hachura e cota, que nem são
   guardados. Use Dxf.lerArquivo(arquivo) com um File; Dxf.ler(texto) continua igual.
*/
(function (raiz) {
    "use strict";

    const UNIDADES = { 0: ["sem unidade", 0], 1: ["polegada", 0.0254], 2: ["pé", 0.3048], 4: ["milímetro", 0.001], 5: ["centímetro", 0.01], 6: ["metro", 1], 14: ["decímetro", 0.1] };
    // 0.25: 80 mil (era 40 mil). Acima de 25 mil o mapa desenha o DXF num canvas
    // (mapa-svg.js); o limite que sobra é o espaço do navegador (a planta guarda o desenho).
    const LIMITE_PONTOS = 80000;
    const BLOCO_GRANDE = 6;     // 0.30: bloco com 6 m ou mais pode ser aberto (o de dentro vira objeto)
    const LIMITE_ENTIDADES = 2000000;     // só conta o que vira linha (texto, hachura e cota não contam)
    const LIMITE_BYTES = 400 * 1024 * 1024;   // tamanho máximo do arquivo (um só lugar para o site todo)
    const LOTE = 5000;                    // entidades interpretadas por vez (a memória não cresce com o arquivo)
    const PEDACO = 4 * 1024 * 1024;       // caracteres por pedaço em Dxf.ler(texto)
    // tipos que o leitor realmente usa; o resto só é contado
    // 0.31: TEXT/MTEXT/ATTRIB (nomes no desenho) e HATCH (parede pintada) também são lidos
    const USADAS = new Set(["LINE", "LWPOLYLINE", "POLYLINE", "VERTEX", "SEQEND", "CIRCLE", "ARC", "ELLIPSE", "SPLINE", "INSERT", "SOLID", "TRACE", "TEXT", "MTEXT", "ATTRIB", "HATCH"]);
    const SILENCIOSAS = new Set(["VERTEX", "SEQEND", "ATTRIB", "ATTDEF", "VIEWPORT"]);
    // texto do MTEXT sem os códigos de formatação (\P, {\fArial;...}, \A1; ...)
    function textoLimpo(t) {
        return String(t || "")
            .replace(/\\P/g, " ").replace(/\\~/g, " ")
            .replace(/\\[ACcFfHhQqTtWwpS][^;\\{}]*;/g, "").replace(/\\[LlOoKk]/g, "")
            .replace(/[{}]/g, "").replace(/%%[cdpCDP]/g, m => ({ c: "Ø", d: "°", p: "±" })[m[2].toLowerCase()])
            .replace(/%%[uoUO]/g, "").replace(/\s+/g, " ").trim();
    }
    const PROFUNDIDADE_BLOCOS = 8;

    const valor = (e, codigo, padrao = null) => { const p = e.g.find(x => x[0] === codigo); return p ? p[1] : padrao; };
    const num = (e, codigo, padrao = 0) => { const v = valor(e, codigo); const n = v === null ? NaN : parseFloat(v); return Number.isFinite(n) ? n : padrao; };
    const todos = (e, codigo) => e.g.filter(x => x[0] === codigo).map(x => parseFloat(x[1]));

    /* ---------- geometria ---------- */
    function arco(cx, cy, r, a0, a1, pts, passoGraus = 6) {
        // a0 -> a1 anti-horário (graus)
        while (a1 <= a0) a1 += 360;
        const n = Math.max(2, Math.ceil((a1 - a0) / passoGraus));
        for (let i = 0; i <= n; i++) {
            const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
            pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
        }
    }
    // trecho de polilinha com bulge (arco entre dois vértices)
    function bulge(x0, y0, x1, y1, b, pts) {
        const th = 4 * Math.atan(b);
        const c = Math.hypot(x1 - x0, y1 - y0);
        if (Math.abs(b) < 1e-9 || c < 1e-12) { pts.push(x1, y1); return; }
        const r = c / (2 * Math.sin(Math.abs(th) / 2));
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        const h = Math.sqrt(Math.max(0, r * r - c * c / 4)) * Math.sign(b) * (Math.abs(th) > Math.PI ? -1 : 1);
        const ux = (x1 - x0) / c, uy = (y1 - y0) / c;
        const cx = mx - uy * h, cy = my + ux * h;
        const a0 = Math.atan2(y0 - cy, x0 - cx);
        const n = Math.max(2, Math.ceil(Math.abs(th) / (6 * Math.PI / 180)));
        for (let i = 1; i <= n; i++) {
            const a = a0 + th * i / n;
            pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
        }
    }

    // matriz 2D [a, b, c, d, e, f]: x' = a x + c y + e ; y' = b x + d y + f
    const IDENT = [1, 0, 0, 1, 0, 0];
    const multiplicar = (m, n) => [
        m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
    ];
    function aplicar(m, pts) {
        for (let i = 0; i < pts.length; i += 2) {
            const x = pts[i], y = pts[i + 1];
            pts[i] = m[0] * x + m[2] * y + m[4];
            pts[i + 1] = m[1] * x + m[3] * y + m[5];
        }
        return pts;
    }

    /* ---------- leitura em fluxo ---------- */
    function criarLeitor(opcoes = {}) {
        // tokenizador: linhas -> pares (código, valor)
        let resto = "";            // começo de uma linha que ainda não terminou
        let codigoPend = null;     // linha de código esperando a linha do valor
        let numLinha = 0;
        let inicio = "", conferido = false;
        // seções
        let secao = null, esperaNome = false, achouEntities = false, blocosVistos = false;
        let insunits = 0, insunitsPend = false;
        let blocoAtual = null;
        const blocos = {};
        // entidade em montagem e lote da seção ENTITIES
        let ent = null, guarda = false;
        let lote = [], reter = false;
        const avisos = [];

        const camadas = new Map();
        const polis = [];
        // 0.25: o que vira objeto 3D (interpretar a planta): blocos inseridos e formas soltas
        const objetos = [];
        const MAX_OBJETOS = 20000;
        // 0.30: o que está dentro de cada bloco (um nível): um bloco grande (estoque, mezanino,
        // célula inteira) pode ser "aberto" no Interpretar e virar os objetos de dentro
        const filhos = [];
        const MAX_FILHOS = 20000;
        // 0.31: textos (nome de máquina, sala), arcos de 60 a 120° (folha de porta) e hachuras finas (parede pintada)
        const textos = [], arcos = [], hachuras = [];
        const MAX_TEXTOS = 20000, MAX_ARCOS = 20000, MAX_PONTOS_HACHURA = 400000;
        let pontosHachura = 0;
        let proximoK = 0;
        // caixa orientada (no ângulo dado) de um conjunto de polilinhas
        const caixa = (lista, graus) => {
            const a = -graus * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            lista.forEach(p => { for (let i = 0; i < p.pts.length; i += 2) { const x = p.pts[i] * c - p.pts[i + 1] * s, y = p.pts[i] * s + p.pts[i + 1] * c; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } });
            if (!isFinite(x0)) return null;
            const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
            return { x: mx * c + my * s, y: -mx * s + my * c, w: x1 - x0, h: y1 - y0 };
        };
        const ignoradas = {};
        let entidades = 0;
        const camada = (e, herdada) => {
            let n = (valor(e, 8, "0") || "0").trim();
            if (n === "0" && herdada) n = herdada;     // camada 0 dentro do bloco: a do INSERT
            if (!camadas.has(n)) camadas.set(n, { nome: n, linhas: 0 });
            return n;
        };
        const guardar = (nome, pts, fechada, m) => {
            if (pts.length < 4) return;
            if (fechada) pts.push(pts[0], pts[1]);
            aplicar(m, pts);
            polis.push({ camada: nome, pts });
            camadas.get(nome).linhas++;
        };

        function processar(ents, m, herdada, profundidade) {
            for (let k = 0; k < ents.length; k++) {
                const e = ents[k];
                // 0.30: filhos sem dono (o bloco de cima não virou objeto) não passam para o próximo
                if (profundidade === 0) for (let j = filhos.length - 1; j >= 0 && filhos[j].pai === undefined; j--) filhos[j].pai = -1;
                if (++entidades > LIMITE_ENTIDADES) throw new Error(`Desenho grande demais (mais de ${String(LIMITE_ENTIDADES / 1e6).replace(".", ",")} milhões de linhas e formas). Apague o que não interessa (detalhes, mobiliário, terreno) e exporte de novo.`);
                const espelho = num(e, 230, 1) < 0;     // eixo de extrusão (0,0,-1): o 2D vem espelhado em x
                const mo = espelho ? multiplicar(m, [-1, 0, 0, 1, 0, 0]) : m;
                const antes = polis.length;
                switch (e.tipo) {
                    case "LINE": {
                        const nome = camada(e, herdada);
                        guardar(nome, [num(e, 10), num(e, 20), num(e, 11), num(e, 21)], false, m);
                        break;
                    }
                    case "LWPOLYLINE": {
                        const nome = camada(e, herdada);
                        const fechada = (num(e, 70) & 1) === 1;
                        const vs = [];
                        let ultimo = null;
                        e.g.forEach(([c, v]) => {
                            if (c === 10) { ultimo = { x: parseFloat(v), y: 0, b: 0 }; vs.push(ultimo); }
                            else if (c === 20 && ultimo) ultimo.y = parseFloat(v);
                            else if (c === 42 && ultimo) ultimo.b = parseFloat(v) || 0;
                        });
                        polilinha(nome, vs, fechada, mo);
                        break;
                    }
                    case "POLYLINE": {
                        const nome = camada(e, herdada);
                        const flags = num(e, 70);
                        const vs = [];
                        while (k + 1 < ents.length && ents[k + 1].tipo === "VERTEX") {
                            k++;
                            const v = ents[k];
                            if (num(v, 70) & 16) continue;    // ponto de controle de spline
                            vs.push({ x: num(v, 10), y: num(v, 20), b: num(v, 42) });
                        }
                        if (k + 1 < ents.length && ents[k + 1].tipo === "SEQEND") k++;
                        if (flags & 64 || flags & 16) { ignoradas.MALHA = (ignoradas.MALHA || 0) + 1; break; }   // malha 3D
                        polilinha(nome, vs, (flags & 1) === 1, mo);
                        break;
                    }
                    case "CIRCLE": {
                        const nome = camada(e, herdada);
                        const pts = [];
                        arco(num(e, 10), num(e, 20), num(e, 40), 0, 360, pts, 7.5);
                        guardar(nome, pts, false, mo);
                        break;
                    }
                    case "ARC": {
                        const nome = camada(e, herdada);
                        const pts = [];
                        arco(num(e, 10), num(e, 20), num(e, 40), num(e, 50), num(e, 51), pts);
                        guardar(nome, pts, false, mo);
                        let varre = num(e, 51) - num(e, 50); while (varre <= 0) varre += 360;
                        if (varre >= 60 && varre <= 120 && arcos.length < MAX_ARCOS) {
                            const r = num(e, 40), a0 = num(e, 50) * Math.PI / 180, a1 = num(e, 51) * Math.PI / 180;
                            const q = aplicar(mo, [num(e, 10), num(e, 20), num(e, 10) + r * Math.cos(a0), num(e, 20) + r * Math.sin(a0), num(e, 10) + r * Math.cos(a1), num(e, 20) + r * Math.sin(a1)]);
                            arcos.push({ c: nome, x: q[0], y: q[1], x0: q[2], y0: q[3], x1: q[4], y1: q[5] });
                        }
                        break;
                    }
                    case "TEXT": case "ATTRIB": case "MTEXT": {
                        if (textos.length >= MAX_TEXTOS) break;
                        const t = e.tipo === "MTEXT" ? textoLimpo(e.g.filter(x => x[0] === 3).map(x => x[1]).join("") + (valor(e, 1, "") || "")) : textoLimpo(valor(e, 1, ""));
                        if (!t || num(e, 70) & 1 && e.tipo === "ATTRIB") break;     // atributo invisível
                        const alinhado = e.tipo !== "MTEXT" && (num(e, 72) || num(e, 73) || num(e, 74)) && valor(e, 11) !== null;
                        const q = aplicar(mo, alinhado ? [num(e, 11), num(e, 21)] : [num(e, 10), num(e, 20)]);
                        const esc = Math.hypot(mo[0], mo[1]) || 1;
                        let graus = e.tipo === "MTEXT" ? (valor(e, 11) !== null ? Math.atan2(num(e, 21), num(e, 11)) * 180 / Math.PI : num(e, 50) * 180 / Math.PI) : num(e, 50);
                        graus += Math.atan2(mo[1], mo[0]) * 180 / Math.PI;
                        textos.push({ t: t.slice(0, 120), c: camada(e, herdada), x: q[0], y: q[1], h: num(e, 40, 0.25) * esc, r: graus });
                        break;
                    }
                    case "HATCH": {
                        if (pontosHachura >= MAX_PONTOS_HACHURA) break;
                        const nome = camada(e, herdada);
                        const laços = lerHachura(e);
                        laços.forEach(pts => { if (pts.length >= 6) { aplicar(mo, pts); pontosHachura += pts.length / 2; hachuras.push({ c: nome, pts, solido: num(e, 70) === 1, padrao: (valor(e, 2, "") || "").trim() }); } });
                        break;
                    }
                    case "ELLIPSE": {
                        const nome = camada(e, herdada);
                        const cx = num(e, 10), cy = num(e, 20), ax = num(e, 11), ay = num(e, 21), razao = num(e, 40, 1);
                        let t0 = num(e, 41, 0), t1 = num(e, 42, Math.PI * 2);
                        while (t1 <= t0) t1 += Math.PI * 2;
                        const ra = Math.hypot(ax, ay), rb = ra * razao, rot = Math.atan2(ay, ax);
                        const n = Math.max(8, Math.ceil((t1 - t0) / (Math.PI / 24)));
                        const pts = [];
                        for (let i = 0; i <= n; i++) {
                            const t = t0 + (t1 - t0) * i / n, x = ra * Math.cos(t), y = rb * Math.sin(t);
                            pts.push(cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot));
                        }
                        guardar(nome, pts, false, mo);
                        break;
                    }
                    case "SPLINE": {
                        const nome = camada(e, herdada);
                        const fx = todos(e, 11), fy = todos(e, 21);
                        const cx = todos(e, 10), cy = todos(e, 20);
                        const xs = fx.length >= 2 ? fx : cx, ys = fx.length >= 2 ? fy : cy;
                        const pts = [];
                        for (let i = 0; i < Math.min(xs.length, ys.length); i++) pts.push(xs[i], ys[i]);
                        guardar(nome, pts, (num(e, 70) & 1) === 1, mo);
                        break;
                    }
                    case "INSERT": {
                        const bloco = blocos[(valor(e, 2, "") || "").trim().toUpperCase()];
                        if (!bloco) { ignoradas["bloco sem definição"] = (ignoradas["bloco sem definição"] || 0) + 1; break; }
                        if (profundidade >= PROFUNDIDADE_BLOCOS) { ignoradas["bloco dentro de bloco demais"] = (ignoradas["bloco dentro de bloco demais"] || 0) + 1; break; }
                        const sx = num(e, 41, 1), sy = num(e, 42, 1), rot = num(e, 50) * Math.PI / 180;
                        const c = Math.cos(rot), s = Math.sin(rot);
                        // T(insercao) · R · S · T(-base)
                        let t = [sx * c, sx * s, -sy * s, sy * c, num(e, 10), num(e, 20)];
                        t = multiplicar(t, [1, 0, 0, 1, -bloco.bx, -bloco.by]);
                        const herdar = camada(e, herdada);
                        // matriz de colunas e linhas (70/71) repete o bloco
                        const colunas = Math.max(1, Math.min(50, num(e, 70, 1) | 0)), linhasArr = Math.max(1, Math.min(50, num(e, 71, 1) | 0));
                        const dc = num(e, 44), dl = num(e, 45);
                        for (let i = 0; i < colunas; i++) for (let j = 0; j < linhasArr; j++) {
                            const desloc = [1, 0, 0, 1, c * i * dc - s * j * dl, s * i * dc + c * j * dl];
                            processar(bloco.ents, multiplicar(mo, multiplicar(desloc, t)), herdar, profundidade + 1);
                        }
                        break;
                    }
                    case "SOLID": case "TRACE": {
                        const nome = camada(e, herdada);
                        guardar(nome, [num(e, 10), num(e, 20), num(e, 11), num(e, 21), num(e, 13), num(e, 23), num(e, 12), num(e, 22)], true, mo);
                        break;
                    }
                    default:
                        if (!["VERTEX", "SEQEND", "ATTRIB", "ATTDEF", "VIEWPORT"].includes(e.tipo)) ignoradas[e.tipo] = (ignoradas[e.tipo] || 0) + 1;
                }
                // 0.25: o nível de cima vira objeto (o bloco inteiro é um objeto);
                // 0.30: o primeiro nível de dentro dos blocos também fica guardado (filhos, com o pai)
                const destino = profundidade === 0 ? objetos : filhos;
                if (profundidade <= 1 && polis.length > antes && destino.length < (profundidade === 0 ? MAX_OBJETOS : MAX_FILHOS)) {
                    const novas = polis.slice(antes);
                    const nomeCamada = novas[0].camada;
                    const giroM = Math.atan2(mo[1], mo[0]) * 180 / Math.PI, escM = Math.hypot(mo[0], mo[1]) || 1;
                    if (e.tipo === "INSERT") {
                        const graus = num(e, 50) * (espelho ? -1 : 1) + (profundidade ? giroM : 0);
                        const k = caixa(novas, graus);
                        if (k) {
                            const o = { f: "BLOCO", b: (valor(e, 2, "") || "").trim(), c: nomeCamada, x: k.x, y: k.y, w: k.w, h: k.h, r: graus };
                            if (profundidade === 0) {
                                o.k = ++proximoK;
                                // os filhos que este bloco acabou de deixar (o fim da lista) são dele
                                for (let j = filhos.length - 1; j >= 0 && filhos[j].pai === undefined; j--) filhos[j].pai = o.k;
                            }
                            destino.push(o);
                        }
                    } else if (e.tipo === "CIRCLE") {
                        const centro = aplicar(mo, [num(e, 10), num(e, 20)]);
                        destino.push({ f: "CIRC", c: nomeCamada, x: centro[0], y: centro[1], w: 2 * num(e, 40) * escM, h: 2 * num(e, 40) * escM, r: 0 });
                    } else if ((e.tipo === "LWPOLYLINE" || e.tipo === "POLYLINE") && novas.length === 1) {
                        const q = novas[0].pts;
                        const n = q.length / 2;
                        // retângulo: 4 cantos (fechado = 5 pontos com o primeiro repetido), lados em ângulo reto
                        if ((n === 5 && Math.hypot(q[0] - q[8], q[1] - q[9]) < 1e-6) || n === 4) {
                            const v = i => [q[(i + 1) * 2] - q[i * 2], q[(i + 1) * 2 + 1] - q[i * 2 + 1]];
                            const a = v(0), b = v(1), c2 = v(2);
                            const reto = (u, w) => Math.abs(u[0] * w[0] + u[1] * w[1]) <= 1e-3 * Math.hypot(...u) * Math.hypot(...w);
                            if (reto(a, b) && reto(b, c2) && Math.hypot(...a) > 0 && Math.hypot(...b) > 0) {
                                const graus = Math.atan2(a[1], a[0]) * 180 / Math.PI;
                                const k = caixa(novas, graus);
                                if (k) destino.push({ f: "RET", c: nomeCamada, x: k.x, y: k.y, w: k.w, h: k.h, r: graus });
                            }
                        }
                    }
                }
            }
        }
        // contornos de uma HATCH (laços de polilinha ou de arestas: reta, arco, elipse; spline pelos pontos)
        function lerHachura(e) {
            const g = e.g, lacos = [];
            let i = g.findIndex(x => x[0] === 91);
            if (i < 0) return lacos;
            const nLacos = Math.min(500, parseInt(g[i][1], 10) || 0);
            i++;
            const prox = (cod) => { while (i < g.length && g[i][0] !== cod) { if (g[i][0] === 75 || g[i][0] === 98) return null; i++; } return i < g.length ? parseFloat(g[i++][1]) : null; };
            for (let L = 0; L < nLacos && i < g.length; L++) {
                const flags = prox(92);
                if (flags === null) break;
                const pts = [];
                if (flags & 2) {
                    const temBulge = prox(72), fechado = prox(73), nv = prox(93);
                    const vs = [];
                    for (let k = 0; k < nv && i < g.length; k++) {
                        const x = prox(10), y = prox(20);
                        let b = 0;
                        if (temBulge && i < g.length && g[i][0] === 42) b = parseFloat(g[i++][1]) || 0;
                        vs.push({ x, y, b });
                    }
                    if (vs.length >= 2) {
                        pts.push(vs[0].x, vs[0].y);
                        for (let k = 0; k < vs.length; k++) { const a = vs[k], b = vs[(k + 1) % vs.length]; bulge(a.x, a.y, b.x, b.y, a.b, pts); }
                    }
                } else {
                    const ne = prox(93);
                    for (let k = 0; k < ne && i < g.length; k++) {
                        const tipo = prox(72);
                        if (tipo === 1) { const x0 = prox(10), y0 = prox(20), x1 = prox(11), y1 = prox(21); if (!pts.length) pts.push(x0, y0); pts.push(x1, y1); }
                        else if (tipo === 2) {
                            const cx = prox(10), cy = prox(20), r = prox(40), a0 = prox(50), a1 = prox(51), ccw = prox(73);
                            const q = []; ccw ? arco(cx, cy, r, a0, a1, q) : arco(cx, cy, r, 360 - a1, 360 - a0, q);
                            if (!ccw) { const inv = []; for (let j = q.length - 2; j >= 0; j -= 2) inv.push(q[j], q[j + 1]); q.length = 0; q.push(...inv); }
                            pts.push(...q);
                        } else if (tipo === 3) {
                            const cx = prox(10), cy = prox(20), ax = prox(11), ay = prox(21), raz = prox(40), t0 = prox(50) * Math.PI / 180, t1 = prox(51) * Math.PI / 180; prox(73);
                            const ra = Math.hypot(ax, ay), rb = ra * raz, rot = Math.atan2(ay, ax);
                            let fim = t1; while (fim <= t0) fim += 2 * Math.PI;
                            for (let j = 0; j <= 16; j++) { const t = t0 + (fim - t0) * j / 16, x = ra * Math.cos(t), y = rb * Math.sin(t); pts.push(cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)); }
                        } else if (tipo === 4) {
                            prox(94); prox(73); prox(74); const nn = prox(95), nc = prox(96);
                            for (let j = 0; j < nn; j++) prox(40);
                            for (let j = 0; j < nc && i < g.length; j++) pts.push(prox(10), prox(20));
                        } else break;
                    }
                }
                if (pts.length >= 6 && pts.every(Number.isFinite)) { pts.push(pts[0], pts[1]); lacos.push(pts); }
            }
            return lacos;
        }
        function polilinha(nome, vs, fechada, m) {
            if (vs.length < 2) return;
            const pts = [vs[0].x, vs[0].y];
            const n = fechada ? vs.length : vs.length - 1;
            for (let i = 0; i < n; i++) {
                const a = vs[i], b = vs[(i + 1) % vs.length];
                bulge(a.x, a.y, b.x, b.y, a.b, pts);
            }
            guardar(nome, pts, false, m);
        }

        function conferirInicio(t) {
            if (t.startsWith("AutoCAD Binary DXF")) throw new Error("Este DXF está em formato binário. No AutoCAD: Salvar como › DXF e escolha ASCII.");
            if (/^AC10\d\d/.test(t)) throw new Error("Isto é um DWG, não um DXF. No AutoCAD: Salvar como › DXF (ou converta com o ODA File Converter, que é grátis).");
        }

        function esvaziarLote() {
            if (!lote.length) return;
            const l = lote;
            lote = [];
            processar(l, IDENT, null, 0);
        }

        // uma entidade terminou (chegou a próxima, ou acabou a seção)
        function fecharEntidade() {
            if (!ent) return;
            const e = ent;
            ent = null;
            if (secao === "BLOCKS") {
                if (e.tipo === "BLOCK") { blocoAtual = { nome: valor(e, 2, "").trim(), bx: num(e, 10), by: num(e, 20), ents: [] }; blocos[blocoAtual.nome.toUpperCase()] = blocoAtual; }
                else if (e.tipo === "ENDBLK") blocoAtual = null;
                else if (blocoAtual) blocoAtual.ents.push(e);
            } else if (secao === "ENTITIES") {
                // DXF fora da ordem padrão (INSERT antes de ler os BLOCKS): guarda tudo até os blocos chegarem
                if (e.tipo === "INSERT" && !blocosVistos) reter = true;
                lote.push(e);
                // só corta o lote fora de uma POLYLINE (ela vem com os VERTEX logo depois)
                if (!reter && lote.length >= LOTE && e.tipo !== "POLYLINE" && e.tipo !== "VERTEX") esvaziarLote();
            }
        }

        function abrirEntidade(v) {
            const tipo = v.trim().toUpperCase();
            if (secao === "ENTITIES" && !USADAS.has(tipo)) {
                // texto, hachura, cota...: não guarda nada, só conta (alimenta o aviso "ficaram de fora")
                if (!SILENCIOSAS.has(tipo)) ignoradas[tipo] = (ignoradas[tipo] || 0) + 1;
                ent = null;
                return;
            }
            ent = { tipo, g: [] };
            // nos blocos, o que não é usado fica só como marcador (para a contagem bater com o original)
            guarda = USADAS.has(tipo) || tipo === "BLOCK" || tipo === "ENDBLK";
        }

        function par(c, v) {
            if (insunitsPend) { insunits = parseInt(v, 10) || 0; insunitsPend = false; }
            if (esperaNome) {
                esperaNome = false;
                if (c === 2) {
                    secao = v.trim().toUpperCase();
                    if (secao === "ENTITIES") achouEntities = true;
                    if (secao === "BLOCKS") blocosVistos = true;
                    ent = null;
                    return;
                }
            }
            if (secao === null) {
                if (c === 0 && v.trim() === "SECTION") esperaNome = true;
                return;
            }
            if (c === 0) {
                if (v.trim() === "ENDSEC") {
                    fecharEntidade();
                    if (secao === "ENTITIES" && !reter) esvaziarLote();
                    secao = null;
                    return;
                }
                if (secao === "BLOCKS" || secao === "ENTITIES") { fecharEntidade(); abrirEntidade(v); }
                return;
            }
            if (ent !== null) { if (guarda) ent.g.push([c, v]); }
            else if (secao === "HEADER" && c === 9 && v.trim() === "$INSUNITS") insunitsPend = true;
        }

        // recebe linhas completas (o trecho termina numa quebra de linha)
        function consumir(trecho) {
            const linhas = trecho.split(/\r\n|\r|\n/);
            const n = linhas.length - 1;      // o último é o que vem depois da última quebra
            for (let i = 0; i < n; i++) {
                const l = linhas[i];
                numLinha++;
                if (codigoPend === null) {
                    const c = parseInt(l, 10);
                    if (c !== c) {            // NaN
                        if (l.trim() === "") continue;      // linha em branco perdida: realinha
                        throw new Error(`DXF inválido perto da linha ${numLinha}.`);
                    }
                    codigoPend = c;
                } else {
                    const u = l.charCodeAt(l.length - 1);
                    par(codigoPend, (u <= 32 || u >= 0xA0) ? l.trimEnd() : l);
                    codigoPend = null;
                }
            }
        }

        function alimentar(pedaco) {
            if (!conferido) {
                inicio += pedaco;
                if (inicio.length < 32) return;
                conferirInicio(inicio);
                conferido = true;
                pedaco = inicio;
                inicio = "";
            }
            const texto = resto + pedaco;
            // só processa até a última quebra de linha; um "\r" solto no fim espera o "\n" que pode vir no próximo pedaço
            let corte = texto.lastIndexOf("\n");
            if (corte < 0) { const cr = texto.lastIndexOf("\r"); if (cr >= 0 && cr < texto.length - 1) corte = cr; }
            if (corte < 0) { resto = texto; return; }
            resto = texto.slice(corte + 1);
            consumir(texto.slice(0, corte + 1));
        }

        function terminar() {
            if (!conferido) { conferirInicio(inicio); conferido = true; resto = inicio + resto; inicio = ""; }
            if (resto !== "") { const r = resto; resto = ""; consumir(r + "\n"); }
            fecharEntidade();
            esvaziarLote();
            if (!achouEntities) throw new Error("O arquivo não tem a seção ENTITIES: não parece um DXF.");
        if (!polis.length) throw new Error("Não achei linhas no desenho (só textos, cotas ou elementos 3D?).");

        // unidade: a do arquivo; sem unidade, adivinha pelo tamanho
        const limites = limitesDe(polis);
        const tamanho = Math.max(limites.x1 - limites.x0, limites.y1 - limites.y0);
        let [unidade, fator] = UNIDADES[insunits] || UNIDADES[0];
        if (!fator || opcoes.fator) {
            if (opcoes.fator) { fator = opcoes.fator; unidade = "escolhida"; }
            else {
                fator = tamanho > 2000 ? 0.001 : tamanho > 300 ? 0.01 : 1;
                unidade = fator === 0.001 ? "milímetro (estimado)" : fator === 0.01 ? "centímetro (estimado)" : "metro (estimado)";
                avisos.push(`O arquivo não diz a unidade: pelo tamanho (${Math.round(tamanho)}), parece ${unidade.replace(" (estimado)", "")}. Confira as medidas.`);
            }
        }
        const nomesIgnorados = Object.entries(ignoradas).filter(([t]) => !["TEXT", "MTEXT", "DIMENSION", "HATCH", "POINT"].includes(t));
        if (nomesIgnorados.length) avisos.push("Ficaram de fora: " + nomesIgnorados.map(([t, n]) => `${n} ${t}`).join(", ") + ".");
        filhos.forEach(f => { if (f.pai === undefined) f.pai = -1; });
        return { polis, objetos, filhos: filhos.filter(f => f.pai > 0), textos, arcos, hachuras, camadas: [...camadas.values()], unidade, fator, insunits, limites, avisos, ignoradas };
        }

        return { alimentar, terminar };
    }

    // texto inteiro (testes e quem já tem a string): igual ao de antes, só que em pedaços
    function ler(texto, opcoes = {}) {
        if (typeof texto !== "string") throw new Error("Arquivo vazio.");
        const leitor = criarLeitor(opcoes);
        for (let i = 0; i < texto.length; i += PEDACO) leitor.alimentar(texto.slice(i, i + PEDACO));
        return leitor.terminar();
    }

    // File do navegador (ou Blob): lê em fluxo, sem carregar o arquivo inteiro na memória.
    // aoProgredir(fração de 0 a 1) é chamado de vez em quando; a tela respira entre os pedaços.
    async function lerArquivo(arquivo, opcoes = {}, aoProgredir) {
        if (!arquivo || typeof arquivo.size !== "number") throw new Error("Arquivo vazio.");
        const leitor = criarLeitor(opcoes);
        if (typeof arquivo.stream !== "function" || typeof TextDecoder === "undefined") {
            // navegador antigo: lê tudo de uma vez (só serve para arquivos menores)
            const texto = await arquivo.text();
            for (let i = 0; i < texto.length; i += PEDACO) leitor.alimentar(texto.slice(i, i + PEDACO));
            return leitor.terminar();
        }
        const decodificador = new TextDecoder("utf-8");
        const leitorBytes = arquivo.stream().getReader();
        const pausa = () => new Promise(ok => setTimeout(ok, 0));
        let lidos = 0, ultimo = Date.now();
        for (;;) {
            const { done, value } = await leitorBytes.read();
            if (done) break;
            lidos += value.byteLength;
            leitor.alimentar(decodificador.decode(value, { stream: true }));
            if (Date.now() - ultimo > 120) {
                ultimo = Date.now();
                if (aoProgredir) aoProgredir(arquivo.size ? Math.min(1, lidos / arquivo.size) : 0);
                await pausa();
            }
        }
        leitor.alimentar(decodificador.decode());
        if (aoProgredir) aoProgredir(1);
        return leitor.terminar();
    }

    function limitesDe(polis) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        polis.forEach(p => { for (let i = 0; i < p.pts.length; i += 2) { const x = p.pts[i], y = p.pts[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } });
        return { x0, y0, x1, y1 };
    }

    // Douglas–Peucker numa polilinha plana [x, y, x, y...]
    function simplificarPts(pts, tol) {
        const n = pts.length / 2;
        if (n <= 2) return pts.slice();
        const manter = new Uint8Array(n);
        manter[0] = manter[n - 1] = 1;
        const pilha = [[0, n - 1]];
        while (pilha.length) {
            const [a, b] = pilha.pop();
            const ax = pts[a * 2], ay = pts[a * 2 + 1], bx = pts[b * 2], by = pts[b * 2 + 1];
            const L = Math.hypot(bx - ax, by - ay);
            let maior = -1, idx = -1;
            for (let i = a + 1; i < b; i++) {
                // polilinha fechada (começo = fim): a distância é até o ponto
                const d = L < 1e-9 ? Math.hypot(pts[i * 2] - ax, pts[i * 2 + 1] - ay)
                    : Math.abs((bx - ax) * (ay - pts[i * 2 + 1]) - (ax - pts[i * 2]) * (by - ay)) / L;
                if (d > maior) { maior = d; idx = i; }
            }
            if (maior > tol) { manter[idx] = 1; pilha.push([a, idx], [idx, b]); }
        }
        const saida = [];
        for (let i = 0; i < n; i++) if (manter[i]) saida.push(pts[i * 2], pts[i * 2 + 1]);
        return saida;
    }

    // 0.28: pedaços de uma polilinha [x, y, ...] dentro do retângulo r (cortados na borda)
    function cortarPolilinha(p, r) {
        const { x0, y0, x1, y1 } = r;
        const pedacos = [];
        let atual = null;
        const fechar = () => { if (atual && atual.length >= 4) pedacos.push(atual); atual = null; };
        for (let i = 2; i < p.length; i += 2) {
            const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay;
            // Liang–Barsky
            let t0 = 0, t1 = 1, fora = false;
            const pp = [-dx, dx, -dy, dy], qq = [ax - x0, x1 - ax, ay - y0, y1 - ay];
            for (let k = 0; k < 4 && !fora; k++) {
                if (pp[k] === 0) { if (qq[k] < 0) fora = true; continue; }
                const t = qq[k] / pp[k];
                if (pp[k] < 0) { if (t > t1) fora = true; else if (t > t0) t0 = t; }
                else { if (t < t0) fora = true; else if (t < t1) t1 = t; }
            }
            if (fora) { fechar(); continue; }
            if (!atual || t0 > 0) { fechar(); atual = [ax + dx * t0, ay + dy * t0]; }
            atual.push(ax + dx * t1, ay + dy * t1);
            if (t1 < 1) fechar();
        }
        fechar();
        return pedacos;
    }

    // Em metros, simplificado e com o canto inferior esquerdo em (0, 0)
    // 0.28: opcoes.recorte = { x0, y0, x1, y1 } em metros (o mesmo sistema de um
    // paraDesenho sem recorte): só essa área entra, e o orçamento de pontos vai todo para ela.
    function paraDesenho(lido, nomeArquivo = "desenho.dxf", opcoes = {}) {
        const fator = opcoes.fator || lido.fator;
        const L = lido.limites;
        const r3 = v => Math.round(v * 1000) / 1000;
        let tol = 0.01;
        let linhas, total;
        const indice = new Map(lido.camadas.map((c, i) => [c.nome, i]));
        const ehParede = nome => /parede|wall|alvenaria|muro/i.test(nome);
        // em metros e com o canto em (0, 0): feito uma vez só (não depende da tolerância)
        const prep = [];
        const R = opcoes.recorte ? { x0: Math.max(0, opcoes.recorte.x0), y0: Math.max(0, opcoes.recorte.y0),
            x1: Math.min((L.x1 - L.x0) * fator, opcoes.recorte.x1), y1: Math.min((L.y1 - L.y0) * fator, opcoes.recorte.y1) } : null;
        const emMetros = p => p.pts.map((v, i) => (v - (i % 2 ? L.y0 : L.x0)) * fator);
        const pecas = R
            ? (function* () { for (const p of lido.polis) for (const q of cortarPolilinha(emMetros(p), R)) yield { camada: p.camada, m: q.map((v, i) => r3(v - (i % 2 ? R.y0 : R.x0))) }; })()
            : (function* () { for (const p of lido.polis) yield { camada: p.camada, m: emMetros(p).map(r3) }; })();
        for (const p of pecas) {
            const m = p.m;
            let comp = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
            for (let i = 0; i < m.length; i += 2) {
                if (m[i] < x0) x0 = m[i]; if (m[i] > x1) x1 = m[i];
                if (m[i + 1] < y0) y0 = m[i + 1]; if (m[i + 1] > y1) y1 = m[i + 1];
                if (i >= 2) comp += Math.hypot(m[i] - m[i - 2], m[i + 1] - m[i - 1]);
            }
            if (comp < 0.02) continue;
            prep.push({ c: indice.get(p.camada), m, ext: Math.max(x1 - x0, y1 - y0), parede: ehParede(p.camada) });
        }
        // 0.31: hachura fina (largura média até 60 cm) é parede pintada: o contorno dela entra como
        // linha numa camada "Pintado · <camada>" (o Achar paredes acha as linhas duplas dela)
        const camadasExtra = [];
        let paredesPintadas = 0;
        (lido.hachuras || []).forEach(hc => {
            const m = emMetros(hc);
            let A = 0, P = 0;
            for (let i = 2; i < m.length; i += 2) { A += m[i - 2] * m[i + 1] - m[i] * m[i - 1]; P += Math.hypot(m[i] - m[i - 2], m[i + 1] - m[i - 1]); }
            A = Math.abs(A) / 2;
            if (P < 3 || A <= 0 || 2 * A / P > 0.6 || 2 * A / P < 0.04) return;
            const nome = "Pintado · " + hc.c;
            let idx = indice.get(nome);
            if (idx === undefined) { idx = lido.camadas.length + camadasExtra.length; indice.set(nome, idx); camadasExtra.push({ nome, linhas: 0, pintada: true }); }
            const pedacos = R ? cortarPolilinha(m, R).map(q => q.map((v, i) => r3(v - (i % 2 ? R.y0 : R.x0)))) : [m.map(r3)];
            pedacos.forEach(q => {
                let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
                for (let i = 0; i < q.length; i += 2) { x0 = Math.min(x0, q[i]); x1 = Math.max(x1, q[i]); y0 = Math.min(y0, q[i + 1]); y1 = Math.max(y1, q[i + 1]); }
                if (q.length >= 4) prep.push({ c: idx, m: q, ext: Math.max(x1 - x0, y1 - y0), parede: true });
            });
            paredesPintadas++;
        });
        let descartados = 0;
        for (let tentativa = 0; tentativa < 8; tentativa++) {
            linhas = []; total = 0; descartados = 0;
            for (const q of prep) {
                // desenho muito detalhado: o que é menor que 2 vezes a tolerância some na tela (paredes ficam)
                if (tentativa > 0 && !q.parede && q.ext < 2 * tol) { descartados++; continue; }
                const s = simplificarPts(q.m, tol);
                total += s.length / 2;
                linhas.push({ c: q.c, p: s, ext: q.ext, parede: q.parede });
            }
            if (total <= LIMITE_PONTOS) break;
            tol *= 2;
        }
        // ainda passou do orçamento (desenho enorme): fica o que é maior, paredes primeiro
        let cortados = 0;
        if (total > LIMITE_PONTOS) {
            const ordem = linhas.map((l, i) => i).sort((a, b) => (linhas[b].parede - linhas[a].parede) || (linhas[b].ext - linhas[a].ext));
            const fica = new Set();
            let soma = 0;
            for (const i of ordem) {
                const n = linhas[i].p.length / 2;
                if (soma + n > LIMITE_PONTOS && fica.size) continue;
                fica.add(i); soma += n;
            }
            cortados = linhas.length - fica.size;
            linhas = linhas.filter((l, i) => fica.has(i));
            total = soma;
        }
        linhas = linhas.map(l => ({ c: l.c, p: l.p }));
        const usadas = new Set(linhas.map(l => l.c));
        const camadas = lido.camadas.concat(camadasExtra).map((c, i) => ({
            nome: c.nome, linhas: linhas.filter(l => l.c === i).length, visivel: true,
            // 0.31: "dim" só no começo de uma palavra (TRIDIMENSIONAL não é cota); contorno de hachura nunca fica oculto
            uso: /parede|wall|alvenaria|muro/i.test(c.nome) ? "paredes" : !c.pintada && /text|cota|(^|[^a-z])dim|hatch|hach|anota/i.test(c.nome) ? "oculta" : "fundo"
        }));
        // 0.31: textos (para dar nome aos objetos) e arcos de porta (folha de 40 cm a 1,6 m), em metros
        const noRecorte = (x, y) => !R || (x >= R.x0 && x <= R.x1 && y >= R.y0 && y <= R.y1);
        const mx = x => (x - L.x0) * fator - (R ? R.x0 : 0), my = y => (y - L.y0) * fator - (R ? R.y0 : 0);
        const textos = [];
        (lido.textos || []).forEach(t => {
            const x = (t.x - L.x0) * fator, y = (t.y - L.y0) * fator;
            if (!noRecorte(x, y) || textos.length >= 8000) return;
            textos.push({ t: t.t, c: indice.get(t.c) ?? 0, x: r3(mx(t.x)), y: r3(my(t.y)), h: r3(Math.max(0.01, t.h * fator)), r: Math.round(((t.r % 360) + 360) % 360 * 10) / 10 });
        });
        const arcos = [];
        (lido.arcos || []).forEach(a => {
            const raio = Math.hypot(a.x0 - a.x, a.y0 - a.y) * fator;
            if (raio < 0.4 || raio > 1.6 || arcos.length >= 3000) return;
            const x = (a.x - L.x0) * fator, y = (a.y - L.y0) * fator;
            if (!noRecorte(x, y)) return;
            arcos.push({ c: indice.get(a.c) ?? 0, x: r3(mx(a.x)), y: r3(my(a.y)), x0: r3(mx(a.x0)), y0: r3(my(a.y0)), x1: r3(mx(a.x1)), y1: r3(my(a.y1)) });
        });
        // 0.25: objetos (blocos e formas) em metros, no mesmo canto (0, 0) do desenho
        let objetos = (lido.objetos || []).map(o => ({ f: o.f, b: o.b || "", c: o.c, x: r3((o.x - L.x0) * fator), y: r3((o.y - L.y0) * fator),
            w: r3(o.w * fator), h: r3(o.h * fator), r: Math.round(((o.r % 360) + 360) % 360 * 100) / 100, ...(o.k ? { k: o.k } : {}) })).filter(o => o.w > 0.02 || o.h > 0.02);
        // 0.30: o "k" de cada bloco e, de blocos grandes (6 m ou mais), o que está dentro (com "pai")
        const grandes = new Map((lido.objetos || []).filter(o => o.k && Math.max(o.w, o.h) * fator >= BLOCO_GRANDE).map(o => [o.k, o]));
        (lido.filhos || []).forEach(o => {
            const pai = grandes.get(o.pai);
            if (!pai) return;
            // o contorno do próprio bloco (do tamanho dele) não é coisa de dentro
            if (Math.max(o.w, o.h) >= 0.9 * Math.max(pai.w, pai.h) && Math.min(o.w, o.h) >= 0.9 * Math.min(pai.w, pai.h)) return;
            const f = { f: o.f, b: o.b || "", c: o.c, x: r3((o.x - L.x0) * fator), y: r3((o.y - L.y0) * fator), w: r3(o.w * fator), h: r3(o.h * fator), r: Math.round(((o.r % 360) + 360) % 360 * 100) / 100, pai: o.pai };
            if (f.w > 0.02 || f.h > 0.02) objetos.push(f);
        });
        if (R) objetos = objetos.filter(o => o.x >= R.x0 && o.x <= R.x1 && o.y >= R.y0 && o.y <= R.y1).map(o => Object.assign(o, { x: r3(o.x - R.x0), y: r3(o.y - R.y0) }));
        const largTotal = r3((L.x1 - L.x0) * fator), altTotal = r3((L.y1 - L.y0) * fator);
        // 0.28: no máximo 6000 objetos (a planta guarda tudo); ficam os blocos e as formas maiores
        let objetosCortados = 0;
        if (objetos.length > 6000) {
            objetos.sort((a, b) => ((a.pai ? 1 : 0) - (b.pai ? 1 : 0)) || ((b.f === "BLOCO") - (a.f === "BLOCO")) || (b.w * b.h - a.w * a.h));
            objetosCortados = objetos.length - 6000;
            objetos = objetos.slice(0, 6000);
        }
        return {
            nome: String(nomeArquivo).slice(0, 80), unidade: lido.unidade, fator,
            camadas, linhas, objetos, textos, arcos,
            x: 0, y: 0, rotacao: 0, escala: 1, opacidade: 0.55,
            largura: R ? r3(R.x1 - R.x0) : largTotal, altura: R ? r3(R.y1 - R.y0) : altTotal,
            recorte: R ? { x0: r3(R.x0), y0: r3(R.y0), largura: r3(R.x1 - R.x0), altura: r3(R.y1 - R.y0), original: { largura: largTotal, altura: altTotal } } : null,
            pontos: total, tolerancia: tol,
            avisos: lido.avisos.concat(tol > 0.01 ? [`Desenho muito detalhado: simplificado com tolerância de ${Math.round(tol * 100)} cm.`] : [],
                descartados ? [`${descartados} detalhes pequenos (menores que ${Math.round(tol * 200)} cm) foram descartados.`] : [],
                objetosCortados ? [`${objetosCortados} formas pequenas ficaram fora da interpretação 3D (limite de 6000 objetos).`] : [],
                paredesPintadas ? [`${paredesPintadas} paredes pintadas (hachura) viraram contorno nas camadas "Pintado · ...": use Achar paredes.`] : [],
                cortados ? [`O desenho é enorme: ficaram os ${linhas.length} maiores elementos (${cortados} menores foram descartados). As camadas de parede são mantidas primeiro.`] : []),
            camadasVazias: lido.camadas.filter((c, i) => !usadas.has(i)).length
        };
    }

    /* ---------- ilhas e recorte (0.28) ---------- */
    // Um DXF de projeto traz, além da planta, cortes, vistas, legenda, carimbo e
    // detalhes soltos longe dela: a planta vira um retângulo enorme e quase vazio.
    // ilhas(d) acha os "montes" de desenho (em metros, no sistema do desenho),
    // do mais cheio para o mais vazio: [{ x0, y0, x1, y1, peso, parte, objetos }].
    function ilhas(d, opcoes = {}) {
        const L = Number(d.largura) || 0, A = Number(d.altura) || 0, E = Math.max(L, A, 1);
        const C = opcoes.celula || Math.max(0.5, Math.min(8, E / 250));
        const longo = Math.max(60, E * 0.3);           // linha maior que isso (moldura, tabela) não liga ilhas
        // célula (cx, cy) -> número inteiro positivo (o desenho pode ter coordenada um pouco negativa)
        const OFF = 50000, M = 200003;
        const cod = (cx, cy) => (cx + OFF) * M + (cy + OFF);
        const decod = k => { const a = Math.floor(k / M); return [a - OFF, k - a * M - OFF]; };
        const celDe = (x, y) => cod(Math.floor(x / C), Math.floor(y / C));
        const cel = new Map();
        const marcar = (x, y, peso) => { const k = celDe(x, y); cel.set(k, (cel.get(k) || 0) + peso); };
        const visivel = l => { const cam = d.camadas && d.camadas[l.c]; return !(cam && (cam.uso === "oculta" || cam.visivel === false)); };
        (d.linhas || []).forEach(l => {
            if (!visivel(l)) return;
            const p = l.p;
            for (let i = 0; i < p.length; i += 2) {
                marcar(p[i], p[i + 1], 1);
                if (i < 2) continue;
                const x0 = p[i - 2], y0 = p[i - 1], dx = p[i] - x0, dy = p[i + 1] - y0, comp = Math.hypot(dx, dy);
                if (comp <= C || comp > longo) continue;
                const n = Math.ceil(comp / C);
                for (let k = 1; k < n; k++) marcar(x0 + dx * k / n, y0 + dy * k / n, 0.2);
            }
        });
        (d.objetos || []).forEach(o => marcar(o.x, o.y, 3));
        let total = 0;
        cel.forEach(v => { total += v; });
        // células vizinhas = mesma ilha
        const dono = new Map(), lista = [];
        cel.forEach((v, k) => {
            if (dono.has(k)) return;
            const id = lista.length, ilha = { peso: 0, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, objetos: 0 };
            lista.push(ilha);
            dono.set(k, id);
            const fila = [k];
            while (fila.length) {
                const q = fila.pop();
                ilha.peso += cel.get(q);
                const [cx, cy] = decod(q);
                for (let ax = -1; ax <= 1; ax++) for (let ay = -1; ay <= 1; ay++) {
                    const w = cod(cx + ax, cy + ay);
                    if (cel.has(w) && !dono.has(w)) { dono.set(w, id); fila.push(w); }
                }
            }
        });
        // caixa exata de cada ilha, pelos pontos
        const estender = (il, x, y) => { if (x < il.x0) il.x0 = x; if (x > il.x1) il.x1 = x; if (y < il.y0) il.y0 = y; if (y > il.y1) il.y1 = y; };
        (d.linhas || []).forEach(l => {
            if (!visivel(l)) return;
            for (let i = 0; i < l.p.length; i += 2) { const id = dono.get(celDe(l.p[i], l.p[i + 1])); if (id !== undefined) estender(lista[id], l.p[i], l.p[i + 1]); }
        });
        (d.objetos || []).forEach(o => { const id = dono.get(celDe(o.x, o.y)); if (id !== undefined) { lista[id].objetos++; estender(lista[id], o.x, o.y); } });
        // o que está dentro da caixa de uma ilha maior é dela (pilares soltos dentro do galpão, salas)
        let vivas = lista.filter(i => isFinite(i.x0)).sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
        for (let mudou = true; mudou;) {
            mudou = false;
            for (let i = 0; i < vivas.length && !mudou; i++) {
                const g = vivas[i];
                for (let j = i + 1; j < vivas.length; j++) {
                    const p = vivas[j], cx = (p.x0 + p.x1) / 2, cy = (p.y0 + p.y1) / 2;
                    if (cx < g.x0 || cx > g.x1 || cy < g.y0 || cy > g.y1) continue;
                    g.peso += p.peso; g.objetos += p.objetos;
                    estender(g, p.x0, p.y0); estender(g, p.x1, p.y1);
                    vivas.splice(j, 1); j--;
                    mudou = true;
                }
            }
        }
        const r2 = v => Math.round(v * 100) / 100;
        return vivas.sort((a, b) => b.peso - a.peso)
            .map(i => ({ x0: r2(i.x0), y0: r2(i.y0), x1: r2(i.x1), y1: r2(i.y1), peso: Math.round(i.peso), parte: total ? i.peso / total : 0, objetos: i.objetos }));
    }

    // Sugestão de área: a ilha mais cheia e as que têm pelo menos 35% do peso dela.
    // Só sugere recortar quando é claro que sobra coisa solta longe: a área cai para
    // menos da metade, o que sai pesa pouco (até 30%) e o desenho inteiro é bem maior.
    function sugerirRecorte(d) {
        const lista = ilhas(d);
        if (lista.length < 2) return { ilhas: lista, escolhidas: lista.map((_, i) => i), recortar: false };
        const maior = lista[0].peso;
        const escolhidas = lista.map((il, i) => (il.peso >= maior * 0.35 ? i : -1)).filter(i => i >= 0);
        const r = caixaDasIlhas(lista, escolhidas);
        const area = (r.x1 - r.x0) * (r.y1 - r.y0), toda = Math.max(1e-9, (d.largura || 1) * (d.altura || 1));
        const fica = escolhidas.reduce((t, i) => t + lista[i].parte, 0);
        const ladoTodo = Math.max(d.largura || 0, d.altura || 0), ladoFica = Math.max(r.x1 - r.x0, r.y1 - r.y0);
        return { ilhas: lista, escolhidas, recortar: area / toda < 0.5 && fica >= 0.7 && ladoTodo >= 1.5 * ladoFica, area: r };
    }
    function caixaDasIlhas(lista, indices, margem = 2) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        indices.forEach(i => { const il = lista[i]; if (!il) return; x0 = Math.min(x0, il.x0); y0 = Math.min(y0, il.y0); x1 = Math.max(x1, il.x1); y1 = Math.max(y1, il.y1); });
        if (!isFinite(x0)) return null;
        return { x0: x0 - margem, y0: y0 - margem, x1: x1 + margem, y1: y1 + margem };
    }

    // Recorta um desenho já importado (metros, sistema do desenho) e põe o canto do
    // recorte em (0, 0). Linhas cortadas na borda; objetos ficam se o centro está dentro.
    // A posição na planta (x, y, rotação, escala) continua apontando o mesmo lugar.
    function recortar(d, r) {
        const x0 = Math.max(0, r.x0), y0 = Math.max(0, r.y0), x1 = Math.min(d.largura, r.x1), y1 = Math.min(d.altura, r.y1);
        if (!(x1 > x0 && y1 > y0)) throw new Error("A área escolhida está fora do desenho.");
        const R = { x0, y0, x1, y1 };
        const r3 = v => Math.round(v * 1000) / 1000;
        const linhas = [];
        let pontos = 0;
        (d.linhas || []).forEach(l => cortarPolilinha(l.p, R).forEach(q => {
            linhas.push({ c: l.c, p: q.map((v, i) => r3(v - (i % 2 ? y0 : x0))) });
            pontos += q.length / 2;
        }));
        const objetos = (d.objetos || []).filter(o => o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1).map(o => Object.assign({}, o, { x: r3(o.x - x0), y: r3(o.y - y0) }));
        const dentro = o => o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1;
        const textos = (d.textos || []).filter(dentro).map(t => Object.assign({}, t, { x: r3(t.x - x0), y: r3(t.y - y0) }));
        const arcos = (d.arcos || []).filter(dentro).map(a => Object.assign({}, a, { x: r3(a.x - x0), y: r3(a.y - y0), x0: r3(a.x0 - x0), y0: r3(a.y0 - y0), x1: r3(a.x1 - x0), y1: r3(a.y1 - y0) }));
        const usadas = new Map();
        linhas.forEach(l => usadas.set(l.c, (usadas.get(l.c) || 0) + 1));
        const pos = paraPlanta(d, x0, y0);
        const antes = d.recorte || null;
        return Object.assign({}, d, {
            linhas, objetos, pontos, textos, arcos,
            camadas: (d.camadas || []).map((c, i) => Object.assign({}, c, { linhas: usadas.get(i) || 0 })),
            largura: r3(x1 - x0), altura: r3(y1 - y0),
            x: r3(pos.x), y: r3(pos.y),
            recorte: { x0: r3(x0 + (antes ? antes.x0 : 0)), y0: r3(y0 + (antes ? antes.y0 : 0)), largura: r3(x1 - x0), altura: r3(y1 - y0),
                original: antes ? antes.original : { largura: d.largura, altura: d.altura } }
        });
    }

    /* ---------- revisão do desenho (0.29) ---------- */
    // Acha o deslocamento (dx, dy) que leva o desenho NOVO para cima do ANTIGO
    // (os dois em metros, cada um no seu sistema): antigo = novo + (dx, dy).
    // Não depende da origem do arquivo: as linhas compridas que não mudaram de
    // uma revisão para a outra (paredes, pilares, racks) votam no deslocamento.
    // Devolve { dx, dy, votos, conferidas, confianca } ou null.
    function registrar(antigo, novo, opcoes = {}) {
        const minimo = opcoes.minimo || 1.0;          // trechos menores que isso não votam
        const trechos = (d, max) => {
            const lista = [];
            (d.linhas || []).forEach(l => {
                const c = d.camadas && d.camadas[l.c];
                if (c && (c.uso === "oculta" || c.visivel === false)) return;
                for (let i = 2; i < l.p.length; i += 2) {
                    const ax = l.p[i - 2], ay = l.p[i - 1], bx = l.p[i], by = l.p[i + 1];
                    const L = Math.hypot(bx - ax, by - ay);
                    if (L < minimo) continue;
                    let ang = Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
                    ang = ((ang % 180) + 180) % 180;
                    lista.push({ ax, ay, bx, by, L, ang });
                }
            });
            lista.sort((u, v) => v.L - u.L);
            return max ? lista.slice(0, max) : lista;
        };
        const velhos = trechos(antigo, 400), novos = trechos(novo, 0);
        if (!velhos.length || !novos.length) return null;
        // índice dos novos por (comprimento em 2 cm, ângulo em 0,5°)
        const chave = (L, a) => Math.round(L * 50) + ":" + Math.round(a * 2) % 360;
        const indice = new Map();
        novos.forEach(t => { const k = chave(t.L, t.ang); if (!indice.has(k)) indice.set(k, []); indice.get(k).push(t); });
        const votos = new Map();
        const votar = (dx, dy) => { const k = Math.round(dx * 50) + "," + Math.round(dy * 50); votos.set(k, (votos.get(k) || 0) + 1); };
        velhos.forEach(v => {
            const vistos = new Set();
            for (const dL of [-1, 0, 1]) for (const dA of [-1, 0, 1]) {
                const lista = indice.get((Math.round(v.L * 50) + dL) + ":" + ((Math.round(v.ang * 2) + dA + 360) % 360));
                if (!lista) continue;
                lista.forEach(n => {
                    if (vistos.has(n)) return;
                    vistos.add(n);
                    // mesma direção ou invertida
                    votar(v.ax - n.ax, v.ay - n.ay);
                    votar(v.ax - n.bx, v.ay - n.by);
                });
            }
        });
        let melhor = null, mais = 0;
        votos.forEach((n, k) => { if (n > mais) { mais = n; melhor = k; } });
        if (!melhor) return null;
        // refina: média dos votos das células vizinhas da vencedora
        const [kx, ky] = melhor.split(",").map(Number);
        let sx = 0, sy = 0, sn = 0;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const n = votos.get((kx + i) + "," + (ky + j)) || 0; sx += (kx + i) * n; sy += (ky + j) * n; sn += n; }
        return { dx: Math.round(sx / sn / 50 * 1000) / 1000, dy: Math.round(sy / sn / 50 * 1000) / 1000, votos: mais, conferidas: velhos.length, confianca: Math.min(1, mais / velhos.length) };
    }

    // O que mudou entre dois desenhos já no mesmo sistema (o novo deslocado por dx, dy):
    // trechos (em 5 cm) que só existem num deles. Devolve { novos, removidos, iguais }
    // com os trechos [x0, y0, x1, y1] no sistema do ANTIGO (no máximo "limite" de cada).
    function diferencas(antigo, novo, dx = 0, dy = 0, limite = 20000, borda = null) {
        const k5 = v => Math.round(v * 20);
        const chave = (ax, ay, bx, by) => { const a = k5(ax) + "," + k5(ay), b = k5(bx) + "," + k5(by); return a < b ? a + "|" + b : b + "|" + a; };
        const juntar = (d, ox, oy) => {
            const m = new Map();
            (d.linhas || []).forEach(l => {
                const c = d.camadas && d.camadas[l.c];
                if (c && (c.uso === "oculta" || c.visivel === false)) return;
                for (let i = 2; i < l.p.length; i += 2) {
                    const t = [l.p[i - 2] + ox, l.p[i - 1] + oy, l.p[i] + ox, l.p[i + 1] + oy];
                    if (Math.hypot(t[2] - t[0], t[3] - t[1]) < 0.05) continue;
                    m.set(chave(...t), t);
                }
            });
            return m;
        };
        const velho = juntar(antigo, 0, 0), recente = juntar(novo, dx, dy);
        // tolera o arredondamento da simplificação: uma ponta a 5 cm conta como igual
        const perto = (mapa, t) => {
            for (const ex of [-1, 0, 1]) for (const ey of [-1, 0, 1]) for (const fx of [-1, 0, 1]) for (const fy of [-1, 0, 1]) {
                const a = (k5(t[0]) + ex) + "," + (k5(t[1]) + ey), b = (k5(t[2]) + fx) + "," + (k5(t[3]) + fy);
                if (mapa.has(a < b ? a + "|" + b : b + "|" + a)) return true;
            }
            return false;
        };
        const novos = [], removidos = [];
        let iguais = 0;
        // na borda do recorte as linhas são cortadas de jeitos diferentes: não conta
        if (borda) {
            const naBorda = (x, y) => Math.abs(x - borda.x0) < 0.06 || Math.abs(x - borda.x1) < 0.06 || Math.abs(y - borda.y0) < 0.06 || Math.abs(y - borda.y1) < 0.06;
            [velho, recente].forEach(m => m.forEach((t, k) => { if (naBorda(t[0], t[1]) || naBorda(t[2], t[3])) m.delete(k); }));
        }
        recente.forEach(t => { if (perto(velho, t)) iguais++; else if (novos.length < limite) novos.push(t); });
        velho.forEach(t => { if (!perto(recente, t) && removidos.length < limite) removidos.push(t); });
        return { novos, removidos, iguais };
    }

    /* ---------- posição do desenho na planta ---------- */
    // ponto do desenho (metros, local) -> planta
    function paraPlanta(d, x, y) {
        const a = (d.rotacao || 0) * Math.PI / 180, e = d.escala || 1;
        return { x: d.x + e * (x * Math.cos(a) - y * Math.sin(a)), y: d.y + e * (x * Math.sin(a) + y * Math.cos(a)) };
    }
    function daPlanta(d, x, y) {
        const a = (d.rotacao || 0) * Math.PI / 180, e = d.escala || 1;
        const dx = (x - d.x) / e, dy = (y - d.y) / e;
        return { x: dx * Math.cos(a) + dy * Math.sin(a), y: -dx * Math.sin(a) + dy * Math.cos(a) };
    }
    // Alinha por dois pares (ponto do desenho, local) -> (ponto da planta).
    // ajustarEscala = false: mantém a escala (só gira e move), o normal com DXF em unidade certa.
    function alinharDoisPontos(d, a1, b1, a2, b2, ajustarEscala = false) {
        const va = { x: a2.x - a1.x, y: a2.y - a1.y }, vb = { x: b2.x - b1.x, y: b2.y - b1.y };
        const la = Math.hypot(va.x, va.y), lb = Math.hypot(vb.x, vb.y);
        if (la < 1e-6 || lb < 1e-6) throw new Error("Os dois pontos precisam ser diferentes.");
        const rot = Math.atan2(vb.y, vb.x) - Math.atan2(va.y, va.x);
        const escala = ajustarEscala ? lb / la : (d.escala || 1);
        const c = Math.cos(rot), s = Math.sin(rot);
        const x = b1.x - escala * (a1.x * c - a1.y * s), y = b1.y - escala * (a1.x * s + a1.y * c);
        let graus = rot * 180 / Math.PI;
        graus = ((graus % 360) + 360) % 360;
        return Object.assign({}, d, { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, rotacao: Math.round(graus * 1000) / 1000, escala: Math.round(escala * 100000) / 100000 });
    }
    // vértice do desenho mais perto de um ponto da planta (para "pegar" o canto certo)
    function verticeMaisPerto(d, x, y, raio = 0.5) {
        const q = daPlanta(d, x, y), r = raio / (d.escala || 1);
        let melhor = null, dist = r;
        (d.linhas || []).forEach(l => {
            if (d.camadas[l.c] && (d.camadas[l.c].uso === "oculta" || !d.camadas[l.c].visivel)) return;
            for (let i = 0; i < l.p.length; i += 2) {
                const dd = Math.hypot(l.p[i] - q.x, l.p[i + 1] - q.y);
                if (dd < dist) { dist = dd; melhor = { x: l.p[i], y: l.p[i + 1] }; }
            }
        });
        return melhor;
    }
    // linhas das camadas "paredes", já na planta: [[x0, y0, x1, y1], ...]
    function paredesNaPlanta(d) {
        const lista = [];
        if (!d) return lista;
        (d.linhas || []).forEach(l => {
            const c = d.camadas[l.c];
            if (!c || c.uso !== "paredes") return;
            for (let i = 2; i < l.p.length; i += 2) {
                const a = paraPlanta(d, l.p[i - 2], l.p[i - 1]), b = paraPlanta(d, l.p[i], l.p[i + 1]);
                lista.push([a.x, a.y, b.x, b.y]);
            }
        });
        return lista;
    }

    const Dxf = { BLOCO_GRANDE, ler, lerArquivo, paraDesenho, simplificarPts, ilhas, sugerirRecorte, caixaDasIlhas, recortar, registrar, diferencas, paraPlanta, daPlanta, alinharDoisPontos, verticeMaisPerto, paredesNaPlanta, UNIDADES, LIMITE_PONTOS, LIMITE_ENTIDADES, LIMITE_BYTES };
    if (typeof module !== "undefined" && module.exports) module.exports = Dxf;
    else raiz.Dxf = Dxf;
})(typeof window !== "undefined" ? window : globalThis);
