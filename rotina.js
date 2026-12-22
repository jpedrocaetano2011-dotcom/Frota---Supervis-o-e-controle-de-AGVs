/* ============================================================
   ROTINA DA FROTA: BERÇOS E TURNOS (Frota › Turnos e berços)
   ============================================================
   Cada AGV tem um berço (casa e carregador; vários AGVs podem
   dividir o mesmo) e um turno (início, fim, dias da semana).
   A rotina fica guardada no site (e no banco, com a nuvem) e é
   mandada para o AGV, que guarda na flash e cumpre sozinho, com
   a hora do NTP (ou a do site, se a rede bloquear o NTP).

   comando/rotina  {acao: CONFIGURAR | FIM_TURNO | INICIAR_TURNO | HORA}
   status/rotina   {rev, berco, turno, fimDeTurno, estado, noBerco, dentro, hora, voltarApos}
*/

const DIAS_SEMANA = [["D", "Domingo"], ["S", "Segunda"], ["T", "Terça"], ["Q", "Quarta"], ["Q", "Quinta"], ["S", "Sexta"], ["S", "Sábado"]];
const NOMES_DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const FUSO_PADRAO = "<-03>3";   // Brasília (POSIX)

const ESTADOS_ROTINA = {
    TRABALHANDO: ["Trabalhando", "verde"],
    INTERVALO: ["Intervalo · no berço", "roxo"],
    INTERVALO_FORA_DO_BERCO: ["Intervalo · fora do berço", "ambar"],
    PARADA: ["Parada planejada · no berço", "roxo"],
    FINALIZANDO_MISSAO: ["Finalizando a missão para encerrar o turno", "ambar"],
    INDO_PARA_BERCO: ["Indo para o berço", "roxo"],
    ENCERRADO: ["Turno encerrado · no berço", "roxo"],
    ENCERRADO_FORA_DO_BERCO: ["Turno encerrado · fora do berço", "vermelho"],
    SEM_BERCO: ["Turno encerrado · sem berço", "vermelho"]
};

// 0.20: fora do turno por intervalo ou parada planejada (o AGV diz o motivo)
function chaveEstadoRotina(st) {
    if (!st) return "";
    if (st.motivo === "INTERVALO" && st.estado === "ENCERRADO") return "INTERVALO";
    if (st.motivo === "INTERVALO" && st.estado === "ENCERRADO_FORA_DO_BERCO") return "INTERVALO_FORA_DO_BERCO";
    if (st.motivo === "PARADA" && st.estado === "ENCERRADO") return "PARADA";
    return st.estado;
}

function rotinaPadrao() {
    // 0.20: turnos = os turnos do calendário da fábrica em que o AGV trabalha;
    // "turno" (início, fim, dias) é o horário próprio, só para caso especial
    return { berco: "", turnos: [], turno: { ativo: false, inicio: "07:00", fim: "17:00", dias: [1, 2, 3, 4, 5] }, voltarApos: 60, fuso: FUSO_PADRAO };
}

function rotinaDoAGV(agv) {
    const r = Object.assign(rotinaPadrao(), agv?.rotina || {});
    r.turno = Object.assign(rotinaPadrao().turno, agv?.rotina?.turno || {});
    r.turnos = Array.isArray(r.turnos) ? r.turnos.slice() : [];
    return r;
}

function bercosDaPlanta() {
    return plantaPublicada().nos.filter(no => no.tipo === "BERCO");
}

