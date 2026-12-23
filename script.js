/* ============================================================
   FROTA - DADOS DOS AGVS
   ============================================================ */

function criarAGV(id, nome) {

    return {

        // ========================================================
        // IDENTIFICAÇÃO
        // ========================================================

        id: id,
        nome: nome,

        // ========================================================
        // CONEXÃO / ESTADO
        // ========================================================

        ligado: "DESLIGADO",

        mqttConectado: false,
        online: false,
        demoOnline: false,

        // ========================================================
        // SEGURANÇA
        // ========================================================

        emergencia: false,
        aguardandoRearme: false,

        stop: "NORMAL",
        barreira: "LIVRE",

        // ========================================================
        // ESTADO DA MÁQUINA
        // ========================================================

        maquina: "DESLIGADO",
        modo: "AUTOMATICO",

        // ========================================================
        // POSIÇÃO / MOVIMENTO
        // ========================================================

        pontoAtual: null,
        estacaoAtual: null,
        destino: null,

        x: 0,
        y: 0,

        orientacao: 0,

        bateria: null,
        velocidade: 0,

        // ========================================================
        // MISSÃO
        // ========================================================

        estadoMissao: "AGUARDANDO",
        progresso: 0,

        heartbeat: 0,
        ultimoHeartbeat: null,

        // Missão selecionada pelo operador
        missaoSelecionada: null,

        // Missão carregada no ESP
        missaoCarregada: null,

        // Etapa informada pelo ESP
        etapaMissao: null,

        // Missão atualmente em execução
        missaoAtual: null,

        // Fila de missões: mora no AGV (status/fila)
        fila: null,

        // ========================================================
        // SENSORES
        // ========================================================

        sensores: {

            vl53: {

                sensor1: {
                    distancia: 0,
                    estado: "LIVRE"
                },

                sensor2: {
                    distancia: 0,
                    estado: "LIVRE"
                }
            },

            qtr: {
    sensores: [],
    posicao: 0,
    erro: 0,
    correcao: 0,

    calibracao: {
        estado: "DESCONHECIDA",
        calibracaoValida: false,
        emAndamento: false,
        mensagem: "Aguardando informações do ESP32",
        ultimaAtualizacao: 0
     }
    },

            rfid: {

                status: "OFFLINE",
                ultimo: "--",
                horario: "--",
                resultado: "--",
                estacao: "--"
            }
        },

        // ========================================================
        // CONFIGURAÇÃO
        // ========================================================

        configuracao: {},

        // ========================================================
        // SISTEMA
        // ========================================================

        sistema: {},

        // ========================================================
        // HISTÓRICO
        // ========================================================

        historico: []
    };
}

const agvsSalvos = localStorage.getItem("agvsFrota");

const agvs = agvsSalvos
    ? JSON.parse(agvsSalvos)
    : {
        "01": criarAGV("01", "JOÃO"),
        "02": criarAGV("02", "DIOGO"),
        "03": criarAGV("03", "MARIA")
    };
