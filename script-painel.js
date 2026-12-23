/* script-painel.js (0.37: era parte do script.js): a tela Frota, o alerta de emergência,
   a seleção, o painel do Atta escolhido, a fila e a missão. */
/* ============================================================
   FROTA
   ============================================================ */

let filtroFrota = "todos";

function resumoMissaoCard(agv) {
    const missaoId = agv.missaoAtual || agv.missaoCarregada;
    if (!agv.online) return { titulo: "—", detalhe: agv.ultimoHeartbeat ? `Sem sinal ${tempoRelativo(agv.ultimoHeartbeat)}` : "Ainda não conectou ao broker", progresso: 0 };
    if (!missaoId) {
        const fila = (agv.fila?.itens || []).length;
        return { titulo: "Sem missão", detalhe: fila ? `${fila} na fila` : (agv.modo === "MANUAL" ? "Seletora em MANUAL" : "Pronto para receber missão"), progresso: 0 };
    }
    const missao = obterMissaoPorId(missaoId);
    const nome = missao?.nome ? `${missaoId} · ${missao.nome}` : missaoId;
    // 0.16: rota longa vira várias etapas no Atta; mostra a etapa da missão
    const total = missao?.etapas?.length || agv.totalEtapasMissao || 0;
    const indice = passoDaEtapa(agv, Number(agv.etapaMissao) || 0);
    const etapa = missao?.etapas?.[indice];
    let detalhe = total ? `Etapa ${Math.min(indice + 1, total)} de ${total}` : "";
    if (agv.estadoMissao === "CARREGADA") detalhe = "Esperando START MISSÃO no AGV";
    else if (etapa) detalhe += ` · ${descreverEtapaMissao(etapa)}`;
    if (agv.estadoMissao === "INTERROMPIDA") detalhe = `Parada: ${textoCausa(agv.causaInterrupcao)}`;
    return { titulo: nome, detalhe, progresso: agv.progresso || 0 };
}

function contarFiltrosFrota(lista) {
    const n = { todos: lista.length, missao: 0, pronto: 0, atencao: 0, falha: 0, offline: 0, manutencao: 0 };
    lista.forEach(agv => { n[categoriaEstadoAGV(agv).filtro]++; });
    return n;
}

function renderizarFiltrosFrota(lista) {
    const caixa = document.getElementById("filtrosFrota");
    if (!caixa) return;
    const n = contarFiltrosFrota(lista);
    const itens = [
        ["todos", "Todos", null], ["missao", "Em missão", "var(--accent)"], ["pronto", "Prontos", "var(--green)"],
        ["atencao", "Atenção", "var(--amber)"], ["falha", "Falha", "var(--red)"], ["offline", "Offline", "var(--muted)"],
        ["manutencao", "Manutenção", "var(--purple)"]
    ];
    ui.trocarHtml(caixa, itens.filter(([chave]) => chave !== "manutencao" || n.manutencao > 0 || filtroFrota === "manutencao").map(([chave, nome, cor]) => `
        <button type="button" class="filtro ${filtroFrota === chave ? "ativo" : ""}" data-filtro="${chave}" aria-pressed="${filtroFrota === chave}">
            ${cor ? `<span class="ponto" style="color:${cor}"></span>` : ""}${nome} <span class="n">${n[chave]}</span>
        </button>`).join(""));
}

/* ------------------------------------------------------------
   TRAFEGO NA FROTA: quem ocupa cada zona e quem espera quem
   ------------------------------------------------------------ */

function renderizarTrafegoFrota() {
    const caixa = document.getElementById("frotaTrafego");
    if (!caixa) return;
    const comTrafego = Object.values(agvs).filter(a => a.trafego && ((a.trafego.o || []).length || (a.trafego.p || []).length || (a.trafego.c || []).length));
    caixa.hidden = comTrafego.length === 0;
    if (!comTrafego.length) { caixa.innerHTML = ""; return; }
    const podeLiberar = !window.Nuvem || Nuvem.pode("administrar");
    const linhas = comTrafego.sort((a, b) => String(a.id).localeCompare(String(b.id), "pt-BR", { numeric: true })).map(agv => {
        const t = agv.trafego;
        const esperando = (t.p || []).length > 0 || (t.c || []).length > 0;
        const segundos = Number(t.es) || 0;
        const situacao = esperando
            ? `<span class="pilula ambar">${t.ag ? "parado esperando" : "pedindo passagem"}${segundos ? " · " + ui.duracao(segundos) : ""}</span> <span class="suave">${escaparHtml(t.m || "zonas: " + [...(t.p || [])].join(", "))}</span>`
            : `<span class="suave">sem pedidos</span>`;
        const obstaculo = (t.ob ? ` <span class="pilula vermelho">obstáculo à frente</span>` : "") +
            (agv.fila?.pedidoPor && agv.pontoBloqueado ? ` <span class="pilula vermelho">não consegue liberar o ponto</span> <span class="suave">${escaparHtml(agv.pontoBloqueado)}</span>` : "") +
            (agv.fila?.partidaEm != null && agv.fila?.saida ? ` <span class="pilula azul">saindo para liberar o ponto · ${Number(agv.fila.partidaEm)} s</span>` : "");
        const ocupa = (t.o || []).length ? (t.o || []).map(z => `<span class="pilula azul">${escaparHtml(z)}</span>`).join(" ") : `<span class="suave">—</span>`;
        return `<tr>
            <td><strong>${escaparHtml(agv.id)}</strong> <span class="suave">${escaparHtml(agv.nome || "")}</span>${agv.online ? "" : ` <span class="pilula">offline</span>`}</td>
            <td>${ocupa}</td>
            <td>${situacao}${obstaculo}</td>
            <td class="usuarios-acao">${podeLiberar && (t.o || []).length ? `<button type="button" class="btn btn-mini" data-liberar-zonas="${escaparHtml(agv.id)}">Liberar zonas</button>` : ""}</td>
        </tr>`;
    }).join("");
    ui.trocarHtml(caixa, `
        <div class="card-barra"><div><h2>Controle de Tráfego · zonas</h2><div class="card-sub">Zonas de conflito: cruzamentos, corredores de mão dupla com estação, trocas laterais e portas automáticas. Um AGV por zona.</div></div></div>
        ${typeof TrafegoOperacao !== "undefined" ? TrafegoOperacao.htmlImpasses() : ""}
        <div class="tabela-rolagem"><table class="tabela-usuarios">
            <thead><tr><th>AGV</th><th>Ocupa</th><th>Situação</th><th></th></tr></thead>
            <tbody>${linhas}</tbody>
        </table></div>`);
}

async function liberarZonasAGV(id) {
    const agv = agvs[id];
    if (!agv || !agv.trafego) return;
    if (window.Nuvem && !Nuvem.exigir("administrar", "liberar zonas de tráfego")) return;
    const zonas = (agv.trafego.o || []).join(", ");
    if (!(await ui.confirmar({
        titulo: `Liberar as zonas do AGV ${id}?`,
        texto: `${zonas}\n\nUse só depois de conferir que o AGV ${id} não está mais dentro delas (por exemplo, foi retirado com a missão parada). Outros AGVs podem entrar em seguida.`,
        confirmar: "Liberar", perigo: true
    }))) return;
    if (agv.virtual && typeof AgvVirtual !== "undefined") {
        if (AgvVirtual.instancias[id]) publicar("comando/trafego", JSON.stringify({ acao: "LIBERAR" }), id);
        else AgvVirtual.esquecerTrafego(id);
    } else if (agv.online) {
        publicar("comando/trafego", JSON.stringify({ acao: "LIBERAR" }), id);
    } else if (clienteMQTT && clienteMQTT.connected && mqttEmpresa) {
        // AGV desligado: limpa o estado retido dele no broker
        clienteMQTT.publish(gerarTopico(id, "status/trafego"), JSON.stringify({ o: [], c: [], p: [] }), { qos: 1, retain: true });
    } else {
        ui.aviso("Sem conexão com o MQTT: não foi possível liberar.", "erro");
        return;
    }
    ui.aviso(`Zonas do AGV ${id} liberadas.`, "sucesso");
}

document.addEventListener("click", evento => {
    const botao = evento.target.closest("[data-liberar-zonas]");
    if (botao) liberarZonasAGV(botao.dataset.liberarZonas);
});

