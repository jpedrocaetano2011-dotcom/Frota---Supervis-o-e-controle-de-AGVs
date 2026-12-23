/* script-controle.js (0.37: era parte do script.js): controle manual, cadastro dos Atta, garra,
   watchdog, calibração, missão atual, sensores, diagnóstico e a inicialização (por último). */
/* ============================================================
   JOYSTICK MANUAL
   ============================================================ */

// Limites físicos do AGV
const VX_MAX = 0.10;   // velocidade longitudinal máxima (m/s)
const VY_MAX = 0.10;   // velocidade lateral máxima (m/s)
const W_MAX = 0.524;   // velocidade angular máxima (rad/s) ≈ 30°/s

// Valores internos normalizados de -1 a +1
let comandoManual = { vx: 0, vy: 0, w: 0 };

function obterEscalaVelocidade() {
    const slider = document.getElementById("sliderVelocidade");
    return slider ? Number(slider.value) / 100 : 0.5;
}

function manualPermitido() {
    const agv = agvAtual();
    return Boolean(agv) && condicoesManual(agv).every(c => c.ok);
}

function iniciarJoystick(event) {
    if (!manualPermitido()) {
        if (agvAtual()) ui.aviso("Controle manual bloqueado: veja as condições no alto da tela.", "aviso");
        return;
    }
    joystickAtivo = true;
    const joystick = document.getElementById("joystick");
    joystick?.classList.add("ativo");
    try { joystick?.setPointerCapture(event.pointerId); } catch (e) { /* ignora */ }
    atualizarJoystick(event);
    atualizarControleManual();
}

function moverJoystick(event) {
    if (joystickAtivo) atualizarJoystick(event);
}

// Desenha o "botão" do joystick (coordenadas do SVG 300 × 300)
function desenharJoystick(dxNorm, dyNorm) {
    const raio = 108;
    const x = 150 + dxNorm * raio, y = 150 + dyNorm * raio;
    document.getElementById("joystickKnob")?.setAttribute("transform", `translate(${x} ${y})`);
    document.getElementById("joystickLinha")?.setAttribute("d", `M150 150 L${x} ${y}`);
}

function finalizarJoystick() {
    if (!joystickAtivo && !comandoManual.vx && !comandoManual.vy) return;
    const agv = agvAtual();
    joystickAtivo = false;
    comandoManual.vx = 0;
    comandoManual.vy = 0;
    document.getElementById("joystick")?.classList.remove("ativo");
    desenharJoystick(0, 0);
    // Parada como melhor esforço: o ESP para sozinho em 300 ms sem comando.
    if (agv && agv.online) {
        publicar("comando/manual", JSON.stringify({ vx: 0, vy: 0, w: Number((comandoManual.w * W_MAX * obterEscalaVelocidade()).toFixed(3)) }), agv.id);
    }
    atualizarValoresJoystick();
    atualizarControleManual();
}

function atualizarJoystick(event) {
    if (!manualPermitido()) {
        finalizarJoystick();
        return;
    }
    const joystick = document.getElementById("joystick");
    if (!joystick) return;
    const rect = joystick.getBoundingClientRect();
    const raioMax = rect.width / 2 * (108 / 150);
    let dx = event.clientX - (rect.left + rect.width / 2);
    let dy = event.clientY - (rect.top + rect.height / 2);
    const distancia = Math.hypot(dx, dy);
    if (distancia > raioMax) {
        dx = dx / distancia * raioMax;
        dy = dy / distancia * raioMax;
    }
    desenharJoystick(dx / raioMax, dy / raioMax);
    // Convenção do firmware (mecanum X): para cima +vx, esquerda +vy
    comandoManual.vx = -dy / raioMax;
    comandoManual.vy = -dx / raioMax;
    atualizarValoresJoystick();
    publicarManual();
}

function publicarManual() {
    const agv = agvAtual();
    if (!agv || !manualPermitido()) return;
    const escala = obterEscalaVelocidade();
    const comando = {
        vx: Number((comandoManual.vx * VX_MAX * escala).toFixed(3)),
        vy: Number((comandoManual.vy * VY_MAX * escala).toFixed(3)),
        w: Number((comandoManual.w * W_MAX * escala).toFixed(3))
    };
    publicar("comando/manual", JSON.stringify(comando), agv.id, 0);
}

function atualizarValoresJoystick() {
    const set = (id, valor) => { const e = document.getElementById(id); if (e) e.textContent = valor; };
    const escala = obterEscalaVelocidade();
    const sinal = n => (n > 0.0005 ? "+" : n < -0.0005 ? "−" : "") + ui.numero(Math.abs(n), 3);
    set("valorVx", sinal(comandoManual.vx * VX_MAX * escala));
    set("valorVy", sinal(comandoManual.vy * VY_MAX * escala));
    set("valorW", (comandoManual.w > 0 ? "+" : comandoManual.w < 0 ? "−" : "") + ui.numero(Math.abs(comandoManual.w * W_MAX * escala), 2));
    set("velocidadeManualTexto", `${Math.round(escala * 100)}% · ${ui.numero(VX_MAX * escala, 3)} m/s`);
}

function iniciarRotacao(sentido) {
    if (!manualPermitido()) return;
    rotacaoAtiva = true;
    // +1 = anti-horário (w positivo), -1 = horário
    comandoManual.w = sentido;
    document.getElementById(sentido > 0 ? "btnGiroAnti" : "btnGiroHorario")?.classList.add("ativo");
    publicarManual();
    atualizarValoresJoystick();
    atualizarControleManual();
}

function pararRotacao() {
    if (!rotacaoAtiva && comandoManual.w === 0) return;
    rotacaoAtiva = false;
    comandoManual.w = 0;
    document.getElementById("btnGiroAnti")?.classList.remove("ativo");
    document.getElementById("btnGiroHorario")?.classList.remove("ativo");
    const agv = agvAtual();
    if (agv && agv.online) {
        if (manualPermitido()) publicarManual();
        else {
            comandoManual.vx = 0;
            comandoManual.vy = 0;
            publicar("comando/manual", JSON.stringify({ vx: 0, vy: 0, w: 0 }), agv.id);
        }
    }
    atualizarValoresJoystick();
    atualizarControleManual();
}

document.getElementById("joystick")?.addEventListener("pointerdown", iniciarJoystick);
window.addEventListener("pointermove", moverJoystick);
window.addEventListener("pointerup", finalizarJoystick);
window.addEventListener("pointercancel", finalizarJoystick);
window.addEventListener("blur", () => { finalizarJoystick(); pararRotacao(); });

// Teclado: setas ou WASD movem, Q/E giram (só na tela de controle manual)
const teclasManual = new Set();
function comandoTeclado() {
    if (!document.getElementById("controleManual")?.classList.contains("ativa")) return;
    const vx = (teclasManual.has("frente") ? 1 : 0) - (teclasManual.has("re") ? 1 : 0);
    const vy = (teclasManual.has("esquerda") ? 1 : 0) - (teclasManual.has("direita") ? 1 : 0);
    const w = (teclasManual.has("anti") ? 1 : 0) - (teclasManual.has("horario") ? 1 : 0);
    const ativo = vx || vy || w;
    if (ativo && !manualPermitido()) return;
    comandoManual.vx = vx;
    comandoManual.vy = vy;
    comandoManual.w = w;
    joystickAtivo = Boolean(vx || vy);
    rotacaoAtiva = Boolean(w);
    desenharJoystick(-vy * 0.7, -vx * 0.7);
    atualizarValoresJoystick();
    if (ativo) publicarManual();
    else {
        const agv = agvAtual();
        if (agv && agv.online) publicar("comando/manual", JSON.stringify({ vx: 0, vy: 0, w: 0 }), agv.id);
    }
    atualizarControleManual();
}
const MAPA_TECLAS = { ArrowUp: "frente", w: "frente", ArrowDown: "re", s: "re", ArrowLeft: "esquerda", a: "esquerda", ArrowRight: "direita", d: "direita", q: "anti", e: "horario" };
document.addEventListener("keydown", evento => {
    if (!document.getElementById("controleManual")?.classList.contains("ativa")) return;
    if (evento.target.matches("input, select, textarea")) return;
    const acao = MAPA_TECLAS[evento.key.length === 1 ? evento.key.toLowerCase() : evento.key];
    if (!acao) return;
    evento.preventDefault();
    if (!teclasManual.has(acao)) {
        teclasManual.add(acao);
        comandoTeclado();
    }
});
document.addEventListener("keyup", evento => {
    const acao = MAPA_TECLAS[evento.key.length === 1 ? evento.key.toLowerCase() : evento.key];
    if (acao && teclasManual.delete(acao)) comandoTeclado();
});

// O ESP para os motores se ficar 300 ms sem comando: reenvia a cada 100 ms.
setInterval(() => {
    if ((joystickAtivo || rotacaoAtiva) && manualPermitido()) publicarManual();
    else if (joystickAtivo || rotacaoAtiva) { finalizarJoystick(); pararRotacao(); teclasManual.clear(); }
}, 100);

document.getElementById("sliderVelocidade")?.addEventListener("input", () => {
    atualizarValoresJoystick();
    if (joystickAtivo || rotacaoAtiva) publicarManual();
});


/* ============================================================
   RELÓGIO / CADASTRO DE AGVS
   ============================================================ */

function atualizarRelogio() {
    const relogio = document.getElementById("relogio");
    if (relogio) relogio.textContent = new Date().toLocaleTimeString("pt-BR");
    // contador "há mm:ss" do alerta de emergência
    if (document.body.classList.contains("emergencia-ativa")) renderizarAlertaGlobal();
}

function abrirCadastroAGV() {
    if (window.Nuvem && !Nuvem.exigir("administrar", "cadastrar AGVs")) return;
    agvEmEdicao = null;
    document.getElementById("tituloModalAgv").textContent = "Adicionar AGV";
    document.getElementById("novoAgvId").value = "";
    document.getElementById("novoAgvNome").value = "";
    preencherModeloCadastro(typeof Modelos !== "undefined" ? (Modelos.disponiveis()[0]?.id || "") : "", "");
    document.getElementById("modalAdicionarAGV").classList.add("ativo");
    document.getElementById("novoAgvId").focus();
}

function preencherModeloCadastro(modelo, serie) {
    const sel = document.getElementById("novoAgvModelo");
    const serieEl = document.getElementById("novoAgvSerie");
    if (serieEl) serieEl.value = serie || "";
    if (!sel || typeof Modelos === "undefined") return;
    // sem a opção "Sem modelo": todo AGV novo é de um modelo do catálogo.
    // AGV antigo sem modelo: já vem com o primeiro marcado, para escolher.
    const ops = Modelos.disponiveis();
    sel.innerHTML = Modelos.opcoesHtml(modelo, false);
    sel.value = modelo && [...sel.options].some(o => o.value === modelo) ? modelo : (ops[0]?.id || "");
    sel.disabled = !sel.options.length;
    resumoModeloCadastro(!modelo && agvEmEdicao !== null);
}
function resumoModeloCadastro(semModeloAntes = false) {
    const sel = document.getElementById("novoAgvModelo");
    const el = document.getElementById("novoAgvModeloResumo");
    if (!sel || !el || typeof Modelos === "undefined") return;
    const m = Modelos.porId(sel.value);
    if (!m) {
        el.innerHTML = `<p class="cad-modelo-aviso">${window.Nuvem && Nuvem.emNuvem() && Nuvem.papel() !== "fornecedor"
            ? "Nenhum modelo liberado para esta empresa. Peça ao fornecedor para liberar o modelo em Frota › Modelos."
            : "Nenhum modelo no catálogo. Cadastre o modelo em Frota › Modelos."}</p>`;
        return;
    }
    el.innerHTML = (semModeloAntes ? `<p class="cad-modelo-aviso">Este AGV ainda não tinha modelo. Confira e salve.</p>` : "") + Modelos.cartaoCadastroHtml(m);
}
document.getElementById("novoAgvModelo")?.addEventListener("change", () => resumoModeloCadastro());
document.getElementById("novoAgvModeloResumo")?.addEventListener("click", e => {
    const b = e.target.closest("[data-cad-ficha]");
    if (!b) return;
    fecharCadastroAGV();
    mudarTela("modelos");
    Modelos.abrir(b.dataset.cadFicha);
});
// Buscas (Frota e Histórico): o navegador costuma colar o e-mail do login no
// primeiro campo de texto da página e a lista some. Ficam travadas até alguém
// clicar nelas e nunca começam preenchidas. (A da Sinalização se protege sozinha.)
[["buscaFrota", () => { if (typeof renderizarFrota === "function") renderizarFrota(); }],
 ["historicoBusca", () => { if (typeof renderizarHistorico === "function") renderizarHistorico(); }]].forEach(([id, redesenhar]) => {
    const b = document.getElementById(id);
    if (!b) return;
    const liberar = () => b.removeAttribute("readonly");
    b.addEventListener("focus", liberar);
    b.addEventListener("pointerdown", liberar);
    const limpar = () => { if (b.value && document.activeElement !== b) { b.value = ""; redesenhar(); } };
    b.value = "";
    setTimeout(limpar, 300); setTimeout(limpar, 1500);
    window.addEventListener("pageshow", limpar);
});

function fecharCadastroAGV() {
    agvEmEdicao = null;
    document.getElementById("modalAdicionarAGV").classList.remove("ativo");
}

function abrirEdicaoAGV(id) {
    const agv = agvs[id];
    if (!agv) return;
    if (!agv.virtual && window.Nuvem && !Nuvem.exigir("administrar", "editar AGVs")) return;
    agvEmEdicao = id;
    document.getElementById("tituloModalAgv").textContent = `Editar AGV ${agv.id}`;
    document.getElementById("novoAgvId").value = agv.id;
    document.getElementById("novoAgvNome").value = agv.nome;
    preencherModeloCadastro(agv.modelo || "", agv.serie || "");
    document.getElementById("modalAdicionarAGV").classList.add("ativo");
    document.getElementById("novoAgvNome").focus();
}