// Com a nuvem, a frota é a cadastrada no banco para a empresa.
if (window.Nuvem) Nuvem.ajustarFrota(agvs, criarAGV);
setTimeout(() => { try { localStorage.setItem("agvs016", "1"); } catch (e) { /* ignora */ } }, 0);
Object.values(agvs).forEach(agv => prepararAgv(agv));
function prepararAgv(agv) {

    // A fila agora mora no AGV (0.11): a antiga, do navegador, sai.
    delete agv.filaMissoes;
    delete agv.filaMissoesSuspensa;
    agv.fila = null;
    agv.filaPendentes = [];
    agv.rotinaStatus = null;   // vem do AGV (status/rotina)

    if (!("missaoSelecionada" in agv)) {
        agv.missaoSelecionada = null;
    }

    // 0.16: o protótipo virou Atta E-O ("atta-g-o" agora é a família de garras)
    if (!window.Nuvem?.emNuvem?.() && agv.modelo === "atta-g-o" && !localStorage.getItem("agvs016")) agv.modelo = "atta-e-o";

    if (!("missaoAtual" in agv)) {
        agv.missaoAtual = null;
    }

    if (!("pontoAtual" in agv)) {
        agv.pontoAtual = null;
    }
    if (!("missaoCarregada" in agv)) {
    agv.missaoCarregada = null;
}

if (!("etapaMissao" in agv)) {
    agv.etapaMissao = null;
}

if (!("orientacao" in agv)) {
    agv.orientacao = 0;
}

if (!("configuracao" in agv)) {
    agv.configuracao = {};
}

if (!("sistema" in agv)) {
    agv.sistema = {};
}

if (!Array.isArray(agv.historico)) {
    agv.historico = [];
}

if (agv.bateria === 100) {
    agv.bateria = null;
}

// Estados transitórios não devem sobreviver a um recarregamento.
agv.carregamentoPendente = null;
agv.online = false;
agv.autotesteRodando = null;
agv._poseDesenho = null;
agv.qtrCalibVisto = null;
if (!Array.isArray(agv.rfidHistorico)) agv.rfidHistorico = [];
if (!agv.sensores) {
    agv.sensores = {
        vl53: {
            sensor1: {
                distancia: 0,
                estado: "LIVRE"
            },
            sensor2: {
                distancia: 0,
                estado: "LIVRE"
            }
        },

        qtr: {
            sensores: [],
            posicao: 0,
            erro: 0,
            correcao: 0
        },

        rfid: {
            status: "OFFLINE",
            ultimo: "--",
            horario: "--",
            resultado: "--",
            estacao: "--"
        }
    };
}

}

// 0.37: a frota mudou em outra tela (Atta novo, removido, nome, modelo): troca no lugar
window.aoMudarFrota = lista => {
    if (!window.ecitonScriptsProntos) return;   // a próxima sincronia pega
    const ids = new Set(lista.map(a => a.id));
    const saiu = [], entrou = [];
    Object.keys(agvs).forEach(id => {
        if (agvs[id].virtual || ids.has(id)) return;
        delete agvs[id]; saiu.push(id);
        if (agvSelecionado === id) { agvSelecionado = null; voltarFrota(); }
    });
    lista.forEach(a => {
        if (!agvs[a.id] || agvs[a.id].virtual) { agvs[a.id] = criarAGV(a.id, a.nome); prepararAgv(agvs[a.id]); entrou.push(a.id); }
        const g = agvs[a.id];
        g.nome = a.nome; g.modelo = a.modelo || null; g.serie = a.serie || "";
        if (a.rotina && Object.keys(a.rotina).length) g.rotina = a.rotina;
    });
    salvarAgvsFrotaAgora();
    try { renderizarFrota(); atualizarIdentificacaoAGV(); if (typeof atualizarPainel === "function") atualizarPainel(); } catch (e) { console.warn(e); }
    ui.aviso(`Frota atualizada (mudou em outra tela)${entrou.length ? ": entrou " + entrou.join(", ") : ""}${saiu.length ? (entrou.length ? "; " : ": ") + "saiu " + saiu.join(", ") : ""}.`, "info");
};

// 0.37: as missões mudaram em outra tela: troca a lista no lugar (a missão aberta no editor fica)
window.aoMudarMissoes = lista => {
    if (!window.ecitonScriptsProntos) return;
    const aberta = missaoEmEdicao && missaoEmEdicao.id;
    const local = aberta ? missoes.find(m => m.id === aberta) : null;
    missoes.splice(0, missoes.length, ...lista.map(m => (aberta && m.id === aberta && local) ? local : m));
    try { localStorage.setItem("missoesAGV", JSON.stringify(missoes)); } catch (e) { /* cheio */ }
    try { renderizarListaMissoes(); } catch (e) { console.warn(e); }
    const remota = aberta ? lista.find(m => m.id === aberta) : null;
    ui.aviso(aberta && remota && JSON.stringify(remota) !== JSON.stringify(local) ? `As missões mudaram em outra tela. A ${aberta}, aberta aqui, também mudou lá: ao salvar, vale a sua versão.` : "Missões atualizadas (mudaram em outra tela).", "info");
};
/* ============================================================
   PLANTA
   ============================================================ */

let agvEmEdicao = null;
let agvSelecionado = null;
let clienteMQTT = null;
let joystickAtivo = false;
let rotacaoAtiva = false;
/* ============================================================
   MISSÕES
   ============================================================ */

