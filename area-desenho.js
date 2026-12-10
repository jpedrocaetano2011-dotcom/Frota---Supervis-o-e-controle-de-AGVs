/* ============================================================
   ÁREA DO DESENHO (0.28): escolher o pedaço do DXF que é a planta
   ============================================================
   Um DXF de projeto vem com a planta e mais um monte de coisa em volta:
   cortes, vistas, legenda, tabela, carimbo, detalhes soltos a centenas de
   metros. Sem recorte, a planta do Eciton vira um retângulo enorme e quase
   vazio (zoom minúsculo no 2D, 3D perdido no meio do nada).

   O importador acha as "ilhas" de desenho (Dxf.sugerirRecorte). Aqui a
   pessoa vê o desenho inteiro com as ilhas marcadas, clica para pôr ou tirar
   cada uma, ou arrasta um retângulo à mão. A ilha mais cheia já vem marcada.

     AreaDesenho.montar(caixa, d, sugestao, aoMudar) -> { recorte(), resumo() }
     AreaDesenho.escolher(d)  -> Promise<{ x0, y0, x1, y1 } | null>   (desenho já importado)
   Coordenadas: metros, no sistema do desenho (o mesmo de d.linhas).
*/
const AreaDesenho = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const fmt = v => v >= 100 ? Math.round(v).toLocaleString("pt-BR") : v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
    const cor = (nome, padrao) => { try { return getComputedStyle(document.documentElement).getPropertyValue(nome).trim() || padrao; } catch (e) { return padrao; } };

    function montar(caixa, d, sugestao, aoMudar) {
        const sug = sugestao || Dxf.sugerirRecorte(d);
        const ilhas = sug.ilhas || [];
        const marcadas = new Set(sug.recortar ? sug.escolhidas : ilhas.map((_, i) => i));
        let mao = null;              // retângulo desenhado à mão (substitui as ilhas)
        caixa.innerHTML = `
            <div class="area-dxf">
                <div class="area-dxf-telas">
                    <figure class="area-dxf-tela"><canvas data-geral></canvas><figcaption>Arquivo inteiro</figcaption></figure>
                    <figure class="area-dxf-tela area-dxf-zoom"><canvas data-zoom></canvas><figcaption>Vai para a planta</figcaption></figure>
                </div>
                <div class="area-dxf-linha">
                    <span class="area-dxf-resumo" data-resumo></span>
                    <span class="area-dxf-acoes">
                        <button type="button" class="btn btn-mini" data-area="principal">Só a principal</button>
                        <button type="button" class="btn btn-mini" data-area="tudo">Desenho inteiro</button>
                    </span>
                </div>
                <small class="suave">Clique numa área para pôr ou tirar. Ou arraste para marcar um retângulo à mão.</small>
            </div>`;
        const tela = caixa.querySelector(".area-dxf-tela"), canvas = caixa.querySelector("[data-geral]"), resumoEl = caixa.querySelector("[data-resumo]");
        const zoom = caixa.querySelector("[data-zoom]"), telaZoom = zoom.parentElement;
        const L = Math.max(1e-6, d.largura), A = Math.max(1e-6, d.altura);
        let W = 0, H = 0, s = 1, ox = 0, oy = 0, fundo = null;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const paraTela = (x, y) => [ox + x * s, oy + (A - y) * s];
        const doTela = (px, py) => [(px - ox) / s, A - (py - oy) / s];

        function desenharFundo() {
            W = Math.max(200, tela.clientWidth || 320);
            H = Math.round(Math.min(300, Math.max(200, W * A / L)));
            s = Math.min((W - 12) / L, (H - 12) / A);
            ox = (W - L * s) / 2; oy = (H - A * s) / 2;
            canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
            canvas.style.width = W + "px"; canvas.style.height = H + "px";
            fundo = document.createElement("canvas");
            fundo.width = canvas.width; fundo.height = canvas.height;
            const g = fundo.getContext("2d");
            g.scale(dpr, dpr);
            g.fillStyle = cor("--mapa-papel", "#FCFCFA");
            g.fillRect(0, 0, W, H);
            g.strokeStyle = cor("--text", "#15202B");
            g.globalAlpha = 0.55;
            g.lineWidth = 0.8;
            linhas(g, { x0: 0, y0: 0, x1: L, y1: A }, W, H);
            g.stroke();
        }

        // linhas do desenho dentro da janela j (metros) num canvas de w × h
        function linhas(g, j, w, h) {
            const k = Math.min((w - 12) / Math.max(1e-6, j.x1 - j.x0), (h - 12) / Math.max(1e-6, j.y1 - j.y0));
            const bx = (w - (j.x1 - j.x0) * k) / 2, by = (h - (j.y1 - j.y0) * k) / 2;
            const tx = x => bx + (x - j.x0) * k, ty = y => by + (j.y1 - y) * k;
            g.beginPath();
            (d.linhas || []).forEach(l => {
                const c = d.camadas && d.camadas[l.c];
                if (c && (c.uso === "oculta" || c.visivel === false)) return;
                const p = l.p;
                let dentro = false;
                for (let i = 0; i < p.length && !dentro; i += 2) dentro = p[i] >= j.x0 && p[i] <= j.x1 && p[i + 1] >= j.y0 && p[i + 1] <= j.y1;
                if (!dentro) return;
                g.moveTo(tx(p[0]), ty(p[1]));
                for (let i = 2; i < p.length; i += 2) g.lineTo(tx(p[i]), ty(p[i + 1]));
            });
            return { tx, ty, k };
        }
        let zoomPedido = 0;
        function pintarZoom() {
            const r = recorte() || { x0: 0, y0: 0, x1: L, y1: A };
            const w = Math.max(200, telaZoom.clientWidth || 320), h = Math.round(Math.min(300, Math.max(200, w * (r.y1 - r.y0) / Math.max(1e-6, r.x1 - r.x0))));
            zoom.width = Math.round(w * dpr); zoom.height = Math.round(h * dpr);
            zoom.style.width = w + "px"; zoom.style.height = h + "px";
            const g = zoom.getContext("2d");
            g.setTransform(dpr, 0, 0, dpr, 0, 0);
            g.fillStyle = cor("--mapa-papel", "#FCFCFA");
            g.fillRect(0, 0, w, h);
            g.save();
            g.beginPath(); g.rect(0, 0, w, h); g.clip();
            g.strokeStyle = cor("--text", "#15202B");
            g.globalAlpha = 0.7;
            g.lineWidth = 0.7;
            linhas(g, r, w, h);
            g.stroke();
            g.restore();
        }

        function recorte() {
            if (mao) return Object.assign({}, mao);
            if (!marcadas.size || marcadas.size === ilhas.length) return null;   // tudo marcado = desenho inteiro
            return Dxf.caixaDasIlhas(ilhas, [...marcadas]);
        }
        function resumo() {
            const r = recorte();
            if (!r) return { inteiro: true, largura: L, altura: A, texto: `Desenho inteiro: ${fmt(L)} × ${fmt(A)} (unidade do arquivo convertida)` };
            const parte = mao ? null : [...marcadas].reduce((t, i) => t + ilhas[i].parte, 0);
            const fora = ilhas.length - marcadas.size;
            return { inteiro: false, largura: r.x1 - r.x0, altura: r.y1 - r.y0,
                texto: mao ? "Área marcada à mão" : `${marcadas.size === 1 ? "1 área" : marcadas.size + " áreas"} com ${Math.round(parte * 100)}% do desenho · ficam de fora ${fora} ${fora === 1 ? "trecho solto" : "trechos soltos"} (cortes, legenda, detalhes)` };
        }

        let arrasto = null;
        function pintar() {
            if (!fundo) return;
            const g = canvas.getContext("2d");
            g.setTransform(1, 0, 0, 1, 0, 0);
            g.drawImage(fundo, 0, 0);
            g.scale(dpr, dpr);
            const acento = cor("--accent", "#1E63C7");
            const r = recorte();
            // fora do recorte: véu
            if (r) {
                const [ax, ay] = paraTela(r.x0, r.y1), [bx, by] = paraTela(r.x1, r.y0);
                g.save();
                g.fillStyle = "rgba(20, 28, 36, 0.38)";
                g.beginPath(); g.rect(0, 0, W, H); g.rect(ax, ay, bx - ax, by - ay); g.fill("evenodd");
                g.strokeStyle = acento; g.lineWidth = 2; g.strokeRect(ax, ay, bx - ax, by - ay);
                g.restore();
            }
            if (!mao) ilhas.forEach((il, i) => {
                const [ax, ay] = paraTela(il.x0, il.y1), [bx, by] = paraTela(il.x1, il.y0);
                const w = Math.max(3, bx - ax), h = Math.max(3, by - ay);
                g.save();
                if (marcadas.has(i)) { g.fillStyle = "rgba(30, 99, 199, 0.10)"; g.fillRect(ax, ay, w, h); g.strokeStyle = acento; g.lineWidth = 1.5; g.setLineDash([]); }
                else { g.strokeStyle = "rgba(190, 120, 20, 0.9)"; g.lineWidth = 1; g.setLineDash([4, 3]); }
                g.strokeRect(ax - 1, ay - 1, w + 2, h + 2);
                g.restore();
            });
            if (arrasto && arrasto.ativo) {
                g.save(); g.strokeStyle = acento; g.setLineDash([5, 4]); g.lineWidth = 1.5;
                g.strokeRect(Math.min(arrasto.x0, arrasto.x1), Math.min(arrasto.y0, arrasto.y1), Math.abs(arrasto.x1 - arrasto.x0), Math.abs(arrasto.y1 - arrasto.y0));
                g.restore();
            }
            const res = resumo();
            resumoEl.textContent = res.texto;
            if (aoMudar) aoMudar(res);
            // a prévia ampliada só depois de parar de arrastar (é o desenho inteiro de novo)
            if (!(arrasto && arrasto.ativo)) { cancelAnimationFrame(zoomPedido); zoomPedido = requestAnimationFrame(pintarZoom); }
        }

        const posicao = ev => { const b = canvas.getBoundingClientRect(); return [ev.clientX - b.left, ev.clientY - b.top]; };
        canvas.addEventListener("pointerdown", ev => {
            const [x, y] = posicao(ev);
            arrasto = { x0: x, y0: y, x1: x, y1: y, ativo: false };
            canvas.setPointerCapture?.(ev.pointerId);
        });
        canvas.addEventListener("pointermove", ev => {
            const [x, y] = posicao(ev);
            if (!arrasto) {
                const [dx, dy] = doTela(x, y);
                canvas.style.cursor = ilhaEm(dx, dy) >= 0 ? "pointer" : "crosshair";
                return;
            }
            arrasto.x1 = x; arrasto.y1 = y;
            if (Math.hypot(x - arrasto.x0, y - arrasto.y0) > 6) arrasto.ativo = true;
            if (arrasto.ativo) pintar();
        });
        canvas.addEventListener("pointerup", ev => {
            if (!arrasto) return;
            const a = arrasto; arrasto = null;
            if (a.ativo) {
                const [x0, y1] = doTela(Math.min(a.x0, a.x1), Math.min(a.y0, a.y1)), [x1, y0] = doTela(Math.max(a.x0, a.x1), Math.max(a.y0, a.y1));
                if (x1 - x0 > 0.5 && y1 - y0 > 0.5) mao = { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(L, x1), y1: Math.min(A, y1) };
            } else {
                const [dx, dy] = doTela(a.x0, a.y0);
                const i = ilhaEm(dx, dy);
                if (i >= 0) { mao = null; if (marcadas.has(i)) { if (marcadas.size > 1) marcadas.delete(i); } else marcadas.add(i); }
            }
            pintar();
        });
        // a ilha menor que contém o ponto (as pequenas ganham uma folga para dar para clicar)
        function ilhaEm(x, y) {
            const folga = 6 / s;
            let melhor = -1, area = Infinity;
            ilhas.forEach((il, i) => {
                if (x < il.x0 - folga || x > il.x1 + folga || y < il.y0 - folga || y > il.y1 + folga) return;
                const a = (il.x1 - il.x0) * (il.y1 - il.y0);
                if (a < area) { area = a; melhor = i; }
            });
            return melhor;
        }
        caixa.addEventListener("click", ev => {
            const b = ev.target.closest("[data-area]");
            if (!b) return;
            mao = null;
            marcadas.clear();
            if (b.dataset.area === "tudo") ilhas.forEach((_, i) => marcadas.add(i));
            else (sug.escolhidas.length ? sug.escolhidas : [0]).forEach(i => marcadas.add(i));
            pintar();
        });
        // o tamanho da caixa só existe depois de ela entrar na tela
        requestAnimationFrame(() => { desenharFundo(); pintar(); });
        return { recorte, resumo };
    }

    // Para um desenho já importado (botão "Recortar" no painel da planta)
    function escolher(d) {
        return new Promise(resolver => {
            const sug = Dxf.sugerirRecorte(d);
            const fundo = document.createElement("div");
            fundo.className = "modal-overlay ativo";
            fundo.innerHTML = `
                <div class="modal area-dxf-modal" role="dialog" aria-modal="true" aria-labelledby="areaDxfTitulo">
                    <div class="modal-cabecalho"><div><h2 id="areaDxfTitulo">Área da planta</h2><span class="suave">${esc(d.nome || "")} · ${fmt(d.largura * (d.escala || 1))} × ${fmt(d.altura * (d.escala || 1))} m hoje</span></div></div>
                    <div class="modal-corpo"><div data-area-caixa></div>
                        <p class="suave area-dxf-nota">O que ficar fora sai do desenho. Os objetos gerados do DXF fora da área também saem; pontos, fitas e objetos seus continuam onde estão. Dá para desfazer.</p></div>
                    <div class="modal-acoes"><button type="button" class="btn" data-r="0">Cancelar</button><button type="button" class="btn btn-primario" data-r="1">Recortar</button></div>
                </div>`;
            document.body.appendChild(fundo);
            const area = montar(fundo.querySelector("[data-area-caixa]"), d, sug, res => {
                const b = fundo.querySelector('[data-r="1"]');
                b.disabled = res.inteiro;
                b.textContent = res.inteiro ? "Recortar" : `Recortar em ${fmt(res.largura * (d.escala || 1))} × ${fmt(res.altura * (d.escala || 1))} m`;
            });
            const fim = v => { fundo.remove(); document.removeEventListener("keydown", tecla); resolver(v); };
            const tecla = e => { if (e.key === "Escape") fim(null); };
            document.addEventListener("keydown", tecla);
            fundo.addEventListener("click", e => {
                const b = e.target.closest("[data-r]");
                if (!b) return;
                fim(b.dataset.r === "1" ? area.recorte() : null);
            });
        });
    }

    return { montar, escolher };
})();
