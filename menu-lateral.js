/* ============================================================
   MENU LATERAL (0.38): rodapé numa linha só, menu da conta e menu recolhido
   ============================================================
   - O rodapé mostra só quem está logado e o MQTT (um pontinho). Clicando abre
     o menu com a conta (salvo na nuvem, Trocar empresa, Sair), o tema, o tour
     e o Personalizar, que outros scripts põem dentro de .rodape-pop.
   - Em tela baixa o rodapé rola junto com o menu (CSS).
   - "Recolher o menu" deixa só os ícones; o site lembra a escolha.
*/
(function () {
    "use strict";
    const $ = id => document.getElementById(id);
    const pop = $("rodapePop"), conta = $("rodapeConta"), recolher = $("btnRecolherMenu");
    if (!pop || !conta) return;

    /* ---------------- resumo da conta na linha ---------------- */
    function iniciais(nome) {
        const p = String(nome || "").replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
        return ((p[0]?.[0] || "E") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
    }
    let ultimo = "";
    function resumir() {
        const caixa = $("nuvemConta");
        const nome = caixa?.querySelector(".conta-nome")?.textContent.trim() || "Este navegador";
        const detalhe = caixa?.querySelector(".conta-detalhe")?.textContent.trim() || "modo local";
        const dot = $("sidebarMqttDot"), txt = $("sidebarMqtt")?.textContent.trim() || "";
        const cor = dot ? [...dot.classList].find(c => c !== "status-dot") || "" : "";
        const salvo = caixa?.querySelector(".conta-salvo");
        const falhou = salvo?.classList.contains("falhou");
        const chave = [nome, detalhe, cor, txt, falhou].join("|");
        if (chave === ultimo) return;
        ultimo = chave;
        $("rodapeNome").textContent = nome;
        $("rodapeDetalhe").textContent = detalhe;
        // sem conta (modo local): o desenho de um monitor no lugar das iniciais
        if (caixa) $("rodapeAvatar").textContent = iniciais(nome);
        else $("rodapeAvatar").innerHTML = `<svg class="icone" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v11H3zM8 20h8M12 16v4"/></svg>`;
        const m = $("rodapeMqtt");
        m.className = `status-dot ${cor} rodape-mqtt`;
        m.title = txt;
        conta.classList.toggle("com-falha", Boolean(falhou));
        conta.title = `${nome} · ${detalhe} · ${txt}${falhou ? " · não salvou na nuvem" : ""}`;
    }
    new MutationObserver(resumir).observe(pop, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
    resumir();
    setInterval(resumir, 3000);

    /* ---------------- abrir e fechar o menu da conta ---------------- */
    function posicionar() {
        const r = conta.getBoundingClientRect();
        const s = $("sidebar").getBoundingClientRect();
        const recolhido = document.body.classList.contains("menu-recolhido");
        pop.style.left = `${recolhido ? s.right + 8 : s.left + 10}px`;
        pop.style.width = `${recolhido ? 240 : Math.max(200, s.width - 20)}px`;
        pop.style.bottom = `${Math.max(8, innerHeight - (recolhido ? r.bottom : r.top) + (recolhido ? 0 : 6))}px`;
    }
    function abrir(sim) {
        pop.hidden = !sim;
        conta.setAttribute("aria-expanded", String(sim));
        conta.classList.toggle("aberto", sim);
        if (sim) { posicionar(); pop.querySelector("button")?.focus({ preventScroll: true }); }
    }
    conta.addEventListener("click", e => { e.stopPropagation(); abrir(pop.hidden); });
    document.addEventListener("click", e => {
        if (pop.hidden) return;
        if (!pop.contains(e.target)) { abrir(false); return; }
        // uma ação escolhida (tema, tour, personalizar, sair, trocar) fecha o menu
        if (e.target.closest("button")) setTimeout(() => abrir(false), 0);
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !pop.hidden) { abrir(false); conta.focus(); } });
    addEventListener("resize", () => { if (!pop.hidden) posicionar(); });

    /* ---------------- menu recolhido (só ícones) ---------------- */
    function rotular() {
        // com o menu recolhido, o nome de cada item aparece ao passar o mouse
        document.querySelectorAll(".sidebar .menu-item").forEach(a => {
            const t = a.querySelector("span")?.textContent.trim();
            if (t && !a.dataset.rotulo) { a.dataset.rotulo = t; if (!a.title) a.title = t; }
        });
    }
    function aplicarRecolhido(sim, guardar) {
        document.body.classList.toggle("menu-recolhido", sim);
        if (recolher) {
            recolher.setAttribute("aria-label", sim ? "Abrir o menu" : "Recolher o menu");
            recolher.title = sim ? "Abrir o menu" : "Recolher o menu";
            recolher.setAttribute("aria-pressed", String(sim));
        }
        if (guardar) { try { localStorage.setItem("menuRecolhido", sim ? "1" : "0"); } catch (e) { /* ignora */ } }
        if (!pop.hidden) posicionar();
        // os mapas se ajustam ao espaço novo
        setTimeout(() => dispatchEvent(new Event("resize")), 220);
    }
    rotular();
    let inicial = false;
    try { inicial = localStorage.getItem("menuRecolhido") === "1"; } catch (e) { /* ignora */ }
    aplicarRecolhido(inicial, false);
    recolher?.addEventListener("click", () => aplicarRecolhido(!document.body.classList.contains("menu-recolhido"), true));
})();