function renderizarFrota() {
    const grid = document.getElementById("fleetGrid");
    if (!grid) return;
    renderizarTrafegoFrota();

    const ordem = { emergencia: 0, falha: 1, atencao: 2, missao: 3, pronto: 4, desligado: 5, offline: 6, manutencao: 7 };
    const todos = Object.values(agvs).sort((a, b) => {
        const ca = categoriaEstadoAGV(a).chave, cb = categoriaEstadoAGV(b).chave;
        return (ordem[ca] - ordem[cb]) || String(a.id).localeCompare(String(b.id), "pt-BR", { numeric: true });
    });
    renderizarFiltrosFrota(todos);
    renderizarFiltroModeloFrota(todos);
    const busca = (document.getElementById("buscaFrota")?.value || "").trim().toLowerCase();
    const lista = todos.filter(agv => (filtroFrota === "todos" || categoriaEstadoAGV(agv).filtro === filtroFrota) &&
        passaFiltroModelo(agv) &&
        (!busca || String(agv.id).toLowerCase().includes(busca) || String(agv.nome || "").toLowerCase().includes(busca)));
    const faixa = document.getElementById("frotaManutencaoFaixa");
    if (faixa && typeof Manutencao !== "undefined") { const h = Manutencao.faixaMapa(); if (faixa.dataset.html !== h) { faixa.dataset.html = h; faixa.innerHTML = h; } }

    if (document.querySelector(".tela.ativa")?.id === "frota") {
        const planta = plantaPublicada();
        const sub = document.getElementById("subtituloTela");
        if (sub) sub.textContent = `${todos.length} AGV${todos.length === 1 ? "" : "s"} cadastrado${todos.length === 1 ? "" : "s"}` +
            (planta.nos.length ? ` · planta ${planta.nome || ""}, revisão ${planta.revisao || 0}` : " · nenhuma planta publicada");
    }

    if (!todos.length) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Nenhum AGV cadastrado. Use “+ Adicionar AGV” (o ID é o AGV_ID do firmware) ou crie um AGV virtual para testar.</div>`;
        return;
    }
    if (!lista.length) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Nenhum AGV neste filtro.</div>`;
        return;
    }

    const podeManut = typeof Manutencao !== "undefined" && Manutencao.podeMexer();
    ui.trocarHtml(grid, lista.map(agv => {
        const cat = categoriaEstadoAGV(agv);
        const emManut = cat.chave === "manutencao";
        const modelo = typeof Modelos !== "undefined" ? Modelos.doAgv(agv) : null;
        const m = resumoMissaoCard(agv);
        const id = escaparHtml(agv.id);
        const acao = !agv.online ? "Ver último estado" : cat.chave === "emergencia" ? "Abrir agora" : "Abrir painel";
        const classeAcao = cat.chave === "emergencia" ? "btn-perigo-cheio" : agv.online ? "btn-primario" : "";
        const pct = Math.round(Number(m.progresso) || 0);
        return `
            <article class="agv-card ${CLASSE_CARD_ESTADO[cat.chave] || ""}" data-agv="${id}" tabindex="0" aria-label="AGV ${id} ${escaparHtml(agv.nome)}: ${cat.texto}">
                <div class="agv-card-faixa"></div>
                <div class="agv-card-corpo">
                    <div class="agv-card-topo">
                        ${retratoCardHtml(agv, modelo)}
                        <div class="agv-card-ident">
                            <div class="agv-card-nome"><span class="agv-card-id">${id}</span><h2>${escaparHtml(agv.nome)}</h2>${agv.virtual ? `<span class="tag-virtual">VIRTUAL</span>` : ""}${emManut ? `<span class="tag-manutencao" title="Em manutenção">${ui.icone("chave", "icone-p")}</span>` : ""}</div>
                            <div class="agv-card-modo">${escaparHtml(textoModoAGV(agv))}${modelo ? ` · <span title="${escaparHtml(Modelos.resumo(modelo))}">${escaparHtml(modelo.nome)}</span>` : ""}</div>
                            <span class="agv-card-estado"><span class="agv-card-ponto"></span>${emManut ? cat.curto : cat.texto}</span>
                        </div>
                    </div>
                    <div class="agv-card-missao">
                        <div class="agv-card-mt"><strong>${escaparHtml(m.titulo)}</strong>${pct > 0 ? `<span class="mono">${pct}%</span>` : ""}</div>
                        <div class="barra-progresso fina"><div style="width:${m.progresso}%"></div></div>
                        <div class="agv-card-detalhe">${escaparHtml(m.detalhe)}</div>
                    </div>
                    <dl class="lista-dl">
                        <dt>Posição</dt><dd>${escaparHtml(agv.online || agv.pontoAtual ? descreverPosicaoAGV(agv) : "--")}</dd>
                        ${typeof Despacho !== "undefined" && Despacho.linhaCarga ? Despacho.linhaCarga(agv) : ""}
                        ${typeof Sinalizacao !== "undefined" ? Sinalizacao.linhaCartao(agv) : ""}
                        <dt>Sinal</dt><dd class="mono">${barrasSinalHtml(agv)}<span>${escaparHtml(rotuloSinal(agv))}</span></dd>
                        ${linhaBateriaCard(agv)}
                        ${typeof linhaRotinaCard === "function" ? linhaRotinaCard(agv) : ""}
                        ${typeof Manutencao !== "undefined" ? Manutencao.linhaCartao(agv) : ""}
                    </dl>
                    <div class="agv-card-acoes">
                        <button type="button" class="btn ${classeAcao}" data-abrir="${id}">${acao}</button>
                        ${agv.online && typeof FrotaControle !== "undefined" && (!window.Nuvem || !Nuvem.emNuvem() || Nuvem.pode("operar")) && !["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO"].includes(agv.estadoMissao) ? `<button type="button" class="btn" data-ir-ponto="${id}" title="Mandar para uma espera, um berço ou uma estação sem criar missão">Ir para…</button>` : ""}
                        <span class="agv-card-espaco"></span>
                        ${podeManut && Manutencao.podeMexerNo(agv) ? `<button type="button" class="btn btn-icone ${emManut ? "ativo" : ""}" data-manut-alternar="${id}" title="${emManut ? "Voltar à operação" : "Pôr em manutenção"}" aria-label="${emManut ? "Tirar da manutenção" : "Pôr em manutenção"} o AGV ${id}">${ui.icone("chave")}</button>` : ""}
                        <button type="button" class="btn btn-icone" data-editar="${id}" data-requer="administrar" title="Editar nome e ID" aria-label="Editar AGV ${id}">${ui.icone("lapis")}</button>
                        <button type="button" class="btn btn-icone btn-perigo" data-excluir="${id}" data-requer="administrar" title="Excluir da frota" aria-label="Excluir AGV ${id}">${ui.icone("lixo")}</button>
                    </div>
                </div>
            </article>`;
    }).join(""));
}

// ---------- visual novo do card: retrato, sinal em barras, bateria ----------
function retratoCardHtml(agv, modelo) {
    // sem modelo cadastrado: o Atta E (o padrão da frota), em cinza se estiver offline
    const src = typeof Modelos !== "undefined" ? (modelo ? Modelos.retrato(modelo) : "img/modelos/atta-e.webp") : "";
    const dentro = src ? `<img src="${escaparHtml(src)}" alt="" loading="lazy" decoding="async">`
        : (typeof Modelos !== "undefined" && Modelos.silhuetaSvg ? `<span class="agv-retrato-silhueta">${Modelos.silhuetaSvg(modelo?.modulo)}</span>` : "");
    return `<div class="agv-retrato${src ? "" : " vazio"}" aria-hidden="true">${dentro}</div>`;
}
function barrasSinalHtml(agv) {
    const rssi = Number(agv.diagnostico?.rssi);
    let n = 0;
    if (agv.online) n = !Number.isFinite(rssi) || rssi >= 0 ? 2 : rssi >= -55 ? 4 : rssi >= -65 ? 3 : rssi >= -75 ? 2 : 1;
    return `<span class="sinal-barras" aria-hidden="true">${[1, 2, 3, 4].map(k => `<i class="${k <= n ? "on" : ""}"></i>`).join("")}</span>`;
}
function linhaBateriaCard(agv) {
    if (typeof BateriaOperacao === "undefined") return "";
    const c = BateriaOperacao.cargaDe(agv);
    if (c.pct === null || c.pct === undefined || !Number.isFinite(Number(c.pct))) return "";
    const pct = Math.max(0, Math.min(100, Math.round(Number(c.pct))));
    const carregando = Boolean(agv.bateriaStatus?.carregador);
    const nivel = pct < 15 ? "critica" : pct < 30 ? "baixa" : "ok";
    return `<dt>Bateria</dt><dd class="mono"><span class="mini-bateria ${nivel}" aria-hidden="true"><i style="width:${pct}%"></i></span><span>${pct}%${carregando ? " · carregando" : ""}${c.medido ? "" : " (estimada)"}</span></dd>`;
}

// Filtro por modelo (e por módulo: G, T, R, E)
let filtroModeloFrota = "";
function passaFiltroModelo(agv) {
    if (!filtroModeloFrota) return true;
    if (filtroModeloFrota === "-") return !agv.modelo;
    if (filtroModeloFrota.startsWith("modulo:")) return typeof Modelos !== "undefined" && Modelos.modulo(agv) === filtroModeloFrota.slice(7);
    return agv.modelo === filtroModeloFrota;
}
function renderizarFiltroModeloFrota(todos) {
    const sel = document.getElementById("filtroModeloFrota");
    if (!sel || typeof Modelos === "undefined") return;
    const usados = [...new Set(todos.map(a => a.modelo).filter(Boolean))];
    const modulos = [...new Set(usados.map(id => Modelos.porId(id)?.modulo).filter(Boolean))];
    const html = `<option value="">Todos os modelos</option>` +
        usados.map(id => `<option value="${escaparHtml(id)}">${escaparHtml(Modelos.nome(id))}</option>`).join("") +
        (modulos.length > 1 ? modulos.map(m => `<option value="modulo:${m}">Módulo ${m} · ${escaparHtml(Modelos.nomeModulo(m))}</option>`).join("") : "") +
        (todos.some(a => !a.modelo) && usados.length ? `<option value="-">Sem modelo</option>` : "");
    if (sel.dataset.html !== html) { sel.dataset.html = html; sel.innerHTML = html; sel.value = filtroModeloFrota; }
    sel.hidden = !usados.length && !filtroModeloFrota;
}
document.getElementById("filtroModeloFrota")?.addEventListener("change", e => { filtroModeloFrota = e.target.value; renderizarFrota(); });
document.getElementById("buscaFrota")?.addEventListener("input", () => renderizarFrota());
document.addEventListener("modelosmudaram", () => { renderizarFrota(); atualizarPainel(); });

document.getElementById("filtrosFrota")?.addEventListener("click", evento => {
    const botao = evento.target.closest("[data-filtro]");
    if (!botao) return;
    filtroFrota = botao.dataset.filtro;
    renderizarFrota();
});

document.getElementById("fleetGrid")?.addEventListener("click", evento => {
    const editar = evento.target.closest("[data-editar]");
    if (editar) { abrirEdicaoAGV(editar.dataset.editar); return; }
    const excluir = evento.target.closest("[data-excluir]");
    if (excluir) { excluirAGV(excluir.dataset.excluir); return; }
    const card = evento.target.closest("[data-agv]");
    if (card) selecionarAGV(card.dataset.agv);
});

document.getElementById("fleetGrid")?.addEventListener("keydown", evento => {
    if (evento.key !== "Enter" && evento.key !== " ") return;
    const card = evento.target.closest("[data-agv]");
    if (card && evento.target === card) {
        evento.preventDefault();
        selecionarAGV(card.dataset.agv);
    }
});

document.getElementById("frotaNovoVirtual")?.addEventListener("click", () => {
    AgvVirtual.criarNovo()
        .then(() => ui.aviso("AGV virtual criado e ligado. Ele já aparece na frota.", "sucesso"))
        .catch(e => ui.aviso("Não foi possível iniciar o AGV virtual: " + e.message, "erro"));
});


/* ============================================================
   ALERTA DE EMERGÊNCIA (qualquer tela)
   ============================================================ */

