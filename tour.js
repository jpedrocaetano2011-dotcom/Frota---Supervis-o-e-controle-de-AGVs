/* ============================================================
   0.37: TOUR DO PRIMEIRO ACESSO
   ============================================================
   Na primeira vez que a pessoa abre o Eciton neste navegador, seis
   passos curtos mostram onde fica cada coisa. Dá para pular a qualquer
   momento e rever pelo botão "Rever o tour" no rodapé do menu.
   Cada passo aponta para um elemento da tela (destaque + balão); se o
   elemento não estiver à vista (menu escondido no celular, item que o
   papel da pessoa não vê), o balão aparece no meio, sem destaque.
*/
const Tour = (function () {
    "use strict";
    const CHAVE = "eciton.tour.visto";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const PASSOS = [
        { alvo: null, titulo: "Bem-vindo ao Eciton", texto: "Aqui você acompanha a frota de Atta, pede entregas, desenha a planta e vê os números. São seis passos rápidos; dá para pular quando quiser." },
        { alvo: '[data-tela="frota"]', titulo: "A frota", texto: "Todos os Atta, com o estado de cada um (em missão, pronto, atenção, falha), a bateria e a manutenção." },
        { alvo: '[data-tela="despacho"]', titulo: "Pedidos e despacho", texto: "Os pedidos dos postos entram numa fila. O Eciton escolhe o Atta livre mais perto; você pode priorizar, cancelar ou pedir na mão." },
        { alvo: '[data-tela="controlePlanta"]', titulo: "A planta", texto: "Importe o DXF da fábrica, ache as áreas de trabalho pelas demarcações, desenhe os caminhos e publique. Tudo tem desfazer." },
        { alvo: '[data-tela="indicadores"]', titulo: "Indicadores e replay", texto: "Entregas, disponibilidade e paradas por turno ou mês, o relatório em PDF e o replay do turno no mapa." },
        { alvo: "#miraBotao", titulo: "A Mira", texto: "A assistente do Eciton: pergunte como fazer qualquer coisa ou por que um Atta parou. Ela também avisa quando nota algo estranho." }
    ];
    let i = 0, caixa = null;

    const visto = () => { try { return localStorage.getItem(CHAVE) === "1"; } catch (e) { return true; } };
    const marcar = () => { try { localStorage.setItem(CHAVE, "1"); } catch (e) {} };

    function visivel(el) {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return false;
        if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) return false;
        const st = getComputedStyle(el);
        return st.visibility !== "hidden" && st.display !== "none" && !el.closest("[hidden]");
    }

    function mostrar() {
        if (!caixa) {
            caixa = document.createElement("div");
            caixa.className = "tour";
            caixa.innerHTML = `<div class="tour-fundo"></div><div class="tour-foco" aria-hidden="true"></div>
                <div class="tour-balao" role="dialog" aria-modal="true" aria-labelledby="tourTitulo"><div class="tour-conteudo"></div></div>`;
            document.body.appendChild(caixa);
        }
        const p = PASSOS[i];
        const alvo = p.alvo ? document.querySelector(p.alvo) : null;
        const temAlvo = visivel(alvo);
        const foco = caixa.querySelector(".tour-foco"), balao = caixa.querySelector(".tour-balao");
        caixa.querySelector(".tour-conteudo").innerHTML = `
            <small class="tour-passo">${i + 1} de ${PASSOS.length}</small>
            <h3 id="tourTitulo">${esc(p.titulo)}</h3>
            <p>${esc(p.texto)}</p>
            <div class="tour-acoes">
                <button type="button" class="btn btn-mini" data-tour="pular">${i === PASSOS.length - 1 ? "Fechar" : "Pular o tour"}</button>
                <span class="tour-espaco"></span>
                ${i > 0 ? `<button type="button" class="btn btn-mini" data-tour="voltar">Voltar</button>` : ""}
                <button type="button" class="btn btn-mini btn-primario" data-tour="seguir">${i === PASSOS.length - 1 ? "Começar" : "Próximo"}</button>
            </div>`;
        caixa.classList.toggle("sem-alvo", !temAlvo);
        if (temAlvo) {
            const r = alvo.getBoundingClientRect(), m = 6;
            Object.assign(foco.style, { left: r.left - m + "px", top: r.top - m + "px", width: r.width + m * 2 + "px", height: r.height + m * 2 + "px" });
            // o balão ao lado do alvo (à direita, se couber; senão à esquerda; perto do fundo, sobe)
            const bw = Math.min(340, innerWidth - 24);
            let left = r.right + 16;
            if (left + bw > innerWidth - 12) left = Math.max(12, r.left - bw - 16);
            let top = Math.max(12, r.top - 8);
            balao.style.width = bw + "px";
            balao.style.left = left + "px";
            balao.style.top = top + "px";
            balao.style.transform = "";
            requestAnimationFrame(() => {
                const h = balao.getBoundingClientRect().height;
                if (top + h > innerHeight - 12) balao.style.top = Math.max(12, innerHeight - h - 12) + "px";
            });
        } else {
            Object.assign(foco.style, { left: "50%", top: "50%", width: "0px", height: "0px" });
            Object.assign(balao.style, { width: Math.min(380, innerWidth - 24) + "px", left: "50%", top: "50%", transform: "translate(-50%, -50%)" });
        }
        caixa.hidden = false;
        caixa.querySelector('[data-tour="seguir"]').focus({ preventScroll: true });
    }

    function abrir(forcar = false) {
        if (!forcar && visto()) return;
        if (document.body.classList.contains("modo-tv") || document.body.classList.contains("tela-posto")) return;
        if (!forcar && navigator.webdriver) return;   // testes automáticos: não abre sozinho
        if (!forcar && window.Nuvem && typeof Nuvem.papel === "function" && Nuvem.papel() === "posto") return;   // tablet do posto
        i = 0;
        mostrar();
    }
    function fechar() {
        marcar();
        if (caixa) caixa.hidden = true;
    }

    document.addEventListener("click", ev => {
        const b = ev.target.closest("[data-tour]");
        if (b) {
            const a = b.dataset.tour;
            if (a === "pular") fechar();
            else if (a === "voltar") { i = Math.max(0, i - 1); mostrar(); }
            else if (a === "seguir") { if (i >= PASSOS.length - 1) fechar(); else { i++; mostrar(); } }
            return;
        }
        if (ev.target.closest("[data-acao-tour]")) { ev.preventDefault(); abrir(true); }
    });
    document.addEventListener("keydown", ev => {
        if (!caixa || caixa.hidden) return;
        if (ev.key === "Escape") fechar();
        else if (ev.key === "ArrowRight") { if (i < PASSOS.length - 1) { i++; mostrar(); } }
        else if (ev.key === "ArrowLeft") { if (i > 0) { i--; mostrar(); } }
    });
    window.addEventListener("resize", () => { if (caixa && !caixa.hidden) mostrar(); });

    // primeira vez: espera a tela montar (menu, Mira) e abre
    setTimeout(() => abrir(false), 1500);

    return { abrir, fechar, visto, PASSOS };
})();
if (typeof window !== "undefined") window.Tour = Tour;
