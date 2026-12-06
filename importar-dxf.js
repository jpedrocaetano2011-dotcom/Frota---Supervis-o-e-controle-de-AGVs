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
    const LIMITE_ENTIDADES = 2000000;     // só conta o que vira linha (texto, hachura e cota não contam)
    const LIMITE_BYTES = 400 * 1024 * 1024;   // tamanho máximo do arquivo (um só lugar para o site todo)
    const LOTE = 5000;                    // entidades interpretadas por vez (a memória não cresce com o arquivo)
    const PEDACO = 4 * 1024 * 1024;       // caracteres por pedaço em Dxf.ler(texto)
    // tipos que o leitor realmente usa; o resto só é contado
    const USADAS = new Set(["LINE", "LWPOLYLINE", "POLYLINE", "VERTEX", "SEQEND", "CIRCLE", "ARC", "ELLIPSE", "SPLINE", "INSERT", "SOLID", "TRACE"]);
    const SILENCIOSAS = new Set(["VERTEX", "SEQEND", "ATTRIB", "ATTDEF", "VIEWPORT"]);   // nem aparecem no aviso "ficaram de fora"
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
                // 0.25: só o nível de cima (o bloco inteiro é um objeto; o que está dentro dele não)
                if (profundidade === 0 && polis.length > antes && objetos.length < MAX_OBJETOS) {
                    const novas = polis.slice(antes);
                    const nomeCamada = novas[0].camada;
                    if (e.tipo === "INSERT") {
                        const graus = num(e, 50) * (espelho ? -1 : 1);
                        const k = caixa(novas, graus);
                        if (k) objetos.push({ f: "BLOCO", b: (valor(e, 2, "") || "").trim(), c: nomeCamada, x: k.x, y: k.y, w: k.w, h: k.h, r: graus });
                    } else if (e.tipo === "CIRCLE") {
                        const centro = aplicar(mo, [num(e, 10), num(e, 20)]);
                        objetos.push({ f: "CIRC", c: nomeCamada, x: centro[0], y: centro[1], w: 2 * num(e, 40), h: 2 * num(e, 40), r: 0 });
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
                                if (k) objetos.push({ f: "RET", c: nomeCamada, x: k.x, y: k.y, w: k.w, h: k.h, r: graus });
                            }
                        }
                    }
                }
            }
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
        return { polis, objetos, camadas: [...camadas.values()], unidade, fator, insunits, limites, avisos, ignoradas };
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

    // Em metros, simplificado e com o canto inferior esquerdo em (0, 0)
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
        for (const p of lido.polis) {
            const m = p.pts.map((v, i) => r3((v - (i % 2 ? L.y0 : L.x0)) * fator));
            let comp = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
            for (let i = 0; i < m.length; i += 2) {
                if (m[i] < x0) x0 = m[i]; if (m[i] > x1) x1 = m[i];
                if (m[i + 1] < y0) y0 = m[i + 1]; if (m[i + 1] > y1) y1 = m[i + 1];
                if (i >= 2) comp += Math.hypot(m[i] - m[i - 2], m[i + 1] - m[i - 1]);
            }
            if (comp < 0.02) continue;
            prep.push({ c: indice.get(p.camada), m, ext: Math.max(x1 - x0, y1 - y0), parede: ehParede(p.camada) });
        }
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
        const camadas = lido.camadas.map((c, i) => ({
            nome: c.nome, linhas: linhas.filter(l => l.c === i).length, visivel: true,
            uso: /parede|wall|alvenaria|muro/i.test(c.nome) ? "paredes" : /text|cota|dim|hatch|hach|anota/i.test(c.nome) ? "oculta" : "fundo"
        }));
        // 0.25: objetos (blocos e formas) em metros, no mesmo canto (0, 0) do desenho
        const objetos = (lido.objetos || []).map(o => ({ f: o.f, b: o.b || "", c: o.c, x: r3((o.x - L.x0) * fator), y: r3((o.y - L.y0) * fator),
            w: r3(o.w * fator), h: r3(o.h * fator), r: Math.round(((o.r % 360) + 360) % 360 * 100) / 100 })).filter(o => o.w > 0.02 || o.h > 0.02);
        return {
            nome: String(nomeArquivo).slice(0, 80), unidade: lido.unidade, fator,
            camadas, linhas, objetos,
            x: 0, y: 0, rotacao: 0, escala: 1, opacidade: 0.55,
            largura: r3((L.x1 - L.x0) * fator), altura: r3((L.y1 - L.y0) * fator),
            pontos: total, tolerancia: tol,
            avisos: lido.avisos.concat(tol > 0.01 ? [`Desenho muito detalhado: simplificado com tolerância de ${Math.round(tol * 100)} cm.`] : [],
                descartados ? [`${descartados} detalhes pequenos (menores que ${Math.round(tol * 200)} cm) foram descartados.`] : [],
                cortados ? [`O desenho é enorme: ficaram os ${linhas.length} maiores elementos (${cortados} menores foram descartados). As camadas de parede são mantidas primeiro.`] : []),
            camadasVazias: lido.camadas.filter((c, i) => !usadas.has(i)).length
        };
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

    const Dxf = { ler, lerArquivo, paraDesenho, simplificarPts, paraPlanta, daPlanta, alinharDoisPontos, verticeMaisPerto, paredesNaPlanta, UNIDADES, LIMITE_PONTOS, LIMITE_ENTIDADES, LIMITE_BYTES };
    if (typeof module !== "undefined" && module.exports) module.exports = Dxf;
    else raiz.Dxf = Dxf;
})(typeof window !== "undefined" ? window : globalThis);