function renderizarAlertaGlobal() {
    const caixa = document.getElementById("alertaGlobal");
    if (!caixa) return;
    const emergencia = Object.values(agvs).filter(agv => agv.online && agv.emergencia);
    document.body.classList.toggle("emergencia-ativa", emergencia.length > 0);

    const badge = document.getElementById("menuBadgeFrota");
    if (badge) {
        badge.hidden = emergencia.length === 0;
        badge.textContent = emergencia.length;
    }

    if (!emergencia.length) {
        if (caixa.innerHTML) caixa.innerHTML = "";
        return;
    }
    const tela = document.querySelector(".tela.ativa")?.id;
    const selecionado = agvAtual();
    const principal = selecionado && selecionado.online && selecionado.emergencia && tela !== "frota" ? selecionado : null;

    if (principal) {
        const desde = principal.emergenciaDesde || Date.now();
        const missao = principal.missaoAtual ? ` Missão ${escaparHtml(principal.missaoAtual)} interrompida.` : "";
        const outros = emergencia.length > 1 ? ` · mais ${emergencia.length - 1} AGV em emergência` : "";
        caixa.innerHTML = `
            <div class="alerta-emergencia" role="alert">
                <span class="alerta-emergencia-icone">${ui.icone("alerta", "icone-g")}</span>
                <div class="alerta-emergencia-texto">
                    <div class="alerta-emergencia-titulo">EMERGÊNCIA ACIONADA · AGV ${escaparHtml(principal.id)} ${escaparHtml(principal.nome)}</div>
                    <div>Botão de emergência pressionado às ${new Date(desde).toLocaleTimeString("pt-BR")}.${missao}${outros}</div>
                </div>
                <ol>
                    <li>Verifique a área em volta do AGV</li>
                    <li>Solte o botão de emergência</li>
                    <li>Pressione REARME no painel do AGV</li>
                </ol>
                <span class="alerta-emergencia-tempo">há ${tempoDecorrido(desde)}</span>
            </div>`;
        return;
    }
    const primeiro = emergencia[0];
    const lista = emergencia.map(a => `AGV ${escaparHtml(a.id)} ${escaparHtml(a.nome)}`).join(", ");
    caixa.innerHTML = `
        <div class="alerta-emergencia" role="alert" style="padding:14px 18px">
            ${ui.icone("alerta", "icone-g")}
            <div class="alerta-emergencia-texto"><b style="font-size:16px">${emergencia.length} AGV${emergencia.length > 1 ? "s" : ""} em emergência</b> · ${lista}${primeiro.emergenciaDesde ? `, há ${tempoDecorrido(primeiro.emergenciaDesde)}` : ""}</div>
            <button type="button" class="btn" onclick="selecionarAGV('${escaparHtml(primeiro.id)}')">Abrir AGV ${escaparHtml(primeiro.id)}</button>
        </div>`;
}


/* ============================================================
   SELEÇÃO E NAVEGAÇÃO
   ============================================================ */

function selecionarAGV(id) {
    if (!window.ecitonScriptsProntos) { setTimeout(() => selecionarAGV(id), 30); return; }
    if (!agvs[id]) return;
    agvSelecionado = id;
    try { localStorage.setItem("agvSelecionado", id); } catch (e) { /* ignora */ }
    atualizarIdentificacaoAGV();
    mudarTela("visaoGeral");
    renderizarMapaVisaoGeral();
    atualizarPainel();
    renderizarControleFilaAGV();
    renderizarDadosTelaAtual();
}

function atualizarIdentificacaoAGV() {
    const agv = agvAtual();
    const set = (id, valor) => { const e = document.getElementById(id); if (e) e.textContent = valor; };
    set("agvSelecionadoBadge", agv ? agv.id : "--");
    set("agvSelecionadoNome", agv ? agv.nome : "Nenhum AGV");
    set("agvSelecionadoId", agv ? `AGV selecionado${agv.virtual ? " · virtual" : ""}` : "Escolha na frota");
    set("trocarAgvId", agv ? agv.id : "--");
    set("trocarAgvNome", agv ? agv.nome : "AGV");
    document.querySelectorAll(".agv-menu").forEach(item => item.classList.toggle("bloqueado", !agv));
}

function voltarFrota() {
    mudarTela("frota");
}

function selecionarProximoAGV() {
    const ids = Object.keys(agvs);
    if (!ids.length) return;
    const index = Math.max(0, ids.indexOf(agvSelecionado));
    selecionarAGV(ids[(index + 1) % ids.length]);
}

const informacoesTelas = {
    frota: ["Frota", "Selecione um AGV para abrir o painel"],
    visaoGeral: ["Visão geral", ""],
    controleManual: ["Controle manual", "segure para mover, solte para parar"],
    missoes: ["Missões", "Sequências de etapas que os AGVs executam"],
    sensores: ["Sensores", "leituras ao vivo"],
    diagnostico: ["Diagnóstico", "saúde do hardware, da comunicação e do firmware"],
    historico: ["Histórico", "eventos guardados neste navegador"],
    configuracoes: ["Configurações", "parâmetros salvos no próprio AGV"],
    controlePlanta: ["Planta", "Layout do galpão: linhas, estações, tags e zonas"],
    agvVirtual: ["AGV virtual", "O firmware real rodando no navegador, num mundo montado a partir da planta publicada"],
    rotina: ["Turnos e berços", "O calendário da fábrica e a rotina de cada AGV"],
    despacho: ["Despacho", "Pedidos de missão: o sistema escolhe o AGV, ou vai o AGV que você fixar"],
    postos: ["Postos", "Os fluxos de material de cada posto, os botões extras e o jeito do tablet"],
    regras: ["Regras da operação", "Prioridades, urgentes e os números de cada modo de entrega, com quem mudou"],
    posto: ["Posto", ""],
    almoxarifado: ["Almoxarifado", "A fila de preparo de todos os modos: monte, marque pronto ou a falta de material, e acompanhe as saídas"],
    usuarios: ["Usuários", "Quem acessa o sistema e o que cada um pode fazer"],
    modelos: ["Modelos", "Catálogo do Atta: ficha técnica, foto e documentação de cada modelo"],
    manutencao: ["Manutenção", "AGVs fora da operação, uso da frota, cópias da configuração e documentação"],
    baterias: ["Baterias", "A carga de cada Atta, a fila dos carregadores, as regras de recarga e os alertas"],
    dispositivos: ["Dispositivos", "Eciton I/O: portas automáticas, semáforos e alarme de incêndio"],
    sinalizacao: ["Sinalização", "O que cada luz do Atta quer dizer, e as cores da empresa"],
    indicadores: ["Indicadores", "O que a frota fez: entregas, disponibilidade, paradas, tráfego e ganhos"],
    replay: ["Replay do turno", "O que a frota fez, de novo no mapa: cada Atta, o estado, os pedidos e os alarmes"],
    tv: ["Modo TV", "Para a TV do chão de fábrica"],
    estudo: ["Estudo desta planta", "Quantos Atta esta empresa precisa: simulação do turno na planta publicada, com relatório (só a E4M)"],
    licencas: ["Clientes e licenças", "Contratos, pagamentos, situação da licença e os servidores de cada cliente (só a E4M)"],
    estudos: ["Estudos de frota", "Prospects: questionário, planta de estudo, simulação, ações, dinheiro e relatório (só a E4M)"],
    programacao: ["Programação", "Botões dos postos que pedem sozinhos: pelo consumo, a cada X minutos ou em horários fixos"],
    alarmes: ["Alarmes", "O que precisa de alguém agora, quem já viu e em quanto tempo foi resolvido"],
    linhaTempo: ["Histórico da frota", "Quem fez o quê, os alarmes, os pedidos e os eventos de todos os Atta, numa linha só"],
    integracoes: ["Integrações", "MES/ERP: o sistema da fábrica pede, acompanha e cancela entregas pela API"]
};

const TELAS_DO_AGV = ["visaoGeral", "controleManual", "sensores", "diagnostico", "historico", "configuracoes"];

function atualizarCabecalho(nomeTela) {
    const info = informacoesTelas[nomeTela];
    const agv = agvAtual();
    const doAgv = TELAS_DO_AGV.includes(nomeTela);
    if (info) {
        document.getElementById("tituloTela").textContent = info[0];
        let sub = info[1];
        if (doAgv && agv) sub = `AGV ${agv.id} · ${agv.nome}${sub ? " — " + sub : ""}`;
        if (nomeTela === "frota") sub = document.getElementById("subtituloTela").textContent || info[1];
        document.getElementById("subtituloTela").textContent = sub;
    }
    const trocar = document.getElementById("trocarAgv");
    if (trocar) trocar.hidden = !(doAgv && agv);
    ["pilulaOnline", "pilulaSinal", "pilulaFirmware"].forEach(id => {
        const e = document.getElementById(id);
        if (e) e.hidden = !(doAgv && agv);
    });
}

