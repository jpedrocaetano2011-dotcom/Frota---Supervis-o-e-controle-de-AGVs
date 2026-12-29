/* ============================================================
   DESPACHO — pedidos de missão, o despachante e a tela Despacho
   ============================================================
   Pedido = "preciso da missão X" (de um posto, do Despacho ou do
   "+ Fila" do cartão do AGV), com ou sem AGV fixo.

   Onde ficam os pedidos:
     local/demo  localStorage (pedidosFrota); abas do mesmo navegador
                 se enxergam pelo evento "storage".
     nuvem       tabela pedidos (Supabase), mudanças só pelas funções
                 do banco; tempo real + leitura a cada poucos segundos.

   O despachante roda numa aba só por empresa (a "líder"): qualquer
   aba que pode despachar (admin, operador ou o tablet do posto) e
   enxerga os AGVs tenta assumir; a liderança vence em 10 s se não
   for renovada. A líder decide (despachante.js), grava no banco e
   manda a missão para a fila do AGV (adicionarNaFilaDoAGV). Depois
   acompanha o pedido pelo que o AGV publica (status e eventos).
*/
const Despacho = (function () {
    "use strict";

    const SESSAO = "aba-" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    const CHAVE_LOCAL = "pedidosFrota";
    const CHAVE_LIDER = "despachoLider";
    // 0.40: "preparando" = esperando o almoxarifado marcar pronto (o despachante não pega)
    const ESTADOS_ATIVOS = ["preparando", "pendente", "atribuido", "em_execucao"];
    const MISSAO_AUTOMATICA = /^(?:SAIDA|CASA|IDA)-/;
    const NOMES_ESTADO = {
        preparando: ["No almoxarifado", "ambar"], pendente: ["Na fila", "cinza"], atribuido: ["A caminho", "azul"], em_execucao: ["Em execução", "azul"],
        concluido: ["Concluído", "verde"], cancelado: ["Cancelado", "cinza"], falhou: ["Falhou", "vermelho"]
    };

    let lista = [];
    let espera = {};                  // pedidoId -> por que ainda não saiu
    let situacaoAgvs = {};
    const lider = { eu: false, nome: "", verificado: 0 };
    let ultimaLeitura = 0, tempoRealOk = false, rodando = false, timerAcordar = null;
    const bloqueioAgv = {};           // agvId -> até quando não recebe (envio falhou)
    const ouvintes = new Set();
    const vistos = new Set();         // eventos já tratados (agv|evento|missão|instante)

    const usarNuvem = () => Boolean(window.Nuvem && Nuvem.emNuvem());
    const podeNivel = nivel => !window.Nuvem || Nuvem.pode(nivel);
    const esc = t => (typeof escaparHtml === "function" ? escaparHtml(t) : String(t ?? ""));
    const agora = () => Date.now();

    function nomeDestaAba() {
        if (window.E4M_SERVICO) return "Servidor de despacho";   // despacho-servidor/servico.js
        if (usarNuvem()) {
            const p = Nuvem.perfil();
            return (p?.nome || p?.email || "aba") + (Nuvem.papel() === "posto" ? " (tablet)" : "");
        }
        return "este navegador";
    }

    /* ========================================================
       PEDIDOS: formato e armazenamento
       ======================================================== */

    const ms = v => (v ? (typeof v === "number" ? v : Date.parse(v)) : null);
    function doBanco(x) {
        return {
            id: Number(x.id), missao: x.missao, posto: x.posto || null, agvFixo: x.agv_fixo || null,
            prioridade: Number(x.prioridade ?? 1), urgente: Boolean(x.urgente), urgentePor: x.urgente_por || null, urgenteEm: ms(x.urgente_em),
            estado: x.estado, agv: x.agv || null, motivo: x.motivo || "", eta: x.eta_s ?? null,
            vinculo: x.vinculo != null ? Number(x.vinculo) : null, criadoPor: x.criado_por_nome || "",
            criadoEm: ms(x.criado_em), atribuidoEm: ms(x.atribuido_em), iniciadoEm: ms(x.iniciado_em),
            concluidoEm: ms(x.concluido_em),
            // 0.15: pedido criado pela programação, quando devia sair e quando o material acaba
            origem: x.origem || "manual", devidoEm: ms(x.devido_em), acabaEm: ms(x.acaba_em), adiantado: Boolean(x.adiantado),
            // 0.26: o que vai no Atta e o número no MES/ERP
            referencia: x.referencia || "", carga: x.carga || "", externoId: x.externo_id || null,
            // 0.40: preparo no almoxarifado (falta material, adiado) e linha parada
            prontoEm: ms(x.pronto_em), falta: x.falta || "", faltaEm: ms(x.falta_em), adiadoAte: ms(x.adiado_ate),
            parada: Boolean(x.parada), paradaEm: ms(x.parada_em), paradaFim: ms(x.parada_fim), paradaPor: x.parada_por_nome || "",
            ordemFrota: Boolean(x.ordem_frota),
            // 0.41: segurado na fila até adiadoAte (pedido pendente)
            seguradoMotivo: x.segurado_motivo || "", seguradoPor: x.segurado_por_nome || ""
        };
    }

    function lerLocal() {
        try {
            const d = JSON.parse(localStorage.getItem(CHAVE_LOCAL));
            if (d && Array.isArray(d.lista)) return d;
        } catch (e) { /* ignora */ }
        return { seq: 0, lista: [] };
    }
    function gravarLocal(d) {
        const ativos = d.lista.filter(p => ESTADOS_ATIVOS.includes(p.estado));
        const finais = d.lista.filter(p => !ESTADOS_ATIVOS.includes(p.estado)).sort((a, b) => b.id - a.id).slice(0, 200);
        d.lista = ativos.concat(finais).sort((a, b) => a.id - b.id);
        try { localStorage.setItem(CHAVE_LOCAL, JSON.stringify(d)); } catch (e) { /* sem espaço */ }
        lista = d.lista.slice();
        avisar();
    }
    // Muda um pedido local respeitando as mesmas transições do banco
    function mudarLocal(id, mudar) {
        const d = lerLocal();
        const p = d.lista.find(x => x.id === Number(id));
        if (!p) return { ok: false, erro: "Pedido não encontrado." };
        const r = mudar(p, d);
        if (r && r.ok === false) return r;
        gravarLocal(d);
        return Object.assign({ ok: true }, r || {});
    }

    async function recarregar() {
        ultimaLeitura = agora();
        if (!usarNuvem()) {
            lista = lerLocal().lista.slice();
            avisar();
            return;
        }
        const cliente = Nuvem.cliente(), empresa = Nuvem.empresa();
        const desde = new Date(agora() - 12 * 3600 * 1000).toISOString();
        const [ativos, recentes] = await Promise.all([
            cliente.from("pedidos").select("*").eq("empresa_id", empresa.id).in("estado", ESTADOS_ATIVOS).order("id"),
            cliente.from("pedidos").select("*").eq("empresa_id", empresa.id).not("estado", "in", `(${ESTADOS_ATIVOS.join(",")})`)
                .gte("criado_em", desde).order("id", { ascending: false }).limit(150)
        ]);
        if (ativos.error || recentes.error) return;
        lista = ativos.data.concat(recentes.data).map(doBanco).sort((a, b) => a.id - b.id);
        avisar();
    }

    function iniciarTempoReal() {
        if (!usarNuvem()) {
            addEventListener("storage", e => {
                if (e.key === CHAVE_LOCAL) { lista = lerLocal().lista.slice(); avisar(); acordar(); }
            });
            return;
        }
        try {
            const empresa = Nuvem.empresa();
            Nuvem.cliente().channel(`pedidos-${empresa.id}`)
                .on("postgres_changes", { event: "*", schema: "public", table: "pedidos", filter: `empresa_id=eq.${empresa.id}` }, ev => {
                    const novo = ev.new && ev.new.id ? doBanco(ev.new) : null;
                    if (novo) {
                        const i = lista.findIndex(p => p.id === novo.id);
                        if (i >= 0) lista[i] = novo; else lista.push(novo);
                        avisar();
                        acordar();
                    }
                })
                .subscribe(status => { tempoRealOk = status === "SUBSCRIBED"; });
        } catch (e) {
            tempoRealOk = false;
        }
    }

    function avisar() {
        ouvintes.forEach(f => { try { f(); } catch (e) { console.error(e); } });
    }

    const erroDe = e => (window.Nuvem ? Nuvem.traduzirErro(e) : (e?.message || String(e)));

    /* ========================================================
       AÇÕES (qualquer aba)
       ======================================================== */

    function missaoPorId(id) {
        return (typeof obterMissaoPorId === "function" ? obterMissaoPorId(id) : null);
    }
    function postosAtuais() {
        if (window.Nuvem) return Nuvem.postos();
        try { return JSON.parse(localStorage.getItem("postosFrota") || "[]"); } catch (e) { return []; }
    }
    function pinLocal() {
        try { return localStorage.getItem("pinLiderLocal") || "1234"; } catch (e) { return "1234"; }
    }

    /* ---------------- 0.26: pedidos guardados sem internet (tablet do posto) ----------------
       Sem internet, o pedido do tablet fica guardado aqui com uma chave; quando a
       conexão volta, sai com a mesma chave (o banco devolve o mesmo pedido se ele
       já tinha entrado) e com a HORA DO APERTO (0.41: o tempo de linha parada e a
       espera contam de quando a pessoa apertou, não de quando a rede voltou).
       0.41: também a linha parada, o pedido urgente e a reposição (normal ou
       urgente). O PIN digitado NÃO é gravado no aparelho: fica só na memória desta
       aba até sair (a nuvem confere quando a conexão volta). Se o tablet for
       reiniciado antes, o guardado pede o PIN de novo. Pedido normal guardado há
       mais de 1 h é descartado, com aviso; linha parada e urgente, depois de 4 h. */
    const CHAVE_GUARDADOS = "pedidosSemInternet";
    const CHAVE_RECUSADOS = "guardadosRecusados";
    const VALIDADE_GUARDADO = 60 * 60000;
    const VALIDADE_PARADA = 4 * 60 * 60000;
    const TIPOS_GUARDADO = { pedido: "pedido", linha_parada: "linha parada", reposicao: "reposição", linha_parada_rep: "linha parada" };
    const pinsGuardados = new Map();     // idem -> PIN (só na memória)
    let reenviando = false;
    const novaChave = () => "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
    const semInternet = () => typeof Conexao !== "undefined" && !Conexao.online();
    const erroDeRede = e => /Failed to fetch|NetworkError|Load failed|Sem conexão|network|fetch/i.test(String(e?.message || e || ""));
    const horaCurta = ms => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const PIN_VALIDO = /^[0-9]{4,8}$/;
    function guardados() {
        try { const l = JSON.parse(localStorage.getItem(CHAVE_GUARDADOS) || "[]"); return Array.isArray(l) ? l.map(g => Object.assign({ tipo: "pedido" }, g)) : []; } catch (e) { return []; }
    }
    function gravarGuardados(l) {
        try { localStorage.setItem(CHAVE_GUARDADOS, JSON.stringify(l)); } catch (e) { /* sem espaço */ }
        avisar();
    }
    // dados: { tipo, idem, missao, posto, agvFixo, repetir, vinculoIdem, criadoPor, referencia, carga, fluxo, bandejas, itens, urgente, pin, rotulo }
    function guardar(dados) {
        const l = guardados();
        const tipo = TIPOS_GUARDADO[dados.tipo] ? dados.tipo : "pedido";
        const g = { tipo, idem: dados.idem || novaChave(), em: agora(), missao: dados.missao || "", posto: dados.posto || null, agvFixo: dados.agvFixo || null,
                    repetir: Boolean(dados.repetir), vinculoIdem: dados.vinculoIdem || null, criadoPor: dados.criadoPor || "",
                    referencia: dados.referencia || "", carga: dados.carga || "", fluxo: dados.fluxo || "",
                    bandejas: Math.max(1, Math.min(4, Number(dados.bandejas) || 1)), itens: Array.isArray(dados.itens) ? dados.itens.slice(0, 40) : [],
                    urgente: Boolean(dados.urgente || dados.pin != null || tipo === "linha_parada" || tipo === "linha_parada_rep"),
                    comPin: dados.pin != null, rotulo: String(dados.rotulo || "").slice(0, 60) };
        if (dados.pin != null) pinsGuardados.set(g.idem, String(dados.pin));
        l.push(g);
        gravarGuardados(l);
        return g;
    }
    // o guardado com PIN cujo PIN se perdeu (o tablet foi reiniciado): espera a pessoa digitar de novo
    const esperaPin = g => Boolean(g.comPin && !pinsGuardados.has(g.idem));
    function darPinGuardado(idem, pin) {
        if (!PIN_VALIDO.test(String(pin || ""))) return { ok: false, erro: "O PIN tem de 4 a 8 números." };
        pinsGuardados.set(idem, String(pin));
        avisar();
        reenviarGuardados();
        return { ok: true };
    }
    function descartarGuardado(idem) {
        pinsGuardados.delete(idem);
        gravarGuardados(guardados().filter(x => x.idem !== idem));
    }
    // o que não entrou quando a conexão voltou (o tablet mostra até a pessoa ver)
    function recusados() {
        try { const l = JSON.parse(localStorage.getItem(CHAVE_RECUSADOS) || "[]"); return Array.isArray(l) ? l : []; } catch (e) { return []; }
    }
    function gravarRecusado(g, erro) {
        const l = recusados().concat([{ idem: g.idem, tipo: g.tipo, posto: g.posto, rotulo: g.rotulo || nomeMissao(g.missao), em: g.em, erro: String(erro || "").slice(0, 200) }]).slice(-10);
        try { localStorage.setItem(CHAVE_RECUSADOS, JSON.stringify(l)); } catch (e) { /* sem espaço */ }
    }
    function verRecusado(idem) {
        try { localStorage.setItem(CHAVE_RECUSADOS, JSON.stringify(recusados().filter(x => x.idem !== idem))); } catch (e) { /* sem espaço */ }
        avisar();
    }
    function nomeGuardado(g) {
        const nome = g.rotulo || (g.missao ? nomeMissao(g.missao) : g.fluxo || "");
        if (g.tipo === "linha_parada" || g.tipo === "linha_parada_rep") return `Linha parada${nome ? ` (${nome})` : ""}`;
        if (g.tipo === "reposicao") return `${g.urgente ? "Reposição urgente" : "Reposição"}${nome ? ` (${nome})` : ""}`;
        return `${nome || "Pedido"}${g.urgente ? " (urgente)" : ""}`;
    }
    async function enviarGuardado(g, feitos) {
        const base = { p_empresa: Nuvem.empresa().id, p_idem: g.idem, p_em: new Date(g.em).toISOString() };
        const pin = g.comPin ? pinsGuardados.get(g.idem) : null;
        if (g.tipo === "linha_parada") return Nuvem.cliente().rpc("marcar_linha_parada", Object.assign(base, { p_posto: g.posto, p_missao: g.missao, p_pin: pin }));
        if (g.tipo === "linha_parada_rep") return Nuvem.cliente().rpc("reposicao_linha_parada", Object.assign(base, { p_posto: g.posto, p_fluxo: g.fluxo || "", p_pin: pin }));
        if (g.tipo === "reposicao") return Nuvem.cliente().rpc("pedir_reposicao", Object.assign(base, { p_posto: g.posto, p_bandejas: g.bandejas || 1, p_itens: g.itens || [],
            p_origem: "tablet", p_fluxo: g.fluxo || "", p_urgente: Boolean(g.urgente), p_pin: pin }));
        return Nuvem.cliente().rpc("criar_pedido", Object.assign(base, {
            p_missao: g.missao, p_posto: g.posto, p_agv: g.agvFixo,
            p_vinculo: g.vinculoIdem ? (feitos[g.vinculoIdem] ?? null) : null, p_repetir: g.repetir, p_pin: pin,
            p_referencia: g.referencia || null, p_carga: g.carga || null }));
    }
    async function reenviarGuardados() {
        if (reenviando || !usarNuvem() || semInternet()) return;
        let l = guardados();
        if (!l.length) return;
        reenviando = true;
        const feitos = {};          // idem -> id do pedido (para o "na mesma viagem")
        let enviados = 0, reposicoes = 0;
        try {
            // velhos demais: descarta
            const velhos = l.filter(g => agora() - g.em > (g.urgente ? VALIDADE_PARADA : VALIDADE_GUARDADO));
            if (velhos.length) {
                velhos.forEach(g => pinsGuardados.delete(g.idem));
                l = l.filter(g => !velhos.includes(g));
                gravarGuardados(l);
                if (typeof ui !== "undefined") ui.aviso(`${velhos.length} pedido${velhos.length > 1 ? "s" : ""} guardado${velhos.length > 1 ? "s" : ""} sem internet ${velhos.length > 1 ? "ficaram" : "ficou"} velho${velhos.length > 1 ? "s" : ""} demais e ${velhos.length > 1 ? "foram descartados" : "foi descartado"} (${velhos.map(nomeGuardado).join(", ")}). Peça de novo se ainda precisar.`, "aviso");
            }
            for (const g of guardados()) {
                if (esperaPin(g)) continue;              // o tablet mostra "Digitar o PIN de novo"
                let resposta;
                // (o rpc do supabase-js é "thenable", sem .catch)
                try { resposta = await enviarGuardado(g, feitos); } catch (e) { resposta = { error: e }; }
                const { data, error } = resposta;
                if (error && erroDeRede(error)) break;            // caiu de novo: tenta depois
                pinsGuardados.delete(g.idem);
                gravarGuardados(guardados().filter(x => x.idem !== g.idem));
                const nome = nomeGuardado(g);
                if (error) {
                    const repetido = error.hint === "repetido" || /igual aguardando/.test(error.message || "");
                    if (!repetido) gravarRecusado(g, erroDe(error));
                    if (typeof ui !== "undefined") ui.aviso(repetido ? `${nome}: já tinha um pedido igual na fila; o guardado não foi repetido.` : `${nome}, guardado às ${horaCurta(g.em)}, não entrou: ${erroDe(error)}`, repetido ? "aviso" : "erro");
                    continue;
                }
                if (data?.erro) {
                    // já marcada por outro tablet ou pelo líder, ou o material chegou antes: não é falha
                    const informativo = data.ja_marcada || data.chegou_depois;
                    if (!informativo) gravarRecusado(g, data.erro);
                    if (typeof ui !== "undefined") ui.aviso(`${nome}, guardado às ${horaCurta(g.em)}: ${data.erro}`, informativo ? "aviso" : "erro");
                    continue;
                }
                if (g.tipo === "reposicao" || g.tipo === "linha_parada_rep") { reposicoes++; enviados++; continue; }
                const novo = data && data.id ? doBanco(data) : null;
                if (novo) { feitos[g.idem] = novo.id; if (!lista.some(p => p.id === novo.id)) lista.push(novo); }
                if (g.tipo === "linha_parada" && typeof ui !== "undefined") ui.aviso(`Linha parada guardada às ${horaCurta(g.em)} entrou: o tempo conta desde ${horaCurta(g.em)}.`, "sucesso");
                enviados++;
            }
        } finally {
            reenviando = false;
            if (reposicoes && typeof Almox !== "undefined" && Almox.carregar) Almox.carregar(true);
            if (enviados) { avisar(); acordar(); if (typeof ui !== "undefined") ui.aviso(`${enviados} pedido${enviados > 1 ? "s" : ""} guardado${enviados > 1 ? "s" : ""} ${enviados > 1 ? "entraram" : "entrou"}.`, "sucesso"); }
        }
    }

    // { missao, posto, agvFixo, vinculo, repetir, pin, carga, referencia, guardarSemInternet, vinculoIdem }
    //   -> { ok, pedido, erro, repetido, guardado }
    async function criar(dados) {
        const missao = String(dados.missao || "");
        const posto = dados.posto || null;
        const agvFixo = dados.agvFixo || null;
        const carga = String(dados.carga || "").trim().slice(0, 120);
        const referencia = String(dados.referencia || "").trim().slice(0, 60);
        if (!podeNivel("pedir")) return { ok: false, erro: "Seu perfil não permite pedir missões." };
        // 0.40: limite de urgentes por posto no turno (conferido aqui e, na nuvem, de novo no banco)
        if (dados.pin != null && posto) { const lim = passouLimiteUrgente(postosAtuais().find(x => x.id === posto)); if (lim) return { ok: false, erro: lim }; }
        try {
            if (usarNuvem()) {
                const idem = dados.idem || novaChave();
                // 0.41: o urgente com PIN também fica guardado (a nuvem confere o PIN quando a conexão voltar)
                const podeGuardar = Boolean(dados.guardarSemInternet) && (dados.pin == null || PIN_VALIDO.test(String(dados.pin)));
                const msgGuardado = dados.pin != null
                    ? `Sem internet: o pedido urgente ficou guardado às ${horaCurta(agora())} e sai quando a conexão voltar (a nuvem confere o PIN). Se for urgente mesmo, chame o almoxarifado por rádio.`
                    : "Sem internet: o pedido ficou guardado neste tablet e sai quando a conexão voltar.";
                if (semInternet()) {
                    if (podeGuardar) return { ok: false, guardado: true, chave: guardar(Object.assign({}, dados, { tipo: "pedido", idem, carga, referencia })).idem, erro: msgGuardado };
                    return { ok: false, erro: dados.pin != null && !PIN_VALIDO.test(String(dados.pin)) ? "O PIN tem de 4 a 8 números." : "Sem internet agora. Tente de novo quando a conexão voltar." };
                }
                let r;
                try {
                    r = await Nuvem.cliente().rpc("criar_pedido", {
                        p_empresa: Nuvem.empresa().id, p_missao: missao, p_posto: posto, p_agv: agvFixo,
                        p_vinculo: dados.vinculo ?? null, p_repetir: Boolean(dados.repetir), p_pin: dados.pin ?? null,
                        p_referencia: referencia || null, p_carga: carga || null, p_idem: idem
                    });
                } catch (e) { r = { error: e }; }
                const { data, error } = r;
                if (error && erroDeRede(error)) {
                    if (typeof Conexao !== "undefined") Conexao.checar();
                    if (podeGuardar) return { ok: false, guardado: true, chave: guardar(Object.assign({}, dados, { tipo: "pedido", idem, carga, referencia })).idem, erro: msgGuardado };
                }
                if (error) return { ok: false, erro: erroDe(error), repetido: error.hint === "repetido" || /igual aguardando/.test(error.message || "") };
                if (data?.erro) return { ok: false, erro: data.erro };
                const novo = doBanco(data);
                if (!lista.some(p => p.id === novo.id)) lista.push(novo);
                avisar();
                acordar();
                return { ok: true, pedido: novo };
            }
            const m = missaoPorId(missao);
            if (!m) return { ok: false, erro: `A missão ${missao} não existe.` };
            const p = posto ? postosAtuais().find(x => x.id === posto) : null;
            if (posto && !p) return { ok: false, erro: `O posto ${posto} não existe.` };
            if (dados.pin != null) {
                if (p && !p.permiteUrgente) return { ok: false, erro: "Este posto não aceita pedido urgente." };
                if (String(dados.pin) !== pinLocal()) return { ok: false, erro: "PIN não confere." };
            }
            const d = lerLocal();
            if (!dados.repetir) {
                const igual = d.lista.find(x => x.missao === missao && (x.posto || null) === posto && (x.agvFixo || null) === agvFixo && ["pendente", "atribuido"].includes(x.estado));
                if (igual) return { ok: false, erro: `Já existe um pedido igual aguardando (#${igual.id}).`, repetido: true };
            }
            const urgente = dados.pin != null;
            if (urgente) { const lim = passouLimiteUrgente(p); if (lim) return { ok: false, erro: lim }; }
            const novo = {
                id: ++d.seq, missao, posto, agvFixo, prioridade: urgente ? 3 : Math.max(0, Math.min(3, Number(m.prioridade ?? 1))),
                urgente, urgentePor: urgente ? "líder (PIN)" : null, urgenteEm: urgente ? agora() : null, estado: "pendente", agv: null, motivo: "", eta: null,
                vinculo: dados.vinculo ?? null, criadoPor: dados.criadoPor || (posto ? `Posto ${posto}` : "Despacho"),
                criadoEm: agora(), atribuidoEm: null, iniciadoEm: null, concluidoEm: null, origem: "manual", devidoEm: null, acabaEm: null, adiantado: false,
                carga, referencia, externoId: null
            };
            // pedido à mão num botão programado: adiantou o automático
            if (posto && typeof Programacao !== "undefined" && Programacao.aoPedidoManual(posto, missao, novo.id)) novo.adiantado = true;
            d.lista.push(novo);
            gravarLocal(d);
            acordar();
            return { ok: true, pedido: novo };
        } catch (e) {
            return { ok: false, erro: erroDe(e) };
        }
    }

    // Pedido da programação (só a aba que despacha). { posto, missao, devidoEm, acabaEm }
    async function criarProgramado(dados) {
        if (!lider.eu) return { ok: false, erro: "só a aba que despacha cria os pedidos programados" };
        try {
            if (usarNuvem()) {
                const { data, error } = await Nuvem.cliente().rpc("criar_pedido_programado", {
                    p_empresa: Nuvem.empresa().id, p_sessao: SESSAO, p_posto: dados.posto, p_missao: dados.missao,
                    p_devido: dados.devidoEm ? new Date(dados.devidoEm).toISOString() : null, p_acaba: dados.acabaEm ? new Date(dados.acabaEm).toISOString() : null,
                    // 0.38: troca alternada: a programação "TROCA" pede a missão do carrinho da vez
                    p_missao_pedido: dados.missaoPedido || null, p_proximo: dados.proximo || null
                });
                if (error) return { ok: false, erro: erroDe(error) };
                if (data?.pulou) return { ok: false, pulou: true };
                if (!data?.criado) return { ok: false, erro: data?.motivo || "não criado" };
                const novo = doBanco(data.pedido);
                if (!lista.some(p => p.id === novo.id)) lista.push(novo);
                avisar();
                acordar();
                return { ok: true, pedido: novo };
            }
            const idMissao = dados.missaoPedido || dados.missao;
            const m = missaoPorId(idMissao);
            if (!m) return { ok: false, erro: `A missão ${idMissao} não existe.` };
            const d = lerLocal();
            const mesmas = dados.mesmas || [idMissao];
            if (d.lista.some(x => mesmas.includes(x.missao) && x.posto === dados.posto && ESTADOS_ATIVOS.includes(x.estado))) return { ok: false, erro: "já tem pedido em aberto" };
            const novo = {
                id: ++d.seq, missao: idMissao, posto: dados.posto, agvFixo: null, prioridade: Math.max(0, Math.min(2, Number(m.prioridade ?? 1))),
                urgente: false, urgentePor: null, estado: "pendente", agv: null, motivo: "", eta: null, vinculo: null,
                criadoPor: `Programação do posto ${dados.posto}`, criadoEm: agora(), atribuidoEm: null, iniciadoEm: null, concluidoEm: null,
                origem: "programado", devidoEm: dados.devidoEm || null, acabaEm: dados.acabaEm || null, adiantado: false
            };
            d.lista.push(novo);
            gravarLocal(d);
            acordar();
            return { ok: true, pedido: novo };
        } catch (e) {
            return { ok: false, erro: erroDe(e) };
        }
    }

    async function chamar(rpc, args, local) {
        try {
            if (usarNuvem()) {
                const { data, error } = await Nuvem.cliente().rpc(rpc, args);
                if (error) return { ok: false, erro: erroDe(error) };
                if (typeof data === "string" && data !== "ok") return { ok: false, erro: data };
                await recarregar();
                acordar();
                return { ok: true };
            }
            const r = local();
            acordar();
            return r;
        } catch (e) {
            return { ok: false, erro: erroDe(e) };
        }
    }

    // 0.40: limite de urgentes por posto em cada turno (Regras › Operação; o posto pode ter o seu)
    function passouLimiteUrgente(posto) {
        if (!posto || typeof Configuracao === "undefined") return null;
        const limite = Configuracao.valor("urgentesPorTurno", posto);
        if (!limite) return null;
        const n = typeof Almox !== "undefined" && Almox.urgentesNoTurno ? Almox.urgentesNoTurno(posto.id) : lista.filter(p => p.posto === posto.id && p.urgente && !p.parada && p.estado !== "cancelado").length;
        return n >= limite ? `Limite de ${limite} pedido${limite > 1 ? "s" : ""} urgente${limite > 1 ? "s" : ""} por turno neste posto. Fale com o líder (linha parada não conta).` : null;
    }
    function tornarUrgente(id, pin) {
        const p0 = lista.find(x => x.id === id);
        const lim0 = p0 && p0.posto && !p0.urgente ? passouLimiteUrgente(postosAtuais().find(x => x.id === p0.posto)) : null;
        if (lim0) return Promise.resolve({ ok: false, erro: lim0 });
        return chamar("tornar_urgente", { p_pedido: id, p_pin: pin ?? null }, () => mudarLocal(id, p => {
            const posto = p.posto ? postosAtuais().find(x => x.id === p.posto) : null;
            if (pin != null) {
                if (posto && !posto.permiteUrgente) return { ok: false, erro: "Este posto não aceita pedido urgente." };
                if (String(pin) !== pinLocal()) return { ok: false, erro: "PIN não confere." };
            }
            if (!["pendente", "preparando"].includes(p.estado)) return { ok: false, erro: `O pedido já saiu para o AGV ${p.agv || ""}.` };
            const lim = passouLimiteUrgente(posto);
            if (lim) return { ok: false, erro: lim };
            Object.assign(p, { prioridade: 3, urgente: true, urgentePor: pin != null ? "líder (PIN)" : "Despacho", urgenteEm: agora() });
        }));
    }

    function alterarPrioridade(id, prioridade) {
        // 0.41: o limite de urgentes vale também aqui (o banco confere de novo)
        const p0 = lista.find(x => x.id === id);
        if (prioridade === 3 && p0 && p0.posto && !p0.urgente) {
            const lim0 = passouLimiteUrgente(postosAtuais().find(x => x.id === p0.posto));
            if (lim0) return Promise.resolve({ ok: false, erro: lim0 });
        }
        return chamar("alterar_prioridade", { p_pedido: id, p_prioridade: prioridade }, () => mudarLocal(id, p => {
            if (p.estado !== "pendente") return { ok: false, erro: `O pedido já saiu para o AGV ${p.agv || ""}.` };
            if (p.parada && !p.paradaFim) return { ok: false, erro: "Este pedido é de linha parada: a prioridade só volta quando o material chegar." };
            Object.assign(p, { prioridade, urgente: prioridade === 3, urgenteEm: prioridade === 3 ? (p.urgenteEm || agora()) : null });
        }));
    }

    function liberar(id) {
        return chamar("liberar_pedido", { p_pedido: id }, () => mudarLocal(id, p => {
            if (p.estado !== "pendente") return { ok: false, erro: `O pedido já saiu para o AGV ${p.agv || ""}.` };
            p.motivo = `liberado para automático (era do AGV ${p.agvFixo})`;
            p.agvFixo = null;
        }));
    }

    // 0.41: segurar na fila até uma hora (0 = soltar)
    function segurar(id, minutos, motivo = "") {
        const m = Math.max(0, Math.min(720, Math.round(Number(minutos) || 0)));
        return chamar("segurar_pedido", { p_pedido: id, p_minutos: m, p_motivo: String(motivo || "").slice(0, 120) }, () => mudarLocal(id, p => {
            if (p.estado !== "pendente") return { ok: false, erro: "Só um pedido que ainda está na fila." };
            if (m && p.parada && !p.paradaFim) return { ok: false, erro: "Pedido de linha parada não se segura." };
            Object.assign(p, { adiadoAte: m ? agora() + m * 60000 : null, seguradoMotivo: m ? String(motivo || "").slice(0, 120) : "", seguradoPor: m ? nomeDestaAba() : "" });
        }));
    }
    // 0.41: passar o pedido para outro Atta (agvId vazio = automático), com o motivo.
    // Prometido a um Atta e ainda na fila dele: tira de lá primeiro (como no cancelar).
    async function trocarAtta(id, agvId, motivo = "") {
        const p = lista.find(x => x.id === Number(id));
        if (!p) return { ok: false, erro: "Pedido não encontrado." };
        if (!["pendente", "atribuido"].includes(p.estado)) return { ok: false, erro: "O pedido já começou: não dá mais para trocar o Atta." };
        if (p.ordemFrota) return { ok: false, erro: "Ordem de frota é de um Atta só: cancele e dê outra." };
        if (agvId && agvId === p.agv) return { ok: false, erro: `O pedido já está com o ${agvId}.` };
        if (p.estado === "atribuido") {
            const agv = agvs[p.agv];
            const indice = indiceNaFila(p);
            if (agv && indice < 0 && agvTemMissao(agv, p.missao)) return { ok: false, erro: `O AGV ${p.agv} já carregou a missão: não dá mais para trocar.` };
            if (agv && indice >= 0 && typeof removerDaFilaDoAGV === "function") removerDaFilaDoAGV(agv, indice, { avisarDespacho: false });
        }
        const r = await chamar("trocar_atta_pedido", { p_pedido: p.id, p_agv: agvId || null, p_motivo: String(motivo || "").slice(0, 120) }, () => mudarLocal(p.id, x => {
            const texto = `${agvId ? `passado para o ${agvId}` : "liberado para automático"}${x.agv ? ` (era do ${x.agv})` : x.agvFixo ? ` (era só do ${x.agvFixo})` : ""}${motivo ? `: ${motivo}` : ""}`;
            Object.assign(x, { agvFixo: agvId || null, estado: "pendente", agv: null, atribuidoEm: null, eta: null, motivo: texto.slice(0, 200) });
        }));
        // na nuvem o banco já registra (acoes); sem nuvem, o registro do site
        if (r.ok && !usarNuvem() && typeof registrarAcaoSite === "function") registrarAcaoSite(agvId || p.agv || "", "missao", "PEDIDO_TROCOU_ATTA", `Pedido #${p.id}: ${agvId ? `para o ${agvId}` : "automático"}${motivo ? ` (${motivo})` : ""}`);
        return r;
    }

    // Cancela. Se já está na fila do AGV, tira de lá (só se ainda não carregou).
    async function cancelar(id) {
        const p = lista.find(x => x.id === Number(id));
        if (!p) return { ok: false, erro: "Pedido não encontrado." };
        if (p.estado === "atribuido") {
            const agv = agvs[p.agv];
            const indice = indiceNaFila(p);
            if (agv && indice < 0 && agvTemMissao(agv, p.missao)) {
                return { ok: false, erro: `O AGV ${p.agv} já carregou a missão: cancele a missão no AGV (Visão geral).` };
            }
            if (agv && indice >= 0 && typeof removerDaFilaDoAGV === "function") removerDaFilaDoAGV(agv, indice, { avisarDespacho: false });
        }
        return chamar("cancelar_pedido", { p_pedido: id }, () => mudarLocal(id, x => {
            if (!["preparando", "pendente", "atribuido"].includes(x.estado)) return { ok: false, erro: "O pedido já começou; cancele a missão no AGV." };
            Object.assign(x, { estado: "cancelado", concluidoEm: agora(), motivo: "cancelado" });
        }));
    }

    /* ========================================================
       DESPACHANTE (só a aba líder)
       ======================================================== */

    function podeDespachar() {
        if (!podeNivel("despachar")) return false;
        return Object.values(agvs).some(a => typeof canalDisponivel === "function" && canalDisponivel(a));
    }

    async function renovarLideranca() {
        lider.verificado = agora();
        if (!podeDespachar()) {
            if (lider.eu && !usarNuvem()) soltarLideranca();
            lider.eu = false;
            if (!usarNuvem()) {
                try { const d = JSON.parse(localStorage.getItem(CHAVE_LIDER)); lider.nome = d && d.ate > agora() ? d.nome : ""; } catch (e) { lider.nome = ""; }
            }
            return;
        }
        if (usarNuvem()) {
            try {
                const { data, error } = await Nuvem.cliente().rpc("assumir_despacho", { p_empresa: Nuvem.empresa().id, p_sessao: SESSAO, p_nome: nomeDestaAba() });
                if (error) throw error;
                lider.eu = Boolean(data?.lider);
                lider.nome = data?.nome || "";
            } catch (e) {
                lider.eu = false;
            }
            return;
        }
        let d = null;
        try { d = JSON.parse(localStorage.getItem(CHAVE_LIDER)); } catch (e) { /* ignora */ }
        if (!d || d.ate < agora() || d.sessao === SESSAO) {
            d = { sessao: SESSAO, nome: nomeDestaAba(), ate: agora() + 6000 };
            try { localStorage.setItem(CHAVE_LIDER, JSON.stringify(d)); } catch (e) { /* ignora */ }
        }
        lider.eu = d.sessao === SESSAO;
        lider.nome = d.nome;
    }
    function soltarLideranca() {
        try {
            const d = JSON.parse(localStorage.getItem(CHAVE_LIDER));
            if (d && d.sessao === SESSAO) localStorage.removeItem(CHAVE_LIDER);
        } catch (e) { /* ignora */ }
    }
    addEventListener("pagehide", () => { if (!usarNuvem()) soltarLideranca(); });

    async function despacharNoBanco(p, agvId, motivo, eta) {
        if (usarNuvem()) {
            const { data, error } = await Nuvem.cliente().rpc("despachar_pedido", { p_pedido: p.id, p_agv: agvId, p_motivo: motivo, p_eta: eta, p_sessao: SESSAO });
            if (error) { lider.eu = false; return false; }
            if (data) Object.assign(p, { estado: "atribuido", agv: agvId, motivo, eta, atribuidoEm: agora() });
            return Boolean(data);
        }
        return mudarLocal(p.id, x => {
            if (x.estado !== "pendente" || (x.agvFixo && x.agvFixo !== agvId)) return { ok: false };
            Object.assign(x, { estado: "atribuido", agv: agvId, motivo, eta, atribuidoEm: agora() });
        }).ok;
    }

    async function atualizarNoBanco(p, estado, motivo = "") {
        const permitido = (p.estado === "atribuido" && ["em_execucao", "pendente", "falhou", "concluido"].includes(estado)) ||
            (p.estado === "em_execucao" && ["concluido", "falhou"].includes(estado));
        if (!permitido) return false;
        const segue = estado === "concluido" && typeof Fluxos !== "undefined" ? Fluxos.depoisDeConcluir(p, contextoFluxos()) : null;
        const mudar = x => {
            x.estado = estado;
            if (motivo) x.motivo = motivo;
            if (estado === "pendente") { x.agv = null; x.atribuidoEm = null; }
            if (estado === "em_execucao") x.iniciadoEm = agora();
            if (estado === "concluido" || estado === "falhou") x.concluidoEm = agora();
            // 0.40: a linha parada acaba quando o material chega (na troca, no "trazer cheio")
            if (estado === "concluido" && x.parada && !segue && !x.paradaFim) x.paradaFim = agora();
        };
        // 0.40: a troca continua sozinha: levou o vazio, nasce o "trazer cheio" esperando o almoxarifado
        const continuar = ok => {
            if (ok && segue) Promise.resolve(criarPreparo(segue, p)).catch(e => console.error(e));
            if (ok && estado === "concluido") contarCiclos(p);
            return ok;
        };
        // 0.39: a viagem do almoxarifado anda junto (pegou o carrinho, entregou no posto, devolveu)
        const aViagem = ok => { if (ok && daViagem(p) && typeof Almox !== "undefined" && ["em_execucao", "concluido", "falhou"].includes(estado)) Promise.resolve(Almox.aoPedidoDaViagem(Object.assign({}, p, { motivo: motivo || p.motivo }), estado)).catch(() => {}); return ok; };
        if (usarNuvem()) {
            const { data, error } = await Nuvem.cliente().rpc("atualizar_pedido", { p_pedido: p.id, p_estado: estado, p_motivo: motivo, p_sessao: SESSAO });
            if (error) { lider.eu = false; return false; }
            if (data) { mudar(p); avisar(); }
            return continuar(aViagem(Boolean(data)));
        }
        return continuar(aViagem(mudarLocal(p.id, x => {
            const ok = (x.estado === "atribuido" && ["em_execucao", "pendente", "falhou", "concluido"].includes(estado)) ||
                (x.estado === "em_execucao" && ["concluido", "falhou"].includes(estado));
            if (!ok) return { ok: false };
            mudar(x);
        }).ok));
    }

    // 0.40: ciclos (experimental): um pedido concluído conta para o Atta; o "trazer cheio" da troca
    // conta para o carrinho do posto (uma ida e volta). A viagem conta para o carrinho de rota (Almox).
    function contarCiclos(p) {
        if (typeof Configuracao === "undefined" || !p) return;
        if (p.agv && !daViagem(p)) Configuracao.contarCiclo("agv", p.agv);
        const m = typeof Fluxos !== "undefined" ? Fluxos.RE_MISSAO.exec(String(p.missao || "")) : null;
        if (m && m[2][0] === "T" && p.posto) Configuracao.contarCiclo("carrinho", `${p.posto}/C${m[2].slice(1)}`);
    }

    /* ---------------- 0.40: ordens de frota ----------------
       Ir para o berço, estacionar numa espera, ir para um ponto: fora da fila de material,
       para um Atta só, e só depois que ele terminar a missão (ou a viagem inteira) que está fazendo. */
    async function criarOrdemFrota(agvId, ponto) {
        if (!podeNivel("operar")) return { ok: false, erro: "Só operador e administrador dão ordens à frota." };
        const missao = `OF-${ponto}`;
        if (!missaoPorId(missao)) return { ok: false, erro: `O ponto ${ponto} não está na planta publicada.` };
        if (lista.some(p => p.ordemFrota && p.agvFixo === agvId && ["pendente", "atribuido"].includes(p.estado)))
            return { ok: false, erro: `O ${agvId} já tem uma ordem de frota esperando. Cancele a outra no Despacho para dar uma nova.` };
        if (usarNuvem()) {
            const { data, error } = await Nuvem.cliente().rpc("criar_ordem_frota", { p_empresa: Nuvem.empresa().id, p_agv: agvId, p_ponto: ponto });
            if (error) return { ok: false, erro: erroDe(error) };
            if (data?.erro) return { ok: false, erro: data.erro };
            const novo = doBanco(data);
            if (!lista.some(p => p.id === novo.id)) lista.push(novo);
            avisar(); acordar();
            return { ok: true, pedido: novo };
        }
        const d = lerLocal();
        const novo = {
            id: ++d.seq, missao, posto: null, agvFixo: agvId, prioridade: 0, urgente: false, urgentePor: null, estado: "pendente", agv: null, motivo: "", eta: null,
            vinculo: null, criadoPor: "Ordem de frota", criadoEm: agora(), atribuidoEm: null, iniciadoEm: null, concluidoEm: null, origem: "manual",
            devidoEm: null, acabaEm: null, adiantado: false, carga: "", referencia: "", externoId: null,
            prontoEm: null, falta: "", faltaEm: null, adiadoAte: null, parada: false, paradaEm: null, paradaFim: null, paradaPor: "", ordemFrota: true
        };
        d.lista.push(novo);
        gravarLocal(d);
        acordar();
        return { ok: true, pedido: novo };
    }

    /* ---------------- 0.40: preparo no almoxarifado ---------------- */

    // A aba que despacha cria o próximo pedido do fluxo (troca: trazer cheio), esperando "pronto".
    // Herda a urgência e a linha parada do pedido anterior.
    async function criarPreparo(seg, anterior) {
        if (lista.some(x => x.missao === seg.missao && x.posto === seg.posto && ESTADOS_ATIVOS.includes(x.estado))) return { ok: true, ja: true };
        if (usarNuvem()) {
            const { data, error } = await Nuvem.cliente().rpc("criar_pedido_preparo", { p_empresa: Nuvem.empresa().id, p_sessao: SESSAO, p_missao: seg.missao, p_posto: seg.posto, p_vinculo: anterior.id });
            if (error) return { ok: false, erro: erroDe(error) };
            if (data && data.id && !lista.some(p => p.id === Number(data.id))) { lista.push(doBanco(data)); avisar(); }
            return { ok: true };
        }
        const m = missaoPorId(seg.missao);
        if (!m) return { ok: false, erro: `A missão ${seg.missao} não existe.` };
        const d = lerLocal();
        const ant = d.lista.find(x => x.id === anterior.id) || anterior;
        d.lista.push({
            id: ++d.seq, missao: seg.missao, posto: seg.posto, agvFixo: null, prioridade: ant.urgente ? 3 : Math.max(0, Math.min(3, Number(m.prioridade ?? 1))),
            urgente: Boolean(ant.urgente), urgentePor: ant.urgentePor || null, estado: "preparando", agv: null, motivo: "", eta: null,
            vinculo: ant.id, criadoPor: "Troca (automático)", criadoEm: agora(), atribuidoEm: null, iniciadoEm: null, concluidoEm: null,
            origem: "manual", devidoEm: null, acabaEm: null, adiantado: false, carga: "", referencia: "", externoId: null,
            prontoEm: null, falta: "", faltaEm: null, adiadoAte: null,
            parada: Boolean(ant.parada), paradaEm: ant.paradaEm || null, paradaFim: null, paradaPor: ant.paradaPor || "", ordemFrota: false
        });
        gravarLocal(d);
        return { ok: true };
    }

    // O almoxarifado marcou pronto: o pedido entra na fila do despachante
    function marcarPronto(id) {
        return chamar("pedido_pronto", { p_pedido: id }, () => mudarLocal(id, p => {
            if (p.estado !== "preparando") return { ok: false, erro: "Este pedido não está esperando o almoxarifado." };
            Object.assign(p, { estado: "pendente", prontoEm: agora(), falta: "", faltaEm: null, adiadoAte: null });
        }));
    }
    // Falta material: fica parado, o posto vê o aviso (texto vazio tira a falta)
    function marcarFalta(id, texto) {
        const t = String(texto || "").trim().slice(0, 120);
        return chamar("pedido_falta", { p_pedido: id, p_texto: t }, () => mudarLocal(id, p => {
            if (p.estado !== "preparando") return { ok: false, erro: "Este pedido não está esperando o almoxarifado." };
            Object.assign(p, { falta: t, faltaEm: t ? agora() : null });
        }));
    }
    // Adiar: desce na fila do almoxarifado por alguns minutos
    function adiar(id, minutos) {
        const m = Math.max(0, Math.min(240, Math.round(Number(minutos) || 0)));
        return chamar("pedido_adiar", { p_pedido: id, p_minutos: m }, () => mudarLocal(id, p => {
            if (p.estado !== "preparando") return { ok: false, erro: "Este pedido não está esperando o almoxarifado." };
            p.adiadoAte = m ? agora() + m * 60000 : null;
        }));
    }

    /* ---------------- 0.40: linha parada ----------------
       Acima de urgente. Com o PIN do líder (ou quem tem permissão de urgente).
       Promove o pedido aberto do mesmo botão; sem pedido aberto, cria um. O tempo
       conta até o material chegar (na troca, até o "trazer cheio"). */
    // dados: { posto, missao, pin, guardarSemInternet, rotulo }
    async function linhaParada(dados) {
        const posto = String(dados.posto || ""), missao = String(dados.missao || "");
        const pin = dados.pin ?? null;
        if (usarNuvem()) {
            // 0.41: sem internet, fica guardada com a hora do aperto
            const podeGuardar = Boolean(dados.guardarSemInternet) && (pin == null || PIN_VALIDO.test(String(pin)));
            const guardarAgora = () => { const g = guardar({ tipo: "linha_parada", posto, missao, pin, rotulo: dados.rotulo || "" });
                return { ok: false, guardado: true, chave: g.idem, erro: `Sem internet: a linha parada ficou guardada às ${horaCurta(g.em)} e o tempo já está contando. Ela entra sozinha quando a conexão voltar (a nuvem confere o PIN). Enquanto isso, chame o almoxarifado por rádio.` }; };
            if (semInternet()) {
                if (podeGuardar) return guardarAgora();
                return { ok: false, erro: pin != null && !PIN_VALIDO.test(String(pin)) ? "O PIN tem de 4 a 8 números." : "Sem internet agora. Chame o almoxarifado por rádio." };
            }
            try {
                let r;
                try { r = await Nuvem.cliente().rpc("marcar_linha_parada", { p_empresa: Nuvem.empresa().id, p_posto: posto, p_missao: missao, p_pin: pin }); } catch (e) { r = { error: e }; }
                const { data, error } = r;
                if (error && erroDeRede(error) && podeGuardar) { if (typeof Conexao !== "undefined") Conexao.checar(); return guardarAgora(); }
                if (error) return { ok: false, erro: erroDe(error) };
                if (data?.erro) return { ok: false, erro: data.erro };
                await recarregar(); acordar();
                return { ok: true, pedido: data?.id ? doBanco(data) : null };
            } catch (e) { return { ok: false, erro: erroDe(e) }; }
        }
        const p = postosAtuais().find(x => x.id === posto);
        if (!p) return { ok: false, erro: `O posto ${posto} não existe.` };
        if (!p.permiteUrgente) return { ok: false, erro: "Este posto não aceita pedido urgente." };
        if (pin != null && String(pin) !== pinLocal()) return { ok: false, erro: "PIN não confere." };
        const quem = pin != null ? "líder (PIN)" : (dados.por || "Despacho");
        const d = lerLocal();
        // o pedido aberto deste botão (na troca, também o "trazer" do mesmo carrinho)
        const irmaos = [missao];
        const mm = typeof Fluxos !== "undefined" ? Fluxos.RE_MISSAO.exec(missao) : null;
        if (mm && mm[2][0] === "L") irmaos.push(`${mm[1]}-T${mm[2].slice(1)}`);
        let alvo = d.lista.filter(x => x.posto === posto && irmaos.includes(x.missao) && ESTADOS_ATIVOS.includes(x.estado)).sort((a, b) => b.id - a.id)[0];
        if (!alvo) {
            const m = missaoPorId(missao);
            if (!m) return { ok: false, erro: `A missão ${missao} não existe.` };
            alvo = { id: ++d.seq, missao, posto, agvFixo: null, prioridade: 3, urgente: true, urgentePor: quem, estado: "pendente", agv: null, motivo: "", eta: null,
                vinculo: null, criadoPor: `Posto ${posto}`, criadoEm: agora(), atribuidoEm: null, iniciadoEm: null, concluidoEm: null, origem: "manual",
                devidoEm: null, acabaEm: null, adiantado: false, carga: "", referencia: "", externoId: null, prontoEm: null, falta: "", faltaEm: null, adiadoAte: null,
                parada: false, paradaEm: null, paradaFim: null, paradaPor: "", ordemFrota: false };
            d.lista.push(alvo);
        }
        if (alvo.parada) return { ok: false, erro: `A linha parada já está marcada no pedido #${alvo.id}.` };
        Object.assign(alvo, { parada: true, paradaEm: agora(), paradaFim: null, paradaPor: quem, urgente: true, urgentePor: alvo.urgentePor || quem, prioridade: 3 });
        gravarLocal(d);
        acordar();
        return { ok: true, pedido: alvo };
    }

    // Estado do AGV no formato do despachante
    function agvParaDespacho(agv) {
        const f = agv.fila;
        const itens = (f?.itens || []).length + (agv.filaPendentes || []).filter(p => agora() - p.quando < 4000).length;
        const st = agv.rotinaStatus;
        const no = agv.pontoAtual && typeof plantaPublicada === "function" ? Planta.noPorId(plantaPublicada(), agv.pontoAtual) : null;
        const usoHoje = lista.filter(p => p.agv === agv.id && p.estado === "concluido" && p.concluidoEm && new Date(p.concluidoEm).toDateString() === new Date().toDateString()).length;
        const ocupado = (typeof MISSAO_OCUPADA !== "undefined" && MISSAO_OCUPADA.includes(agv.estadoMissao)) || itens > 0 ||
            Boolean(f?.suspensa) || f?.partidaEm != null || Boolean(agv.carregamentoPendente);
        return {
            id: agv.id,
            online: Boolean(agv.online) && !(bloqueioAgv[agv.id] > agora()),
            modo: agv.modo,
            emergencia: Boolean(agv.emergencia || agv.maquina === "EMERGENCIA"),
            falha: agv.maquina === "PARADO" || agv.barreira === "FALHA_LEITURA" || agv.estadoMissao === "ERRO" || Boolean(agv.aguardandoRearme),
            turno: st ? (st.fimDeTurno || (st.estado && st.estado !== "TRABALHANDO") ? "fora" : "dentro") : null,
            bateria: agv.bateria ?? null,
            // 0.23: o perfil de bateria (guia Baterias): a carga, por que não pode e os carregadores
            energia: typeof BateriaOperacao !== "undefined" ? BateriaOperacao.paraDespacho(agv) : null,
            posicaoConhecida: Boolean(agv.posicaoConhecida),
            pontoAtual: agv.pontoAtual || null,
            orientacao: Number(agv.orientacao) || 0,
            ocupado,
            filaVazia: itens === 0,
            fimPrevisto: typeof pontoPrevistoFila === "function" ? pontoPrevistoFila(agv) : null,
            noBerco: no?.tipo === "BERCO",
            semFila: !f || f.flash === false,
            filaCheia: f ? itens >= (Number(f.max) || 8) : false,
            usoHoje,
            modelo: agv.modelo || null,
            modeloNome: typeof Modelos !== "undefined" ? Modelos.nome(agv.modelo) : (agv.modelo || ""),
            manutencao: typeof Manutencao !== "undefined" && Manutencao.ativa(agv),
            // 0.16: o que o modelo consegue fazer (vazio/carregado) e se está com carga agora
            perfil: typeof Modelos !== "undefined" && Modelos.perfil ? Modelos.perfil(agv) : null,
            carregado: typeof garraCarregada === "function" ? Boolean(garraCarregada(agv)) : false,
            firmware: agv.virtual ? null : (agv.sistema?.versao || null)   // 0.38: etapas novas pedem o 0.27.0
        };
    }

    // O AGV tem a missão (na fila, carregada ou em execução)?
    function agvTemMissao(agv, missao) {
        if (!agv) return false;
        const f = agv.fila || {};
        return (f.itens || []).some(i => i.id === missao) || f.atual?.id === missao || agv.missaoCarregada === missao ||
            agv.missaoAtual === missao || (agv.filaPendentes || []).some(p => p.id === missao && agora() - p.quando < 8000);
    }

    // Posição do pedido na fila do AGV (as atribuições do mesmo AGV e missão, em ordem)
    function indiceNaFila(p) {
        const agv = agvs[p.agv];
        const itens = agv?.fila?.itens || [];
        const irmaos = lista.filter(x => x.estado === "atribuido" && x.agv === p.agv && x.missao === p.missao).sort((a, b) => (a.atribuidoEm || 0) - (b.atribuidoEm || 0));
        const carregadaAntes = agv && (agv.missaoCarregada === p.missao || agv.missaoAtual === p.missao) ? 1 : 0;
        const ordem = irmaos.indexOf(p) - carregadaAntes;
        if (ordem < 0) return -1;
        let visto = 0;
        for (let i = 0; i < itens.length; i++) {
            if (itens[i].id === p.missao) {
                if (visto === ordem) return i;
                visto++;
            }
        }
        return -1;
    }

    // 0.41: segurado na fila (Despacho › Segurar): não sai antes da hora
    const seguradoAte = p => p.estado === "pendente" && p.adiadoAte && p.adiadoAte > agora() ? p.adiadoAte : null;
    function segurado(p) {
        const ate = seguradoAte(p);
        return ate ? `segurado até ${new Date(ate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}${p.seguradoMotivo ? ` (${p.seguradoMotivo})` : ""}` : null;
    }

    // 0.20: intervalo do calendário com "só pedidos urgentes" para o posto do pedido
    function bloqueioCalendario(p) {
        if (p.estado !== "pendente" || p.urgente || typeof Calendario === "undefined" || !Calendario.carregado || !Calendario.carregado()) return null;
        const it = Calendario.intervaloDoPosto(p.posto, agora());
        if (!it || it.acao !== "URGENTES") return null;
        const l = Calendario.local(it.fimMs);
        return `${it.nome}: só pedidos urgentes até ${Calendario.hhmm(l.min)}`;
    }

    /* ---------------- 0.39: viagens do almoxarifado (carrinho de rota) ----------------
       Uma viagem vira os pedidos VG<viagem>-0..k+1 (pegar o carrinho, um por posto,
       devolver na vaga). Um Atta só leva a viagem inteira: todos os pedidos vão juntos
       para a fila dele, na ordem. Os outros pedidos não usam esse Atta neste ciclo. */
    const RE_VIAGEM = /^VG(\d+)-(\d+)$/;
    const daViagem = p => RE_VIAGEM.test(String(p?.missao || ""));
    const numViagem = p => Number(RE_VIAGEM.exec(String(p.missao))[1]);
    const passoViagem = p => Number(RE_VIAGEM.exec(String(p.missao))[2]);
    async function criarPedidosViagem(v) {
        if (usarNuvem()) {
            const { data, error } = await Nuvem.cliente().rpc("criar_pedidos_viagem", { p_empresa: Nuvem.empresa().id, p_sessao: SESSAO, p_viagem: v.id });
            if (error) { console.warn("Viagem", v.id, error.message); return false; }
            (data?.pedidos || []).map(doBanco).forEach(n => { if (!lista.some(p => p.id === n.id)) lista.push(n); });
            Almox.carregar(true).catch(() => {});
            return Boolean(data?.criado);
        }
        const d = lerLocal();
        if (d.lista.some(x => daViagem(x) && numViagem(x) === v.id)) return false;
        const todas = Almox.paradasTodas ? Almox.paradasTodas(v) : Almox.paradas(v);
        const k = todas.length;
        const ids = [];
        for (let n = 0; n <= k + 1; n++) {
            const parada = todas[n - 1];
            const novo = { id: ++d.seq, missao: `VG${v.id}-${n}`, posto: parada ? parada.posto : null, agvFixo: null, prioridade: 2, urgente: false, urgentePor: null,
                estado: "pendente", agv: null, motivo: "", eta: null, vinculo: ids[0] ?? null, criadoPor: `Viagem ${v.id}`, criadoEm: agora(), atribuidoEm: null,
                iniciadoEm: null, concluidoEm: null, origem: "viagem", devidoEm: null, acabaEm: null, adiantado: false, carga: "", referencia: `viagem ${v.id}`, externoId: null };
            d.lista.push(novo);
            ids.push(novo.id);
        }
        gravarLocal(d);
        Almox.marcarPedidosLocal(v.id, ids);
        return true;
    }
    // devolve os Atta que ficaram com uma viagem neste ciclo (o despacho normal não usa)
    async function despacharViagens(planta, missoesTodas) {
        const usados = new Set();
        if (typeof Almox === "undefined") return usados;
        for (const v of Almox.viagensParaSair()) await criarPedidosViagem(v);
        const grupos = new Map();
        lista.filter(p => daViagem(p) && ESTADOS_ATIVOS.includes(p.estado)).forEach(p => {
            const n = numViagem(p);
            if (!grupos.has(n)) grupos.set(n, []);
            grupos.get(n).push(p);
        });
        for (const [idV, ps] of grupos) {
            ps.sort((a, b) => passoViagem(a) - passoViagem(b));
            const pend = ps.filter(p => p.estado === "pendente");
            if (!pend.length) continue;
            const ativos = ps.filter(p => p.estado !== "pendente");
            let agvId = ativos[0]?.agv || null, motivo = `viagem ${idV}`, eta = null;
            if (!agvId) {
                // escolhe um Atta livre (sem missão e com a fila vazia) pelo despachante, com o pedido de pegar o carrinho
                const livres = Object.values(agvs).map(agvParaDespacho).filter(a => !a.ocupado && !usados.has(a.id));
                const r = Despachante.decidir({ pedidos: [Object.assign({}, pend[0])], agvs: livres, planta, missoes: missoesTodas, agora: agora(), config: configuracao(), postos: postosAtuais() });
                const a = r.atribuicoes[0];
                if (!a) { pend.forEach(p => { espera[p.id] = r.espera?.[pend[0].id] || "esperando um Atta livre para a viagem"; }); continue; }
                agvId = a.agv; motivo = `viagem ${idV}: ${a.motivo}`; eta = a.eta;
            }
            usados.add(agvId);
            for (const p of pend) {
                if (!await despacharNoBanco(p, agvId, motivo, eta)) break;
                const ok = typeof adicionarNaFilaDoAGV === "function" && adicionarNaFilaDoAGV(agvId, p.missao, { silencioso: true, prioridade: p.prioridade, pedido: p.id });
                if (!ok) {
                    const aviso = agvs[agvId]?.avisoMissao?.texto || "não deu para enviar";
                    bloqueioAgv[agvId] = agora() + 30000;
                    await atualizarNoBanco(lista.find(x => x.id === p.id) || p, "pendente", `AGV ${agvId}: ${aviso}`);
                    break;
                }
                registrarAcaoSite?.(agvId, "missao", "PEDIDO_DESPACHADO", `Viagem ${idV}, pedido #${p.id} (${p.missao}): ${motivo}`);
            }
        }
        return usados;
    }

    async function despachar() {
        // 0.35: licença vencida: nenhum pedido novo sai (os em andamento terminam)
        if (typeof Licenca !== "undefined" && !Licenca.permite()) return;
        const planta0 = plantaPublicada();
        const missoesTodas = (Array.isArray(missoes) ? missoes : []).concat(typeof Almox !== "undefined" ? Almox.missoesDasViagens() : [])
            .concat(typeof Fluxos !== "undefined" ? Fluxos.missoes(contextoFluxos()) : [])   // 0.40: as missões dos fluxos
            .concat(lista.filter(p => p.ordemFrota && ESTADOS_ATIVOS.includes(p.estado)).map(p => missaoPorId(p.missao)).filter(Boolean));   // e as ordens de frota
        const comViagem = await despacharViagens(planta0, missoesTodas);
        const pendentes = lista.filter(p => p.estado === "pendente" && !daViagem(p));
        if (!pendentes.length) { espera = Object.fromEntries(Object.entries(espera).filter(([id]) => lista.some(p => p.id === Number(id) && daViagem(p) && p.estado === "pendente"))); return; }
        const planta = plantaPublicada();
        const bloqueados = {};
        pendentes.forEach(p => { const b = bloqueioCalendario(p) || segurado(p); if (b) bloqueados[p.id] = b; });
        const r = Despachante.decidir({
            pedidos: lista.filter(p => ESTADOS_ATIVOS.includes(p.estado) && p.estado !== "preparando" && !bloqueados[p.id] && !daViagem(p)).map(p => Object.assign({}, p)),
            agvs: Object.values(agvs).map(agvParaDespacho).filter(a => !comViagem.has(a.id)),
            planta, missoes: missoesTodas, agora: agora(),
            config: configuracao(), postos: postosAtuais()
        });
        espera = Object.assign({}, r.espera, bloqueados);
        situacaoAgvs = r.agvs;
        for (const a of r.atribuicoes) {
            const p = lista.find(x => x.id === a.pedido.id);
            if (!p || p.estado !== "pendente") continue;
            // 0.40: o urgente fica com o Atta prometido a outro pedido (que ainda não saiu): esse volta para a fila
            if (a.tirar) {
                const prometido = lista.find(x => x.id === a.tirar);
                const agv = agvs[a.agv];
                if (!prometido || prometido.estado !== "atribuido" || prometido.agv !== a.agv || !agv) continue;
                const idx = (agv.fila?.itens || []).findIndex(i => i.id === prometido.missao);
                if (idx < 0 || typeof removerDaFilaDoAGV !== "function") { espera[p.id] = `o ${a.agv} já está com o pedido #${prometido.id} carregado: espera ele terminar`; continue; }
                removerDaFilaDoAGV(agv, idx, { avisarDespacho: false });
                await atualizarNoBanco(prometido, "pendente", `cedeu o ${a.agv} para o pedido #${p.id} (${p.parada ? "linha parada" : "urgente"}); volta para a fila`);
                registrarAcaoSite?.(a.agv, "missao", "PEDIDO_REATRIBUIDO", `Pedido #${prometido.id} cedeu o ${a.agv} para o #${p.id}`);
            }
            if (!await despacharNoBanco(p, a.agv, a.motivo, a.eta)) continue;
            const enviado = typeof adicionarNaFilaDoAGV === "function" &&
                adicionarNaFilaDoAGV(a.agv, p.missao, { silencioso: true, prioridade: p.prioridade, pedido: p.id });
            if (enviado) {
                registrarAcaoSite?.(a.agv, "missao", "PEDIDO_DESPACHADO", `Pedido #${p.id} (${p.missao}${p.posto ? ", posto " + p.posto : ""}): ${a.motivo}`);
            } else {
                const aviso = agvs[a.agv]?.avisoMissao?.texto || "não deu para enviar";
                bloqueioAgv[a.agv] = agora() + 30000;
                const atual = lista.find(x => x.id === p.id) || p;
                await atualizarNoBanco(atual, "pendente", `AGV ${a.agv}: ${aviso}`);
            }
        }
        if (r.atribuicoes.length) avisar();
    }

    // Acompanha os pedidos já entregues pelo estado dos AGVs (rede de segurança
    // para eventos perdidos; o caminho normal é aoStatusMissao/aoEventoMissao).
    async function acompanhar() {
        for (const p of lista.filter(x => x.estado === "atribuido" || x.estado === "em_execucao")) {
            const agv = agvs[p.agv];
            if (!agv || !agv.online) continue;
            if (p.estado === "atribuido" && agora() - (p.atribuidoEm || 0) > 20000 && !agvTemMissao(agv, p.missao)) {
                await atualizarNoBanco(p, "pendente", `o AGV ${p.agv} não ficou com a missão; volta para a fila`);
            } else if (p.estado === "em_execucao" && agora() - (p.iniciadoEm || 0) > 15000 && !agvTemMissao(agv, p.missao)) {
                if (["ERRO", "CANCELADA"].includes(agv.estadoMissao)) await atualizarNoBanco(p, "falhou", `missão ${agv.estadoMissao === "ERRO" ? "com erro" : "cancelada"} no AGV`);
                else await atualizarNoBanco(p, "concluido", "fim pelo estado do AGV");
            }
        }
    }

    function primeiro(estado, agvId, missao) {
        return lista.filter(p => p.estado === estado && p.agv === agvId && p.missao === missao)
            .sort((a, b) => (a.atribuidoEm || 0) - (b.atribuidoEm || 0))[0] || null;
    }

    // Chamado pelo script.js a cada status/missao
    function aoStatusMissao(agv, status, missaoId) {
        if (!lider.eu || !agv || !missaoId || MISSAO_AUTOMATICA.test(missaoId)) return;
        if (["EM_EXECUCAO", "AGUARDANDO_CONFIRMACAO", "INTERROMPIDA"].includes(status)) {
            if (!primeiro("em_execucao", agv.id, missaoId)) {
                const p = primeiro("atribuido", agv.id, missaoId);
                if (p) atualizarNoBanco(p, "em_execucao");
            }
        } else if (status === "CONCLUIDA") {
            const p = primeiro("em_execucao", agv.id, missaoId);
            if (p) atualizarNoBanco(p, "concluido");
        } else if (status === "CANCELADA" || status === "ERRO") {
            const p = primeiro("em_execucao", agv.id, missaoId);
            if (p) atualizarNoBanco(p, "falhou", status === "ERRO" ? "erro na missão" : "missão cancelada no AGV");
        }
    }

    // Chamado pelo script.js a cada evento/missao
    function aoEventoMissao(agv, tipo, dados) {
        if (!lider.eu || !agv) return;
        const missao = dados?.missao ? String(dados.missao) : null;
        const chave = `${agv.id}|${tipo}|${missao}|${dados?.t ?? dados?.instante ?? Math.floor(agora() / 500)}`;
        if (vistos.has(chave)) return;
        vistos.add(chave);
        if (vistos.size > 500) vistos.clear();
        if (missao && MISSAO_AUTOMATICA.test(missao)) return;
        if (tipo === "MISSAO_INICIADA" && missao) aoStatusMissao(agv, "EM_EXECUCAO", missao);
        if (tipo === "MISSAO_CONCLUIDA" && missao) {
            const p = primeiro("em_execucao", agv.id, missao) || primeiro("atribuido", agv.id, missao);
            if (p) atualizarNoBanco(p, "concluido");
        }
        if (tipo === "MISSAO_ERRO" && missao) {
            const p = primeiro("em_execucao", agv.id, missao);
            if (p) atualizarNoBanco(p, "falhou", dados?.mensagem || "erro na missão");
        }
        if (tipo === "FILA_REJEITADA") {
            const p = lista.filter(x => x.estado === "atribuido" && x.agv === agv.id && agora() - (x.atribuidoEm || 0) < 15000)
                .sort((a, b) => (b.atribuidoEm || 0) - (a.atribuidoEm || 0))[0];
            if (p) {
                bloqueioAgv[agv.id] = agora() + 30000;
                atualizarNoBanco(p, "pendente", `AGV ${agv.id} recusou: ${dados?.mensagem || "fila"}`);
            }
        }
    }

    // O operador tirou uma missão da fila do AGV pelo × da Visão geral
    function aoRemoverDaFila(agv, missaoId, indice) {
        const candidatos = lista.filter(p => p.estado === "atribuido" && p.agv === agv.id && p.missao === missaoId);
        const p = candidatos.find(x => indiceNaFila(x) === indice) || candidatos[candidatos.length - 1];
        if (!p) return;
        chamar("cancelar_pedido", { p_pedido: p.id }, () => mudarLocal(p.id, x => {
            Object.assign(x, { estado: "cancelado", concluidoEm: agora(), motivo: "tirado da fila do AGV" });
        }));
    }

    // 0.40: as regras vêm de Regras › Operação (Configuracao); o "despachoConfig" antigo só completa
    function configuracao() {
        let antigo = {};
        try { antigo = JSON.parse(localStorage.getItem("despachoConfig") || "{}"); } catch (e) { antigo = {}; }
        return Object.assign(antigo, typeof Configuracao !== "undefined" ? Configuracao.despachante() : {});
    }

    /* ========================================================
       CICLO
       ======================================================== */

    async function ciclo() {
        if (rodando) return;
        rodando = true;
        try {
            if (agora() - lider.verificado > 3000) await renovarLideranca();
            if (usarNuvem() && agora() - ultimaLeitura > (tempoRealOk ? 15000 : 2500)) await recarregar();
            if (lider.eu) {
                await acompanhar();
                if (typeof Programacao !== "undefined") await Programacao.verificar();
                await despachar();
                // 0.23: desvio automático (trecho fechado ou Atta parado no caminho de quem já está em missão)
                if (typeof TrafegoOperacao !== "undefined" && TrafegoOperacao.desviar) TrafegoOperacao.desviar();
            }
        } catch (e) {
            console.error("Despacho:", e);
        } finally {
            rodando = false;
        }
        desenhar();
    }

    function acordar() {
        clearTimeout(timerAcordar);
        timerAcordar = setTimeout(ciclo, 60);
    }

    async function iniciar() {
        await recarregar();
        iniciarTempoReal();
        await renovarLideranca();
        setInterval(ciclo, 1000);
        // 0.26: pedidos guardados sem internet saem assim que der
        setInterval(() => { if (guardados().length) reenviarGuardados(); }, 5000);
        ciclo();
    }

    /* ---------------- 0.26: rastreabilidade (o que vai em cada Atta, onde está) ---------------- */

    const cargaDe = p => [p.carga, p.referencia].filter(Boolean).join(" · ");
    // linha "Leva" no cartão do Atta
    function linhaCarga(agv) {
        const p = lista.filter(x => x.agv === agv.id && ["atribuido", "em_execucao"].includes(x.estado) && (x.carga || x.referencia))
            .sort((a, b) => (b.atribuidoEm || 0) - (a.atribuidoEm || 0))[0];
        if (!p) return "";
        return `<dt>Leva</dt><dd class="carga-linha" title="Pedido #${p.id} · ${esc(p.missao)}">${esc(cargaDe(p))}</dd>`;
    }
    // onde está o pedido agora, em uma frase
    function ondeEsta(p) {
        const agv = p.agv && typeof agvs === "object" ? agvs[p.agv] : null;
        const posicao = agv && typeof descreverPosicaoAGV === "function" && (agv.online || agv.pontoAtual) ? descreverPosicaoAGV(agv) : "";
        const f = faltam(p);
        if (p.estado === "pendente") {
            const fila = Despachante.ordenar(lista.filter(x => x.estado === "pendente"), agora(), configuracao());
            const pos = fila.findIndex(x => x.id === p.id) + 1;
            return `Na fila${pos ? ` (${pos}º)` : ""}, esperando um Atta · pedido ${typeof tempoRelativo === "function" ? tempoRelativo(p.criadoEm) : ""}`;
        }
        if (p.estado === "atribuido") return `Com o ${p.agv}, indo buscar${posicao ? ` · agora em ${posicao}` : ""}${f != null ? ` · termina em ~${textoTempo(f)}` : ""}`;
        if (p.estado === "em_execucao") return `No ${p.agv}${posicao ? `, em ${posicao}` : ""}${p.posto ? ` · indo para o posto ${p.posto}` : ""}${f != null ? ` · chega em ~${textoTempo(f)}` : ""}`;
        if (p.estado === "concluido") return `Entregue${p.concluidoEm ? ` às ${new Date(p.concluidoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}${p.posto ? ` no posto ${p.posto}` : ""}${p.agv ? ` pelo ${p.agv}` : ""}`;
        if (p.estado === "falhou") return `Falhou${p.agv ? ` (${p.agv})` : ""}${p.motivo ? `: ${p.motivo}` : ""}`;
        return `Cancelado${p.motivo ? ` (${p.motivo})` : ""}`;
    }
    let buscaVersao = 0;
    async function buscarOndeEsta(termo) {
        const caixa = document.getElementById("despachoAchados");
        if (!caixa) return;
        const q = String(termo || "").trim();
        const v = ++buscaVersao;
        if (q.length < 2) { caixa.hidden = true; caixa.innerHTML = ""; return; }
        const ql = q.toLowerCase().replace(/^#/, "");
        let achados = lista.filter(p => String(p.id) === ql || (p.carga || "").toLowerCase().includes(ql) || (p.referencia || "").toLowerCase().includes(ql) || (p.externoId || "").toLowerCase().includes(ql));
        if (usarNuvem() && !semInternet()) {
            const limpo = q.replace(/[,()*%\\]/g, " ").trim();
            if (limpo) {
                const desde = new Date(agora() - 7 * 86400000).toISOString();
                const r = await Nuvem.cliente().from("pedidos").select("*").eq("empresa_id", Nuvem.empresa().id).gte("criado_em", desde)
                    .or(`carga.ilike.*${limpo}*,referencia.ilike.*${limpo}*,externo_id.ilike.*${limpo}*`).order("id", { ascending: false }).limit(20);
                if (v !== buscaVersao) return;
                (r.data || []).map(doBanco).forEach(p => { if (!achados.some(x => x.id === p.id)) achados.push(lista.find(x => x.id === p.id) || p); });
            }
        }
        achados = achados.sort((a, b) => (ESTADOS_ATIVOS.includes(b.estado) ? 1 : 0) - (ESTADOS_ATIVOS.includes(a.estado) ? 1 : 0) || b.id - a.id).slice(0, 12);
        caixa.hidden = false;
        caixa.innerHTML = achados.length ? achados.map(p => `<button type="button" class="desp-achado ${ESTADOS_ATIVOS.includes(p.estado) ? "ativo" : ""}" data-achado="${p.id}">
                <span class="desp-achado-1"><b>${esc(cargaDe(p) || p.missao)}</b><span class="suave">#${p.id} · ${esc(p.missao)}${p.externoId ? ` · MES ${esc(p.externoId)}` : ""}</span></span>
                <span class="desp-achado-2"><span class="pilula ${corEstado(p)}">${textoEstado(p)}</span>${esc(ondeEsta(p))}</span>
            </button>`).join("") : `<p class="suave desp-vazio">Nenhum pedido com “${esc(q)}” nos últimos 7 dias.</p>`;
    }

    /* ========================================================
       TEXTOS (usados pela tela Despacho, pela tela do posto e
       pelos cartões dos AGVs)
       ======================================================== */

    function nomeMissao(id) {
        const m = missaoPorId(id);
        return m ? (m.nome || m.id) : id;
    }
    function textoEstado(p) {
        return (NOMES_ESTADO[p.estado] || [p.estado])[0];
    }
    function corEstado(p) {
        return (NOMES_ESTADO[p.estado] || [0, "cinza"])[1];
    }
    // segundos até terminar (estimativa), ou null
    function faltam(p) {
        if (!["atribuido", "em_execucao"].includes(p.estado) || !p.eta) return null;
        return Math.max(0, Math.round(p.eta - (agora() - (p.atribuidoEm || agora())) / 1000));
    }
    function textoTempo(s) {
        if (s == null) return "";
        if (s < 60) return `${s} s`;
        return `${Math.round(s / 60)} min`;
    }
    function porQue(p) {
        if (p.estado === "pendente") return espera[p.id] || p.motivo || "aguardando o despachante";
        return p.motivo || "";
    }
    const nomePrioridade = p => (p.parada && !p.paradaFim) ? "Linha parada" : p.urgente ? "Urgente" : Despachante.NOMES_PRIORIDADE[p.prioridade] || "Normal";

    /* ========================================================
       TELA DESPACHO
       ======================================================== */

    let selecionado = null, mapa = null, animacao = null, mostrarFinais = false;

    function abrir() {
        montarFormulario();
        desenhar(true);
        renderizarMapa(true);
    }
    const visivel = () => document.getElementById("despacho")?.classList.contains("ativa") && !document.hidden;

    function montarFormulario() {
        const selM = document.getElementById("despachoMissao");
        const selA = document.getElementById("despachoAgv");
        if (!selM || !selA) return;
        const assM = (missoes || []).map(m => `${m.id}:${m.nome}:${m.prioridade ?? 1}`).join("|");
        if (selM.dataset.ass !== assM) {
            const atual = selM.value;
            selM.innerHTML = `<option value="">${missoes.length ? "Escolha a missão" : "Nenhuma missão cadastrada"}</option>` +
                missoes.map(m => `<option value="${esc(m.id)}">${esc(m.id)} · ${esc(m.nome || "")} (${esc(Despachante.NOMES_PRIORIDADE[m.prioridade ?? 1])})</option>`).join("");
            selM.value = atual;
            selM.dataset.ass = assM;
        }
        const ids = Object.keys(agvs).sort();
        const assA = ids.join("|");
        if (selA.dataset.ass !== assA) {
            const atual = selA.value;
            selA.innerHTML = `<option value="">Automático (o sistema escolhe)</option>` + ids.map(id => `<option value="${esc(id)}">AGV ${esc(id)} · ${esc(agvs[id].nome || "")}</option>`).join("");
            selA.value = atual;
            selA.dataset.ass = assA;
        }
    }

    async function pedirPeloDespacho() {
        const missao = document.getElementById("despachoMissao")?.value;
        const agvFixo = document.getElementById("despachoAgv")?.value || null;
        const campoCarga = document.getElementById("despachoCarga"), campoRef = document.getElementById("despachoReferencia");
        const carga = campoCarga?.value.trim() || "", referencia = campoRef?.value.trim() || "";
        if (!missao) { ui.aviso("Escolha a missão.", "aviso"); return; }
        let r = await criar({ missao, agvFixo, carga, referencia, criadoPor: "Despacho" });
        if (!r.ok && r.repetido) {
            if (await ui.confirmar({ titulo: "Pedido repetido", texto: `${r.erro} Pedir mais um mesmo assim?`, confirmar: "Pedir mais um" })) r = await criar({ missao, agvFixo, carga, referencia, repetir: true, criadoPor: "Despacho" });
            else return;
        }
        if (r.ok) { if (campoCarga) campoCarga.value = ""; if (campoRef) campoRef.value = ""; }
        if (r.ok) ui.aviso(`Pedido #${r.pedido.id} na fila${agvFixo ? ` para o AGV ${agvFixo}` : ""}.`, "sucesso");
        else ui.aviso(r.erro, "erro");
        desenhar();
    }

    // 0.40: a faixa de urgentes e linhas paradas (Despacho, Visão geral e modo TV)
    function urgentesAbertos() {
        const ped = lista.filter(p => ESTADOS_ATIVOS.includes(p.estado) && (p.urgente || (p.parada && !p.paradaFim)))
            .map(p => {
                const nm = nomeMissao(p.missao), pn = postosAtuais().find(x => x.id === p.posto)?.nome || "";
                return { chave: "p" + p.id, parada: Boolean(p.parada && !p.paradaFim), desde: p.paradaEm || p.criadoEm, posto: p.posto,
                    texto: pn && nm.startsWith(pn + " · ") ? nm.slice(pn.length + 3) : nm, estado: NOMES_ESTADO[p.estado]?.[0] || p.estado, agv: p.agv };
            });
        const rep = typeof Almox !== "undefined" ? Almox.reposicoes().filter(r => ["aberto", "no_carrinho", "na_rua"].includes(r.estado) && (r.urgente || (r.parada && !r.paradaFim)))
            .map(r => ({ chave: "r" + r.id, parada: Boolean(r.parada && !r.paradaFim), desde: r.paradaEm || r.criadoEm, posto: r.posto, texto: `${r.modo === "transferencia" ? "Transferência" : "Reposição"} · ${r.bandejas} bandeja${r.bandejas > 1 ? "s" : ""}`,
                estado: { aberto: "No almoxarifado", no_carrinho: "No carrinho", na_rua: "A caminho" }[r.estado], agv: null })) : [];
        return ped.concat(rep).sort((a, b) => (b.parada - a.parada) || (a.desde - b.desde));
    }
    function htmlFaixaUrgentes(compacta) {
        const l = urgentesAbertos();
        if (!l.length) return "";
        const nome = id => postosAtuais().find(x => x.id === id)?.nome || id || "";
        const paradas = l.filter(x => x.parada).length;
        return `<div class="faixa-urgentes ${paradas ? "com-parada" : ""} ${compacta ? "compacta" : ""}" role="status" aria-live="polite">
            <b class="fu-titulo">${paradas ? `${paradas} linha${paradas > 1 ? "s" : ""} parada${paradas > 1 ? "s" : ""}` : ""}${paradas && l.length > paradas ? " · " : ""}${l.length > paradas ? `${l.length - paradas} urgente${l.length - paradas > 1 ? "s" : ""}` : ""}</b>
            ${l.slice(0, compacta ? 4 : 8).map(x => `<span class="fu-item ${x.parada ? "parada" : ""}"><b>${esc(nome(x.posto))}</b> ${esc(x.texto)} · ${esc(x.estado)}${x.agv ? ` · ${esc(x.agv)}` : ""} · <span class="mono">${textoTempo(Math.round((agora() - x.desde) / 1000))}</span></span>`).join("")}
            ${l.length > (compacta ? 4 : 8) ? `<span class="fu-item">e mais ${l.length - (compacta ? 4 : 8)}</span>` : ""}
        </div>`;
    }
    function desenharFaixas() {
        const h = htmlFaixaUrgentes(false);
        ["despachoFaixa", "vgFaixaUrgentes"].forEach(id => { const el = document.getElementById(id); if (el) { ui.trocarHtml(el, h); el.hidden = !h; } });
        const tv = document.getElementById("tvFaixaUrgentes");
        if (tv) { const t = htmlFaixaUrgentes(true); ui.trocarHtml(tv, t); tv.hidden = !t; }
    }
    // Exceções: o que o despachante precisa resolver
    function excecoes() {
        const r = [];
        const lim = Number(configuracao().esperaAlertaS) || 600;
        lista.filter(p => p.estado === "preparando" && p.falta).forEach(p => r.push(["vermelho", `#${p.id} ${nomeMissao(p.missao)}: falta material (${p.falta}).`, p.id]));
        const limPrep = (typeof Configuracao !== "undefined" ? Configuracao.valor("preparoAlertaMin") : 20) * 60;
        lista.filter(p => p.estado === "preparando" && !p.falta && (agora() - p.criadoEm) / 1000 > limPrep && !(p.adiadoAte && p.adiadoAte > agora()))
            .forEach(p => r.push(["ambar", `#${p.id} ${nomeMissao(p.missao)} está no almoxarifado há ${textoTempo(Math.round((agora() - p.criadoEm) / 1000))}.`, p.id]));
        lista.filter(p => p.estado === "pendente" && (agora() - p.criadoEm) / 1000 > lim).forEach(p => r.push(["ambar", `#${p.id} ${nomeMissao(p.missao)} espera há ${textoTempo(Math.round((agora() - p.criadoEm) / 1000))}${espera[p.id] ? `: ${espera[p.id]}` : ""}.`, p.id]));
        lista.filter(p => p.estado === "falhou" && agora() - (p.concluidoEm || 0) < 3600000).forEach(p => r.push(["vermelho", `#${p.id} ${nomeMissao(p.missao)} falhou${p.motivo ? `: ${p.motivo}` : ""}.`, p.id]));
        if (typeof Almox !== "undefined") Almox.reposicoes().filter(x => x.estado === "aberto" && x.falta).forEach(x => r.push(["vermelho", `${postosAtuais().find(q => q.id === x.posto)?.nome || x.posto}: falta material na reposição (${x.falta}).`, null]));
        return r;
    }

    const hhmm = ms => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    // 0.41: o Atta parado no posto esperando a confirmação do operador (desde quando)
    const confirmaDesde = new Map();
    function esperaConfirmacao(p) {
        const agv = p.estado === "em_execucao" && p.agv ? agvs[p.agv] : null;
        const chave = agv ? `${agv.id}|${p.id}` : null;
        if (!agv || agv.estadoMissao !== "AGUARDANDO_CONFIRMACAO" || agv.missaoAtual !== p.missao) { if (chave) confirmaDesde.delete(chave); return null; }
        if (!confirmaDesde.has(chave)) confirmaDesde.set(chave, agora());
        return confirmaDesde.get(chave);
    }
    function htmlPedido(p, posicao) {
        const f = faltam(p);
        const ate = seguradoAte(p);
        const tempo = p.estado === "preparando" ? (p.falta ? `falta material: ${p.falta}` : `no almoxarifado há ${textoTempo(Math.round((agora() - p.criadoEm) / 1000))}${p.adiadoAte && p.adiadoAte > agora() ? ` · adiado até ${hhmm(p.adiadoAte)}` : ""}`)
            : p.estado === "pendente" ? `esperando há ${textoTempo(Math.round((agora() - p.criadoEm) / 1000))}`
            : f != null ? `termina em ~${textoTempo(f)} (${hhmm(agora() + f * 1000)})`
            : p.concluidoEm ? (typeof tempoRelativo === "function" ? tempoRelativo(p.concluidoEm) : "") : "";
        const operar = podeNivel("operar");
        const parada = p.parada && !p.paradaFim;
        const conf = esperaConfirmacao(p);
        const acoes = [];
        if (["pendente", "preparando"].includes(p.estado) && !p.urgente && podeNivel("urgente")) acoes.push(`<button type="button" class="btn btn-mini" data-desp="urgente" data-id="${p.id}">Urgente</button>`);
        if (p.estado === "pendente" && operar) {
            if (!parada) acoes.push(`<select class="desp-prio" data-desp="prioridade" data-id="${p.id}" aria-label="Prioridade do pedido ${p.id}">${Despachante.NOMES_PRIORIDADE.slice(0, 4).map((n, i) => `<option value="${i}" ${i === p.prioridade ? "selected" : ""}>${n}</option>`).join("")}</select>`);
            if (p.agvFixo) acoes.push(`<button type="button" class="btn btn-mini" data-desp="liberar" data-id="${p.id}">Liberar para automático</button>`);
            if (ate) acoes.push(`<button type="button" class="btn btn-mini" data-desp="soltar" data-id="${p.id}">Soltar agora</button>`);
            else if (!parada && !p.ordemFrota) acoes.push(`<button type="button" class="btn btn-mini" data-desp="segurar" data-id="${p.id}">Segurar</button>`);
        }
        if (["pendente", "atribuido"].includes(p.estado) && operar && !p.ordemFrota) acoes.push(`<button type="button" class="btn btn-mini" data-desp="trocarAtta" data-id="${p.id}">${p.agv || p.agvFixo ? "Trocar o Atta" : "Escolher o Atta"}</button>`);
        if (p.estado === "preparando" && operar) acoes.push(`<button type="button" class="btn btn-mini" data-desp="pronto" data-id="${p.id}">Marcar pronto</button>`);
        if (["preparando", "pendente", "atribuido"].includes(p.estado) && operar) acoes.push(`<button type="button" class="btn btn-mini btn-perigo-suave" data-desp="cancelar" data-id="${p.id}">Cancelar</button>`);
        const agvTxt = p.agv ? `AGV ${esc(p.agv)}` : p.agvFixo ? `só AGV ${esc(p.agvFixo)}` : "automático";
        const motivo = posicao ? (ate ? `segurado até ${hhmm(ate)}` : Despachante.motivoDaPosicao(p, agora(), configuracao())) : "";
        return `<article class="desp-pedido ${p.id === selecionado ? "selecionado" : ""} ${p.urgente ? "urgente" : ""} ${parada ? "linha-parada" : ""}" data-pedido="${p.id}" tabindex="0">
            <div class="desp-linha1">
                ${posicao ? `<span class="desp-pos" title="Posição na fila">${posicao}º</span>` : ""}
                <span class="desp-num">#${p.id}</span>
                <strong>${esc(p.missao)}</strong><span class="suave">${esc(nomeMissao(p.missao))}</span>
                <span class="pilula ${p.urgente || parada ? "vermelho" : p.prioridade >= 2 ? "ambar" : ""}">${nomePrioridade(p)}</span>
                ${p.ordemFrota ? `<span class="pilula azul" title="Ordem de frota: sai depois que o Atta terminar a missão atual">ordem de frota</span>` : ""}
                ${p.origem === "programado" ? `<span class="pilula azul" title="Criado pela programação do posto">programado</span>` : p.origem === "integracao" ? `<span class="pilula azul" title="${esc(p.criadoPor || "MES/ERP")}${p.externoId ? ` · nº ${esc(p.externoId)}` : ""}">MES</span>` : p.adiantado ? `<span class="pilula" title="Pedido à mão antes do automático">adiantado</span>` : ""}
                ${ate ? `<span class="pilula ambar" title="${esc(`${p.seguradoPor ? p.seguradoPor + ": " : ""}${p.seguradoMotivo || "segurado na fila"}`)}">segurado até ${hhmm(ate)}</span>` : ""}
                <span class="pilula ${corEstado(p)}">${textoEstado(p)}</span>
            </div>
            ${conf ? `<div class="desp-confirma" role="status">${ui.icone("alerta", "icone-p")}<span>O ${esc(p.agv)} espera a confirmação no posto há <b>${textoTempo(Math.round((agora() - conf) / 1000))}</b></span></div>` : ""}
            <div class="desp-linha2">
                <span>${p.posto ? `Posto <b>${esc(p.posto)}</b>` : esc(p.criadoPor || "Despacho")}</span>
                <span>${agvTxt}</span>
                <span class="suave">${esc(tempo)}</span>
            </div>
            ${p.carga || p.referencia ? `<div class="desp-carga">${ui.icone("caixa", "icone-p")}<span>${esc(cargaDe(p))}</span></div>` : ""}
            ${motivo ? `<div class="desp-posicao"><span>Nesta posição: <b>${esc(motivo)}</b></span></div>` : ""}
            ${porQue(p) ? `<div class="desp-motivo">${esc(porQue(p))}</div>` : ""}
            ${acoes.length ? `<div class="desp-acoes">${acoes.join("")}</div>` : ""}
        </article>`;
    }

    // 0.41: o retrato da torre (Despacho, Modo TV do Despacho, Mira)
    function resumoTorre() {
        const ativos = lista.filter(p => ESTADOS_ATIVOS.includes(p.estado));
        const fila = Despachante.ordenar(ativos.filter(p => p.estado === "pendente" && !p.ordemFrota), agora(), configuracao());
        const nomePosto = id => postosAtuais().find(x => x.id === id)?.nome || id || "";
        const item = (p, i) => ({ id: p.id, posicao: i != null ? i + 1 : null, missao: p.missao, nome: nomeMissao(p.missao), posto: p.posto, nomePosto: nomePosto(p.posto),
            prioridade: nomePrioridade(p), parada: Boolean(p.parada && !p.paradaFim), urgente: p.urgente, estado: p.estado, agv: p.agv, agvFixo: p.agvFixo,
            esperaS: Math.round((agora() - (p.criadoEm || agora())) / 1000), faltamS: faltam(p), seguradoAte: seguradoAte(p),
            motivoPosicao: i != null ? (seguradoAte(p) ? `segurado até ${hhmm(seguradoAte(p))}` : Despachante.motivoDaPosicao(p, agora(), configuracao())) : "",
            porQue: porQue(p), confirmacaoDesde: esperaConfirmacao(p), falta: p.falta || "", ordemFrota: p.ordemFrota });
        return {
            fila: fila.map((p, i) => item(p, i)),
            preparando: ativos.filter(p => p.estado === "preparando").map(p => item(p)),
            andamento: ativos.filter(p => ["atribuido", "em_execucao"].includes(p.estado)).sort((a, b) => (a.atribuidoEm || 0) - (b.atribuidoEm || 0)).map(p => item(p)),
            ordens: ativos.filter(p => p.ordemFrota && ["pendente", "atribuido"].includes(p.estado)).map(p => item(p)),
            atencao: excecoes().map(([cor, texto, id]) => ({ cor, texto, pedido: id }))
        };
    }

    function desenhar(forcar) {
        if (typeof window.aoMudarDespacho === "function") window.aoMudarDespacho();
        desenharFaixas();
        if (!document.getElementById("despacho")?.classList.contains("ativa") && !forcar) return;
        const caixaLider = document.getElementById("despachoLider");
        if (caixaLider) {
            const html = lider.eu
                ? `<span class="pilula verde">Despachando nesta aba</span>`
                : lider.nome ? `<span class="pilula">Despachante: ${esc(lider.nome)}</span>`
                : `<span class="pilula ambar" title="Abra o site com um usuário que opera os AGVs (ou o tablet de um posto) e MQTT conectado">Ninguém despachando</span>`;
            ui.trocarHtml(caixaLider, html);
        }
        const ativos = lista.filter(p => ESTADOS_ATIVOS.includes(p.estado));
        const pendentes = Despachante.ordenar(ativos.filter(p => p.estado === "pendente" && !p.ordemFrota), agora(), configuracao());
        const ordens = ativos.filter(p => p.ordemFrota && ["pendente", "atribuido"].includes(p.estado));
        const preparando = ativos.filter(p => p.estado === "preparando").sort((a, b) => (Number(Boolean(b.parada)) - Number(Boolean(a.parada))) || (Number(Boolean(b.urgente)) - Number(Boolean(a.urgente))) || (a.criadoEm - b.criadoEm));
        const andamento = ativos.filter(p => !["pendente", "preparando"].includes(p.estado) && !(p.ordemFrota && p.estado === "atribuido")).sort((a, b) => (a.atribuidoEm || 0) - (b.atribuidoEm || 0));
        const finais = lista.filter(p => !ESTADOS_ATIVOS.includes(p.estado)).sort((a, b) => (b.concluidoEm || b.id) - (a.concluidoEm || a.id)).slice(0, 30);
        const exc = excecoes();
        let html = exc.length ? `<section class="desp-bloco desp-excecoes"><h3>Atenção <span class="suave">${exc.length}</span></h3>
            <ul>${exc.slice(0, 12).map(([cor, t, id]) => `<li class="${cor}">${id ? `<button type="button" class="btn-link" data-achado="${id}">${esc(t)}</button>` : esc(t)}</li>`).join("")}</ul></section>` : "";
        html += `<section class="desp-bloco"><h3>Na fila <span class="suave">${pendentes.length}</span></h3>
            ${pendentes.length ? pendentes.map((p, i) => htmlPedido(p, i + 1)).join("") : `<p class="suave desp-vazio">Nenhum pedido esperando.</p>`}</section>`;
        if (ordens.length) html += `<section class="desp-bloco"><h3>Ordens de frota <span class="suave">${ordens.length}</span></h3>
            <p class="suave desp-nota">Fora da fila de material: cada uma espera o Atta terminar o que está fazendo.</p>${ordens.map(p => htmlPedido(p)).join("")}</section>`;
        if (preparando.length) html += `<section class="desp-bloco"><h3>No almoxarifado <span class="suave">${preparando.length}</span></h3>
            <p class="suave desp-nota">Saem para a fila quando o almoxarifado marcar “pronto”.</p>${preparando.map(p => htmlPedido(p)).join("")}</section>`;
        html += `<section class="desp-bloco"><h3>Em andamento <span class="suave">${andamento.length}</span></h3>
            ${andamento.length ? andamento.map(p => htmlPedido(p)).join("") : `<p class="suave desp-vazio">Nenhum AGV fazendo pedido agora.</p>`}</section>`;
        html += `<section class="desp-bloco"><h3><button type="button" class="desp-alternar" data-desp="finais" aria-expanded="${mostrarFinais}">Concluídos e cancelados (últimas 12 h) <span class="suave">${finais.length}</span></button></h3>
            ${mostrarFinais ? (finais.length ? finais.map(p => htmlPedido(p)).join("") : `<p class="suave desp-vazio">Nada ainda.</p>`) : ""}</section>`;
        const caixa = document.getElementById("despachoLista");
        if (caixa) ui.trocarHtml(caixa, html);
        const resumo = document.getElementById("despachoResumo");
        if (resumo) {
            const livres = Object.values(agvs).filter(a => !agvParaDespacho(a).ocupado && a.online).length;
            const t = `${pendentes.length} na fila${preparando.length ? ` · ${preparando.length} no almoxarifado` : ""} · ${andamento.length} em andamento · ${livres} AGV${livres === 1 ? "" : "s"} livre${livres === 1 ? "" : "s"}`;
            if (resumo.textContent !== t) resumo.textContent = t;
        }
        if (visivel()) renderizarMapa();
        if (typeof DespachoTorre !== "undefined") DespachoTorre.desenhar();
    }
    // 0.41: a torre seleciona o pedido de um Atta (o mapa mostra o caminho)
    function selecionar(id) {
        selecionado = id == null ? null : Number(id);
        desenhar(); renderizarMapa();
        if (selecionado != null) document.querySelector(`#despachoLista [data-pedido="${selecionado}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }

    document.addEventListener("click", async e => {
        const b = e.target.closest("[data-desp]");
        if (b && b.tagName !== "SELECT") {
            const id = Number(b.dataset.id);
            let r = null;
            if (b.dataset.desp === "urgente") {
                if (!await ui.confirmar({ titulo: "Pedido urgente", texto: `Tornar o pedido #${id} urgente? Ele passa na frente da fila e no tráfego.`, confirmar: "Tornar urgente" })) return;
                r = await tornarUrgente(id);
            }
            if (b.dataset.desp === "liberar") r = await liberar(id);
            if (b.dataset.desp === "segurar") {
                const v = await ui.formulario({ titulo: `Segurar o pedido #${id}`, confirmar: "Segurar", texto: "Ele fica na fila, mas nenhum Atta sai para ele antes da hora. Solte quando quiser.",
                    campos: [{ nome: "min", rotulo: "Por quanto tempo", tipo: "radio", valor: "30", opcoes: [["15", "15 min"], ["30", "30 min"], ["60", "1 h"], ["120", "2 h"], ["240", "4 h"]] },
                             { nome: "motivo", rotulo: "Motivo (aparece no pedido)", max: 120, placeholder: "Ex.: posto em setup até as 14h" }] });
                if (!v) return;
                r = await segurar(id, Number(v.min), v.motivo || "");
                if (r.ok) ui.aviso(`Pedido #${id} segurado até ${hhmm(agora() + Number(v.min) * 60000)}.`, "sucesso");
            }
            if (b.dataset.desp === "soltar") { r = await segurar(id, 0); if (r.ok) ui.aviso(`Pedido #${id} solto: volta para a fila agora.`, "sucesso"); }
            if (b.dataset.desp === "trocarAtta") {
                const p = lista.find(x => x.id === id);
                if (!p) return;
                const ids = Object.keys(agvs).sort((a, c) => a.localeCompare(c, "pt-BR", { numeric: true })).filter(x => x !== p.agv);
                const opcoes = [["", "Automático (o despachante escolhe)"]].concat(ids.map(x => {
                    const a = agvs[x], cat = typeof categoriaEstadoAGV === "function" ? categoriaEstadoAGV(a) : { texto: "" };
                    return [x, `AGV ${x}${a.nome ? " · " + a.nome : ""}`, String(cat.texto || "").toLowerCase()];
                }));
                const v = await ui.formulario({ titulo: `Trocar o Atta do pedido #${id}`, confirmar: "Trocar",
                    texto: p.agv ? `Hoje está prometido ao ${p.agv}, que ainda não começou. Ele sai da fila do ${p.agv} e vai para o escolhido. Missão começada nunca é interrompida.` : "O pedido fica só com o Atta escolhido (ou volta para o automático).",
                    campos: [{ nome: "agv", rotulo: "Atta", tipo: "radio", opcoes,
                        valor: p.agvFixo && p.agvFixo !== p.agv ? p.agvFixo : (ids.find(x => typeof DespachoTorre !== "undefined" && DespachoTorre.grupoDe(agvs[x]) === "livre") || "") },
                             { nome: "motivo", rotulo: "Motivo (fica no histórico)", max: 120, placeholder: "Ex.: o V2 está mais perto" }] });
                if (!v) return;
                r = await trocarAtta(id, v.agv || null, v.motivo || "");
                if (r.ok) ui.aviso(v.agv ? `Pedido #${id} passou para o ${v.agv}.` : `Pedido #${id} voltou para o automático.`, "sucesso");
            }
            if (b.dataset.desp === "pronto") {
                if (!await ui.confirmar({ titulo: "Marcar pronto", texto: `O almoxarifado terminou o pedido #${id}? Ele entra na fila e um Atta vai buscar.`, confirmar: "Marcar pronto" })) return;
                r = await marcarPronto(id);
            }
            if (b.dataset.desp === "cancelar") {
                if (!await ui.confirmar({ titulo: "Cancelar pedido", texto: `Cancelar o pedido #${id}?`, confirmar: "Cancelar pedido", perigo: true })) return;
                r = await cancelar(id);
            }
            if (b.dataset.desp === "finais") { mostrarFinais = !mostrarFinais; desenhar(); return; }
            if (r && !r.ok) ui.aviso(r.erro, "erro");
            desenhar();
            return;
        }
        const art = e.target.closest("#despachoLista .desp-pedido");
        if (art) {
            selecionado = Number(art.dataset.pedido) === selecionado ? null : Number(art.dataset.pedido);
            desenhar();
            renderizarMapa();
        }
    });
    document.addEventListener("change", async e => {
        const s = e.target.closest("select[data-desp='prioridade']");
        if (!s) return;
        const r = await alterarPrioridade(Number(s.dataset.id), Number(s.value));
        if (!r.ok) ui.aviso(r.erro, "erro");
        s.blur();
        desenhar();
    });
    document.getElementById("btnDespachoPedir")?.addEventListener("click", pedirPeloDespacho);
    // 0.26: onde está?
    let timerBusca = null;
    document.getElementById("despachoBusca")?.addEventListener("input", e => { clearTimeout(timerBusca); const v = e.target.value; timerBusca = setTimeout(() => buscarOndeEsta(v), 300); });
    document.addEventListener("click", e => {
        const b = e.target.closest("[data-achado]");
        if (!b) return;
        const id = Number(b.dataset.achado);
        if (lista.some(p => p.id === id)) {
            selecionado = id;
            if (!ESTADOS_ATIVOS.includes(lista.find(p => p.id === id).estado)) mostrarFinais = true;
            desenhar(); renderizarMapa();
            document.querySelector(`#despachoLista [data-pedido="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
        }
    });

    /* ---------------- mapa do Despacho ---------------- */

    function renderizarMapa(abrindo) {
        const container = document.getElementById("mapaDespacho");
        if (!container || typeof MapaSVG === "undefined") return;
        if (!mapa) {
            mapa = MapaSVG.criar(container, { rota: true, rastro: false, outros: true, mostrarTags: false, nome: "despacho" });
            mapa.sobreposicao = desenharPostos;
        }
        const planta = plantaPublicada();
        if (mapa.planta !== planta || abrindo) {
            mapa.ajustado = false;
            mapa.definirPlanta(planta);
        }
        const p = lista.find(x => x.id === selecionado) || null;
        const agvDoPedido = p && p.agv ? agvs[p.agv] : null;
        mapa.agvs = marcadoresAgvs(agvDoPedido, 100);
        avisarForaDoMapa(planta);
        const rota = agvDoPedido && (agvDoPedido.missaoAtual === p.missao || agvDoPedido.missaoCarregada === p.missao) ? rotaDoAGV(agvDoPedido) : null;
        mapa.rota = rota;
        const destinos = new Set();
        if (p) {
            const m = missaoPorId(p.missao);
            (m?.etapas || []).filter(e => e.tipo === "IR_PARA").forEach(e => {
                const c = Planta.candidatosDestino(planta, e.destino);
                (c?.nos || []).forEach(n => destinos.add(n.id));
            });
        }
        mapa.destinos = destinos;
        mapa.desenhar();
        ultimoCompleto = performance.now();
        // 0.42.1: os Atta andam a cada quadro (~25 por segundo, só a camada deles);
        // a planta, a rota e os postos, uma vez por segundo
        if (!animacao && visivel()) {
            let ultimo = 0;
            const quadro = agora => {
                if (!visivel() || !mapa) { animacao = null; return; }
                // com a rota de um pedido na tela, ela acompanha o Atta mais de perto
                if (agora - ultimoCompleto >= (mapa.rota ? 300 : 1000)) renderizarMapa();
                else if (agora - ultimo >= 40) {
                    const dt = ultimo ? Math.min(200, agora - ultimo) : 40;
                    const p2 = lista.find(x => x.id === selecionado) || null;
                    mapa.agvs = marcadoresAgvs(p2 && p2.agv ? agvs[p2.agv] : null, dt);
                    mapa.desenharAgvs();
                    ultimo = agora;
                }
                animacao = requestAnimationFrame(quadro);
            };
            animacao = requestAnimationFrame(quadro);
        }
    }
    let ultimoCompleto = 0;
    function marcadoresAgvs(agvDoPedido, dt) {
        return Object.values(agvs).map(agv => {
            if (typeof Manutencao !== "undefined" && Manutencao.foraDaLinha(agv)) return null;
            const pose = typeof poseEstimadaAGV === "function" ? poseSuavizada(agv, poseEstimadaAGV(agv), dt) : null;
            if (!pose) return null;
            const cat = categoriaEstadoAGV(agv);
            return Object.assign({}, pose, { id: agv.id, rotulo: `AGV ${agv.id}${cat.chave === "manutencao" ? " · MANUTENÇÃO" : ""}`, destaque: agv === agvDoPedido, estado: cat.chave,
                carga: typeof garraCarregada === "function" && garraCarregada(agv), modulo: typeof Modelos !== "undefined" ? Modelos.modulo(agv) : null, manutencao: cat.chave === "manutencao" });
        }).filter(Boolean);
    }

    // AGVs que não aparecem no mapa, e por quê (sem isso parece que o mapa está quebrado)
    function avisarForaDoMapa(planta) {
        const caixa = document.getElementById("despachoForaDoMapa");
        if (!caixa) return;
        const desenhados = new Set((mapa?.agvs || []).map(a => a.id));
        const fora = Object.values(agvs).filter(a => !desenhados.has(a.id)).map(a => {
            const porque = typeof Manutencao !== "undefined" && Manutencao.foraDaLinha(a) ? "em manutenção, fora da linha" : !a.online ? "offline"
                : !a.posicaoConhecida || !a.pontoAtual ? "sem posição: use Informar posição"
                : `está em ${a.pontoAtual}, que não existe na planta publicada`;
            return `<li><b>AGV ${esc(a.id)}</b> · ${esc(porque)}</li>`;
        });
        const html = fora.length ? `<div class="desp-fora-titulo">Fora do mapa</div><ul>${fora.join("")}</ul>` : "";
        if (caixa.dataset.html !== html) { caixa.dataset.html = html; caixa.innerHTML = html; caixa.hidden = !html; }
    }

    // Postos no mapa: nome e quantos pedidos esperando
    function desenharPostos(m, grupo, { Y, px, tema }) {
        const t = tema || MapaSVG.tema();
        const planta = m.planta;
        postosAtuais().forEach(posto => {
            const no = posto.ponto ? (Planta.noPorId(planta, posto.ponto) || Planta.acessosDaEstacao(planta, posto.ponto)?.[0]) : null;
            if (!no) return;
            const n = lista.filter(p => p.posto === posto.id && ESTADOS_ATIVOS.includes(p.estado)).length;
            const urg = lista.some(p => p.posto === posto.id && p.urgente && ESTADOS_ATIVOS.includes(p.estado));
            const texto = `${posto.id}${n ? ` · ${n}` : ""}`;
            const largura = px(12 + texto.length * 7);
            // à esquerda do ponto (em cima fica o nome da máquina, à direita o id do ponto)
            const x = no.x - px(16) - largura / 2, y = Y(no.y);
            MapaSVG.el("rect", { x: x - largura / 2, y: y - px(11), width: largura, height: px(20), rx: px(10),
                fill: n ? (urg ? t.red : t.accent) : t.card, stroke: n ? "none" : t.borda, "stroke-width": px(1) }, grupo);
            const el = MapaSVG.el("text", { x, y: y + px(4), "text-anchor": "middle", "font-size": px(11), "font-weight": 700,
                fill: n ? "#fff" : t.texto, "pointer-events": "none" }, grupo);
            el.textContent = texto;
        });
    }

    return {
        iniciar, abrir, desenhar, acordar,
        lista: () => lista.slice(), lider: () => Object.assign({}, lider), sessao: SESSAO,
        criar, criarProgramado, tornarUrgente, alterarPrioridade, cancelar, liberar, segurar, trocarAtta, seguradoAte, resumoTorre, selecionar, esperaConfirmacao,
        // 0.40
        criarPreparo, marcarPronto, marcarFalta, adiar, linhaParada, urgentesAbertos, htmlFaixaUrgentes, desenharFaixas, criarOrdemFrota,
        aoStatusMissao, aoEventoMissao, aoRemoverDaFila, ouvir: f => ouvintes.add(f),
        nomeMissao, textoEstado, corEstado, faltam, textoTempo, porQue, nomePrioridade, postos: postosAtuais,
        ESTADOS_ATIVOS, pinLocal,
        // 0.26 (0.41: linha parada, urgente e reposição também; PIN só na memória)
        guardados, reenviarGuardados, linhaCarga, ondeEsta, buscarOndeEsta, cargaDe,
        guardar, esperaPin, darPinGuardado, descartarGuardado, recusados, verRecusado, nomeGuardado, erroDeRede, semInternet, PIN_VALIDO
    };
})();
