/* ============================================================
   INDICADORES — o que a frota fez, e o registro que alimenta
   ============================================================
   Registro: a aba que despacha (a líder) grava quando o estado de um
   AGV muda e os eventos que os AGVs publicam (registrar_frota, em
   lotes a cada 10 s). Sem nuvem, guarda neste navegador.

   Tela Indicadores (abas): Resumo, Entregas, Frota, Paradas (mapa de
   calor), Tráfego, Ganhos e Manutenção, para hoje, 7 ou 30 dias.
   "Relatório do piloto" abre a versão para imprimir ou salvar em PDF.
   Na demonstração os números são de exemplo, gerados a partir da planta
   e das missões de exemplo, e a tela diz isso em destaque.
*/
const Registro = (function () {
    "use strict";

    // Eventos que não valem guardar (dezenas por missão, nada a medir)
    const IGNORAR = /^(CHECKPOINT|TRECHO_CONCLUIDO|ETAPA_INICIADA|ETAPA_CONCLUIDA|MANOBRA_INICIADA|GIRO_CHEGADA|TROCA_LATERAL|RFID_ESPERADO|TESTE_LEDS|CONFIRMACAO_RECEBIDA|FILA_ADICIONADA|MISSAO_CARREGADA)$/;
    const ultimo = {};            // agvId -> estado gravado
    let lote = { estados: [], eventos: [], trajetos: [] };
    const ultimoPonto = {};   // 0.37: o caminho (cada ponto) para o replay
    let eraLider = false, ultimoEnvio = 0, enviando = false;
    const naNuvem = () => Boolean(window.Nuvem && Nuvem.emNuvem());
    const souLider = () => typeof Despacho !== "undefined" && Despacho.lider().eu;
    // AGV que nunca conectou (cadastrado e ainda sem firmware) não entra no registro
    const registravel = agv => agv && !(naNuvem() && agv.virtual) && Boolean(agv.ultimoHeartbeat || agv.online);

    // missao | pronto | atencao | falha | emergencia | offline | desligado | manutencao | fora_turno
    function estadoDe(agv) {
        if (typeof Manutencao !== "undefined" && Manutencao.ativa(agv)) return "manutencao";
        const chave = typeof categoriaEstadoAGV === "function" ? categoriaEstadoAGV(agv).chave : "offline";
        const st = agv.rotinaStatus;
        const foraTurno = st && (st.fimDeTurno || (st.estado && /^ENCERRADO|SEM_BERCO/.test(st.estado)));
        if (foraTurno && ["pronto", "desligado", "offline"].includes(chave)) return "fora_turno";
        return chave === "manutencao" ? "manutencao" : chave;
    }

    function tique() {
        const lider = souLider();
        if (!lider) { eraLider = false; return; }
        const agora = new Date().toISOString();
        Object.values(typeof agvs === "object" ? agvs : {}).filter(registravel).forEach(agv => {
            const e = estadoDe(agv);
            const ponto = agv.posicaoConhecida ? String(agv.pontoAtual || "") : "";
            if (!eraLider || ultimo[agv.id] !== e) {
                ultimo[agv.id] = e;
                lote.estados.push({ agv: agv.id, em: agora, estado: e, ponto, missao: String(agv.missaoAtual || "") });
            }
            if (ponto && ultimoPonto[agv.id] !== ponto) { ultimoPonto[agv.id] = ponto; lote.trajetos.push({ agv: agv.id, em: agora, ponto }); }
        });
        eraLider = true;
        if (lote.estados.length + lote.eventos.length >= 60 || lote.trajetos.length >= 400 || Date.now() - ultimoEnvio > 10000) enviar();
    }

    function evento(agvId, dados, categoria) {
        if (!souLider()) return;
        const agv = typeof agvs === "object" ? agvs[agvId] : null;
        if (!registravel(agv)) return;
        const nome = dados && typeof dados === "object" ? String(dados.evento || dados.tipo || "") : String(dados || "").slice(0, 40);
        if (!nome || IGNORAR.test(nome)) return;
        lote.eventos.push({
            agv: agvId, em: new Date().toISOString(), categoria: String(categoria || ""), evento: nome,
            mensagem: dados && typeof dados === "object" ? String(dados.mensagem || "").slice(0, 200) : "",
            ponto: agv.posicaoConhecida ? String(agv.pontoAtual || "") : ""
        });
        if (lote.eventos.length > 300) lote.eventos.splice(0, lote.eventos.length - 300);
    }

    async function enviar() {
        if (enviando || (!lote.estados.length && !lote.eventos.length && !lote.trajetos.length)) { ultimoEnvio = Date.now(); return; }
        enviando = true;
        const agora = lote;
        lote = { estados: [], eventos: [], trajetos: [] };
        try {
            if (naNuvem()) {
                const { error } = await Nuvem.cliente().rpc("registrar_frota", { p_empresa: Nuvem.empresa().id, p_sessao: Despacho.sessao, p_lote: agora });
                if (error) throw error;
            } else {
                gravarLocal(agora);
            }
        } catch (erro) {
            // devolve para tentar de novo (sem passar do limite)
            lote.estados = agora.estados.concat(lote.estados).slice(-300);
            lote.eventos = agora.eventos.concat(lote.eventos).slice(-300);
            lote.trajetos = agora.trajetos.concat(lote.trajetos).slice(-1200);
            console.warn("Registro da frota:", erro?.message || erro);
        } finally {
            enviando = false;
            ultimoEnvio = Date.now();
        }
    }

    function lerLocal() {
        try { const d = JSON.parse(localStorage.getItem("historicoFrota") || "{}"); return { estados: d.estados || [], eventos: d.eventos || [], trajetos: d.trajetos || [] }; }
        catch (e) { return { estados: [], eventos: [], trajetos: [] }; }
    }
    function gravarLocal(novo) {
        const d = lerLocal();
        const limite = Date.now() - 30 * 86400000;
        d.estados = d.estados.concat(novo.estados).filter(x => Date.parse(x.em) > limite).slice(-6000);
        d.eventos = d.eventos.concat(novo.eventos).filter(x => Date.parse(x.em) > limite).slice(-4000);
        d.trajetos = d.trajetos.concat(novo.trajetos || []).filter(x => Date.parse(x.em) > Date.now() - 7 * 86400000).slice(-8000);   // 0.37: 7 dias no navegador
        try { localStorage.setItem("historicoFrota", JSON.stringify(d)); } catch (e) { /* sem espaço */ }
    }

    setInterval(tique, 3000);
    addEventListener("pagehide", () => { if (!naNuvem() && (lote.estados.length || lote.eventos.length || lote.trajetos.length)) gravarLocal(lote); });

    return { evento, estadoDe, enviar, lerLocal, tique };
})();