function mudarTela(nomeTela) {
    // 0.37: o script.js virou 4 arquivos; um timer de outro módulo pode chamar antes
    // do último (script-controle.js) carregar: espera ele e troca a tela depois.
    if (!window.ecitonScriptsProntos) { setTimeout(() => mudarTela(nomeTela), 30); return; }
    // o tablet do posto só tem a tela do posto
    if (document.body.classList.contains("papel-posto")) nomeTela = "posto";
    // 0.39: o almoxarifado só tem a tela dele e os indicadores (aba Abastecimento)
    if (document.body.classList.contains("papel-almoxarifado") && !["almoxarifado", "indicadores"].includes(nomeTela)) nomeTela = "almoxarifado";
    // papel Manutenção: sem planta, missões, despacho, postos, rotina e usuários
    if (document.body.classList.contains("papel-manutencao") && ["despacho", "programacao", "missoes", "controlePlanta", "postos", "regras", "rotina", "usuarios", "posto", "estudo"].includes(nomeTela)) nomeTela = "frota";
    // 0.22: os estudos de frota são só da E4M (o fornecedor; sem nuvem, a bancada)
    if (["estudo", "estudos", "licencas"].includes(nomeTela) && typeof Nuvem !== "undefined" && Nuvem.emNuvem && (Nuvem.emNuvem() || document.body.classList.contains("modo-demo")) && Nuvem.papel() !== "fornecedor") nomeTela = "frota";
    if (nomeTela !== "posto") document.body.classList.remove("tela-posto");
    if (TELAS_DO_AGV.includes(nomeTela) && !agvSelecionado) {
        ui.aviso("Escolha um AGV na frota primeiro.", "aviso");
        nomeTela = "frota";
    }
    document.querySelectorAll(".tela").forEach(t => t.classList.remove("ativa"));
    document.getElementById(nomeTela)?.classList.add("ativa");
    document.querySelectorAll(".menu-item").forEach(item => {
        item.classList.toggle("ativo", item.dataset.tela === nomeTela);
        if (item.dataset.tela === nomeTela) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
    });
    document.body.classList.remove("menu-aberto");
    atualizarCabecalho(nomeTela);
    // 0.37: o modo TV não vira a "tela salva" (recarregar sem #tv volta para a de antes)
    if (nomeTela !== "tv") { try { localStorage.setItem("telaAtual", nomeTela); } catch (e) { /* ignora */ } }

    if (nomeTela === "controleManual") atualizarControleManual();
    if (nomeTela === "frota") renderizarFrota();
    if (nomeTela === "controlePlanta") EditorPlanta.abrir();
    if (nomeTela === "visaoGeral") renderizarMapaVisaoGeral();
    if (nomeTela === "agvVirtual") AgvVirtual.abrir();
    if (nomeTela === "missoes") abrirTelaMissoes();
    if (nomeTela === "rotina" && typeof renderizarRotina === "function") renderizarRotina(true);
    if (nomeTela === "despacho" && typeof Despacho !== "undefined") Despacho.abrir();
    if (nomeTela === "despacho" && typeof TrafegoOperacao !== "undefined") TrafegoOperacao.renderizar();
    if (nomeTela === "postos" && typeof Postos !== "undefined") Postos.abrir();
    if (nomeTela === "regras" && typeof Configuracao !== "undefined") Configuracao.abrir();
    if (nomeTela === "posto" && typeof TelaPosto !== "undefined") TelaPosto.abrir();
    if (nomeTela === "almoxarifado" && typeof Almox !== "undefined") Almox.abrir();
    if (nomeTela !== "almoxarifado") document.body.classList.remove("almox-tv");
    if (nomeTela === "usuarios" && typeof Usuarios !== "undefined") Usuarios.abrir();
    if (nomeTela === "dispositivos" && typeof Dispositivos !== "undefined") Dispositivos.abrir();
    if (nomeTela === "sinalizacao" && typeof Sinalizacao !== "undefined") Sinalizacao.abrir();
    if (nomeTela === "modelos" && typeof Modelos !== "undefined") Modelos.abrir();
    if (nomeTela === "manutencao" && typeof Manutencao !== "undefined") Manutencao.abrir();
    if (nomeTela === "baterias" && typeof BateriaOperacao !== "undefined") BateriaOperacao.abrir();
    if (nomeTela === "indicadores" && typeof Indicadores !== "undefined") Indicadores.abrir();
    if (nomeTela === "estudo" && typeof EstudoTela !== "undefined") EstudoTela.abrir();
    if (nomeTela === "estudos" && typeof EstudosTela !== "undefined") EstudosTela.abrir();
    if (nomeTela === "licencas" && typeof LicencasTela !== "undefined") LicencasTela.abrir();
    if (nomeTela === "usuarios" && typeof Licenca !== "undefined") Licenca.carregar();
    if (nomeTela === "usuarios" && typeof CopiaDados !== "undefined") CopiaDados.desenhar();   // 0.37
    if (nomeTela === "replay" && typeof Replay !== "undefined") Replay.abrir();
    if (nomeTela === "tv" && typeof ModoTv !== "undefined") ModoTv.entrar();
    if (nomeTela === "programacao" && typeof Programacao !== "undefined") Programacao.abrir();
    if (nomeTela === "configuracoes" && typeof Copias !== "undefined") Copias.abrir();
    if (nomeTela === "alarmes" && typeof Alarmes !== "undefined") Alarmes.abrir();
    if (nomeTela === "linhaTempo" && typeof Atividade !== "undefined") Atividade.abrir();
    if (nomeTela === "integracoes" && typeof Integracoes !== "undefined") Integracoes.abrir();
    renderizarAlertaGlobal();
    renderizarDadosTelaAtual();
    window.scrollTo({ top: 0 });
}

document.querySelectorAll(".menu-item[data-tela]").forEach(item => {
    item.addEventListener("click", event => {
        event.preventDefault();
        mudarTela(item.dataset.tela);
    });
});

document.getElementById("agvAtualBotao")?.addEventListener("click", () => mudarTela("frota"));
document.getElementById("trocarAgv")?.addEventListener("click", () => mudarTela("frota"));
document.getElementById("vgVerHistorico")?.addEventListener("click", evento => { evento.preventDefault(); mudarTela("historico"); });
document.getElementById("btnMenuMovel")?.addEventListener("click", () => document.body.classList.toggle("menu-aberto"));
document.querySelectorAll("[data-acao-tema]").forEach(b => b.addEventListener("click", () => ui.alternarTema()));
ui.aplicarTema(ui.temaAtual());
document.getElementById("vgPosicao")?.addEventListener("toggle", evento => { evento.target.dataset.tocado = "1"; });
document.getElementById("btnVerFila")?.addEventListener("click", () => {
    const fila = document.getElementById("filaMissoesAGV");
    const botao = document.getElementById("btnVerFila");
    if (!fila) return;
    fila.hidden = !fila.hidden;
    botao.setAttribute("aria-expanded", String(!fila.hidden));
});


/* ============================================================
   PAINEL DO AGV SELECIONADO (cabeçalho e Visão Geral)
   ============================================================ */

const COR_ESTADO_PILULA = {
    missao: "var(--accent)", pronto: "var(--green)", atencao: "var(--amber)", falha: "var(--red)",
    emergencia: "var(--red)", offline: "var(--muted)", desligado: "var(--muted)", manutencao: "var(--purple)"
};

function textoGarra(agv) {
    const g = agv.garra;
    if (!g) return "--";
    if (g.fase === "FALHA") return `Falha: ${g.falha || "módulo"}`;
    if (g.fase === "ESPERANDO_ESTEIRA") return "Esperando a esteira";
    if (g.modulo === "R") return g.e1 ? "Rolos · com carga" : "Rolos · vazio";
    if (g.modulo === "T") return g.s1 ? (g.e1 ? "Engatado" : "Trava ligada") : "Solto";
    const nomes = {
        NAO_CONFIGURADA: "Desativada", MOVENDO_AVANCAR: "Subindo", MOVENDO_RECUAR: "Descendo",
        RECUADA: "Abaixada (vazia)", AVANCADA: "Erguida (carregada)", PARADA: "No meio do curso"
    };
    return nomes[g.estado] || g.estado || "--";
}

function definirTile(id, classe, texto) {
    const tile = document.getElementById(id);
    if (!tile) return;
    tile.className = `tile ${classe}`;
    const valor = tile.querySelector(".tile-valor");
    if (valor) valor.innerHTML = texto;
}

function atualizarPainel() {
    atualizarBotaoCancelarMissao();
    renderizarAlertaGlobal();
    const agv = agvAtual();
    if (!agv) {
        atualizarIdentificacaoAGV();
        atualizarPainelCalibracaoQTR(agv);
        return;
    }
    const set = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    };
    atualizarIdentificacaoAGV();

    // cabeçalho
    const pilula = document.getElementById("pilulaOnline");
    if (pilula) pilula.className = `pilula ${agv.online ? "verde" : "vermelho"}`;
    set("statusOnlineTopo", agv.online ? "Online" : "Offline");
    set("heartbeat", rotuloSinal(agv));
    set("topoFirmware", agv.sistema?.versao || "--");
    const tela = document.querySelector(".tela.ativa")?.id;
    if (TELAS_DO_AGV.includes(tela)) atualizarCabecalho(tela);

    // estado
    const cat = categoriaEstadoAGV(agv);
    const estado = document.getElementById("vgEstadoPilula");
    if (estado) {
        estado.style.background = COR_ESTADO_PILULA[cat.chave];
        estado.classList.toggle("pulsando", cat.chave === "missao");
        estado.classList.toggle("alarme", cat.chave === "emergencia");
    }
    set("statusOnline", cat.texto);
    set("statusModo", agv.online ? (agv.modo === "MANUAL" ? "Manual" : "Automático") + (agv.ligado === "LIGADO" ? "" : " · desligado (STOP)") : "--");
    set("estacaoAtual", descreverPosicaoAGV(agv));
    const pose = poseEstimadaAGV(agv);
    set("vgOrientacao", pose ? `${Math.round(Planta.normalizarAngulo(pose.orientacao))}° · ${ui.direcao(pose.orientacao)}` : "--");
    set("velocidade", `${ui.numero(agv.velocidade || 0, 3)} m/s`);
    set("vgGarra", textoGarra(agv));
    const modeloVg = typeof Modelos !== "undefined" ? Modelos.doAgv(agv) : null;
    set("vgModelo", modeloVg ? `${modeloVg.nome}${agv.serie ? " · série " + agv.serie : ""}` : (agv.serie ? `série ${agv.serie}` : "--"));
    const caixaManut = document.getElementById("vgManutencao");
    if (caixaManut && typeof Manutencao !== "undefined") {
        const r = Manutencao.atual(agv);
        const pode = Manutencao.podeMexerNo(agv);
        const h = r ? `<div class="alerta-faixa manutencao">${ui.icone("chave", "icone-p")}<span><b>Em manutenção</b> · ${escaparHtml(Manutencao.textoCurto(r))}</span>${pode ? `<button type="button" class="btn btn-mini" data-manut-editar="${escaparHtml(agv.id)}">Editar</button><button type="button" class="btn btn-mini btn-primario" data-manut-sair="${escaparHtml(agv.id)}">Voltar à operação</button>` : ""}</div>`
            : pode ? `<button type="button" class="btn btn-mini vg-manut-botao" data-manut-entrar="${escaparHtml(agv.id)}">${ui.icone("chave", "icone-p")}Pôr em manutenção</button>` : "";
        if (caixaManut.dataset.html !== h) { caixaManut.dataset.html = h; caixaManut.innerHTML = h; }
    }
    const faixaVg = document.getElementById("vgManutencaoFaixa");
    if (faixaVg && typeof Manutencao !== "undefined") { const h = Manutencao.faixaMapa(); if (faixaVg.dataset.html !== h) { faixaVg.dataset.html = h; faixaVg.innerHTML = h; } }

    // segurança
    definirTile("tileEmergencia", agv.emergencia ? "alarme" : agv.online ? "verde" : "", agv.emergencia ? "Acionada" : agv.online ? "Normal" : "--");
    const vl = agv.sensores?.vl53 || {};
    const menor = [vl.d1, vl.d2].filter(d => typeof d === "number" && d >= 0).sort((a, b) => a - b)[0];
    const distancia = typeof menor === "number" ? ` <span class="mono" style="font-weight:500;font-size:12px">${ui.numero(menor / 1000, 2)} m</span>` : "";
    if (agv.barreira === "INVADIDA") definirTile("tileBarreira", "vermelho", "Invadida" + distancia);
    else if (agv.barreira === "FALHA_LEITURA") definirTile("tileBarreira", "ambar", "Falha de leitura");
    else definirTile("tileBarreira", agv.online ? "verde" : "", agv.online ? "Livre" + distancia : "--");
    definirTile("tileRearme", agv.aguardandoRearme ? "ambar" : agv.online ? "verde" : "", agv.aguardandoRearme ? "Necessário" : agv.online ? "Liberado" : "--");

    preencherSelectPosicao(agv);
    atualizarControleManual();
    renderizarEventosRecentes(agv);
}

