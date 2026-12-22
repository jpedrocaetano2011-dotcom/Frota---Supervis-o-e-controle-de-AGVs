/* script-frota.js (0.37: era parte do script.js): MQTT da frota e o estado resumido de cada Atta.
   Carrega depois do script.js e usa as mesmas variáveis globais (agvs, missoes...). */
/* ============================================================
   MQTT DA FROTA
   ============================================================ */

function conectarMQTT() {

    const conexao = window.Nuvem ? Nuvem.conexaoMqtt() : null;
    if (!conexao) {
        // Sem MQTT configurado para a empresa: só AGVs virtuais.
        atualizarIndicadorMQTT(false, "MQTT não configurado");
        return;
    }

    if (!window.mqtt) {
        console.error("Biblioteca MQTT não carregada.");
        atualizarIndicadorMQTT(false, "MQTT indisponível");
        return;
    }

    mqttEmpresa = conexao.empresa;
    const prefixo = `agv/${mqttEmpresa}/`;

    clienteMQTT = mqtt.connect(conexao.url, {
        username: conexao.usuario,
        password: conexao.senha,
        clientId: `painel-${mqttEmpresa}-${Math.random().toString(16).slice(2, 10)}`,
        reconnectPeriod: 3000
    });

    clienteMQTT.on("connect", () => {

        console.log("MQTT conectado à frota.");

        atualizarIndicadorMQTT(true);

        // Só os tópicos da própria empresa. Os eventos vêm em
        // agv/<empresa>/<id>/evento/missao, por isso o curinga "#".
        [
            `${prefixo}+/status/#`,
            `${prefixo}+/evento`,
            `${prefixo}+/evento/#`,
            `${prefixo}+/sistema/#`,
            `${prefixo}frota/controle`
        ].forEach(topico => {

            clienteMQTT.subscribe(topico, { qos: 1 }, erro => {
                if (erro) {
                    console.error("Erro na inscrição MQTT:", topico, erro);
                }
            });
        });

        atualizarPainelCalibracaoQTR();
    });

    clienteMQTT.on("message", (topico, mensagem) => {
        if (!topico.startsWith(prefixo)) return;
        processarMensagemMQTT("agv/" + topico.slice(prefixo.length), mensagem.toString());
    });

    clienteMQTT.on("error", erro => {
        console.error("Erro MQTT:", erro);
        if (/not authori[sz]ed|bad user ?name|bad username or password/i.test(String(erro?.message || ""))) {
            // Usuário ou senha recusados: não adianta insistir a cada 3 s.
            motivoMqtt = "MQTT recusou o acesso";
            clienteMQTT.end(true);
            atualizarIndicadorMQTT(false, motivoMqtt);
            ui.aviso("O broker MQTT recusou o usuário e a senha da empresa. Confira o cadastro em Usuários › MQTT (fornecedor).", "erro");
            return;
        }
        atualizarIndicadorMQTT(false);
    });

    clienteMQTT.on("close", () => {
        atualizarIndicadorMQTT(false, motivoMqtt);
    });
}
function atualizarIndicadorMQTT(conectado, motivo) {
    const dot = document.getElementById("indicadorMqtt");
    const status = document.getElementById("statusMqtt");
    const sideDot = document.getElementById("sidebarMqttDot");
    const sideText = document.getElementById("sidebarMqtt");

    [dot, sideDot].forEach(el => {
        if (!el) return;
        el.classList.toggle("verde", conectado);
        el.classList.toggle("vermelho", !conectado);
    });
    if (status) status.textContent = conectado ? "CONECTADO" : (motivo || "DESCONECTADO").toUpperCase();
    if (sideText) sideText.textContent = conectado ? "MQTT conectado" : (motivo || "MQTT desconectado");

    Object.values(agvs).forEach(agv => agv.mqttConectado = conectado);
    atualizarPainel();
    atualizarPainelCalibracaoQTR();
}