let missaoEmEdicao = null;
let etapaEmEdicao = null;


/* ============================================================
   BANCO DE MISSÕES
   ============================================================ */

const missoesSalvas =
    localStorage.getItem("missoesAGV");


const missoes =
    missoesSalvas
        ? JSON.parse(missoesSalvas)
        : [];
// ============================================================
// EXECUÇÃO DAS MISSÕES
// ============================================================

// Cada AGV possui sua própria execução
const execucoesMissoes = {};

// ============================================================
// CONTROLE DE CANCELAMENTO DE MISSÕES
// ============================================================

const cancelamentosMissaoPendentes = {};

const TEMPO_LIMITE_CANCELAMENTO_MS = 10000;
// Grava no máximo uma vez por segundo: o ESP publica dezenas de
// mensagens por segundo e cada gravação serializa a frota inteira.
var timerSalvarAgvs = null;

// Grava na hora (ao fechar a página o temporizador não chegaria a rodar)
function salvarAgvsFrotaAgora() {
    if (timerSalvarAgvs) {
        clearTimeout(timerSalvarAgvs);
        timerSalvarAgvs = null;
    }
    try {
        localStorage.setItem("agvsFrota", JSON.stringify(agvs));
    } catch (erro) {
        console.error("Não foi possível salvar a frota:", erro);
    }
}

window.addEventListener("pagehide", salvarAgvsFrotaAgora);
window.addEventListener("beforeunload", salvarAgvsFrotaAgora);

function salvarAgvsFrota() {

    if (timerSalvarAgvs) {
        return;
    }

    timerSalvarAgvs = setTimeout(() => {

        timerSalvarAgvs = null;

        try {
            localStorage.setItem("agvsFrota", JSON.stringify(agvs));
        } catch (erro) {
            console.error("Não foi possível salvar a frota:", erro);
        }

    }, 1000);
}


// 0.40: o que o gerador de missões dos fluxos precisa: os postos (com os fluxos) e a planta publicada
function contextoFluxos() {
    return { postos: window.Nuvem ? Nuvem.postos() : [], planta: typeof plantaPublicada === "function" ? plantaPublicada() : null };
}

function obterMissaoPorId(id) {

    if (!id) {
        return null;
    }

    // 0.20: "Ir para o ponto" (missão temporária, não fica na lista)
    if (typeof FrotaControle !== "undefined" && FrotaControle.missaoTemporaria(id)) return FrotaControle.missaoTemporaria(id);
    // 0.23: ir carregar (a guia Baterias manda o Atta para um carregador)
    const carga = /^CARGA-(.+)$/.exec(String(id));
    if (carga) return { id: String(id), nome: `Ir carregar em ${carga[1]}`, prioridade: 2, etapas: [{ tipo: "IR_PARA", destino: carga[1], exato: true }] };
    // 0.23: sair do carregador e voltar ao berço (alguém precisa do carregador)
    const casa = /^CASA-(.+)$/.exec(String(id));
    if (casa) return { id: String(id), nome: `Voltar ao berço ${casa[1]}`, prioridade: 2, etapas: [{ tipo: "IR_PARA", destino: casa[1], exato: true }] };

    // 0.40: ordem de frota (OF-<ponto>): ir para um berço, uma espera ou uma estação depois da missão atual
    const ordem = /^OF-(.+)$/.exec(String(id));
    if (ordem) {
        const pl = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        const no = pl ? (pl.nos || []).find(n => n.id === ordem[1]) : null;
        if (!no) return null;
        const tipo = { BERCO: "berço", ESPERA: "espera", ESTACAO: "estação" }[no.tipo] || "ponto";
        return { id: String(id), nome: `Ordem de frota: ir para ${tipo} ${no.nome || no.id}`, prioridade: 0, ordemFrota: true, etapas: [{ tipo: "IR_PARA", destino: no.id, exato: true }] };
    }
    // 0.39: a viagem do almoxarifado (VG<viagem>-<n>) é montada na hora pelo carrinho de rota
    if (/^VG\d+-\d+$/.test(String(id))) return typeof Almox !== "undefined" ? Almox.missaoDaViagem(id) : null;
    // 0.40: as missões dos fluxos dos postos (F<n>-<variante>) também são montadas na hora
    if (typeof Fluxos !== "undefined" && Fluxos.ehGerada(id)) return Fluxos.missao(id, contextoFluxos());

    const missoesSalvas =
        localStorage.getItem("missoesAGV");

    const missoesDisponiveis =
        missoesSalvas
            ? JSON.parse(missoesSalvas)
            : [];

    if (!Array.isArray(missoesDisponiveis)) {
        return null;
    }

    return (
        missoesDisponiveis.find(
            missao => missao.id === id
        ) || null
    );
}