const TEXTOS_EVENTOS = {
    EMERGENCIA_ACIONADA: "Emergência acionada", EMERGENCIA_LIBERADA: "Emergência liberada", REARME_ACEITO: "Rearme aceito", REARME_RECUSADO: "Rearme recusado",
    REARME_LOCAL_OBRIGATORIO: "Rearme só no painel do AGV", STOP_ACIONADO: "STOP acionado", POTENCIA_HABILITADA: "AGV ligado (START)",
    BARREIRA_INVADIDA: "Barreira invadida", BARREIRA_LIVRE: "Barreira liberada", MODO_ALTERADO: "Seletora mudou de posição",
    FALHA_COMUNICACAO_PAINEL: "Falha de comunicação com o painel", COMUNICACAO_PAINEL_RESTAURADA: "Painel voltou a responder",
    FALHA_SENSORES_BARREIRA: "Falha nos sensores de distância", COMBINACAO_INVALIDA: "STOP e emergência incoerentes",
    MISSAO_CARREGADA: "Missão carregada", MISSAO_INICIADA: "Missão iniciada", MISSAO_CONCLUIDA: "Missão concluída",
    MISSAO_INTERROMPIDA: "Missão interrompida", MISSAO_RETOMADA: "Missão retomada", MISSAO_ERRO: "Erro na missão",
    MISSAO_CANCELADA: "Missão cancelada", CARREGAMENTO_REJEITADO: "Missão recusada pelo AGV", INICIO_REJEITADO: "START MISSÃO recusado",
    ETAPA_INICIADA: "Etapa iniciada", ETAPA_CONCLUIDA: "Etapa concluída", CONFIRMACAO_RECEBIDA: "Etapa confirmada",
    TAG_LIDA: "Tag RFID lida", TAG_NAO_LIDA: "Tag esperada não foi lida", POSICAO_DEFINIDA: "Posição definida",
    POSICAO_PERDIDA: "Posição perdida (movido no manual)", POSICAO_REJEITADA: "Posição recusada",
    AGV_REINICIOU: "AGV reiniciou", FALHA_HARDWARE: "Falha de hardware", AUTOTESTE_CONCLUIDO: "Autoteste concluído",
    AUTOTESTE_INICIADO: "Autoteste iniciado", AUTOTESTE_RECUSADO: "Autoteste recusado", TESTE_LEDS: "Teste dos LEDs",
    OTA_INICIADA: "Atualização iniciada", OTA_CONCLUIDA: "Atualização concluída", OTA_ERRO: "Erro na atualização",
    OTA_VALIDADA: "Versão nova confirmada", OTA_RECUSADA: "Atualização recusada",
    BROKER_TROCANDO: "Testando outro broker", BROKER_TROCADO: "Broker trocado", BROKER_FALHOU: "Broker novo não conectou (voltou ao anterior)",
    BROKER_RECUSADO: "Troca de broker recusada",
    MANUTENCAO_INICIADA: "Entrou em manutenção", MANUTENCAO_ENCERRADA: "Saiu da manutenção", MANUTENCAO_RECUSADA: "Manutenção recusada (missão em andamento)",
    MANUTENCAO_ALTERADA: "Manutenção alterada",
    CONFIGURACAO_ALTERADA: "Parâmetros alterados", CONFIGURACAO_RESTAURADA: "Padrão de fábrica restaurado",
    CALIBRACAO_QTR_INICIADA: "Calibração do QTR iniciada", CALIBRACAO_QTR_CONCLUIDA: "Calibração do QTR salva",
    CALIBRACAO_QTR_CANCELADA: "Calibração do QTR cancelada", CALIBRACAO_QTR_ERRO: "Calibração do QTR recusada",
    MISSAO_ENVIADA: "Missão enviada", POSICAO_INFORMADA: "Posição informada", CONFIGURACAO_ENVIADA: "Parâmetros enviados",
    // 0.38
    ENCOSTO: "Encostou / afastou", AVISO: "Avisou o posto", CARRINHO_CONFERIDO: "Carrinho conferido pela tag",
    ESPERA_ALERTA: "Espera passou do tempo", ESPERA_ESGOTADA: "Espera esgotada: seguiu", ESPERANDO_SINAL: "Esperando o sinal do Eciton I/O",
    SINAL_RECEBIDO: "Sinal recebido", SAIDA_ACIONADA: "Saída do Eciton I/O acionada"
};

function tituloEvento(dados) {
    if (!dados || typeof dados !== "object") return String(dados ?? "");
    const nome = dados.evento || dados.tipo || "";
    return (typeof NOMES_EVENTOS !== "undefined" && NOMES_EVENTOS[nome]) || TEXTOS_EVENTOS[nome] || String(nome).replace(/_/g, " ").toLowerCase().replace(/^./, c => c.toUpperCase());
}

function renderizarEventosRecentes(agv) {
    const caixa = document.getElementById("vgEventos");
    if (!caixa || !document.getElementById("visaoGeral")?.classList.contains("ativa")) return;
    const itens = (agv.historico || []).slice(0, 6);
    if (!itens.length) {
        caixa.innerHTML = `<span style="grid-column:1/-1;color:var(--muted)">Nenhum evento ainda.</span>`;
        return;
    }
    const nomesCategoria = { seguranca: "Segurança", missao: "Missão", sistema: "Sistema", configuracao: "Config", site: "Site" };
    ui.trocarHtml(caixa, itens.map(item => {
        const dados = item.evento;
        const categoria = typeof categoriaDoEvento === "function" ? categoriaDoEvento(item) : (item.categoria || "missao");
        const mensagem = typeof dados === "object" ? (dados.mensagem || "") : "";
        return `
            <span class="hora">${new Date(item.data).toLocaleTimeString("pt-BR")}</span>
            <span><span class="etiqueta ${categoria}">${nomesCategoria[categoria] || categoria}</span></span>
            <span>${escaparHtml(tituloEvento(dados))}${mensagem ? ` <span class="suave">— ${escaparHtml(mensagem)}</span>` : ""}</span>`;
    }).join(""));
}

function condicoesManual(agv) {
    return [
        { texto: "AGV online", ok: Boolean(agv && agv.online) },
        { texto: "Seletora em MANUAL", ok: Boolean(agv && agv.modo === "MANUAL") },
        { texto: "AGV ligado (START)", ok: Boolean(agv && agv.ligado === "LIGADO" && agv.stop === "NORMAL") },
        { texto: "Sem emergência nem rearme", ok: Boolean(agv && !agv.emergencia && !agv.aguardandoRearme && agv.maquina !== "EMERGENCIA") },
        { texto: "Frente livre", ok: Boolean(agv && agv.barreira !== "INVADIDA") }
    ];
}

function atualizarControleManual() {
    const agv = agvAtual();
    const joystick = document.getElementById("joystick");
    if (!agv || !joystick) return;
    const condicoes = condicoesManual(agv);
    const habilitado = condicoes.every(c => c.ok);
    joystick.classList.toggle("bloqueado", !habilitado);
    ["btnGiroAnti", "btnGiroHorario", "btnGarraSubir", "btnGarraDescer"].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.disabled = !habilitado;
    });
    const status = document.getElementById("manualStatus");
    if (status) {
        const enviando = habilitado && (joystickAtivo || rotacaoAtiva || garraMovimentoAtivo);
        status.className = `pilula ${enviando ? "azul" : habilitado ? "verde" : "cinza"}`;
        status.textContent = enviando ? "Enviando comando · 10× por segundo" : habilitado ? "Liberado" : "Bloqueado";
    }
    const lista = document.getElementById("manualCondicoes");
    if (lista) {
        const html = condicoes.map(c => `<li class="${c.ok ? "ok" : "nao"}">${ui.icone(c.ok ? "ok" : "x", "icone-p")}${c.texto}</li>`).join("");
        if (lista.innerHTML !== html) lista.innerHTML = html;
    }
    if (document.getElementById("controleManual")?.classList.contains("ativa")) {
        renderizarVl53Manual(agv);
        atualizarStatusGarraESP();
    }
}

// Leque dos dois VL53 à frente do AGV (tela de controle manual)
function renderizarVl53Manual(agv) {
    const caixa = document.getElementById("manualVl53");
    const pilula = document.getElementById("manualBarreira");
    if (!caixa) return;
    const vl = agv.sensores?.vl53 || {};
    const limite = Number(vl.limite) || 300;
    const alcance = 2000;
    const escala = d => 18 + Math.min(1, d / alcance) * 108;   // px a partir da base (y=140)
    const yLimite = 140 - escala(limite);
    const raio = 140 - yLimite;
    const sensor = (x, d, valido, lado) => {
        if (!valido) return `<text x="${x}" y="40" text-anchor="middle" font-size="12" font-family="IBM Plex Mono, ui-monospace, monospace" fill="var(--amber)">sem leitura</text>`;
        if (typeof d !== "number" || d < 0) {
            return `<path d="M${x} 18 V126" stroke="var(--muted)" stroke-width="2" stroke-dasharray="2 5"></path>
                <text x="${x + (lado < 0 ? -10 : 10)}" y="30" text-anchor="${lado < 0 ? "end" : "start"}" font-size="12" font-family="IBM Plex Mono, ui-monospace, monospace" fill="var(--muted)">livre</text>`;
        }
        const y = 140 - escala(d);
        const perto = d < limite;
        const cor = perto ? "var(--red)" : "var(--accent)";
        return `<path d="M${x} ${y} V126" stroke="${cor}" stroke-width="3" stroke-dasharray="2 4"></path>
            <circle cx="${x}" cy="${y}" r="6" fill="${cor}"></circle>
            <text x="${x + (lado < 0 ? -12 : 12)}" y="${Math.max(14, y - 8)}" text-anchor="${lado < 0 ? "end" : "start"}" font-size="12" font-family="IBM Plex Mono, ui-monospace, monospace" fill="var(--text)">${ui.numero(d / 1000, 2)} m</text>`;
    };
    ui.trocarHtml(caixa, `
        <svg viewBox="0 0 340 150" role="img" aria-label="Sensores de distância à frente: esquerdo ${vl.d1 ?? "--"} mm, direito ${vl.d2 ?? "--"} mm; barreira em ${limite} mm">
            <path d="M170 140 L40 20 A180 180 0 0 1 300 20 Z" fill="var(--green-soft)"></path>
            <path d="M170 140 L${170 - raio * 0.72} ${140 - raio * 0.69} A${raio} ${raio} 0 0 1 ${170 + raio * 0.72} ${140 - raio * 0.69} Z" fill="var(--amber-soft)" stroke="var(--amber)" stroke-dasharray="4 3"></path>
            <text x="170" y="${Math.min(128, yLimite + 22)}" text-anchor="middle" font-size="11" font-family="IBM Plex Sans, system-ui, sans-serif" font-weight="600" fill="var(--amber)">barreira ${ui.numero(limite / 1000, 2)} m</text>
            <rect x="138" y="126" width="64" height="20" rx="4" fill="var(--text)"></rect>
            ${sensor(156, vl.d1, vl.v1 !== false, -1)}
            ${sensor(184, vl.d2, vl.v2 !== false, 1)}
        </svg>`);
    if (pilula) {
        const estado = agv.barreira;
        pilula.className = `pilula ${estado === "INVADIDA" ? "vermelho" : estado === "FALHA_LEITURA" ? "ambar" : "verde"}`;
        pilula.textContent = estado === "INVADIDA" ? "Obstáculo" : estado === "FALHA_LEITURA" ? "Falha de leitura" : "Livre";
    }
}