function adicionarAGV() {
    const id = document.getElementById("novoAgvId").value.trim();
    const nome = document.getElementById("novoAgvNome").value.trim();
    // 0.35: a licença cobre um número de Atta (os virtuais não contam)
    if (typeof Licenca !== "undefined" && !agvs[id] && !Licenca.podeCadastrarAtta(Object.values(agvs).filter(a => !a.virtual).length)) return;
    const modelo = document.getElementById("novoAgvModelo")?.value || null;
    const serie = (document.getElementById("novoAgvSerie")?.value || "").trim().slice(0, 40);
    if (!id || !nome) {
        ui.aviso("Preencha o ID e o nome do AGV.", "aviso");
        return;
    }
    if (!modelo && typeof Modelos !== "undefined") {
        ui.aviso("Escolha o modelo do AGV. Sem modelo liberado, peça ao fornecedor em Frota › Modelos.", "aviso");
        return;
    }
    if (!/^[A-Za-z0-9_-]{1,12}$/.test(id)) {
        ui.aviso("O ID usa até 12 letras, números, _ ou - (o mesmo AGV_ID do firmware).", "aviso");
        return;
    }
    if (agvEmEdicao !== null) {
        const idAntigo = agvEmEdicao;
        if (id !== idAntigo && agvs[id]) {
            ui.aviso(`O AGV ${id} já está cadastrado.`, "erro");
            return;
        }
        const dadosAGV = agvs[idAntigo];
        delete agvs[idAntigo];
        dadosAGV.id = id;
        dadosAGV.nome = nome;
        dadosAGV.modelo = modelo;
        dadosAGV.serie = serie;
        agvs[id] = dadosAGV;
        if (agvSelecionado === idAntigo) agvSelecionado = id;
        if (window.Nuvem && !dadosAGV.virtual) Nuvem.salvarAgv(id, nome, idAntigo, { modelo, serie });
        agvEmEdicao = null;
        salvarAgvsFrotaAgora();
        renderizarFrota();
        atualizarPainel();
        fecharCadastroAGV();
        ui.aviso(`AGV ${id} atualizado.`, "sucesso");
        return;
    }
    if (agvs[id]) {
        ui.aviso(`O AGV ${id} já está cadastrado.`, "erro");
        return;
    }
    agvs[id] = criarAGV(id, nome);
    agvs[id].modelo = modelo;
    agvs[id].serie = serie;
    if (window.Nuvem) Nuvem.salvarAgv(id, nome, null, { modelo, serie });
    salvarAgvsFrotaAgora();
    renderizarFrota();
    fecharCadastroAGV();
    ui.aviso(`AGV ${id} cadastrado. Ele aparece online assim que o firmware conectar ao broker.`, "sucesso");
}

async function excluirAGV(id) {
    const agv = agvs[id];
    if (!agv) return;
    if (!agv.virtual && window.Nuvem && !Nuvem.exigir("administrar", "excluir AGVs")) return;
    const ok = await ui.confirmar({
        titulo: `Excluir o AGV ${agv.id}?`,
        texto: `“${agv.nome}” sai da frota${window.Nuvem?.emNuvem() && !agv.virtual ? " da empresa (para todos)" : " deste navegador, com o histórico guardado aqui"}.${agv.virtual ? "\n\nO AGV virtual será desligado." : "\n\nO AGV em si não é alterado."}`,
        confirmar: "Excluir", perigo: true
    });
    if (!ok) return;
    if (agv.virtual) AgvVirtual.desligar(id);
    else if (window.Nuvem) Nuvem.removerAgv(id);
    delete agvs[id];
    salvarAgvsFrotaAgora();
    if (agvSelecionado === id) {
        agvSelecionado = null;
        voltarFrota();
    }
    renderizarFrota();
    atualizarIdentificacaoAGV();
}

document.getElementById("modalAdicionarAGV")?.addEventListener("keydown", evento => {
    if (evento.key === "Enter") adicionarAGV();
    if (evento.key === "Escape") fecharCadastroAGV();
});
document.getElementById("modalAdicionarAGV")?.addEventListener("click", evento => {
    if (evento.target.id === "modalAdicionarAGV") fecharCadastroAGV();
});


/* ============================================================
   CONTROLE MANUAL DA GARRA
   ============================================================ */

let garraMovimentoAtivo = false;
let garraSentidoAtual = null;
let garraPonteiroId = null;


/* ============================================================
   VERIFICA SE A TELA ESTÁ VISÍVEL
   ============================================================ */

function garraTelaManualVisivel() {

    const tela = document.getElementById("controleManual");

    if (!tela) {
        return false;
    }

    return (
        tela.isConnected &&
        window.getComputedStyle(tela).display !== "none" &&
        tela.getClientRects().length > 0
    );
}


/* ============================================================
   ATUALIZA O ESTADO VISUAL
   ============================================================ */

function atualizarEstadoVisualGarra(estado, mensagem) {

    const elementoEstado =
        document.getElementById("garraEstadoManual");

    const elementoMensagem =
        document.getElementById("garraMensagem");

    const btnSubir =
        document.getElementById("btnGarraSubir");

    const btnDescer =
        document.getElementById("btnGarraDescer");

    if (elementoEstado) {
        const nomes = { SUBINDO: "Subindo", DESCENDO: "Descendo", PARADA: "Parada", BLOQUEADA: "Bloqueada", FALHA: "Falha" };
        elementoEstado.textContent = nomes[estado] || estado;
        elementoEstado.className = `pilula ${estado === "SUBINDO" || estado === "DESCENDO" ? "azul" : estado === "BLOQUEADA" || estado === "FALHA" ? "vermelho" : "verde"}`;
    }

    if (elementoMensagem) {
        elementoMensagem.textContent = mensagem;
    }

    if (btnSubir) {
        btnSubir.classList.toggle(
            "ativo",
            estado === "SUBINDO"
        );
    }

    if (btnDescer) {
        btnDescer.classList.toggle(
            "ativo",
            estado === "DESCENDO"
        );
    }
}


/* ============================================================
   INICIA O MOVIMENTO MANUAL
   ============================================================ */

function iniciarGarraManual(sentido) {

    if (
        sentido !== "SUBIR" &&
        sentido !== "DESCER"
    ) {
        return;
    }

    if (garraMovimentoAtivo) {
        return;
    }

    if (!garraTelaManualVisivel()) {
        return;
    }

    if (!manualPermitido()) {

        atualizarEstadoVisualGarra(
            "BLOQUEADA",
            "Movimento manual não autorizado"
        );

        return;
    }

    const publicado = publicar(
        TOPICOS.comando.garraMovimento,
        sentido
    );

    if (publicado === false) {

        atualizarEstadoVisualGarra(
            "FALHA",
            "Não foi possível publicar o comando"
        );

        return;
    }

    garraMovimentoAtivo = true;
    garraSentidoAtual = sentido;

    atualizarEstadoVisualGarra(
        sentido === "SUBIR" ? "SUBINDO" : "DESCENDO",
        "Movendo enquanto o botão estiver pressionado"
    );
}


/* ============================================================
   SOLICITA A PARADA
   ============================================================ */

function pararGarraManual(
    motivo = "Movimento interrompido"
) {

    const haviaMovimento = garraMovimentoAtivo;

    garraMovimentoAtivo = false;
    garraSentidoAtual = null;
    garraPonteiroId = null;

    if (!haviaMovimento) {
        return;
    }

    const publicado = publicar(
        TOPICOS.comando.garraParar,
        "PARAR"
    );

    if (publicado === false) {

        atualizarEstadoVisualGarra(
            "FALHA",
            "Parada não confirmada: verifique a comunicação"
        );

        return;
    }

    atualizarEstadoVisualGarra(
        "PARADA",
        motivo
    );
}


/* ============================================================
   CONFIGURA OS BOTÕES
   ============================================================ */

function configurarControleManualGarra() {

    const btnSubir =
        document.getElementById("btnGarraSubir");

    const btnDescer =
        document.getElementById("btnGarraDescer");

    if (!btnSubir || !btnDescer) {
        return;
    }

    if (btnSubir.dataset.garraConfigurada === "true") {
        return;
    }

    btnSubir.dataset.garraConfigurada = "true";
    btnDescer.dataset.garraConfigurada = "true";


    /* --------------------------------------------------------
       PRESSIONAR
       -------------------------------------------------------- */

    function pressionarBotaoGarra(evento) {

        evento.preventDefault();

        if (
            evento.pointerType === "mouse" &&
            evento.button !== 0
        ) {
            return;
        }

        if (garraMovimentoAtivo) {
            return;
        }

        const sentido =
            evento.currentTarget.id === "btnGarraSubir"
                ? "SUBIR"
                : "DESCER";

        garraPonteiroId = evento.pointerId;

        try {
            evento.currentTarget.setPointerCapture(
                evento.pointerId
            );
        } catch (erro) {
            // A soltura global também será monitorada.
        }

        iniciarGarraManual(sentido);
    }


    /* --------------------------------------------------------
       SOLTAR OU CANCELAR
       -------------------------------------------------------- */

    function soltarBotaoGarra(evento) {

        if (
            garraPonteiroId !== null &&
            evento.pointerId !== garraPonteiroId
        ) {
            return;
        }

        if (garraMovimentoAtivo) {

            pararGarraManual("Botão solto");

        } else {

            garraPonteiroId = null;

        }
    }


    /* --------------------------------------------------------
       EVENTOS DOS BOTÕES
       -------------------------------------------------------- */

    btnSubir.addEventListener(
        "pointerdown",
        pressionarBotaoGarra
    );

    btnDescer.addEventListener(
        "pointerdown",
        pressionarBotaoGarra
    );

    btnSubir.addEventListener(
        "pointerup",
        soltarBotaoGarra
    );

    btnDescer.addEventListener(
        "pointerup",
        soltarBotaoGarra
    );

    btnSubir.addEventListener(
        "pointercancel",
        soltarBotaoGarra
    );

    btnDescer.addEventListener(
        "pointercancel",
        soltarBotaoGarra
    );

    btnSubir.addEventListener(
        "lostpointercapture",
        soltarBotaoGarra
    );

    btnDescer.addEventListener(
        "lostpointercapture",
        soltarBotaoGarra
    );


    /* --------------------------------------------------------
       SOLTURA FORA DOS BOTÕES
       -------------------------------------------------------- */

    window.addEventListener(
        "pointerup",
        soltarBotaoGarra
    );

    window.addEventListener(
        "pointercancel",
        soltarBotaoGarra
    );


    /* --------------------------------------------------------
       PERDA DE FOCO
       -------------------------------------------------------- */

    window.addEventListener("blur", function () {

        pararGarraManual("Janela perdeu o foco");

    });


    /* --------------------------------------------------------
       PÁGINA OCULTA
       -------------------------------------------------------- */

    document.addEventListener(
        "visibilitychange",
        function () {

            if (document.hidden) {

                pararGarraManual(
                    "Página ficou oculta"
                );

            }

        }
    );


    /* --------------------------------------------------------
       ESTADO INICIAL
       -------------------------------------------------------- */

    atualizarEstadoVisualGarra(
        "PARADA",
        "Segure o botão para mover a garra."
    );
}


/* ============================================================
   WATCHDOG DO FRONTEND
   ============================================================ */

function verificarControleManualGarra() {

    if (!garraMovimentoAtivo) {
        return;
    }

    // Mantém o comando vivo no ESP (watchdog de 300 ms).
    if (garraSentidoAtual) {
        publicar(TOPICOS.comando.garraMovimento, garraSentidoAtual, agvSelecionado, 0);
    }

    if (
        document.hidden ||
        !garraTelaManualVisivel()
    ) {

        pararGarraManual(
            "Controle manual indisponível"
        );

        return;
    }

    if (!manualPermitido()) {

        pararGarraManual(
            "Permissão de movimento perdida"
        );

        return;
    }

    if (
        !canalDisponivel(agvAtual())
    ) {

        pararGarraManual(
            "Conexão MQTT perdida"
        );

    }
}

function atualizarBotaoCancelarMissao() {
    const botao = document.getElementById(
        "btnAbrirCancelamentoMissao"
    );

    if (!botao) {
        return;
    }

    const agv = agvs[agvSelecionado];

    if (!agv) {
        botao.disabled = true;
        return;
    }

    const temMissaoCancelavel = Boolean(
    agv.missaoAtual ||
    agv.missaoCarregada
);

    const cancelamentoPendente = Boolean(
        cancelamentosMissaoPendentes[agv.id]
    );

    botao.disabled =
        !temMissaoCancelavel ||
        cancelamentoPendente;
}

function abrirFormularioCancelamentoMissao() {
    const agv = agvs[agvSelecionado];

    if (!agv) {
        ui.aviso("Escolha um AGV.", "aviso");
        return;
    }

    const temMissaoCancelavel = Boolean(
    agv.missaoAtual ||
    agv.missaoCarregada ||
    execucoesMissoes[agv.id]
);

if (!temMissaoCancelavel) {
    ui.aviso("Este AGV não tem missão para cancelar.", "aviso");
    return;
}

    if (cancelamentosMissaoPendentes[agv.id]) {
        ui.aviso("Já existe um cancelamento aguardando resposta deste AGV.", "aviso");
        return;
    }

    document.getElementById("cancelamentoMissaoAgv").textContent =
        `${agv.id} — ${agv.nome || "AGV selecionado"}`;

    document.querySelector(
        'input[name="escopoCancelamentoMissao"][value="ATUAL"]'
    ).checked = true;

    document.getElementById(
        "opcoesCancelamentoMissao"
    ).hidden = false;

    document.getElementById(
        "confirmacaoFinalCancelamentoMissao"
    ).hidden = true;

    document.getElementById(
        "mensagemCancelamentoMissao"
    ).hidden = true;

    document.getElementById(
        "btnContinuarCancelamentoMissao"
    ).hidden = false;

    document.getElementById(
        "btnConfirmarCancelamentoMissao"
    ).hidden = true;

    document.getElementById(
        "btnVoltarCancelamentoMissao"
    ).disabled = false;

    document.getElementById(
        "modalCancelarMissao"
    ).hidden = false;
}


