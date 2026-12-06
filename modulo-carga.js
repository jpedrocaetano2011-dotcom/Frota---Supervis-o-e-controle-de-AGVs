/* ============================================================
   MÓDULO DE CARGA (0.25) — Controle manual
   ============================================================
   O mesmo card para os quatro módulos do Atta, com os nomes de cada um:
     E elevação (fuso)  · G garra · R rolos · T reboque (trava)
   Segurar ▲/▼ continua usando comando/garra (o firmware 0.25 trata R e T).
   Carregar / Descarregar / Parar / Liberar / Testar sentido do M5 vão em
   comando/modulo {"acao": ...}. Os sensores e a falha vêm em status/garra.
*/
const ModuloCarga = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

    const MODULOS = {
        E: { nome: "Elevação (fuso)", mais: "▲ Subir", menos: "▼ Descer", dica: "Segure para subir ou descer o fuso.", carregar: "Subir (carregar)", descarregar: "Descer (descarregar)",
             e1: "Fim de curso ALTO", e2: "Fim de curso BAIXO", s1: null, avancar: "SUBIU" },
        G: { nome: "Garra", mais: "Fechar", menos: "Abrir", dica: "Segure para fechar ou abrir a garra.", carregar: "Pegar (fechar)", descarregar: "Soltar (abrir)",
             e1: "Sensor de peça", e2: "Garra aberta", s1: null, avancar: "FECHOU" },
        R: { nome: "Rolos", mais: "⟲ Para dentro", menos: "⟳ Para fora", dica: "Segure para girar os rolos.", carregar: "Receber carga", descarregar: "Entregar carga",
             e1: "Carga no módulo", e2: "Carga no batente", s1: null, avancar: "girou PARA DENTRO" },
        T: { nome: "Reboque (trava)", mais: "Travar", menos: "Soltar", dica: "Travar liga o relé da trava; soltar desliga.", carregar: "Engatar", descarregar: "Desengatar",
             e1: "Engatado", e2: null, s1: "Trava (relé)", avancar: null }
    };
    const FASES = { PARADO: "Parado", CARREGANDO: "Carregando", DESCARREGANDO: "Descarregando", ESPERANDO_ESTEIRA: "Esperando a esteira", TESTE_M5: "Testando o M5",
        FALHA: "Falha", MANUAL: "Manual", MOVENDO: "Movendo" };

    function letra(agv) {
        const l = agv?.garra?.modulo || agv?.sistema?.modulo || (typeof Modelos !== "undefined" ? Modelos.modulo(agv) : null) || "E";
        return MODULOS[l] ? l : "E";
    }
    const info = agv => MODULOS[letra(agv)];

    function podeComandar(agv) {
        if (!agv || !agv.online) return "Atta offline";
        if (agv.modo !== "MANUAL") return "Passe a seletora para MANUAL";
        if (["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO"].includes(agv.estadoMissao)) return "Missão andando";
        return "";
    }

    function enviar(acao) {
        const agv = typeof agvAtual === "function" ? agvAtual() : null;
        if (!agv) return false;
        return publicar("comando/modulo", JSON.stringify({ acao }), agv.id);
    }

    async function testarSentido() {
        const agv = agvAtual();
        const m = info(agv);
        if (!m.avancar) { ui.aviso("O módulo T não tem motor: teste a trava com Travar/Soltar e veja o S1 no monitor de I/O.", "aviso"); return; }
        if (!(await ui.confirmar({ titulo: "Testar sentido do M5", texto: `O ${m.nome.toLowerCase()} vai andar ~1 s para o lado de CARREGAR e voltar. Olhe o Atta: ele ${m.avancar}? Deixe o caminho livre.`, confirmar: "Testar" }))) return;
        if (!enviar("TESTE_M5")) return;
        setTimeout(async () => {
            const certo = await ui.confirmar({ titulo: "Foi para o lado certo?", texto: `No começo do teste o ${m.nome.toLowerCase()} ${m.avancar}?`, confirmar: "Sim, foi certo", cancelar: "Não, foi ao contrário" });
            if (certo) { ui.aviso("Sentido do M5 confirmado.", "sucesso"); return; }
            const atual = Number(agv.configuracao?.INVERTER_M5) > 0.5;
            if (!(await ui.confirmar({ titulo: "Inverter o M5", texto: `Mudar INVERTER_M5 para ${atual ? "desligado" : "ligado"} neste Atta? (o fio fica como está)`, confirmar: "Inverter" }))) return;
            const ok = publicar("comando/configuracao", JSON.stringify({ tipo: "ALTERAR_CONFIGURACAO", parametro: "INVERTER_M5", valor: atual ? 0 : 1 }), agv.id);
            if (ok !== false) ui.aviso("INVERTER_M5 enviado. Teste de novo para conferir.", "sucesso");
        }, 2600);
    }

    function render() {
        const agv = typeof agvAtual === "function" ? agvAtual() : null;
        const card = document.getElementById("moduloAcoes");
        if (!card) return;
        const g = agv?.garra || {};
        const l = letra(agv), m = MODULOS[l];
        const modeloL = typeof Modelos !== "undefined" && agv ? Modelos.modulo(agv) : null;
        const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
        set("moduloTitulo", `Módulo ${l} · ${m.nome}`);
        const divergente = modeloL && g.modulo && modeloL !== g.modulo;
        set("moduloSub", !agv ? "--" : divergente ? `⚠ o Atta está como ${g.modulo}, o modelo é ${modeloL}: ajuste MODULO_CARGA` : g.invertido ? "M5 invertido por software" : (modeloL ? `do modelo (${modeloL})` : ""));
        const sub = document.getElementById("moduloSub");
        if (sub) sub.classList.toggle("texto-alerta", Boolean(divergente));
        const bSubir = document.getElementById("btnGarraSubir"), bDescer = document.getElementById("btnGarraDescer");
        if (bSubir) bSubir.textContent = m.mais;
        if (bDescer) bDescer.textContent = m.menos;
        const barra = document.getElementById("garraBarraRotulo");
        if (barra) barra.hidden = l === "R" || l === "T";
        if ((l === "R" || l === "T") && (!g.fase || g.fase === "PARADO")) {
            const pil = document.getElementById("garraEstadoManual");
            if (pil) { pil.className = "pilula verde"; pil.textContent = l === "T" ? (g.s1 ? "Travado" : "Solto") : "Pronto"; }
        }
        if (g.fase && g.fase !== "PARADO" && g.fase !== "MANUAL") {
            const pil = document.getElementById("garraEstadoManual");
            if (pil) { pil.className = `pilula ${g.fase === "FALHA" ? "vermelho" : g.fase === "ESPERANDO_ESTEIRA" ? "ambar" : "azul"}`; pil.textContent = FASES[g.fase] || g.fase; }
        }
        if (l === "R" || l === "T") {
            const pos = document.getElementById("garraPosicao");
            if (pos) pos.innerHTML = l === "T" ? `${g.s1 ? "Travado" : "Solto"} <span>relé S1</span>` : `${g.e1 ? "Com carga" : "Vazio"} <span>${m.e1.toLowerCase()}</span>`;
            const msg = document.getElementById("garraMensagem");
            if (msg && !/Desativada/.test(msg.textContent)) msg.textContent = m.dica;
        }
        // sensores
        const chip = (nome, porta, valor) => nome ? `<span class="modulo-sensor ${valor ? "ligado" : ""}" title="${esc(porta)}"><i></i>${esc(nome)}<small class="mono">${esc(porta)}</small></span>` : "";
        ui.trocarHtml(document.getElementById("moduloSensores"), !agv || !("e1" in g) ? `<span class="suave">Sensores do módulo: firmware 0.25 ou mais novo.</span>`
            : chip(m.e1, "E1 · GPIO35", g.e1) + chip(m.e2, "E2 · GPIO36", g.e2) + chip(m.s1, "S1 · MCP GPA6", g.s1));
        // falha
        const falha = document.getElementById("moduloFalha");
        if (falha) {
            falha.hidden = !g.falha;
            if (g.falha) ui.trocarHtml(falha, `<b>${esc(g.falha)}</b>${g.porta ? ` · porta <span class="mono">${esc(g.porta)}</span>` : ""}
                <span class="modulo-falha-acoes"><button type="button" class="btn btn-mini" data-modulo="PARAR">Reconhecer</button>
                <button type="button" class="btn btn-mini" data-modulo-io>Ver no I/O</button></span>`);
        }
        // botões
        const bloqueio = podeComandar(agv);
        card.querySelectorAll("[data-modulo]").forEach(b => {
            const a = b.dataset.modulo;
            if (a === "CARREGAR") b.textContent = m.carregar;
            if (a === "DESCARREGAR") b.textContent = m.descarregar;
            if (a === "LIBERAR") b.hidden = g.fase !== "ESPERANDO_ESTEIRA";
            if (a === "TESTE_M5") b.hidden = l === "T";
            const livre = a === "PARAR" || a === "LIBERAR" ? agv?.online : !bloqueio;
            b.disabled = !livre;
            b.title = !livre && bloqueio ? bloqueio : (a === "TESTE_M5" ? "Anda um pouco para o lado de carregar e volta" : "");
        });
    }

    document.addEventListener("click", e => {
        if (e.target.closest("[data-modulo-io]")) { if (typeof MonitorIO !== "undefined") MonitorIO.abrir(agvSelecionado); return; }
        const b = e.target.closest("[data-modulo]");
        if (!b || !b.closest(".card-garra")) return;
        const acao = b.dataset.modulo;
        if (acao === "TESTE_M5") { testarSentido(); return; }
        if (enviar(acao) !== false && acao !== "PARAR") ui.aviso(`${info(agvAtual()).nome}: ${b.textContent.trim().toLowerCase()}.`, "info");
    });

    return { render, letra, info, MODULOS, enviar };
})();