/* ============================================================
   FILA E MISSÃO ATUAL (Visão Geral)
   ============================================================ */

// 0.16.1: esta missão serve para este AGV? (modelo da estação, carga da estação,
// rota que o modelo consegue fazer). null = serve; senão, o motivo curto.
const cacheMissaoServe = new Map();
function precisaFirmware027(missao) {
    return (missao?.etapas || []).some(e => ["ESPERAR_SINAL", "ACIONAR", "AVISAR"].includes(e.tipo) || (e.tipo === "IR_PARA" && e.chegada));
}
function compararVersoes(a, b) {
    const x = String(a).split(".").map(n => parseInt(n, 10) || 0), y = String(b).split(".").map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
}
function porQueMissaoNaoServe(agv, missao) {
    if (!agv || !missao) return null;
    const planta = plantaPublicada();
    const chave = [agv.id, agv.modelo, agv.pontoAtual, agv.sistema?.versao, planta.revisao, planta.nos.length, missao.id, JSON.stringify(missao.etapas)].join("|");
    if (cacheMissaoServe.has(chave)) return cacheMissaoServe.get(chave);
    let motivo = null;
    const ag = { id: agv.id, modelo: agv.modelo || null, modeloNome: typeof Modelos !== "undefined" ? Modelos.nome(agv.modelo) : agv.modelo };
    if (typeof Despachante !== "undefined") motivo = Despachante.recusaModelo(planta, missao, ag);
    const perfil = typeof Modelos !== "undefined" && Modelos.perfil ? Modelos.perfil(agv) : null;
    if (!motivo && perfil?.vazio?.modulo) {
        // a estação troca uma carga que este módulo não faz
        for (const e of missao.etapas || []) {
            if (e.tipo !== "IR_PARA") continue;
            const c = Planta.candidatosDestino(planta, e.destino);
            const carga = c?.estacao?.carga;
            if (carga && !Planta.estacaoAceita(planta, c.estacao.id, perfil.vazio.modulo)) {
                motivo = `${c.estacao.nome || c.estacao.id} é de ${Planta.CARGAS[carga].nome.toLowerCase()} (Atta ${Planta.CARGAS[carga].modulo})`;
                break;
            }
        }
    }
    // 0.38: etapas novas (encostar, sinal, saída, aviso) precisam do firmware 0.27.0
    if (!motivo && !agv.virtual && agv.sistema?.versao && precisaFirmware027(missao) && compararVersoes(agv.sistema.versao, "0.27.0") < 0)
        motivo = `as etapas novas (encostar, sinal, saída, aviso) precisam do firmware 0.27.0 (este tem ${agv.sistema.versao})`;
    // a rota: comboio sem giro, raio, guia (só dá para conferir com a posição conhecida)
    if (!motivo && perfil && agv.pontoAtual && Planta.noPorId(planta, agv.pontoAtual)) {
        const r = Planta.compilarMissao(planta, missao, { ponto: agv.pontoAtual, orientacao: Number(agv.orientacao) || 0 }, opcoesRotaAgv(agv));
        if (!r.sucesso && /caminho|não gira|Atta [GERT]|sem fita|precisa de/.test(r.erro)) motivo = r.erro.replace(/^Etapa \d+[^:]*: /, "");
    }
    if (cacheMissaoServe.size > 500) cacheMissaoServe.clear();
    cacheMissaoServe.set(chave, motivo);
    return motivo;
}

function renderizarControleFilaAGV() {
    atualizarBotaoCancelarMissao();
    const select = document.getElementById("missaoSelecionadaAGV");
    const filaContainer = document.getElementById("filaMissoesAGV");
    const atualContainer = document.getElementById("missaoAtualAGV");
    const avisoContainer = document.getElementById("avisoMissaoAGV");
    if (!select) return;
    const agv = agvAtual();
    if (!agv) return;

    // 0.40: as livres e, depois, as geradas pelos fluxos dos postos (para mandar direto a este Atta)
    let geradas = [];
    try { if (typeof Fluxos !== "undefined") geradas = Fluxos.missoes(contextoFluxos()); } catch (e) { geradas = []; }
    const missoesDisponiveis = (Array.isArray(missoes) ? missoes : []).concat(geradas);
    // 0.16.1: as que este AGV não pode fazer ficam apagadas, com o motivo
    const motivos = missoesDisponiveis.map(m => porQueMissaoNaoServe(agv, m));
    const assinatura = agv.id + "|" + missoesDisponiveis.map((m, i) => `${m.id}:${m.nome}:${motivos[i] || ""}`).join("|");
    if (select.dataset.assinatura !== assinatura) {
        const servem = motivos.filter(m => !m).length;
        select.innerHTML = `<option value="">${!missoesDisponiveis.length ? "Nenhuma missão cadastrada" : servem ? `Escolha uma missão (${servem} servem para este AGV)` : "Nenhuma missão serve para este AGV"}</option>`;
        const ordem = missoesDisponiveis.map((m, i) => [m, motivos[i]]).sort((a, b) => (a[1] ? 1 : 0) - (b[1] ? 1 : 0));
        ordem.forEach(([missao, motivo]) => {
            const option = document.createElement("option");
            option.value = missao.id;
            option.textContent = `${missao.id} · ${missao.nome || "Sem nome"}${motivo ? ` — não serve: ${motivo}` : ""}`;
            if (motivo) { option.disabled = true; option.title = motivo; option.className = "opcao-nao-serve"; }
            select.appendChild(option);
        });
        select.dataset.assinatura = assinatura;
    }
    if (document.activeElement !== select) select.value = agv.missaoSelecionada || "";

    if (atualContainer) {
        const html = montarHtmlMissaoAtual(agv);
        if (atualContainer.innerHTML !== html) atualContainer.innerHTML = html;
    }

    if (avisoContainer) {
        const aviso = agv.avisoMissao;
        if (aviso && Date.now() - aviso.quando < 60000) {
            avisoContainer.hidden = false;
            avisoContainer.className = `aviso-missao-agv ${aviso.tipo}`;
            avisoContainer.textContent = aviso.texto;
        } else {
            avisoContainer.hidden = true;
        }
    }

    const f = agv.fila;
    const itensFila = f?.itens || [];
    const btnFila = document.getElementById("btnVerFila");
    if (btnFila) btnFila.textContent = `Fila (${itensFila.length})${f?.suspensa ? " · suspensa" : f?.partidaEm != null ? ` · parte em ${f.partidaEm} s` : ""}`;
    if (filaContainer) {
        let html = "";
        if (!f) {
            html = `<div class="fila-vazia">${agv.online
                ? (agv.virtual ? "Carregando a fila do AGV virtual…" : "Este AGV está com um firmware antigo: a fila de missões mora no AGV a partir da versão 0.11. Atualize o firmware.")
                : "AGV offline. A fila fica guardada no próprio AGV."}</div>`;
        } else {
            if (f.partidaEm != null) {
                html += `<div class="fila-partida"><span>${f.saida ? "Saindo para liberar o ponto" : "Próxima missão parte sozinha"} em <b>${Number(f.partidaEm)} s</b>. START MISSÃO no AGV parte agora.</span></div>`;
            }
            if (f.pedidoPor && f.partidaEm == null) {
                html += `<div class="fila-suspensa"><span>O AGV ${escaparHtml(f.pedidoPor)} precisa do ponto onde este AGV está${agv.pontoBloqueado ? `: ${escaparHtml(agv.pontoBloqueado)}` : ". Ele vai sair para um ponto de espera."}</span></div>`;
            }
            if (f.suspensa) {
                html += `<div class="fila-suspensa"><span>Fila suspensa${f.motivo ? `: ${escaparHtml(f.motivo)}` : ""}. Retome aqui ou aperte START MISSÃO no AGV.</span><button type="button" class="btn btn-mini" onclick="retomarFilaMissoes()">Retomar fila</button></div>`;
            }
            if (!itensFila.length) {
                html += `<div class="fila-vazia">Fila vazia. Cada missão da fila parte sozinha: quando a anterior termina, o AGV avisa na fita por ${Number(f.aviso) || 10} s e sai.</div>`;
            }
            html += itensFila.map((item, indice) => {
                const missao = obterMissaoPorId(item.id);
                const rota = item.origem && item.destino ? `${item.origem} → ${item.destino}` : "";
                return `
                    <div class="fila-missao-item">
                        <div class="fila-missao-info">
                            <span class="fila-missao-ordem">${indice + 1}</span>
                            <div><strong>${escaparHtml(item.id)}</strong><small>${escaparHtml(missao ? missao.nome || "" : "Missão não encontrada neste site")}${rota ? " · " + escaparHtml(rota) : ""}</small></div>
                        </div>
                        <button type="button" class="btn-remover-fila" aria-label="Tirar da fila" onclick="removerMissaoFila(${indice})">×</button>
                    </div>`;
            }).join("");
        }
        // pedidos com este AGV fixo que ainda não foram para a fila dele (offline, sem posição…)
        if (typeof Despacho !== "undefined") {
            const esperando = Despacho.lista().filter(p => p.estado === "pendente" && p.agvFixo === agv.id);
            if (esperando.length) {
                html = `<div class="fila-pedidos"><div class="fila-pedidos-titulo">Pedidos esperando por este AGV</div>` + esperando.map(p => `
                    <div class="fila-pedido-item">
                        <div><strong>#${p.id} · ${escaparHtml(p.missao)}</strong><small>${escaparHtml(Despacho.porQue(p))}</small></div>
                        <div class="fila-pedido-acoes">
                            ${!window.Nuvem || Nuvem.pode("operar") ? `<button type="button" class="btn btn-mini" data-desp="liberar" data-id="${p.id}">Liberar para automático</button>
                            <button type="button" class="btn-remover-fila" aria-label="Cancelar o pedido ${p.id}" data-desp="cancelar" data-id="${p.id}">×</button>` : ""}
                        </div>
                    </div>`).join("") + `</div>` + html;
            }
        }
        if (filaContainer.innerHTML !== html) filaContainer.innerHTML = html;
    }

    const btnCarregar = document.getElementById("btnStart");
    const btnAdicionar = document.getElementById("btnAdicionarFilaAGV");
    if (btnCarregar) btnCarregar.disabled = !podeCarregarMissao(agv) || !agv.missaoSelecionada;
    if (btnAdicionar) btnAdicionar.disabled = !agv.missaoSelecionada || !agv.fila || !agv.online;
}



