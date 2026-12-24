/* ============================================================
   SUPERVISÃO (0.26)
   ============================================================
   Atividade    quem fez o quê. As ações das pessoas no site (e as
                automáticas do Eciton) vão para o banco com o nome de
                quem fez. A linha do tempo da frota (Operação › Histórico
                da frota) junta ações, alarmes, pedidos e eventos dos Atta;
                a faixa no rodapé de todas as telas mostra a última ação.
   Alarmes      central de alarmes: severidade, reconhecer (quem e
                quando), tempo até reconhecer e até resolver, som.
   Conexao      aviso de "sem internet" no supervisório e nos tablets.
   Integracoes  Fábrica › Integrações: chaves do MES/ERP e os avisos.
   Sem nuvem (bancada), tudo fica neste navegador.
*/

const Sup = (function () {
    "use strict";
    const esc = t => (typeof escaparHtml === "function" ? escaparHtml(t) : String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
    const naNuvem = () => Boolean(window.Nuvem && Nuvem.emNuvem());
    const empresaId = () => (naNuvem() ? Nuvem.empresa()?.id : null);
    const meuId = () => (naNuvem() ? Nuvem.usuario()?.id : null);
    function meuNome() {
        if (naNuvem()) { const p = Nuvem.perfil(); return p?.nome || p?.email || "Alguém"; }
        return "Você";
    }
    const souLider = () => typeof Despacho !== "undefined" && Despacho.lider().eu;
    const ms = v => (v == null ? null : typeof v === "number" ? v : Date.parse(v));
    const hora = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const horaSeg = t => new Date(t).toLocaleTimeString("pt-BR");
    function rel(t) {
        if (typeof tempoRelativo === "function") return tempoRelativo(t);
        const s = Math.max(0, Math.round((Date.now() - t) / 1000));
        return s < 60 ? `há ${s} s` : s < 3600 ? `há ${Math.round(s / 60)} min` : `há ${Math.round(s / 3600)} h`;
    }
    function dur(s) {
        if (s == null || !Number.isFinite(s)) return "—";
        s = Math.max(0, Math.round(s));
        if (s < 60) return `${s} s`;
        if (s < 3600) return `${Math.round(s / 60)} min`;
        const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
        return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
    }
    const ler = (k, padrao) => { try { const v = localStorage.getItem(k); return v == null ? padrao : JSON.parse(v); } catch (e) { return padrao; } };
    const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem espaço */ } };
    const telaAtiva = () => document.querySelector(".tela.ativa")?.id || "";
    const ehRede = e => /Failed to fetch|NetworkError|Load failed|network|Sem conexão|fetch/i.test(String(e?.message || e || ""));
    function papelPosto() { return document.body.classList.contains("papel-posto"); }
    function baixarCsv(nome, linhas) {
        const csv = "﻿" + linhas.map(l => l.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url; a.download = nome;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    function nomeAgv(id) {
        const a = typeof agvs === "object" && agvs ? agvs[id] : null;
        return a && a.nome && a.nome !== id ? `${id} ${a.nome}` : String(id || "");
    }
    return { esc, naNuvem, empresaId, meuId, meuNome, souLider, ms, hora, horaSeg, rel, dur, ler, gravar, telaAtiva, ehRede, papelPosto, baixarCsv, nomeAgv };
})();


/* ============================================================
   ATIVIDADE — quem fez o quê, linha do tempo e a faixa do rodapé
   ============================================================ */
const Atividade = (function () {
    "use strict";
    const { esc, naNuvem, empresaId, meuId, meuNome, souLider, ms, hora, rel } = Sup;

    const LIMITE = 2500;
    const CHAVE_LOCAL = "atividadeFrota";
    // ações que o próprio Eciton faz (a aba que despacha): entram como "Eciton"
    const AUTOMATICOS = /^(IR_CARREGAR|SAIU_DO_CARREGADOR|CARGA_LIBERADA|TRECHO_FECHADO_OBSTACULO|TRECHO_FECHADO_PARADO|SEM_DESVIO|DESVIO_ENVIADO|IMPASSE)$/;
    // ficam só no histórico do Atta: o pedido já conta (FILA_ENVIADA) e a recusa é do Atta
    const SO_DO_ATTA = /^(FILA_ENVIADA|CONFIGURACAO_REJEITADA)$/;
    // eventos dos Atta que não valem a linha do tempo (dezenas por missão)
    const IGNORAR = /^(CHECKPOINT|TRECHO_CONCLUIDO|ENCOSTO_CONFIRMADO|ETAPA_INICIADA|ETAPA_CONCLUIDA|MANOBRA_INICIADA|GIRO_CHEGADA|TROCA_LATERAL|RFID_ESPERADO|TESTE_LEDS|CONFIRMACAO_RECEBIDA|FILA_ADICIONADA|MISSAO_CARREGADA|HEARTBEAT|TRAFEGO_AGUARDANDO|TRAFEGO_LIBERADO)$/;
    const FRASES = {
        MANUTENCAO_INICIADA: "pôs {agv} em manutenção", MANUTENCAO_ALTERADA: "mudou a manutenção de {agv}", MANUTENCAO_ENCERRADA: "tirou {agv} da manutenção",
        CONFIGURACAO_ENVIADA: "mandou configuração para {agv}", RESTAURACAO_SOLICITADA: "voltou {agv} ao padrão de fábrica",
        TESTE_SOLICITADO: "pediu um teste em {agv}", OTA_SOLICITADA: "mandou atualizar o firmware de {agv}", POSICAO_INFORMADA: "informou a posição de {agv}",
        ROTINA_SALVA: "mudou turno e berço de {agv}", INICIO_TURNO_PEDIDO: "começou o turno de {agv}", FIM_TURNO_PEDIDO: "encerrou o turno de {agv}",
        MISSAO_ENVIADA: "mandou uma missão para {agv}", CANCELAMENTO_SOLICITADO: "cancelou a missão de {agv}",
        AUTOTESTE_SOLICITADO: "pediu o autoteste de {agv}", TESTE_LEDS_SOLICITADO: "testou as luzes de {agv}", REVISAO_REGISTRADA: "registrou a revisão das rodas de {agv}",
        CALENDARIO_SALVO: "mudou o calendário da fábrica", SINALIZACAO_SALVA: "mudou a sinalização dos Atta",
        FROTA_PAUSADA: "pausou a frota toda", FROTA_RETOMADA: "retomou a frota", FROTA_DEVAGAR: "mudou a velocidade da frota",
        IR_CARREGAR: "mandou {agv} carregar", SAIU_DO_CARREGADOR: "tirou {agv} do carregador", CARGA_LIBERADA: "liberou o carregador de {agv}",
        TRECHO_FECHADO_OBSTACULO: "fechou um trecho (obstáculo)", TRECHO_FECHADO_PARADO: "fechou um trecho (Atta parado)",
        DESVIO_ENVIADO: "desviou {agv}", SEM_DESVIO: "não achou desvio para {agv}", IMPASSE: "viu {agv} num impasse",
        ALARME_RECONHECIDO: "reconheceu um alarme", INTEGRACAO_CRIADA: "criou uma integração com o MES/ERP", INTEGRACAO_ALTERADA: "mudou uma integração",
        INTEGRACAO_CHAVE_NOVA: "trocou a chave de uma integração", INTEGRACAO_APAGADA: "apagou uma integração",
        COMANDO_PARTIDA: "deu partida em {agv}", COMANDO_STOP: "parou {agv}", COMANDO_REARME: "rearmou {agv}", COMANDO_MODO: "mudou o modo de {agv}",
        COMANDO_CONFIRMAR: "confirmou a etapa de {agv}", COMANDO_CALIBRACAO: "calibrou {agv}", COMANDO_BROKER: "trocou o broker de {agv}"
    };
    // comandos que uma pessoa manda pelo site (com clique de verdade há pouco)
    const COMANDOS = {
        "comando/start": "COMANDO_PARTIDA", "comando/stop": "COMANDO_STOP", "comando/rearme": "COMANDO_REARME", "comando/modo": "COMANDO_MODO",
        "comando/confirmar_etapa": "COMANDO_CONFIRMAR", "comando/calibracao_qtr": "COMANDO_CALIBRACAO", "comando/calibracao_mecanica": "COMANDO_CALIBRACAO",
        "comando/broker": "COMANDO_BROKER"
    };
    const FILTROS = [["todos", "Tudo"], ["falhas", "Falhas"], ["pessoas", "Pessoas"], ["alarmes", "Alarmes"], ["pedidos", "Pedidos"], ["atta", "Eventos dos Atta"], ["eciton", "Eciton (automático)"]];
    // 0.40: o que conta como falha de um Atta (a "linha de falhas" de cada um)
    const RE_FALHA = /^(MISSAO_ERRO|MISSAO_INTERROMPIDA|CARREGAMENTO_REJEITADO|ENCOSTO_NAO_CONFIRMADO|ENCOSTO_TENTANDO|TAG_NAO_LIDA|ESPERA_ESGOTADA|ESPERA_ALERTA|MODULO_FALHA|FALHA_.*|EMERGENCIA.*|.*_ERRO|.*_FALHOU|PEDIDO_FALHOU)$/;
    const ehFalha = it => it.tipo === "alarme" || (it.tipo === "evento" && RE_FALHA.test(it.codigo || "")) || (it.tipo === "pedido" && it.codigo === "PEDIDO_FALHOU");
    const PERIODOS = [["turno", "Turno"], ["12", "12 h"], ["24", "24 h"], ["168", "7 dias"]];

    let itens = [];
    const chaves = new Set();
    const ouvintes = new Set();
    let ultimoGesto = 0;
    const pendentes = [];
    let enviando = false;
    let carregadoDesde = null, carregando = false, erroCarga = "";
    let filtro = "todos", agvFiltro = "", busca = "", periodo = "12", limite = 200;
    const comandosRecentes = {};
    const inicioPagina = Date.now();
    const pedidosVistos = new Map();
    let canalOk = false;

    /* ---------------- guardar ---------------- */

    function adicionar(item, silencioso) {
        if (!item || !item.k || chaves.has(item.k)) return false;
        if (item.tipo === "evento" && itens.slice(0, 120).some(x => x.tipo === "evento" && x.agv === item.agv && x.codigo === item.codigo && Math.abs(x.em - item.em) < 8000)) return false;
        chaves.add(item.k);
        let i = 0;
        while (i < itens.length && itens[i].em > item.em) i++;
        itens.splice(i, 0, item);
        if (itens.length > LIMITE) itens.splice(LIMITE).forEach(x => chaves.delete(x.k));
        if (!naNuvem()) gravarLocalLogo();
        if (!silencioso) avisar(item);
        return true;
    }
    function trocarChave(antiga, nova) {
        const it = itens.find(x => x.k === antiga);
        if (!it || chaves.has(nova)) return;
        chaves.delete(antiga); it.k = nova; chaves.add(nova);
    }
    let timerLocal = null;
    function gravarLocalLogo() {
        clearTimeout(timerLocal);
        timerLocal = setTimeout(() => Sup.gravar(CHAVE_LOCAL, itens.filter(x => x.tipo !== "evento" || Date.now() - x.em < 3 * 86400000).slice(0, 1500)), 800);
    }
    function lerLocal() {
        const l = Sup.ler(CHAVE_LOCAL, []);
        (Array.isArray(l) ? l : []).forEach(x => { if (x && x.k && x.em > Date.now() - 30 * 86400000) adicionar(x, true); });
    }
    function avisar(item) {
        ouvintes.forEach(f => { try { f(item); } catch (e) { console.error(e); } });
        agendarDesenho();
    }

    /* ---------------- entradas ---------------- */

    // configuracoes.js › registrarAcaoSite chama aqui (todas as ações do site)
    function acaoSite(agvId, categoria, codigo, mensagem) {
        const cod = String(codigo || "ACAO").replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40) || "ACAO";
        if (SO_DO_ATTA.test(cod)) return;
        const auto = AUTOMATICOS.test(cod);
        if (auto && !souLider()) return;
        // o módulo de I/O manda o código do comando; vira uma ação legível
        if (categoria === "io") return registrar({ agv: agvId, cat: "io", codigo: "COMANDO_IO", texto: `${cod}${mensagem ? " · " + mensagem : ""}` });
        registrar({ agv: agvId, cat: categoria, codigo: cod, texto: mensagem, auto });
    }
    function registrar({ agv = "", cat = "", codigo, texto = "", auto = false }) {
        const item = {
            k: "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), tipo: "acao", em: Date.now(),
            quem: auto ? "Eciton" : meuNome(), auto: Boolean(auto), agv: String(agv || ""), cat: String(cat || ""), codigo, texto: String(texto || "").slice(0, 240), meu: !auto
        };
        adicionar(item);
        if (naNuvem()) { pendentes.push(item); if (pendentes.length > 200) pendentes.shift(); enviarPendentes(); }
        return item;
    }
    async function enviarPendentes() {
        if (enviando || !pendentes.length || !naNuvem()) return;
        if (typeof Conexao !== "undefined" && !Conexao.online()) return;
        enviando = true;
        try {
            while (pendentes.length) {
                const it = pendentes[0];
                let r;
                try {
                    r = await Nuvem.cliente().rpc("registrar_acao", {
                        p_empresa: empresaId(), p_agv: it.agv, p_categoria: it.cat, p_acao: it.codigo, p_mensagem: it.texto,
                        p_automatico: it.auto, p_sessao: typeof Despacho !== "undefined" ? Despacho.sessao : null
                    });
                } catch (e) { r = { error: e }; }
                if (r.error && Sup.ehRede(r.error)) break;      // sem internet: tenta depois
                pendentes.shift();
                if (r.data) trocarChave(it.k, "a" + r.data);
            }
        } finally { enviando = false; }
    }

    // clique ou tecla de verdade há pouco (os comandos automáticos não contam)
    const gestoRecente = () => Date.now() - ultimoGesto < 2500;
    ["pointerdown", "keydown"].forEach(t => document.addEventListener(t, e => { if (e.isTrusted) ultimoGesto = Date.now(); }, true));

    // script.js › publicar chama aqui
    function comando(agvId, caminho, mensagem) {
        const codigo = COMANDOS[caminho];
        if (!codigo || !gestoRecente()) return;
        const chave = agvId + "|" + caminho;
        if (Date.now() - (comandosRecentes[chave] || 0) < 3000) return;
        comandosRecentes[chave] = Date.now();
        let texto = "";
        if (caminho === "comando/modo") texto = String(mensagem || "").replace(/[{}"]/g, "").slice(0, 60);
        if (caminho === "comando/broker") texto = (() => { try { const m = JSON.parse(mensagem); return m.host ? `${m.host}:${m.porta || ""}` : (m.acao || ""); } catch (e) { return ""; } })();
        registrar({ agv: agvId, cat: "comando", codigo, texto });
    }

    // script.js › registrarEventoHistorico chama aqui (tudo o que os Atta publicam)
    function eventoAgv(agvId, dados, categoria) {
        const nome = dados && typeof dados === "object" ? String(dados.evento || dados.tipo || "") : "";
        if (!nome || IGNORAR.test(nome)) return;
        const agv = typeof agvs === "object" ? agvs[agvId] : null;
        adicionar({
            k: "m" + agvId + nome + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), tipo: "evento", em: Date.now(), agv: agvId,
            cat: String(categoria || ""), codigo: nome.slice(0, 40), texto: String(dados.mensagem || "").slice(0, 200),
            ponto: agv && agv.posicaoConhecida ? String(agv.pontoAtual || "") : ""
        });
    }

    // pedidos: o Despacho avisa; aqui vira "Ana pediu…", "saiu com V2", "entregue"
    function itemPedido(p, codigo, em, sufixo) {
        return {
            k: "p" + p.id + sufixo, tipo: "pedido", em: em || Date.now(), quem: p.criadoPor || "", agv: p.agv || p.agvFixo || "", codigo,
            pedido: p.id, missao: p.missao, posto: p.posto || "", referencia: p.referencia || "", carga: p.carga || "", origem: p.origem || "manual",
            texto: codigo === "PEDIDO_CRIADO" ? "" : p.motivo || "", estado: p.estado
        };
    }
    function verPedidos() {
        if (typeof Despacho === "undefined") return;
        Despacho.lista().forEach(p => {
            const antes = pedidosVistos.get(p.id);
            if (antes === p.estado) return;
            pedidosVistos.set(p.id, p.estado);
            const novo = antes === undefined;
            // pedido de antes de abrir a página: o histórico vem do banco (ou já está guardado aqui)
            if (novo && (p.criadoEm || 0) < inicioPagina - 5000) return;
            if (novo) adicionar(itemPedido(p, "PEDIDO_CRIADO", p.criadoEm, "c"));
            if (p.estado === "atribuido" && p.agv) adicionar(itemPedido(p, "PEDIDO_ATRIBUIDO", p.atribuidoEm || Date.now(), "a" + (p.atribuidoEm || "")));
            if (["concluido", "falhou", "cancelado"].includes(p.estado)) {
                adicionar(itemPedido(p, p.estado === "concluido" ? "PEDIDO_ENTREGUE" : p.estado === "falhou" ? "PEDIDO_FALHOU" : "PEDIDO_CANCELADO", p.concluidoEm || Date.now(), "f"));
            }
        });
    }

    /* ---------------- nuvem ---------------- */

    function doBanco(x) {
        const t = Object.assign({}, x, { em: ms(x.em) });
        if (t.tipo === "acao") t.meu = false;
        return t;
    }
    function deAcao(r) {
        return { k: "a" + r.id, tipo: "acao", em: ms(r.em), quem: r.nome, auto: Boolean(r.automatico), agv: r.agv || "", cat: r.categoria || "", codigo: r.acao, texto: r.mensagem || "", usuario: r.usuario_id };
    }
    // ação nova no banco (tempo real): se for minha e ainda estiver sem número, é a mesma
    function aoInserirAcao(r) {
        const k = "a" + r.id;
        if (chaves.has(k)) return;
        if (r.usuario_id && r.usuario_id === meuId()) {
            const minha = itens.find(x => x.tipo === "acao" && x.k[0] === "l" && x.codigo === r.acao && x.agv === (r.agv || "") && Math.abs(x.em - ms(r.em)) < 60000);
            if (minha) { trocarChave(minha.k, k); return; }
        }
        if (r.automatico && souLider()) {
            const minha = itens.find(x => x.tipo === "acao" && x.k[0] === "l" && x.auto && x.codigo === r.acao && x.agv === (r.agv || "") && Math.abs(x.em - ms(r.em)) < 60000);
            if (minha) { trocarChave(minha.k, k); return; }
        }
        adicionar(deAcao(r));
    }

    async function carregarPeriodo(forcar) {
        if (!naNuvem() || carregando) return;
        const de = inicioDoPeriodo();
        if (!forcar && carregadoDesde != null && carregadoDesde <= de) return;
        carregando = true; erroCarga = "";
        agendarDesenho();
        try {
            const { data, error } = await Nuvem.cliente().rpc("linha_do_tempo", {
                p_empresa: empresaId(), p_de: new Date(de).toISOString(), p_ate: new Date(Date.now() + 60000).toISOString(), p_limite: 4000
            });
            if (error) throw error;
            const alarmes = [];
            (data || []).forEach(x => {
                if (x.tipo === "alarme") { alarmes.push(x); return; }
                if (x.tipo === "pedido" && x.pedido != null) {
                    // o mesmo pedido pode ter vindo ao vivo com outra chave
                    if (itens.some(y => y.tipo === "pedido" && y.pedido === x.pedido && y.codigo === x.codigo)) return;
                }
                adicionar(doBanco(x), true);
            });
            if (typeof Alarmes !== "undefined") Alarmes.ingerirLinha(alarmes);
            carregadoDesde = carregadoDesde == null ? de : Math.min(carregadoDesde, de);
        } catch (e) {
            erroCarga = window.Nuvem ? Nuvem.traduzirErro(e) : String(e?.message || e);
        } finally {
            carregando = false;
            agendarDesenho();
            desenharFaixa();
        }
    }

    let tempoRealOk = false, ultimaLeituraAcoes = 0;
    function iniciarNuvem() {
        if (!naNuvem() || canalOk) return;
        canalOk = true;
        const emp = empresaId();
        if ((window.CONFIG_NUVEM || {}).tempoReal !== false) try {
            Nuvem.cliente().channel(`supervisao-${emp}`)
                .on("postgres_changes", { event: "INSERT", schema: "public", table: "acoes", filter: `empresa_id=eq.${emp}` }, ev => { if (ev.new?.id) aoInserirAcao(ev.new); })
                .on("postgres_changes", { event: "*", schema: "public", table: "alarmes", filter: `empresa_id=eq.${emp}` }, ev => {
                    if (ev.new?.id && typeof Alarmes !== "undefined") Alarmes.ingerirBanco([ev.new]);
                })
                .subscribe(status => { tempoRealOk = status === "SUBSCRIBED"; });
        } catch (e) { console.warn("Tempo real da supervisão:", e?.message || e); }
        // últimas 12 h para a faixa e a linha do tempo
        carregarPeriodo(true);
        // sem tempo real (rede que bloqueia websocket): lê as ações novas a cada 10 s (com tempo real, a cada minuto, por garantia)
        setInterval(async () => {
            if (document.hidden || (typeof Conexao !== "undefined" && !Conexao.online())) return;
            if (Date.now() - ultimaLeituraAcoes < (tempoRealOk ? 60000 : 10000)) return;
            ultimaLeituraAcoes = Date.now();
            const desde = new Date(Date.now() - 5 * 60000).toISOString();
            const { data } = await Nuvem.cliente().from("acoes").select("*").eq("empresa_id", emp).gte("em", desde).order("id", { ascending: false }).limit(50);
            (data || []).reverse().forEach(aoInserirAcao);
        }, 5000);
    }

    /* ---------------- texto de cada item ---------------- */

    function frase(codigo, agv) {
        const f = FRASES[codigo];
        if (!f) return null;
        return f.replace("{agv}", agv || "o Atta");
    }
    function humanizar(codigo) {
        return String(codigo || "").replace(/_/g, " ").toLowerCase().replace(/^./, c => c.toUpperCase());
    }
    function textoItem(it) {
        if (it.tipo === "acao") {
            const quem = it.auto ? "Eciton" : (it.quem || "Alguém");
            if (it.codigo === "COMANDO_IO") return { titulo: `${quem} comandou o módulo ${it.agv}`, detalhe: it.texto };
            const f = frase(it.codigo, it.agv);
            return { titulo: `${quem} ${f || humanizar(it.codigo).toLowerCase() + (it.agv ? ` (${it.agv})` : "")}`, detalhe: it.texto };
        }
        if (it.tipo === "evento") {
            const nome = (typeof NOMES_EVENTOS !== "undefined" && NOMES_EVENTOS[it.codigo]) || humanizar(it.codigo);
            return { titulo: `${it.agv}: ${nome}`, detalhe: [it.texto, it.ponto ? `ponto ${it.ponto}` : ""].filter(Boolean).join(" · ") };
        }
        if (it.tipo === "pedido") {
            const carga = [it.carga, it.referencia].filter(Boolean).join(" · ");
            // 0.40.1: o nome do posto e o da missão (as geradas pelos fluxos têm código, F4-R, que ninguém lê)
            let nomePosto = it.posto || "", nomeMissao = it.missao || "";
            try { const po = it.posto && typeof Despacho !== "undefined" ? Despacho.postos().find(x => x.id === it.posto) : null; if (po && po.nome) nomePosto = po.nome; } catch (e) { /* sem despacho */ }
            try { const m = it.missao && typeof obterMissaoPorId === "function" ? obterMissaoPorId(it.missao) : null; if (m && m.nome) nomeMissao = m.nome; } catch (e) { /* missão que não existe mais */ }
            const quem = it.quem || "Alguém";
            const jaDisseOPosto = it.posto && (quem.includes(it.posto) || (nomePosto && quem.includes(nomePosto)));
            const onde = it.posto && !jaDisseOPosto ? ` para o posto ${nomePosto}` : "";
            const n = `#${it.pedido} ${it.missao}`;
            if (it.codigo === "PEDIDO_CRIADO") return { titulo: `${quem} pediu ${nomeMissao}${onde}`, detalhe: [n, carga, it.origem === "integracao" ? "pelo MES/ERP" : it.origem === "programado" ? "programação" : ""].filter(Boolean).join(" · ") };
            if (it.codigo === "PEDIDO_ATRIBUIDO") return { titulo: `${n} saiu com ${it.agv}`, detalhe: [carga, it.texto].filter(Boolean).join(" · ") };
            if (it.codigo === "PEDIDO_ENTREGUE") return { titulo: `${n} entregue${it.agv ? ` por ${it.agv}` : ""}${it.posto ? ` no posto ${nomePosto}` : ""}`, detalhe: carga };
            if (it.codigo === "PEDIDO_FALHOU") return { titulo: `${n} falhou${it.agv ? ` (${it.agv})` : ""}`, detalhe: [it.texto, carga].filter(Boolean).join(" · ") };
            return { titulo: `${n} cancelado`, detalhe: [it.texto, carga].filter(Boolean).join(" · ") };
        }
        if (it.tipo === "alarme") return { titulo: it.texto, detalhe: it.detalhe || "" };
        return { titulo: humanizar(it.codigo), detalhe: it.texto || "" };
    }
    // pessoas = ações de gente e pedidos feitos ou cancelados por alguém
    // (o pedido que a programação do posto cria sozinha não é de uma pessoa)
    const dePessoa = it => (it.tipo === "acao" && !it.auto) || (it.tipo === "pedido" && ((it.codigo === "PEDIDO_CRIADO" && it.origem !== "programado") || (it.codigo === "PEDIDO_CANCELADO" && /cancelado por|MES/.test(it.texto || ""))));

    /* ---------------- faixa do rodapé ---------------- */

    let faixa = null, ultimaNaFaixa = null;
    function montarFaixa() {
        if (faixa || !document.querySelector(".main")) return;
        faixa = document.createElement("div");
        faixa.className = "faixa-atividade";
        faixa.id = "faixaAtividade";
        faixa.setAttribute("role", "status");
        faixa.innerHTML = `<button type="button" class="fa-alarmes" id="faAlarmes" hidden></button>
            <button type="button" class="fa-ultima" id="faUltima" title="Abrir o histórico da frota">
                <span class="fa-icone">${ui.icone("historico", "icone-p")}</span><span class="fa-hora" id="faHora"></span><span class="fa-texto" id="faTexto">Nenhuma ação ainda.</span><span class="fa-ver">Histórico da frota ›</span>
            </button>`;
        document.querySelector(".main").appendChild(faixa);
        faixa.querySelector("#faUltima").addEventListener("click", () => { if (typeof mudarTela === "function") mudarTela("linhaTempo"); });
        faixa.querySelector("#faAlarmes").addEventListener("click", () => { if (typeof mudarTela === "function") mudarTela("alarmes"); });
        document.body.classList.add("com-faixa");
    }
    function itemDaFaixa() {
        const alarmes = typeof Alarmes !== "undefined" ? Alarmes.itensLinha() : [];
        const ult = itens.find(dePessoa) || null;
        const alarme = alarmes.sort((a, b) => b.em - a.em)[0] || null;
        if (alarme && (!ult || alarme.em > ult.em)) return alarme;
        return ult;
    }
    function desenharFaixa() {
        montarFaixa();
        if (!faixa) return;
        const it = itemDaFaixa();
        const txt = faixa.querySelector("#faTexto"), hr = faixa.querySelector("#faHora");
        if (it) {
            const t = textoItem(it);
            const linha = t.titulo + (it.tipo === "acao" && t.detalhe ? ` — ${t.detalhe}` : "");
            if (txt.textContent !== linha) txt.textContent = linha;
            const h = `${hora(it.em)} · ${rel(it.em)}`;
            if (hr.textContent !== h) hr.textContent = h;
            faixa.dataset.tipo = it.tipo;
            if (ultimaNaFaixa && ultimaNaFaixa !== it.k && Date.now() - it.em < 15000) {
                faixa.classList.remove("nova"); void faixa.offsetWidth; faixa.classList.add("nova");
            }
            ultimaNaFaixa = it.k;
        } else {
            txt.textContent = carregando ? "Carregando o histórico…" : "Nenhuma ação registrada ainda.";
            hr.textContent = "";
        }
        const fa = faixa.querySelector("#faAlarmes");
        const r = typeof Alarmes !== "undefined" ? Alarmes.resumo() : null;
        if (r && r.ativos) {
            fa.hidden = false;
            fa.className = `fa-alarmes ${r.semReconhecer ? (r.pior === "critico" || r.pior === "alto" ? "vermelho" : "ambar") : "cinza"}`;
            const t = r.semReconhecer ? `${r.semReconhecer} alarme${r.semReconhecer > 1 ? "s" : ""} sem reconhecer` : `${r.ativos} alarme${r.ativos > 1 ? "s" : ""} ativo${r.ativos > 1 ? "s" : ""}`;
            if (fa.textContent !== t) fa.textContent = t;
        } else fa.hidden = true;
    }

    /* ---------------- tela: Histórico da frota ---------------- */

    function inicioDoPeriodo() {
        if (periodo === "turno") {
            try {
                if (typeof Calendario !== "undefined" && Calendario.atual && Calendario.turnoAgora) {
                    const t = Calendario.turnoAgora(Calendario.atual(), Date.now());
                    if (t && t.inicioMs) return t.inicioMs;
                }
            } catch (e) { /* sem calendário */ }
            return Date.now() - 8 * 3600000;
        }
        return Date.now() - Number(periodo) * 3600000;
    }
    function todosItens() {
        const al = typeof Alarmes !== "undefined" ? Alarmes.itensLinha() : [];
        return itens.concat(al).sort((a, b) => b.em - a.em);
    }
    function filtrados() {
        const de = inicioDoPeriodo();
        const q = busca.trim().toLowerCase();
        return todosItens().filter(it => {
            if (it.em < de) return false;
            if (filtro === "pessoas" && !dePessoa(it)) return false;
            if (filtro === "alarmes" && it.tipo !== "alarme") return false;
            if (filtro === "falhas" && !ehFalha(it)) return false;
            if (filtro === "pedidos" && it.tipo !== "pedido") return false;
            if (filtro === "atta" && it.tipo !== "evento") return false;
            if (filtro === "eciton" && !(it.tipo === "acao" && it.auto)) return false;
            if (agvFiltro && it.agv !== agvFiltro) return false;
            if (q) {
                const t = textoItem(it);
                if (!(`${t.titulo} ${t.detalhe} ${it.agv || ""} ${it.codigo || ""} ${it.quem || ""}`).toLowerCase().includes(q)) return false;
            }
            return true;
        });
    }
    function iconeDe(it) {
        if (it.tipo === "alarme") return ["alerta", `sev-${it.sev || "medio"}`];
        if (it.tipo === "pedido") return ["enviar", "pedido"];
        if (it.tipo === "evento") return [it.cat === "seguranca" ? "escudo" : "agv", "evento"];
        if (it.auto) return ["giro", "eciton"];
        return ["confirmar", "pessoa"];
    }
    const ROTULOS = { acao: "Pessoa", evento: "Atta", pedido: "Pedido", alarme: "Alarme" };

    let timerDesenho = null;
    function agendarDesenho() {
        if (timerDesenho) return;
        timerDesenho = setTimeout(() => { timerDesenho = null; desenhar(); desenharFaixa(); }, 250);
    }
    function desenhar() {
        const caixa = document.getElementById("linhaTempoConteudo");
        if (!caixa || Sup.telaAtiva() !== "linhaTempo") return;
        const lista = filtrados();
        const ids = Object.keys(typeof agvs === "object" ? agvs : {}).sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
        if (!caixa.querySelector(".lt-barra")) {
            caixa.innerHTML = `
                <section class="card card-sem-padding lt-card">
                    <div class="card-barra lt-barra">
                        <div><h2>Linha do tempo da frota</h2><div class="card-sub" id="ltResumo"></div></div>
                        <div class="grupo">
                            <div class="grupo-segmentado" role="group" aria-label="Período" id="ltPeriodos"></div>
                            <button type="button" class="btn" data-lt="csv">${ui.icone("documento", "icone-p")}Exportar CSV</button>
                        </div>
                    </div>
                    <div class="lt-filtros">
                        <div class="historico-filtros" id="ltFiltros" role="group" aria-label="Filtro"></div>
                        <select id="ltAgv" aria-label="Atta"></select>
                        <input type="search" id="ltBusca" placeholder="Buscar (pessoa, Atta, pedido, carga…)" aria-label="Buscar na linha do tempo">
                    </div>
                    <div class="lt-lista" id="ltLista"></div>
                </section>`;
            caixa.querySelector("#ltBusca").addEventListener("input", e => { busca = e.target.value; limite = 200; desenhar(); });
            caixa.querySelector("#ltAgv").addEventListener("change", e => { agvFiltro = e.target.value; limite = 200; desenhar(); });
        }
        ui.trocarHtml(caixa.querySelector("#ltPeriodos"), PERIODOS.map(([k, n]) => `<button type="button" data-lt-periodo="${k}" class="${periodo === k ? "ativo" : ""}" aria-pressed="${periodo === k}">${n}</button>`).join(""));
        const base = todosItens().filter(it => it.em >= inicioDoPeriodo());
        const conta = { todos: base.length, falhas: base.filter(ehFalha).length, pessoas: base.filter(dePessoa).length, alarmes: base.filter(x => x.tipo === "alarme").length, pedidos: base.filter(x => x.tipo === "pedido").length,
                        atta: base.filter(x => x.tipo === "evento").length, eciton: base.filter(x => x.tipo === "acao" && x.auto).length };
        ui.trocarHtml(caixa.querySelector("#ltFiltros"), FILTROS.map(([k, n]) => `<button type="button" class="filtro ${filtro === k ? "ativo" : ""}" data-lt-filtro="${k}" aria-pressed="${filtro === k}">${n}<span class="n"> ${conta[k]}</span></button>`).join(""));
        const sel = caixa.querySelector("#ltAgv");
        const ass = ids.join("|");
        if (sel.dataset.ass !== ass) { sel.innerHTML = `<option value="">Todos os Atta</option>` + ids.map(id => `<option value="${esc(id)}">${esc(Sup.nomeAgv(id))}</option>`).join(""); sel.dataset.ass = ass; }
        sel.value = agvFiltro;
        const resumo = caixa.querySelector("#ltResumo");
        const nPessoas = new Set(base.filter(x => x.tipo === "acao" && !x.auto).map(x => x.quem)).size;
        const r = carregando ? "Carregando…" : erroCarga ? `Não deu para ler o histórico da nuvem: ${erroCarga}` :
            `${lista.length} de ${base.length} registros desde ${new Date(inicioDoPeriodo()).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` +
            (nPessoas ? ` · ${nPessoas} pessoa${nPessoas > 1 ? "s agiram" : " agiu"}` : "") + (naNuvem() ? "" : " · guardado neste navegador");
        if (resumo.textContent !== r) resumo.textContent = r;

        if (!lista.length) {
            ui.trocarHtml(caixa.querySelector("#ltLista"), `<div class="empty-state">${carregando ? "Carregando…" : base.length ? "Nada com esse filtro." : "Nada registrado neste período ainda."}</div>`);
            return;
        }
        let diaAnt = "";
        const hoje = new Date().toDateString(), ontem = new Date(Date.now() - 86400000).toDateString();
        const html = lista.slice(0, limite).map(it => {
            const d = new Date(it.em);
            const chaveDia = d.toDateString();
            const cab = chaveDia !== diaAnt ? `<div class="historico-dia">${esc(chaveDia === hoje ? `Hoje · ${d.toLocaleDateString("pt-BR")}` : chaveDia === ontem ? `Ontem · ${d.toLocaleDateString("pt-BR")}` : d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" }))}</div>` : "";
            diaAnt = chaveDia;
            const t = textoItem(it);
            const [ic, cls] = iconeDe(it);
            const tag = it.tipo === "alarme" ? `<span class="pilula ${Alarmes.corSev(it.sev)}">${esc(Alarmes.nomeSev(it.sev))}</span>`
                : it.tipo === "acao" && it.auto ? `<span class="etiqueta">Eciton</span>` : `<span class="etiqueta">${ROTULOS[it.tipo] || ""}</span>`;
            return `${cab}<div class="historico-item lt-item ${it.tipo}${it.tipo === "alarme" && !it.fim ? " aberto" : ""}">
                <span class="historico-hora">${d.toLocaleTimeString("pt-BR")}</span>
                <span class="historico-icone lt-ic ${cls}">${ui.icone(ic)}</span>
                <span class="historico-texto"><b>${esc(t.titulo)}</b>${t.detalhe ? `<small>${esc(t.detalhe)}</small>` : ""}</span>
                <span class="lt-tags">${it.agv && it.tipo !== "evento" ? `<button type="button" class="lt-agv" data-lt-agv="${esc(it.agv)}" title="Só este Atta">${esc(it.agv)}</button>` : ""}${tag}</span>
            </div>`;
        }).join("");
        ui.trocarHtml(caixa.querySelector("#ltLista"), html + (lista.length > limite ? `<button type="button" class="btn historico-mais" data-lt="mais">Mostrar mais (${lista.length - limite})</button>` : ""));
    }

    function exportarCsv() {
        const linhas = [["data", "hora", "tipo", "quem", "atta", "o que", "detalhe", "código"]];
        filtrados().forEach(it => {
            const d = new Date(it.em), t = textoItem(it);
            linhas.push([d.toLocaleDateString("pt-BR"), d.toLocaleTimeString("pt-BR"), it.tipo === "acao" && it.auto ? "eciton" : it.tipo,
                it.tipo === "acao" ? (it.auto ? "Eciton" : it.quem) : it.tipo === "pedido" && it.codigo === "PEDIDO_CRIADO" ? it.quem : it.tipo === "alarme" ? (it.recNome || "") : "",
                it.agv || "", t.titulo, t.detalhe, it.codigo || it.chave || ""]);
        });
        Sup.baixarCsv(`historico-frota-${new Date().toISOString().slice(0, 10)}.csv`, linhas);
    }

    document.addEventListener("click", e => {
        const b = e.target.closest("[data-lt],[data-lt-filtro],[data-lt-periodo],[data-lt-agv]");
        if (!b || !b.closest("#linhaTempoConteudo")) return;
        if (b.dataset.ltFiltro) { filtro = b.dataset.ltFiltro; limite = 200; desenhar(); }
        if (b.dataset.ltPeriodo) { periodo = b.dataset.ltPeriodo; limite = 200; desenhar(); carregarPeriodo(); }
        if (b.dataset.ltAgv) { agvFiltro = agvFiltro === b.dataset.ltAgv ? "" : b.dataset.ltAgv; desenhar(); }
        if (b.dataset.lt === "mais") { limite += 300; desenhar(); }
        if (b.dataset.lt === "csv") exportarCsv();
    });

    function abrir() {
        const c = document.getElementById("linhaTempoConteudo");
        if (c && !c.querySelector(".lt-barra")) c.innerHTML = "";
        desenhar();
        carregarPeriodo();
    }
    // 0.40: as falhas de um Atta (o cartão da frota e a Manutenção abrem por aqui)
    function falhasDo(agvId) {
        filtro = "falhas"; agvFiltro = String(agvId || ""); if (periodo === "turno") periodo = "168"; limite = 200;
        if (typeof mudarTela === "function") mudarTela("linhaTempo");
        setTimeout(() => { abrir(); }, 30);
    }
    // contagem de falhas por Atta no período (Manutenção usa)
    function contarFalhas(agvId, desde) {
        return todosItens().filter(it => it.agv === agvId && it.em >= desde && ehFalha(it)).length;
    }

    /* ---------------- partida ---------------- */

    function iniciar() {
        if (!naNuvem()) lerLocal();
        if (typeof Despacho !== "undefined") Despacho.ouvir(verPedidos);
        montarFaixa();
        desenharFaixa();
        if (naNuvem()) iniciarNuvem();
        setInterval(() => { desenharFaixa(); enviarPendentes(); if (Sup.telaAtiva() === "linhaTempo") desenhar(); }, 15000);
        setInterval(desenharFaixa, 2000);
    }

    return {
        iniciar, abrir, desenhar, desenharFaixa, acaoSite, registrar, comando, eventoAgv, enviarPendentes, carregarPeriodo, falhasDo, contarFalhas, ehFalha,
        itens: () => itens.slice(), textoItem, dePessoa, ouvir: f => ouvintes.add(f), adicionar, agendarDesenho,
        _estado: () => ({ pendentes: pendentes.length, carregadoDesde, filtro, periodo })
    };
})();


/* ============================================================
   ALARMES — a central: o que está errado agora, quem já viu, som
   ============================================================
   Cada aba que enxerga os Atta detecta os alarmes ao vivo. A aba que
   despacha grava (abre e fecha) no banco; quem opera reconhece ("estou
   vendo") e isso vale para todas as telas. Aba que não enxerga os Atta
   (sem MQTT) mostra o que está no banco.
*/
const Alarmes = (function () {
    "use strict";
    const { esc, naNuvem, empresaId, souLider, ms, hora, rel, dur } = Sup;

    const SEV = {
        critico: { n: 0, nome: "Crítico", cor: "vermelho" }, alto: { n: 1, nome: "Alto", cor: "laranja" },
        medio: { n: 2, nome: "Médio", cor: "ambar" }, baixo: { n: 3, nome: "Baixo", cor: "cinza" }
    };
    const SEV_BATERIA = { critica: "alto", temperatura: "alto", carga_falhou: "medio", saude: "baixo" };
    const TITULO_BATERIA = { critica: "com bateria crítica", temperatura: "com bateria quente", carga_falhou: "não está carregando", saude: "com bateria para trocar" };
    const ATRASO = { obstaculo: 30000, offline: 15000, rearme: 5000, pedido: 0, esteira: 15000 };   // condição tem de durar isso
    const ESPERA_PEDIDO_MIN = 10;
    const RETER = 7 * 86400000;
    const CHAVE_LOCAL = "alarmesFrota";

    let lista = [];              // {uid, id?, chave, tipo, sev, agv, titulo, texto, inicio, fim, recNome, recEm, nota, local, origem, enviado, precisaFechar}
    const vistoDesde = {};       // chave -> desde quando a condição está verdadeira
    let detectadosAgora = new Set();
    let sincronizando = false, ultimaLeitura = 0;
    let seq = 0;

    const nomeSev = s => (SEV[s] || SEV.medio).nome;
    const corSev = s => (SEV[s] || SEV.medio).cor;
    const nSev = s => (SEV[s] || SEV.medio).n;
    const vendoFrota = () => typeof agvs === "object" && Object.values(agvs).some(a => typeof canalDisponivel === "function" && canalDisponivel(a));
    const registravel = a => a && !(naNuvem() && a.virtual) && Boolean(a.ultimoHeartbeat || a.online);
    function podeReconhecer() {
        if (!naNuvem()) return true;
        return ["fornecedor", "admin", "operador", "lider", "manutencao"].includes(Nuvem.papel());
    }

    /* ---------------- detectar ---------------- */

    function pedidoAtivoDo(id) {
        return typeof Despacho !== "undefined" && Despacho.lista().some(p => p.agv === id && ["atribuido", "em_execucao"].includes(p.estado));
    }
    function detectar(agora) {
        const out = new Map();
        const vistas = new Set();
        const add = (chave, tipo, sev, agv, titulo, texto, local) => {
            vistas.add(chave);
            if (!vistoDesde[chave]) vistoDesde[chave] = agora;
            if (agora - vistoDesde[chave] < (ATRASO[tipo] || 0)) return;
            out.set(chave, { chave, tipo, sev, agv: agv || "", titulo, texto: texto || "", local: Boolean(local) });
        };
        // 0.25: o Atta diz a causa e a porta (status/alarme); o Eciton diz onde, com o nome da planta
        const ondeNome = a => {
            if (!a.posicaoConhecida || !a.pontoAtual) return a.alarme?.ponto ? `perto de ${a.alarme.ponto}` : "";
            try { return `em ${Planta.nomeDoPonto(plantaPublicada(), a.pontoAtual)}`; } catch (e) { return `ponto ${a.pontoAtual}`; }
        };
        const alarmeAtta = (a, codigos) => {
            const al = a.alarme;
            return al && al.ativo && (!codigos || codigos.includes(al.codigo)) ? al : null;
        };
        const detalhe = (al, ...extra) => [al?.texto || "", ...extra, al?.porta ? `porta: ${al.porta}` : "", al?.dica ? `→ ${al.dica}` : ""].filter(Boolean).join(" · ");
        const vendo = vendoFrota();
        const frota = typeof agvs === "object" ? Object.values(agvs) : [];
        frota.forEach(a => {
            if (!registravel(a)) return;
            if (typeof Manutencao !== "undefined" && Manutencao.ativa(a)) return;
            const onde = ondeNome(a);
            if (a.online) {
                if (a.emergencia || a.maquina === "EMERGENCIA") {
                    const al = alarmeAtta(a, ["EMERGENCIA"]);
                    add(`emergencia:${a.id}`, "emergencia", "critico", a.id, `${a.id} em emergência${onde ? " " + onde : ""}`,
                        al ? detalhe(al, a.missaoAtual ? `missão ${a.missaoAtual} parada` : "") : ["Botão de emergência acionado", a.missaoAtual ? `missão ${a.missaoAtual} parada` : "", onde].filter(Boolean).join(" · "));
                    return;
                }
                const cat = typeof categoriaEstadoAGV === "function" ? categoriaEstadoAGV(a) : { chave: "" };
                const al = alarmeAtta(a);
                const alAlto = al && al.nivel === "alto" ? al : null;
                if (cat.chave === "falha" || alAlto) {
                    const titulo = alAlto ? `${a.id}: ${alAlto.texto}` : `${a.id}: ${String(cat.texto || "falha").toLowerCase()}`;
                    add(`falha:${a.id}`, "falha", "alto", a.id, titulo + (onde ? ` (${onde})` : ""),
                        alAlto ? detalhe({ porta: alAlto.porta, dica: alAlto.dica }, alAlto.missao ? `missão ${alAlto.missao}, etapa ${Number(alAlto.etapa) + 1}` : "")
                               : [a.ultimoErro || a.mensagemErro || "", onde].filter(Boolean).join(" · "));
                }
                if (a.garra?.fase === "ESPERANDO_ESTEIRA") add(`esteira:${a.id}`, "esteira", "medio", a.id, `${a.id} esperando a esteira liberar${onde ? " " + onde : ""}`, "Rolos com handshake (MOD_HANDSHAKE): confira a esteira e libere aqui ou no Controle manual");
                if (a.aguardandoRearme) add(`rearme:${a.id}`, "rearme", "medio", a.id, `${a.id} aguardando rearme`, detalhe(alarmeAtta(a, ["AGUARDANDO_REARME"]), onde) || onde);
                if (a.barreira === "INVADIDA" && a.estadoMissao === "EM_EXECUCAO") add(`obstaculo:${a.id}`, "obstaculo", "medio", a.id, `${a.id} parado por obstáculo há mais de 30 s`, detalhe(alarmeAtta(a, ["OBSTACULO"]), onde) || onde);
            } else if (vendo && (["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO", "INTERROMPIDA"].includes(a.estadoMissao) || pedidoAtivoDo(a.id))) {
                add(`offline:${a.id}`, "offline", "alto", a.id, `${a.id} sem sinal no meio da missão`, [a.missaoAtual ? `missão ${a.missaoAtual}` : "", a.pontoAtual ? `último ponto ${a.pontoAtual}` : ""].filter(Boolean).join(" · "));
            }
        });
        try {
            const plano = typeof BateriaOperacao !== "undefined" && BateriaOperacao.plano ? BateriaOperacao.plano() : null;
            (plano?.alertas || []).forEach(x => {
                const a = typeof agvs === "object" ? agvs[x.agv] : null;
                if (!registravel(a) || (typeof Manutencao !== "undefined" && Manutencao.ativa(a))) return;
                add(`bateria_${x.alerta}:${x.agv}`, `bateria_${x.alerta}`, SEV_BATERIA[x.alerta] || "medio", x.agv, `${x.agv} ${TITULO_BATERIA[x.alerta] || "com alerta de bateria"}`, x.texto);
            });
        } catch (e) { /* sem baterias */ }
        try {
            const fogo = typeof Dispositivos !== "undefined" && Dispositivos.alarmesAtivos ? Dispositivos.alarmesAtivos() : [];
            if (fogo.length) add("incendio", "incendio", "critico", "", "Alarme de incêndio", `Módulo ${fogo.join(", ")}: os Atta não entram em cruzamentos nem portas e não partem.`);
        } catch (e) { /* sem dispositivos */ }
        if (typeof Despacho !== "undefined") {
            Despacho.lista().filter(p => p.estado === "pendente" && agora - (p.criadoEm || agora) > ESPERA_PEDIDO_MIN * 60000).slice(0, 8).forEach(p => {
                add(`pedido:${p.id}`, "pedido", "medio", p.agvFixo || "", `Pedido #${p.id} (${p.missao}${p.posto ? `, posto ${p.posto}` : ""}) esperando há mais de ${ESPERA_PEDIDO_MIN} min`,
                    [p.carga, typeof Despacho.porQue === "function" ? Despacho.porQue(p) : ""].filter(Boolean).join(" · "));
            });
        }
        // esta tela sem o broker dos Atta (só aqui; não vai para o banco)
        const conexao = window.Nuvem && Nuvem.conexaoMqtt ? Nuvem.conexaoMqtt() : null;
        if (conexao && frota.some(a => !a.virtual) && !(typeof clienteMQTT !== "undefined" && clienteMQTT && clienteMQTT.connected)) {
            add("mqtt", "mqtt", "alto", "", "Esta tela está sem conexão com os Atta (broker MQTT)", "Os Atta continuam o que estavam fazendo; esta tela não vê nem comanda a frota até a conexão voltar.", true);
        }
        // condição que sumiu: zera o relógio dela
        Object.keys(vistoDesde).forEach(k => { if (!vistas.has(k)) delete vistoDesde[k]; });
        return out;
    }

    /* ---------------- ciclo ---------------- */

    function abertos() { return lista.filter(a => !a.fim); }
    function aberto(chave) { return lista.find(a => a.chave === chave && !a.fim); }

    function ciclo() {
        const agora = Date.now();
        const vendo = vendoFrota();
        const det = detectar(agora);
        detectadosAgora = new Set(det.keys());
        let mudou = false;
        det.forEach((d, chave) => {
            const a = aberto(chave);
            if (a) {
                if (a.titulo !== d.titulo || a.texto !== d.texto) { a.titulo = d.titulo; a.texto = d.texto; mudou = true; }
                return;
            }
            lista.unshift(Object.assign({ uid: "u" + (++seq) + agora.toString(36), inicio: vistoDesde[chave] || agora, fim: null, recNome: "", recEm: null, nota: "", origem: "local" }, d));
            mudou = true;
            Som.novo(d.sev);
        });
        abertos().forEach(a => {
            if (det.has(a.chave)) return;
            if (a.local) { a.fim = agora; mudou = true; return; }
            // quem decide fechar: quem vê a frota (o líder fecha também os que vieram do banco)
            if (!vendo) return;
            if (a.origem === "banco" && !souLider()) return;
            if (a.origem === "banco" && agora - (a.vistoBanco || 0) < 10000) return;
            a.fim = agora;
            if (a.id || a.enviado) a.precisaFechar = true;
            mudou = true;
        });
        // poda
        const limite = agora - RETER;
        if (lista.length > 1500 || lista.some(a => a.fim && a.fim < limite)) lista = lista.filter(a => !a.fim || a.fim >= limite).slice(0, 1500);
        if (mudou) { if (!naNuvem()) gravarLocal(); depoisDeMudar(); }
        Som.tique(abertos());
        atualizarMenu();
    }
    function depoisDeMudar() {
        atualizarMenu();
        if (typeof Atividade !== "undefined") Atividade.agendarDesenho();
        if (Sup.telaAtiva() === "alarmes") desenhar();
    }

    /* ---------------- banco ---------------- */

    function deLinha(r) {
        return { id: Number(r.id), chave: r.chave, tipo: r.tipo, sev: r.severidade, agv: r.agv || "", titulo: r.titulo, texto: r.texto || "",
                 inicio: ms(r.inicio), fim: ms(r.fim), recNome: r.reconhecido_nome || "", recEm: ms(r.reconhecido_em), nota: r.nota || "" };
    }
    function ingerirBanco(linhas) {
        let mudou = false;
        const vendo = vendoFrota();
        (linhas || []).forEach(r => {
            const b = deLinha(r);
            if (!b.chave || !b.inicio) return;
            let a = lista.find(x => x.id === b.id);
            if (!a) a = lista.find(x => !x.id && x.chave === b.chave && ((!x.fim && !b.fim) || Math.abs(x.inicio - b.inicio) < 120000));
            if (!a) {
                if (b.fim && b.fim < Date.now() - RETER) return;
                lista.push(Object.assign({ uid: "b" + b.id, origem: "banco", vistoBanco: Date.now() }, b));
                mudou = true;
                return;
            }
            const antes = JSON.stringify([a.id, a.recNome, a.recEm, a.fim, a.nota]);
            a.id = b.id; a.enviado = true; a.vistoBanco = Date.now();
            if (b.inicio < a.inicio) a.inicio = b.inicio;
            if (b.recEm) { a.recNome = b.recNome; a.recEm = b.recEm; a.nota = b.nota || a.nota; }
            if (b.fim && !a.fim && (!vendo || !detectadosAgora.has(a.chave))) a.fim = b.fim;
            if (JSON.stringify([a.id, a.recNome, a.recEm, a.fim, a.nota]) !== antes) mudou = true;
        });
        lista.sort((x, y) => y.inicio - x.inicio);
        if (mudou) depoisDeMudar();
    }
    // da linha do tempo (o formato do linha_do_tempo)
    function ingerirLinha(itens) {
        ingerirBanco((itens || []).map(x => ({
            id: Number(String(x.k).slice(1)), chave: x.chave, tipo: x.codigo, severidade: x.sev, agv: x.agv, titulo: x.texto, texto: x.detalhe,
            inicio: x.em, fim: x.fim, reconhecido_nome: x.rec_nome, reconhecido_em: x.rec_em
        })));
    }

    async function lerBanco() {
        if (!naNuvem() || (typeof Conexao !== "undefined" && !Conexao.online())) return;
        ultimaLeitura = Date.now();
        const desde = new Date(Date.now() - 24 * 3600000).toISOString();
        const { data, error } = await Nuvem.cliente().from("alarmes").select("*").eq("empresa_id", empresaId())
            .or(`fim.is.null,inicio.gte.${desde}`).order("inicio", { ascending: false }).limit(400);
        if (!error) ingerirBanco(data);
    }
    async function sincronizar() {
        if (!naNuvem() || sincronizando || !souLider()) return;
        if (typeof Conexao !== "undefined" && !Conexao.online()) return;
        const abrir = lista.filter(a => !a.local && !a.fim && !a.id && !a.enviado);
        const fechar = lista.filter(a => !a.local && a.fim && a.precisaFechar);
        if (!abrir.length && !fechar.length) return;
        sincronizando = true;
        try {
            const lote = {
                abrir: abrir.slice(0, 100).map(a => ({ chave: a.chave, tipo: a.tipo, severidade: a.sev, agv: a.agv, titulo: a.titulo, texto: a.texto, inicio: new Date(a.inicio).toISOString() })),
                fechar: fechar.slice(0, 100).map(a => ({ chave: a.chave, fim: new Date(a.fim).toISOString() }))
            };
            const { error } = await Nuvem.cliente().rpc("registrar_alarmes", { p_empresa: empresaId(), p_sessao: Despacho.sessao, p_lote: lote });
            if (!error) {
                abrir.slice(0, 100).forEach(a => { a.enviado = true; });
                fechar.slice(0, 100).forEach(a => { a.precisaFechar = false; });
                await lerBanco();
            }
        } catch (e) { /* tenta no próximo */ }
        finally { sincronizando = false; }
    }

    /* ---------------- reconhecer ---------------- */

    async function reconhecer(uid, nota = "") {
        const a = lista.find(x => x.uid === uid);
        if (!a || a.recEm) return;
        if (!podeReconhecer()) { ui.aviso("Seu perfil não reconhece alarmes.", "aviso"); return; }
        if (naNuvem() && !a.local) {
            const { data, error } = await Nuvem.cliente().rpc("reconhecer_alarme", {
                p_empresa: empresaId(), p_chave: a.chave, p_nota: nota || "",
                p_dados: { tipo: a.tipo, severidade: a.sev, agv: a.agv, titulo: a.titulo, texto: a.texto, inicio: new Date(a.inicio).toISOString() }
            });
            if (error) { ui.aviso(Nuvem.traduzirErro(error), "erro"); return; }
            if (data) ingerirBanco([data]);
            if (!a.recEm) { a.recNome = data?.reconhecido_nome || Sup.meuNome(); a.recEm = ms(data?.reconhecido_em) || Date.now(); }
        } else {
            a.recNome = Sup.meuNome(); a.recEm = Date.now(); a.nota = nota || "";
            if (typeof Atividade !== "undefined") Atividade.registrar({ agv: a.agv, cat: "alarme", codigo: "ALARME_RECONHECIDO", texto: a.titulo + (nota ? ` · ${nota}` : "") });
            if (!naNuvem()) gravarLocal();
        }
        Som.parar();
        depoisDeMudar();
    }
    async function reconhecerTodos() {
        const pend = abertos().filter(a => !a.recEm);
        for (const a of pend) await reconhecer(a.uid);
    }

    /* ---------------- local (bancada sem nuvem) ---------------- */

    function gravarLocal() {
        Sup.gravar(CHAVE_LOCAL, lista.filter(a => !a.local).slice(0, 600).map(a => {
            const c = Object.assign({}, a);
            // aberto ao fechar a página: fecha (ao abrir de novo, a detecção abre outro se continuar)
            return c;
        }));
    }
    function lerLocal() {
        const l = Sup.ler(CHAVE_LOCAL, []);
        if (!Array.isArray(l)) return;
        const agora = Date.now();
        lista = l.filter(a => a && a.chave && a.inicio > agora - RETER).map(a => Object.assign(a, a.fim ? {} : { fim: a.vistoEm || a.inicio, fechadoAoAbrir: true }));
    }
    // guarda o "último visto" dos abertos para fechar com a hora certa se a página fechar
    setInterval(() => { if (!naNuvem()) { abertos().forEach(a => { a.vistoEm = Date.now(); }); gravarLocal(); } }, 30000);

    /* ---------------- resumo, menu e linha do tempo ---------------- */

    function resumo() {
        const ab = abertos();
        const sem = ab.filter(a => !a.recEm);
        const pior = (sem.length ? sem : ab).reduce((p, a) => (p == null || nSev(a.sev) < nSev(p) ? a.sev : p), null);
        return { ativos: ab.length, semReconhecer: sem.length, pior };
    }
    function atualizarMenu() {
        const b = document.getElementById("menuBadgeAlarmes");
        if (!b) return;
        const r = resumo();
        const n = r.semReconhecer || r.ativos;
        b.hidden = !n;
        const t = String(n);
        if (b.textContent !== t) b.textContent = t;
        b.className = `menu-badge ${r.semReconhecer ? (r.pior === "critico" || r.pior === "alto" ? "vermelho" : "ambar") : "al-visto"}`;
    }
    function itensLinha() {
        return lista.map(a => {
            const partes = [];
            if (a.texto) partes.push(a.texto);
            if (a.recEm) partes.push(`reconhecido por ${a.recNome || "alguém"} em ${dur((a.recEm - a.inicio) / 1000)}${a.nota ? ` (“${a.nota}”)` : ""}`);
            else if (!a.fim) partes.push("sem reconhecer");
            partes.push(a.fim ? `resolvido em ${dur((a.fim - a.inicio) / 1000)}` : `aberto ${rel(a.inicio)}`);
            return { k: "al" + (a.id || a.uid), tipo: "alarme", em: a.inicio, agv: a.agv, codigo: a.tipo, sev: a.sev, texto: a.titulo, detalhe: partes.join(" · "),
                     fim: a.fim, recNome: a.recNome, recEm: a.recEm, chave: a.chave };
        });
    }

    /* ---------------- tela: Central de alarmes ---------------- */

    function htmlAlarme(a) {
        const agora = Date.now();
        const rec = a.recEm
            ? `<span class="al-rec">${ui.icone("ok", "icone-p")}${esc(a.recNome || "alguém")} reconheceu às ${hora(a.recEm)} (${dur((a.recEm - a.inicio) / 1000)})${a.nota ? ` · “${esc(a.nota)}”` : ""}</span>`
            : a.fim ? `<span class="al-rec suave">ninguém reconheceu</span>` : "";
        const acoes = [];
        if (!a.fim && !a.recEm && podeReconhecer()) acoes.push(`<button type="button" class="btn btn-primario btn-mini" data-al="reconhecer" data-uid="${esc(a.uid)}">Reconhecer</button>`);
        if (!a.fim && !a.recEm && podeReconhecer() && naNuvem() && !a.local) acoes.push(`<button type="button" class="btn btn-mini" data-al="nota" data-uid="${esc(a.uid)}">Reconhecer com nota</button>`);
        if (a.agv && typeof agvs === "object" && agvs[a.agv]) acoes.push(`<button type="button" class="btn btn-mini" data-al="abrir" data-agv="${esc(a.agv)}">Abrir o ${esc(a.agv)}</button>`);
        if (a.agv && /porta: /.test(a.texto || "") && typeof agvs === "object" && agvs[a.agv]) acoes.push(`<button type="button" class="btn btn-mini" data-al="io" data-agv="${esc(a.agv)}">Ver no I/O</button>`);
        if (a.tipo === "pedido") acoes.push(`<button type="button" class="btn btn-mini" data-al="despacho">Ver no Despacho</button>`);
        if (a.tipo === "esteira" && !a.fim && a.agv) acoes.push(`<button type="button" class="btn btn-mini btn-primario" data-al="liberar" data-agv="${esc(a.agv)}">Liberar esteira</button>`);
        if (a.tipo === "incendio") acoes.push(`<button type="button" class="btn btn-mini" data-al="dispositivos">Dispositivos</button>`);
        return `<article class="al-card sev-${esc(a.sev)} ${a.fim ? "fechado" : ""} ${a.recEm ? "reconhecido" : ""}">
            <div class="al-faixa"></div>
            <div class="al-corpo">
                <div class="al-linha1">
                    <span class="pilula ${corSev(a.sev)}">${nomeSev(a.sev)}</span>
                    <strong>${esc(a.titulo)}</strong>
                    ${a.local ? `<span class="etiqueta" title="Só nesta tela">esta tela</span>` : ""}
                    <span class="al-tempo mono">${a.fim ? `${hora(a.inicio)}–${hora(a.fim)} · ${dur((a.fim - a.inicio) / 1000)}` : `desde ${hora(a.inicio)} · ${dur((agora - a.inicio) / 1000)}`}</span>
                </div>
                ${a.texto ? `<div class="al-texto">${esc(a.texto)}</div>` : ""}
                <div class="al-linha3">${rec}${acoes.length ? `<span class="al-acoes">${acoes.join("")}</span>` : ""}</div>
            </div>
        </article>`;
    }
    function media(l) { return l.length ? l.reduce((s, v) => s + v, 0) / l.length : null; }
    function desenhar() {
        const caixa = document.getElementById("alarmesConteudo");
        if (!caixa || Sup.telaAtiva() !== "alarmes") return;
        const agora = Date.now();
        const ab = abertos().sort((x, y) => nSev(x.sev) - nSev(y.sev) || (x.recEm ? 1 : 0) - (y.recEm ? 1 : 0) || x.inicio - y.inicio);
        const desde = agora - 12 * 3600000;
        const periodo = lista.filter(a => a.inicio >= desde && !a.local);
        const fechados = lista.filter(a => a.fim && a.fim >= desde).sort((x, y) => y.fim - x.fim).slice(0, 60);
        const tRec = media(periodo.filter(a => a.recEm).map(a => (a.recEm - a.inicio) / 1000));
        const tRes = media(periodo.filter(a => a.fim).map(a => (a.fim - a.inicio) / 1000));
        const r = resumo();
        const porSev = Object.keys(SEV).map(s => [s, ab.filter(a => a.sev === s).length]).filter(([, n]) => n);
        const somTxt = !Som.ligado() ? "Som desligado" : Som.silenciado() ? `Silenciado até ${hora(Som.silencioAte())}` : "Som ligado";
        caixa.innerHTML = `
            <div class="ind-tiles al-kpis">
                <div class="tile ind-tile ${r.semReconhecer ? (r.pior === "critico" || r.pior === "alto" ? "vermelho" : "ambar") : ""}"><div class="tile-rotulo">Ativos agora</div><div class="tile-valor">${ab.length}</div><div class="ind-sub">${porSev.map(([s, n]) => `${n} ${nomeSev(s).toLowerCase()}`).join(" · ") || "nenhum"}</div></div>
                <div class="tile ind-tile"><div class="tile-rotulo">Sem reconhecer</div><div class="tile-valor">${r.semReconhecer}</div><div class="ind-sub">${r.semReconhecer ? "alguém precisa ver" : "todos vistos"}</div></div>
                <div class="tile ind-tile"><div class="tile-rotulo">Tempo até reconhecer</div><div class="tile-valor">${dur(tRec)}</div><div class="ind-sub">média, últimas 12 h</div></div>
                <div class="tile ind-tile"><div class="tile-rotulo">Tempo até resolver</div><div class="tile-valor">${dur(tRes)}</div><div class="ind-sub">média, ${periodo.length} alarme${periodo.length === 1 ? "" : "s"} em 12 h</div></div>
            </div>
            <section class="card card-sem-padding">
                <div class="card-barra">
                    <div><h2>Ativos</h2><div class="card-sub">${vendoFrota() ? "Detectados ao vivo nesta tela" : naNuvem() ? "Esta tela não vê os Atta: mostrando o que a tela que despacha registrou" : "Sem conexão com os Atta"}</div></div>
                    <div class="grupo">
                        ${r.semReconhecer > 1 && podeReconhecer() ? `<button type="button" class="btn" data-al="todos">Reconhecer todos</button>` : ""}
                        <button type="button" class="btn" data-al="silenciar" ${Som.ligado() ? "" : "disabled"}>${Som.silenciado() ? "Tirar o silêncio" : "Silenciar 5 min"}</button>
                        <button type="button" class="btn" data-al="som" aria-pressed="${Som.ligado()}">${somTxt}</button>
                        <button type="button" class="btn btn-mini" data-al="testar" title="Tocar o som de um alarme crítico">Testar som</button>
                    </div>
                </div>
                <div class="al-lista">${ab.length ? ab.map(htmlAlarme).join("") : `<div class="empty-state al-vazio">${ui.icone("ok")} Nenhum alarme ativo.</div>`}</div>
            </section>
            <section class="card card-sem-padding">
                <div class="card-barra"><div><h2>Resolvidos nas últimas 12 h</h2><div class="card-sub">Quem reconheceu, em quanto tempo, e quanto durou. O histórico completo está no Histórico da frota.</div></div>
                    <div class="grupo"><button type="button" class="btn" data-al="historico">Histórico da frota ›</button></div></div>
                <div class="al-lista">${fechados.length ? fechados.map(htmlAlarme).join("") : `<div class="empty-state">Nada nas últimas 12 h.</div>`}</div>
            </section>
            <p class="suave al-nota">O alarme abre sozinho e fecha quando a condição some. Reconhecer quer dizer “estou vendo”: para o som e fica registrado quem foi e quando. Crítico (emergência, incêndio) toca até alguém reconhecer; alto toca a cada poucos segundos; médio toca uma vez; baixo não toca. Este som é deste computador.</p>`;
    }
    document.addEventListener("click", async e => {
        const b = e.target.closest("[data-al]");
        if (!b || !b.closest("#alarmesConteudo")) return;
        const acao = b.dataset.al;
        if (acao === "reconhecer") await reconhecer(b.dataset.uid);
        if (acao === "nota") {
            const nota = await ui.perguntar({ titulo: "Reconhecer com nota", texto: "Uma frase para quem vier depois (ex.: “indo lá”, “manutenção avisada”).", confirmar: "Reconhecer" });
            if (nota != null) await reconhecer(b.dataset.uid, nota.trim().slice(0, 200));
        }
        if (acao === "todos") await reconhecerTodos();
        if (acao === "abrir" && typeof selecionarAGV === "function") selecionarAGV(b.dataset.agv);
        if (acao === "io" && typeof MonitorIO !== "undefined") MonitorIO.abrir(b.dataset.agv);
        if (acao === "liberar" && typeof publicar === "function") publicar("comando/modulo", JSON.stringify({ acao: "LIBERAR" }), b.dataset.agv);
        if (acao === "despacho") mudarTela("despacho");
        if (acao === "dispositivos") mudarTela("dispositivos");
        if (acao === "historico") mudarTela("linhaTempo");
        if (acao === "silenciar") Som.silenciar(!Som.silenciado());
        if (acao === "som") Som.ligar(!Som.ligado());
        if (acao === "testar") Som.testar();
        desenhar();
    });

    /* ---------------- partida ---------------- */

    function abrir() { desenhar(); lerBanco(); }
    function iniciar() {
        if (!naNuvem()) lerLocal();
        setInterval(ciclo, 1000);
        if (naNuvem()) {
            lerBanco();
            setInterval(() => { sincronizar(); }, 3000);
            setInterval(() => { if (!document.hidden && Date.now() - ultimaLeitura > 20000) lerBanco(); }, 5000);
        }
        setInterval(() => { if (Sup.telaAtiva() === "alarmes") desenhar(); }, 5000);
    }

    return {
        iniciar, abrir, desenhar, reconhecer, reconhecerTodos, resumo, itensLinha, ingerirBanco, ingerirLinha, nomeSev, corSev,
        lista: () => lista.slice(), abertos, ciclo, SEV
    };
})();


/* ---------------- som dos alarmes (deste computador) ---------------- */
const Som = (function () {
    "use strict";
    let ctx = null, ultimo = 0, silencioAte = 0;
    let ligado = Sup.ler("alarmesSom", true) !== false;
    const tocando = () => ligado && Date.now() >= silencioAte && !Sup.papelPosto();
    function contexto() {
        try {
            const C = window.AudioContext || window.webkitAudioContext;
            if (!C) return null;
            if (!ctx) ctx = new C();
            if (ctx.state === "suspended") ctx.resume();
            return ctx;
        } catch (e) { return null; }
    }
    // o navegador só deixa tocar depois de um clique: prepara no primeiro
    ["pointerdown", "keydown"].forEach(t => document.addEventListener(t, () => { if (!ctx) contexto(); }, { once: true, capture: true }));
    function bip(freqs, dura = 0.16, volume = 0.28) {
        const c = contexto();
        if (!c || c.state !== "running") return;
        freqs.forEach((f, i) => {
            const o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + i * (dura + 0.06);
            o.type = "square"; o.frequency.value = f;
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.exponentialRampToValueAtTime(volume, t0 + 0.015);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + dura);
            o.connect(g).connect(c.destination);
            o.start(t0); o.stop(t0 + dura + 0.02);
        });
    }
    const PADRAO = { critico: [988, 740, 988, 740], alto: [880, 660], medio: [660] };
    function novo(sev) {
        if (!tocando() || !PADRAO[sev]) return;
        ultimo = Date.now();
        bip(PADRAO[sev]);
    }
    function tique(abertos) {
        if (!tocando()) return;
        const pend = abertos.filter(a => !a.recEm && !a.local);
        const critico = pend.some(a => a.sev === "critico"), alto = pend.some(a => a.sev === "alto");
        const intervalo = critico ? 3000 : alto ? 8000 : 0;
        if (intervalo && Date.now() - ultimo >= intervalo) { ultimo = Date.now(); bip(critico ? PADRAO.critico : PADRAO.alto); }
    }
    return {
        novo, tique, parar: () => { ultimo = Date.now(); },
        ligado: () => ligado, ligar: v => { ligado = Boolean(v); Sup.gravar("alarmesSom", ligado); if (ligado) bip([660]); },
        silenciado: () => Date.now() < silencioAte, silencioAte: () => silencioAte,
        silenciar: v => { silencioAte = v ? Date.now() + 5 * 60000 : 0; },
        testar: () => { contexto(); setTimeout(() => bip(PADRAO.critico), 60); }
    };
})();


