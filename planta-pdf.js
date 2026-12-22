/* ============================================================
   0.37: A PLANTA EM PDF (imprimir ou salvar como PDF)
   ============================================================
   Abre uma página só com a planta do andar aberto, no formato A3 ou A4
   deitado: o desenho, as linhas, os pontos, as áreas de trabalho com o
   nome, a barra de escala e o carimbo (empresa, planta, revisão, data,
   escala conferida). O navegador imprime ou salva como PDF.
   Desenho grande (que no mapa vai num canvas) entra como imagem por baixo.
*/
const PlantaPdf = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const FORMATOS = { A3: { w: 420, h: 297 }, A4: { w: 297, h: 210 } };

    // monta o SVG (e a imagem do DXF, se for grande) num mapa fora da tela
    function desenharFora(planta, ambiente, largura, altura) {
        const caixa = document.createElement("div");
        caixa.style.cssText = `position:fixed;left:-${largura + 100}px;top:0;width:${largura}px;height:${altura}px;background:#fff`;
        document.body.appendChild(caixa);
        // o papel é sempre claro (o mapa lê as cores do tema da página)
        const raizHtml = document.documentElement, temaAntes = raizHtml.dataset.tema;
        raizHtml.dataset.tema = "claro";
        try {
            const mapa = MapaSVG.criar(caixa, { interativo: false, grade: false, escala: false, rotulos: true, mostrarTags: false, rota: false, rastro: false, outros: false, editor: false });
            mapa.definirPlanta(planta);
            if (ambiente && mapa.trocarAmbiente) mapa.trocarAmbiente(ambiente);
            mapa.ajustar();
            mapa.desenhar();
            const svg = mapa.svg.cloneNode(true);
            svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
            svg.removeAttribute("style");
            svg.querySelectorAll("foreignObject").forEach(n => n.remove());
            const canvas = caixa.querySelector("canvas.mapa-dxf-canvas:not([hidden])");
            const fundo = canvas && canvas.width ? canvas.toDataURL("image/png") : "";
            return { svg: svg.outerHTML, fundo, ppm: mapa.pixelsPorMetro() };
        } finally {
            caixa.remove();
            if (temaAntes === undefined) delete raizHtml.dataset.tema; else raizHtml.dataset.tema = temaAntes;
        }
    }

    function barraEscala(ppm, larguraPx) {
        // um múltiplo "redondo" de metros que caiba em ~1/6 da folha
        const alvo = larguraPx / 6 / ppm;
        const passos = [1, 2, 5, 10, 20, 25, 50, 100, 200];
        const m = passos.find(v => v >= alvo) || 200;
        return { metros: m, px: m * ppm };
    }

    function html(planta, opcoes) {
        const f = FORMATOS[opcoes.formato] || FORMATOS.A3;
        const mm2px = 3.78;   // 96 dpi
        const W = Math.round((f.w - 20) * mm2px), H = Math.round((f.h - 20 - 22) * mm2px);
        const amb = opcoes.ambiente || Planta.ambientePrincipal(planta);
        const r = desenharFora(planta, amb, W, H);
        const barra = barraEscala(r.ppm, W);
        const nomeAmb = Planta.multiAmbiente(planta) ? (Planta.ambientePorId(planta, amb)?.nome || "") : "";
        const vista = Planta.multiAmbiente(planta) && Planta.vistaAmbiente ? Planta.vistaAmbiente(planta, amb) : planta;
        const areas = (vista.layout || []).filter(o => o.tipo === "AREA_TRABALHO" && o.nome).map(o => o.nome);
        const estacoes = (planta.estacoes || []).filter(e => (vista.nos || []).some(n => n.estacao === e.id));
        const escala = typeof Escala !== "undefined" ? Escala.texto(planta) : "";
        const empresa = opcoes.empresa || "";
        const hoje = new Date().toLocaleDateString("pt-BR");
        return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(planta.nome || "Planta")} · rev. ${planta.revisao || 0}</title>