/* ============================================================
   MISSÃO / SIMULAÇÃO LOCAL
   ============================================================ */
// ============================================================
// SISTEMA DE MISSÕES
// ============================================================


function iniciarMissao() {

    const agv = agvAtual();

    if (!agv) {
        return;
    }

    if (!agv.missaoSelecionada) {
        ui.aviso("Escolha uma missão para este AGV.", "aviso");
        return;
    }

    iniciarMissaoPorId(agv.id, agv.missaoSelecionada);
}

// Envia a missão ao ESP. O ESP valida e responde em status/missao
// (CARREGADA) ou com o evento CARREGAMENTO_REJEITADO. A execução só
// começa quando o operador pressiona START MISSÃO no painel do AGV.
function iniciarMissaoPorId(agvId, missaoId, silencioso = false) {

    const agv = agvs[agvId];

    if (!agv) {
        return false;
    }
    // 0.35: licença vencida: os Atta terminam a missão atual e param
    if (typeof Licenca !== "undefined" && !Licenca.permite()) {
        if (!silencioso) Licenca.exigir("missoes");
        return false;
    }

    const falhar = mensagem => {
        definirAvisoMissao(agv, mensagem, "erro");
        if (!silencioso) {
            ui.aviso(mensagem, "erro");
        }
        agendarAtualizacaoTela();
        return false;
    };

    const missao = obterMissaoPorId(missaoId);

    if (!missao) {
        return falhar(`A missão "${missaoId}" não existe mais.`);
    }

    if (!Array.isArray(missao.etapas) || missao.etapas.length === 0) {
        return falhar(`A missão "${missaoId}" não possui etapas.`);
    }

    if (!podeCarregarMissao(agv)) {
        return falhar(
            "Não dá para carregar a missão agora: o AGV precisa estar online e sem missão em execução, " +
            "interrompida ou aguardando resposta."
        );
    }

    const resultado = prepararMissaoParaESP(agvId, missaoId);

    if (!resultado.sucesso) {
        return falhar("Não foi possível preparar a missão: " + resultado.erro);
    }

    const enviado = publicar(
        TOPICOS.comando.carregarMissao,
        JSON.stringify(resultado.pacote),
        agv.id
    );

    if (!enviado) {
        return falhar("MQTT desconectado: a missão não foi enviada.");
    }

    agv.missaoSelecionada = missaoId;
    agv.carregamentoPendente = { missaoId, quando: Date.now() };
    registrarAcaoSite(agv.id, "missao", "MISSAO_ENVIADA", `Missão ${missaoId} enviada para o AGV`);

    definirAvisoMissao(agv, `Missão ${missaoId} enviada. Aguardando validação do AGV...`, "info");

    // Sem resposta em 8 s: libera o painel e avisa.
    setTimeout(() => {

        const pendente = agv.carregamentoPendente;

        if (pendente && pendente.missaoId === missaoId &&
            Date.now() - pendente.quando >= 7900) {

            agv.carregamentoPendente = null;
            definirAvisoMissao(agv, `O AGV não respondeu ao carregamento da missão ${missaoId}.`, "erro");
            agendarAtualizacaoTela();
        }

    }, 8000);

    salvarAgvsFrota();
    agendarAtualizacaoTela();
    return true;
}

// "+ Fila" do cartão: vira um pedido com este AGV fixo (aparece no Despacho);
// o despachante manda para a fila do AGV na hora (mesmo ocupado).
async function adicionarMissaoFila() {
    const agv = agvAtual();
    if (!agv) return;
    const missaoId = agv.missaoSelecionada;
    if (!missaoId) {
        ui.aviso("Escolha uma missão primeiro.", "aviso");
        return;
    }
    if (!agv.online) { ui.aviso(`AGV ${agv.id} offline: a fila fica no AGV, ligue-o antes.`, "erro"); return; }
    if (!agv.fila) { ui.aviso(`O AGV ${agv.id} está com firmware antigo, sem fila no AGV. Atualize o firmware.`, "erro"); return; }
    if (typeof Despacho === "undefined") { adicionarNaFilaDoAGV(agv.id, missaoId); return; }
    const parado = !MISSAO_OCUPADA.includes(agv.estadoMissao) && !(agv.fila?.itens || []).length && !agv.fila?.suspensa;
    const r = await Despacho.criar({ missao: missaoId, agvFixo: agv.id, repetir: true, criadoPor: `Visão geral do AGV ${agv.id}` });
    if (!r.ok) { ui.aviso(r.erro, "erro"); return; }
    const espera = Number(agv.fila?.aviso) || 10;
    ui.aviso(parado
        ? `${missaoId} (pedido #${r.pedido.id}) vai para a fila do AGV ${agv.id}: ele avisa na fita por ${espera} s e parte sozinho.`
        : `${missaoId} (pedido #${r.pedido.id}) entra na fila do AGV ${agv.id}.`, "sucesso");
}


/* ------------------------------------------------------------
   FILA NO AGV
   ------------------------------------------------------------
   Cada missão vai para o AGV já preparada para partir de onde a
   anterior termina. O AGV guarda na flash, carrega a próxima ao
   terminar e parte sozinho depois do aviso na fita.
*/

const MISSAO_OCUPADA = ["CARREGADA", "EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO", "INTERROMPIDA"];

function destinoFinalPacote(pacote) {
    const etapas = pacote?.etapas || [];
    for (let e = etapas.length - 1; e >= 0; e--) {
        const t = etapas[e].trechos || [];
        if (t.length) return t[t.length - 1].destino;
    }
    return null;
}

// Pedidos enviados que o AGV ainda não confirmou (para encadear vários seguidos)
function atualizarPendentesFila(agv) {
    const f = agv.fila || {};
    const vistos = new Set([...(f.itens || []).map(i => i.id), f.atual?.id].filter(Boolean));
    agv.filaPendentes = (agv.filaPendentes || []).filter(p => Date.now() - p.quando < 4000 && !vistos.has(p.id));
}

// Onde o AGV vai estar depois de tudo o que já tem (missão atual + fila + pedidos a caminho)
function pontoPrevistoFila(agv) {
    const pendentes = (agv.filaPendentes || []).filter(p => Date.now() - p.quando < 4000);
    if (pendentes.length) return pendentes[pendentes.length - 1].destino;
    const itens = agv.fila?.itens || [];
    for (let i = itens.length - 1; i >= 0; i--) if (itens[i].destino || itens[i].origem) return itens[i].destino || itens[i].origem;
    if (MISSAO_OCUPADA.includes(agv.estadoMissao)) {
        if (agv.fila?.atual?.destino) return agv.fila.atual.destino;
        const etapas = agv.missaoCompilada?.etapas;
        if (etapas) return destinoFinalPacote({ etapas });
        return null;
    }
    return agv.posicaoConhecida && agv.pontoAtual ? agv.pontoAtual : null;
}

function adicionarNaFilaDoAGV(agvId, missaoId, { silencioso = false, prioridade = null } = {}) {
    const agv = agvs[agvId];
    if (!agv) return false;
    const falhar = mensagem => {
        definirAvisoMissao(agv, mensagem, "erro");
        if (!silencioso) ui.aviso(mensagem, "erro");
        agendarAtualizacaoTela();
        return false;
    };
    if (!agv.online) return falhar(`AGV ${agv.id} offline: a fila fica no AGV, ligue-o antes.`);
    if (!agv.fila) return falhar(`O AGV ${agv.id} está com firmware antigo, sem fila no AGV. Atualize o firmware.`);
    if (agv.fila.flash === false) return falhar(`O AGV ${agv.id} está sem memória flash para guardar a fila.`);
    const ocupados = (agv.fila.itens || []).length + (agv.filaPendentes || []).length;
    if (ocupados >= (Number(agv.fila.max) || 8)) return falhar(`A fila do AGV ${agv.id} está cheia (${Number(agv.fila.max) || 8} missões).`);
    const missao = obterMissaoPorId(missaoId);
    if (!missao) return falhar(`A missão "${missaoId}" não existe mais.`);

    const planta = plantaPublicada();
    const ponto = pontoPrevistoFila(agv);
    const anda = (missao.etapas || []).some(e => e.tipo === "IR_PARA");
    if (anda && !ponto) {
        return falhar(MISSAO_OCUPADA.includes(agv.estadoMissao)
            ? "Não deu para saber onde a missão atual termina. Tente de novo em alguns segundos."
            : "Posição do AGV desconhecida: use DEFINIR POSIÇÃO na Visão geral antes.");
    }
    const no = ponto ? Planta.noPorId(planta, ponto) : null;
    const orientacao = ponto && ponto === agv.pontoAtual && agv.posicaoConhecida && !MISSAO_OCUPADA.includes(agv.estadoMissao)
        ? Number(agv.orientacao) || 0
        : (no?.orientacaoChegada ?? 0);
    // pedido urgente: a missão vai com a prioridade do pedido (tráfego), sem mudar o cadastro
    const paraCompilar = prioridade != null ? Object.assign({}, missao, { prioridade }) : missao;
    const c = Planta.compilarMissao(planta, paraCompilar, ponto ? { ponto, orientacao } : null, opcoesRotaAgv(agv, ponto === agv.pontoAtual));
    if (!c.sucesso) return falhar(`Não deu para preparar ${missaoId}${ponto ? ` saindo de ${ponto}` : ""}: ${c.erro}`);

    if (!publicar(TOPICOS.comando.filaAdicionar, JSON.stringify(Planta.pacoteParaESP(c.pacote)), agv.id)) {
        return falhar("MQTT desconectado: a missão não foi enviada.");
    }
    const destino = destinoFinalPacote(c.pacote) || ponto;
    agv.filaPendentes = (agv.filaPendentes || []).concat([{ id: String(missao.id), origem: ponto, destino, quando: Date.now() }]);
    agv.compiladasFila = Object.assign({}, agv.compiladasFila, { [String(missao.id)]: c.pacote.etapas });
    registrarAcaoSite(agv.id, "missao", "FILA_ENVIADA", `Missão ${missaoId} enviada para a fila do AGV`);
    agendarAtualizacaoTela();
    return true;
}