/* ============================================================
   CONEXÃO — "sem internet" no supervisório e nos tablets
   ============================================================ */
const Conexao = (function () {
    "use strict";
    const { naNuvem, hora } = Sup;
    let online = true, desde = null, checando = false, faixa = null, ultimaChecagem = 0;

    function endereco() {
        try {
            const c = Nuvem.cliente();
            const url = (c && (c.supabaseUrl || c.rest?.url?.replace(/\/rest\/v1\/?$/, ""))) || (window.CONFIG_NUVEM || {}).url || "";
            const chave = (c && c.supabaseKey) || (window.CONFIG_NUVEM || {}).chave || "";
            return url ? { url: String(url).replace(/\/+$/, ""), chave } : null;
        } catch (e) { return null; }
    }
    async function checar() {
        if (!naNuvem() || checando) return;
        checando = true;
        ultimaChecagem = Date.now();
        let ok = navigator.onLine !== false;
        if (ok) {
            const e = endereco();
            if (e) {
                const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
                const t = setTimeout(() => ctl && ctl.abort(), 8000);
                try {
                    await fetch(`${e.url}/auth/v1/health`, { headers: e.chave ? { apikey: e.chave } : {}, cache: "no-store", signal: ctl ? ctl.signal : undefined });
                    ok = true;              // qualquer resposta: a nuvem está lá
                } catch (erro) { ok = false; }
                finally { clearTimeout(t); }
            }
        }
        checando = false;
        marcar(ok);
    }
    function marcar(ok) {
        if (ok === online) { desenhar(); return; }
        online = ok;
        desde = ok ? null : Date.now();
        desenhar();
        if (ok) {
            const n = typeof Despacho !== "undefined" && Despacho.guardados ? Despacho.guardados().length : 0;
            ui.aviso(n ? `Internet de volta. Mandando ${n} pedido${n > 1 ? "s" : ""} guardado${n > 1 ? "s" : ""}…` : "Internet de volta.", "sucesso");
            if (typeof Despacho !== "undefined" && Despacho.reenviarGuardados) Despacho.reenviarGuardados();
            if (typeof Atividade !== "undefined") { Atividade.enviarPendentes(); Atividade.carregarPeriodo(true); }
        }
    }
    function desenhar() {
        const main = document.querySelector(".main");
        if (!main) return;
        if (!faixa) {
            faixa = document.createElement("div");
            faixa.id = "faixaSemInternet";
            faixa.className = "faixa-sem-internet";
            faixa.setAttribute("role", "alert");
            faixa.hidden = true;
            main.insertBefore(faixa, main.firstChild);
        }
        const mostrar = naNuvem() && !online;
        if (faixa.hidden === mostrar) faixa.hidden = !mostrar;
        document.body.classList.toggle("sem-internet", mostrar);
        if (!mostrar) return;
        const posto = Sup.papelPosto() || Sup.telaAtiva() === "posto";
        const guardados = typeof Despacho !== "undefined" && Despacho.guardados ? Despacho.guardados().length : 0;
        const veAtta = typeof clienteMQTT !== "undefined" && clienteMQTT && clienteMQTT.connected;
        const texto = posto
            ? `<b>Sem internet desde ${hora(desde)}.</b> <span>Os pedidos que você fizer ficam guardados neste tablet e saem sozinhos quando a conexão voltar.${guardados ? ` <b>${guardados} guardado${guardados > 1 ? "s" : ""}.</b>` : ""} A linha parada e o urgente também ficam guardados (a nuvem confere o PIN quando voltar): se for urgente, chame o almoxarifado por rádio.</span>`
            : `<b>Sem internet desde ${hora(desde)}.</b> <span>${veAtta ? "Você continua vendo e comandando os Atta (rede local). " : "Os Atta continuam o que estavam fazendo. "}Pedidos novos, alarmes e o histórico esperam a conexão voltar${guardados ? ` (${guardados} pedido${guardados > 1 ? "s" : ""} guardado${guardados > 1 ? "s" : ""})` : ""}.</span>`;
        if (faixa.dataset.t !== texto) { faixa.dataset.t = texto; faixa.innerHTML = `${ui.icone("wifi", "icone-p")}<div>${texto}</div>`; }
    }
    function iniciar() {
        addEventListener("offline", () => marcar(false));
        addEventListener("online", () => checar());
        // de 10 em 10 s (de 5 em 5 sem internet)
        setInterval(() => { if (Date.now() - ultimaChecagem > (online ? 10000 : 5000)) checar(); else desenhar(); }, 2500);
        checar();
    }
    return { iniciar, online: () => online || !naNuvem(), desde: () => desde, checar, marcar, desenhar };
})();