function fecharFormularioCancelamentoMissao() {
    const modal = document.getElementById("modalCancelarMissao");

    if (!modal) return;

    const agvId = agvSelecionado;

    // Não permita fechar e iniciar outra solicitação enquanto
    // aguardamos a confirmação do ESP32.
    if (cancelamentosMissaoPendentes[agvId]) {
        const mensagem = document.getElementById(
            "mensagemCancelamentoMissao"
        );

        mensagem.textContent =
            "Aguardando confirmação do ESP32. Não envie outro cancelamento.";

        mensagem.hidden = false;
        return;
    }

    modal.hidden = true;
}


function confirmarEscopoCancelamentoMissao() {
    const escopo = document.querySelector(
        'input[name="escopoCancelamentoMissao"]:checked'
    )?.value;

    if (!["ATUAL", "FILA"].includes(escopo)) {
        ui.aviso("Escolha o que cancelar.", "aviso");
        return;
    }

    const titulo = document.getElementById(
        "tituloConfirmacaoCancelamento"
    );

    const texto = document.getElementById(
        "textoConfirmacaoCancelamento"
    );

    if (escopo === "ATUAL") {
        titulo.textContent = "Confirmar cancelamento da missão atual";

        texto.textContent =
            "A missão atual será cancelada. A fila será preservada, " +
            "mas ficará suspensa até uma decisão explícita do operador.";
    } else {
        titulo.textContent = "Confirmar cancelamento da missão e da fila";

        texto.textContent =
            "A missão atual e todas as missões pendentes deste AGV " +
            "serão canceladas. A fila será apagada após a confirmação do ESP32.";
    }

    document.getElementById(
        "opcoesCancelamentoMissao"
    ).hidden = true;

    document.getElementById(
        "confirmacaoFinalCancelamentoMissao"
    ).hidden = false;

    document.getElementById(
        "btnContinuarCancelamentoMissao"
    ).hidden = true;

    document.getElementById(
        "btnConfirmarCancelamentoMissao"
    ).hidden = false;
}