function hashTexto(texto) {
    let h = 2166136261;
    for (let i = 0; i < texto.length; i++) { h ^= texto.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(36);
}

// O que vai para o AGV: rotina + os dados do berço tirados da planta publicada
function pacoteRotina(agv) {
    const r = rotinaDoAGV(agv);
    const no = r.berco ? Planta.noPorId(plantaPublicada(), r.berco) : null;
    const berco = no && no.tipo === "BERCO" ? no : null;
    const p = {
        berco: berco ? berco.id : "",
        bercoTag: berco?.rfid || "",
        bercoOrientacao: berco?.orientacaoChegada ?? -1,
        bercoZona: berco && typeof zonaDoPonto === "function" ? (zonaDoPonto(berco.id) || "") : "",
        bercoBarreira: berco?.barreira || 0,
        turno: { ativo: Boolean(r.turno.ativo), inicio: r.turno.inicio, fim: r.turno.fim, dias: [...r.turno.dias].sort() },
        voltarApos: Number(r.voltarApos) || 0,
        fuso: r.fuso || FUSO_PADRAO
    };
    // 0.20: o calendário da fábrica (turnos que ele trabalha, intervalos no berço, paradas)
    if (typeof Calendario !== "undefined") {
        const c = Calendario.pacoteDoAgv(r.turno.ativo ? [] : r.turnos);
        if (c.janelas.length) { p.janelas = c.janelas; p.turno.ativo = false; }
        else if (p.turno.ativo) p.janelas = [{ inicio: p.turno.inicio, fim: p.turno.fim, dias: p.turno.dias }];
        if (c.pausas.length) p.pausas = c.pausas;
        if (c.paradas.length) p.paradas = c.paradas;
    }
    p.rev = hashTexto(JSON.stringify(p)).slice(0, 10);
    return p;
}

function podeMexerNaRotina() {
    return !window.Nuvem || Nuvem.pode("operar");
}

// Rotina do site diferente da do AGV: manda de novo. Sem hora no AGV: manda a hora.
function sincronizarRotina(agv, forcar = false) {
    if (!agv?.online || !agv.rotinaStatus || !podeMexerNaRotina()) return;
    if (!agv.rotina) return;   // nunca configurada neste site: não apaga a do AGV
    if (typeof Calendario !== "undefined" && !Calendario.carregado()) return;   // 0.20: espera o calendário chegar
    const p = pacoteRotina(agv);
    const agora = Date.now();
    if (agv.rotinaStatus.rev !== p.rev) {
        if (!forcar && agv.rotinaEnviadaEm && agora - agv.rotinaEnviadaEm < 15000) return;
        agv.rotinaEnviadaEm = agora;
        publicar("comando/rotina", JSON.stringify(Object.assign({ acao: "CONFIGURAR", agora: Math.floor(agora / 1000) }, p)), agv.id);
    } else if (!agv.rotinaStatus.hora && (!agv.horaEnviadaEm || agora - agv.horaEnviadaEm > 60000)) {
        agv.horaEnviadaEm = agora;
        publicar("comando/rotina", JSON.stringify({ acao: "HORA", agora: Math.floor(agora / 1000) }), agv.id, 0);
    }
}

function salvarRotinaAGV(agvId, rotina) {
    const agv = agvs[agvId];
    if (!agv) return;
    agv.rotina = rotina;
    salvarAgvsFrota();
    if (window.Nuvem) Nuvem.salvarRotina(agvId, rotina);
    registrarAcaoSite(agvId, "configuracao", "ROTINA_SALVA", `Berço ${rotina.berco || "—"} · turno ${rotina.turno.ativo ? `${rotina.turno.inicio}–${rotina.turno.fim}` : "sem horário"}`);
    sincronizarRotina(agv, true);
}

function comandoTurno(agvId, acao) {
    const agv = agvs[agvId];
    if (!agv) return;
    if (!agv.online) { ui.aviso(`AGV ${agvId} offline.`, "aviso"); return; }
    if (acao === "FIM_TURNO" && !rotinaDoAGV(agv).berco) {
        ui.aviso(`O AGV ${agvId} não tem berço: escolha um antes de encerrar o turno.`, "aviso");
        return;
    }
    if (publicar("comando/rotina", JSON.stringify({ acao, agora: Math.floor(Date.now() / 1000) }), agvId)) {
        registrarAcaoSite(agvId, "missao", acao === "FIM_TURNO" ? "FIM_TURNO_PEDIDO" : "INICIO_TURNO_PEDIDO", acao === "FIM_TURNO" ? "Fim de turno pelo site" : "Início de turno pelo site");
        ui.aviso(acao === "FIM_TURNO"
            ? (["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO", "INTERROMPIDA"].includes(agv.estadoMissao)
                ? `AGV ${agvId}: finalizando a missão para encerrar o turno.`
                : `AGV ${agvId}: encerrando o turno e indo para o berço.`)
            : `AGV ${agvId}: turno iniciado.`, "sucesso");
    }
}

// 0.20: "1º e 2º turno" (os turnos do calendário que ele trabalha)
function textoTurnosDoAgv(r) {
    const cal = typeof Calendario !== "undefined" ? Calendario.atual().turnos : [];
    const nomes = cal.filter(t => (r.turnos || []).includes(t.id)).map(t => t.nome);
    return nomes.length ? nomes.join(" e ") : "trabalhando";
}

// Linha do cartão do AGV na Frota
function linhaRotinaCard(agv) {
    const st = agv.rotinaStatus;
    const r = rotinaDoAGV(agv);
    if (!agv.online || !st) {
        return r.berco ? `<dt>Berço</dt><dd>${escaparHtml(r.berco)}</dd>` : `<dt>Berço</dt><dd class="suave">sem berço</dd>`;
    }
    const [texto, cor] = ESTADOS_ROTINA[chaveEstadoRotina(st)] || [st.estado, "cinza"];
    const mostrar = st.estado !== "TRABALHANDO" || st.noBerco;
    return `<dt>Turno</dt><dd>${mostrar ? `<span class="pilula ${cor === "roxo" ? "roxo" : cor}">${escaparHtml(st.estado === "TRABALHANDO" ? "No berço" : texto)}</span>` : (r.turno.ativo ? `${escaparHtml(r.turno.inicio)}–${escaparHtml(r.turno.fim)}` : textoTurnosDoAgv(r))}</dd>`;
}

/* ---------------- conflito de berço compartilhado ---------------- */

function minutos(hhmm) {
    const [h, m] = String(hhmm || "").split(":").map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

function dentroDaJanelaMin(t, dia, minuto) {
    const ini = minutos(t.inicio), fim = minutos(t.fim);
    const dias = new Set(t.dias || []);
    if (ini === null || fim === null || ini === fim) return false;
    if (ini < fim) return dias.has(dia) && minuto >= ini && minuto < fim;
    return (dias.has(dia) && minuto >= ini) || (dias.has((dia + 6) % 7) && minuto < fim);
}

// O AGV está fora do turno nesse dia/minuto? null = sem horário (não dá para saber)
// 0.20: os turnos do calendário que ele trabalha e os intervalos em que a frota vai para o berço
function foraDoTurno(rotina, dia, minuto) {
    const p = typeof Calendario !== "undefined" ? Calendario.pacoteDoAgv(rotina.turno.ativo ? [] : (rotina.turnos || [])) : { janelas: [], pausas: [] };
    const janelas = p.janelas.length ? p.janelas : (rotina.turno.ativo ? [rotina.turno] : null);
    if (!janelas && !p.pausas.length) return null;
    const trabalha = janelas ? janelas.some(j => dentroDaJanelaMin(j, dia, minuto)) : true;
    return !trabalha || p.pausas.some(j => dentroDaJanelaMin(j, dia, minuto));
}

// Dois AGVs do mesmo berço fora do turno ao mesmo tempo: um deles vai esperar num ponto de espera.
function conflitoBerco(a, b) {
    const ra = rotinaDoAGV(a), rb = rotinaDoAGV(b);
    for (let dia = 0; dia < 7; dia++) {
        for (let m = 0; m < 1440; m += 15) {
            const fa = foraDoTurno(ra, dia, m), fb = foraDoTurno(rb, dia, m);
            if (fa === null || fb === null) return { semHorario: true };
            if (fa && fb) {
                let fim = m;
                while (fim < 1440 && foraDoTurno(ra, dia, fim) && foraDoTurno(rb, dia, fim)) fim += 15;
                const hh = x => `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
                return { dia, inicio: hh(m), fim: hh(Math.min(fim, 1439)) };
            }
        }
    }
    return null;
}

/* ---------------- tela ---------------- */

let mapaRotina = null;
const rascunhosRotina = {};   // agvId -> rotina em edição (antes de salvar)
let rotinaAberta = null;      // 0.38: AGV com o cartão aberto no painel

// 0.38: o dia de hoje numa faixa (fábrica e cada Atta): turnos, intervalos, paradas, agora
function htmlDiaFabrica(lista) {
    if (typeof Calendario === "undefined") return "";
    const c = Calendario.atual();
    const agora = Date.now();
    const l = Calendario.local(agora);
    const hoje = l.dia;
    const pct = m => Math.max(0, Math.min(100, m / 1440 * 100));
    const faixa = (ini, fim, cls, estilo = "", titulo = "") => {
        if (ini == null || fim == null) return "";
        const partes = fim > ini ? [[ini, fim]] : [[ini, 1440], [0, fim]];
        return partes.map(([a, b]) => `<i class="${cls}" style="left:${pct(a)}%;width:${pct(b) - pct(a)}%;${estilo}" title="${escaparHtml(titulo)}"></i>`).join("");
    };
    const vale = t => !(t.dias || []).length || t.dias.includes(hoje);
    const turnos = c.turnos.map((t, k) => vale(t) ? faixa(minutos(t.inicio), minutos(t.fim), "tb-f-turno", `--cor:${Calendario.CORES_TURNO[k % Calendario.CORES_TURNO.length]}`, `${t.nome} ${t.inicio}–${t.fim}`) : "").join("");
    const intervalos = c.intervalos.filter(vale).map(t => faixa(minutos(t.inicio), minutos(t.fim), "tb-f-pausa", "", `${t.nome} ${t.inicio}–${t.fim}${t.postos.length ? " (só alguns postos)" : ""}`)).join("");
    const iniDia = agora - l.min * 60000 - (l.seg || 0) * 1000;
    const paradas = c.paradas.map(p => {
        const de = Calendario.msLocal(p.de), ate = Calendario.msLocal(p.ate);
        if (!(ate > iniDia && de < iniDia + 86400000)) return "";
        return faixa(Math.max(0, (de - iniDia) / 60000), Math.min(1440, (ate - iniDia) / 60000), "tb-f-parada", "", `${p.nome}`);
    }).join("");
    const linhaAgora = `<i class="tb-f-agora" style="left:${pct(l.min)}%"></i>`;
    const linhas = lista.map(agv => {
        const r = rotinaDoAGV(agv);
        const p = Calendario.pacoteDoAgv(r.turno.ativo ? [] : r.turnos);
        const janelas = p.janelas.length ? p.janelas : (r.turno.ativo ? [r.turno] : null);
        const trab = janelas ? janelas.filter(vale).map(j => faixa(minutos(j.inicio), minutos(j.fim), "tb-f-trabalha")).join("") : faixa(0, 1440, "tb-f-trabalha");
        const pausas = p.pausas.filter(vale).map(j => faixa(minutos(j.inicio), minutos(j.fim), "tb-f-pausa")).join("");
        return `<div class="tb-linha"><span class="tb-rot"><b>${escaparHtml(agv.id)}</b><small>${escaparHtml(r.berco ? "berço " + r.berco : "sem berço")}</small></span><div class="tb-pista">${trab}${pausas}${paradas}${linhaAgora}</div></div>`;
    }).join("");
    const horas = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24].map(h => `<span style="left:${pct(h * 60)}%">${String(h).padStart(2, "0")}</span>`).join("");
    return `<div class="tb-linha tb-cabeca"><span></span><div class="tb-horas">${horas}</div></div>
        <div class="tb-linha tb-fabrica"><span class="tb-rot"><b>Fábrica</b><small>${c.turnos.length ? `${c.turnos.length} turno${c.turnos.length === 1 ? "" : "s"}` : "sem turnos"}</small></span><div class="tb-pista">${turnos || faixa(0, 1440, "tb-f-livre")}${intervalos}${paradas}${linhaAgora}</div></div>
        ${linhas}
        <div class="tb-legenda"><span><i class="tb-f-turno" style="--cor:${Calendario.CORES_TURNO[0]}"></i>turno</span><span><i class="tb-f-trabalha"></i>Atta trabalha</span><span><i class="tb-f-pausa"></i>intervalo</span><span><i class="tb-f-parada"></i>parada planejada</span><span><i class="tb-f-agora-l"></i>agora</span></div>`;
}

function estadoRotinaHtml(agv) {
    if (!agv.online) return `<span class="pilula">offline</span>`;
    const st = agv.rotinaStatus;
    if (!st) return `<span class="pilula cinza" title="Firmware antigo (sem rotina) ou ainda sem resposta">sem rotina no AGV</span>`;
    const [texto, cor] = ESTADOS_ROTINA[chaveEstadoRotina(st)] || [st.estado, "cinza"];
    const sincronizado = agv.rotina ? st.rev === pacoteRotina(agv).rev : true;
    return `<span class="pilula ${cor}">${escaparHtml(texto)}</span>` +
        (st.hora ? ` <span class="suave mono" title="Hora no relógio do AGV">${escaparHtml(st.hora)}</span>` : ` <span class="pilula ambar" title="O AGV ainda não acertou o relógio (NTP); o site manda a hora">sem relógio</span>`) +
        (sincronizado ? "" : ` <span class="pilula ambar">enviando…</span>`);
}

function htmlCartaoRotina(agv, bercos) {
    const r = rascunhosRotina[agv.id] || rotinaDoAGV(agv);
    const st = agv.rotinaStatus;
    const alterado = Boolean(rascunhosRotina[agv.id]);
    const pode = podeMexerNaRotina();
    const fimDeTurno = st?.fimDeTurno;
    const opcoes = [["", "— sem berço —"]].concat(bercos.map(b => [b.id, `${b.id}${b.nome ? " · " + b.nome : ""}`]));
    const bercoInexistente = r.berco && !bercos.some(b => b.id === r.berco);
    const turnosCal = typeof Calendario !== "undefined" ? Calendario.atual().turnos : [];
    return `
            <div class="rotina-campos">
                <label class="campo"><span>Berço</span>
                    <select data-rotina="berco" ${pode ? "" : "disabled"}>${opcoes.map(([v, t]) => `<option value="${escaparHtml(v)}" ${v === r.berco ? "selected" : ""}>${escaparHtml(t)}</option>`).join("")}${bercoInexistente ? `<option value="${escaparHtml(r.berco)}" selected>${escaparHtml(r.berco)} (não existe na planta)</option>` : ""}</select>
                </label>
                ${turnosCal.length ? `<div class="campo rotina-turnos-campo"><span>Trabalha nos turnos</span>
                    <div class="rotina-turnos" role="group" aria-label="Turnos do calendário">${turnosCal.map((t, k) =>
                        `<button type="button" class="rotina-turno ${r.turnos.includes(t.id) ? "ativo" : ""}" data-rotina-turno-cal="${escaparHtml(t.id)}" aria-pressed="${r.turnos.includes(t.id)}" ${pode ? "" : "disabled"} style="--cor:${Calendario.CORES_TURNO[k % Calendario.CORES_TURNO.length]}">${escaparHtml(t.nome)} <small>${escaparHtml(t.inicio)}–${escaparHtml(t.fim)}</small></button>`).join("")}</div>
                    ${!r.turnos.length && !r.turno.ativo ? `<small class="suave">Nenhum marcado: trabalha o tempo todo (menos nos intervalos em que a frota vai para o berço).</small>` : ""}</div>` : ""}
                <${turnosCal.length ? `details class="rotina-proprio"${r.turno.ativo ? " open" : ""}><summary>Horário próprio (caso especial)</summary` : "div class=\"rotina-proprio\""}>
                <label class="campo rotina-check"><input type="checkbox" data-rotina="ativo" ${r.turno.ativo ? "checked" : ""} ${pode ? "" : "disabled"}><span>${turnosCal.length ? "Usar um horário só deste AGV" : "Turno por horário"}</span></label>
                <label class="campo"><span>Início</span><input type="time" data-rotina="inicio" value="${escaparHtml(r.turno.inicio)}" ${pode && r.turno.ativo ? "" : "disabled"}></label>
                <label class="campo"><span>Fim</span><input type="time" data-rotina="fim" value="${escaparHtml(r.turno.fim)}" ${pode && r.turno.ativo ? "" : "disabled"}></label>
                <div class="campo rotina-dias-campo"><span>Dias</span>
                    <div class="rotina-dias" role="group" aria-label="Dias do turno">${DIAS_SEMANA.map(([letra, nome], i) =>
                        `<button type="button" class="rotina-dia ${r.turno.dias.includes(i) ? "ativo" : ""}" data-rotina-dia="${i}" title="${nome}" aria-pressed="${r.turno.dias.includes(i)}" ${pode && r.turno.ativo ? "" : "disabled"}>${letra}</button>`).join("")}</div>
                </div>
                ${turnosCal.length ? `<small class="suave">Com horário próprio, os turnos marcados acima não valem para este AGV.</small></details>` : "</div>"}
                <label class="campo"><span>Parado sem missão, volta ao berço em</span>
                    <span class="rotina-unidade"><input type="number" min="0" max="3600" step="10" data-rotina="voltarApos" value="${Number(r.voltarApos) || 0}" ${pode ? "" : "disabled"}><em>s</em></span>
                </label>
            </div>
            ${!r.berco ? `<p class="rotina-aviso">Sem berço: no fim do turno o AGV fica onde estiver. Escolha um (pode ser o mesmo de um AGV de outro turno).</p>` : ""}
            ${r.turno.ativo && r.turno.inicio === r.turno.fim ? `<div class="missao-dica ambar">Início e fim iguais: o turno nunca começa.</div>` : ""}
            <div class="rotina-acoes">
                <button type="button" class="btn btn-primario" data-rotina-salvar ${alterado && pode ? "" : "disabled"}>${alterado ? "Salvar rotina" : "Salva"}</button>
                ${alterado ? `<button type="button" class="btn" data-rotina-descartar>Descartar</button>` : ""}
                <span class="rotina-acoes-espaco"></span>
                ${fimDeTurno
                    ? `<button type="button" class="btn" data-rotina-turno="INICIAR_TURNO" ${pode && agv.online ? "" : "disabled"}>Iniciar turno</button>`
                    : `<button type="button" class="btn btn-roxo" data-rotina-turno="FIM_TURNO" ${pode && agv.online && st ? "" : "disabled"}>Encerrar turno</button>`}
            </div>`;
}

function renderizarRotina(abrindo = false) {
    if (typeof Calendario !== "undefined") Calendario.renderizar(abrindo);
    const caixa = document.getElementById("rotinaAgvs");
    const caixaBercos = document.getElementById("rotinaBercos");
    if (!caixa || !caixaBercos) return;
    // não redesenha por cima de um campo em uso
    const painelEl = document.getElementById("rotinaPainel");
    if (!abrindo && painelEl && painelEl.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
    const bercos = bercosDaPlanta();
    const lista = Object.values(agvs).sort((a, b) => String(a.id).localeCompare(String(b.id), "pt-BR", { numeric: true }));
    // 0.38: uma linha por AGV (turnos, berço, estado); "Editar" abre o cartão no painel ao lado
    const cal = typeof Calendario !== "undefined" ? Calendario.atual().turnos : [];
    const htmlLinhas = lista.length ? `<table class="tb-tabela"><thead><tr><th>Atta</th><th>Trabalha</th><th>Berço</th><th>Agora</th><th></th></tr></thead><tbody>${lista.map(agv => {
        const r = rascunhosRotina[agv.id] || rotinaDoAGV(agv);
        const st = agv.rotinaStatus, pode = podeMexerNaRotina();
        const turnos = r.turno.ativo ? `<span class="pilula">${escaparHtml(r.turno.inicio)}–${escaparHtml(r.turno.fim)} · ${escaparHtml(r.turno.dias.map(d => NOMES_DIAS_CURTOS[d]).join(" "))}</span>`
            : cal.filter(t => r.turnos.includes(t.id)).map(t => `<span class="tb-turno" style="--cor:${Calendario.CORES_TURNO[cal.indexOf(t) % Calendario.CORES_TURNO.length]}">${escaparHtml(t.nome)}</span>`).join("") || `<span class="suave">o tempo todo</span>`;
        const acao = st?.fimDeTurno
            ? `<button type="button" class="btn btn-mini" data-rotina-turno="INICIAR_TURNO" ${pode && agv.online ? "" : "disabled"}>Iniciar turno</button>`
            : `<button type="button" class="btn btn-mini" data-rotina-turno="FIM_TURNO" ${pode && agv.online && st ? "" : "disabled"}>Encerrar turno</button>`;
        return `<tr data-rotina-agv="${escaparHtml(agv.id)}" class="${rotinaAberta === String(agv.id) ? "aberta" : ""} ${rascunhosRotina[agv.id] ? "alterada" : ""}">
            <td><b>${escaparHtml(agv.id)}</b> <span class="suave">${escaparHtml(agv.nome || "")}</span>${agv.virtual ? ` <span class="tag-virtual">VIRTUAL</span>` : ""}<br><small class="suave">${Number(r.voltarApos) ? `parado, volta ao berço em ${Number(r.voltarApos)} s` : "parado, não volta sozinho"}</small></td>
            <td><div class="tb-turnos">${turnos}</div></td>
            <td>${r.berco ? `<span class="tb-berco">${escaparHtml(r.berco)}</span>` : `<span class="pilula ambar">sem berço</span>`}</td>
            <td>${estadoRotinaHtml(agv)}</td>
            <td class="tb-acoes"><button type="button" class="btn btn-mini" data-rotina-editar>${rascunhosRotina[agv.id] ? "Editar · não salvo" : "Editar"}</button>${acao}</td>
        </tr>`;
    }).join("")}</tbody></table>` : `<p class="suave rotina-vazio">Nenhum AGV cadastrado.</p>`;
    if (caixa.dataset.html !== htmlLinhas) { caixa.dataset.html = htmlLinhas; caixa.innerHTML = htmlLinhas; }
    const painel = document.getElementById("rotinaPainel");
    const aberto = rotinaAberta ? lista.find(a => String(a.id) === rotinaAberta) : null;
    if (painel) {
        if (!aberto) { painel.innerHTML = ""; painel.hidden = true; }
        else {
            painel.hidden = false;
            if (painel.dataset.agv !== String(aberto.id) || !painel.firstElementChild) {
                painel.dataset.agv = String(aberto.id);
                painel.innerHTML = `<aside class="pg-painel tb-painel" data-rotina-agv="${escaparHtml(aberto.id)}" role="dialog" aria-labelledby="tbPainelTit">
                    <div class="pg-painel-topo"><div><span class="suave">Turno e berço</span><h2 id="tbPainelTit">${escaparHtml(aberto.id)} <span class="suave">${escaparHtml(aberto.nome || "")}</span></h2></div>
                        <button type="button" class="btn btn-icone" data-rotina-fechar aria-label="Fechar">${ui.icone("x")}</button></div>
                    <div class="rotina-agv-estado"></div><div class="rotina-agv-corpo"></div></aside>`;
            }
            const estado = painel.querySelector(".rotina-agv-estado"), corpo = painel.querySelector(".rotina-agv-corpo");
            const htmlEstado = estadoRotinaHtml(aberto), htmlCorpo = htmlCartaoRotina(aberto, bercos);
            if (estado.innerHTML !== htmlEstado) estado.innerHTML = htmlEstado;
            if (corpo.dataset.html !== htmlCorpo) { corpo.dataset.html = htmlCorpo; corpo.innerHTML = htmlCorpo; }
        }
    }
    const dia = document.getElementById("rotinaDia");
    if (dia) { const h = htmlDiaFabrica(lista); if (dia.dataset.html !== h) { dia.dataset.html = h; dia.innerHTML = h; } }
    const det = document.getElementById("calDetalhes");
    if (det && abrindo && typeof Calendario !== "undefined" && !det.dataset.mexeu) det.open = !Calendario.atual().turnos.length;

    // berços: de quem é cada um, quem está nele, conflitos
    const linhas = bercos.map(b => {
        const donos = lista.filter(a => rotinaDoAGV(a).berco === b.id);
        const ocupante = lista.find(a => a.online && a.posicaoConhecida && a.pontoAtual === b.id);
        let aviso = "";
        for (let i = 0; i < donos.length && !aviso; i++) {
            for (let k = i + 1; k < donos.length && !aviso; k++) {
                const c = conflitoBerco(donos[i], donos[k]);
                if (c?.semHorario) aviso = `${donos[i].id} e ${donos[k].id} dividem o berço; com algum deles sem horário, os dois podem precisar dele ao mesmo tempo (o segundo espera num ponto de espera).`;
                else if (c) aviso = `${donos[i].id} e ${donos[k].id} ficam fora do turno ao mesmo tempo (${NOMES_DIAS_CURTOS[c.dia]} ${c.inicio}–${c.fim}): um deles vai esperar num ponto de espera.`;
            }
        }
        const semTag = !b.rfid ? `<div class="suave">Sem tag RFID: o AGV não se reconhece no berço ao ligar.</div>` : "";
        return `<div class="rotina-berco">
            <div class="rotina-berco-topo"><span class="rotina-icone-berco" aria-hidden="true"></span><strong>${escaparHtml(b.id)}</strong> <span class="suave">${escaparHtml(b.nome || "")}</span>
                <span class="rotina-berco-ocupado">${ocupante ? `<span class="pilula roxo">${escaparHtml(ocupante.id)} está nele</span>` : `<span class="pilula">livre</span>`}</span></div>
            <div>${donos.length ? `Casa de ${donos.map(a => `<strong>${escaparHtml(a.id)}</strong>`).join(", ")}` : `<span class="suave">Nenhum AGV usa este berço.</span>`}</div>
            ${semTag}
            ${aviso ? `<div class="missao-dica ambar">${escaparHtml(aviso)}</div>` : ""}
        </div>`;
    }).join("");
    const semBerco = lista.filter(a => !rotinaDoAGV(a).berco).map(a => a.id);
    const htmlBercos = (bercos.length ? linhas : `<p class="suave rotina-vazio">A planta publicada não tem berços. Crie em Planta › ferramenta Berço (num ramal, fora do caminho) e publique.</p>`) +
        (semBerco.length && bercos.length ? `<p class="suave rotina-vazio">Sem berço: ${semBerco.map(escaparHtml).join(", ")}.</p>` : "");
    if (caixaBercos.innerHTML !== htmlBercos) caixaBercos.innerHTML = htmlBercos;

    // mapa com os berços em destaque
    const container = document.getElementById("mapaRotina");
    if (container) {
        if (!mapaRotina) {
            mapaRotina = MapaSVG.criar(container, { rota: false, rastro: false, outros: false, mostrarTags: false, nome: "rotina" });
            mapaRotina.sobreposicao = desenharDonosBercos;
        }
        const planta = plantaPublicada();
        if (mapaRotina.planta !== planta || abrindo) {
            mapaRotina.ajustado = false;
            mapaRotina.definirPlanta(planta);
        } else {
            mapaRotina.desenhar();
        }
    }
}

// Rótulo "casa de V1, V2" embaixo de cada berço
function desenharDonosBercos(mapa, grupo, { Y, px, tema }) {
    const t = tema || MapaSVG.tema();
    bercosDaPlanta().forEach(b => {
        const donos = Object.values(agvs).filter(a => rotinaDoAGV(a).berco === b.id).map(a => a.id);
        const texto = donos.length ? `casa de ${donos.join(", ")}` : "sem AGV";
        const el = MapaSVG.el("text", {
            x: b.x, y: Y(b.y) + px(26), "text-anchor": "middle", "font-size": px(11), "font-weight": 600,
            fill: donos.length ? (t.purple || t.accent) : t.muted, "paint-order": "stroke", stroke: t.papel || "#fff",
            "stroke-width": px(3), "stroke-linejoin": "round", "pointer-events": "none"
        }, grupo);
        el.textContent = texto;
    });
}

/* ---------------- edição ---------------- */

function cartaoDe(elemento) {
    const cartao = elemento.closest("[data-rotina-agv]");
    return cartao ? cartao.dataset.rotinaAgv : null;
}
document.getElementById("calDetalhes")?.addEventListener("toggle", e => { e.target.dataset.mexeu = "1"; });

function editarRascunho(agvId, mudar) {
    const agv = agvs[agvId];
    if (!agv) return;
    const r = JSON.parse(JSON.stringify(rascunhosRotina[agvId] || rotinaDoAGV(agv)));
    mudar(r);
    r.turno.dias = [...new Set(r.turno.dias)].sort();
    r.turnos = [...new Set(r.turnos || [])].sort();
    if (JSON.stringify(r) === JSON.stringify(rotinaDoAGV(agv))) delete rascunhosRotina[agvId];
    else rascunhosRotina[agvId] = r;
}

document.getElementById("rotina")?.addEventListener("change", evento => {
    const alvo = evento.target;
    const campo = alvo.dataset.rotina;
    const id = cartaoDe(alvo);
    if (!campo || !id) return;
    editarRascunho(id, r => {
        if (campo === "berco") r.berco = alvo.value;
        if (campo === "ativo") r.turno.ativo = alvo.checked;
        if (campo === "inicio" && alvo.value) r.turno.inicio = alvo.value;
        if (campo === "fim" && alvo.value) r.turno.fim = alvo.value;
        if (campo === "voltarApos") r.voltarApos = Math.max(0, Math.min(3600, Math.round(Number(alvo.value) || 0)));
    });
    alvo.blur();
    renderizarRotina(true);
});

document.addEventListener("keydown", e => { if (e.key === "Escape" && rotinaAberta && document.getElementById("rotina")?.classList.contains("ativa") && !document.querySelector(".modal-overlay.ativo")) { rotinaAberta = null; renderizarRotina(true); } });
document.getElementById("rotina")?.addEventListener("click", async evento => {
    const alvo = evento.target.closest("button");
    if (!alvo) return;
    const id = cartaoDe(alvo);
    if (!id) return;
    if (alvo.dataset.rotinaEditar !== undefined) { rotinaAberta = rotinaAberta === id ? null : id; renderizarRotina(true); return; }
    if (alvo.dataset.rotinaFechar !== undefined) { rotinaAberta = null; renderizarRotina(true); return; }
    if (alvo.dataset.rotinaTurnoCal !== undefined) {
        const t = alvo.dataset.rotinaTurnoCal;
        editarRascunho(id, r => { r.turnos = r.turnos.includes(t) ? r.turnos.filter(x => x !== t) : r.turnos.concat([t]); });
        renderizarRotina(true);
    } else if (alvo.dataset.rotinaDia !== undefined) {
        const dia = Number(alvo.dataset.rotinaDia);
        editarRascunho(id, r => { r.turno.dias = r.turno.dias.includes(dia) ? r.turno.dias.filter(d => d !== dia) : r.turno.dias.concat([dia]); });
        renderizarRotina(true);
    } else if (alvo.dataset.rotinaSalvar !== undefined) {
        const r = rascunhosRotina[id];
        if (!r) return;
        if (r.turno.ativo && !r.turno.dias.length) { ui.aviso("Marque pelo menos um dia do turno.", "aviso"); return; }
        if (typeof Calendario !== "undefined") r.turnos = r.turnos.filter(t => Calendario.atual().turnos.some(x => x.id === t));
        delete rascunhosRotina[id];
        salvarRotinaAGV(id, r);
        ui.aviso(agvs[id].online ? `Rotina do AGV ${id} salva e enviada.` : `Rotina do AGV ${id} salva. Vai para o AGV quando ele conectar (com o site aberto).`, "sucesso");
        renderizarRotina(true);
    } else if (alvo.dataset.rotinaDescartar !== undefined) {
        delete rascunhosRotina[id];
        renderizarRotina(true);
    } else if (alvo.dataset.rotinaTurno) {
        const acao = alvo.dataset.rotinaTurno;
        if (acao === "FIM_TURNO" && !(await ui.confirmar({
            titulo: `Encerrar o turno do AGV ${id}?`,
            texto: "Se estiver em missão, ele termina a missão atual. Depois vai para o berço. O resto da fila fica guardado para o próximo turno.",
            confirmar: "Encerrar turno"
        }))) return;
        comandoTurno(id, acao);
    }
});

// 0.20: os horários que já estavam nos AGVs viram turnos do calendário (uma vez)
if (typeof Calendario !== "undefined" && Calendario.carregado()) Calendario.migrarSeVazio();