function gerarIdMissao() {
    const numeros = missoes
        .map(missao => Number(String(missao.id).replace(/^M/, "")))
        .filter(numero => Number.isFinite(numero));
    const maior = numeros.length ? Math.max(...numeros) : 0;
    return `M${String(maior + 1).padStart(3, "0")}`;
}

function salvarMissoesNoNavegador() {
    try {
        localStorage.setItem("missoesAGV", JSON.stringify(missoes));
    } catch (erro) {
        ui.aviso("Não foi possível salvar as missões neste navegador (espaço cheio).", "erro");
    }
    if (window.Nuvem) Nuvem.salvarMissoes(missoes);
}


/* ============================================================
   DESCRIÇÃO E ESTIMATIVA DE UMA MISSÃO
   ============================================================ */

const ICONES_ETAPA = {
    IR_PARA: ["local", "cor-ir", "Ir para"],
    AGUARDAR: ["relogio", "cor-aguardar", "Aguardar"],
    AGUARDAR_CONFIRMACAO: ["confirmar", "cor-confirmar", "Confirmação"],
    CARREGAR: ["subir", "cor-carregar", "Pegar carga"],
    DESCARREGAR: ["descer", "cor-descarregar", "Entregar carga"],
    // 0.38
    ESPERAR_SINAL: ["relogio", "cor-aguardar", "Esperar sinal"],
    ACIONAR: ["enviar", "cor-confirmar", "Acionar saída"],
    AVISAR: ["info", "cor-confirmar", "Avisar o posto"]
};

function nomeCurtoDestino(id) {
    const planta = plantaPublicada();
    const estacao = Planta.estacaoPorId(planta, id);
    if (estacao) return estacao.nome || estacao.id;
    const no = Planta.noPorId(planta, id);
    if (no) {
        const daEstacao = Planta.estacaoDoNo(planta, no);
        return daEstacao ? (daEstacao.nome || daEstacao.id) : (no.nome || no.id);
    }
    return id || "?";
}

function resumoMissao(missao) {
    const partes = (missao.etapas || []).map(e => {
        switch (e.tipo) {
            case "IR_PARA": return nomeCurtoDestino(e.destino);
            case "AGUARDAR": return `aguardar ${e.tempo} s`;
            case "AGUARDAR_CONFIRMACAO": return "confirmar";
            case "CARREGAR": return "carregar";
            case "DESCARREGAR": return "descarregar";
            case "ESPERAR_SINAL": return `sinal ${e.sinal || ""}`.trim();
            case "ACIONAR": return `acionar ${e.saida || ""}`.trim();
            case "AVISAR": return "avisar";
            default: return e.tipo;
        }
    });
    return partes.join(" → ") || "sem etapas";
}

// Ponto de partida para a estimativa: o AGV selecionado (se a posição é
// conhecida) ou o primeiro destino da missão.
function partidaEstimativa(missao) {
    const planta = plantaPublicada();
    const agv = agvAtual();
    if (agv && agv.posicaoConhecida && agv.pontoAtual && Planta.noPorId(planta, agv.pontoAtual)) {
        return { ponto: agv.pontoAtual, orientacao: Number(agv.orientacao) || 0, texto: `saindo de onde o AGV ${agv.id} está` };
    }
    const primeira = (missao.etapas || []).find(e => e.tipo === "IR_PARA");
    if (!primeira) return null;
    const candidatos = Planta.candidatosDestino(planta, primeira.destino);
    const no = candidatos?.nos?.[0];
    if (!no) return null;
    return { ponto: no.id, orientacao: no.orientacaoChegada ?? 0, texto: `a partir de ${nomeCurtoDestino(primeira.destino)}` };
}