function enviarCancelamentoMissao() {
    const agv = agvs[agvSelecionado];

    if (!agv) {
        ui.aviso("Nenhum AGV selecionado.", "aviso");
        return;
    }

    if (!canalDisponivel(agv)) {
        ui.aviso("MQTT desconectado: o cancelamento não foi enviado.", "erro");
        return;
    }

    if (cancelamentosMissaoPendentes[agv.id]) {
        ui.aviso("Já existe um cancelamento pendente para este AGV.");
        return;
    }

    const escopo = document.querySelector(
        'input[name="escopoCancelamentoMissao"]:checked'
    )?.value;

    if (!["ATUAL", "FILA"].includes(escopo)) {
        ui.aviso("Escopo de cancelamento inválido.");
        return;
    }

    const requestId =
        `${agv.id}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

    const pedido = {
        comando: "CANCELAR_MISSAO",
        requestId,
        escopo
    };

    const mensagem = document.getElementById(
        "mensagemCancelamentoMissao"
    );

    mensagem.textContent = "Enviando solicitação ao AGV...";
    mensagem.hidden = false;

    // Registrar antes da publicação para não perder uma resposta rápida.
    const timeoutId = setTimeout(() => {
        const pendente = cancelamentosMissaoPendentes[agv.id];

        if (!pendente || pendente.requestId !== requestId) {
            return;
        }

        delete cancelamentosMissaoPendentes[agv.id];

        mensagem.textContent =
            "Não recebemos a confirmação do ESP32 dentro do prazo. " +
            "O resultado do cancelamento é desconhecido. Verifique o AGV " +
            "antes de tentar novamente.";

        mensagem.hidden = false;

        document.getElementById(
            "btnVoltarCancelamentoMissao"
        ).disabled = false;

        document.getElementById(
            "btnConfirmarCancelamentoMissao"
        ).disabled = false;
    }, TEMPO_LIMITE_CANCELAMENTO_MS);

    cancelamentosMissaoPendentes[agv.id] = {
        requestId,
        escopo,
        timeoutId,
        missaoId: agv.missaoCarregada || agv.missaoAtual
    };

    const publicado = publicar(
        TOPICOS.comando.cancelarMissao,
        JSON.stringify(pedido),
        agv.id
    );

    if (publicado) {
        registrarAcaoSite(agv.id, "missao", "CANCELAMENTO_SOLICITADO", `Escopo ${escopo} · pedido ${requestId}`);
    }

    
if (!publicado) {
    clearTimeout(timeoutId);
    delete cancelamentosMissaoPendentes[agv.id];

    mensagem.textContent =
        "Não foi possível enviar o comando pelo MQTT.";

    mensagem.hidden = false;

    document.getElementById(
        "btnConfirmarCancelamentoMissao"
    ).disabled = false;

    document.getElementById(
        "btnVoltarCancelamentoMissao"
    ).disabled = false;

    return;
}


    mensagem.textContent =
        "Solicitação enviada. Aguardando confirmação do ESP32...";

    document.getElementById(
        "btnConfirmarCancelamentoMissao"
    ).disabled = true;

    document.getElementById(
        "btnVoltarCancelamentoMissao"
    ).disabled = true;
}


function processarConfirmacaoCancelamentoMissao(agvId, valor) {
    let evento;

    try {
        evento = JSON.parse(valor);
    } catch (_) {
        return false;
    }

    if (
        !evento ||
        ![
            "CANCELAMENTO_CONFIRMADO",
            "CANCELAMENTO_ERRO"
        ].includes(evento.evento)
    ) {
        return false;
    }

    const pendente = cancelamentosMissaoPendentes[agvId];

    // Ignora respostas sem solicitação correspondente.
    if (!pendente || evento.requestId !== pendente.requestId) {
        console.warn(
            "Resposta de cancelamento sem solicitação correspondente:",
            agvId,
            evento
        );

        return true;
    }

    const mensagem = document.getElementById(
        "mensagemCancelamentoMissao"
    );

    const btnConfirmar = document.getElementById(
        "btnConfirmarCancelamentoMissao"
    );

    const btnVoltar = document.getElementById(
        "btnVoltarCancelamentoMissao"
    );

    // O ESP32 informou que não conseguiu cancelar.
    if (evento.evento === "CANCELAMENTO_ERRO") {
        clearTimeout(pendente.timeoutId);
        delete cancelamentosMissaoPendentes[agvId];

        if (mensagem) {
            mensagem.textContent =
                "O ESP32 não confirmou o cancelamento: " +
                (evento.motivo || "motivo não informado.");

            mensagem.hidden = false;
        }

        if (btnConfirmar) btnConfirmar.disabled = false;
        if (btnVoltar) btnVoltar.disabled = false;

        return true;
    }

    // Não aplique uma confirmação referente a outro escopo.
    if (evento.escopo !== pendente.escopo) {
        console.error(
            "Escopo de cancelamento divergente.",
            {
                solicitado: pendente.escopo,
                recebido: evento.escopo
            }
        );

        if (mensagem) {
            mensagem.textContent =
                "A resposta do ESP32 diverge do pedido. " +
                "O resultado permanece sem confirmação válida. " +
                "Verifique o AGV antes de continuar.";

            mensagem.hidden = false;
        }

        // Mantém o pedido pendente até uma resposta válida
        // ou até o timeout já registrado.
        return true;
    }

    const agv = agvs[agvId];

    if (!agv) {
        clearTimeout(pendente.timeoutId);
        delete cancelamentosMissaoPendentes[agvId];

        if (mensagem) {
            mensagem.textContent =
                "O ESP32 confirmou o cancelamento, mas o AGV " +
                "não foi encontrado no estado local.";

            mensagem.hidden = false;
        }

        if (btnVoltar) btnVoltar.disabled = false;

        return true;
    }

    // A confirmação corresponde ao pedido. Encerra a espera.
    clearTimeout(pendente.timeoutId);
    delete cancelamentosMissaoPendentes[agvId];


    const execucao = execucoesMissoes[agvId];

    if (execucao) {
        execucao.cancelada = true;

        if (execucao.timer) {
            clearTimeout(execucao.timer);
        }

        if (execucao.timeout) {
            clearTimeout(execucao.timeout);
        }

        if (execucao.timeoutId) {
            clearTimeout(execucao.timeoutId);
        }

        delete execucoesMissoes[agvId];
    }

    agv.velocidade = 0;
    agv.progresso = 0;
    agv.estadoMissao = "CANCELADA";
    agv.missaoAtual = null;
    agv.missaoCarregada = null;
    agv.etapaMissao = null;

    // A fila mora no AGV: "FILA" apaga, "ATUAL" suspende (o AGV avisa em status/fila).
    agv.filaPendentes = [];

    salvarAgvsFrota();

    atualizarPainel();
    renderizarControleFilaAGV();
    renderizarFrota();

    if (mensagem) {
        mensagem.textContent =
            pendente.escopo === "FILA"
                ? "Cancelamento confirmado pelo ESP32. " +
                  "A missão atual e a fila foram canceladas."
                : "Cancelamento confirmado pelo ESP32. " +
                  "A fila foi preservada e está suspensa.";

        mensagem.hidden = false;
    }

    if (btnConfirmar) btnConfirmar.hidden = true;
    if (btnVoltar) btnVoltar.disabled = false;

    return true;
}




/* ============================================================

   MONITORAMENTO DO ESP32 (missão, posição, sensores)
   ============================================================ */

// Estado da missão publicado (retido) pelo ESP em status/missao.
function processarStatusMissao(agv, dados) {

    if (!dados || !ESTADOS_MISSAO.includes(dados.status)) {
        return;
    }

    const anterior = agv.estadoMissao;
    const status = dados.status;
    const missaoId = dados.missao || null;
    const total = Number(dados.etapas) || 0;
    const indice = Number(dados.indice) || 0;

    agv.estadoMissao = status;
    agv.etapaMissao = indice;
    agv.totalEtapasMissao = total;
    agv.trechoMissao = Number(dados.trecho) || 0;
    agv.faseMissao = dados.fase || null;
    agv.causaInterrupcao = dados.causa || "NENHUMA";

    switch (status) {

        case "CARREGADA":
            agv.missaoCarregada = missaoId;
            agv.missaoAtual = null;
            agv.progresso = 0;
            agv.carregamentoPendente = null;
            break;

        case "EM_EXECUCAO":
        case "AGUARDANDO_CONFIRMACAO":
        case "INTERROMPIDA":
            // o aviso "carregada, aperte START MISSÃO" deixa de valer
            if (anterior === "CARREGADA" && agv.avisoMissao && agv.avisoMissao.tipo !== "erro") agv.avisoMissao = null;
            agv.missaoCarregada = missaoId;
            agv.missaoAtual = missaoId;
            agv.progresso = total > 0 ? Math.round((indice / total) * 100) : 0;
            break;

        case "CONCLUIDA":
            agv.missaoAtual = null;
            agv.missaoCarregada = null;
            agv.progresso = 100;
            break;

        default:
            // AGUARDANDO, CANCELADA, ERRO
            agv.missaoAtual = null;
            agv.missaoCarregada = null;
            if (status !== "ERRO") {
                agv.progresso = 0;
            }
            break;
    }

    // Missão que o AGV carregou sozinho (fila, saída do ponto): rota para o mapa
    if (missaoId && ["CARREGADA", "EM_EXECUCAO"].includes(status)) garantirMissaoCompilada(agv, missaoId);
    if (typeof Despacho !== "undefined" && status !== anterior) Despacho.aoStatusMissao(agv, status, missaoId);
}




function podeCarregarMissao(agv) {

    return Boolean(
        agv &&
        canalDisponivel(agv) &&
        agv.online &&
        !agv.carregamentoPendente &&
        !cancelamentosMissaoPendentes[agv.id] &&
        !["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO", "INTERROMPIDA"].includes(agv.estadoMissao)
    );
}


function definirAvisoMissao(agv, texto, tipo = "info") {

    if (!agv) {
        return;
    }

    agv.avisoMissao = { texto, tipo, quando: Date.now() };
}


function confirmarEtapaAGV() {

    const agv = agvAtual();

    if (!agv || agv.estadoMissao !== "AGUARDANDO_CONFIRMACAO") {
        return;
    }

    const enviado = publicar(
        TOPICOS.comando.confirmarEtapa,
        JSON.stringify({
            comando: "CONFIRMAR_ETAPA",
            missao: agv.missaoAtual,
            indice: Number(agv.etapaMissao) || 0
        }),
        agv.id
    );

    if (!enviado) {
        ui.aviso("MQTT desconectado: a confirmação não foi enviada.", "erro");
    }
}


function retomarFilaMissoes() {
    const agv = agvAtual();
    if (!agv?.fila) return;
    const itens = agv.fila.itens || [];
    const aqui = agv.posicaoConhecida ? agv.pontoAtual : null;
    // A fila foi montada para partir de outro ponto (o AGV foi para um ponto
    // de espera, foi movido...): refaz a partir de onde ele está.
    if (itens.length && itens[0].origem && aqui && itens[0].origem !== aqui && !MISSAO_OCUPADA.includes(agv.estadoMissao)) {
        const ids = itens.map(i => i.id);
        if (!publicar(TOPICOS.comando.fila, JSON.stringify({ acao: "LIMPAR" }), agv.id)) return;
        agv.fila.itens = [];
        agv.filaPendentes = [];
        const faltou = ids.filter(id => !adicionarNaFilaDoAGV(agv.id, id, { silencioso: true }));
        ui.aviso(`Fila refeita a partir de ${aqui} e retomada${faltou.length ? ` (ficaram de fora: ${faltou.join(", ")})` : ""}.`, faltou.length ? "aviso" : "sucesso");
    } else if (publicar(TOPICOS.comando.fila, JSON.stringify({ acao: "RETOMAR" }), agv.id)) {
        ui.aviso("Fila retomada.", "sucesso");
    }
    agendarAtualizacaoTela();
}




function escaparHtml(texto) {

    return String(texto ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}


// Junta várias mensagens MQTT em uma única atualização da interface.
var atualizacaoTelaAgendada = false;

function agendarAtualizacaoTela() {

    if (atualizacaoTelaAgendada) {
        return;
    }

    atualizacaoTelaAgendada = true;

    setTimeout(() => {

        atualizacaoTelaAgendada = false;

        const telaAtual = document.querySelector(".tela.ativa")?.id;

        if (telaAtual === "frota") {
            renderizarFrota();
        }

        atualizarPainel();
        if (telaAtual === "visaoGeral") {
            renderizarControleFilaAGV();
            renderizarAGVMapaVisaoGeral();
        }
        renderizarDadosTelaAtual();

    }, 150);
}


function renderizarDadosTelaAtual() {

    const telaAtual = document.querySelector(".tela.ativa")?.id;

    if (telaAtual === "sensores") renderizarSensores();
    if (telaAtual === "diagnostico") renderizarDiagnostico();
    if (telaAtual === "historico") renderizarHistorico();
    if (telaAtual === "configuracoes") renderizarConfiguracoes();
    if (telaAtual === "controleManual") atualizarStatusGarraESP();
    if (telaAtual === "missoes") renderizarListaMissoes();
    if (telaAtual === "rotina" && typeof renderizarRotina === "function") renderizarRotina();
}

/* ============================================================
   CALIBRAÇÃO DO QTR-8A
   ============================================================
   Enquanto o ESP calibra, o site guarda o mínimo e o máximo que
   cada sensor já viu (das leituras ao vivo) para mostrar quais
   sensores ainda precisam passar pela linha.
*/

const QTR_CONTRASTE_BOM = 1000;     // faixa que deixa o sensor "verde"
const QTR_CONTRASTE_MINIMO = 100;   // o firmware recusa abaixo disto

function obterCalibracaoQTR(agv) {
    if (!agv) return null;
    if (!agv.sensores) agv.sensores = {};
    if (!agv.sensores.qtr) agv.sensores.qtr = { sensores: [], posicao: 0, erro: 0, correcao: 0 };
    if (!agv.sensores.qtr.calibracao) {
        agv.sensores.qtr.calibracao = {
            estado: "DESCONHECIDA", calibracaoValida: false, emAndamento: false,
            mensagem: "Aguardando informações do AGV", ultimaAtualizacao: 0
        };
    }
    return agv.sensores.qtr.calibracao;
}

function registrarLeituraCalibracaoQTR(agv) {
    const calibracao = obterCalibracaoQTR(agv);
    const brutos = agv.sensores?.qtr?.sensores;
    if (!calibracao?.emAndamento || !Array.isArray(brutos) || brutos.length < 8) return;
    const visto = agv.qtrCalibVisto || (agv.qtrCalibVisto = { min: Array(8).fill(4095), max: Array(8).fill(0), desde: Date.now() });
    for (let i = 0; i < 8; i++) {
        const v = Number(brutos[i]);
        if (!Number.isFinite(v)) continue;
        visto.min[i] = Math.min(visto.min[i], v);
        visto.max[i] = Math.max(visto.max[i], v);
    }
}

function atualizarPainelCalibracaoQTR(agv = agvAtual()) {
    const estado = document.getElementById("qtrCalibracaoEstado");
    const validade = document.getElementById("qtrCalibracaoValidade");
    const mensagem = document.getElementById("qtrCalibracaoMensagem");
    const conexao = document.getElementById("qtrCalibracaoConexao");
    const grade = document.getElementById("qtrCalibGrade");
    const resumo = document.getElementById("qtrCalibResumo");
    const btnIniciar = document.getElementById("btnIniciarCalibracaoQTR");
    const btnFinalizar = document.getElementById("btnFinalizarCalibracaoQTR");
    const btnCancelar = document.getElementById("btnCancelarCalibracaoQTR");
    if (!estado || !mensagem) return;

    if (!agv) {
        estado.textContent = "Sem AGV";
        [btnIniciar, btnFinalizar, btnCancelar].forEach(b => { if (b) b.disabled = true; });
        return;
    }
    const calibracao = obterCalibracaoQTR(agv);
    const canal = canalDisponivel(agv);
    const emAndamento = calibracao.emAndamento === true;
    const valida = calibracao.calibracaoValida === true;
    const maquinaSegura = agv.emergencia !== true && Number(agv.velocidade || 0) === 0 &&
        !["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO"].includes(agv.estadoMissao);
    const podeEnviar = canal && agv.online && maquinaSegura;

    if (emAndamento) {
        const desde = agv.qtrCalibVisto?.desde || calibracao.ultimaAtualizacao || Date.now();
        estado.className = "pilula azul";
        estado.innerHTML = `<span class="ponto" style="animation:piscar 1s steps(1) infinite"></span>Calibrando · ${tempoDecorrido(desde)}`;
    } else {
        estado.className = `pilula ${valida ? "verde" : "ambar"}`;
        estado.textContent = valida ? "Calibrado" : "Sem calibração";
    }
    if (validade) validade.innerHTML = valida
        ? `<span class="texto-ok">Válida</span>`
        : `<span class="texto-aviso">Sem calibração</span>`;
    mensagem.textContent = calibracao.mensagem || "Aguardando informações do AGV.";
    mensagem.className = `missao-dica ${/erro|recus|inv[aá]lid/i.test(calibracao.mensagem || "") ? "vermelho" : emAndamento ? "azul" : ""}`;
    if (conexao) {
        conexao.textContent = !canal ? "MQTT desconectado." : !agv.online ? "AGV offline." :
            !maquinaSegura ? "Para calibrar, o AGV precisa estar parado, sem emergência e sem missão." : "";
    }

    // barras: faixa vista (durante a calibração) e leitura atual
    if (grade) {
        const brutos = agv.sensores?.qtr?.sensores || [];
        const visto = emAndamento ? agv.qtrCalibVisto : null;
        let prontos = 0, minimos = 0;
        let html = "";
        for (let i = 0; i < 8; i++) {
            const atual = Number(brutos[i]);
            const min = visto ? visto.min[i] : null, max = visto ? visto.max[i] : null;
            const faixa = visto && max >= min ? max - min : 0;
            const pronto = faixa >= QTR_CONTRASTE_BOM;
            if (pronto) prontos++;
            if (faixa >= QTR_CONTRASTE_MINIMO) minimos++;
            const base = v => `${Math.max(0, Math.min(100, v / 4095 * 100))}%`;
            const status = !visto ? "--" : pronto ? "pronto" : faixa >= QTR_CONTRASTE_MINIMO ? "fraco" : "falta linha";
            html += `
                <div class="qtr-calib ${pronto ? "pronto" : ""}">
                    <div class="qtr-calib-faixa">
                        ${visto && max >= min ? `<i style="bottom:${base(min)};height:calc(${base(max)} - ${base(min)})"></i>` : ""}
                        ${Number.isFinite(atual) ? `<b style="bottom:${base(atual)}"></b>` : ""}
                    </div>
                    <span>S${i}${visto ? " · " + status : ""}</span>
                    <small>${visto && max >= min ? `${min}–${max}` : Number.isFinite(atual) ? atual : "--"}</small>
                </div>`;
        }
        ui.trocarHtml(grade, html);
        if (resumo) {
            resumo.textContent = emAndamento
                ? `Barra colorida: faixa já vista por cada sensor (fundo até linha). Traço escuro: leitura agora. ${prontos} de 8 prontos.`
                : "Aperte “Iniciar calibração” e passe o AGV devagar sobre a linha, para os dois lados.";
        }
        if (btnFinalizar) btnFinalizar.title = emAndamento && minimos < 8 ? "Algum sensor ainda não viu a linha: o AGV vai recusar" : "";
    }

    if (btnIniciar) { btnIniciar.disabled = !podeEnviar || emAndamento; btnIniciar.hidden = emAndamento; }
    if (btnFinalizar) { btnFinalizar.disabled = !podeEnviar || !emAndamento; btnFinalizar.hidden = !emAndamento; }
    if (btnCancelar) { btnCancelar.disabled = !canal || !emAndamento; btnCancelar.hidden = !emAndamento; }
}

// ---------- Broker do AGV (firmware 0.13): mostrar e trocar ----------
function brokerDoAgv(agv) {
    const b = agv?.sistema?.broker;
    if (!b) return null;
    if (typeof b === "object") return b;
    try { return JSON.parse(b); } catch (e) { return null; }
}

function htmlBrokerAgv(agv) {
    const b = brokerDoAgv(agv);
    const podeTrocar = !window.Nuvem || Nuvem.pode("administrar");
    const seg = { tls: "TLS com certificado", tls_sem_verificar: "TLS sem conferir certificado", aberto: "sem TLS (só rede local)" };
    const linha = b
        ? `<div class="mono" style="font-size:13px;word-break:break-all">${escaparHtml(b.host)}:${escaparHtml(b.porta)}</div>
           <div class="suave" style="font-size:12.5px">${escaparHtml(seg[b.seguranca] || b.seguranca || "")} · usuário ${escaparHtml(b.usuario || "--")} · ${b.origem === "site" ? "trocado pelo site" : "gravado no firmware"}</div>`
        : `<div class="suave" style="font-size:12.5px">${agv.online ? "Este AGV não informa o broker (firmware anterior à 0.13)." : "--"}</div>`;
    return `<div class="broker-agv" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap">
        <div style="min-width:0"><div class="suave" style="font-size:12px">Broker MQTT</div>${linha}</div>
        ${podeTrocar && b ? `<button type="button" class="btn btn-mini" data-trocar-broker>Trocar broker</button>` : ""}
    </div>`;
}

async function trocarBrokerAgv() {
    const agv = agvAtual();
    if (!agv) { ui.aviso("Escolha um AGV.", "aviso"); return; }
    if (!agv.online || !canalDisponivel(agv)) { ui.aviso("O AGV precisa estar online para trocar de broker.", "erro"); return; }
    if (agv.emergencia || Number(agv.velocidade || 0) !== 0 || ["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO"].includes(agv.estadoMissao)) {
        ui.aviso("Troque o broker com o AGV parado e sem missão.", "aviso"); return;
    }
    const atual = brokerDoAgv(agv) || {};
    const v = await ui.formulario({
        titulo: `Trocar o broker do ${agv.nome || agv.id}`,
        texto: "O AGV testa o broker novo. Se não conectar em 2 minutos, ele volta sozinho para o atual. Use o mesmo endereço nos outros AGVs e no site (Usuários › MQTT), senão eles deixam de se enxergar.",
        confirmar: "Testar e trocar",
        campos: [
            { nome: "modo", rotulo: "O que fazer", valor: "TROCAR", largo: true, opcoes: [["TROCAR", "Usar outro broker"], ["PADRAO", "Voltar ao broker gravado no firmware"]] },
            { nome: "host", rotulo: "Endereço (sem wss:// e sem porta)", valor: atual.host || "", largo: true, dica: "Ex.: mosquitto.fabrica.local ou 192.168.0.10" },
            { nome: "porta", rotulo: "Porta", tipo: "number", valor: atual.porta || 8883 },
            { nome: "seguranca", rotulo: "Segurança", valor: atual.seguranca || "tls", opcoes: [["tls", "TLS com certificado (EMQX)"], ["tls_sem_verificar", "TLS sem conferir certificado"], ["aberto", "Sem TLS (só rede local)"]] },
            { nome: "usuario", rotulo: "Usuário", valor: atual.usuario || "" },
            { nome: "senha", rotulo: "Senha", tipo: "password", valor: "", dica: "Não aparece em lugar nenhum depois de enviada." }
        ]
    });
    if (!v) return;
    let comando;
    if (v.modo === "PADRAO") comando = { acao: "PADRAO" };
    else {
        const host = String(v.host || "").trim().replace(/^(wss?|mqtts?):\/\//, "").replace(/[:/].*$/, "");
        const porta = Number(v.porta);
        if (!host || !(porta >= 1 && porta <= 65535)) { ui.aviso("Confira o endereço e a porta.", "erro"); return; }
        if (v.seguranca === "aberto" && !(await ui.confirmar({ titulo: "Broker sem TLS?", texto: "Sem TLS, usuário, senha e comandos passam sem criptografia. Use só num broker dentro da rede da fábrica.", confirmar: "Usar assim", perigo: true }))) return;
        comando = { acao: "TROCAR", host, porta, usuario: String(v.usuario || ""), senha: String(v.senha || ""), seguranca: v.seguranca };
    }
    const enviado = publicar("comando/broker", JSON.stringify(comando), agv.id);
    if (enviado === false) { ui.aviso("Não foi possível enviar o comando.", "erro"); return; }
    ui.aviso("Enviado. O AGV vai testar o broker; o resultado aparece aqui e no histórico.", "info");
}
document.addEventListener("click", e => { if (e.target.closest("[data-trocar-broker]")) trocarBrokerAgv(); });

async function enviarComandoCalibracaoQTR(acao) {
    const agv = agvAtual();
    if (!agv) { ui.aviso("Escolha um AGV.", "aviso"); return; }
    if (!canalDisponivel(agv)) { ui.aviso("MQTT desconectado.", "erro"); return; }
    const calibracao = obterCalibracaoQTR(agv);
    if (acao === "INICIAR") {
        if (!agv.online) { ui.aviso("O AGV está offline.", "erro"); return; }
        if (agv.emergencia || Number(agv.velocidade || 0) !== 0 || ["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO"].includes(agv.estadoMissao)) {
            ui.aviso("A calibração exige o AGV parado, sem emergência e sem missão em execução.", "aviso");
            return;
        }
        if (calibracao.emAndamento) { ui.aviso("Já existe uma calibração em andamento.", "aviso"); return; }
    } else if (!calibracao.emAndamento) {
        ui.aviso("Não existe calibração em andamento.", "aviso");
        return;
    }
    const textos = {
        INICIAR: ["Calibrar o seguidor de linha?", "Depois de iniciar, passe o AGV devagar sobre a linha, para os dois lados, até todos os sensores ficarem verdes.", "Iniciar"],
        FINALIZAR: ["Salvar a calibração?", "O AGV confere se todos os sensores viram claro e escuro e grava a calibração na memória.", "Salvar"],
        CANCELAR: ["Cancelar a calibração?", "A calibração anterior continua valendo.", "Cancelar calibração"]
    };
    const [titulo, texto, botao] = textos[acao];
    if (!(await ui.confirmar({ titulo, texto, confirmar: botao, perigo: acao === "CANCELAR" }))) return;
    if (acao === "INICIAR") agv.qtrCalibVisto = { min: Array(8).fill(4095), max: Array(8).fill(0), desde: Date.now() };
    const enviado = publicar(TOPICOS.comando.calibracaoQtr, JSON.stringify({ acao }), agv.id);
    if (enviado === false) ui.aviso("Não foi possível enviar o comando.", "erro");
}

function iniciarCalibracaoQTR() { enviarComandoCalibracaoQTR("INICIAR"); }
function finalizarCalibracaoQTR() { enviarComandoCalibracaoQTR("FINALIZAR"); }
function cancelarCalibracaoQTR() { enviarComandoCalibracaoQTR("CANCELAR"); }


/* ============================================================
   MISSÃO ATUAL (Visão Geral)
   ============================================================ */

const TEXTOS_CAUSA = {
    STOP: "STOP acionado", EMERGENCIA: "emergência", BARREIRA: "obstáculo à frente",
    FALHA_MCP: "falha de comunicação do painel", FALHA_SENSOR: "falha dos sensores de distância",
    FALHA_TECNICA: "falha técnica", MUDANCA_MODO: "seletora foi para MANUAL", RFID: "RFID", NENHUMA: "—"
};

function textoCausa(causa) {
    return TEXTOS_CAUSA[causa] || String(causa || "").toLowerCase();
}

// Etapa do Atta -> etapa da missão (0.16: uma rota longa vira várias etapas de movimento)
function passoDaEtapa(agv, indice) {
    const c = agv?.missaoCompilada;
    const e = c && c.missao === (agv.missaoAtual || agv.missaoCarregada) ? c.etapas?.[indice] : null;
    return e && Number.isInteger(e.passo) ? e.passo : indice;
}

// 0.16: a rota respeita o que o modelo do AGV consegue fazer (comboio sem giro, raio, guia)
function opcoesRotaAgv(agv, comCargaAtual = true) {
    const perfil = typeof Modelos !== "undefined" && Modelos.perfil ? Modelos.perfil(agv) : null;
    if (!perfil) return {};
    return { perfil, carregado: comCargaAtual && typeof garraCarregada === "function" ? Boolean(garraCarregada(agv)) : false,
        velEncosto: typeof Configuracao !== "undefined" ? Configuracao.valor("velEncostoMs") : null };   // 0.40
}

function descreverEtapaMissao(etapa) {
    if (!etapa) return "--";
    switch (etapa.tipo) {
        case "IR_PARA": return `Ir para ${nomeCurtoDestino(etapa.destino)}`;
        case "AGUARDAR": return `Aguardar ${etapa.tempo} s`;
        case "AGUARDAR_CONFIRMACAO": return "Aguardar confirmação";
        case "CARREGAR": return "Pegar carga";
        case "DESCARREGAR": return "Entregar carga";
        default: return etapa.tipo;
    }
}

// Progresso fino: etapas feitas + fração do trecho atual
function progressoDetalhado(agv, missao) {
    const total = agv.totalEtapasMissao || missao?.etapas?.length || 0;
    if (!total) return 0;
    const indice = Number(agv.etapaMissao) || 0;
    let fracao = 0;
    const compilada = agv.missaoCompilada;
    const etapa = compilada && compilada.missao === (agv.missaoAtual || agv.missaoCarregada) ? compilada.etapas[indice] : null;
    if (agv.missaoAtual && etapa && etapa.tipo === "MOVIMENTO" && etapa.trechos.length) {
        const comprimentos = etapa.trechos.map(t => Number(t.comprimento) || 0);
        const soma = comprimentos.reduce((a, b) => a + b, 0) || 1;
        const t = Number(agv.trechoMissao) || 0;
        const feito = comprimentos.slice(0, t).reduce((a, b) => a + b, 0);
        const p = agv.progressoTrecho;
        const dentro = p && p.fase !== "ODOMETRIA" && p.trecho === t ? Math.min(comprimentos[t] || 0, p.distancia || 0) : 0;
        fracao = Math.max(0, Math.min(1, (feito + dentro) / soma));
    }
    return Math.max(0, Math.min(100, (indice + fracao) / total * 100));
}

function montarHtmlMissaoAtual(agv) {
    if (agv.carregamentoPendente) {
        return `
            <div class="missao-cabecalho"><div><h2>Missão</h2><div class="sub"><span class="mono">${escaparHtml(agv.carregamentoPendente.missaoId)}</span> · enviando</div></div></div>
            <div class="missao-dica azul" style="margin-top:12px">Aguardando o AGV validar a missão…</div>`;
    }
    const missaoId = agv.missaoAtual || agv.missaoCarregada;
    if (!missaoId) {
        const ultima = agv.estadoMissao === "CONCLUIDA" ? "Última missão concluída." : agv.estadoMissao === "ERRO" ? "A última missão terminou com erro." : agv.estadoMissao === "CANCELADA" ? "A última missão foi cancelada." : "";
        return `
            <div class="missao-cabecalho"><div><h2>Missão</h2><div class="sub">Nenhuma missão carregada</div></div></div>
            <div class="missao-vazia-vg" style="font-size:13px;margin-top:8px">${ultima} Escolha uma missão abaixo e carregue no AGV. O início é sempre no botão START MISSÃO do AGV.</div>`;
    }
    const missao = obterMissaoPorId(missaoId);
    const etapas = missao ? missao.etapas : [];
    const total = etapas.length || agv.totalEtapasMissao;
    const indiceAgv = Number(agv.etapaMissao) || 0;
    const indice = passoDaEtapa(agv, indiceAgv);     // etapa da missão (rota longa = várias no Atta)
    const estado = agv.estadoMissao;
    const carregada = estado === "CARREGADA";
    const progresso = carregada ? 0 : progressoDetalhado(agv, missao);

    const compilada = agv.missaoCompilada && agv.missaoCompilada.missao === missaoId ? agv.missaoCompilada : null;
    let extraAtual = "";
    let classeAtual = "";
    if (estado === "EM_EXECUCAO") {
        const ce = compilada?.etapas?.[indiceAgv];
        if (ce && ce.tipo === "MOVIMENTO" && ce.trechos.length) extraAtual = `trecho ${Math.min((Number(agv.trechoMissao) || 0) + 1, ce.trechos.length)} de ${ce.trechos.length}`;
        else if (etapas[indice]?.tipo === "AGUARDAR") extraAtual = `${etapas[indice].tempo} s`;
        else extraAtual = "agora";
    } else if (estado === "INTERROMPIDA") {
        extraAtual = textoCausa(agv.causaInterrupcao);
        classeAtual = agv.causaInterrupcao === "EMERGENCIA" ? "erro" : "pausa";
    } else if (estado === "AGUARDANDO_CONFIRMACAO") {
        extraAtual = "aguarda você";
        classeAtual = "pausa";
    }

    const itens = etapas.map((etapa, i) => {
        let classe = "", marca = String(i + 1), extra = "";
        if (!carregada && i < indice) { classe = "feita"; marca = ui.icone("ok", "icone-p"); }
        else if (!carregada && i === indice) { classe = `atual ${classeAtual}`; extra = extraAtual; }
        return `<li class="${classe}"><span class="marca-etapa">${marca}</span><span>${escaparHtml(descreverEtapaMissao(etapa))}</span>${extra ? `<span class="timeline-extra">${escaparHtml(extra)}</span>` : ""}</li>`;
    }).join("");

    let dica = "";
    switch (estado) {
        case "CARREGADA":
            dica = agv.modo === "AUTOMATICO" && agv.fila?.partidaEm != null
                ? `<div class="missao-dica azul">${agv.fila.saida ? "Saindo para liberar o ponto" : "Da fila: parte sozinha"} em <b>${Number(agv.fila.partidaEm)} s</b> (a fita pisca em verde). START MISSÃO parte agora.</div>`
                : agv.modo === "AUTOMATICO"
                ? `<div class="missao-dica azul">Pronta. Aperte <b>START MISSÃO</b> no painel do AGV para começar.</div>`
                : `<div class="missao-dica ambar">Passe a seletora para <b>AUTOMÁTICO</b> e aperte <b>START MISSÃO</b> no AGV.</div>`;
            break;
        case "AGUARDANDO_CONFIRMACAO":
            dica = `<div class="missao-dica ciano"><b>${escaparHtml(etapas[indice]?.mensagem || "Confirmar etapa")}</b><br>Confirme aqui ou no botão START MISSÃO do AGV.</div>
                    <button type="button" class="btn btn-primario btn-confirmar-etapa" onclick="confirmarEtapaAGV()">Confirmar etapa</button>`;
            break;
        case "INTERROMPIDA":
            dica = agv.causaInterrupcao === "EMERGENCIA"
                ? (agv.emergencia
                    ? `<div class="missao-dica vermelho">Parada por emergência. Confira a área, solte o botão de emergência e aperte REARME no AGV.</div>`
                    : agv.ligado !== "LIGADO"
                        ? `<div class="missao-dica ambar">Parada por emergência. Aperte REARME, depois START (liga o AGV) e START MISSÃO para continuar.</div>`
                        : `<div class="missao-dica ambar">Parada por emergência. Aperte REARME no AGV: a missão continua sozinha.</div>`)
                : agv.causaInterrupcao === "BARREIRA"
                    ? `<div class="missao-dica ambar">Obstáculo à frente. O AGV continua sozinho quando a frente ficar livre.</div>`
                    : agv.aguardandoRearme
                        ? `<div class="missao-dica ambar">Parada: ${escaparHtml(textoCausa(agv.causaInterrupcao))}. Aperte REARME no AGV primeiro.</div>`
                        : agv.ligado !== "LIGADO"
                            ? `<div class="missao-dica ambar">Parada: ${escaparHtml(textoCausa(agv.causaInterrupcao))}. Aperte START (liga o AGV) e depois START MISSÃO para retomar.</div>`
                            : `<div class="missao-dica ambar">Parada: ${escaparHtml(textoCausa(agv.causaInterrupcao))}. Resolva e aperte START MISSÃO no AGV para retomar.</div>`;
            break;
    }

    return `
        <div class="missao-cabecalho">
            <div><h2>Missão</h2><div class="sub"><span class="mono">${escaparHtml(missaoId)}</span>${missao?.nome ? ` · ${escaparHtml(missao.nome)}` : ""}</div></div>
            <span class="mono suave" style="font-size:13px">${carregada ? "carregada" : `etapa ${Math.min(indice + 1, total)} de ${total}`}</span>
        </div>
        <div class="barra-progresso" style="margin:12px 0"><div style="width:${progresso.toFixed(1)}%"></div></div>
        <ol class="timeline">${itens}</ol>
        ${dica ? `<div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">${dica}</div>` : ""}`;
}


/* ============================================================
   SENSORES
   ============================================================ */

const SINAIS_LED_SITE = {
    INICIANDO: ["#F2F4F7", "perseguicao", "Iniciando"],
    FALHA: ["#FF2FB9", "pisca", "Falha técnica ou erro na missão"],
    EMERGENCIA: ["#FF3B3B", "estrobo", "Emergência"],
    REARME: ["#FFB000", "pisca", "Aguardando rearme"],
    DESLIGADO: ["#8A939E", "respira", "Desligado (STOP)"],
    OBSTACULO: ["#FF6A1A", "respira-rapida", "Obstáculo à frente"],
    MANUTENCAO: ["#F2F4F7", "perseguicao", "Calibração, teste ou atualização"],
    MANUAL_PRONTO: ["#2F6BFF", "fixo", "Manual, parado"],
    MANUAL_ANDANDO: ["#2F6BFF", "perseguicao", "Manual, andando"],
    PASSAR_AUTOMATICO: ["#2F6BFF", "pisca", "Missão carregada: passe para AUTOMÁTICO"],
    AUTO_PRONTO: ["#22D35B", "fixo", "Automático, pronto"],
    APERTE_START: ["#22D35B", "pisca", "Missão pronta: aperte START MISSÃO"],
    MISSAO_ANDANDO: ["#22D35B", "perseguicao", "Em missão, andando"],
    MISSAO_PARADA: ["#22D35B", "respira", "Em missão, parado numa etapa"],
    CONFIRMACAO: ["#22D8FF", "pisca", "Aguardando confirmação do operador"],
    CONCLUIDA: ["#22D35B", "flash3", "Missão concluída"],
    TESTE_LEDS: ["#F2F4F7", "fixo", "Teste dos LEDs"],
    PARTINDO: ["#22D35B", "estrobo", "Vai partir sozinho (fila ou liberar o ponto)"],
    PARTINDO_BERCO: ["#9B5CFF", "pisca", "Vai para o berço"],
    INDO_BERCO: ["#9B5CFF", "perseguicao", "Indo para o berço"],
    TURNO_ENCERRADO: ["#9B5CFF", "respira", "Turno encerrado"],
    EM_MANUTENCAO: ["#F2F4F7", "fixo", "Em manutenção: não aceita missão"],
    FAIXA: ["#FFB000", "pisca", "Na faixa de pedestre: parado 1 s antes e atravessando devagar"]
};

const NOMES_EFEITO = { fixo: "aceso", pisca: "piscando", estrobo: "piscando rápido", respira: "respirando", "respira-rapida": "respirando rápido", perseguicao: "correndo", flash3: "3 piscadas" };

function fitaLedHtml(nome, quantidade = 5, classe = "") {
    const sinal = SINAIS_LED_SITE[nome];
    if (!sinal) return `<span class="fita-led ${classe}">${"<i></i>".repeat(quantidade)}</span>`;
    const [cor, efeito] = sinal;
    const leds = Array.from({ length: quantidade }, (_, i) =>
        `<i class="fx-${efeito}" style="--led:${cor};--i:${i};--n:${quantidade}"></i>`).join("");
    return `<span class="fita-led ${classe}">${leds}</span>`;
}

function renderizarSensores() {
    const agv = agvAtual();
    if (!agv) return;
    const set = (id, valor) => { const el = document.getElementById(id); if (el) el.textContent = valor; };
    const atualizado = agv.online ? "ao vivo" : "offline · últimos valores recebidos";
    const sub = document.getElementById("subtituloTela");
    if (sub) sub.textContent = `AGV ${agv.id} · ${agv.nome} — ${atualizado}`;

    // ---------------- QTR ----------------
    const qtr = agv.sensores?.qtr || {};
    const brutos = Array.isArray(qtr.sensores) ? qtr.sensores : [];
    const normalizados = Array.isArray(qtr.normalizados) ? qtr.normalizados : [];
    const caixa = document.getElementById("qtrSensores");
    if (caixa && !caixa.children.length) {
        caixa.innerHTML = Array.from({ length: 8 }, (_, i) =>
            `<div class="qtr-barra"><div class="qtr-coluna"><i id="qtrA${i}"></i></div><strong id="qtrValorA${i}">--</strong><span>S${i}</span></div>`).join("");
    }
    for (let i = 0; i < 8; i++) {
        const barra = document.getElementById(`qtrA${i}`);
        const bruto = brutos[i];
        const altura = qtr.calibrado ? (Number(normalizados[i]) || 0) / 10 : typeof bruto === "number" ? bruto / 4095 * 100 : 0;
        if (barra) {
            barra.style.height = `${Math.max(0, Math.min(100, altura))}%`;
            barra.classList.toggle("forte", altura > 60);
        }
        set(`qtrValorA${i}`, typeof bruto === "number" ? bruto : "--");
    }
    const pilula = document.getElementById("qtrPilula");
    if (pilula) {
        pilula.className = `pilula ${!agv.online ? "cinza" : qtr.linha ? "verde" : "ambar"}`;
        pilula.textContent = !agv.online ? "Sem dados" : qtr.linha ? "Linha detectada" : "Sem linha";
    }
    const posicao = document.getElementById("qtrLinhaPosicao");
    if (posicao) {
        // posição 0..7000 (sensor 0 à direita): 0 = direita
        const p = Number(qtr.posicao);
        const fracao = Number.isFinite(p) ? 1 - Math.max(0, Math.min(7000, p)) / 7000 : 0.5;
        posicao.classList.toggle("sem-linha", !qtr.linha);
        posicao.firstElementChild.style.left = `${(qtr.linha ? fracao : 0.5) * 100}%`;
    }
    set("qtrPosicao", qtr.linha ? qtr.posicao : "SEM LINHA");
    set("qtrErro", qtr.linha && typeof qtr.erro === "number" ? (qtr.erro > 0 ? "+" : "") + qtr.erro : "--");
    const qtrCorrecao = document.getElementById("qtrCorrecao");
    if (qtrCorrecao) qtrCorrecao.innerHTML = typeof qtr.correcao === "number" ? `${ui.numero(qtr.correcao, 2)} <span class="unidade">rad/s</span>` : "--";
    set("qtrSub", qtr.calibrado ? "Calibrado · sensor 0 à direita" : "Sem calibração: as barras mostram o valor bruto · sensor 0 à direita");
    atualizarPainelCalibracaoQTR(agv);

    // ---------------- VL53 ----------------
    const vl53 = agv.sensores?.vl53 || {};
    const limite = Number(vl53.limite) || 1000;
    const alcance = 2000;
    set("vl53Sub", `Os dois olham para a frente · limite atual ${ui.numero(limite / 1000, 2)} m (${agv.modo === "MANUAL" ? "manual" : "automático"})`);
    set("vl53EscalaLimite", `barreira ${ui.numero(limite / 1000, 2)} m`);
    [1, 2].forEach(n => {
        const d = vl53[`d${n}`];
        const valido = vl53[`v${n}`];
        const barra = document.getElementById(`vl53Barra${n}`);
        const marca = document.getElementById(`vl53Limite${n}`);
        if (marca) marca.style.left = `${Math.min(100, limite / alcance * 100)}%`;
        let texto = "--", largura = 0, perto = false, estado = "";
        if (typeof d === "number") {
            if (!valido) { texto = "sem leitura"; estado = "Sem leitura recente: o AGV para por segurança se durar mais de 0,3 s."; }
            else if (d < 0) { texto = "fora de alcance (livre)"; largura = 100; }
            else { texto = `${ui.numero(d / 1000, 2)} m`; largura = Math.min(100, d / alcance * 100); perto = d < limite; estado = perto ? "Objeto dentro da barreira" : ""; }
        }
        set(`vl53Valor${n}`, texto);
        set(`vl53Estado${n}`, estado);
        if (barra) { barra.style.width = `${largura}%`; barra.classList.toggle("perto", perto); }
    });
    const vlPilula = document.getElementById("vl53Pilula");
    if (vlPilula) {
        const b = agv.barreira;
        vlPilula.className = `pilula ${!agv.online ? "cinza" : b === "INVADIDA" ? "vermelho" : b === "FALHA_LEITURA" ? "ambar" : "verde"}`;
        vlPilula.textContent = !agv.online ? "Sem dados" : b === "INVADIDA" ? "Invadida" : b === "FALHA_LEITURA" ? "Falha de leitura" : "Livre";
    }

    // ---------------- RFID ----------------
    const rfid = agv.sensores?.rfid || {};
    const rfidStatus = document.getElementById("rfidStatus");
    if (rfidStatus) { rfidStatus.className = `pilula ${agv.online ? "verde" : "cinza"}`; rfidStatus.textContent = agv.online ? "Online" : "Offline"; }
    set("rfidUltimo", rfid.ultimo && rfid.ultimo !== "--" ? rfid.ultimo : "Nenhuma tag");
    set("rfidEstacao", descreverTag(rfid.ultimo));
    set("rfidHorario", rfid.quando ? tempoRelativo(rfid.quando) : rfid.horario || "--");
    set("rfidResultado", rfid.resultado || "--");
    const lista = document.getElementById("rfidLista");
    if (lista) {
        const itens = (agv.rfidHistorico || []).slice(0, 6);
        ui.trocarHtml(lista, itens.length ? itens.map(r =>
            `<li><span>${new Date(r.quando).toLocaleTimeString("pt-BR")}</span><span>${escaparHtml(r.codigo)}</span><span class="${descreverTag(r.codigo) === "fora da planta" ? "texto-aviso" : ""}">${escaparHtml(descreverTag(r.codigo))}</span></li>`).join("")
            : `<li><span></span><span class="suave">Nenhuma leitura ainda</span><span></span></li>`);
    }

    renderizarPainelEntradas(agv);
}

function descreverTag(codigo) {
    if (!codigo || codigo === "--") return "--";
    const achado = Planta.localizarRfid(plantaPublicada(), codigo);
    if (!achado) return "fora da planta";
    if (achado.tipo === "NO") return Planta.nomeDoPonto(plantaPublicada(), achado.no.id);
    return `tag do segmento ${achado.segmento.id}`;
}

// Entradas do MCP: bit 0 START, 1 REARME, 2 EMERGÊNCIA (1 = solta), 3 SELETORA (1 = AUTO),
// 4 STOP (1 = solto), 5 START MISSÃO
function renderizarPainelEntradas(agv) {
    const caixa = document.getElementById("painelEntradas");
    const luzes = document.getElementById("painelLuzes");
    if (!caixa || !luzes) return;
    const bits = Number(agv.entradas);
    const conhecido = agv.online && Number.isFinite(bits) && bits >= 0;
    const bit = n => Boolean(bits & (1 << n));
    const entrada = (nome, ativo, textoAtivo, textoNormal, perigo) => `
        <div class="entrada ${conhecido && ativo ? (perigo ? "perigo" : "ativa") : ""}"><i></i>
            <span><b>${nome}</b><small>${!conhecido ? "sem dados" : ativo ? textoAtivo : textoNormal}</small></span></div>`;
    ui.trocarHtml(caixa, [
        entrada("START", bit(0), "pressionado", "solto"),
        entrada("STOP", !bit(4), "acionado (travado)", "solto", true),
        entrada("EMERGÊNCIA", !bit(2), "acionada", "solta", true),
        entrada("REARME", bit(1), "pressionado", "solto"),
        entrada("START MISSÃO", bit(5), "pressionado", "solto"),
        entrada("SELETORA", !bit(3), "MANUAL", "AUTOMÁTICO")
    ].join(""));
    if (!conhecido && agv.online && bits === -1) caixa.insertAdjacentHTML("afterbegin", `<div class="missao-dica vermelho" style="grid-column:1/-1">O painel (MCP23017) não está respondendo.</div>`);

    const leds = agv.leds;
    const sinal = SINAIS_LED_SITE[leds];
    const startMissaoAceso = ["EM_EXECUCAO"].includes(agv.estadoMissao) && leds !== "APERTE_START" && leds !== "CONFIRMACAO";
    const startMissaoPisca = leds === "APERTE_START" || leds === "CONFIRMACAO" || leds === "PARTINDO" || leds === "PARTINDO_BERCO";
    const rearmePisca = agv.aguardandoRearme && !agv.emergencia;
    const luz = (classeLed, cor, nome, texto) => `
        <div class="luz"><span class="luz-led ${classeLed}" style="--led:${cor}"></span><span><b>${nome}</b><small>${texto}</small></span></div>`;
    ui.trocarHtml(luzes, [
        luz(!agv.online ? "" : startMissaoPisca ? "pisca" : startMissaoAceso ? "aceso" : "", "var(--accent)", "START MISSÃO",
            !agv.online ? "sem dados" : startMissaoPisca ? (leds === "CONFIRMACAO" ? "piscando · confirma a etapa" : "piscando · missão pronta") : startMissaoAceso ? "aceso · missão em andamento" : "apagado"),
        luz(!agv.online ? "" : rearmePisca ? "pisca" : "", "#F0C419", "REARME", !agv.online ? "sem dados" : rearmePisca ? "piscando · aperte para rearmar" : "apagado"),
        `<div class="luz">${fitaLedHtml(agv.online ? leds : null, 5)}<span><b>Fitas de LED</b><small>${!agv.online ? "sem dados" : sinal ? `${NOMES_EFEITO[sinal[1]]} · ${sinal[2]}` : escaparHtml(leds || "--")}</small></span></div>`
    ].join(""));
}


/* ============================================================
   DIAGNÓSTICO
   ============================================================ */

function nivelPorErros(n) {
    return n > 0 ? "aviso" : "ok";
}

function itemAutoteste(agv, id) {
    return (agv.autoteste?.itens || []).find(i => i.id === id) || null;
}

function componentesDiagnostico(agv) {
    const d = agv.diagnostico || {};
    const e = d.erros || {};
    const conhecido = Boolean(agv.diagnostico);
    const hardwareFalha = agv.sistema?.hardware && agv.sistema.hardware !== "OK" ? agv.sistema.hardware : "";
    const lista = [];
    const add = (nome, detalhe, nivel, contagem, idAutoteste) => {
        const at = idAutoteste ? itemAutoteste(agv, idAutoteste) : null;
        if (at && at.nivel === "FALHA") { nivel = "falha"; detalhe = at.detalhe; }
        else if (at && at.nivel === "AVISO" && nivel === "ok") { nivel = "aviso"; detalhe = at.detalhe; }
        lista.push({ nome, detalhe, nivel: conhecido || at ? nivel : "", contagem: conhecido ? String(contagem ?? 0) : "--" });
    };
    add("Painel de botões (MCP23017)", d.entradas === -1 ? "Sem resposta no endereço 0x20" : "Respondendo · endereço 0x20",
        d.entradas === -1 || /MCP/i.test(hardwareFalha) ? "falha" : nivelPorErros(e.mcp), e.mcp, "mcp");
    add("Multiplexador I²C (TCA9548A)", "Endereço 0x70", /TCA/i.test(hardwareFalha) ? "falha" : nivelPorErros(e.tca), e.tca, "tca");
    add("Distância esquerdo (VL53L1X)", e.vl53_1 > 0 ? "Canal 0 · falhas de leitura (cabo ou conector?)" : "Canal 0", nivelPorErros(e.vl53_1), e.vl53_1, "vl53_1");
    add("Distância direito (VL53L1X)", e.vl53_2 > 0 ? "Canal 1 · falhas de leitura (cabo ou conector?)" : "Canal 1", nivelPorErros(e.vl53_2), e.vl53_2, "vl53_2");
    const calibrado = agv.sensores?.qtr?.calibrado;
    add("Seguidor de linha (QTR)", `${calibrado ? "Calibrado" : "Sem calibração"} · linha perdida ${e.linhaPerdida ?? 0}×`,
        calibrado === false ? "aviso" : "ok", e.linhaPerdida, "qtr");
    add("Leitor RFID (RDM6300)", `${ui.milhar(d.rfidLeituras ?? 0)} leituras · ${e.rfidInvalidos ?? 0} quadros inválidos`,
        nivelPorErros(e.rfidInvalidos), e.rfidInvalidos, "rfid");
    const g = agv.garra;
    add("Garra (motor 5)", g ? (g.estado === "NAO_CONFIGURADA" ? "Desativada (GARRA_CURSO = 0)" : `Curso de ${g.curso} passos · em ${g.posicao}`) : "--", "ok", 0, "garra");
    const p = agv.parametros || {};
    add("Fitas de LED", `Fita 1: ${p.LEDS_FITA_ESTADO ?? "--"} LEDs · Fita 2: ${p.LEDS_FITA_COMUNICACAO ?? "--"} LEDs · ${SINAIS_LED_SITE[d.leds]?.[2] || d.leds || "--"}`, "ok", 0);
    add("Wi-Fi e broker", `${d.quedasWifi ?? 0} quedas do Wi-Fi · ${d.quedasMqtt ?? 0} do MQTT desde que ligou`,
        (d.quedasWifi || 0) + (d.quedasMqtt || 0) > 3 ? "aviso" : "ok", (d.quedasWifi || 0) + (d.quedasMqtt || 0), "wifi");
    add("Memória de configuração", agv.parametros ? `${Object.keys(agv.parametros).length} parâmetros recebidos` : "Aguardando parâmetros", "ok", 0, "braco");
    if (hardwareFalha) lista.unshift({ nome: "Inicialização do hardware", detalhe: hardwareFalha, nivel: "falha", contagem: "!" });
    return lista;
}

function guardarHistoricoDiagnostico(agv, dados) {
    const lista = agv.loopHistorico || (agv.loopHistorico = []);
    lista.push({ t: Date.now(), medio: Number(dados.loopMedioUs) || 0, max: Number(dados.loopMaxUs) || 0 });
    while (lista.length > 72) lista.shift();
}

function barrasWifi(rssi) {
    if (!Number.isFinite(rssi) || rssi >= 0) return 0;
    return rssi >= -55 ? 4 : rssi >= -67 ? 3 : rssi >= -75 ? 2 : rssi >= -85 ? 1 : 0;
}

function renderizarDiagnostico() {
    const agv = agvAtual();
    if (typeof MonitorIO !== "undefined") MonitorIO.desenhar();   // 0.25: monitor de I/O
    if (!agv) return;
    const d = agv.diagnostico || {};
    const sistema = agv.sistema || {};
    const conhecido = Boolean(agv.diagnostico);

    // resumo
    const componentes = componentesDiagnostico(agv);
    const falhas = componentes.filter(c => c.nivel === "falha");
    const avisos = componentes.filter(c => c.nivel === "aviso");
    const resumo = document.getElementById("diagResumo");
    if (resumo) {
        const tipo = !agv.online && !conhecido ? "" : falhas.length ? "falha" : avisos.length ? "aviso" : conhecido ? "ok" : "";
        const pior = falhas[0] || avisos[0];
        resumo.className = `diag-resumo ${tipo}`;
        ui.trocarHtml(resumo, `
            <div style="display:flex;align-items:center;gap:14px">
                <span class="diag-resumo-icone">${ui.icone(tipo === "ok" ? "ok" : tipo ? "alerta" : "info", "icone-g")}</span>
                <div>
                    <div class="diag-resumo-titulo">${!conhecido ? (agv.online ? "Aguardando o primeiro diagnóstico" : "Sem dados") : falhas.length ? `${falhas.length} falha${falhas.length > 1 ? "s" : ""}` : avisos.length ? `${avisos.length} ponto${avisos.length > 1 ? "s" : ""} de atenção` : "Tudo certo"}</div>
                    <div class="suave">${conhecido ? `${componentes.length - falhas.length - avisos.length} de ${componentes.length} componentes sem problema` : agv.online ? "O AGV manda o diagnóstico a cada 5 s (firmware 0.7 ou mais novo)." : "O AGV está offline."}</div>
                </div>
            </div>
            <div class="diag-resumo-detalhe">${pior ? `<b>${escaparHtml(pior.nome)}</b>: ${escaparHtml(pior.detalhe)}` : ""}</div>`);
    }
    const badge = document.getElementById("menuBadgeDiag");
    if (badge) badge.hidden = !(falhas.length || avisos.length);

    const comp = document.getElementById("diagComponentes");
    if (comp) ui.trocarHtml(comp, componentes.map(c => `
        <div class="componente ${c.nivel}"><i></i><span><b>${escaparHtml(c.nome)}</b><small>${escaparHtml(c.detalhe)}</small></span><span class="contagem">${escaparHtml(c.contagem)}</span></div>`).join(""));

    // comunicação
    const rssi = Number(d.rssi);
    const barras = barrasWifi(rssi);
    const qualidade = !conhecido ? "--" : barras >= 4 ? "Sinal ótimo" : barras === 3 ? "Sinal bom" : barras === 2 ? "Sinal fraco" : "Sinal ruim";
    const classeSinal = barras >= 3 ? "" : barras === 2 ? "fraco" : "ruim";
    const resposta = agv.online && agv.ultimoHeartbeat ? `${ui.numero((Date.now() - agv.ultimoHeartbeat) / 1000, 1)} s` : "--";
    const com = document.getElementById("diagComunicacao");
    if (com) ui.trocarHtml(com, `
        <div class="card-header"><h2>Comunicação</h2><span class="pilula ${agv.online ? "verde" : "vermelho"}">${agv.online ? "Online" : "Offline"}</span></div>
        <div class="sinal-wifi ${classeSinal}">
            <svg width="56" height="44" viewBox="0 0 56 44" role="img" aria-label="Sinal Wi-Fi: ${barras} de 4 barras">
                ${[0, 1, 2, 3].map(i => `<rect x="${2 + i * 14}" y="${32 - i * 10}" width="10" height="${10 + i * 10}" rx="2" class="${i < barras ? "on" : ""}"></rect>`).join("")}
            </svg>
            <div>
                <div style="font-weight:700;font-size:17px">${qualidade} <span class="mono suave" style="font-weight:500;font-size:14px">${Number.isFinite(rssi) && conhecido ? rssi + " dBm" : ""}</span></div>
                <div class="suave" style="font-size:12.5px">IP ${escaparHtml(sistema.ip || "--")} · ${escaparHtml(sistema.ota_host || "")}</div>
            </div>
        </div>
        <dl class="tiles" style="margin:14px 0 0">
            <div class="tile"><dt>Última mensagem</dt><dd>${resposta}</dd></div>
            <div class="tile"><dt>Quedas</dt><dd>${conhecido ? (d.quedasWifi || 0) + (d.quedasMqtt || 0) : "--"} <span class="unidade">desde ligar</span></dd></div>
            <div class="tile"><dt>Na fila</dt><dd>${conhecido ? d.filaEventos ?? 0 : "--"} <span class="unidade">eventos</span></dd></div>
        </dl>
        ${d.erroMqtt && d.erroMqtt !== 0 ? `<p class="suave" style="font-size:12.5px;margin-top:8px">Último código de erro do MQTT: ${escaparHtml(d.erroMqtt)}</p>` : ""}
        ${htmlBrokerAgv(agv)}`);

    // firmware
    const heap = Number(d.heap), heapMin = Number(d.heapMinimo);
    const heapPct = Number.isFinite(heap) ? Math.min(100, heap / 320000 * 100) : 0;
    const historico = agv.loopHistorico || [];
    const maxGrafico = Math.max(40000, ...historico.map(h => h.max));
    const pontos = historico.map((h, i) => `${historico.length > 1 ? (i / (historico.length - 1) * 300).toFixed(1) : 0},${(46 - h.max / maxGrafico * 42).toFixed(1)}`).join(" ");
    const y30 = (46 - 30000 / maxGrafico * 42).toFixed(1);
    const fw = document.getElementById("diagFirmwareCard");
    const segundos = Number(d.uptime ?? agv.uptime ?? sistema.uptime);
    if (fw) ui.trocarHtml(fw, `
        <div class="card-header"><h2>Firmware</h2><span class="pilula mono">${escaparHtml(sistema.versao || "--")}</span></div>
        <dl class="lista-dl">
            <dt>Ligado há</dt><dd class="mono">${agv.online && Number.isFinite(segundos) ? ui.duracao(segundos) : "--"}</dd>
            <dt>Último reinício</dt><dd>${escaparHtml(d.reinicio || "--")}</dd>
            <dt>Hardware</dt><dd>${escaparHtml(sistema.hardware || "--")}</dd>
        </dl>
        <div class="medidor" style="margin-top:14px">
            <div class="medidor-topo"><span>Memória livre</span><span>${Number.isFinite(heap) ? Math.round(heap / 1024) + " KB" : "--"} <span class="suave">${Number.isFinite(heapMin) ? `(mín. ${Math.round(heapMin / 1024)} KB)` : ""}</span></span></div>
            <div class="barra-progresso"><div style="width:${heapPct}%;background:${heap < 40000 ? "var(--amber)" : "var(--green)"}"></div></div>
        </div>
        <div class="medidor" style="margin-top:14px">
            <div class="medidor-topo"><span>Tempo de cada volta do programa</span><span>${conhecido ? ui.numero((d.loopMedioUs || 0) / 1000, 1) + " ms" : "--"} <span class="suave">${conhecido ? `(máx. ${ui.numero((d.loopMaxUs || 0) / 1000, 0)} ms)` : ""}</span></span></div>
            <svg class="grafico-loop" viewBox="0 0 300 48" preserveAspectRatio="none" role="img" aria-label="Tempo máximo do laço nos últimos minutos">
                <path d="M0 ${y30} H300" stroke="var(--amber)" stroke-dasharray="3 4" stroke-width="1" vector-effect="non-scaling-stroke"></path>
                ${historico.length > 1 ? `<polyline fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" points="${pontos}"></polyline>` : ""}
            </svg>
            <div class="suave" style="font-size:12px;margin-top:4px">Linha tracejada: 30 ms. Picos acontecem nas reconexões; os motores têm relógio próprio e não são afetados.</div>
        </div>`);

    // uso
    const u = d.uso || {};
    const km = Number(u.metros) / 1000;
    const manut = agv.manutencao || { intervaloKm: 50, ultimaKm: 0 };
    const desdeRevisao = Number.isFinite(km) ? Math.max(0, km - (manut.ultimaKm || 0)) : 0;
    const pctRevisao = Math.min(100, desdeRevisao / (manut.intervaloKm || 50) * 100);
    const usoCard = document.getElementById("diagUso");
    const valorUso = (v, f) => conhecido && v !== undefined ? f(v) : "--";
    if (usoCard) ui.trocarHtml(usoCard, `
        <div class="card-header"><h2>Uso e manutenção</h2><span>gravado no AGV</span></div>
        <div class="tiles">
            <div class="tile"><div class="tile-rotulo">Rodado</div><div class="tile-valor">${valorUso(u.metros, m => m >= 1000 ? ui.numero(m / 1000, 1) + " km" : ui.numero(m, 0) + " m")}</div></div>
            <div class="tile"><div class="tile-rotulo">Ligado</div><div class="tile-valor">${valorUso(u.horasLigado, h => ui.numero(h, h < 10 ? 1 : 0) + " h")}</div></div>
            <div class="tile"><div class="tile-rotulo">Energizado</div><div class="tile-valor">${valorUso(u.horasEnergizado, h => ui.numero(h, h < 10 ? 1 : 0) + " h")}</div></div>
            <div class="tile"><div class="tile-rotulo">Missões</div><div class="tile-valor">${valorUso(u.missoes, ui.milhar)}</div></div>
            <div class="tile"><div class="tile-rotulo">Com erro</div><div class="tile-valor">${valorUso(u.missoesErro, ui.milhar)}</div></div>
            <div class="tile"><div class="tile-rotulo">Emergências</div><div class="tile-valor">${valorUso(u.emergencias, ui.milhar)}</div></div>
        </div>
        <div class="editor-bloco" style="margin-top:12px">
            <div class="medidor-topo"><b>Revisão das rodas</b><span>${ui.numero(desdeRevisao, 1)} / ${ui.numero(manut.intervaloKm || 50, 0)} km</span></div>
            <div class="barra-progresso"><div style="width:${pctRevisao}%;background:${pctRevisao >= 85 ? "var(--amber)" : "var(--green)"}"></div></div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12.5px" class="suave">
                <span style="flex:1 1 160px">${pctRevisao >= 100 ? "Revisão vencida." : `Faltam ~${ui.numero(Math.max(0, (manut.intervaloKm || 50) - desdeRevisao), 1)} km.`} ${u.reinicios !== undefined ? `· ${u.reinicios} reinícios no total` : ""}</span>
                <label class="editor-com-unidade" style="width:130px"><input type="number" id="diagIntervaloRevisao" min="1" max="2000" step="1" value="${manut.intervaloKm || 50}" aria-label="Intervalo de revisão"><em>km</em></label>
                <button type="button" class="btn btn-mini" id="diagRevisaoFeita" ${conhecido ? "" : "disabled"}>Revisão feita</button>
            </div>
        </div>`);

    // autoteste
    const at = agv.autoteste;
    const atCard = document.getElementById("diagAutotesteCard");
    if (atCard) {
        const itens = at?.itens || [];
        const okCount = itens.filter(i => i.nivel === "OK" || i.nivel === "INFO").length;
        const resultado = at?.resultado;
        const pilula = !at ? `<span class="pilula cinza">Nunca rodou</span>`
            : resultado === "FALHA" ? `<span class="pilula vermelho">REPROVADO</span>`
            : resultado === "AVISO" ? `<span class="pilula ambar">COM AVISOS ${okCount}/${itens.length}</span>`
            : `<span class="pilula verde">APROVADO ${okCount}/${itens.length}</span>`;
        const nomes = { mcp: "Painel", painel: "Fiação do painel", tca: "I²C", vl53_1: "Distância esq.", vl53_2: "Distância dir.", qtr: "QTR", qtr_calibracao: "Calibração QTR", rfid: "RFID", rfid_ruido: "Ruído RFID", wifi: "Wi-Fi", memoria: "Memória", loop: "Tempo do laço", braco: "Braço", garra: "Garra" };
        const problemas = itens.filter(i => i.nivel === "AVISO" || i.nivel === "FALHA" || i.nivel === "INFO");
        ui.trocarHtml(atCard, `
            <div class="card-header" style="margin-bottom:6px"><h2>Último autoteste</h2>${agv.autotesteRodando ? `<span class="pilula azul">Rodando…</span>` : pilula}</div>
            <div class="suave" style="font-size:13px;margin-bottom:10px">${at ? `${at.recebido ? new Date(at.recebido).toLocaleString("pt-BR") : ""} · firmware ${escaparHtml(at.versao || "--")} · com o AGV ligado há ${ui.duracao(at.uptime)}` : "Confere painel, sensores, Wi-Fi, memória e configuração em 2 segundos, com o AGV parado."}</div>
            <div class="autoteste-itens">${itens.map(i => `<span class="autoteste-item ${i.nivel.toLowerCase()}" title="${escaparHtml(i.detalhe)}">${ui.icone(i.nivel === "OK" ? "ok" : i.nivel === "INFO" ? "info" : "alerta", "icone-p")}${escaparHtml(nomes[i.id] || i.id)}</span>`).join("")}</div>
            ${problemas.length ? `<ul class="autoteste-detalhes" style="margin-top:12px">${problemas.map(i => `<li><b class="${i.nivel === "FALHA" ? "texto-erro" : i.nivel === "AVISO" ? "texto-aviso" : ""}">${escaparHtml(nomes[i.id] || i.id)}</b><span>${escaparHtml(i.detalhe)}</span></li>`).join("")}</ul>` : ""}`);
    }
    const at2 = document.getElementById("diagAtualizado");
    if (at2) at2.textContent = agv.diagnosticoRecebido ? `Atualizado ${tempoRelativo(agv.diagnosticoRecebido)}` : "";
    const btnAuto = document.getElementById("diagAutoteste");
    const btnLeds = document.getElementById("diagTestarLeds");
    const podeTestar = agv.online && canalDisponivel(agv) && !["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO"].includes(agv.estadoMissao);
    if (btnAuto) btnAuto.disabled = !podeTestar || agv.autotesteRodando;
    if (btnLeds) btnLeds.disabled = !podeTestar;
}

async function rodarAutoteste() {
    const agv = agvAtual();
    if (!agv) return;
    if (Number(agv.velocidade) > 0.001) { ui.aviso("Pare o AGV antes do autoteste.", "aviso"); return; }
    const ok = await ui.confirmar({ titulo: "Rodar o autoteste?", texto: "O AGV fica parado por 2 segundos lendo todos os sensores. Mantenha a frente livre.", confirmar: "Rodar" });
    if (!ok) return;
    if (publicar(TOPICOS.comando.autoteste, JSON.stringify({ acao: "INICIAR" }), agv.id)) {
        agv.autotesteRodando = Date.now();
        setTimeout(() => { if (agv.autotesteRodando && Date.now() - agv.autotesteRodando >= 7900) { agv.autotesteRodando = null; ui.aviso("O AGV não respondeu ao autoteste.", "erro"); agendarAtualizacaoTela(); } }, 8000);
        registrarAcaoSite(agv.id, "sistema", "AUTOTESTE_SOLICITADO", "");
        renderizarDiagnostico();
    } else ui.aviso("Não foi possível enviar o comando.", "erro");
}

function testarLeds() {
    const agv = agvAtual();
    if (!agv) return;
    if (publicar(TOPICOS.comando.autoteste, JSON.stringify({ acao: "LEDS" }), agv.id)) {
        ui.aviso("Teste dos LEDs: as duas fitas passam por vermelho, verde, azul e branco. Confira se as cores aparecem nessa ordem; senão, ajuste a ordem das cores em Configurações › LEDs.", "info");
        registrarAcaoSite(agv.id, "sistema", "TESTE_LEDS_SOLICITADO", "");
    } else ui.aviso("Não foi possível enviar o comando.", "erro");
}

function relatorioDiagnostico(agv) {
    const d = agv.diagnostico || {};
    const linhas = [
        `Relatório do AGV ${agv.id} (${agv.nome}) — ${new Date().toLocaleString("pt-BR")}`,
        `Firmware ${agv.sistema?.versao || "--"} · IP ${agv.sistema?.ip || "--"} · ${agv.online ? "online" : "offline"}`,
        `Sinal ${d.rssi ?? "--"} dBm · memória ${d.heap ?? "--"} B (mín. ${d.heapMinimo ?? "--"}) · laço ${d.loopMedioUs ?? "--"} µs (máx. ${d.loopMaxUs ?? "--"})`,
        `Último reinício: ${d.reinicio || "--"} · quedas Wi-Fi ${d.quedasWifi ?? "--"}, MQTT ${d.quedasMqtt ?? "--"}`,
        "", "Componentes:"
    ];
    componentesDiagnostico(agv).forEach(c => linhas.push(`- [${(c.nivel || "?").toUpperCase()}] ${c.nome}: ${c.detalhe} (erros: ${c.contagem})`));
    if (agv.autoteste) {
        linhas.push("", `Autoteste (${agv.autoteste.resultado}):`);
        agv.autoteste.itens.forEach(i => linhas.push(`- [${i.nivel}] ${i.id}: ${i.detalhe}`));
    }
    const u = d.uso || {};
    linhas.push("", `Uso: ${u.metros ?? "--"} m · ${u.horasLigado ?? "--"} h ligado · ${u.missoes ?? "--"} missões (${u.missoesErro ?? "--"} com erro) · ${u.emergencias ?? "--"} emergências · ${u.reinicios ?? "--"} reinícios`);
    return linhas.join("\n");
}

document.getElementById("diagAutoteste")?.addEventListener("click", rodarAutoteste);
document.getElementById("diagTestarLeds")?.addEventListener("click", testarLeds);
document.getElementById("diagCopiar")?.addEventListener("click", () => {
    const agv = agvAtual();
    if (!agv) return;
    const texto = relatorioDiagnostico(agv);
    (navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject())
        .then(() => ui.aviso("Relatório copiado.", "sucesso"))
        .catch(() => ui.aviso("Não foi possível copiar automaticamente.", "erro"));
});
// 0.37: a ficha do Atta (identificação, uso, revisão e manutenções) para imprimir ou salvar em PDF
function fichaDoAtta(agv) {
    const e = escaparHtml;
    const d = agv.diagnostico || {}, u = d.uso || {}, s = agv.sistema || {};
    const km = Number(u.metros) / 1000;
    const manut = agv.manutencao || { intervaloKm: 50, ultimaKm: 0 };
    const desde = Number.isFinite(km) ? Math.max(0, km - (manut.ultimaKm || 0)) : null;
    const modelo = typeof Modelos !== "undefined" && agv.modelo ? Modelos.porId(agv.modelo) : null;
    const hist = typeof Manutencao !== "undefined" ? Manutencao.historico().filter(r => r.agv === agv.id).concat(Manutencao.lista().filter(r => r.agv === agv.id)).sort((a, b) => (b.inicio || 0) - (a.inicio || 0)) : [];
    const data = t => t ? new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
    const dur = r => r.fim ? `${Math.round((r.fim - r.inicio) / 60000)} min` : "em aberto";
    const empresa = window.Nuvem && Nuvem.emNuvem && Nuvem.emNuvem() ? Nuvem.empresa().nome : "";
    const linha = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha do Atta ${e(agv.id)}</title>
<style>@page{size:A4;margin:14mm}body{font-family:"IBM Plex Sans",system-ui,sans-serif;color:#15191E;font-size:10.5pt}h1{font-size:18pt;margin:0}h2{font-size:12pt;margin:18px 0 6px;border-bottom:2px solid #15191E;padding-bottom:3px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #DDE1E6;vertical-align:top}th{width:34%;color:#3A424C;font-weight:600}.cab{display:flex;justify-content:space-between;align-items:flex-end;gap:12px}
.suave{color:#5B6470}pre{white-space:pre-wrap;font:8.5pt "IBM Plex Mono",monospace;background:#F4F6F8;padding:8px;border-radius:4px}.barra{position:fixed;top:8px;right:8px}.barra button{font:600 13px sans-serif;padding:8px 14px;border-radius:6px;border:0;background:#1F66D6;color:#fff;cursor:pointer}@media print{.barra{display:none}}</style></head><body>
<div class="barra"><button type="button" onclick="window.print()">Imprimir ou salvar em PDF</button></div>
<div class="cab"><div><h1>Ficha do Atta ${e(agv.id)}</h1><div class="suave">${e(agv.nome || "")}${empresa ? " · " + e(empresa) : ""}</div></div><div class="suave">${data(Date.now())} · Eciton ${e(window.ECITON_VERSAO || "")}</div></div>
<h2>Identificação</h2><table>
${linha("Modelo", e(modelo ? modelo.nome : agv.modelo || "—"))}${linha("Número de série", e(agv.serie || "—"))}${linha("Firmware", e(s.versao || "—"))}
${linha("Situação agora", e(agv.online ? (agv.estadoMissao || "conectado") : "desconectado"))}${linha("Último ponto", e(agv.pontoAtual || "—"))}</table>
<h2>Uso e revisão</h2><table>
${linha("Rodado (gravado no Atta)", Number.isFinite(km) ? `${km.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km` : "—")}
${linha("Desde a última revisão das rodas", desde !== null ? `${desde.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km de ${manut.intervaloKm || 50} km` : "—")}
${linha("Reinícios", u.reinicios !== undefined ? e(String(u.reinicios)) : "—")}</table>
<h2>Manutenções (${hist.length})</h2>
${hist.length ? `<table><tr><th>Início</th><th>Motivo</th><th>Duração</th><th>Quem</th></tr>${hist.slice(0, 60).map(r => `<tr><td>${data(r.inicio)}</td><td>${e(r.motivo || "")}${r.nota ? `<br><span class="suave">${e(r.nota)}</span>` : ""}</td><td>${dur(r)}</td><td>${e(r.porNome || "")}</td></tr>`).join("")}</table>` : `<p class="suave">Nenhuma manutenção registrada no Eciton.</p>`}
<h2>Diagnóstico (agora)</h2><pre>${e(typeof relatorioDiagnostico === "function" ? relatorioDiagnostico(agv) : "")}</pre>
<script>window.addEventListener("load",function(){setTimeout(function(){try{window.print()}catch(e){}},400)})</script></body></html>`;
}
document.getElementById("diagFicha")?.addEventListener("click", () => {
    const agv = agvAtual();
    if (!agv) { ui.aviso("Escolha um Atta primeiro.", "aviso"); return; }
    const j = window.open("", "_blank");
    if (!j) { ui.aviso("O navegador bloqueou a janela. Libere as janelas deste site e tente de novo.", "aviso"); return; }
    j.document.open(); j.document.write(fichaDoAtta(agv)); j.document.close();
});

document.getElementById("diagUso")?.addEventListener("click", evento => {
    if (evento.target.id !== "diagRevisaoFeita") return;
    const agv = agvAtual();
    const km = Number(agv?.diagnostico?.uso?.metros) / 1000;
    if (!agv || !Number.isFinite(km)) return;
    agv.manutencao = Object.assign({ intervaloKm: 50 }, agv.manutencao, { ultimaKm: km, quando: Date.now() });
    salvarAgvsFrota();
    registrarAcaoSite(agv.id, "sistema", "REVISAO_REGISTRADA", `${ui.numero(km, 1)} km`);
    renderizarDiagnostico();
});
document.getElementById("diagUso")?.addEventListener("change", evento => {
    if (evento.target.id !== "diagIntervaloRevisao") return;
    const agv = agvAtual();
    const v = Number(evento.target.value);
    if (!agv || !(v > 0)) return;
    agv.manutencao = Object.assign({ ultimaKm: 0 }, agv.manutencao, { intervaloKm: v });
    salvarAgvsFrota();
    renderizarDiagnostico();
});


/* ============================================================
   GARRA (estado vindo do ESP)
   ============================================================ */

function atualizarStatusGarraESP() {
    const agv = agvAtual();
    const renderModulo = () => { if (typeof ModuloCarga !== "undefined") ModuloCarga.render(); };
    if (!agv || !agv.garra) { renderModulo(); return; }
    const g = agv.garra;
    const barra = document.getElementById("garraBarra");
    const posicao = document.getElementById("garraPosicao");
    const curso = Number(g.curso) || 0;
    if (barra) barra.style.height = curso ? `${Math.max(0, Math.min(100, g.posicao / curso * 100))}%` : "0%";
    document.getElementById("garraBarraRotulo")?.setAttribute("aria-label", `Posição da garra: ${g.posicao ?? "--"} de ${curso || "--"} passos`);
    if (posicao) posicao.innerHTML = g.estado === "NAO_CONFIGURADA" ? `— <span>desativada</span>` : `${g.posicao ?? "--"} <span>/ ${curso || "--"} passos</span>`;
    if (garraMovimentoAtivo) { renderModulo(); return; }
    const estado = document.getElementById("garraEstadoManual");
    const mensagem = document.getElementById("garraMensagem");
    const nomes = { MOVENDO_AVANCAR: "Subindo", MOVENDO_RECUAR: "Descendo", RECUADA: "Embaixo", AVANCADA: "No topo", PARADA: "Parada", NAO_CONFIGURADA: "Desativada" };
    if (estado) {
        estado.className = `pilula ${/MOVENDO/.test(g.estado) ? "azul" : g.estado === "NAO_CONFIGURADA" ? "cinza" : "verde"}`;
        estado.textContent = nomes[g.estado] || g.estado || "--";
    }
    if (mensagem) mensagem.textContent = g.estado === "NAO_CONFIGURADA" ? "Curso da garra não configurado (GARRA_CURSO = 0)." : "Segure o botão para mover a garra.";
    renderModulo();   // 0.25: E/G/R/T, sensores e falha
}




/* ============================================================
   INICIALIZAÇÃO
   ============================================================ */

configurarControleManualGarra();
setInterval(verificarControleManualGarra, 100);

window.ecitonScriptsProntos = true;   // 0.37: os 4 arquivos do script carregaram
(function iniciarSite() {
    // Volta para o AGV e a tela que estavam abertos
    let telaSalva = null, agvSalvo = null;
    try {
        telaSalva = localStorage.getItem("telaAtual");
        agvSalvo = localStorage.getItem("agvSelecionado");
    } catch (e) { /* sem armazenamento */ }
    if (agvSalvo && agvs[agvSalvo]) agvSelecionado = agvSalvo;
    atualizarIdentificacaoAGV();
    renderizarFrota();
    atualizarPainel();
    atualizarValoresJoystick();
    atualizarRelogio();
    AgvVirtual.ligarBotoes();
    AgvVirtual.retomar();
    try {
        conectarMQTT();
    } catch (erro) {
        // Sem a biblioteca MQTT (offline) o site ainda funciona com AGVs virtuais.
        console.error("MQTT indisponível:", erro);
    }
    setInterval(atualizarRelogio, 1000);
    setInterval(atualizarOnline, 2000);
    const telasValidas = Object.keys(informacoesTelas);
    if (telaSalva && telasValidas.includes(telaSalva) && (!TELAS_DO_AGV.includes(telaSalva) || agvSelecionado)) {
        mudarTela(telaSalva);
    } else {
        mudarTela("frota");
    }
})();
