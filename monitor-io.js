/* ============================================================
   MONITOR DE I/O (0.25) — Diagnóstico
   ============================================================
   Como o monitor de um CLP: cada porta do Atta com o LED aceso/apagado,
   o pino, o nome, onde está o fio e o que o "1" quer dizer.
     status/io       {"g": as 16 portas do MCP23017, "x": pinos do ESP32 e internos}
     status/io/mapa  {"portas":[{b,p,n,t,a,f}]}  (vem do firmware; sem ele, o padrão abaixo)
   O alarme do Atta (status/alarme) traz a porta: a linha dela fica marcada.
   Os nomes das entradas do módulo mudam com o módulo (E, G, R, T).
*/
const MonitorIO = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

    // o mesmo do firmware 0.25 (para o Atta que ainda não mandou o mapa)
    const MAPA_PADRAO = [
        ["g0", "MCP GPA0", "START", "E", "1 = apertado", "painel"],
        ["g1", "MCP GPA1", "REARME", "E", "1 = apertado", "painel"],
        ["g2", "MCP GPA2", "EMERGENCIA (canal 1)", "E", "1 = solta (NF)", "botao de emergencia"],
        ["g3", "MCP GPA3", "SELETORA", "E", "1 = AUTOMATICO", "painel"],
        ["g4", "MCP GPA4", "STOP / EMERGENCIA (canal 2)", "E", "1 = solto (NF)", "painel"],
        ["g5", "MCP GPA5", "START MISSAO", "E", "1 = apertado", "painel"],
        ["g6", "MCP GPA6", "MODULO S1", "S", "1 = ligado", "modulo"],
        ["g7", "MCP GPA7", "RESERVA", "E", "livre", "-"],
        ["g8", "MCP GPB0", "LED START/STOP", "S", "1 = aceso", "painel"],
        ["g9", "MCP GPB1", "LED REARME", "S", "1 = aceso", "painel"],
        ["g10", "MCP GPB2", "DIR M1 (frente-dir.)", "S", "sentido", "driver M1"],
        ["g11", "MCP GPB3", "DIR M2 (frente-esq.)", "S", "sentido", "driver M2"],
        ["g12", "MCP GPB4", "DIR M3 (tras-dir.)", "S", "sentido", "driver M3"],
        ["g13", "MCP GPB5", "DIR M4 (tras-esq.)", "S", "sentido", "driver M4"],
        ["g14", "MCP GPB6", "DIR M5 (modulo)", "S", "sentido", "driver M5"],
        ["g15", "MCP GPB7", "ENABLE dos drivers", "S", "0 = habilitados", "drivers"],
        ["x0", "GPIO35", "MODULO E1", "E", "nivel do pino", "modulo"],
        ["x1", "GPIO36", "MODULO E2", "E", "nivel do pino", "modulo"],
        ["x2", "GPIO25", "STEP M1", "S", "1 = pulsando", "driver M1"],
        ["x3", "GPIO13", "STEP M2", "S", "1 = pulsando", "driver M2"],
        ["x4", "GPIO4", "STEP M3", "S", "1 = pulsando", "driver M3"],
        ["x5", "GPIO5", "STEP M4", "S", "1 = pulsando", "driver M4"],
        ["x6", "GPIO17", "STEP M5 (modulo)", "S", "1 = pulsando", "driver M5"],
        ["x7", "GPIO16 (RX)", "RFID RDM6300", "I", "1 = tag lida agora", "antena"],
        ["x8", "GPIO 18,19,32,33,14,27,23,2", "QTR-8RC (fita)", "I", "1 = ve a fita", "seguidor"],
        ["x9", "I2C 0x70 canal 0", "VL53 1 (barreira)", "I", "1 = lendo", "frente"],
        ["x10", "I2C 0x70 canal 1", "VL53 2 (barreira)", "I", "1 = lendo", "frente"],
        ["x11", "I2C 0x70", "Barreira", "I", "1 = livre", "frente"]
    ].map(([b, p, n, t, a, f]) => ({ b, p, n, t, a, f }));

    // nomes do módulo de carga (o firmware manda genérico)
    const NOMES_MODULO = {
        E: { x0: "Fim de curso ALTO (E1)", x1: "Fim de curso BAIXO (E2)", g6: "S1 (não usado no E)", m5: "fuso" },
        G: { x0: "Sensor de peça (E1)", x1: "Garra aberta (E2)", g6: "S1 (não usado no G)", m5: "garra" },
        R: { x0: "Carga no módulo (E1)", x1: "Carga no batente (E2)", g6: "S1 (não usado no R)", m5: "rolos" },
        T: { x0: "Engatado (E1)", x1: "E2 (livre)", g6: "Trava (relé S1)", m5: "não usado" }
    };
    // nomes do site para os textos do firmware (sem acento)
    const ACENTOS = { "EMERGENCIA": "EMERGÊNCIA", "AUTOMATICO": "AUTOMÁTICO", "START MISSAO": "START MISSÃO", "botao de emergencia": "botão de emergência",
        "tras-dir.": "trás-dir.", "tras-esq.": "trás-esq.", "nivel do pino": "nível do pino", "ve a fita": "vê a fita", "modulo": "módulo" };
    const acentuar = t => Object.entries(ACENTOS).reduce((s, [a, b]) => s.split(a).join(b), String(t || ""));

    const TIPOS = { E: "Entradas", S: "Saídas", I: "Sinais do Atta" };
    let filtro = "todas";
    let pausado = null;          // { g, x } congelado
    let ultimoDesenho = 0, agendado = null;

    function letraModulo(agv) {
        const l = agv?.garra?.modulo || agv?.sistema?.modulo || (typeof Modelos !== "undefined" ? Modelos.modulo(agv) : null) || "E";
        return NOMES_MODULO[l] ? l : "E";
    }
    function mapa(agv) {
        const m = Array.isArray(agv?.ioMapa) && agv.ioMapa.length ? agv.ioMapa : MAPA_PADRAO;
        const nm = NOMES_MODULO[letraModulo(agv)];
        return m.map(p => {
            let n = nm[p.b] || p.n;
            if (/M5/.test(n)) n = n.replace("(modulo)", `(${nm.m5})`);
            return Object.assign({}, p, { n: acentuar(n), a: acentuar(p.a), f: acentuar(p.f) });
        });
    }
    // valores: do status/io; sem ele (firmware antigo), só as 6 entradas do painel
    function valores(agv) {
        if (pausado) return pausado;
        if (agv?.io && Number.isFinite(agv.io.g)) return { g: agv.io.g, x: agv.io.x >>> 0, recebido: agv.io.recebido, completo: true };
        const e = Number(agv?.entradas);
        return { g: Number.isFinite(e) ? e : -1, x: 0, recebido: agv?.diagnosticoRecebido || 0, completo: false };
    }
    function bit(v, chave) {
        const n = Number(chave.slice(1));
        if (chave[0] === "g") return v.g < 0 ? null : Boolean(v.g & (1 << n));
        return v.completo ? Boolean(v.x & (1 << n)) : null;
    }
    // a porta do alarme, em pedaços que batem com o mapa ("GPA2", "GPIO35", "canal 0"...)
    function portasDoAlarme(agv) {
        const al = agv?.alarme;
        if (!al || !al.ativo || !al.porta) return [];
        const p = String(al.porta);
        const achados = [];
        (p.match(/GP[AB]\d/g) || []).forEach(x => achados.push("MCP " + x));
        (p.match(/GPIO\s?\d+/g) || []).forEach(x => achados.push(x.replace(/\s/, "")));
        if (/0x70|TCA|VL53/.test(p)) (p.match(/canal \d/g) || []).forEach(x => achados.push(x));   // canal do TCA9548A (não o "canal" da emergência)
        if (/QTR/.test(p)) achados.push("QTR");
        if (/RFID/.test(p)) achados.push("RFID");
        return achados;
    }
    const marcada = (porta, achados) => achados.some(a => porta.p === a || porta.p.includes(a) || porta.n.includes(a) || (a.startsWith("GPIO") && porta.p.split(/[ ,]/).includes(a)));

    function htmlLinha(porta, v, achados) {
        const b = bit(v, porta.b);
        const ligado = b === true;
        const classe = [b === null ? "desconhecido" : ligado ? "ligado" : "", marcada(porta, achados) ? "alarme" : "", `tipo-${porta.t}`].join(" ");
        return `<tr class="io-linha ${classe}" data-io-bit="${esc(porta.b)}">
            <td class="io-led-cel"><span class="io-led" aria-hidden="true"></span></td>
            <td class="io-valor mono">${b === null ? "–" : ligado ? "1" : "0"}</td>
            <td class="mono io-porta">${esc(porta.p)}</td>
            <td class="io-nome"><b>${esc(porta.n)}</b></td>
            <td class="suave io-signif">${esc(porta.a)}</td>
            <td class="suave io-fio">${esc(porta.f)}</td>
        </tr>`;
    }

    function desenhar() {
        const caixa = document.getElementById("diagIO");
        if (!caixa || document.querySelector(".tela.ativa")?.id !== "diagnostico") return;
        const agv = typeof agvAtual === "function" ? agvAtual() : null;
        if (!agv) { ui.trocarHtml(caixa, `<h2>Entradas e saídas</h2><p class="suave">Escolha um Atta.</p>`); return; }
        const v = valores(agv);
        const achados = portasDoAlarme(agv);
        const portas = mapa(agv).filter(p => filtro === "todas" || p.t === filtro);
        const grupos = ["E", "S", "I"].map(t => {
            const linhas = portas.filter(p => p.t === t);
            if (!linhas.length) return "";
            return `<tbody><tr class="io-grupo"><th colspan="6">${TIPOS[t]}</th></tr>${linhas.map(p => htmlLinha(p, v, achados)).join("")}</tbody>`;
        }).join("");
        const idade = v.recebido ? Math.round((Date.now() - v.recebido) / 1000) : null;
        const al = agv.alarme && agv.alarme.ativo ? agv.alarme : null;
        const chip = (id, txt) => `<button type="button" class="filtro ${filtro === id ? "ativo" : ""}" data-io-filtro="${id}">${txt}</button>`;
        ui.trocarHtml(caixa, `
            <div class="card-header io-topo">
                <div><h2>Entradas e saídas</h2><span>${!agv.online ? "offline · últimos valores" : pausado ? "congelado" : v.completo ? `ao vivo${idade != null ? ` · ${idade < 2 ? "agora" : `há ${idade} s`}` : ""}` : "firmware sem monitor de I/O: só o painel (atualize para 0.25)"}</span></div>
                <div class="grupo">
                    <div class="historico-filtros" role="group" aria-label="Filtrar">${chip("todas", "Todas")}${chip("E", "Entradas")}${chip("S", "Saídas")}${chip("I", "Sinais")}</div>
                    <button type="button" class="btn btn-mini" data-io-pausar>${pausado ? "Continuar" : "Congelar"}</button>
                </div>
            </div>
            ${al ? `<div class="io-alarme"><b>${esc(al.texto)}</b>${al.porta ? ` · porta <span class="mono">${esc(al.porta)}</span>` : ""}${al.dica ? `<div class="suave">${esc(al.dica)}</div>` : ""}</div>` : ""}
            ${v.g < 0 && agv.online ? `<div class="missao-dica vermelho">O MCP23017 (painel, 0x20) não responde: as portas GPA/GPB ficam sem valor.</div>` : ""}
            <div class="io-rolagem"><table class="io-tabela">
                <thead><tr><th></th><th>Valor</th><th>Porta</th><th>Sinal</th><th>O “1” quer dizer</th><th>Onde</th></tr></thead>
                ${grupos}
            </table></div>
            <p class="suave io-nota">Módulo ${esc(letraModulo(agv))}: E1 = GPIO35 e E2 = GPIO36 (só entrada, sem pull-up interno: 10 k para 3V3). STEP “pulsando” = o ESP32 está mandando passos; se o motor não anda, olhe o driver e o ENABLE.</p>`);
        ultimoDesenho = Date.now();
    }

    // vem ~6x/s: só troca as classes das linhas (sem refazer a tabela)
    function atualizar(agv) {
        if (!agv || typeof agvSelecionado === "undefined" || agv.id !== agvSelecionado || pausado) return;
        const caixa = document.getElementById("diagIO");
        if (!caixa || document.querySelector(".tela.ativa")?.id !== "diagnostico") return;
        if (!caixa.querySelector(".io-tabela") || Date.now() - ultimoDesenho > 5000) { if (!agendado) agendado = setTimeout(() => { agendado = null; desenhar(); }, 120); return; }
        const v = valores(agv);
        caixa.querySelectorAll("tr[data-io-bit]").forEach(tr => {
            const b = bit(v, tr.dataset.ioBit);
            tr.classList.toggle("ligado", b === true);
            tr.classList.toggle("desconhecido", b === null);
            const cel = tr.querySelector(".io-valor");
            if (cel) cel.textContent = b === null ? "–" : b ? "1" : "0";
        });
    }

    function abrir(agvId) {
        if (agvId && typeof selecionarAGV === "function") selecionarAGV(agvId);
        if (typeof mudarTela === "function") mudarTela("diagnostico");
        setTimeout(() => {
            desenhar();
            const c = document.getElementById("diagIO");
            if (c) { c.scrollIntoView({ behavior: "smooth", block: "start" }); c.classList.add("destaque"); setTimeout(() => c.classList.remove("destaque"), 1600); }
        }, 60);
    }

    document.addEventListener("click", e => {
        const f = e.target.closest("[data-io-filtro]");
        if (f && f.closest("#diagIO")) { filtro = f.dataset.ioFiltro; desenhar(); return; }
        if (e.target.closest("[data-io-pausar]")) {
            const agv = typeof agvAtual === "function" ? agvAtual() : null;
            pausado = pausado ? null : (agv ? Object.assign({}, valores(agv)) : null);
            desenhar();
        }
    });
    setInterval(() => { if (document.querySelector(".tela.ativa")?.id === "diagnostico" && Date.now() - ultimoDesenho > 2000) desenhar(); }, 1000);

    return { desenhar, atualizar, abrir, mapa, valores, bit, portasDoAlarme, MAPA_PADRAO };
})();