// Rota desenhada no mapa para a missão que o AGV carregou sozinho (fila ou saída do ponto)
function garantirMissaoCompilada(agv, missaoId) {
    if (!missaoId || agv.missaoCompilada?.missao === String(missaoId)) return;
    const planta = plantaPublicada();
    let etapas = agv.compiladasFila?.[missaoId] || null;
    if (!etapas) {
        const saida = /^(?:SAIDA|CASA|IDA|CARGA)-(.+)$/.exec(missaoId);
        const missao = saida ? { id: missaoId, etapas: [{ tipo: "IR_PARA", destino: saida[1], exato: true }] } : obterMissaoPorId(missaoId);
        const origem = agv.fila?.atual?.origem || (agv.posicaoConhecida ? agv.pontoAtual : null);
        if (missao && origem) {
            const no = Planta.noPorId(planta, origem);
            const c = Planta.compilarMissao(planta, missao, { ponto: origem, orientacao: Number(agv.orientacao) || no?.orientacaoChegada || 0 }, opcoesRotaAgv(agv, origem === agv.pontoAtual));
            if (c.sucesso) etapas = c.pacote.etapas;
        }
    }
    if (etapas) agv.missaoCompilada = { missao: String(missaoId), revisao: planta.revisao, etapas };
}

// Rotas de saída do AGV (casa, pontos de espera, ida do berço): o AGV guarda e diz qual versão tem.
let cacheSaidas = new Map();
function saidasDaPlanta(berco) {
    const planta = plantaPublicada();
    const chave = `${planta.revisao}|${JSON.stringify(planta.nos).length}|${JSON.stringify(planta.segmentos).length}|${berco || ""}`;
    if (!cacheSaidas.has(chave)) {
        if (cacheSaidas.size > 20) cacheSaidas.clear();
        cacheSaidas.set(chave, Planta.compilarSaidas(planta, { berco: berco && Planta.noPorId(planta, berco)?.tipo === "BERCO" ? berco : null }));
    }
    return cacheSaidas.get(chave);
}

function sincronizarSaidas(agv) {
    if (!agv?.online || !agv.fila || agv.fila.flash === false) return;
    if (window.Nuvem && !Nuvem.pode("operar")) return;
    const dados = saidasDaPlanta(agv.rotina?.berco);
    if (!dados || agv.fila.saidas === dados.rev) return;
    if (agv.saidasEnviadasEm && Date.now() - agv.saidasEnviadasEm < 20000) return;
    agv.saidasEnviadasEm = Date.now();
    const enviar = m => publicar(TOPICOS.comando.saidas, JSON.stringify(m), agv.id, 1);
    if (!enviar({ acao: "LIMPAR" })) return;
    dados.rotas.forEach(r => enviar({ acao: "ROTA", ponto: r.ponto, tipo: r.tipo, destino: r.destino, zona: r.zona, missao: r.missao }));
    enviar({ acao: "FIM", rev: dados.rev });
}


function removerMissaoFila(indice) {
    removerDaFilaDoAGV(agvAtual(), indice);
}

function removerDaFilaDoAGV(agv, indice, { avisarDespacho = true } = {}) {
    const itens = agv?.fila?.itens || [];
    if (!itens[indice]) return;
    const tirada = itens[indice].id;
    // Tira esta e as seguintes; as seguintes voltam preparadas para partir
    // de onde o AGV vai estar sem a que saiu.
    const seguintes = itens.slice(indice + 1).map(i => i.id);
    for (let k = itens.length - 1; k >= indice; k--) {
        if (!publicar(TOPICOS.comando.fila, JSON.stringify({ acao: "REMOVER", indice: k, id: itens[k].id }), agv.id)) {
            ui.aviso("MQTT desconectado: a fila não mudou.", "erro");
            return;
        }
    }
    agv.fila.itens = itens.slice(0, indice);
    agv.filaPendentes = [];
    const faltou = seguintes.filter(id => !adicionarNaFilaDoAGV(agv.id, id, { silencioso: true }));
    if (faltou.length) ui.aviso(`Não deu para recolocar ${faltou.join(", ")} na fila.`, "aviso");
    if (avisarDespacho && typeof Despacho !== "undefined") Despacho.aoRemoverDaFila(agv, tirada, indice);
    renderizarControleFilaAGV();
}


function selecionarMissaoAGV(missaoId) {

    const agv = agvAtual();

    if (!agv) {
        return;
    }

    agv.missaoSelecionada = missaoId || null;

    salvarAgvsFrota();

    renderizarControleFilaAGV();
}


















// Eventos publicados pelo ESP em agv/<id>/evento/missao.
// O estado da missão em si vem de status/missao; aqui tratamos
// apenas as respostas e os avisos.
function processarEventoMissao(agvId, evento) {

    const agv = agvs[agvId];

    if (!agv) {
        return;
    }

    let dados;

    try {
        dados = JSON.parse(evento);
    } catch (_) {
        return;
    }
    // 0.23: desvio automático aceito/aplicado/recusado pelo Atta
    if (/^DESVIO_/.test(dados.evento || dados.tipo || "") && typeof TrafegoOperacao !== "undefined" && TrafegoOperacao.aoEventoDesvio) TrafegoOperacao.aoEventoDesvio(agv, dados);

    const tipo = dados?.evento || dados?.tipo;
    const mensagem = dados?.mensagem || "";
    if (typeof Despacho !== "undefined") Despacho.aoEventoMissao(agv, tipo, dados);
    if (typeof CamadasMapa !== "undefined") CamadasMapa.evento(agvId, tipo, mensagem);   // 0.20: tags com problema
    if (typeof TelaPosto !== "undefined" && TelaPosto.aoEvento) TelaPosto.aoEvento(agv, tipo, dados);   // 0.38: aviso no tablet do posto

    switch (tipo) {

        case "MISSAO_CARREGADA":
            agv.carregamentoPendente = null;
            if (/da fila/.test(mensagem)) {
                definirAvisoMissao(agv, `${dados.missao} carregada da fila: parte sozinha em ${Number(agv.fila?.aviso) || 10} s (START MISSÃO parte agora).`, "ok");
            } else {
                definirAvisoMissao(agv, `${dados.missao}: ${mensagem}. Pressione START MISSÃO no AGV.`, "ok");
            }
            break;

        case "FILA_ADICIONADA":
            definirAvisoMissao(agv, mensagem, "ok");
            break;

        case "FILA_REJEITADA":
            agv.filaPendentes = [];
            definirAvisoMissao(agv, mensagem, "erro");
            ui.aviso(`AGV ${agv.id}: ${mensagem}`, "erro");
            break;

        case "FILA_SUSPENSA":
        case "PARTIDA_CANCELADA":
            definirAvisoMissao(agv, mensagem, "aviso");
            break;

        case "LIBERANDO_PONTO":
            agv.pontoBloqueado = null;
            definirAvisoMissao(agv, `Liberando o ponto: ${mensagem}. Parte em ${Number(agv.fila?.aviso) || 10} s.`, "info");
            break;

        case "FIM_DE_TURNO":
        case "TURNO_INICIADO":
        case "INDO_PARA_BERCO":
        case "POSICAO_BERCO":
            definirAvisoMissao(agv, mensagem, "info");
            break;

        case "BERCO_OCUPADO":
        case "BERCO_INDISPONIVEL":
        case "ROTA_INVALIDA":
            definirAvisoMissao(agv, mensagem, "aviso");
            break;

        case "PONTO_BLOQUEADO":
            agv.pontoBloqueado = mensagem;
            definirAvisoMissao(agv, `Não consegue liberar o ponto: ${mensagem}`, "erro");
            if (typeof renderizarTrafegoFrota === "function") renderizarTrafegoFrota();
            break;

        case "CARREGAMENTO_REJEITADO":
            agv.carregamentoPendente = null;
            definirAvisoMissao(agv, `O AGV rejeitou a missão: ${mensagem}`, "erro");
            break;

        case "INICIO_REJEITADO":
            definirAvisoMissao(agv, `START MISSÃO recusado: ${mensagem}`, "erro");
            break;

        case "MISSAO_ERRO":
            definirAvisoMissao(agv, `Erro na missão ${dados.missao}: ${mensagem}`, "erro");
            break;

        case "MISSAO_CONCLUIDA":
            definirAvisoMissao(agv, `Missão ${dados.missao} concluída.`, "ok");
            break;

        case "CONFIRMACAO_ERRO":
            definirAvisoMissao(agv, `Confirmação recusada: ${mensagem}`, "erro");
            break;

        case "POSICAO_DEFINIDA":
            definirAvisoMissao(agv, `Posição definida no AGV: ${mensagem}`, "ok");
            break;

        case "POSICAO_REJEITADA":
            definirAvisoMissao(agv, `Posição recusada: ${mensagem}`, "erro");
            break;

        case "REARME_LOCAL_OBRIGATORIO":
            definirAvisoMissao(agv, mensagem, "info");
            break;

        case "POSICAO_PERDIDA":
            definirAvisoMissao(agv, `Posição perdida: ${mensagem || "o AGV foi movido no manual"}. Informe a posição antes da próxima missão.`, "aviso");
            break;

        case "TAG_NAO_LIDA":
            definirAvisoMissao(agv, `Tag esperada não foi lida: ${mensagem}. Confira a tag no chão.`, "aviso");
            break;

        default:
            break;
    }
}





// ============================================================
// SIMULAÇÃO DO AGV NA PLANTA REAL
// ============================================================