function processarMensagemMQTT(topico, valor) {

    const partes = topico.split("/");

    // agv/{id}/{caminho}
    if (partes.length < 3 || partes[0] !== "agv") {
        return;
    }

    const id = partes[1];
    const agv = agvs[id];
    const caminho = partes.slice(2).join("/");

    // 0.20: mensagens da empresa (agv/<empresa>/frota/controle: pausa e modo devagar)
    if (id === "frota" && !agv) {
        if (typeof FrotaControle !== "undefined") FrotaControle.processar(caminho, valor);
        return;
    }

    // 0.19: Eciton I/O (portas, semáforos, alarme) usa os mesmos tópicos
    if (!agv && typeof Dispositivos !== "undefined" && Dispositivos.processar(id, caminho, valor)) {
        return;
    }

    if (!agv) {
        return;
    }

    const lerJSON = () => {
        try {
            return JSON.parse(valor);
        } catch (_) {
            console.error("JSON inválido em", topico, valor);
            return null;
        }
    };


    // ========================================================
    // EVENTOS
    // ========================================================

    if (caminho === "evento" || caminho.startsWith("evento/")) {

        const eventoCancelamento =
            processarConfirmacaoCancelamentoMissao(agv.id, valor);

        if (!eventoCancelamento) {
            processarEventoMissao(agv.id, valor);
        }

        registrarEventoHistorico(agv.id, valor, caminho);
        try {
            processarEventoPainel(agv, JSON.parse(valor));
        } catch (_) {
            // evento em texto simples
        }
        agendarAtualizacaoTela();
        return;
    }


    // ========================================================
    // SISTEMA
    // ========================================================

    if (caminho.startsWith("sistema/")) {

        if (!agv.sistema) {
            agv.sistema = {};
        }

        agv.sistema[caminho.replace("sistema/", "")] = valor;

        salvarAgvsFrota();
        agendarAtualizacaoTela();
        return;
    }


    // ========================================================
    // STATUS
    // ========================================================

    switch (caminho) {

        case "status/conexao":

            agv.conexao = valor;

            // LWT: o broker avisa na hora quando o ESP cai.
            if (valor === "OFFLINE") {
                agv.online = false;
                agv.ultimoHeartbeat = 0;
            }

            break;


        case "status/ligado":

            if (STATUS_LIGADO.includes(valor)) {
                agv.ligado = valor;
            }

            break;


        case "status/maquina":

            if (ESTADOS_MAQUINA.includes(valor)) {
                agv.maquina = valor;
            }

            break;


        case "status/modo":

            if (MODOS.includes(valor)) {
                agv.modo = valor;
            }

            break;


        case "status/bateria":
            // 0.23: JSON {nivel, pct, v, a, t, saude, ciclos, carregando, carregador, carga, critica, alarme}; antes, só o número
            if (/^\s*\{/.test(valor)) {
                try {
                    const b = JSON.parse(valor);
                    agv.bateriaStatus = Object.assign({ em: Date.now() }, b);
                    agv.bateria = Number.isFinite(Number(b.pct)) && b.pct !== null ? Math.max(0, Math.min(100, Number(b.pct))) : null;
                } catch (e) { /* ignora */ }
            } else if (valor !== "" && !isNaN(Number(valor))) {
                agv.bateria = Math.max(0, Math.min(100, Number(valor)));
                agv.bateriaStatus = { nivel: 1, pct: agv.bateria, em: Date.now() };
            }
            if (typeof BateriaOperacao !== "undefined") BateriaOperacao.aoReceber(agv);
            break;


        case "status/velocidade":

            if (!isNaN(Number(valor))) {
                agv.velocidade = Math.max(0, Number(valor));
            }

            break;


        case "status/sinais": {
            // 0.20: revisão da sinalização da empresa que o AGV está usando
            const r = lerJSON();
            agv.sinaisRev = r && Number.isFinite(Number(r.rev)) ? Number(r.rev) : undefined;
            if (document.getElementById("sinalizacao")?.classList.contains("ativa") && typeof Sinalizacao !== "undefined") Sinalizacao.renderizar();
            break;
        }
        case "status/rotina":

            // Berço e turno (estado no AGV); confere se a rotina dele está igual à do site
            if (valor) {
                const r = lerJSON();
                if (r) {
                    r.recebidoEm = Date.now();
                    agv.rotinaStatus = r;
                    if (typeof sincronizarRotina === "function") sincronizarRotina(agv);
                }
            } else {
                agv.rotinaStatus = null;
            }
            agendarAtualizacaoTela();
            if (document.getElementById("rotina")?.classList.contains("ativa") && typeof renderizarRotina === "function") renderizarRotina();
            break;

        case "status/fila":

            // Fila de missões guardada no AGV, partida automática e saída do ponto
            if (!valor) {
                agv.fila = null;
            } else {
                const f = lerJSON();
                if (f) {
                    f.recebidoEm = Date.now();
                    agv.fila = f;
                    atualizarPendentesFila(agv);
                    if (!f.pedidoPor) agv.pontoBloqueado = null;
                    sincronizarSaidas(agv);
                }
            }
            agendarAtualizacaoTela();
            if (typeof renderizarTrafegoFrota === "function") renderizarTrafegoFrota();
            break;

        case "status/trafego":

            // Zonas que o AGV ocupa (o), reserva (c) e pede (p); m = por que espera.
            if (!valor) {
                agv.trafego = null;
            } else {
                const t = lerJSON();
                if (t) {
                    t.recebidoEm = Date.now();
                    agv.trafego = t;
                }
            }
            if (typeof renderizarTrafegoFrota === "function") renderizarTrafegoFrota();
            break;


        case "status/manutencao":

            // Firmware 0.14: o AGV está (1) ou não (0) em manutenção
            agv.manutencaoAgv = valor === "" ? null : valor === "1";
            if (typeof Manutencao !== "undefined") Manutencao.sincronizar(agv);
            break;


        case "status/heartbeat":

            // O ESP envia o tempo ligado, em segundos.
            if (!isNaN(Number(valor))) {
                agv.heartbeat = Number(valor);
                agv.uptime = Number(valor);
                marcarHeartbeat(id);
                // rotas de saída e rotina desatualizadas (planta nova, AGV novo): manda de novo
                if (agv.fila) sincronizarSaidas(agv);
                if (agv.rotinaStatus && typeof sincronizarRotina === "function") sincronizarRotina(agv);
                if (typeof Manutencao !== "undefined") Manutencao.sincronizar(agv);
            }

            break;


        case "status/missao":

            processarStatusMissao(agv, lerJSON());
            break;


        case "status/posicao":

            processarPosicaoAGV(agv, lerJSON());
            break;


        case "status/progresso":

            processarProgressoAGV(agv, lerJSON());
            agendarAtualizacaoTela();
            return;


        // Compatibilidade com firmwares antigos.
        case "status/estacao": {

            agv.estacaoAtual = valor;
            agv.pontoAtual = valor;
            agv.posicaoConhecida = Boolean(valor);
            break;
        }


        case "status/garra": {

            const garra = lerJSON();

            if (garra) {
                agv.garra = garra;
            }

            break;
        }


        // ====================================================
        // SEGURANÇA
        // ====================================================

        case "status/seguranca/stop":

            if (STATUS_STOP.includes(valor)) {
                agv.stop = valor;
            }

            break;


        case "status/seguranca/emergencia":

            if (STATUS_EMERGENCIA.includes(valor)) {
                const acionada = valor === "ACIONADA";
                if (acionada && !agv.emergencia) agv.emergenciaDesde = Date.now();
                if (!acionada) agv.emergenciaDesde = null;
                agv.emergencia = acionada;
            }

            break;


        case "status/seguranca/rearme":

            if (STATUS_REARME.includes(valor)) {
                agv.aguardandoRearme = valor === "NECESSARIO";
            }

            break;


        case "status/seguranca/barreira":

            if (STATUS_BARREIRA.includes(valor)) {
                agv.barreira = valor;
            }

            break;


        // ====================================================
        // CONFIGURAÇÃO
        // ====================================================

        case "status/configuracao":

            processarConfiguracaoESP(agv, lerJSON());
            break;


        case "status/configuracao/esquema":

            processarEsquemaESP(agv, lerJSON());
            break;


        // ====================================================
        // SENSORES
        // ====================================================

        case "status/sensores/qtr": {

            const dadosQTR = lerJSON();

            if (dadosQTR) {

                const calibracaoAtual =
                    agv.sensores.qtr?.calibracao || {
                        estado: "DESCONHECIDA",
                        calibracaoValida: false,
                        emAndamento: false,
                        mensagem: "Aguardando informações do ESP32",
                        ultimaAtualizacao: 0
                    };

                agv.sensores.qtr = {
                    ...agv.sensores.qtr,
                    ...dadosQTR,
                    calibracao: calibracaoAtual
                };
                registrarLeituraCalibracaoQTR(agv);
            }
            // leituras rápidas: só a tela aberta precisa redesenhar
            agendarAtualizacaoTela();
            return;

            break;
        }


        case "status/qtr/calibracao": {

            const dadosCalibracao = lerJSON();

            if (dadosCalibracao) {

                const estavaCalibrando = agv.sensores.qtr?.calibracao?.emAndamento === true;
                if (dadosCalibracao.emAndamento === true && (!estavaCalibrando || !agv.qtrCalibVisto)) {
                    agv.qtrCalibVisto = { min: Array(8).fill(4095), max: Array(8).fill(0), desde: Date.now() };
                }
                agv.sensores.qtr.calibracao = {
                    estado: String(dadosCalibracao.estado || "DESCONHECIDA"),
                    calibracaoValida: dadosCalibracao.calibracaoValida === true,
                    emAndamento: dadosCalibracao.emAndamento === true,
                    mensagem: String(dadosCalibracao.mensagem || "Status recebido do ESP32"),
                    ultimaAtualizacao: Date.now()
                };
            }

            break;
        }


        case "status/sensores/vl53": {

            const dadosVL53 = lerJSON();

            if (dadosVL53) {
                agv.sensores.vl53 = dadosVL53;
            }

            break;
        }


        case "status/sensores/rfid": {

            const dadosRFID = lerJSON();

            if (dadosRFID && dadosRFID.codigo) {

                const ponto = obterPontoPorRfid(dadosRFID.codigo);

                const nova = agv.sensores.rfid?.sequencia !== dadosRFID.sequencia || agv.sensores.rfid?.ultimo !== dadosRFID.codigo;
                agv.sensores.rfid = {
                    status: "ONLINE",
                    ultimo: dadosRFID.codigo,
                    sequencia: dadosRFID.sequencia,
                    horario: new Date().toLocaleTimeString("pt-BR"),
                    quando: Date.now(),
                    resultado: ponto ? "CADASTRADO" : "NÃO CADASTRADO",
                    estacao: ponto ? ponto.id : "--"
                };
                if (nova) {
                    // 0.20: o Escanear e a corrida das tags (editor) esperam a próxima leitura
                    document.dispatchEvent(new CustomEvent("rfid-lida", { detail: { agv: id, codigo: dadosRFID.codigo, sequencia: dadosRFID.sequencia, quando: Date.now() } }));
                    if (!Array.isArray(agv.rfidHistorico)) agv.rfidHistorico = [];
                    agv.rfidHistorico.unshift({ codigo: dadosRFID.codigo, quando: Date.now() });
                    agv.rfidHistorico.length = Math.min(agv.rfidHistorico.length, 20);
                }
            }

            break;
        }


        // ====================================================
        // FIRMWARE 0.7: LEDS, PAINEL, DIAGNÓSTICO E AUTOTESTE
        // ====================================================

        case "status/leds":

            agv.leds = valor;
            break;


        case "status/entradas":

            agv.entradas = Number(valor);
            break;


        // 0.25: alarme com causa e porta, monitor de I/O e medição de escala
        case "status/alarme": {
            const alarme = lerJSON();
            if (alarme) agv.alarme = Object.assign(alarme, { recebido: Date.now() });
            break;
        }

        case "status/io": {
            const io = lerJSON();
            if (io) {
                agv.io = { g: Number(io.g), x: Number(io.x) >>> 0, recebido: Date.now() };
                if (typeof MonitorIO !== "undefined") MonitorIO.atualizar(agv);
            }
            return;   // vem ~6x/s: não salva a frota nem redesenha tudo
        }

        case "status/io/mapa": {
            const mapa = lerJSON();
            if (mapa && Array.isArray(mapa.portas)) agv.ioMapa = mapa.portas;
            break;
        }

        case "status/medicao": {
            const medicao = lerJSON();
            if (medicao && typeof Escala !== "undefined") Escala.registrarMedicao(agv.id, medicao);
            return;
        }


        case "status/diagnostico": {

            const diagnostico = lerJSON();

            if (diagnostico) {
                agv.diagnostico = diagnostico;
                agv.diagnosticoRecebido = Date.now();
                guardarHistoricoDiagnostico(agv, diagnostico);
                if (typeof diagnostico.leds === "string") agv.leds = diagnostico.leds;
                if (typeof diagnostico.entradas === "number") agv.entradas = diagnostico.entradas;
            }

            break;
        }


        case "status/autoteste": {

            const autoteste = lerJSON();

            if (autoteste && Array.isArray(autoteste.itens)) {
                const esperado = Boolean(agv.autotesteRodando);
                agv.autoteste = Object.assign(autoteste, { recebido: Date.now() });
                agv.autotesteRodando = null;
                if (esperado) {
                    const r = autoteste.resultado;
                    ui.aviso(`Autoteste do AGV ${agv.id}: ${r === "FALHA" ? "reprovado" : r === "AVISO" ? "aprovado com avisos" : "aprovado"}.`,
                        r === "FALHA" ? "erro" : r === "AVISO" ? "aviso" : "sucesso");
                }
            }

            break;
        }


        default:
            break;
    }

    salvarAgvsFrota();
    agendarAtualizacaoTela();
}
function registrarEventoHistorico(agvId, mensagem, caminho = "evento") {

    const agv = agvs[agvId];

    if (!agv) {
        return;
    }

    if (!Array.isArray(agv.historico)) {
        agv.historico = [];
    }

    let dados = mensagem;

    try {
        dados = JSON.parse(mensagem);
    } catch (_) {
        // Evento simples em texto
    }

    // evento/seguranca -> "seguranca"; o firmware 0.6 também manda o campo "categoria"
    const categoria =
        (dados && typeof dados === "object" && dados.categoria) ||
        (caminho.startsWith("evento/") ? caminho.slice(7) : "missao");

    agv.historico.unshift({
        data: new Date().toISOString(),
        categoria,
        evento: dados
    });
    if (typeof Registro !== "undefined") Registro.evento(agv.id, dados, categoria);
    if (typeof Atividade !== "undefined") { try { Atividade.eventoAgv(agv.id, dados, categoria); } catch (e) { /* ignora */ } }

    // Troca de broker: avisa quem está olhando
    const nomeEvento = dados && typeof dados === "object" ? dados.evento : "";
    if (/^BROKER_(TROCADO|FALHOU|RECUSADO)$/.test(nomeEvento || "")) {
        ui.aviso(`${agv.nome || agv.id}: ${tituloEvento(dados)}${dados.mensagem ? ". " + dados.mensagem : ""}`,
            nomeEvento === "BROKER_TROCADO" ? "sucesso" : "erro");
    }

    // Limita o histórico local para não crescer sem fim.
    if (agv.historico.length > 1000) {
        agv.historico.length = 1000;
    }

    salvarAgvsFrota();
}

// AGV virtual: comandos vão direto para o firmware simulado no navegador.
function canalDisponivel(agv) {
    return Boolean(agv && agv.virtual) || Boolean(clienteMQTT && clienteMQTT.connected);
}

function publicar(caminho, mensagem, id = agvSelecionado, qos = 1) {

    if (id && agvs[id]?.virtual && typeof AgvVirtual !== "undefined") {
        const r = AgvVirtual.receberComando(id, caminho, String(mensagem));
        if (r !== false && typeof Atividade !== "undefined") { try { Atividade.comando(id, caminho, mensagem); } catch (e) { /* ignora */ } }
        return r;
    }

    if (window.Nuvem && !Nuvem.podePublicar(caminho)) return false;

    if (!clienteMQTT || !clienteMQTT.connected || !id) {
        console.error(
            "MQTT não conectado ou AGV não selecionado."
        );
        return false;
    }

    const topico = gerarTopico(id, caminho);
    // 0.26: comando que uma pessoa mandou (parar, rearmar, partida...) entra em "quem fez o quê"
    if (typeof Atividade !== "undefined") { try { Atividade.comando(id, caminho, mensagem); } catch (e) { /* ignora */ } }

    if (qos > 0) {
        console.log("PUBLICANDO:", topico, mensagem);
    }

    clienteMQTT.publish(
        topico,
        String(mensagem),
        { qos },
        erro => {

            if (erro) {
                console.error(
                    "Erro ao publicar MQTT:",
                    erro
                );
                return;
            }

        }
    );

    return true;
}




/* ============================================================
   ESTADO RESUMIDO DE UM AGV (cores da frota e do mapa)
   ============================================================ */

// chave: missao | pronto | atencao | falha | emergencia | offline | desligado
function categoriaEstadoAGV(agv) {
    if (agv && typeof Manutencao !== "undefined" && Manutencao.ativa(agv)) {
        return { chave: "manutencao", texto: "EM MANUTENÇÃO", curto: "MANUTENÇÃO", filtro: "manutencao" };
    }
    if (!agv || !agv.online) {
        return { chave: "offline", texto: "OFFLINE", curto: "OFFLINE", filtro: "offline" };
    }
    if (agv.emergencia || agv.maquina === "EMERGENCIA") {
        return { chave: "emergencia", texto: "EMERGÊNCIA", curto: "EMERGÊNCIA", filtro: "falha" };
    }
    if (agv.maquina === "PARADO" || agv.barreira === "FALHA_LEITURA") {
        return { chave: "falha", texto: "FALHA", curto: "FALHA", filtro: "falha" };
    }
    if (agv.estadoMissao === "ERRO") {
        return { chave: "falha", texto: "ERRO NA MISSÃO", curto: "ERRO", filtro: "falha" };
    }
    if (agv.aguardandoRearme) {
        return { chave: "atencao", texto: "AGUARDANDO REARME", curto: "REARME", filtro: "atencao" };
    }
    // 0.26.1: obstáculo à frente em qualquer modo (antes, no automático sem missão aparecia PRONTO,
    // mas o Atta não sai: o START MISSÃO só vale com a frente livre)
    if (agv.maquina === "AGUARDANDO_OBSTACULO" || (agv.barreira === "INVADIDA" && agv.ligado === "LIGADO")) {
        return { chave: "atencao", texto: "OBSTÁCULO À FRENTE", curto: "OBSTÁCULO", filtro: "atencao" };
    }
    if (agv.estadoMissao === "INTERROMPIDA") {
        return { chave: "atencao", texto: "MISSÃO PARADA", curto: "PARADA", filtro: "atencao" };
    }
    if (agv.estadoMissao === "AGUARDANDO_CONFIRMACAO") {
        return { chave: "atencao", texto: "AGUARDA CONFIRMAÇÃO", curto: "CONFIRMAR", filtro: "atencao" };
    }
    if (agv.estadoMissao === "EM_EXECUCAO") {
        return { chave: "missao", texto: "EM MISSÃO", curto: "EM MISSÃO", filtro: "missao" };
    }
    if (agv.estadoMissao === "CARREGADA") {
        return { chave: "missao", texto: "MISSÃO PRONTA", curto: "PRONTA", filtro: "missao" };
    }
    if (agv.ligado !== "LIGADO") {
        return { chave: "desligado", texto: "DESLIGADO", curto: "DESLIGADO", filtro: "pronto" };
    }
    if (agv.modo === "MANUAL") {
        return { chave: "pronto", texto: "MANUAL", curto: "MANUAL", filtro: "pronto" };
    }
    return { chave: "pronto", texto: "PRONTO", curto: "PRONTO", filtro: "pronto" };
}

const CLASSE_CARD_ESTADO = {
    missao: "estado-missao", pronto: "estado-pronto", atencao: "estado-atencao", falha: "estado-falha",
    emergencia: "estado-falha emergencia", offline: "estado-offline", desligado: "estado-offline", manutencao: "estado-manutencao"
};

function textoModoAGV(agv) {
    if (!agv.online) return agv.ultimoHeartbeat ? `visto ${tempoRelativo(agv.ultimoHeartbeat)}` : "nunca conectou";
    return agv.modo === "MANUAL" ? "Manual" : "Automático";
}

function tempoRelativo(instante) {
    const s = Math.max(0, Math.round((Date.now() - instante) / 1000));
    if (s < 5) return "agora";
    if (s < 60) return `há ${s} s`;
    if (s < 3600) return `há ${Math.round(s / 60)} min`;
    if (s < 86400) return `há ${Math.round(s / 3600)} h`;
    return `há ${Math.round(s / 86400)} dias`;
}

function tempoDecorrido(instante) {
    const s = Math.max(0, Math.floor((Date.now() - instante) / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function rotuloSinal(agv) {
    if (!agv.online || !agv.ultimoHeartbeat) return "--";
    const rssi = Number(agv.diagnostico?.rssi);
    const idade = ((Date.now() - agv.ultimoHeartbeat) / 1000).toFixed(1).replace(".", ",");
    return Number.isFinite(rssi) && rssi < 0 ? `${rssi} dBm · ${idade} s` : `${idade} s`;
}

