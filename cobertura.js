/* ============================================================
   COBERTURA 3D DO DESENHO (0.30)
   ============================================================
   O gêmeo digital está pronto quando todo traço do DXF que é coisa de
   verdade (parede, máquina, rack...) tem um objeto 3D em cima. Aqui:

   1. paredes(vista): acha as paredes pela GEOMETRIA (duas linhas retas
      paralelas, 8 a 40 cm uma da outra, na mesma camada), quando o CAD
      não tem camada de parede. Vira objeto PAREDE (origemGeo "parede").
   2. calcular(vista): amostra o traço do desenho a cada 20 cm e separa
      em: dentro de um objeto 3D, camada de parede, "só desenho"
      (marcação, texto, cota: pelo nome ou conferida) e PENDENTE. O
      pendente vira "manchas" (por camada, traço junto) com tamanho,
      giro e um tipo sugerido: cada uma vira objeto num clique, ou é
      conferida como "só desenho".

   A vista é a planta de um ambiente (Planta.vistaAmbiente): o desenho
   e os objetos dele. Funciona no navegador e no Node (testes).
*/
(function (raiz) {
    "use strict";
    const PASSO = 0.2;          // m entre amostras do traço
    const GRADE = 0.4;          // m: traço a menos disso é da mesma mancha
    const MIUDEZA = 0.8;        // m de traço: menos que isso é ruído (não vira pendência)
    const APOIO = /defpoints|demarc|legenda|\bcota|(^|[^a-z])dimens|texto|\btext|hach|tracejad|localiza|\binfo\b|carimbo|selo|moldura|cadeira|chair|cal[cç]ada|tapete|vegeta|arvore|árvore|viewport|^am_(?![01]$)|hidden|eixo|center|\bcl\b|grid|malha_?ref|piso|faixa/i;

    const chaveGrade = (gx, gy) => (gx + 1048576) * 2097152 + (gy + 1048576);   // exata para |g| < 1 milhão
    const temPlanta = () => typeof Planta !== "undefined" ? Planta : (typeof require === "function" ? require("./planta.js") : null);
    const nomeCamada = c => String(c?.nome || "");
    const ehApoio = nome => APOIO.test(String(nome || ""));
    // a camada conta como "só desenho": o que a pessoa disse, senão pelo nome
    // 0.31: o contorno de hachura fina ("Pintado · ...") é parede, nunca desenho de apoio
    // (a camada de origem decide: "Pintado · DEMARCAÇÃO" continua sendo só desenho)
    const soDesenho = c => !c ? true : typeof c.semObjeto === "boolean" ? c.semObjeto
        : /^Pintado · /.test(c.nome) ? ehApoio(c.nome.slice(10).replace(/hach\w*|hatch\w*/gi, "")) : ehApoio(c.nome);

    function transformacao(d) {
        const a = (d.rotacao || 0) * Math.PI / 180, e = d.escala || 1, c = Math.cos(a), s = Math.sin(a);
        return {
            e, giro: d.rotacao || 0,
            paraPlanta: (x, y) => [d.x + e * (x * c - y * s), d.y + e * (x * s + y * c)],
            daPlanta: (x, y) => { const u = (x - d.x) / e, v = (y - d.y) / e; return [u * c + v * s, -u * s + v * c]; }
        };
    }

    // índice de retângulos girados (planta): "este ponto está dentro de algum?"
    function indiceRetangulos(lista, margem = 0) {
        const C = 2, grade = new Map();
        lista.forEach((o, k) => {
            const rx = o.largura / 2 + margem, ry = o.profundidade / 2 + margem, R = Math.hypot(rx, ry);
            for (let gx = Math.floor((o.x - R) / C); gx <= Math.floor((o.x + R) / C); gx++)
                for (let gy = Math.floor((o.y - R) / C); gy <= Math.floor((o.y + R) / C); gy++) {
                    const ch = chaveGrade(gx, gy);
                    let l = grade.get(ch); if (!l) grade.set(ch, l = []); l.push(k);
                }
        });
        const trig = lista.map(o => { const a = -(o.rotacao || 0) * Math.PI / 180; return [Math.cos(a), Math.sin(a)]; });
        return (x, y) => {
            const l = grade.get(chaveGrade(Math.floor(x / C), Math.floor(y / C)));
            if (!l) return -1;
            for (const k of l) {
                const o = lista[k], [c, s] = trig[k];
                const dx = x - o.x, dy = y - o.y;
                if (Math.abs(dx * c - dy * s) <= o.largura / 2 + margem && Math.abs(dx * s + dy * c) <= o.profundidade / 2 + margem) return k;
            }
            return -1;
        };
    }

    // objeto do layout que aparece no 3D (tem altura): conta como coberto
    function objetos3d(vista) {
        const P = temPlanta();
        // 0.33: a demarcação de piso não tem altura, mas é o que aquele traço do desenho é
        return (vista.layout || []).filter(o => { const t = P.TIPOS_LAYOUT[o.tipo]; return o.tipo === "DEMARCACAO" || (Number(o.altura) || (t && t.altura) || 0) > 0; });
    }
    // 0.31: para a cobertura, a porta cobre também o arco e a folha (o giro dela, dos dois lados)
    const PORTAS = new Set(["PORTA", "PORTAO", "PORTA_AUTOMATICA"]);
    const comGiroDaPorta = lista => lista.map(o => PORTAS.has(o.tipo) ? Object.assign({}, o, { profundidade: Math.max(o.profundidade, 2 * Math.min(o.largura, 1.6) + 0.1) }) : o);

    /* ---------------- 1. paredes pela geometria ---------------- */
    function paredes(vista, opcoes = {}) {
        const d = vista && vista.desenho;
        if (!d) return { paredes: [], metros: 0 };
        const espMin = opcoes.espMin ?? 0.08, espMax = opcoes.espMax ?? 0.40, compMin = opcoes.compMin ?? 1.0;
        // 0.33: linha dupla fina (até 12 cm) é faixa pintada no chão (limite de posto de
        // trabalho, de área), não parede: vira DEMARCACAO (não é obstáculo). 0 = desliga.
        const espDem = opcoes.espDemarcacao ?? 0.12;
        const T = transformacao(d), e = T.e;
        // traços retos (no sistema do desenho; distâncias em metros = × escala)
        const segs = [];
        d.linhas.forEach(l => {
            const cam = d.camadas[l.c];
            if (!cam || cam.uso === "oculta" || cam.visivel === false || soDesenho(cam)) return;
            // já é parede pela camada (0.31: as portas pedem as paredes dessas camadas também, para achar o eixo)
            if ((cam.uso === "paredes") !== Boolean(opcoes.soCamadasParede)) return;
            for (let i = 2; i < l.p.length; i += 2) {
                const x0 = l.p[i - 2], y0 = l.p[i - 1], x1 = l.p[i], y1 = l.p[i + 1];
                const c = Math.hypot(x1 - x0, y1 - y0) * e;
                if (c < 0.6) continue;
                segs.push({ x0, y0, x1, y1, c, cam: l.c, ux: (x1 - x0) * e / c, uy: (y1 - y0) * e / c });
            }
        });
        // vizinhos por grade (no desenho)
        const C = 1 / e, grade = new Map();
        const chave = chaveGrade;
        segs.forEach((s, k) => {
            const n = Math.max(1, Math.ceil(s.c));
            for (let i = 0; i <= n; i++) {
                const x = s.x0 + (s.x1 - s.x0) * i / n, y = s.y0 + (s.y1 - s.y0) * i / n;
                const ch = chave(Math.floor(x / C), Math.floor(y / C));
                let l = grade.get(ch); if (!l) grade.set(ch, l = new Set()); l.add(k);
            }
        });
        // o que já é objeto 3D sólido (racks, esteiras, máquinas): linha dupla ali dentro não é parede
        const dentro = indiceRetangulos(objetos3d(vista).filter(o => o.origemGeo !== "parede" && o.tipo !== "DEMARCACAO"), 0.02);
        const pecas = [];
        segs.forEach((s, k) => {
            const viz = new Set();
            const n = Math.max(1, Math.ceil(s.c));
            for (let i = 0; i <= n; i++) {
                const x = s.x0 + (s.x1 - s.x0) * i / n, y = s.y0 + (s.y1 - s.y0) * i / n;
                const gx = Math.floor(x / C), gy = Math.floor(y / C);
                for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = grade.get(chave(gx + a, gy + b)); if (l) l.forEach(j => { if (j > k) viz.add(j); }); }
            }
            for (const j of viz) {
                const t = segs[j];
                if (t.cam !== s.cam) continue;
                if (Math.abs(s.ux * t.uy - s.uy * t.ux) > 0.02) continue;          // paralelos (~1°)
                const dist = Math.abs((t.x0 - s.x0) * e * -s.uy + (t.y0 - s.y0) * e * s.ux);
                if (dist < espMin || dist > espMax) continue;
                // sobreposição ao longo de s (metros, a partir de s.x0)
                const p0 = (t.x0 - s.x0) * e * s.ux + (t.y0 - s.y0) * e * s.uy, p1 = (t.x1 - s.x0) * e * s.ux + (t.y1 - s.y0) * e * s.uy;
                const ini = Math.max(0, Math.min(p0, p1)), fim = Math.min(s.c, Math.max(p0, p1));
                if (fim - ini < Math.max(compMin * 0.6, 0.6 * Math.min(s.c, t.c))) continue;
                // linha do meio, na planta
                const lado = ((t.x0 - s.x0) * e * -s.uy + (t.y0 - s.y0) * e * s.ux) >= 0 ? 1 : -1;
                const mx = (ini + fim) / 2;
                const cx = s.x0 + (s.ux * mx - s.uy * lado * dist / 2) / e, cy = s.y0 + (s.uy * mx + s.ux * lado * dist / 2) / e;
                const [px, py] = T.paraPlanta(cx, cy);
                if (dentro(px, py) >= 0) continue;
                const ang = Math.atan2(s.uy, s.ux) * 180 / Math.PI + T.giro;
                pecas.push({ x: px, y: py, comp: fim - ini, esp: dist, ang: ((ang % 180) + 180) % 180, cam: s.cam });
            }
        });
        // junta pedaços na mesma reta (mesma direção, mesmo afastamento, mesma espessura)
        const rad = g => g * Math.PI / 180;
        pecas.forEach(q => {
            const a = rad(q.ang), ux = Math.cos(a), uy = Math.sin(a);
            q.off = q.x * -uy + q.y * ux;
            q.t0 = q.x * ux + q.y * uy - q.comp / 2; q.t1 = q.t0 + q.comp;
        });
        pecas.sort((a, b) => a.ang - b.ang || a.off - b.off || a.t0 - b.t0);
        const linhas = [];
        for (const q of pecas) {
            let alvo = null;
            for (let i = linhas.length - 1; i >= 0 && i >= linhas.length - 60; i--) {
                const L = linhas[i];
                const dAng = Math.min(Math.abs(L.ang - q.ang), 180 - Math.abs(L.ang - q.ang));
                if (dAng < 1 && Math.abs(L.off - q.off) < 0.04 && Math.abs(L.esp - q.esp) < 0.03 && q.t0 <= L.t1 + 0.06 && q.t1 >= L.t0 - 0.06) { alvo = L; break; }
            }
            if (alvo) { alvo.t0 = Math.min(alvo.t0, q.t0); alvo.t1 = Math.max(alvo.t1, q.t1); }
            else linhas.push(Object.assign({}, q));
        }
        // parede de três linhas (acabamento): fica a mais grossa que contém as outras
        const res = linhas.filter(L => L.t1 - L.t0 >= compMin);
        res.sort((a, b) => b.esp - a.esp);
        const fica = [];
        for (const L of res) {
            const contida = fica.some(F => {
                const dAng = Math.min(Math.abs(F.ang - L.ang), 180 - Math.abs(F.ang - L.ang));
                return dAng < 1.5 && Math.abs(F.off - L.off) + L.esp / 2 <= F.esp / 2 + 0.02 && L.t0 >= F.t0 - 0.1 && L.t1 <= F.t1 + 0.1;
            });
            if (!contida) fica.push(L);
        }
        // cantos: a ponta que encosta numa parede atravessada vai até a face de fora dela
        // (senão sobra um quadradinho aberto em cada canto); ponta solta (vão de porta) fica
        fica.forEach(L => { const a = rad(L.ang); L.u = [Math.cos(a), Math.sin(a)]; L.n = [-Math.sin(a), Math.cos(a)]; });
        const estender = [];
        fica.forEach(L => {
            [[L.t0, -1], [L.t1, 1]].forEach(([t, sinal]) => {
                const P = [L.u[0] * t + L.n[0] * L.off, L.u[1] * t + L.n[1] * L.off];
                let melhor = null;
                for (const M of fica) {
                    if (M === L) continue;
                    const cosN = M.n[0] * L.u[0] + M.n[1] * L.u[1];
                    if (Math.abs(cosN) < 0.5) continue;                                   // quase paralelas
                    const tM = M.u[0] * P[0] + M.u[1] * P[1];
                    if (tM < M.t0 - M.esp - 0.05 || tM > M.t1 + M.esp + 0.05) continue;   // fora da outra parede
                    const sC = (M.off - (M.n[0] * P[0] + M.n[1] * P[1])) / cosN;          // até a linha do meio dela
                    if (Math.abs(sC) > M.esp / 2 + L.esp / 2 + 0.05) continue;            // longe demais
                    const ext = sC * sinal + (M.esp / 2) / Math.abs(cosN);
                    if (ext > 0 && ext <= M.esp + 0.1 && (!melhor || ext > melhor)) melhor = ext;
                }
                if (melhor) estender.push([L, sinal, melhor]);
            });
        });
        estender.forEach(([L, sinal, ext]) => { if (sinal < 0) L.t0 -= ext; else L.t1 += ext; });
        const arred = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
        const tudo = fica.map(L => {
            const a = rad(L.ang), ux = Math.cos(a), uy = Math.sin(a), tm = (L.t0 + L.t1) / 2;
            const dem = espDem > 0 && L.esp <= espDem + 0.005;
            return { tipo: dem ? "DEMARCACAO" : "PAREDE", x: arred(ux * tm - uy * L.off), y: arred(uy * tm + ux * L.off), largura: arred(L.t1 - L.t0), profundidade: arred(Math.max(0.05, L.esp)),
                rotacao: arred(L.ang, 2), origemGeo: dem ? "demarcacao" : "parede", nome: "", camada: nomeCamada(d.camadas[L.cam]) };
        });
        const lista = tudo.filter(w => w.tipo === "PAREDE"), demarcacoes = tudo.filter(w => w.tipo === "DEMARCACAO");
        return { paredes: lista, metros: lista.reduce((t, w) => t + w.largura, 0), demarcacoes, metrosDemarcacao: demarcacoes.reduce((t, w) => t + w.largura, 0) };
    }

    /* ---------------- 2. cobertura e pendências ---------------- */
    // chave estável de uma mancha (sobrevive a recalcular e a revisões iguais)
    const chaveMancha = m => `${m.camada}|${Math.round(m.cx * 2) / 2}|${Math.round(m.cy * 2) / 2}|${Math.round(Math.max(m.w, m.h) * 2) / 2}`;

    function calcular(vista, opcoes = {}) {
        const d = vista && vista.desenho;
        const vazio = { total: 0, obj: 0, parede: 0, soDesenho: 0, conferido: 0, pendente: 0, manchas: [], porCamada: [], pendentes: new Float64Array(0) };
        if (!d || !Array.isArray(d.linhas)) return vazio;
        const T = transformacao(d), e = T.e, passo = PASSO / e;
        const objs = comGiroDaPorta(objetos3d(vista));
        const dentroObj = indiceRetangulos(objs, 0.08);
        // blocos do DXF (no sistema do desenho) para dar nome à mancha
        const blocos = (d.objetos || []).filter(o => o.f === "BLOCO" && !o.pai).map(o => ({ x: o.x, y: o.y, largura: o.w, profundidade: o.h, rotacao: o.r, b: o.b }));
        const dentroBloco = indiceRetangulos(blocos, 0.05);
        const tot = { obj: 0, parede: 0, soDesenho: 0, conferido: 0, pendente: 0 };
        const amostras = new Map();   // camada -> [x, y, ...] (desenho)
        const pendSeg = [];           // segmentos pendentes (desenho) para o mapa
        const angCam = new Map();
        for (const l of d.linhas) {
            const cam = d.camadas[l.c];
            if (!cam || cam.uso === "oculta" || cam.visivel === false) continue;
            const soDes = soDesenho(cam), parede = cam.uso === "paredes";
            for (let i = 2; i < l.p.length; i += 2) {
                const x0 = l.p[i - 2], y0 = l.p[i - 1], x1 = l.p[i], y1 = l.p[i + 1];
                const L = Math.hypot(x1 - x0, y1 - y0);
                if (L < 1e-9) continue;
                const n = Math.max(1, Math.ceil(L / passo)), dl = L * e / n;
                if (parede) { tot.parede += L * e; continue; }
                let ini = -1;
                for (let k = 0; k < n; k++) {
                    const t = (k + 0.5) / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
                    const [px, py] = T.paraPlanta(x, y);
                    let pend = false;
                    if (dentroObj(px, py) >= 0) tot.obj += dl;
                    else if (soDes) tot.soDesenho += dl;
                    else {
                        pend = true;
                        let a = amostras.get(l.c); if (!a) amostras.set(l.c, a = []);
                        a.push(x, y, Math.atan2(y1 - y0, x1 - x0), dl);
                    }
                    if (pend && ini < 0) ini = k;
                    if ((!pend || k === n - 1) && ini >= 0) {
                        const fim = pend ? k + 1 : k;
                        pendSeg.push(x0 + (x1 - x0) * ini / n, y0 + (y1 - y0) * ini / n, x0 + (x1 - x0) * fim / n, y0 + (y1 - y0) * fim / n, l.c);
                        ini = -1;
                    }
                }
            }
        }
        // manchas por camada
        const ignorar = new Set(d.ignorar || []);
        const manchas = [];
        const apagar = new Set();
        const celDaMancha = new Map();   // 0.31: "camada:célula" -> mancha (para dar a cada uma o seu traço)
        const IP = typeof InterpretarPlanta !== "undefined" ? InterpretarPlanta : null;
        const G = GRADE / e;
        const P = temPlanta();
        for (const [c, a] of amostras) {
            const cel = new Map();
            for (let i = 0; i < a.length; i += 4) {
                const ch = chaveGrade(Math.floor(a[i] / G), Math.floor(a[i + 1] / G));
                let l = cel.get(ch); if (!l) cel.set(ch, l = { gx: Math.floor(a[i] / G), gy: Math.floor(a[i + 1] / G), i: [] }); l.i.push(i);
            }
            const visto = new Set();
            for (const [ch, c0] of cel) {
                if (visto.has(ch)) continue;
                visto.add(ch);
                const fila = [c0], idx = [], cels = [];
                while (fila.length) {
                    const q = fila.pop(); idx.push(...q.i); cels.push(q);
                    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) {
                        const k2 = chaveGrade(q.gx + u, q.gy + v);
                        const viz = cel.get(k2);
                        if (viz && !visto.has(k2) && viz.gx === q.gx + u && viz.gy === q.gy + v) { visto.add(k2); fila.push(viz); }
                    }
                }
                // direção principal (o giro da mancha): o ângulo (mod 90°) com mais traço
                const hist = new Float64Array(90);
                let comp = 0;
                idx.forEach(i => { const g = ((Math.round(a[i + 2] * 180 / Math.PI) % 90) + 90) % 90; hist[g] += a[i + 3]; comp += a[i + 3]; });
                let gMelhor = 0; for (let g = 1; g < 90; g++) if (hist[g] > hist[gMelhor]) gMelhor = g;
                const rot = gMelhor > 45 ? gMelhor - 90 : gMelhor;     // -44..45
                const ar = -rot * Math.PI / 180, ca = Math.cos(ar), sa = Math.sin(ar);
                let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
                idx.forEach(i => { const u = a[i] * ca - a[i + 1] * sa, v = a[i] * sa + a[i + 1] * ca; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; });
                const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
                const cxD = um * ca + vm * sa, cyD = -um * sa + vm * ca;      // centro (desenho)
                const [cx, cy] = T.paraPlanta(cxD, cyD);
                // as amostras de um contorno fechado já vão de ponta a ponta (sem folga)
                const w = Math.max(0.1, (u1 - u0) * e), h = Math.max(0.1, (v1 - v0) * e);
                const m = { camada: nomeCamada(d.camadas[c]), c, cx: Math.round(cx * 1000) / 1000, cy: Math.round(cy * 1000) / 1000, w: Math.round(w * 100) / 100, h: Math.round(h * 100) / 100,
                    rotacao: Math.round((rot + T.giro) * 100) / 100, comp: Math.round(comp * 10) / 10,
                    dx: cxD, dy: cyD, dw: u1 - u0, dh: v1 - v0, drot: rot };   // no sistema do desenho (para o contorno e o texto)
                const kb = dentroBloco(cxD, cyD);
                if (kb >= 0) m.bloco = blocos[kb].b;
                const maior = Math.max(m.w, m.h), menor = Math.min(m.w, m.h);
                m.tipo = comp < MIUDEZA ? "miudeza" : menor < 0.35 && maior >= 1.5 ? "linha" : maior > 25 ? "grande" : "objeto";
                m.chave = chaveMancha(m);
                if (m.tipo === "miudeza" || ignorar.has(m.chave)) {
                    if (m.tipo === "miudeza") tot.soDesenho += comp; else tot.conferido += comp;
                    cels.forEach(q => apagar.add(c + ":" + chaveGrade(q.gx, q.gy)));   // não sai em laranja no mapa
                    continue;
                }
                tot.pendente += comp;
                // 0.31: o texto escrito ali no desenho dá nome e tipo
                const texto = m.tipo === "objeto" && IP && IP.textoEm ? IP.textoEm(d, cxD, cyD, m.dw, m.dh, rot, 0.3 / e) : null;   // área grande: o texto de dentro é de outra coisa
                if (texto) m.texto = texto;
                m.sugestao = sugerirTipo(m, P);
                cels.forEach(q => celDaMancha.set(c + ":" + chaveGrade(q.gx, q.gy), m));
                m.segs = [];
                if (/mezan/i.test(m.camada + " " + (m.bloco || ""))) m.dica = "mezanino";
                manchas.push(m);
            }
        }
        // o traço de cada mancha (para virar contorno exato ou parede de linha)
        for (let i = 0; i < pendSeg.length; i += 5) {
            const mx = (pendSeg[i] + pendSeg[i + 2]) / 2, my = (pendSeg[i + 1] + pendSeg[i + 3]) / 2;
            const m = celDaMancha.get(pendSeg[i + 4] + ":" + chaveGrade(Math.floor(mx / G), Math.floor(my / G)));
            if (m) m.segs.push(pendSeg[i], pendSeg[i + 1], pendSeg[i + 2], pendSeg[i + 3]);
        }
        manchas.forEach(m => { m.segs = Float64Array.from(m.segs); });
        manchas.sort((a, b) => b.comp - a.comp);
        manchas.forEach((m, i) => { m.id = "M" + (i + 1); });
        // iguais: mesma camada, mesmo tamanho (±10%)
        const porForma = new Map();
        manchas.forEach(m => {
            const k = m.c + "|" + Math.round(Math.log(Math.max(0.05, Math.max(m.w, m.h))) * 10) + "|" + Math.round(Math.log(Math.max(0.05, Math.min(m.w, m.h))) * 10);
            let l = porForma.get(k); if (!l) porForma.set(k, l = []); l.push(m); m.grupoForma = k;
        });
        manchas.forEach(m => { m.iguais = m.tipo === "objeto" ? porForma.get(m.grupoForma).filter(x => x.tipo === "objeto" && semelhantes(x, m)).length : 1; });
        // por camada
        const pc = new Map();
        manchas.forEach(m => { let r = pc.get(m.c); if (!r) pc.set(m.c, r = { c: m.c, camada: m.camada, n: 0, comp: 0, auto: false }); r.n++; r.comp += m.comp; });
        const total = tot.obj + tot.parede + tot.soDesenho + tot.conferido + tot.pendente;
        cacheTransf.set(manchas, T);
        return {
            total, obj: tot.obj, parede: tot.parede, soDesenho: tot.soDesenho, conferido: tot.conferido, pendente: tot.pendente,
            pronto: total ? (total - tot.pendente) / total : 1, em3d: total ? (tot.obj + tot.parede) / total : 0,
            manchas, porCamada: [...pc.values()].sort((a, b) => b.comp - a.comp),
            camadasPeloNome: d.camadas.map((c, i) => ({ c: i, camada: c.nome, linhas: c.linhas })).filter(x => x.linhas && typeof d.camadas[x.c].semObjeto !== "boolean" && ehApoio(x.camada)),
            pendentes: Float64Array.from(filtrarPendentes(pendSeg, apagar, G))
        };
    }
    // tira do traço laranja o que é miudeza ou foi conferido (pelo meio de cada pedaço)
    function filtrarPendentes(seg, apagar, G) {
        if (!apagar.size) return seg;
        const out = [];
        for (let i = 0; i < seg.length; i += 5) {
            const mx = (seg[i] + seg[i + 2]) / 2, my = (seg[i + 1] + seg[i + 3]) / 2;
            if (apagar.has(seg[i + 4] + ":" + chaveGrade(Math.floor(mx / G), Math.floor(my / G)))) continue;
            out.push(seg[i], seg[i + 1], seg[i + 2], seg[i + 3], seg[i + 4]);
        }
        return out;
    }
    function semelhantes(a, b) {
        const A = [Math.max(a.w, a.h), Math.min(a.w, a.h)], B = [Math.max(b.w, b.h), Math.min(b.w, b.h)];
        return a.c === b.c && Math.abs(A[0] - B[0]) <= 0.1 * B[0] + 0.05 && Math.abs(A[1] - B[1]) <= 0.1 * B[1] + 0.05;
    }
    function iguais(res, m) {
        return (res.manchas || []).filter(x => x.tipo === "objeto" && semelhantes(x, m));
    }

    // o tipo mais provável: pelo nome do bloco/camada, senão pela forma
    function sugerirTipo(m, P) {
        const IP = typeof InterpretarPlanta !== "undefined" ? InterpretarPlanta : null;
        let t = IP ? (IP.porNome(m.texto) || IP.porNome(m.bloco) || IP.porNome(m.camada)) : null;
        if (!t && IP) { const f = IP.porForma({ f: "RET", w: m.w, h: m.h }); if (f && f !== IP.IGNORAR) t = f; }
        if (!t) t = Math.min(m.w, m.h) < 0.3 && Math.max(m.w, m.h) >= 2 ? "PAREDE" : "MAQUINA";
        return P && P.TIPOS_LAYOUT[t] ? t : "MAQUINA";
    }

    // a mancha vira objeto do layout (o lado maior na largura)
    function objetoDaMancha(m, tipo) {
        const deitado = m.w >= m.h;
        const arred = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
        return { tipo, nome: String(m.texto || m.bloco || "").slice(0, 40), x: arred(m.cx), y: arred(m.cy),
            largura: arred(Math.max(0.1, deitado ? m.w : m.h)), profundidade: arred(Math.max(0.05, deitado ? m.h : m.w)),
            rotacao: arred((((m.rotacao + (deitado ? 0 : 90)) % 360) + 360) % 360, 2) };
    }

    /* ---------------- 0.31: contorno exato ---------------- */
    const cacheTransf = new WeakMap();
    // grade da mancha no sistema dela (alinhada ao giro): 1 = traço ou dentro do contorno
    function gradeDaMancha(m) {
        if (!m.segs || !m.segs.length) return null;
        const maior = Math.max(m.dw, m.dh);
        const g = Math.max(maior / 120, 1e-3);
        const nx = Math.max(1, Math.ceil(m.dw / g) + 1), ny = Math.max(1, Math.ceil(m.dh / g) + 1);
        const W = nx + 2, H = ny + 2, grade = new Uint8Array(W * H);
        const a = -m.drot * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
        const u0 = (m.dx * ca - m.dy * sa) - m.dw / 2, v0 = (m.dx * sa + m.dy * ca) - m.dh / 2;
        const marcar = (x, y) => {
            const u = x * ca - y * sa - u0, v = x * sa + y * ca - v0;
            const i = Math.min(nx - 1, Math.max(0, Math.floor(u / g))) + 1, j = Math.min(ny - 1, Math.max(0, Math.floor(v / g))) + 1;
            grade[j * W + i] = 1;
        };
        const s = m.segs;
        for (let k = 0; k < s.length; k += 4) {
            const L = Math.hypot(s[k + 2] - s[k], s[k + 3] - s[k + 1]), n = Math.max(1, Math.ceil(L / (g / 2)));
            for (let t = 0; t <= n; t++) marcar(s[k] + (s[k + 2] - s[k]) * t / n, s[k + 1] + (s[k + 3] - s[k + 1]) * t / n);
        }
        // de fora para dentro: o que a enchente não alcança é traço ou miolo
        const fora = new Uint8Array(W * H), fila = [0];
        fora[0] = 1;
        while (fila.length) {
            const q = fila.pop(), i = q % W, j = (q - i) / W;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([di, dj]) => {
                const ii = i + di, jj = j + dj;
                if (ii < 0 || jj < 0 || ii >= W || jj >= H) return;
                const r = jj * W + ii;
                if (!fora[r] && !grade[r]) { fora[r] = 1; fila.push(r); }
            });
        }
        const dentro = new Uint8Array(W * H);
        let n = 0, nb = 0;
        for (let r = 0; r < W * H; r++) { if (!fora[r]) { dentro[r] = 1; n++; } if (grade[r]) nb++; }
        return { W, H, g, dentro, n, nb, u0, v0, ca, sa };
    }
    // quanto do retângulo da mancha é "cheio" (1 = retângulo; L, T, U ficam abaixo de 0,8)
    function preenchimento(m) {
        if (m.preenche !== undefined) return m.preenche;
        const G = gradeDaMancha(m);
        const area = G ? Math.max(1, (G.W - 2) * (G.H - 2)) : 1;
        // contorno aberto (só traço, quase nada dentro): não dá para saber a forma, fica o retângulo
        m.preenche = !G || (G.n - G.nb) < 0.25 * area ? 1 : G.n / area;
        return m.preenche;
    }
    // maior retângulo só de 1 (histograma por linha)
    function maiorRetangulo(dentro, W, H) {
        const alt = new Int32Array(W);
        let melhor = { area: 0 };
        for (let j = 0; j < H; j++) {
            for (let i = 0; i < W; i++) alt[i] = dentro[j * W + i] ? alt[i] + 1 : 0;
            const pilha = [];
            for (let i = 0; i <= W; i++) {
                const h = i < W ? alt[i] : 0;
                let ini = i;
                while (pilha.length && pilha[pilha.length - 1][1] >= h) {
                    const [p, ph] = pilha.pop();
                    const area = ph * (i - p);
                    if (area > melhor.area) melhor = { area, i0: p, i1: i - 1, j0: j - ph + 1, j1: j };
                    ini = p;
                }
                pilha.push([ini, h]);
            }
        }
        return melhor;
    }
    // a mancha vira 1 a 4 objetos que seguem o contorno (L, T, U); retângulo cheio vira 1
    function objetosDaMancha(m, tipo, opcoes = {}) {
        const um = [objetoDaMancha(m, tipo)];
        if (opcoes.exato === false || m.tipo !== "objeto" || preenchimento(m) >= 0.8) return um;
        const G = gradeDaMancha(m);
        const T = cacheTransf.get(opcoes.res?.manchas) || null;
        if (!G || !T) return um;
        const dentro = G.dentro.slice(), total = G.n, pecas = [];
        while (pecas.length < 4) {
            const r = maiorRetangulo(dentro, G.W, G.H);
            if (!r.area || r.area < 0.08 * total) break;
            pecas.push(r);
            for (let j = r.j0; j <= r.j1; j++) for (let i = r.i0; i <= r.i1; i++) dentro[j * G.W + i] = 0;
            let sobra = 0; for (let k = 0; k < dentro.length; k++) sobra += dentro[k];
            if (sobra < 0.1 * total) break;
        }
        if (pecas.length < 2) return um;
        const arred = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
        return pecas.map(r => {
            // centro da peça: grade -> sistema da mancha -> desenho -> planta
            const uc = G.u0 + ((r.i0 - 1) + (r.i1 - r.i0 + 1) / 2) * G.g, vc = G.v0 + ((r.j0 - 1) + (r.j1 - r.j0 + 1) / 2) * G.g;
            const x = uc * G.ca + vc * G.sa, y = -uc * G.sa + vc * G.ca;
            const [px, py] = T.paraPlanta(x, y);
            const w = (r.i1 - r.i0 + 1) * G.g * T.e, h = (r.j1 - r.j0 + 1) * G.g * T.e;
            const deitado = w >= h;
            return { tipo, nome: String(m.texto || m.bloco || "").slice(0, 40), x: arred(px), y: arred(py),
                largura: arred(Math.max(0.1, deitado ? w : h)), profundidade: arred(Math.max(0.05, deitado ? h : w)),
                rotacao: arred((((m.rotacao + (deitado ? 0 : 90)) % 360) + 360) % 360, 2) };
        });
    }

    /* ---------------- 0.31: parede de uma linha só ---------------- */
    // os traços retos da mancha (1 m ou mais) viram paredes da espessura escolhida
    function paredesDaMancha(m, esp, res) {
        const T = cacheTransf.get(res?.manchas);
        if (!T || !m.segs) return [];
        const pecas = [];
        const s = m.segs;
        for (let k = 0; k < s.length; k += 4) {
            const [ax, ay] = T.paraPlanta(s[k], s[k + 1]), [bx, by] = T.paraPlanta(s[k + 2], s[k + 3]);
            const c = Math.hypot(bx - ax, by - ay);
            if (c < 0.05) continue;
            let ang = Math.atan2(by - ay, bx - ax) * 180 / Math.PI; ang = ((ang % 180) + 180) % 180;
            const a = ang * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a);
            const t0 = Math.min(ax * ux + ay * uy, bx * ux + by * uy), t1 = Math.max(ax * ux + ay * uy, bx * ux + by * uy);
            pecas.push({ ang, off: ax * -uy + ay * ux, t0, t1 });
        }
        pecas.sort((a, b) => a.ang - b.ang || a.off - b.off || a.t0 - b.t0);
        const linhas = [];
        pecas.forEach(q => {
            const L = linhas.find(L => Math.min(Math.abs(L.ang - q.ang), 180 - Math.abs(L.ang - q.ang)) < 1.5 && Math.abs(L.off - q.off) < 0.04 && q.t0 <= L.t1 + 0.1 && q.t1 >= L.t0 - 0.1);
            if (L) { L.t0 = Math.min(L.t0, q.t0); L.t1 = Math.max(L.t1, q.t1); } else linhas.push(Object.assign({}, q));
        });
        const arred = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
        return linhas.filter(L => L.t1 - L.t0 >= 0.8).map(L => {
            const a = L.ang * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), tm = (L.t0 + L.t1) / 2;
            return { tipo: "PAREDE", nome: "", x: arred(ux * tm - uy * L.off), y: arred(uy * tm + ux * L.off), largura: arred(L.t1 - L.t0 + esp), profundidade: arred(esp), rotacao: arred(L.ang, 2), origemGeo: "linha" };
        });
    }

    /* ---------------- 0.31: portas pelo arco de abertura ---------------- */
    // arco de 60 a 120° (40 cm a 1,6 m de raio) com a dobradiça na ponta de uma parede:
    // o raio que segue a parede é o vão da porta. Folhas duplas que se encontram viram uma porta.
    function portas(vista, paredesExtra = []) {
        const d = vista && vista.desenho;
        if (!d || !Array.isArray(d.arcos) || !d.arcos.length) return { portas: [], semParede: 0 };
        const T = transformacao(d);
        const P = temPlanta();
        const ws = (vista.layout || []).filter(o => o.tipo === "PAREDE").concat(paredesExtra, paredes(vista, { soCamadasParede: true }).paredes);
        // linhas das camadas de parede (parede de uma linha ou desenhada na camada "parede") também contam
        d.linhas.forEach(l => {
            const cam = d.camadas[l.c];
            if (!cam || cam.uso !== "paredes" || cam.visivel === false) return;
            for (let i = 2; i < l.p.length; i += 2) {
                const [ax, ay] = T.paraPlanta(l.p[i - 2], l.p[i - 1]), [bx, by] = T.paraPlanta(l.p[i], l.p[i + 1]);
                const c = Math.hypot(bx - ax, by - ay);
                if (c >= 0.3) ws.push({ x: (ax + bx) / 2, y: (ay + by) / 2, largura: c, profundidade: 0.12, rotacao: Math.atan2(by - ay, bx - ax) * 180 / Math.PI });
            }
        });
        const naParede = indiceRetangulos(ws, 0.08);
        const jaTem = indiceRetangulos((vista.layout || []).filter(o => PORTAS.has(o.tipo)), 0.3);
        const lista = [];
        let semParede = 0;
        d.arcos.forEach(a => {
            const cam = d.camadas[a.c];
            if (cam && (cam.uso === "oculta" || cam.visivel === false)) return;
            const [cx, cy] = T.paraPlanta(a.x, a.y), [x0, y0] = T.paraPlanta(a.x0, a.y0), [x1, y1] = T.paraPlanta(a.x1, a.y1);
            if (jaTem(cx, cy) >= 0) return;   // porta que já veio de bloco
            const r = Math.hypot(x0 - cx, y0 - cy);
            const opc = [[x0 - cx, y0 - cy], [x1 - cx, y1 - cy]].map(([ux, uy]) => [ux / r, uy / r]);
            let escolhido = null, esp = 0.15, eixo = null;
            for (const [ux, uy] of opc) {
                // atrás da dobradiça (no sentido contrário ao vão) tem parede alinhada com o vão?
                for (const atras of [0.1, 0.25]) {
                    const k = naParede(cx - ux * atras, cy - uy * atras);
                    if (k < 0) continue;
                    const w = ws[k], ang = (w.rotacao || 0) * Math.PI / 180;
                    if (Math.abs(Math.cos(ang) * uy - Math.sin(ang) * ux) > 0.26) continue;   // ~15°
                    escolhido = [ux, uy]; esp = w.profundidade; eixo = w; break;
                }
                if (escolhido) break;
            }
            if (!escolhido) { semParede++; return; }
            const [ux, uy] = escolhido;
            let mx = cx + ux * r / 2, my = cy + uy * r / 2;
            // a dobradiça fica na face da parede: a porta vai para o eixo dela
            if (eixo) { const nx = -uy, ny = ux, dist = (eixo.x - mx) * nx + (eixo.y - my) * ny; mx += nx * dist; my += ny * dist; }
            if (jaTem(mx, my) >= 0) return;
            let ang = Math.atan2(uy, ux) * 180 / Math.PI; ang = ((ang % 180) + 180) % 180;
            lista.push({ x: mx, y: my, largura: r, esp, ang, t0: null });
        });
        // folha dupla: duas portas na mesma reta que se encostam viram uma
        lista.forEach(p => { const a = p.ang * Math.PI / 180; p.ux = Math.cos(a); p.uy = Math.sin(a); p.off = p.x * -p.uy + p.y * p.ux; p.t = p.x * p.ux + p.y * p.uy; });
        const usadas = new Set(), juntas = [];
        lista.forEach((p, i) => {
            if (usadas.has(i)) return;
            let t0 = p.t - p.largura / 2, t1 = p.t + p.largura / 2, esp = p.esp;
            lista.forEach((q, j) => {
                if (j === i || usadas.has(j)) return;
                const dAng = Math.min(Math.abs(p.ang - q.ang), 180 - Math.abs(p.ang - q.ang));
                if (dAng > 3 || Math.abs(p.off - q.off) > 0.08) return;
                const a0 = q.t - q.largura / 2, a1 = q.t + q.largura / 2;
                if (a0 <= t1 + 0.1 && a1 >= t0 - 0.1) { t0 = Math.min(t0, a0); t1 = Math.max(t1, a1); esp = Math.max(esp, q.esp); usadas.add(j); }
            });
            usadas.add(i);
            const tm = (t0 + t1) / 2;
            juntas.push({ tipo: (t1 - t0) > 2.6 ? "PORTAO" : "PORTA", nome: "", x: tm * p.ux - p.off * p.uy, y: tm * p.uy + p.off * p.ux, largura: t1 - t0, profundidade: Math.max(0.1, esp), rotacao: p.ang, origemGeo: "porta" });
        });
        const arred = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
        return { portas: juntas.map(o => Object.assign(o, { x: arred(o.x), y: arred(o.y), largura: arred(o.largura), profundidade: arred(o.profundidade), rotacao: arred(o.rotacao, 2) })), semParede };
    }

    /* ---------------- 0.31: diferenças com a fábrica ---------------- */
    // onde os Atta pararam por obstáculo (células de 1 m, segundos parados) e a planta não tem
    // nada a menos de 2 m: alguma coisa mudou na fábrica (máquina nova, palete fixo, parede)
    function diferencas(vista, celulas, opcoes = {}) {
        const minimo = opcoes.minimoS ?? 60, ignorar = new Set(opcoes.ignorar || []);
        const amb = opcoes.amb || null, multi = Boolean(opcoes.multi);
        const objs = (vista.layout || []).filter(o => { const t = temPlanta().TIPOS_LAYOUT[o.tipo]; return t && ((t.altura || 0) > 0 || Number(o.altura) > 0); });
        const perto = indiceRetangulos(objs, 2);
        const lista = [];
        Object.entries(celulas || {}).forEach(([chave, seg]) => {
            if (!(seg >= minimo)) return;
            let ca = null, xy = chave;
            if (chave.includes("@")) [ca, xy] = chave.split("@");
            if (multi ? (ca || opcoes.principal) !== (amb || opcoes.principal) : ca) return;
            const [gx, gy] = xy.split(",").map(Number);
            if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
            const x = gx + 0.5, y = gy + 0.5;
            const k = "dif|" + (ca ? ca + "@" : "") + gx + "," + gy;
            if (ignorar.has(k) || perto(x, y) >= 0) return;
            lista.push({ chave: k, x, y, segundos: seg });
        });
        // células vizinhas são o mesmo lugar: fica a de mais tempo
        lista.sort((a, b) => b.segundos - a.segundos);
        const fica = [];
        lista.forEach(c => { if (!fica.some(f => Math.hypot(f.x - c.x, f.y - c.y) < 2.2)) fica.push(c); });
        return fica;
    }

    /* 0.33: linha dupla fina com porta é divisória (parede fina de escritório), não faixa
       pintada. Separa as "demarcações" ligadas (ponta encostando em outra) em grupos; o grupo
       que tem uma porta no eixo vira parede, o resto continua demarcação de piso. */
    // peças retas (paredes, demarcações) que se encostam pela ponta: o mesmo contorno
    function segDe(o) {
        const a = (Number(o.rotacao) || 0) * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), h = o.largura / 2;
        return { ax: o.x - ux * h, ay: o.y - uy * h, bx: o.x + ux * h, by: o.y + uy * h, ux, uy, esp: Number(o.profundidade) || 0.1 };
    }
    function distPS(px, py, q) {
        const vx = q.bx - q.ax, vy = q.by - q.ay, L2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((px - q.ax) * vx + (py - q.ay) * vy) / L2));
        return Math.hypot(px - (q.ax + vx * t), py - (q.ay + vy * t));
    }
    function gruposLigados(lista) {
        const S = lista.map(segDe);
        const pai = S.map((_, i) => i);
        const raizDe = i => { while (pai[i] !== i) { pai[i] = pai[pai[i]]; i = pai[i]; } return i; };
        const grade = new Map(), C = 2;
        S.forEach((q, i) => {
            const x0 = Math.floor(Math.min(q.ax, q.bx) / C) - 1, x1 = Math.floor(Math.max(q.ax, q.bx) / C) + 1;
            const y0 = Math.floor(Math.min(q.ay, q.by) / C) - 1, y1 = Math.floor(Math.max(q.ay, q.by) / C) + 1;
            for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) { const k = gx + "," + gy; if (!grade.has(k)) grade.set(k, []); grade.get(k).push(i); }
        });
        const perto = (x, y) => grade.get(Math.floor(x / C) + "," + Math.floor(y / C)) || [];
        S.forEach((q, i) => [[q.ax, q.ay], [q.bx, q.by]].forEach(([x, y]) => perto(x, y).forEach(j => {
            if (j !== i && distPS(x, y, S[j]) <= (q.esp + S[j].esp) / 2 + 0.15) pai[raizDe(i)] = raizDe(j);
        })));
        return { S, raizDe, perto, grupo: S.map((_, i) => raizDe(i)) };
    }
    // as peças ligadas à de índice i (ela inclusive)
    function ligadas(lista, i) {
        const g = gruposLigados(lista).grupo;
        return g.map((r, k) => r === g[i] ? k : -1).filter(k => k >= 0);
    }

    /* 0.33: linha dupla fina com porta é divisória (parede fina de escritório), não faixa
       pintada. Separa as "demarcações" ligadas (ponta encostando em outra) em grupos; o grupo
       que tem uma porta no eixo vira parede, o resto continua demarcação de piso. */
    function divisorias(demarcacoes, portasAchadas) {
        const dem = demarcacoes || [], pts = portasAchadas || [];
        if (!dem.length || !pts.length) return { paredes: [], demarcacoes: dem.slice() };
        const { S, raizDe, perto } = gruposLigados(dem);
        // porta no eixo de uma demarcação: paralela e com a ponta encostando nela
        const comPorta = new Set();
        pts.forEach(p => {
            const q = segDe(p);
            [[q.ax, q.ay], [q.bx, q.by]].forEach(([x, y]) => perto(x, y).forEach(j => {
                const r = S[j];
                if (Math.abs(q.ux * r.uy - q.uy * r.ux) > 0.05) return;
                if (distPS(x, y, r) <= r.esp / 2 + 0.25) comPorta.add(raizDe(j));
            }));
        });
        const paredes = [], resto = [];
        dem.forEach((o, i) => {
            if (comPorta.has(raizDe(i))) paredes.push(Object.assign({}, o, { tipo: "PAREDE", origemGeo: "parede" }));
            else resto.push(o);
        });
        return { paredes, demarcacoes: resto };
    }

    const Cobertura = { divisorias, ligadas, paredes, portas, calcular, iguais, objetoDaMancha, objetosDaMancha, paredesDaMancha, preenchimento, diferencas, chaveMancha, soDesenho, ehApoio, PASSO };
    if (typeof module !== "undefined" && module.exports) module.exports = Cobertura;
    else raiz.Cobertura = Cobertura;
})(typeof window !== "undefined" ? window : globalThis);
