/* ============================================================
   TOUR DO PRIMEIRO ACESSO (0.37; 0.38: abre cada tela)
   ============================================================
   Na primeira vez que a pessoa abre o Eciton neste navegador, um passo
   por tela mostra onde fica cada coisa. A cada "Próximo" o Eciton ABRE
   a tela do assunto, acende o item no menu e destaca a parte da tela de
   que o balão fala. Dá para pular a qualquer momento e rever pelo
   "Rever o tour" (menu da conta, no rodapé do menu). No fim (ou ao
   pular) volta para a tela em que a pessoa estava.
   Telas que o papel da pessoa não vê (item do menu escondido) ficam de
   fora; se a parte da tela não estiver à vista, destaca o item do menu;
   sem nenhum dos dois (celular), o balão aparece no meio.
*/
const Tour = (function () {
    "use strict";
    const CHAVE = "eciton.tour.visto";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    // tela: a tela que abre; alvos: o que destacar nela (o primeiro que estiver à vista)
    const TODOS = [
        { titulo: "Bem-vindo ao Eciton", texto: "Aqui você acompanha a frota de Atta, monta as missões, cuida dos postos e vê os números. A cada passo eu abro a tela do assunto; dá para pular quando quiser." },
        { tela: "frota", alvos: ["#fleetGrid", "#filtrosFrota"], titulo: "A frota", texto: "Todos os Atta, com o estado de cada um (em missão, pronto, atenção, falha), a bateria e a manutenção. Clique num Atta para ver o mapa, os sensores e o controle dele." },
        { tela: "controlePlanta", alvos: ["#controlePlanta .editor-ferramentas", "#controlePlanta .editor-barra"], titulo: "A planta", texto: "Importe o DXF da fábrica, ache as áreas de trabalho pelas demarcações, desenhe as fitas, as estações e as regras (zona lenta, faixa, porta) e publique. Tudo tem desfazer." },
        { tela: "missoes", alvos: ["#missaoPreviaMapa", "#missoes .mt-principal"], titulo: "Missões", texto: "A missão é montada no mapa: clique numa estação para mandar o Atta até ela. Cada etapa mostra o pedaço da rota e os pontos de atenção; embaixo, o tempo da viagem e o “Ver o Atta fazer”." },
        { tela: "postos", alvos: ["#postosLista .pc-painel", "#postosLista"], titulo: "Postos", texto: "Quem pede missões: chamada (botões), transferência (o carrinho de rota encosta) ou troca (dois carrinhos que o Atta reveza). Cada posto tem a sua tela, num tablet." },
        { tela: "programacao", alvos: ["#programacaoConteudo .pg-dia", "#programacaoConteudo"], titulo: "Programação", texto: "Os botões que pedem sozinhos: pelo consumo, a cada X minutos ou em horários. A tela mostra o dia de cada botão e quanto da frota a programação ocupa." },
        { tela: "despacho", alvos: ["#despachoForm", "#despachoResumo"], titulo: "Pedidos e despacho", texto: "Os pedidos entram numa fila. O Eciton escolhe o Atta livre mais perto; você pode priorizar, cancelar ou pedir na mão por aqui." },
        { tela: "rotina", alvos: ["#rotinaDia", "#rotina .tb-dia"], titulo: "Turnos e berços", texto: "O dia da fábrica (turnos, intervalos, paradas) e quando cada Atta trabalha. No fim do turno e nos intervalos, a frota vai sozinha para o berço." },
        { tela: "indicadores", alvos: ["#indicadoresConteudo"], titulo: "Indicadores e replay", texto: "Entregas, disponibilidade e paradas por turno ou mês, o relatório em PDF e o replay do turno no mapa." },
        { alvos: ["#miraBotao"], titulo: "A Mira", texto: "A assistente do Eciton: pergunte como fazer qualquer coisa ou por que um Atta parou. Ela vê a tela em que você está e não mexe em nada sozinha." }
    ];
    let passos = TODOS, i = 0, caixa = null, telaInicial = null, espera = 0;

    const visto = () => { try { return localStorage.getItem(CHAVE) === "1"; } catch (e) { return true; } };
    const marcar = () => { try { localStorage.setItem(CHAVE, "1"); } catch (e) {} };
    const itemDoMenu = tela => tela ? document.querySelector(`.sidebar .menu-item[data-tela="${tela}"]`) : null;
    // a pessoa vê esta tela? (o item do menu existe e não foi escondido pelo papel)
    function acessivel(tela) {
        if (!tela) return true;
        const it = itemDoMenu(tela);
        if (!it || it.closest("[hidden]")) return false;
        return getComputedStyle(it).display !== "none";
    }

    function visivel(el) {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return false;
        if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) return false;
        const st = getComputedStyle(el);
        return st.visibility !== "hidden" && st.display !== "none" && !el.closest("[hidden]");
    }
    function telaAtual() {
        return document.querySelector(".tela.ativa")?.id || null;
    }

    function criarCaixa() {
        if (caixa) return;
        caixa = document.createElement("div");
        caixa.className = "tour";
        caixa.innerHTML = `<div class="tour-fundo"></div><div class="tour-foco" aria-hidden="true"></div>
            <div class="tour-balao" role="dialog" aria-modal="true" aria-labelledby="tourTitulo"><div class="tour-conteudo"></div></div>`;
        document.body.appendChild(caixa);
    }

    // abre a tela do passo e, quando ela tiver desenhado, posiciona o destaque
    function irPara(n) {
        i = Math.max(0, Math.min(passos.length - 1, n));
        const p = passos[i];
        document.querySelectorAll(".tour-menu-atual").forEach(el => el.classList.remove("tour-menu-atual"));
        if (p.tela && telaAtual() !== p.tela && typeof mudarTela === "function") {
            mudarTela(p.tela);
            clearTimeout(espera);
            criarCaixa();
            caixa.hidden = false;
            caixa.classList.add("trocando");
            espera = setTimeout(() => { caixa.classList.remove("trocando"); mostrar(); }, 450);
            return;
        }
        mostrar();
    }

    function mostrar() {
        criarCaixa();
        const p = passos[i];
        const menu = itemDoMenu(p.tela);
        if (menu) {
            menu.classList.add("tour-menu-atual");
            menu.scrollIntoView({ block: "nearest" });
        }
        // o que destacar: a parte da tela; senão o item do menu; senão nada (balão no meio)
        let alvo = (p.alvos || []).map(s => document.querySelector(s)).find(visivel) || null;
        if (!alvo && visivel(menu)) alvo = menu;
        const foco = caixa.querySelector(".tour-foco"), balao = caixa.querySelector(".tour-balao");
        caixa.querySelector(".tour-conteudo").innerHTML = `
            <small class="tour-passo">${i + 1} de ${passos.length}${p.tela && menu ? ` · ${esc((menu.querySelector("span")?.textContent || menu.textContent).trim())}` : ""}</small>
            <h3 id="tourTitulo">${esc(p.titulo)}</h3>
            <p>${esc(p.texto)}</p>
            <div class="tour-acoes">
                <button type="button" class="btn btn-mini" data-tour="pular">${i === passos.length - 1 ? "Fechar" : "Pular o tour"}</button>
                <span class="tour-espaco"></span>
                ${i > 0 ? `<button type="button" class="btn btn-mini" data-tour="voltar">Voltar</button>` : ""}
                <button type="button" class="btn btn-mini btn-primario" data-tour="seguir">${i === passos.length - 1 ? "Começar" : "Próximo"}</button>
            </div>`;
        caixa.classList.toggle("sem-alvo", !alvo);
        const bw = Math.min(360, innerWidth - 24);
        balao.style.width = bw + "px";
        balao.style.transform = "";
        if (alvo) {
            const r0 = alvo.getBoundingClientRect(), m = 6;
            // destaque recortado à parte visível da janela (alvos grandes, como o mapa)
            const r = { left: Math.max(4, r0.left), top: Math.max(4, r0.top), right: Math.min(innerWidth - 4, r0.right), bottom: Math.min(innerHeight - 4, r0.bottom) };
            Object.assign(foco.style, { left: r.left - m + "px", top: r.top - m + "px", width: r.right - r.left + m * 2 + "px", height: r.bottom - r.top + m * 2 + "px" });
            const grande = (r.right - r.left) > innerWidth * 0.45 || (r.bottom - r.top) > innerHeight * 0.55;
            let left, top;
            if (grande) {
                // alvo grande: o balão num canto de baixo, por cima, sem esconder o começo
                left = innerWidth - bw - 24;
                top = null;
                balao.style.top = "";
                balao.style.bottom = "24px";
            } else {
                // ao lado do alvo (à direita, se couber; senão à esquerda; senão embaixo)
                left = r.right + 16;
                if (left + bw > innerWidth - 12) left = r.left - bw - 16;
                top = Math.max(12, r.top - 8);
                if (left < 12) { left = Math.max(12, Math.min(innerWidth - bw - 12, r.left)); top = r.bottom + 14; }
                balao.style.bottom = "";
                balao.style.top = top + "px";
            }
            balao.style.left = left + "px";
            requestAnimationFrame(() => {
                if (top == null) return;
                const h = balao.getBoundingClientRect().height;
                if (top + h > innerHeight - 12) balao.style.top = Math.max(12, innerHeight - h - 12) + "px";
            });
        } else {
            Object.assign(foco.style, { left: "50%", top: "50%", width: "0px", height: "0px" });
            Object.assign(balao.style, { left: "50%", top: "50%", bottom: "", transform: "translate(-50%, -50%)" });
        }
        caixa.hidden = false;
        caixa.querySelector('[data-tour="seguir"]').focus({ preventScroll: true });
    }

    function abrir(forcar = false) {
        if (!forcar && visto()) return;
        if (document.body.classList.contains("modo-tv") || document.body.classList.contains("tela-posto")) return;
        if (!forcar && navigator.webdriver) return;   // testes automáticos: não abre sozinho
        if (!forcar && window.Nuvem && typeof Nuvem.papel === "function" && ["posto", "almoxarifado"].includes(Nuvem.papel())) return;   // tablet do posto
        passos = TODOS.filter(p => acessivel(p.tela));
        telaInicial = telaAtual();
        document.body.classList.add("tour-ativo");
        irPara(0);
    }
    function fechar() {
        marcar();
        clearTimeout(espera);
        document.querySelectorAll(".tour-menu-atual").forEach(el => el.classList.remove("tour-menu-atual"));
        if (caixa) caixa.hidden = true;
        document.body.classList.remove("tour-ativo");
        // volta para a tela em que a pessoa estava
        if (telaInicial && telaAtual() !== telaInicial && typeof mudarTela === "function") mudarTela(telaInicial);
        telaInicial = null;
    }

    document.addEventListener("click", ev => {
        const b = ev.target.closest("[data-tour]");
        if (b) {
            const a = b.dataset.tour;
            if (a === "pular") fechar();
            else if (a === "voltar") irPara(i - 1);
            else if (a === "seguir") { if (i >= passos.length - 1) fechar(); else irPara(i + 1); }
            return;
        }
        if (ev.target.closest("[data-acao-tour]")) { ev.preventDefault(); abrir(true); }
    });
    document.addEventListener("keydown", ev => {
        if (!caixa || caixa.hidden) return;
        if (ev.key === "Escape") fechar();
        else if (ev.key === "ArrowRight") { if (i < passos.length - 1) irPara(i + 1); }
        else if (ev.key === "ArrowLeft") { if (i > 0) irPara(i - 1); }
    });
    let tResize = 0;
    window.addEventListener("resize", () => { if (caixa && !caixa.hidden && !caixa.classList.contains("trocando")) { clearTimeout(tResize); tResize = setTimeout(mostrar, 120); } });

    // primeira vez: espera a tela montar (menu, Mira) e abre
    setTimeout(() => abrir(false), 1500);

    return { abrir, fechar, visto, irPara, get passos() { return passos; }, PASSOS: TODOS };
})();
if (typeof window !== "undefined") window.Tour = Tour;