const Indicadores = (function () {
    "use strict";

    const ABAS = [["resumo", "Resumo"], ["entregas", "Entregas"], ["frota", "Frota"], ["paradas", "Paradas"],
                  ["trafego", "Tráfego"], ["ganhos", "Ganhos"], ["manutencao", "Manutenção"], ["ocorrencias", "Alarmes e ações"], ["abastecimento", "Abastecimento"]];
    // 0.39: o papel Almoxarifado vê só a aba Abastecimento; sem posto Reposição, a aba não aparece
    const soAlmox = () => Boolean(window.Nuvem && Nuvem.emNuvem() && Nuvem.papel() === "almoxarifado");
    const temAbastecimento = () => soAlmox() || (typeof Almox !== "undefined" && (Almox.vagas().length || Almox.viagens().length || (window.Nuvem ? Nuvem.postos() : []).some(p => p.tipo === "reposicao")));
    const abas = () => soAlmox() ? ABAS.filter(a => a[0] === "abastecimento") : ABAS.filter(a => a[0] !== "abastecimento" || temAbastecimento());
    // 0.26: "Turno" = o turno de agora (Turnos e berços › calendário); sem calendário, as últimas 8 h
    const PERIODOS = [["turno", "Turno"], ["turnoAnterior", "Turno anterior"], ["hoje", "Hoje"], ["7", "7 dias"], ["30", "30 dias"], ["mes", "Mês passado"], ["datas", "Datas…"]];
    // 0.37: período escolhido à mão (Datas…), em "aaaa-mm-dd"
    const hojeTxt = (dias = 0) => { const d = new Date(Date.now() + dias * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    let datas = { de: hojeTxt(-7), ate: hojeTxt(0) };
    const ESTADOS = {
        missao: ["Em missão", "var(--accent)"], pronto: ["Pronto, sem missão", "var(--green)"], atencao: ["Atenção (obstáculo, confirmação)", "var(--amber)"],
        falha: ["Falha", "var(--red)"], emergencia: ["Emergência", "#8f1d1d"], offline: ["Sem sinal", "var(--muted)"],
        desligado: ["Desligado", "var(--border)"], manutencao: ["Manutenção (planejada)", "var(--purple)"], fora_turno: ["Fora do turno", "var(--soft)"]
    };
    const PARADAS = /^(EMERGENCIA_ACIONADA|STOP_ACIONADO|BARREIRA_INVADIDA|MISSAO_INTERROMPIDA|MISSAO_ERRO|TAG_NAO_LIDA|FALHA_HARDWARE|FALHA_SENSORES_BARREIRA|FALHA_COMUNICACAO_PAINEL|PONTO_BLOQUEADO|ROTA_INVALIDA|POSICAO_PERDIDA)$/;
    const NOMES_PARADA = {
        EMERGENCIA_ACIONADA: "Emergência", STOP_ACIONADO: "STOP", BARREIRA_INVADIDA: "Obstáculo à frente", MISSAO_INTERROMPIDA: "Missão interrompida",
        MISSAO_ERRO: "Erro na missão", TAG_NAO_LIDA: "Tag RFID não lida", FALHA_HARDWARE: "Falha de hardware", FALHA_SENSORES_BARREIRA: "Falha nos sensores de distância",
        FALHA_COMUNICACAO_PAINEL: "Falha no painel", PONTO_BLOQUEADO: "Ponto bloqueado", ROTA_INVALIDA: "Rota inválida", POSICAO_PERDIDA: "Posição perdida"
    };

    let aba = "resumo", periodo = "7";
    let dados = null, carregando = false, mapaCalor = null, versao = 0;
    const esc = t => (typeof escaparHtml === "function" ? escaparHtml(t) : String(t ?? ""));
    const naNuvem = () => Boolean(window.Nuvem && Nuvem.emNuvem());
    const demo = () => Boolean(window.Nuvem && Nuvem.modo() === "demo");
    const ms = v => (v == null ? null : typeof v === "number" ? v : Date.parse(v));
    const H = 3600000;

    function ganhosConfig() {
        try { return Object.assign({ minutosPorEntrega: 6, custoHora: 35 }, JSON.parse(localStorage.getItem("indicadoresGanhos") || "{}")); }
        catch (e) { return { minutosPorEntrega: 6, custoHora: 35 }; }
    }

    // o turno do calendário que contém "t" (ou null)
    function turnoEm(t) {
        try {
            if (typeof Calendario === "undefined" || !Calendario.atual || !Calendario.turnoAgora) return null;
            const x = Calendario.turnoAgora(Calendario.atual(), t);
            return x && x.inicioMs ? x : null;
        } catch (e) { return null; }
    }
    function intervalo() {
        const ate = Date.now();
        if (periodo === "hoje") { const d = new Date(); d.setHours(0, 0, 0, 0); return { desde: d.getTime(), ate }; }
        if (periodo === "turno") {
            const t = turnoEm(ate);
            return t ? { desde: t.inicioMs, ate, turno: t.nome || "Turno atual" } : { desde: ate - 8 * H, ate, turno: "Últimas 8 h (sem turno no calendário agora)" };
        }
        if (periodo === "turnoAnterior") {
            // anda para trás até achar um turno que não seja o de agora
            const atual = turnoEm(ate);
            let t = atual ? atual.inicioMs - 60000 : ate;
            for (let i = 0; i < 24 * 6; i++, t -= 10 * 60000) {
                const x = turnoEm(t);
                if (x && (!atual || x.inicioMs !== atual.inicioMs)) return { desde: x.inicioMs, ate: Math.min(x.fimMs, ate), turno: x.nome || "Turno anterior" };
            }
            const fim = atual ? atual.inicioMs : ate - 8 * H;
            return { desde: fim - 8 * H, ate: fim, turno: "8 h antes do turno atual (sem turno anterior no calendário)" };
        }
        if (periodo === "mes") {
            const ini = new Date(); ini.setDate(1); ini.setHours(0, 0, 0, 0);
            const fim = ini.getTime(); ini.setMonth(ini.getMonth() - 1);
            return { desde: ini.getTime(), ate: fim, mes: ini.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }) };
        }
        if (periodo === "datas") {
            const de = new Date(datas.de + "T00:00:00"), a = new Date(datas.ate + "T00:00:00");
            const d0 = isNaN(de) ? ate - 7 * 86400000 : de.getTime(), d1 = isNaN(a) ? ate : Math.min(ate, a.getTime() + 86400000);
            return { desde: Math.min(d0, d1 - H), ate: d1 };
        }
        return { desde: ate - Number(periodo) * 86400000, ate };
    }
    // o nome do relatório pelo período
    const tituloRelatorio = () => /^turno/.test(periodo) ? "Relatório do turno" : periodo === "mes" ? "Relatório do mês" : periodo === "hoje" ? "Relatório do dia" : "Relatório do período";

    /* ---------------- dados ---------------- */

    async function buscar() {
        const { desde, ate, turno, mes } = intervalo();
        if (demo()) return Object.assign(exemplo(desde, ate), { desde, ate, turno, mes, exemplo: true, alarmes: [], acoes: [] });
        let estados = [], eventos = [], pedidos = [], pausas = [], alarmes = [], acoes = [];
        if (naNuvem()) {
            const c = Nuvem.cliente(), emp = Nuvem.empresa().id;
            const antes = new Date(desde - 2 * 86400000).toISOString();
            const deIso = new Date(desde).toISOString(), ateIso = new Date(ate).toISOString();
            const [e, v, p, al, ac] = await Promise.all([
                c.from("estados_frota").select("agv, em, estado, ponto, missao").eq("empresa_id", emp).gte("em", antes).lte("em", ateIso).order("em").limit(20000),
                c.from("eventos_frota").select("agv, em, categoria, evento, mensagem, ponto").eq("empresa_id", emp).gte("em", deIso).lte("em", ateIso).order("em").limit(10000),
                c.from("pedidos").select("*").eq("empresa_id", emp)
                    .gte("criado_em", deIso).lte("criado_em", ateIso).order("criado_em").limit(10000),
                // 0.26: alarmes e quem fez o quê
                c.from("alarmes").select("*").eq("empresa_id", emp).gte("inicio", deIso).lte("inicio", ateIso).order("inicio").limit(5000),
                c.from("acoes").select("*").eq("empresa_id", emp).gte("em", deIso).lte("em", ateIso).order("em").limit(10000)
            ]);
            alarmes = (al.data || []).map(x => ({ agv: x.agv, tipo: x.tipo, sev: x.severidade, titulo: x.titulo, inicio: ms(x.inicio), fim: ms(x.fim), recNome: x.reconhecido_nome, recEm: ms(x.reconhecido_em), nota: x.nota || "" }));
            acoes = (ac.data || []).map(x => ({ em: ms(x.em), quem: x.nome, auto: x.automatico, agv: x.agv, codigo: x.acao, texto: x.mensagem }));
            if (e.error && !/does not exist|relation/i.test(e.error.message)) throw e.error;
            estados = e.data || []; eventos = v.data || [];
            const pz = await c.from("programacao_eventos").select("posto, missao, em, tipo, motivo, por_nome, pessoa").eq("empresa_id", emp)
                .in("tipo", ["pausada", "retomada"]).gte("em", new Date(desde - 86400000).toISOString()).order("em").limit(5000);
            pausas = (pz.data || []).map(x => Object.assign({}, x, { em: ms(x.em) }));
            pedidos = (p.data || []).map(x => ({ id: x.id, missao: x.missao, posto: x.posto, agv: x.agv, estado: x.estado, urgente: x.urgente,
                criadoEm: ms(x.criado_em), atribuidoEm: ms(x.atribuido_em), iniciadoEm: ms(x.iniciado_em), concluidoEm: ms(x.concluido_em),
                origem: x.origem || "manual", acabaEm: ms(x.acaba_em), adiantado: Boolean(x.adiantado),
                carga: x.carga || "", referencia: x.referencia || "", criadoPor: x.criado_por_nome || "", motivo: x.motivo || "", externoId: x.externo_id || "",
                parada: Boolean(x.parada), paradaEm: ms(x.parada_em), paradaFim: ms(x.parada_fim) }));
        } else {
            const d = Registro.lerLocal();
            estados = d.estados; eventos = d.eventos.filter(x => ms(x.em) >= desde);
            pedidos = (typeof Despacho !== "undefined" ? Despacho.lista() : []).filter(x => ms(x.criadoEm) >= desde);
            pausas = (typeof Programacao !== "undefined" ? Programacao.eventos() : []).filter(x => ["pausada", "retomada"].includes(x.tipo)).map(x => Object.assign({}, x, { em: ms(x.em) })).sort((a, b) => a.em - b.em);
            estados = estados.filter(x => ms(x.em) <= ate); eventos = eventos.filter(x => ms(x.em) <= ate); pedidos = pedidos.filter(x => ms(x.criadoEm) <= ate);
            alarmes = (typeof Alarmes !== "undefined" ? Alarmes.lista() : []).filter(a => !a.local && a.inicio >= desde && a.inicio <= ate);
            acoes = (typeof Atividade !== "undefined" ? Atividade.itens() : []).filter(x => x.tipo === "acao" && x.em >= desde && x.em <= ate).map(x => ({ em: x.em, quem: x.quem, auto: x.auto, agv: x.agv, codigo: x.codigo, texto: x.texto }));
        }
        const manut = typeof Manutencao !== "undefined" ? Manutencao.historico().concat(Manutencao.lista()) : [];
        return { desde, ate, turno, mes, estados: estados.map(x => Object.assign({}, x, { em: ms(x.em) })), eventos: eventos.map(x => Object.assign({}, x, { em: ms(x.em) })),
                 pedidos, pausas, manutencoes: manut.filter(m => (m.fim || ate) >= desde && m.inicio <= ate), exemplo: false, alarmes, acoes };
    }

    // Intervalos de cada AGV no período: [{agv, estado, ini, fim, ponto}]
    function intervalos(d) {
        const porAgv = {};
        d.estados.forEach(s => (porAgv[s.agv] = porAgv[s.agv] || []).push(s));
        const saida = [];
        Object.entries(porAgv).forEach(([agv, l]) => {
            l.sort((a, b) => a.em - b.em);
            for (let i = 0; i < l.length; i++) {
                const ini = Math.max(d.desde, l[i].em), fim = Math.min(d.ate, i + 1 < l.length ? l[i + 1].em : d.ate);
                if (fim > ini) saida.push({ agv, estado: l[i].estado, ini, fim, ponto: l[i].ponto || "" });
            }
        });
        return saida;
    }

    function calcular(d) {
        const iv = intervalos(d);
        const agvsIds = [...new Set(iv.map(x => x.agv).concat(d.pedidos.map(p => p.agv).filter(Boolean)))].sort((a, b) => String(a).localeCompare(String(b), "pt-BR", { numeric: true }));
        const tempo = {};
        agvsIds.forEach(a => { tempo[a] = Object.fromEntries(Object.keys(ESTADOS).map(k => [k, 0])); });
        iv.forEach(x => { if (tempo[x.agv]) tempo[x.agv][x.estado] = (tempo[x.agv][x.estado] || 0) + (x.fim - x.ini); });
        const soma = k => agvsIds.reduce((s, a) => s + (tempo[a][k] || 0), 0);
        const util = t => {
            const base = Object.values(t).reduce((s, v) => s + v, 0) - t.fora_turno - t.manutencao - t.desligado;
            return base > 0 ? t.missao / base : null;
        };
        const disp = t => {
            const base = Object.values(t).reduce((s, v) => s + v, 0) - t.fora_turno - t.manutencao - t.desligado;
            return base > 0 ? (base - t.falha - t.emergencia - t.offline) / base : null;
        };
        const total = Object.fromEntries(Object.keys(ESTADOS).map(k => [k, soma(k)]));

        const conc = d.pedidos.filter(p => p.estado === "concluido" && p.concluidoEm);
        const atendimento = conc.map(p => (p.concluidoEm - p.criadoEm) / 1000).filter(v => v >= 0);
        const espera = d.pedidos.filter(p => p.atribuidoEm).map(p => (p.atribuidoEm - p.criadoEm) / 1000).filter(v => v >= 0);
        const media = l => (l.length ? l.reduce((s, v) => s + v, 0) / l.length : null);
        const p90 = l => { if (!l.length) return null; const o = l.slice().sort((a, b) => a - b); return o[Math.min(o.length - 1, Math.floor(o.length * 0.9))]; };

        const paradas = d.eventos.filter(e => PARADAS.test(e.evento));
        const porPonto = {};
        iv.filter(x => ["atencao", "falha", "emergencia"].includes(x.estado) && x.ponto).forEach(x => {
            const p = porPonto[x.ponto] || (porPonto[x.ponto] = { ponto: x.ponto, tempo: 0, vezes: 0, causas: {} });
            p.tempo += x.fim - x.ini; p.vezes++;
        });
        paradas.filter(e => e.ponto).forEach(e => {
            const p = porPonto[e.ponto] || (porPonto[e.ponto] = { ponto: e.ponto, tempo: 0, vezes: 0, causas: {} });
            p.causas[e.evento] = (p.causas[e.evento] || 0) + 1;
        });
        const causas = {};
        paradas.forEach(e => { causas[e.evento] = (causas[e.evento] || 0) + 1; });

        // tráfego: AGUARDANDO até LIBERADO do mesmo AGV
        const esperas = [];
        const abertas = {};
        d.eventos.filter(e => /^TRAFEGO_(AGUARDANDO|LIBERADO)$/.test(e.evento)).forEach(e => {
            if (e.evento === "TRAFEGO_AGUARDANDO") { if (!abertas[e.agv]) abertas[e.agv] = e; }
            else if (abertas[e.agv]) {
                const a = abertas[e.agv];
                const zona = (String(a.mensagem).match(/zona[s]?\s+([A-Za-z0-9_, -]+)/i) || [])[1] || a.ponto || "?";
                esperas.push({ agv: e.agv, ini: a.em, s: (e.em - a.em) / 1000, zona: zona.trim(), ponto: a.ponto });
                delete abertas[e.agv];
            }
        });
        const porZona = {};
        esperas.forEach(x => { const z = porZona[x.zona] || (porZona[x.zona] = { zona: x.zona, vezes: 0, s: 0 }); z.vezes++; z.s += x.s; });

        const g = ganhosConfig();
        const manut = d.manutencoes.map(m => ({ ...m, dur: Math.max(0, Math.min(d.ate, m.fim || d.ate) - Math.max(d.desde, m.inicio)) }));
        const falhasN = d.eventos.filter(e => /^(MISSAO_ERRO|FALHA_HARDWARE|FALHA_SENSORES_BARREIRA|FALHA_COMUNICACAO_PAINEL|EMERGENCIA_ACIONADA)$/.test(e.evento)).length;
        const tempoOperando = total.missao + total.pronto + total.atencao;
        const reparos = iv.filter(x => x.estado === "falha" || x.estado === "emergencia");

        return {
            d, iv, agvsIds, tempo, total, util, disp,
            frota: { util: util(total), disp: disp(total) },
            entregas: {
                pedidos: d.pedidos.length, concluidos: conc.length, falharam: d.pedidos.filter(p => p.estado === "falhou").length,
                cancelados: d.pedidos.filter(p => p.estado === "cancelado").length, abertos: d.pedidos.filter(p => ["preparando", "pendente", "atribuido", "em_execucao"].includes(p.estado)).length,
                atendimentoMedio: media(atendimento), atendimentoP90: p90(atendimento), esperaMedia: media(espera),
                porHora: Array.from({ length: 24 }, (_, h) => conc.filter(p => new Date(p.concluidoEm).getHours() === h).length),
                // 0.21: quando os pedidos nascem (a demanda), por hora do dia, média por dia do período
                pedidosPorHora: (() => {
                    const dias = Math.max(1, new Set(d.pedidos.map(p => new Date(p.criadoEm).toDateString())).size);
                    return Array.from({ length: 24 }, (_, h) => d.pedidos.filter(p => p.criadoEm && new Date(p.criadoEm).getHours() === h).length / dias);
                })(),
                porDia: porDia(conc, d), porMissao: agrupar(conc, p => p.missao), porPosto: agrupar(conc.filter(p => p.posto), p => p.posto),
                porAgv: agrupar(conc.filter(p => p.agv), p => p.agv), urgentes: d.pedidos.filter(p => p.urgente).length,
                // 0.15: programação
                programados: d.pedidos.filter(p => p.origem === "programado").length, adiantados: d.pedidos.filter(p => p.adiantado).length,
                comPrazo: conc.filter(p => p.origem === "programado" && p.acabaEm).length,
                faltou: conc.filter(p => p.origem === "programado" && p.acabaEm && p.concluidoEm > p.acabaEm),
                pausas: pausasDaProgramacao(d)
            },
            paradas: { n: paradas.length, causas, porPonto: Object.values(porPonto).sort((a, b) => b.tempo - a.tempo || (Object.values(b.causas).reduce((s, v) => s + v, 0) - Object.values(a.causas).reduce((s, v) => s + v, 0))), tempo: total.atencao + total.falha + total.emergencia },
            trafego: { esperas, porZona: Object.values(porZona).sort((a, b) => b.s - a.s), total: esperas.reduce((s, x) => s + x.s, 0) },
            ganhos: { config: g, horas: conc.length * g.minutosPorEntrega / 60, reais: conc.length * g.minutosPorEntrega / 60 * g.custoHora },
            manutencao: {
                lista: manut, n: manut.length, tempo: manut.reduce((s, m) => s + m.dur, 0), falhas: falhasN,
                mtbf: falhasN ? tempoOperando / falhasN : null, mttr: reparos.length ? reparos.reduce((s, x) => s + (x.fim - x.ini), 0) / reparos.length : null
            },
            ocorrencias: ocorrencias(d)
        };
    }

    // 0.26: alarmes (tempo até reconhecer e resolver) e ações das pessoas no período
    function ocorrencias(d) {
        const al = (d.alarmes || []).slice().sort((a, b) => a.inicio - b.inicio);
        const media = l => (l.length ? l.reduce((s, v) => s + v, 0) / l.length : null);
        const porSev = {};
        al.forEach(a => { porSev[a.sev] = (porSev[a.sev] || 0) + 1; });
        const porTipo = {};
        al.forEach(a => { const k = a.tipo; const x = porTipo[k] || (porTipo[k] = { tipo: k, n: 0, tempo: 0 }); x.n++; x.tempo += Math.max(0, (a.fim || d.ate) - a.inicio); });
        const pessoas = (d.acoes || []).filter(x => !x.auto);
        const porPessoa = {};
        pessoas.forEach(x => { const k = x.quem || "?"; porPessoa[k] = (porPessoa[k] || 0) + 1; });
        return {
            alarmes: al, n: al.length, porSev, porTipo: Object.values(porTipo).sort((a, b) => b.n - a.n),
            semReconhecer: al.filter(a => !a.recEm).length,
            tRec: media(al.filter(a => a.recEm).map(a => a.recEm - a.inicio)), tRes: media(al.filter(a => a.fim).map(a => a.fim - a.inicio)),
            acoes: (d.acoes || []).slice().sort((a, b) => a.em - b.em), pessoas: pessoas.length, auto: (d.acoes || []).length - pessoas.length,
            porPessoa: Object.entries(porPessoa).sort((a, b) => b[1] - a[1])
        };
    }

    function agrupar(lista, chave) {
        const m = {};
        lista.forEach(p => { const k = chave(p) || "—"; const x = m[k] || (m[k] = { chave: k, n: 0, s: 0 }); x.n++; x.s += Math.max(0, (p.concluidoEm - p.criadoEm) / 1000); });
        return Object.values(m).sort((a, b) => b.n - a.n);
    }
    function porDia(conc, d) {
        const dias = [];
        const ini = new Date(d.desde); ini.setHours(0, 0, 0, 0);
        for (let t = ini.getTime(); t <= d.ate; t += 86400000) {
            const fim = t + 86400000;
            dias.push({ dia: t, n: conc.filter(p => p.concluidoEm >= t && p.concluidoEm < fim).length });
        }
        return dias;
    }

    /* ---------------- dados de exemplo (só na demonstração) ---------------- */

    function exemplo(desde, ate) {
        let semente = 20261107;
        const rnd = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
        const planta = typeof plantaPublicada === "function" ? plantaPublicada() : { nos: [] };
        const pontos = planta.nos.filter(n => n.tipo !== "BERCO").map(n => n.id);
        const ids = Object.keys(typeof agvs === "object" ? agvs : {}).length ? Object.keys(agvs).slice(0, 4) : ["01", "02", "03"];
        const lm = (Array.isArray(typeof missoes !== "undefined" ? missoes : null) ? missoes : []).map(m => m.id);
        const ms_ = lm.length ? lm : ["M010", "M011"];
        const postos = typeof Despacho !== "undefined" ? Despacho.postos().map(p => p.id) : [];
        const estados = [], eventos = [], pedidos = [];
        let pid = 1;
        const ini = new Date(desde); ini.setHours(0, 0, 0, 0);
        for (let dia = ini.getTime(); dia < ate; dia += 86400000) {
            const sem = new Date(dia).getDay();
            ids.forEach((agv, i) => {
                const turnoIni = dia + 7 * H, turnoFim = dia + 17 * H;
                estados.push({ agv, em: dia, estado: "fora_turno", ponto: "" });
                if (sem === 0 || sem === 6) return;
                if (i === ids.length - 1 && Math.floor((dia - ini) / 86400000) % 9 === 3) {
                    estados.push({ agv, em: turnoIni, estado: "manutencao", ponto: "" });
                    estados.push({ agv, em: turnoIni + 3 * H, estado: "pronto", ponto: pontos[0] || "" });
                }
                let t = Math.max(turnoIni + (i === ids.length - 1 ? 3 * H : 0), dia);
                while (t < Math.min(turnoFim, ate)) {
                    const missao = ms_[Math.floor(rnd() * ms_.length)];
                    const espera = (2 + rnd() * 18) * 60000;
                    const dur = (3 + rnd() * 6) * 60000;
                    const ponto = pontos[Math.floor(rnd() * pontos.length)] || "";
                    estados.push({ agv, em: t, estado: "pronto", ponto });
                    const criado = t + espera * 0.7;
                    t += espera;
                    if (t >= Math.min(turnoFim, ate)) break;
                    estados.push({ agv, em: t, estado: "missao", ponto, missao });
                    const p = { id: pid++, missao, posto: postos.length ? postos[Math.floor(rnd() * postos.length)] : null, agv, estado: "concluido", urgente: rnd() < 0.05,
                                criadoEm: criado, atribuidoEm: criado + 5000 + rnd() * 40000, iniciadoEm: t, concluidoEm: t + dur };
                    // 0.15: parte dos pedidos sai da programação (consumo); alguns chegam depois de o material acabar
                    if (p.posto && rnd() < 0.6) { p.origem = "programado"; p.acabaEm = t + dur + (rnd() < 0.08 ? -1 : 1) * (0.5 + rnd() * 3) * 60000; }
                    else { p.origem = "manual"; p.adiantado = Boolean(p.posto) && rnd() < 0.15; }
                    if (rnd() < 0.18) {
                        const meio = t + dur * (0.3 + rnd() * 0.4);
                        const pp = pontos[Math.floor(rnd() * Math.min(pontos.length, 4))] || ponto;
                        const grave = rnd() < 0.15;
                        estados.push({ agv, em: meio, estado: grave ? "falha" : "atencao", ponto: pp });
                        estados.push({ agv, em: meio + (grave ? 4 : 0.6) * 60000, estado: "missao", ponto: pp, missao });
                        eventos.push({ agv, em: meio, categoria: grave ? "missao" : "seguranca", evento: grave ? "TAG_NAO_LIDA" : "BARREIRA_INVADIDA", mensagem: "", ponto: pp });
                    }
                    if (rnd() < 0.05) {
                        // Wi-Fi caiu um pouco no meio da missão
                        const q = t + dur * 0.5;
                        estados.push({ agv, em: q, estado: "offline", ponto });
                        estados.push({ agv, em: q + (1 + rnd() * 3) * 60000, estado: "missao", ponto, missao });
                    }
                    if (rnd() < 0.25) {
                        const z = ["Z1", "Z2", "Z3"][Math.floor(rnd() * 3)];
                        const a = t + dur * 0.2;
                        eventos.push({ agv, em: a, categoria: "missao", evento: "TRAFEGO_AGUARDANDO", mensagem: `Aguardando zona ${z}`, ponto });
                        eventos.push({ agv, em: a + (5 + rnd() * 40) * 1000, categoria: "missao", evento: "TRAFEGO_LIBERADO", mensagem: "", ponto });
                    }
                    t += dur;
                    if (p.concluidoEm <= ate) pedidos.push(p);
                }
                estados.push({ agv, em: Math.min(turnoFim, ate), estado: "fora_turno", ponto: "" });
            });
        }
        const manutencoes = [];
        ids.slice(-1).forEach(agv => {
            for (let dia = ini.getTime(); dia < ate; dia += 86400000) {
                if (Math.floor((dia - ini) / 86400000) % 9 === 3 && ![0, 6].includes(new Date(dia).getDay())) {
                    manutencoes.push({ agv, motivo: "Revisão das rodas (exemplo)", inicio: dia + 7 * H, fim: dia + 10 * H, foraDaLinha: true });
                }
            }
        });
        // pausas de exemplo da programação: troca de ferramenta de manhã, linha parada à tarde
        const pausas = [];
        for (let dia = ini.getTime(); dia < ate; dia += 86400000) {
            const sem = new Date(dia).getDay();
            if (sem === 0 || sem === 6 || !postos.length) continue;
            const p1 = postos[0], p2 = postos[1] || postos[0];
            [[p1, 9.5 * 3600000, 18, "troca de ferramenta"], [p2, 14 * 3600000, 35, "linha parada"]].forEach(([posto, h, min, motivo]) => {
                if (dia + h + min * 60000 > ate) return;
                pausas.push({ posto, missao: "", em: dia + h, tipo: "pausada", motivo, por_nome: "Exemplo" });
                pausas.push({ posto, missao: "", em: dia + h + min * 60000, tipo: "retomada", motivo: "", por_nome: "Exemplo" });
            });
        }
        return { estados: estados.filter(s => s.em <= ate), eventos: eventos.filter(e => e.em <= ate), pedidos, manutencoes, pausas };
    }

    /* ---------------- desenho ---------------- */

    const pct = v => (v == null ? "--" : `${Math.round(v * 100)}%`);
    function dur(msv) {
        if (msv == null) return "--";
        const s = msv / 1000;
        if (s < 90) return `${Math.round(s)} s`;
        if (s < 5400) return `${Math.round(s / 60)} min`;
        return `${ui.numero(s / 3600, s < 36000 ? 1 : 0)} h`;
    }
    const durS = s => (s == null ? "--" : dur(s * 1000));
    const reais = v => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

    function tile(rotulo, valor, sub) {
        return `<div class="tile ind-tile"><div class="tile-rotulo">${esc(rotulo)}</div><div class="tile-valor">${valor}</div>${sub ? `<div class="ind-sub">${sub}</div>` : ""}</div>`;
    }

    // Barras verticais simples (uma cor): [{rotulo, valor, dica}]
    function barras(itens, { altura = 170, formato = v => String(v), passo = 1 } = {}) {
        const max = Math.max(1, ...itens.map(i => i.valor));
        const maior = itens.reduce((m, it) => (it.valor > (m?.valor ?? -1) ? it : m), null);
        return `<div class="ind-barras" style="--altura:${altura}px" role="img" aria-label="gráfico de barras">${itens.map((it, i) => `
            <div class="ind-coluna" title="${esc(it.dica || `${it.rotulo}: ${formato(it.valor)}`)}">
                <div class="ind-trilho">${it === maior && it.valor ? `<span class="ind-valor">${esc(formato(it.valor))}</span>` : ""}<i style="height:${it.valor / max * 100}%"></i></div>
                <span class="ind-eixo">${i % passo === 0 ? esc(it.rotulo) : ""}</span>
            </div>`).join("")}</div>`;
    }

    // Barra empilhada de estados de um AGV (com legenda à parte)
    function barraEstados(t) {
        const tot = Object.values(t).reduce((s, v) => s + v, 0) || 1;
        return `<div class="ind-estados">${Object.keys(ESTADOS).filter(k => t[k] > 0).map(k =>
            `<span style="width:${t[k] / tot * 100}%;background:${ESTADOS[k][1]}" title="${esc(ESTADOS[k][0])}: ${dur(t[k])} (${Math.round(t[k] / tot * 100)}%)"></span>`).join("")}</div>`;
    }
    const legendaEstados = () => `<div class="ind-legenda">${Object.entries(ESTADOS).map(([k, [n, c]]) => `<span><i style="background:${c}"></i>${esc(n)}</span>`).join("")}</div>`;

    function tabela(cab, linhas, vazio = "Nada no período.") {
        if (!linhas.length) return `<div class="empty-state" style="padding:16px">${esc(vazio)}</div>`;
        return `<div class="tabela-rolagem"><table class="tabela-usuarios ind-tabela"><thead><tr>${cab.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${linhas.map(l => `<tr>${l.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    }

    function htmlResumo(r) {
        const e = r.entregas;
        const dias = e.porDia;
        return `
            <div class="ind-tiles">
                ${tile("Entregas concluídas", ui.milhar(e.concluidos), `${e.pedidos} pedidos · ${e.falharam} falharam · ${e.cancelados} cancelados`)}
                ${tile("Tempo médio de atendimento", durS(e.atendimentoMedio), `do pedido à entrega · 90% em até ${durS(e.atendimentoP90)}`)}
                ${tile("Disponibilidade da frota", pct(r.frota.disp), "no turno, sem falha, emergência ou falta de sinal")}
                ${tile("Utilização", pct(r.frota.util), "tempo em missão no turno")}
                ${tile("Paradas não planejadas", ui.milhar(r.paradas.n), `${dur(r.paradas.tempo)} parado ou em atenção`)}
                ${tile("Horas de pessoas liberadas", ui.numero(r.ganhos.horas, r.ganhos.horas < 10 ? 1 : 0) + " h", `estimativa · ${reais(r.ganhos.reais)}`)}
            </div>
            <div class="ind-par">
            <section class="card ind-card"><h3>Entregas por ${periodo === "hoje" ? "hora" : "dia"}</h3>
                ${periodo === "hoje"
                    ? barras(e.porHora.map((n, h) => ({ rotulo: String(h), valor: n, dica: `${h}h: ${n} entrega(s)` })), { passo: 2 })
                    : barras(dias.map(x => ({ rotulo: new Date(x.dia).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }), valor: x.n })), { passo: Math.ceil(dias.length / 10) })}
            </section>
            <section class="card ind-card"><h3>Tempo de cada AGV</h3>${legendaEstados()}
                ${r.agvsIds.map(a => `<div class="ind-agv-linha"><b>${esc(a)}</b>${barraEstados(r.tempo[a])}<span class="suave">${pct(r.util(r.tempo[a]))} em missão</span></div>`).join("") || `<div class="empty-state">Sem registro no período.</div>`}
            </section>
            </div>`;
    }

    // Pausas da programação no período: por posto e motivo, com o tempo pausado
    function pausasDaProgramacao(d) {
        const abertas = {}, soma = {};
        (d.pausas || []).forEach(ev => {
            const k = ev.posto + "|" + ev.missao;
            if (ev.tipo === "pausada") abertas[k] = ev;
            else if (abertas[k]) { somar(abertas[k], ev.em); delete abertas[k]; }
        });
        Object.values(abertas).forEach(ev => somar(ev, d.ate));
        function somar(ev, fim) {
            const ini = Math.max(ev.em, d.desde), f = Math.min(fim, d.ate);
            if (f <= ini) return;
            const k = ev.posto + "|" + (ev.motivo || "sem motivo");
            const x = soma[k] || (soma[k] = { posto: ev.posto, motivo: ev.motivo || "sem motivo", n: 0, s: 0 });
            x.n++; x.s += (f - ini) / 1000;
        }
        return Object.values(soma).sort((a, b) => b.s - a.s);
    }

    // 0.40: urgentes e linha parada por posto (pedidos do despacho + reposição/transferência)
    function urgencias(d) {
        const porPosto = {};
        const linha = id => porPosto[id] || (porPosto[id] = { posto: id, urgentes: 0, paradas: 0, minParado: 0, abertas: 0 });
        const conta = (x, posto) => {
            if (!posto) return;
            const l = linha(posto);
            if (x.urgente && !x.parada) l.urgentes++;
            if (x.parada) {
                l.paradas++;
                const fim = x.paradaFim || (["concluido", "entregue", "cancelado", "falhou"].includes(x.estado) ? x.concluidoEm || x.entregueEm : Date.now());
                if (x.paradaEm && fim) l.minParado += Math.max(0, (Math.min(fim, d.ate) - Math.max(x.paradaEm, d.desde)) / 60000);
                if (!x.paradaFim && !["concluido", "entregue", "cancelado", "falhou"].includes(x.estado)) l.abertas++;
            }
        };
        (d.pedidos || []).forEach(p => conta(p, p.posto));
        if (typeof Almox !== "undefined") Almox.reposicoes().filter(x => x.criadoEm >= d.desde && x.criadoEm < d.ate).forEach(x => conta(x, x.posto));
        const lista = Object.values(porPosto).filter(x => x.urgentes || x.paradas).sort((a, b) => (b.minParado - a.minParado) || (b.urgentes - a.urgentes));
        return { lista, paradas: lista.reduce((s, x) => s + x.paradas, 0), minParado: lista.reduce((s, x) => s + x.minParado, 0), urgentes: lista.reduce((s, x) => s + x.urgentes, 0) };
    }
    function htmlUrgencias(r) {
        const u = urgencias(r.d);
        if (!u.lista.length) return "";
        const postos = window.Nuvem ? Nuvem.postos() : [];
        const nome = id => postos.find(p => p.id === id)?.nome || id;
        const limite = id => { const lim = typeof Configuracao !== "undefined" ? Configuracao.valor("urgentesPorTurno", postos.find(p => p.id === id)) : 0; return lim ? `${lim} por turno` : "sem limite"; };
        return `<div class="ind-tiles">
                ${tile("Linha parada", ui.milhar(u.paradas), u.paradas ? `${ui.numero(u.minParado, 0)} min parados no total` : "nenhuma no período")}
                ${tile("Minutos de linha parada", ui.numero(u.minParado, 0), u.paradas ? `média de ${ui.numero(u.minParado / u.paradas, 0)} min até o material chegar` : "")}
                ${tile("Pedidos urgentes", ui.milhar(u.urgentes), "sem contar linha parada")}
            </div>
            <section class="card ind-card"><h3>Urgentes e linha parada por posto</h3>${tabela(["Posto", "Urgentes", "Linhas paradas", "Minutos parados", "Limite de urgentes"],
                u.lista.map(x => [`<b>${esc(nome(x.posto))}</b> <span class="suave mono">${esc(x.posto)}</span>`, ui.milhar(x.urgentes), ui.milhar(x.paradas) + (x.abertas ? ` <span class="pilula vermelho">${x.abertas} agora</span>` : ""), ui.numero(x.minParado, 0), esc(limite(x.posto))]))}
                <p class="suave">Linha parada conta do “Linha parada” no tablet até o material chegar ao posto. O limite de urgentes fica em Regras › Operação (cada posto pode ter o seu).</p></section>`;
    }

    function htmlEntregas(r) {
        const e = r.entregas;
        return `${htmlUrgencias(r)}
            <div class="ind-tiles">
                ${tile("Pedidos", ui.milhar(e.pedidos), `${e.abertos} ainda abertos · ${e.urgentes} urgentes`)}
                ${tile("Concluídos", ui.milhar(e.concluidos), e.pedidos ? pct(e.concluidos / e.pedidos) + " dos pedidos" : "")}
                ${tile("Espera até sair um AGV", durS(e.esperaMedia), "média, do pedido ao despacho")}
                ${tile("Atendimento", durS(e.atendimentoMedio), `90% em até ${durS(e.atendimentoP90)}`)}
            </div>
            ${e.programados || e.adiantados ? `<div class="ind-tiles">
                ${tile("Programados", ui.milhar(e.programados), e.pedidos ? `${pct(e.programados / e.pedidos)} dos pedidos saíram sozinhos` : "")}
                ${tile("Pedidos à mão", ui.milhar(e.pedidos - e.programados), `${e.adiantados} adiantaram o automático`)}
                ${tile("Faltou material", ui.milhar(e.faltou.length), e.comPrazo ? `${pct(e.faltou.length / e.comPrazo)} dos programados chegaram depois de acabar` : "kit que chegou depois de o anterior acabar")}
            </div>` : ""}
            <div class="ind-duas">
                <section class="card ind-card"><h3>Pedidos por hora do dia</h3>${barras(e.pedidosPorHora.map((n, h) => ({ rotulo: String(h), valor: Math.round(n * 10) / 10, dica: `${h}h: ${ui.numero(n, 1)} pedido(s) por dia, em média` })), { passo: 2, formato: v => ui.numero(v, 1) })}
                    <p class="suave">Média por dia do período: mostra os picos (começo de turno, volta do almoço). Para saber se a frota dá conta, use o <a href="#" data-ind-estudo>Estudo de frota</a>.</p></section>
                <section class="card ind-card"><h3>Concluídas por hora do dia</h3>${barras(e.porHora.map((n, h) => ({ rotulo: String(h), valor: n, dica: `${h}h: ${n}` })), { passo: 2 })}</section>
            </div>
            <div class="ind-duas">
                <section class="card ind-card"><h3>Por missão</h3>${tabela(["Missão", "Entregas", "Atendimento médio"], e.porMissao.slice(0, 12).map(x => [esc(x.chave) + (typeof Despacho !== "undefined" ? ` <span class="suave">${esc(Despacho.nomeMissao(x.chave) !== x.chave ? Despacho.nomeMissao(x.chave) : "")}</span>` : ""), ui.milhar(x.n), durS(x.s / x.n)]))}</section>
                <section class="card ind-card"><h3>Por posto</h3>${tabela(["Posto", "Entregas", "Atendimento médio"], e.porPosto.slice(0, 12).map(x => [esc(x.chave), ui.milhar(x.n), durS(x.s / x.n)]), "Nenhum pedido de posto no período.")}</section>
            </div>
            ${e.pausas.length ? `<section class="card ind-card"><h3>Pausas da programação</h3>${tabela(["Posto", "Motivo", "Vezes", "Tempo pausado"], e.pausas.slice(0, 12).map(x => [esc(x.posto), esc(x.motivo), ui.milhar(x.n), dur(x.s * 1000)]))}</section>` : ""}`;
    }

    function htmlFrota(r) {
        return `
            <div class="ind-tiles">
                ${tile("Disponibilidade", pct(r.frota.disp), "no turno")}
                ${tile("Utilização", pct(r.frota.util), "em missão no turno")}
                ${tile("Em missão", dur(r.total.missao), "soma da frota")}
                ${tile("Parado sem missão", dur(r.total.pronto), "pronto, esperando pedido")}
            </div>
            <section class="card ind-card"><h3>Tempo de cada AGV</h3>${legendaEstados()}
                ${tabela(["AGV", "Distribuição", "Missão", "Sem missão", "Atenção", "Falha + emergência", "Sem sinal", "Manutenção", "Utilização", "Disponib.", "Entregas"],
                    r.agvsIds.map(a => {
                        const t = r.tempo[a];
                        return [`<b>${esc(a)}</b>`, barraEstados(t), dur(t.missao), dur(t.pronto), dur(t.atencao), dur(t.falha + t.emergencia), dur(t.offline), dur(t.manutencao),
                                pct(r.util(t)), pct(r.disp(t)), ui.milhar(r.entregas.porAgv.find(x => x.chave === a)?.n || 0)];
                    }), "Sem registro da frota no período.")}
            </section>
            <p class="suave ind-nota">Utilização e disponibilidade contam só o tempo dentro do turno, sem a manutenção planejada. Sem nenhuma tela despachando, o registro para (o último estado continua valendo).</p>`;
    }

    function htmlParadas(r) {
        const p = r.paradas;
        const causas = Object.entries(p.causas).sort((a, b) => b[1] - a[1]);
        return `
            <div class="ind-tiles">
                ${tile("Paradas", ui.milhar(p.n), "eventos de parada")}
                ${tile("Tempo parado ou em atenção", dur(p.tempo), "falha, emergência, obstáculo, confirmação")}
                ${tile("Ponto que mais parou", p.porPonto[0] ? esc(p.porPonto[0].ponto) : "--", p.porPonto[0] ? dur(p.porPonto[0].tempo) : "")}
            </div>
            <div class="ind-duas">
                <section class="card ind-card ind-calor"><h3>Onde a frota para</h3><div class="ind-mapa" id="indMapaCalor"></div>
                    <div class="ind-legenda"><span><i class="calor-1"></i>pouco</span><span><i class="calor-2"></i></span><span><i class="calor-3"></i></span><span><i class="calor-4"></i>muito tempo parado</span></div></section>
                <section class="card ind-card"><h3>Por causa</h3>${tabela(["Causa", "Vezes"], causas.map(([k, n]) => [esc(NOMES_PARADA[k] || k), ui.milhar(n)]), "Nenhuma parada no período.")}
                    <h3 style="margin-top:14px">Por ponto</h3>${tabela(["Ponto", "Tempo", "Vezes", "Causas"], p.porPonto.slice(0, 10).map(x => [`<b>${esc(x.ponto)}</b>`, dur(x.tempo), ui.milhar(x.vezes), esc(Object.entries(x.causas).map(([k, n]) => `${NOMES_PARADA[k] || k} (${n})`).join(", "))]))}</section>
            </div>`;
    }

    function htmlTrafego(r) {
        const t = r.trafego;
        return `
            <div class="ind-tiles">
                ${tile("Esperas no tráfego", ui.milhar(t.esperas.length), "um AGV esperando outro sair da zona")}
                ${tile("Tempo esperando", durS(t.total), t.esperas.length ? `média ${durS(t.total / t.esperas.length)}` : "")}
                ${tile("Zona mais disputada", t.porZona[0] ? esc(t.porZona[0].zona) : "--", t.porZona[0] ? `${t.porZona[0].vezes} esperas` : "")}
            </div>
            <section class="card ind-card"><h3>Por zona</h3>${tabela(["Zona", "Esperas", "Tempo total", "Média"], t.porZona.map(z => [`<b>${esc(z.zona)}</b>`, ui.milhar(z.vezes), durS(z.s), durS(z.s / z.vezes)]), "Nenhuma espera no período.")}</section>
            <p class="suave ind-nota">Zona com muita espera: vale criar um ponto de espera antes dela, um desvio, ou separar o sentido dos corredores.</p>`;
    }

    function htmlGanhos(r) {
        const g = r.ganhos;
        return `
            <form class="card ind-card ind-ganhos-form" onsubmit="return false">
                <h3>Base do cálculo</h3>
                <p class="suave">Troque pelos números da sua operação. É uma estimativa: entregas concluídas × tempo que uma pessoa levaria.</p>
                <div class="editor-linha">
                    <label class="campo"><span>Minutos de uma pessoa por entrega</span><input type="number" min="0.5" step="0.5" data-ganho="minutosPorEntrega" value="${g.config.minutosPorEntrega}"></label>
                    <label class="campo"><span>Custo da hora (R$, com encargos)</span><input type="number" min="1" step="1" data-ganho="custoHora" value="${g.config.custoHora}"></label>
                </div>
            </form>
            <div class="ind-tiles">
                ${tile("Entregas concluídas", ui.milhar(r.entregas.concluidos), "no período")}
                ${tile("Horas de pessoas liberadas", ui.numero(g.horas, g.horas < 10 ? 1 : 0) + " h", "para trabalho que agrega valor")}
                ${tile("Equivale a", reais(g.reais), "no período")}
                ${tile("Por mês (ritmo atual)", reais(g.reais / Math.max(1, (r.d.ate - r.d.desde) / 86400000) * 30), "projeção simples")}
            </div>`;
    }

    function htmlManutencao(r) {
        const m = r.manutencao;
        return `
            <div class="ind-tiles">
                ${tile("Manutenções", ui.milhar(m.n), dur(m.tempo) + " no período (planejado)")}
                ${tile("Falhas e emergências", ui.milhar(m.falhas), "eventos")}
                ${tile("Tempo médio entre falhas", dur(m.mtbf), "MTBF, em operação")}
                ${tile("Tempo médio para resolver", dur(m.mttr), "MTTR, falha ou emergência")}
            </div>
            <section class="card ind-card"><h3>Manutenções no período</h3>${tabela(["AGV", "Motivo", "Início", "Fim", "Duração"],
                m.lista.sort((a, b) => b.inicio - a.inicio).map(x => [`<b>${esc(x.agv)}</b>`, esc(x.motivo), new Date(x.inicio).toLocaleString("pt-BR"), x.fim ? new Date(x.fim).toLocaleString("pt-BR") : `<span class="pilula ambar">em andamento</span>`, dur(x.dur)]), "Nenhuma manutenção no período.")}</section>`;
    }

    const NOME_SEV = { critico: "Crítico", alto: "Alto", medio: "Médio", baixo: "Baixo" };
    const COR_SEV = { critico: "vermelho", alto: "laranja", medio: "ambar", baixo: "cinza" };
    function textoAcao(x) {
        if (typeof Atividade === "undefined") return `${x.quem} · ${x.codigo}`;
        return Atividade.textoItem(Object.assign({ tipo: "acao" }, x)).titulo;
    }
    function htmlOcorrencias(r) {
        const o = r.ocorrencias || { alarmes: [], porTipo: [], acoes: [], porPessoa: [], porSev: {} };
        const hora = t => new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        return `
            <div class="ind-tiles">
                ${tile("Alarmes", ui.milhar(o.n || 0), Object.entries(o.porSev || {}).map(([s, n]) => `${n} ${(NOME_SEV[s] || s).toLowerCase()}`).join(" · ") || "nenhum")}
                ${tile("Tempo até reconhecer", dur(o.tRec), `média · ${o.semReconhecer || 0} sem reconhecer`)}
                ${tile("Tempo até resolver", dur(o.tRes), "média dos que fecharam")}
                ${tile("Ações de pessoas", ui.milhar(o.pessoas || 0), `${o.porPessoa?.length || 0} pessoa(s) · ${o.auto || 0} ações automáticas do Eciton`)}
            </div>
            <div class="ind-par">
                <section class="card ind-card"><h3>Alarmes por tipo</h3>${tabela(["Tipo", "Vezes", "Tempo aberto"], (o.porTipo || []).map(x => [esc(x.tipo), ui.milhar(x.n), dur(x.tempo)]), "Nenhum alarme no período.")}</section>
                <section class="card ind-card"><h3>Quem agiu</h3>${tabela(["Pessoa", "Ações"], (o.porPessoa || []).map(([q, n]) => [esc(q), ui.milhar(n)]), "Ninguém mexeu no período.")}</section>
            </div>
            <section class="card ind-card"><h3>Alarmes no período</h3>${tabela(["Início", "Atta", "Alarme", "Severidade", "Reconhecido", "Resolvido"],
                (o.alarmes || []).slice().reverse().slice(0, 200).map(a => [hora(a.inicio), esc(a.agv || "—"), esc(a.titulo), `<span class="pilula ${COR_SEV[a.sev] || ""}">${NOME_SEV[a.sev] || esc(a.sev)}</span>`,
                    a.recEm ? `${esc(a.recNome || "?")} em ${dur(a.recEm - a.inicio)}${a.nota ? ` · “${esc(a.nota)}”` : ""}` : `<span class="suave">não</span>`,
                    a.fim ? `em ${dur(a.fim - a.inicio)}` : `<span class="pilula ambar">aberto</span>`]), "Nenhum alarme no período.")}</section>
            <section class="card ind-card"><h3>Quem fez o quê</h3>${tabela(["Quando", "O quê", "Detalhe"],
                (o.acoes || []).slice().reverse().slice(0, 300).map(x => [hora(x.em), esc(textoAcao(x)), esc(x.texto || "")]), "Nenhuma ação no período.")}</section>`;
    }

    // 0.39: o abastecimento por bandejas (almoxarifado, circuitos, postos Reposição)
    function htmlAbastecimento(r) {
        if (typeof Almox === "undefined") return `<div class="empty-state">Sem dados do almoxarifado.</div>`;
        const k = Almox.indicadores(r.d.desde, r.d.ate);
        const min = v => (v == null ? "--" : `${ui.numero(v, v < 10 ? 1 : 0)} min`);
        const horas = Array.from({ length: 24 }, (_, h) => ({ rotulo: String(h), valor: k.porHora[h] || 0, dica: `${h}h: ${k.porHora[h] || 0} bandeja(s) entregue(s)` }));
        const nome = id => ((window.Nuvem ? Nuvem.postos() : []).find(p => p.id === id)?.nome || id);
        return `
            <div class="ind-tiles">
                ${tile("Saídas no horário", pct(k.saidasNoHorario), k.saidasComHora ? `${ui.milhar(k.saidasComHora)} saídas com hora marcada` : "nenhuma saída de circuito")}
                ${tile("Bandejas entregues", ui.milhar(k.bandejasEntregues), `${ui.milhar(k.feitas)} viage${k.feitas === 1 ? "m" : "ns"}`)}
                ${tile("Do pedido à entrega", min(k.tempoMedio), k.tempoP90 != null ? `9 em 10 em até ${min(k.tempoP90)}` : "")}
                ${tile("Ocupação do carrinho", pct(k.ocupacao), "bandejas por viagem / lugares")}
                ${tile("Tempo para montar", min(k.montagem), "do primeiro item ao “carrinho pronto”")}
                ${tile("Viagens economizadas", ui.milhar(k.viagensEvitadas), "postos atendidos na mesma viagem")}
            </div>
            <div class="ind-duas">
                <section class="card ind-card"><h3>Bandejas entregues por hora do dia</h3>${barras(horas, { passo: 2 })}</section>
                <section class="card ind-card"><h3>Pedidos</h3>${tabela(["", ""], [["Pedidos dos postos", ui.milhar(k.pedidos)], ["Pedidos do almoxarifado (urgentes ou por telefone)", ui.milhar(k.urgentes)], ["Cancelados", ui.milhar(k.cancelados)], ["Montados pelas vazias (retirada periódica)", ui.milhar(k.vazias || 0)], ["Esperando agora", ui.milhar(k.esperando)]])}</section>
            </div>
            <section class="card ind-card"><h3>Por posto</h3>${tabela(["Posto", "Pedidos", "Bandejas", "Entregues", "Do pedido à entrega", "O que mais acaba"],
                k.porPosto.map(p => [`<b>${esc(nome(p.posto))}</b> <span class="suave mono">${esc(p.posto)}</span>`, ui.milhar(p.pedidos), ui.milhar(p.bandejas), ui.milhar(p.entregues), min(p.tempoMedio),
                    esc(p.maisPedidos.map(([pn, n]) => `${pn} (${n})`).join(", "))]), "Nenhum pedido de reposição no período.")}</section>
            ${k.problemas.length ? `<section class="card ind-card"><h3>Viagens com problema</h3>${tabela(["Viagem", "Quando", "O que houve"], k.problemas.slice(-30).reverse().map(x => [`#${x.viagem}`, x.em ? new Date(x.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "", esc(x.motivo)]))}</section>` : ""}
            <p class="suave ind-nota">Saída no horário: o carrinho ficou pronto até a hora marcada do circuito. Os dados vêm do almoxarifado (últimos 60 dias).</p>`;
    }

    const HTML_ABA = { abastecimento: htmlAbastecimento, resumo: htmlResumo, entregas: htmlEntregas, frota: htmlFrota, paradas: htmlParadas, trafego: htmlTrafego, ganhos: htmlGanhos, manutencao: htmlManutencao, ocorrencias: htmlOcorrencias };

    function desenharCalor(r, container) {
        if (!container || typeof MapaSVG === "undefined") return null;
        const planta = plantaPublicada();
        if (!planta.nos.length) { container.innerHTML = `<div class="empty-state">Sem planta publicada.</div>`; return null; }
        const m = MapaSVG.criar(container, { rota: false, rastro: false, outros: false, mostrarTags: false, rotulos: true, tresD: false });
        const max = Math.max(1, ...r.paradas.porPonto.map(x => x.tempo));
        m.sobreposicao = (mapa, grupo, { Y, px }) => {
            r.paradas.porPonto.forEach(x => {
                const no = Planta.noPorId(planta, x.ponto);
                if (!no) return;
                const f = Math.sqrt(x.tempo / max);
                const nivel = f > 0.75 ? 4 : f > 0.5 ? 3 : f > 0.25 ? 2 : 1;
                const c = MapaSVG.el("circle", { cx: no.x, cy: Y(no.y), r: px(10 + f * 26), class: `calor calor-${nivel}` }, grupo);
                const t = MapaSVG.el("title", {}, c);
                t.textContent = `${x.ponto}: ${dur(x.tempo)} parado ou em atenção, ${x.vezes} vez(es)`;
            });
        };
        m.agvs = [];
        m.definirPlanta(planta);
        m.desenhar();
        return m;
    }

    async function atualizar(forcar) {
        const caixa = document.getElementById("indicadoresConteudo");
        if (!caixa) return;
        const v = ++versao;
        if (!dados || forcar) {
            carregando = true;
            desenharMoldura(caixa, null);
            try { dados = calcular(await buscar()); }
            catch (erro) { dados = null; caixa.querySelector(".ind-corpo").innerHTML = `<div class="empty-state">Não foi possível carregar: ${esc(window.Nuvem ? Nuvem.traduzirErro(erro) : erro.message)}</div>`; carregando = false; return; }
            carregando = false;
            if (v !== versao) return;
        }
        desenharMoldura(caixa, dados);
    }

    function desenharMoldura(caixa, r) {
        const sim = demo();
        if (!abas().some(a => a[0] === aba)) aba = abas()[0][0];
        caixa.innerHTML = `
            ${sim ? `<div class="alerta-faixa ind-simulacao"><b>SIMULAÇÃO</b><span>Dados de exemplo, gerados a partir da planta e das missões de demonstração. Não são de uma operação real.</span></div>` : ""}
            <div class="barra-acoes ind-barra">
                <div class="grupo-segmentado" role="tablist" aria-label="Período">${PERIODOS.map(([k, n]) => `<button type="button" data-ind-periodo="${k}" class="${periodo === k ? "ativo" : ""}" aria-pressed="${periodo === k}">${n}</button>`).join("")}</div>
                ${periodo === "datas" ? `<div class="grupo ind-datas"><label class="campo-inline">De <input type="date" data-ind-data="de" value="${esc(datas.de)}" max="${hojeTxt(0)}"></label><label class="campo-inline">até <input type="date" data-ind-data="ate" value="${esc(datas.ate)}" max="${hojeTxt(0)}"></label></div>` : ""}
                <div class="grupo">
                    <button type="button" class="btn" data-ind-acao="recarregar">Atualizar</button>
                    <button type="button" class="btn" data-ind-acao="csv" ${r ? "" : "disabled"}>${ui.icone("documento", "icone-p")}CSV</button>
                    <button type="button" class="btn btn-primario" data-ind-acao="pdf" ${r ? "" : "disabled"}>${ui.icone("pdf", "icone-p")}${tituloRelatorio()} (PDF)</button>
                </div>
            </div>
            ${r && r.d.turno ? `<p class="suave ind-turno">${esc(r.d.turno)} · ${new Date(r.d.desde).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} até ${new Date(r.d.ate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</p>` : ""}
            <nav class="ind-abas" role="tablist">${abas().map(([k, n]) => `<button type="button" role="tab" data-ind-aba="${k}" class="${aba === k ? "ativo" : ""}" aria-selected="${aba === k}">${n}</button>`).join("")}</nav>
            <div class="ind-corpo">${r ? HTML_ABA[aba](r) : `<div class="empty-state">${carregando ? "Carregando…" : "Sem dados."}</div>`}</div>
            ${r && !sim && !r.d.estados.length && !r.d.pedidos.length ? `<p class="suave ind-nota">Ainda sem histórico. Ele é gravado enquanto alguma tela (supervisório ou tablet de posto) estiver despachando.</p>` : ""}`;
        if (r && aba === "paradas") mapaCalor = desenharCalor(r, document.getElementById("indMapaCalor"));
    }

    /* ---------------- relatório (PDF pelo navegador) ---------------- */

    function relatorio() {
        const r = dados;
        if (!r) return;
        const empresa = window.Nuvem && Nuvem.emNuvem() ? Nuvem.empresa().nome : demo() ? "Demonstração" : "";
        const turno = /^turno/.test(periodo);
        const periodoTxt = turno
            ? `${r.d.turno || "Turno"} · ${new Date(r.d.desde).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} às ${new Date(r.d.ate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
            : r.d.mes ? `${r.d.mes} (${new Date(r.d.desde).toLocaleDateString("pt-BR")} a ${new Date(r.d.ate - 1).toLocaleDateString("pt-BR")})`
            : `${new Date(r.d.desde).toLocaleDateString("pt-BR")} a ${new Date(r.d.ate - (periodo === "datas" ? 1 : 0)).toLocaleDateString("pt-BR")}`;
        let caixa = document.getElementById("relatorioImpressao");
        if (!caixa) { caixa = document.createElement("div"); caixa.id = "relatorioImpressao"; document.body.appendChild(caixa); }
        const abaAntes = aba;
        const secao = (k, titulo) => { aba = k; return `<section class="rel-secao"><h2>${titulo}</h2>${HTML_ABA[k](r)}</section>`; };
        caixa.innerHTML = `
            <header class="rel-capa">
                <img src="img/e4m-marca-claro.webp" alt="E4M" width="130" height="41">
                <div><h1>${tituloRelatorio()}${empresa ? " · " + esc(empresa) : ""}</h1><p>${periodoTxt} · gerado em ${new Date().toLocaleString("pt-BR")} · Eciton, supervisão de frota</p></div>
            </header>
            ${r.d.exemplo ? `<p class="rel-simulacao">SIMULAÇÃO · dados de exemplo, não são de uma operação real</p>` : ""}
            ${secao("resumo", "Resumo")}${secao("entregas", "Entregas")}${secao("frota", "Frota")}${secao("paradas", "Paradas")}
            ${secao("trafego", "Tráfego")}${secao("ganhos", "Ganhos")}${secao("manutencao", "Manutenção")}${secao("ocorrencias", "Alarmes e quem fez o quê")}
            <footer class="rel-rodape">E4M · Engineering for Motion · São Bernardo do Campo, SP</footer>`;
        aba = abaAntes;
        caixa.querySelectorAll("input").forEach(i => i.setAttribute("disabled", ""));
        const mapa = caixa.querySelector("#indMapaCalor");
        if (mapa) { mapa.id = "relMapaCalor"; desenharCalor(r, mapa); }
        document.body.classList.add("imprimindo-relatorio");
        const fim = () => { document.body.classList.remove("imprimindo-relatorio"); removeEventListener("afterprint", fim); };
        addEventListener("afterprint", fim);
        setTimeout(() => { window.print(); setTimeout(fim, 500); }, 250);
    }

    // 0.37: as datas do período "Datas…"
    document.addEventListener("change", evento => {
        const i = evento.target.closest("#indicadoresConteudo [data-ind-data]");
        if (!i || !i.value) return;
        datas[i.dataset.indData] = i.value;
        if (datas.de > datas.ate) { const t = datas.de; datas.de = datas.ate; datas.ate = t; }
        atualizar(true);
    });

    document.addEventListener("click", evento => {
        const caixa = evento.target.closest("#indicadoresConteudo");
        if (!caixa) return;
        if (evento.target.closest("[data-ind-estudo]")) { evento.preventDefault(); if (typeof mudarTela === "function") mudarTela("estudo"); return; }
        const b = evento.target.closest("[data-ind-aba],[data-ind-periodo],[data-ind-acao]");
        if (!b) return;
        if (b.dataset.indAba) { aba = b.dataset.indAba; desenharMoldura(caixa, dados); }
        if (b.dataset.indPeriodo) { periodo = b.dataset.indPeriodo; atualizar(true); }
        if (b.dataset.indAcao === "recarregar") atualizar(true);
        if (b.dataset.indAcao === "pdf") relatorio();
        if (b.dataset.indAcao === "csv") exportarCsv();
    });

    // 0.26: o relatório em CSV (abre no Excel): resumo, por Atta, paradas, alarmes, ações e pedidos
    function exportarCsv() {
        const r = dados;
        if (!r) return;
        const L = [];
        const f = t => (t ? new Date(t).toLocaleString("pt-BR") : "");
        const m = v => (v == null ? "" : Math.round(v / 60000));
        const p100 = v => (v == null ? "" : Math.round(v * 1000) / 10);
        L.push(["Eciton · relatório", /^turno/.test(periodo) ? (r.d.turno || "Turno") : `${PERIODOS.find(x => x[0] === periodo)?.[1] || periodo}`, f(r.d.desde), f(r.d.ate)]);
        if (r.d.exemplo) L.push(["SIMULAÇÃO: dados de exemplo"]);
        L.push([]);
        L.push(["RESUMO"]);
        const e = r.entregas;
        [["Pedidos", e.pedidos], ["Entregas concluídas", e.concluidos], ["Falharam", e.falharam], ["Cancelados", e.cancelados], ["Em aberto", e.abertos], ["Urgentes", e.urgentes],
         ["Atendimento médio (min)", e.atendimentoMedio == null ? "" : Math.round(e.atendimentoMedio / 6) / 10], ["Atendimento p90 (min)", e.atendimentoP90 == null ? "" : Math.round(e.atendimentoP90 / 6) / 10],
         ["Disponibilidade (%)", p100(r.frota.disp)], ["Utilização (%)", p100(r.frota.util)], ["Paradas não planejadas", r.paradas.n], ["Tempo parado/atenção (min)", m(r.paradas.tempo)],
         ["Alarmes", r.ocorrencias?.n || 0], ["Tempo médio até reconhecer (min)", m(r.ocorrencias?.tRec)], ["Tempo médio até resolver (min)", m(r.ocorrencias?.tRes)], ["Ações de pessoas", r.ocorrencias?.pessoas || 0]]
            .forEach(x => L.push(x));
        L.push([]);
        L.push(["POR ATTA", "Entregas", "Em missão (min)", "Pronto (min)", "Atenção (min)", "Falha (min)", "Emergência (min)", "Sem sinal (min)", "Manutenção (min)", "Disponibilidade (%)", "Utilização (%)"]);
        r.agvsIds.forEach(a => {
            const t = r.tempo[a] || {};
            L.push([a, (e.porAgv.find(x => x.chave === a) || { n: 0 }).n, m(t.missao), m(t.pronto), m(t.atencao), m(t.falha), m(t.emergencia), m(t.offline), m(t.manutencao), p100(r.disp(t)), p100(r.util(t))]);
        });
        L.push([]);
        L.push(["PARADAS POR CAUSA", "Vezes"]);
        Object.entries(r.paradas.causas).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => L.push([NOMES_PARADA[k] || k, n]));
        L.push([]);
        L.push(["ALARMES", "Início", "Atta", "Severidade", "Reconhecido por", "Reconhecido em (min)", "Resolvido em (min)", "Nota"]);
        (r.ocorrencias?.alarmes || []).forEach(a => L.push([a.titulo, f(a.inicio), a.agv, NOME_SEV[a.sev] || a.sev, a.recNome || "", a.recEm ? m(a.recEm - a.inicio) : "", a.fim ? m(a.fim - a.inicio) : "aberto", a.nota || ""]));
        L.push([]);
        L.push(["QUEM FEZ O QUÊ", "Quando", "Atta", "Detalhe"]);
        (r.ocorrencias?.acoes || []).forEach(x => L.push([textoAcao(x), f(x.em), x.agv || "", x.texto || ""]));
        L.push([]);
        L.push(["PEDIDOS", "Missão", "Posto", "Atta", "Estado", "Carga", "Referência", "Pedido por", "Criado", "Saiu", "Concluído", "Atendimento (min)", "Motivo"]);
        r.d.pedidos.forEach(p => L.push([p.id, p.missao, p.posto || "", p.agv || "", p.estado, p.carga || "", p.referencia || "", p.criadoPor || "", f(p.criadoEm), f(p.atribuidoEm), f(p.concluidoEm),
            p.concluidoEm && p.criadoEm ? Math.round((p.concluidoEm - p.criadoEm) / 6000) / 10 : "", p.motivo || ""]));
        const nome = /^turno/.test(periodo) ? `relatorio-turno-${new Date(r.d.desde).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.csv` : `relatorio-${periodo}-${new Date().toISOString().slice(0, 10)}.csv`;
        if (typeof Sup !== "undefined") Sup.baixarCsv(nome, L);
    }
    document.addEventListener("change", evento => {
        const campo = evento.target.closest("[data-ganho]");
        if (!campo) return;
        const g = ganhosConfig();
        const n = Number(campo.value);
        if (Number.isFinite(n) && n > 0) g[campo.dataset.ganho] = n;
        try { localStorage.setItem("indicadoresGanhos", JSON.stringify(g)); } catch (e) { /* ignora */ }
        if (dados) { dados.ganhos = { config: g, horas: dados.entregas.concluidos * g.minutosPorEntrega / 60, reais: dados.entregas.concluidos * g.minutosPorEntrega / 60 * g.custoHora }; }
        desenharMoldura(document.getElementById("indicadoresConteudo"), dados);
    });

    function abrir() { if (typeof Almox !== "undefined") Almox.carregar().then(() => { if (dados && aba === "abastecimento") desenharMoldura(document.getElementById("indicadoresConteudo"), dados); }).catch(() => {}); atualizar(true); }
    function abrirAba(k) { if (ABAS.some(a => a[0] === k)) aba = k; }

    return { abrir, abrirAba, atualizar, relatorio, calcular, exemplo, intervalos, exportarCsv, dados: () => dados, periodo: () => periodo };
})();