/* ============================================================
   INTEGRAÇÕES — MES/ERP (Fábrica › Integrações, administrador)
   ============================================================ */
const Integracoes = (function () {
    "use strict";
    const { esc, naNuvem, empresaId, hora } = Sup;
    let lista = [], carregando = false, erro = "", chaveNova = null, abertaDoc = false, noPacote = null;

    function urlProjeto() {
        try { const c = Nuvem.cliente(); return String(c.supabaseUrl || (window.CONFIG_NUVEM || {}).url || "https://SEU-PROJETO.supabase.co").replace(/\/+$/, ""); }
        catch (e) { return "https://SEU-PROJETO.supabase.co"; }
    }
    function chavePublica() {
        try { const c = Nuvem.cliente(); return c.supabaseKey || (window.CONFIG_NUVEM || {}).chave || "CHAVE_PUBLICAVEL"; }
        catch (e) { return "CHAVE_PUBLICAVEL"; }
    }
    const podeAdministrar = () => naNuvem() && Nuvem.pode("administrar");

    async function carregar() {
        if (!podeAdministrar()) return;
        carregando = true; desenhar();
        // a integração com MES/ERP é do pacote Fábrica (planos › api_mes)
        try { const pl = await Nuvem.cliente().rpc("meu_plano"); noPacote = pl.error ? null : pl.data?.funcoes?.api_mes !== false; } catch (e) { noPacote = null; }
        const { data, error } = await Nuvem.cliente().rpc("integracao_resumo", { p_empresa: empresaId() });
        carregando = false;
        erro = error ? Nuvem.traduzirErro(error) : "";
        lista = data || [];
        desenhar();
    }

    function htmlChaveNova() {
        if (!chaveNova) return "";
        return `<section class="card int-chave-nova" role="alert">
            <h3>${ui.icone("alerta", "icone-p")}Guarde a chave agora: ela não aparece de novo</h3>
            <p>Integração <b>${esc(chaveNova.nome)}</b>. Cole no MES/ERP, no cabeçalho <code>X-Eciton-Chave</code> de cada chamada.</p>
            <div class="int-copiar"><code id="intChave">${esc(chaveNova.chave)}</code><button type="button" class="btn btn-mini" data-int="copiar" data-alvo="intChave">${ui.icone("copiar", "icone-p")}Copiar</button></div>
            ${chaveNova.segredo ? `<p>Segredo dos avisos (o MES confere a assinatura com ele; fica visível aqui para o administrador):</p>
            <div class="int-copiar"><code id="intSegredoNovo">${esc(chaveNova.segredo)}</code><button type="button" class="btn btn-mini" data-int="copiar" data-alvo="intSegredoNovo">${ui.icone("copiar", "icone-p")}Copiar</button></div>` : ""}
            <div class="grupo"><button type="button" class="btn btn-primario" data-int="fecharChave">Já guardei</button></div>
        </section>`;
    }
    function htmlIntegracao(i) {
        const u = i.ultimo_aviso;
        const aviso = !i.webhook_url ? "sem endereço de aviso"
            : u ? (u.enviado_em ? `último aviso entregue às ${hora(Date.parse(u.enviado_em))} (HTTP ${u.status})` : u.erro ? `último aviso falhou: ${u.erro}` : "aviso na fila") : "nenhum aviso ainda";
        return `<article class="card int-card ${i.ativo ? "" : "desligada"}" data-int-id="${esc(i.id)}">
            <div class="int-topo">
                <div><h3>${esc(i.nome)}</h3><div class="suave mono">${esc(i.prefixo)}… · criada em ${new Date(i.criado_em).toLocaleDateString("pt-BR")}</div></div>
                <label class="rotina-check"><input type="checkbox" data-int-campo="ativo" ${i.ativo ? "checked" : ""}><span>Ligada</span></label>
            </div>
            <dl class="lista-dl int-dl">
                <dt>Último uso</dt><dd>${i.ultimo_uso ? new Date(i.ultimo_uso).toLocaleString("pt-BR") : "nunca"}</dd>
                <dt>Pedidos em 24 h</dt><dd class="mono">${i.pedidos_24h}</dd>
                <dt>Avisos</dt><dd>${esc(aviso)}${i.avisos_pendentes ? ` · ${i.avisos_pendentes} na fila` : ""}${i.avisos_falhos ? ` · <b class="texto-vermelho">${i.avisos_falhos} desistidos</b>` : ""}</dd>
            </dl>
            <div class="int-campos">
                <label class="campo"><span>Nome</span><input type="text" data-int-campo="nome" value="${esc(i.nome)}" maxlength="60"></label>
                <label class="campo"><span>Endereço dos avisos (webhook, https)</span><input type="url" data-int-campo="webhook" value="${esc(i.webhook_url || "")}" placeholder="https://mes.suaempresa.com/eciton"></label>
                <label class="rotina-check"><input type="checkbox" data-int-campo="todos" ${i.webhook_todos ? "checked" : ""}><span>Avisar de todos os pedidos (não só os que o MES criou)</span></label>
            </div>
            <div class="int-copiar"><span class="suave">Segredo dos avisos</span><code id="intSeg-${esc(i.id)}" class="borrado" title="Clique em Mostrar">${esc(i.segredo)}</code>
                <button type="button" class="btn btn-mini" data-int="mostrar" data-alvo="intSeg-${esc(i.id)}">Mostrar</button>
                <button type="button" class="btn btn-mini" data-int="copiar" data-alvo="intSeg-${esc(i.id)}">${ui.icone("copiar", "icone-p")}Copiar</button></div>
            <div class="int-acoes">
                <button type="button" class="btn btn-primario" data-int="salvar">Salvar</button>
                <button type="button" class="btn" data-int="chave">Gerar chave nova</button>
                <button type="button" class="btn btn-perigo-suave" data-int="apagar">Apagar</button>
            </div>
        </article>`;
    }
    function htmlDoc() {
        const url = urlProjeto(), pub = chavePublica();
        const ex = (rpc, corpo) => `curl -X POST '${url}/rest/v1/rpc/${rpc}' \\\n  -H 'apikey: ${pub}' \\\n  -H 'X-Eciton-Chave: ecn_…' \\\n  -H 'Content-Type: application/json' \\\n  -d '${corpo}'`;
        return `<section class="card int-doc">
            <button type="button" class="desp-alternar" data-int="doc" aria-expanded="${abertaDoc}"><h2>Como o MES/ERP usa</h2></button>
            ${abertaDoc ? `
            <p>Tudo por HTTPS, no endereço do Supabase da empresa. Cada chamada leva a chave pública do projeto (<code>apikey</code>) e a chave da integração (<code>X-Eciton-Chave</code>). Até 120 chamadas por minuto. Erro volta como HTTP 4xx com <code>{"message": "..."}</code> em português.</p>
            <h3>Pedir pelo posto e pelo fluxo</h3>
            <pre class="int-pre">${esc(ex("mes_pedir", '{"p_posto": "P1", "p_modo": "troca", "p_referencia": "OP-4471", "p_externo_id": "OP-4471/1"}'))}</pre>
            <p class="suave">Como o tablet pede: o posto (id, estação ou nome) e o fluxo (<code>p_fluxo</code>: o código F3 ou o nome) ou o modo (<code>p_modo</code>: troca, transferencia, reposicao, entre_postos, retirada). Na troca com mais de um carrinho, <code>p_carrinho</code> (sem ele, vai o carrinho em uso). Reposição e transferência levam <code>p_bandejas</code> e <code>p_itens</code> (os part numbers) e entram no Almoxarifado; os outros modos viram um pedido na fila. <code>p_externo_id</code> é o número do pedido no MES: chamar de novo com o mesmo número devolve o mesmo pedido (pode repetir sem medo). Prioridade: 0 baixa, 1 normal, 2 alta, 3 urgente (conta no limite de urgentes do posto por turno).</p>
            <h3>Pedir uma missão livre</h3>
            <pre class="int-pre">${esc(ex("mes_criar_pedido", '{"p_missao": "M010", "p_posto": "P1", "p_referencia": "OP-4471", "p_carga": "Kit chicote 45", "p_externo_id": "OP-4471/2", "p_prioridade": 2}'))}</pre>
            <p class="suave">Só <code>p_missao</code> é obrigatório. Serve para as missões livres e para a missão de um fluxo quando o MES já sabe o código (F3-L1, F5-E: estão no cadastro). <code>p_agv</code> fixa um Atta.</p>
            <h3>Onde está? (consultar)</h3>
            <pre class="int-pre">${esc(ex("mes_consultar_pedido", '{"p_externo_id": "OP-4471/1"}'))}</pre>
            <pre class="int-pre">${esc(ex("mes_listar_pedidos", '{"p_referencia": "OP-4471"}'))}</pre>
            <p class="suave">Volta o pedido com <code>estado</code> (pendente, atribuido, em_execucao, concluido, cancelado, falhou), o Atta, os horários, a carga e a referência. A lista aceita também <code>p_estado</code>, <code>p_desde</code> e <code>p_limite</code> (até 200).</p>
            <h3>Cancelar</h3>
            <pre class="int-pre">${esc(ex("mes_cancelar_pedido", '{"p_externo_id": "OP-4471/1", "p_motivo": "OP encerrada"}'))}</pre>
            <p class="suave">Só enquanto o pedido está na fila. Depois que saiu para um Atta, cancela-se pelo supervisório.</p>
            <h3>O que dá para pedir</h3>
            <pre class="int-pre">${esc(ex("mes_cadastro", "{}"))}</pre>
            <p class="suave">As missões livres, os postos ativos com os fluxos de cada um (carrinhos, part numbers, o código da missão) e quantos urgentes cada posto ainda pode pedir no turno. A reposição se consulta com <code>mes_consultar_reposicao</code>.</p>
            <h3>Avisos (o Eciton chama o MES)</h3>
            <p>A cada mudança de estado de um pedido, o Eciton faz um <code>POST</code> no endereço dos avisos com o corpo <code>{"evento": "pedido.concluido", "em": "...", "pedido": {...}}</code> e os cabeçalhos <code>X-Eciton-Evento</code>, <code>X-Eciton-Envio</code> (o mesmo número nas novas tentativas) e <code>X-Eciton-Assinatura: sha256=…</code> (HMAC-SHA256 do corpo, exatamente como chegou, com o segredo). O MES responde 2xx; sem 2xx, o Eciton tenta de novo (até 8 vezes, esperando cada vez mais).</p>
            <pre class="int-pre">${esc(`// conferir a assinatura (Node.js)
const crypto = require("crypto");
const esperado = "sha256=" + crypto.createHmac("sha256", SEGREDO).update(corpoBruto).digest("hex");
const ok = crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(req.headers["x-eciton-assinatura"]));`)}</pre>
            <p class="suave">Os avisos precisam do arquivo <code>04_integracoes.sql</code> rodado no Supabase (liga o envio a cada 10 s). Sem ele, o MES consulta pelo número.</p>` : ""}
        </section>`;
    }
    function desenhar() {
        const caixa = document.getElementById("integracoesConteudo");
        if (!caixa || Sup.telaAtiva() !== "integracoes") return;
        if (!naNuvem()) {
            caixa.innerHTML = `<section class="card int-nova"><div><h2>Integração com MES/ERP</h2><p>O sistema da fábrica (MES ou ERP) pede entregas, acompanha e cancela pela API, e o Eciton avisa cada mudança de estado.</p>
                <p><b>Este Eciton está aberto sem a nuvem</b> (arquivo no computador, sem login), e a integração mora no banco da nuvem (Supabase). Abra o Eciton publicado, com o <code>config.js</code> preenchido, entre como administrador, e as chaves aparecem aqui. A empresa precisa estar no plano Platinum.</p></div></section>${htmlDoc()}`;
            return;
        }
        if (!podeAdministrar()) {
            caixa.innerHTML = `<div class="empty-state">Só o administrador da empresa vê e muda as integrações.</div>`;
            return;
        }
        // o que a pessoa já digitou no formulário não se perde quando a lista chega
        const antes = { nome: document.getElementById("intNome")?.value || "", webhook: document.getElementById("intWebhook")?.value || "", todos: Boolean(document.getElementById("intTodos")?.checked), foco: document.activeElement?.id || "" };
        const restaurar = () => {
            const n = document.getElementById("intNome"), w = document.getElementById("intWebhook"), t = document.getElementById("intTodos");
            if (n) n.value = antes.nome; if (w) w.value = antes.webhook; if (t) t.checked = antes.todos;
            if (antes.foco && document.getElementById(antes.foco)) document.getElementById(antes.foco).focus();
        };
        if (noPacote === false && !lista.length) {
            caixa.innerHTML = `<section class="card int-nova"><div><h2>Integração com MES/ERP</h2><p>O sistema da fábrica pede entregas, acompanha e cancela pela API, e o Eciton avisa cada mudança de estado. Faz parte do <b>pacote Fábrica</b>: fale com a E4M para ligar.</p></div></section>${htmlDoc()}`;
            return;
        }
        caixa.innerHTML = `
            ${noPacote === false ? `<div class="alerta-faixa">A integração com MES/ERP não está no pacote desta empresa: as chaves abaixo não entram até a E4M passar a empresa para o plano Platinum.</div>` : ""}
            ${htmlChaveNova()}
            <section class="card int-nova">
                <div><h2>Integração com MES/ERP</h2><p class="suave">O sistema da fábrica pede entregas, acompanha e cancela pela API; o Eciton avisa cada mudança de estado. Cada sistema ganha a sua chave (dá para desligar ou trocar a qualquer hora). Tudo o que o MES pede aparece no Despacho e no Histórico da frota como “MES · nome”.</p></div>
                <form class="int-form" id="intForm" onsubmit="return false">
                    <label class="campo"><span>Nome</span><input type="text" id="intNome" maxlength="60" placeholder="MES da fábrica"></label>
                    <label class="campo"><span>Endereço dos avisos (opcional)</span><input type="url" id="intWebhook" placeholder="https://mes.suaempresa.com/eciton"></label>
                    <label class="rotina-check"><input type="checkbox" id="intTodos"><span>Avisar de todos os pedidos</span></label>
                    <button type="button" class="btn btn-primario" data-int="criar">Criar integração</button>
                </form>
            </section>
            ${erro ? `<div class="alerta-faixa">${esc(erro)}</div>` : ""}
            ${carregando && !lista.length ? `<div class="empty-state">Carregando…</div>` : lista.map(htmlIntegracao).join("") || `<div class="empty-state">Nenhuma integração ainda.</div>`}
            ${htmlDoc()}`;
        restaurar();
    }
    async function copiar(alvo) {
        const el = document.getElementById(alvo);
        if (!el) return;
        try { await navigator.clipboard.writeText(el.textContent); ui.aviso("Copiado.", "sucesso"); }
        catch (e) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); ui.aviso("Selecionado: use Ctrl+C.", "aviso"); }
    }
    document.addEventListener("click", async e => {
        const b = e.target.closest("[data-int]");
        if (!b || !b.closest("#integracoesConteudo")) return;
        const acao = b.dataset.int;
        const card = b.closest("[data-int-id]");
        const id = card?.dataset.intId;
        const campo = n => card?.querySelector(`[data-int-campo="${n}"]`);
        if (acao === "copiar") return copiar(b.dataset.alvo);
        if (acao === "mostrar") { document.getElementById(b.dataset.alvo)?.classList.toggle("borrado"); return; }
        if (acao === "doc") { abertaDoc = !abertaDoc; desenhar(); return; }
        if (acao === "fecharChave") { chaveNova = null; desenhar(); return; }
        if (acao === "criar") {
            const nome = document.getElementById("intNome").value.trim();
            if (!nome) { ui.aviso("Dê um nome à integração.", "aviso"); return; }
            const { data, error } = await Nuvem.cliente().rpc("criar_integracao", { p_empresa: empresaId(), p_nome: nome,
                p_webhook_url: document.getElementById("intWebhook").value.trim() || null, p_todos: document.getElementById("intTodos").checked });
            if (error) { ui.aviso(Nuvem.traduzirErro(error), "erro"); return; }
            chaveNova = { nome, chave: data.chave, segredo: data.segredo };
            await carregar();
            return;
        }
        if (acao === "salvar") {
            const { error } = await Nuvem.cliente().rpc("alterar_integracao", { p_id: id, p_nome: campo("nome").value.trim(), p_webhook_url: campo("webhook").value.trim() || null,
                p_todos: campo("todos").checked, p_ativo: campo("ativo").checked });
            ui.aviso(error ? Nuvem.traduzirErro(error) : "Integração salva.", error ? "erro" : "sucesso");
            await carregar();
            return;
        }
        if (acao === "chave") {
            if (!await ui.confirmar({ titulo: "Gerar chave nova?", texto: "A chave atual para de funcionar na hora. O MES precisa receber a nova.", confirmar: "Gerar chave nova", perigo: true })) return;
            const { data, error } = await Nuvem.cliente().rpc("nova_chave_integracao", { p_id: id });
            if (error) { ui.aviso(Nuvem.traduzirErro(error), "erro"); return; }
            chaveNova = { nome: campo("nome").value, chave: data };
            await carregar();
            return;
        }
        if (acao === "apagar") {
            if (!await ui.confirmar({ titulo: "Apagar a integração?", texto: "O MES deixa de entrar e de receber avisos. Os pedidos que ele fez continuam no histórico.", confirmar: "Apagar", perigo: true })) return;
            const { error } = await Nuvem.cliente().rpc("apagar_integracao", { p_id: id });
            ui.aviso(error ? Nuvem.traduzirErro(error) : "Integração apagada.", error ? "erro" : "sucesso");
            await carregar();
        }
    });
    function abrir() { desenhar(); carregar(); }
    return { abrir, desenhar, carregar };
})();


/* ---------------- partida ---------------- */
(function () {
    "use strict";
    function iniciar() {
        try { Conexao.iniciar(); } catch (e) { console.error(e); }
        try { Atividade.iniciar(); } catch (e) { console.error(e); }
        try { Alarmes.iniciar(); } catch (e) { console.error(e); }
    }
    if (window.Nuvem && Nuvem.pronto) Nuvem.pronto.then(iniciar); else iniciar();
})();