function estimarMissao(missao) {
    const planta = plantaPublicada();
    const r = { distancia: 0, tempo: 0, manobras: 0, laterais: 0, zonasLentas: [], compilada: null, erro: "", partida: null, etapasCompiladas: [] };
    if (!missao || !(missao.etapas || []).length) return r;
    const anda = missao.etapas.some(e => e.tipo === "IR_PARA");
    const partida = anda ? partidaEstimativa(missao) : { ponto: null, orientacao: 0, texto: "" };
    r.partida = partida;
    if (anda && !partida) {
        r.erro = "Algum destino não existe na planta publicada.";
        return r;
    }
    const resultado = Planta.compilarMissao(planta, missao, partida);
    if (!resultado.sucesso) {
        r.erro = resultado.erro;
        return r;
    }
    r.compilada = resultado.pacote;
    const velocidadePadrao = 0.06;
    resultado.pacote.etapas.forEach(etapa => {
        if (etapa.tipo === "MOVIMENTO") {
            let frente = etapa.orientacaoInicial;
            etapa.trechos.forEach(t => {
                const lateral = t.tipo === "LATERAL";
                const alvo = lateral ? t.orientacao : t.angulo;
                if (Math.abs(Planta.calcularGiro(frente, alvo)) > 1) {
                    r.manobras++;
                    r.tempo += Math.abs(Planta.calcularGiro(frente, alvo)) / 30;
                }
                frente = alvo;
                r.distancia += Number(t.comprimento) || 0;
                const v = lateral ? 0.03 : (t.velocidade || velocidadePadrao);
                r.tempo += (Number(t.comprimento) || 0) / v + 2;
                if (lateral) r.laterais++;
                if (t.velocidade && t.velocidade < velocidadePadrao) r.zonasLentas.push(t.velocidade);
            });
            if (etapa.orientacaoChegada >= 0 && Math.abs(Planta.calcularGiro(frente, etapa.orientacaoChegada)) > 1) {
                r.manobras++;
                r.tempo += Math.abs(Planta.calcularGiro(frente, etapa.orientacaoChegada)) / 30;
            }
        } else if (etapa.tipo === "AGUARDAR") {
            r.tempo += Number(etapa.tempo) || 0;
        } else if (etapa.tipo === "CARREGAR" || etapa.tipo === "DESCARREGAR") {
            r.tempo += 8;
        }
        r.etapasCompiladas[etapa.indice] = etapa;
    });
    return r;
}

function formatarTempoEstimado(segundos) {
    if (!(segundos > 0)) return "--";
    if (segundos < 90) return `~${Math.round(segundos)} s`;
    return `~${Math.round(segundos / 60)} min`;
}

function usoDaMissao(id) {
    const usos = [];
    Object.values(agvs).forEach(agv => {
        if (agv.missaoAtual === id) usos.push(`em execução no AGV ${agv.id}`);
        else if (agv.missaoCarregada === id) usos.push(`carregada no AGV ${agv.id}`);
        else if ((agv.fila?.itens || []).some(i => i.id === id)) usos.push(`na fila do AGV ${agv.id}`);
    });
    return usos;
}


/* A TELA DE MISSÕES (lista, editor no mapa, modelos) fica em missoes-tela.js (0.38) */