<style>
  @page { size: ${f.w}mm ${f.h}mm; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "IBM Plex Sans", system-ui, sans-serif; color: #15191E; }
  .folha { width: ${f.w - 20}mm; height: ${f.h - 20}mm; display: flex; flex-direction: column; }
  .desenho { position: relative; width: ${W}px; height: ${H}px; border: 1px solid #C9CED6; overflow: hidden; }
  .desenho img, .desenho svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .carimbo { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr 1.4fr; border: 1px solid #15191E; border-top: 0; height: 22mm; font-size: 9pt; }
  .carimbo > div { padding: 2mm 3mm; border-left: 1px solid #C9CED6; display: flex; flex-direction: column; justify-content: center; gap: 1mm; }
  .carimbo > div:first-child { border-left: 0; }
  .carimbo b { font-size: 11pt; } .carimbo small { color: #5B6470; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .04em; }
  .escala { position: absolute; left: 6mm; bottom: 5mm; background: rgba(255,255,255,.9); padding: 1.5mm 2mm; font: 8pt "IBM Plex Mono", monospace; }
  .escala i { display: block; height: 2mm; width: ${barra.px}px; background: repeating-linear-gradient(90deg,#15191E 0 25%,#fff 25% 50%); border: 1px solid #15191E; margin-bottom: 1mm; }
  .norte { position: absolute; right: 6mm; top: 5mm; font: 700 9pt sans-serif; text-align: center; }
  .lista { font-size: 8pt; color: #3A424C; margin-top: 2mm; }
  .barra-acoes { position: fixed; top: 8px; right: 8px; display: flex; gap: 6px; }
  .barra-acoes button { font: 600 13px sans-serif; padding: 8px 14px; border-radius: 6px; border: 1px solid #1F66D6; background: #1F66D6; color: #fff; cursor: pointer; }
  @media print { .barra-acoes { display: none; } }
</style></head><body>
<div class="barra-acoes"><button type="button" onclick="window.print()">Imprimir ou salvar em PDF</button></div>
<div class="folha">
  <div class="desenho">${r.fundo ? `<img src="${r.fundo}" alt="">` : ""}${r.svg}
    <div class="escala"><i></i>${barra.metros} m</div>
    <div class="norte">▲<br>Y</div>
  </div>
  <div class="carimbo">
    <div><small>Planta</small><b>${esc(planta.nome || "Planta")}${nomeAmb ? " · " + esc(nomeAmb) : ""}</b><span>${esc(empresa)}</span></div>
    <div><small>Revisão</small><b>${planta.revisao || 0}</b><span>${opcoes.rascunho ? "rascunho" : "publicada"}</span></div>
    <div><small>Data</small><b>${hoje}</b><span>Eciton ${esc(window.ECITON_VERSAO || "")}</span></div>
    <div><small>Área</small><b>${Planta.arred(vista.dimensoes.largura, 1)} × ${Planta.arred(vista.dimensoes.altura, 1)} m</b><span>${(vista.nos || []).length} pontos</span></div>
    <div><small>Escala</small><span>${esc(escala)}</span><span>${estacoes.length} estações · ${areas.length} áreas</span></div>
  </div>
  ${areas.length ? `<div class="lista"><b>Áreas de trabalho:</b> ${areas.map(esc).join(" · ")}</div>` : ""}
</div>
<script>window.addEventListener("load", function () { setTimeout(function () { try { window.print(); } catch (e) {} }, 400); });</script>
</body></html>`;
    }

    // abre numa janela nova (o navegador imprime ou salva como PDF)
    function abrir(planta, opcoes = {}) {
        if (!planta) return false;
        const janela = window.open("", "_blank");
        if (!janela) { if (window.ui) ui.aviso("O navegador bloqueou a janela da impressão. Libere as janelas deste site e tente de novo.", "aviso"); return false; }
        janela.document.open();
        janela.document.write(html(planta, opcoes));
        janela.document.close();
        return true;
    }

    return { abrir, html, FORMATOS };
})();
if (typeof window !== "undefined") window.PlantaPdf = PlantaPdf;