const STATUS_LIGADO = ["LIGADO", "DESLIGADO"];
const ESTADOS_MAQUINA = [
    "DESLIGADO",
    "PRONTO",
    "MANUAL",
    "AUTOMATICO",
    "MISSAO",
    "PARADO",
    "EMERGENCIA",
    "AGUARDANDO_REARME",
    "AGUARDANDO_OBSTACULO",
    "AGUARDANDO_MODO"
];
const MODOS = ["MANUAL", "AUTOMATICO"];
const ESTADOS_MISSAO = [
    "AGUARDANDO",
    "CARREGADA",
    "EM_EXECUCAO",
    "AGUARDANDO_CONFIRMACAO",
    "INTERROMPIDA",
    "CONCLUIDA",
    "CANCELADA",
    "ERRO"
];
const STATUS_STOP = ["NORMAL", "ACIONADO"];
const STATUS_EMERGENCIA = ["NORMAL", "ACIONADA"];
const STATUS_REARME = ["LIBERADO", "NECESSARIO"];
const STATUS_BARREIRA = ["LIVRE", "INVADIDA", "FALHA_LEITURA"];
const TOPICOS = {

    // ============================================================
    // ESP → FRONTEND
    // STATUS
    // ============================================================

    status: {

        ligado: "status/ligado",
        maquina: "status/maquina",
        modo: "status/modo",

        bateria: "status/bateria",
        velocidade: "status/velocidade",

        estacao: "status/estacao",
        destino: "status/destino",
    

        estadoMissao: "status/estado_missao",
        progresso: "status/progresso",
        heartbeat: "status/heartbeat",

        // --------------------------------------------------------
        // SEGURANÇA
        // --------------------------------------------------------

        seguranca: {

            stop: "status/seguranca/stop",
            emergencia: "status/seguranca/emergencia",
            rearme: "status/seguranca/rearme",
            barreira: "status/seguranca/barreira"
        },

        // --------------------------------------------------------
        // SENSORES
        // --------------------------------------------------------

        sensores: {

            vl53: {
                sensor1: "status/sensores/vl53/1",
                sensor2: "status/sensores/vl53/2"
            },

            qtr: "status/sensores/qtr",

            rfid: "status/sensores/rfid"
        },

        // --------------------------------------------------------
        // MISSÃO
        // --------------------------------------------------------

        missao: {

            id: "status/missao/id",
            etapa: "status/missao/etapa"
        },

        // --------------------------------------------------------
        // CONFIGURAÇÃO
        // --------------------------------------------------------

        configuracao: "status/configuracao"
    },

    // ============================================================
    // FRONTEND → ESP
    // COMANDOS
    // ============================================================

    
   comando: {
    start: "comando/start",
    stop: "comando/stop",
    rearme: "comando/rearme",
    modo: "comando/modo",
    manual: "comando/manual",

    configuracao: "comando/configuracao",

    garraMovimento: "comando/garra/movimento",
    garraParar: "comando/garra/parar",
    carregarMissao: "comando/carregar_missao",
    fila: "comando/fila",
    filaAdicionar: "comando/fila/adicionar",
    saidas: "comando/saidas",
    confirmarEtapa: "comando/confirmar_etapa",
    cancelarMissao: "comando/cancelar_missao",
    definirPosicao: "comando/definir_posicao",
    calibracaoQtr: "comando/calibracao_qtr",
    calibracaoMecanica: "comando/calibracao_mecanica",
    ota: "comando/ota",
    autoteste: "comando/autoteste",
    bateria: "comando/bateria",   // 0.23
    desvio: "comando/desvio"      // 0.23
   },


    // ============================================================
    // ESP → FRONTEND
    // EVENTOS
    // ============================================================

    evento: "evento",

    // ============================================================
    // ESP → FRONTEND
    // SISTEMA
    // ============================================================

    sistema: {

        versao: "sistema/versao",
        ip: "sistema/ip",
        uptime: "sistema/uptime"
    }
};
/*
   O endereço, o usuário e a senha do MQTT não ficam no código: vêm da
   empresa, depois do login (Nuvem.conexaoMqtt). Tópicos no broker:
   agv/<empresa>/<id>/... ; dentro do site o resto do código usa
   agv/<id>/... (o prefixo da empresa é tirado ao receber).
*/
let mqttEmpresa = null;
let motivoMqtt = null;   // por que está desconectado (mostrado no menu)


function agvAtual() {
    return agvs[agvSelecionado];
}

function gerarTopico(id, caminho) {
    return `agv/${mqttEmpresa}/${id}/${caminho}`;
}

function marcarHeartbeat(id) {
    const agv = agvs[id];
    if (!agv) return;
    agv.ultimoHeartbeat = Date.now();
    agv.online = true;
}

function atualizarOnline() {
    const agora = Date.now();
    Object.values(agvs).forEach(agv => {
        if (agv.demoOnline) return;
        agv.online = agv.ultimoHeartbeat > 0 && (agora - agv.ultimoHeartbeat < 5000);
    });
    renderizarFrota();
    agendarAtualizacaoTela();
}
