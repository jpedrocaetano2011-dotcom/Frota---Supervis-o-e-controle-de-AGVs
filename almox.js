/* ============================================================
   ALMOXARIFADO (0.39): abastecimento por bandejas
   ============================================================
   O posto de reposição pede bandejas pelo tablet (com os part numbers que
   acabaram). O almoxarifado monta a viagem num carrinho de rota parado numa
   vaga, na ordem de entrega: a primeira bandeja que entra por trás é a
   primeira que sai. "Carrinho pronto" libera a viagem: o despachante cria
   as missões VG<viagem>-<n> e manda todas juntas para a fila de um Atta:
     0      pega o carrinho na vaga (confere a tag)
     1..k   um por posto: encosta uma vez por bandeja daquele posto
     k+1    devolve o carrinho na mesma vaga (com as vazias)
   Cadastros: circuitos (milk run), carrinhos de rota e vagas.
   0.40: a FILA DE PREPARO junta tudo o que o almoxarifado prepara, de todos os
   modos em uso: as bandejas da reposição, as caixas da transferência (mesma
   viagem do carrinho de rota, com outra parada no posto) e os carrinhos da
   troca (pedido "preparando" que espera o "pronto"). Ordem: linha parada,
   urgente, hora de saída. Dá para fazer fora de ordem (com aviso), marcar
   "falta material" (o posto vê) e, no urgente, viagem expressa ou "primeira
   da próxima". Cada vaga pode ser de um supermercado.
   Dados: na nuvem (tabelas circuitos, carrinhos_rota, vagas, reposicoes,
   viagens) ou, sem nuvem, neste navegador (localStorage "almoxFrota").
*/
const Almox = (function () {
    "use strict";

    const esc = t => ui.escapar(String(t ?? ""));
    const agora = () => Date.now();
    const CHAVE = "almoxFrota";
    const CORES = [["amarelo", "Amarelo", "#F5C431"], ["rosa", "Rosa", "#F08CC8"], ["azul", "Azul", "#6FA8F0"], ["laranja", "Laranja", "#F39A4C"],
                   ["vermelho", "Vermelho", "#F06A6A"], ["branco", "Branco", "#E9EDF2"], ["verde", "Verde", "#7ED39A"], ["roxo", "Roxo", "#B79CF0"], ["cinza", "Cinza", "#AEB8C4"]];
    const COR_CARTAO = Object.fromEntries(CORES.map(([k, , h]) => [k, h]));
    const PALETA_POSTO = ["#2F6FD6", "#D8701F", "#2FA36B", "#C2417A", "#7A5AC8", "#0E8C99", "#8A6A1E", "#5C6B7F", "#B5452E", "#3B7A2E", "#6A4BB5", "#9C2F6B"];
    const ESTADOS_VAGA = { livre: ["Livre", "e-livre"], montando: ["Montando", "e-montando"], pronto: ["Pronto", "e-pronto"], na_rua: ["Na rua", "e-rua"], vazias: ["Chegou com vazias", "e-vazias"] };
    const RE_MISSAO = /^VG(\d+)-(\d+)$/;
    // tempo encostado em cada encosto: a bandeja rola ~1 m pelo rolete freio e as vazias entram (ajustar no piloto)
    const ESPERA_ENCOSTO_S = 6;

    let d = { circuitos: [], carrinhos: [], vagas: [], reposicoes: [], viagens: [], retiradas: {} };
    let carregado = false, carregando = null, ultimaCarga = 0;
    const ouvintes = new Set();

    /* ========================================================
       DADOS
       ======================================================== */

    const naNuvem = () => Boolean(window.Nuvem && Nuvem.emNuvem && Nuvem.emNuvem() && Nuvem.empresa && Nuvem.empresa());
    const papel = () => (window.Nuvem && Nuvem.papel ? Nuvem.papel() : "admin");
    const podeMontar = () => !window.Nuvem || !Nuvem.emNuvem || !Nuvem.emNuvem() || ["admin", "operador", "almoxarifado", "fornecedor"].includes(papel());
    const podeCadastrar = () => !window.Nuvem || !Nuvem.pode || Nuvem.pode("operar");
    const ms = v => (v ? Date.parse(v) : null);

    function lerLocal() {
        try {
            const x = JSON.parse(localStorage.getItem(CHAVE) || "null");
            if (x && typeof x === "object") return Object.assign({ circuitos: [], carrinhos: [], vagas: [], reposicoes: [], viagens: [], retiradas: {}, seqR: 0, seqV: 0 }, x);
        } catch (e) { /* ignora */ }
        return { circuitos: [], carrinhos: [], vagas: [], reposicoes: [], viagens: [], retiradas: {}, seqR: 0, seqV: 0 };
    }
    function gravarLocal(x) {
        try { localStorage.setItem(CHAVE, JSON.stringify(x)); } catch (e) { /* sem espaço */ }
        d = x;
        avisar();
    }
    function avisar() { ouvintes.forEach(f => { try { f(); } catch (e) { console.error(e); } }); }

    const circuitoDoBanco = x => ({ id: x.id, nome: x.nome, postos: x.postos || [], programados: x.programados || [], cadaMin: x.cada_min, primeira: x.primeira, ultima: x.ultima, ativo: x.ativo !== false });
    const carrinhoDoBanco = x => ({ id: x.id, nome: x.nome || "", tag: x.tag || "", niveis: x.niveis || 2, porNivel: x.por_nivel || 2, ativo: x.ativo !== false });
    const vagaDoBanco = x => ({ id: x.id, nome: x.nome, ponto: x.ponto || "", ordem: x.ordem || 0, carrinho: x.carrinho || "", estado: x.estado || "livre", viagem: x.viagem || null, vazias: x.vazias || 0, supermercado: x.supermercado || "" });
    const reposicaoDoBanco = x => ({ id: Number(x.id), posto: x.posto, origem: x.origem, bandejas: x.bandejas, itens: Array.isArray(x.itens) ? x.itens : [], urgente: Boolean(x.urgente),
        estado: x.estado, viagem: x.viagem ? Number(x.viagem) : null, motivo: x.motivo || "", criadoPor: x.criado_por_nome || "", criadoEm: ms(x.criado_em), entregueEm: ms(x.entregue_em),
        modo: x.modo || "reposicao", fluxo: x.fluxo || "", parada: Boolean(x.parada), paradaEm: ms(x.parada_em), paradaFim: ms(x.parada_fim), paradaPor: x.parada_por_nome || "",
        falta: x.falta || "", faltaEm: ms(x.falta_em), primeira: Boolean(x.primeira), vaziasEm: ms(x.vazias_em) });
    const viagemDoBanco = x => ({ id: Number(x.id), circuito: x.circuito || "", saidaPrevista: ms(x.saida_prevista), vaga: x.vaga, carrinho: x.carrinho, estado: x.estado, expressa: Boolean(x.expressa),
        fila: Array.isArray(x.fila) ? x.fila : [], entregues: x.entregues || 0, agv: x.agv || null, pedidos: (x.pedidos || []).map(Number), vazias: x.vazias || 0, motivo: x.motivo || "",
        criadoEm: ms(x.criado_em), prontoEm: ms(x.pronto_em), saiuEm: ms(x.saiu_em), concluidaEm: ms(x.concluida_em),
        recolher: Array.isArray(x.recolher) ? x.recolher : [], retirada: Boolean(x.retirada),
        encostos: Object.fromEntries(Object.entries(x.encostos && typeof x.encostos === "object" ? x.encostos : {}).map(([k, t]) => [k, ms(t)])) });

    async function carregar(forcar) {
        if (!naNuvem()) {
            d = lerLocal();
            carregado = true;
            avisar();
            return d;
        }
        if (carregando && !forcar) return carregando;
        carregando = (async () => {
            const c = Nuvem.cliente(), id = Nuvem.empresa().id;
            const desde = new Date(agora() - 62 * 86400000).toISOString();
            const [ci, ca, va, re, vi, rt] = await Promise.all([
                c.from("circuitos").select("*").eq("empresa_id", id).order("id"),
                c.from("carrinhos_rota").select("*").eq("empresa_id", id).order("id"),
                c.from("vagas").select("*").eq("empresa_id", id).order("ordem").order("id"),
                c.from("reposicoes").select("*").eq("empresa_id", id).or(`estado.in.(aberto,no_carrinho,na_rua),criado_em.gte.${desde}`).order("id").limit(5000),
                c.from("viagens").select("*").eq("empresa_id", id).or(`estado.in.(montando,pronto,na_rua),criado_em.gte.${desde}`).order("id").limit(3000),
                c.from("retiradas_postos").select("posto, ultima").eq("empresa_id", id)
            ]);
            // sem as tabelas (banco antes da 0.39): fica vazio, sem erro na tela
            if (!ci.error) d.circuitos = ci.data.map(circuitoDoBanco);
            if (!ca.error) d.carrinhos = ca.data.map(carrinhoDoBanco);
            if (!va.error) d.vagas = va.data.map(vagaDoBanco);
            if (!re.error) d.reposicoes = re.data.map(reposicaoDoBanco);
            if (!vi.error) d.viagens = vi.data.map(viagemDoBanco);
            if (!rt.error) d.retiradas = Object.fromEntries((rt.data || []).map(x => [x.posto, ms(x.ultima)]));
            carregado = true;
            ultimaCarga = agora();
            avisar();
            return d;
        })().finally(() => { carregando = null; });
        return carregando;
    }

    const circuitos = () => d.circuitos;
    const carrinhos = () => d.carrinhos;
    const vagas = () => d.vagas.slice().sort((a, b) => (a.ordem - b.ordem) || a.id.localeCompare(b.id));
    const reposicoes = () => d.reposicoes;
    const viagens = () => d.viagens;
    const viagemPorId = id => d.viagens.find(v => v.id === Number(id)) || null;
    const circuito = id => d.circuitos.find(c => c.id === id) || null;
    const carrinho = id => d.carrinhos.find(c => c.id === id) || null;
    const capacidade = idCarrinho => { const c = carrinho(idCarrinho); return c ? c.niveis * c.porNivel : 4; };
    const postosAtuais = () => (window.Nuvem ? Nuvem.postos() : []) || [];
    const posto = id => postosAtuais().find(p => p.id === id) || null;
    const nomePosto = id => posto(id)?.nome || id;
    // postos com fluxo que sai em viagem do carrinho de rota (reposição ou transferência)
    const fluxoViagem = p => (p && (p.fluxos || []).find(f => f.modo === "reposicao")) || (p && (p.fluxos || []).find(f => f.modo === "transferencia")) || null;
    const postosDeViagem = () => postosAtuais().filter(p => p.ativo !== false && fluxoViagem(p));
    const supermercadoDe = r => { const p = posto(r.posto); const f = p && ((p.fluxos || []).find(x => x.id === r.fluxo) || fluxoViagem(p)); return f ? f.de || "" : ""; };
    function corPosto(id) {
        const lista = postosDeViagem().map(p => p.id).sort();
        const i = Math.max(0, lista.indexOf(id));
        return PALETA_POSTO[i % PALETA_POSTO.length];
    }
    const erroDe = e => (window.Nuvem && Nuvem.traduzirErro ? Nuvem.traduzirErro(e) : (e?.message || String(e)));

    /* ---------- 0.42: a retirada periódica das vazias (o relógio de cada posto) ----------
       Todo encosto no posto (entrega ou só recolher) zera o relógio. Vencido (ou vencendo em
       até 10 min), o posto entra na próxima viagem que ficar pronta, depois das entregas, com
       no máximo uma bandeja vazia por encosto. Sem carrinho pronto, o despachante manda um
       carrinho vazio só para recolher. Vale nos turnos do calendário e para nos intervalos. */
    const RETIRADA_ANTES_MIN = 10;
    const fluxoReposicao = p => (p && (p.fluxos || []).find(f => f.modo === "reposicao")) || null;
    // o intervalo (min) da retirada do posto; 0 = desligada (ou o posto não é de reposição)
    function retiradaMin(idOuPosto) {
        const p = typeof idOuPosto === "string" ? posto(idOuPosto) : idOuPosto;
        if (!p || p.ativo === false) return 0;
        const f = fluxoReposicao(p);
        if (!f) return 0;
        return typeof Fluxos !== "undefined" && Fluxos.retiradaDoFluxo ? Fluxos.retiradaDoFluxo(f) : 30;
    }
    const calendario = () => (typeof Calendario !== "undefined" && Calendario.atual ? Calendario.atual() : null);
    function retiradaValendo(idPosto, t = agora()) {
        const c = calendario();
        if (!c) return true;
        if (Calendario.intervaloAgora && Calendario.intervaloAgora(c, t, idPosto)) return false;
        return !(c.turnos || []).length || Boolean(Calendario.turnoAgora(c, t));
    }
    // de quando conta o relógio: o último encosto, nunca antes do começo do turno de agora
    function inicioDoRelogio(idPosto, t = agora()) {
        const c = calendario();
        const turno = c && (c.turnos || []).length ? Calendario.turnoAgora(c, t) : null;
        let ini = turno && turno.inicioMs ? turno.inicioMs : 0;
        if (!ini) { const m = new Date(t); m.setHours(0, 0, 0, 0); ini = m.getTime(); }
        return Math.max(d.retiradas[idPosto] || 0, ini);
    }
    // quando vence a retirada do posto (ms), ou null (desligada ou fora do turno)
    function vencimentoRetirada(idPosto, t = agora()) {
        const m = retiradaMin(idPosto);
        if (!m || !retiradaValendo(idPosto, t)) return null;
        return inicioDoRelogio(idPosto, t) + m * 60000;
    }
    // o posto já está numa viagem que ainda vai passar nele?
    function postoEmViagem(idPosto, menos = null) {
        return d.viagens.some(v => v.id !== menos && ["montando", "pronto", "na_rua"].includes(v.estado)
            && ((v.recolher || []).includes(idPosto) || (v.fila || []).some(b => b.posto === idPosto)) && !(v.encostos || {})[idPosto]);
    }
    // os postos para recolher: relógio vencido ou vencendo até "ate", do mais atrasado para o menos
    function postosParaRecolher({ sup = "", excluir = [], max = 4, ate = agora() + RETIRADA_ANTES_MIN * 60000, menos = null } = {}) {
        const fora = new Set(excluir);
        return postosAtuais().filter(p => p.ativo !== false && fluxoReposicao(p) && !fora.has(p.id))
            .map(p => ({ p, vence: vencimentoRetirada(p.id) }))
            .filter(x => x.vence != null && x.vence <= ate && !postoEmViagem(x.p.id, menos))
            .filter(x => { const s = fluxoReposicao(x.p).de || ""; return !sup || !s || s === sup; })
            .sort((a, b) => a.vence - b.vence)
            .slice(0, Math.max(0, max))
            .map(x => x.p.id);
    }
    // a ordem das paradas só de retirada: a do circuito do posto, senão a do código
    function ordenarRetirada(ids) {
        const pos = id => { for (const c of d.circuitos) { const i = (c.postos || []).indexOf(id); if (i >= 0) return i; } return 100; };
        return ids.slice().sort((a, b) => (pos(a) - pos(b)) || String(a).localeCompare(String(b), "pt-BR", { numeric: true }));
    }
    // ao ficar pronto: os postos que só recolhem (cabem: capacidade − encostos de entrega)
    function recolherPara(vaga, fila, idCarrinho, menos = null) {
        const lugares = capacidade(idCarrinho) - (fila || []).length;
        if (lugares <= 0) return [];
        return ordenarRetirada(postosParaRecolher({ sup: vaga?.supermercado || "", excluir: (fila || []).map(b => b.posto), max: lugares, menos }));
    }
    // os postos com o relógio vencido que nenhuma viagem cobre (para o aviso e para a viagem só de retirada)
    const vencidosSemViagem = (sup = "", folgaMin = 0) => postosParaRecolher({ sup, max: 99, ate: agora() - folgaMin * 60000 });

    // ---------- cadastros (circuitos, carrinhos, vagas) ----------
    async function salvarCadastro(tabela, item, idAntigo) {
        const lista = { circuitos: "circuitos", carrinhos_rota: "carrinhos", vagas: "vagas" }[tabela];
        if (naNuvem()) {
            const c = Nuvem.cliente(), emp = Nuvem.empresa().id;
            if (idAntigo && idAntigo !== item.id) {
                const { error } = await c.from(tabela).delete().eq("empresa_id", emp).eq("id", idAntigo);
                if (error) throw error;
            }
            const linha = tabela === "circuitos"
                ? { empresa_id: emp, id: item.id, nome: item.nome, postos: item.postos, programados: item.programados, cada_min: item.cadaMin, primeira: item.primeira, ultima: item.ultima, ativo: item.ativo }
                : tabela === "carrinhos_rota"
                ? { empresa_id: emp, id: item.id, nome: item.nome, tag: item.tag, niveis: item.niveis, por_nivel: item.porNivel, ativo: item.ativo }
                : { empresa_id: emp, id: item.id, nome: item.nome, ponto: item.ponto, ordem: item.ordem, supermercado: item.supermercado || "" };
            const { error } = await c.from(tabela).upsert(linha);
            if (error) throw error;
            await carregar(true);
            return true;
        }
        const x = lerLocal();
        const atual = x[lista].find(o => o.id === (idAntigo || item.id));
        x[lista] = x[lista].filter(o => o.id !== item.id && o.id !== idAntigo);
        x[lista].push(tabela === "vagas" ? Object.assign({ carrinho: "", estado: "livre", viagem: null, vazias: 0 }, atual || {}, item) : item);
        gravarLocal(x);
        return true;
    }
    async function removerCadastro(tabela, id) {
        const lista = { circuitos: "circuitos", carrinhos_rota: "carrinhos", vagas: "vagas" }[tabela];
        if (naNuvem()) {
            const { error } = await Nuvem.cliente().from(tabela).delete().eq("empresa_id", Nuvem.empresa().id).eq("id", id);
            if (error) throw error;
            await carregar(true);
            return true;
        }
        const x = lerLocal();
        x[lista] = x[lista].filter(o => o.id !== id);
        gravarLocal(x);
        return true;
    }

    // ---------- pedidos de reposição ----------
    // opcoes: { fluxo, urgente, pin } (0.40). Urgente pelo tablet pede o PIN do líder.
    async function pedirReposicao(idPosto, bandejas, itens, origem = "tablet", idem = null, opcoes = {}) {
        bandejas = Math.max(1, Math.min(4, Math.round(Number(bandejas) || 1)));
        itens = (itens || []).slice(0, 40).map(i => ({ pn: String(i.pn || "").slice(0, 30), cor: i.cor || "", nome: String(i.nome || "").slice(0, 60) }));
        const urgente = Boolean(opcoes.urgente);
        if (urgente && typeof Configuracao !== "undefined") {
            const lim = Configuracao.valor("urgentesPorTurno", posto(idPosto));
            if (lim && urgentesNoTurno(idPosto) >= lim) return { ok: false, erro: `Limite de ${lim} pedidos urgentes por turno neste posto. Fale com o líder (linha parada não conta).` };
        }
        try {
            if (naNuvem()) {
                // 0.41: sem internet, o tablet guarda (com a hora do pedido); o PIN fica só na memória
                const D = typeof Despacho !== "undefined" ? Despacho : null;
                const pin = opcoes.pin ?? null;
                const podeGuardar = Boolean(opcoes.guardarSemInternet && D && D.guardar) && (pin == null || D.PIN_VALIDO.test(String(pin)));
                const guardarAgora = () => {
                    const g = D.guardar({ tipo: "reposicao", idem: idem || undefined, posto: idPosto, fluxo: opcoes.fluxo || "", bandejas, itens, urgente, pin, rotulo: opcoes.rotulo || "" });
                    return { ok: false, guardado: true, chave: g.idem, erro: `Sem internet: o pedido${urgente ? " urgente" : ""} ficou guardado às ${new Date(g.em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} e vai ao almoxarifado quando a conexão voltar${pin != null ? " (a nuvem confere o PIN)" : ""}.${urgente ? " Se for urgente mesmo, chame o almoxarifado por rádio." : ""}` };
                };
                if (D && D.semInternet && D.semInternet()) {
                    if (podeGuardar) return guardarAgora();
                    return { ok: false, erro: "Sem internet agora. Tente de novo quando a conexão voltar." };
                }
                let resp;
                try {
                    resp = await Nuvem.cliente().rpc("pedir_reposicao", { p_empresa: Nuvem.empresa().id, p_posto: idPosto, p_bandejas: bandejas, p_itens: itens, p_idem: idem, p_origem: origem,
                        p_fluxo: opcoes.fluxo || "", p_urgente: urgente, p_pin: pin });
                } catch (e) { resp = { error: e }; }
                const { data, error } = resp;
                if (error && podeGuardar && D.erroDeRede(error)) { if (typeof Conexao !== "undefined") Conexao.checar(); return guardarAgora(); }
                if (error) return { ok: false, erro: erroDe(error) };
                if (data?.erro) return { ok: false, erro: data.erro };
                await carregar(true);
                return { ok: true, juntou: Boolean(data?.juntou), reposicao: data?.reposicao ? reposicaoDoBanco(data.reposicao) : null };
            }
            const p = posto(idPosto);
            if (!p) return { ok: false, erro: `O posto ${idPosto} não existe.` };
            const f = (p.fluxos || []).find(x => x.id === opcoes.fluxo && ["reposicao", "transferencia"].includes(x.modo)) || fluxoViagem(p);
            if (!f) return { ok: false, erro: `O posto ${p.nome || idPosto} não tem fluxo de reposição nem de transferência.` };
            if (urgente) {
                if (!p.permiteUrgente) return { ok: false, erro: "Este posto não aceita pedido urgente." };
                if (opcoes.pin != null && String(opcoes.pin) !== Despacho.pinLocal()) return { ok: false, erro: "PIN não confere." };
            }
            const x = lerLocal();
            const aberto = x.reposicoes.find(r => r.posto === idPosto && r.estado === "aberto" && (r.modo || "reposicao") === f.modo);
            if (aberto) {
                const chaves = new Set(aberto.itens.map(i => i.pn));
                itens.forEach(i => { if (!chaves.has(i.pn)) aberto.itens.push(i); });
                aberto.bandejas = Math.max(aberto.bandejas, bandejas);
                if (["programacao", "vazias"].includes(aberto.origem)) aberto.origem = origem;
                if (urgente) aberto.urgente = true;
                gravarLocal(x);
                return { ok: true, juntou: true, reposicao: aberto };
            }
            const nova = { id: ++x.seqR, posto: idPosto, origem, bandejas, itens, urgente, estado: "aberto", viagem: null, motivo: "",
                           criadoPor: origem === "tablet" ? `Posto ${idPosto}` : "Almoxarifado", criadoEm: agora(), entregueEm: null,
                           modo: f.modo, fluxo: f.id, parada: false, paradaEm: null, paradaFim: null, paradaPor: "", falta: "", faltaEm: null, primeira: false };
            x.reposicoes.push(nova);
            gravarLocal(x);
            return { ok: true, reposicao: nova };
        } catch (e) {
            return { ok: false, erro: erroDe(e) };
        }
    }
    async function cancelarReposicao(id, motivo = "") {
        try {
            if (naNuvem()) {
                const { error } = await Nuvem.cliente().rpc("cancelar_reposicao", { p_empresa: Nuvem.empresa().id, p_id: id, p_motivo: motivo });
                if (error) return { ok: false, erro: erroDe(error) };
                await carregar(true);
                return { ok: true };
            }
            const x = lerLocal();
            const r = x.reposicoes.find(o => o.id === id);
            if (!r) return { ok: false, erro: "Pedido não encontrado." };
            if (!["aberto", "no_carrinho"].includes(r.estado)) return { ok: false, erro: "Este pedido já saiu." };
            r.estado = "cancelado"; r.motivo = motivo;
            gravarLocal(x);
            return { ok: true };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }

    // urgentes deste posto no turno atual (reposições + pedidos), para o limite por turno.
    // A mesma conta do banco (urgentes_no_turno): linha parada e cancelados não contam.
    function urgentesNoTurno(idPosto) {
        const ini = typeof Calendario !== "undefined" && Calendario.inicioDoTurno ? Calendario.inicioDoTurno(agora()) : (() => { const t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime(); })();
        const rs = d.reposicoes.filter(r => r.posto === idPosto && r.urgente && !r.parada && r.estado !== "cancelado" && r.criadoEm >= ini).length;
        const ps = typeof Despacho !== "undefined" ? Despacho.lista().filter(p => p.posto === idPosto && p.urgente && !p.parada && p.estado !== "cancelado" && (p.urgenteEm || p.criadoEm || 0) >= ini).length : 0;
        return rs + ps;
    }

    // Linha parada num fluxo de viagem: o pedido aberto do posto vai para o topo (ou nasce um, de 1 bandeja)
    // opcoes (0.41): { guardarSemInternet, rotulo }
    async function linhaParada(idPosto, idFluxo, pin = null, opcoes = {}) {
        try {
            if (naNuvem()) {
                const D = typeof Despacho !== "undefined" ? Despacho : null;
                const podeGuardar = Boolean(opcoes.guardarSemInternet && D && D.guardar) && (pin == null || D.PIN_VALIDO.test(String(pin)));
                const guardarAgora = () => {
                    const g = D.guardar({ tipo: "linha_parada_rep", posto: idPosto, fluxo: idFluxo || "", pin, rotulo: opcoes.rotulo || "" });
                    return { ok: false, guardado: true, chave: g.idem, erro: `Sem internet: a linha parada ficou guardada às ${new Date(g.em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} e o tempo já está contando. Ela entra sozinha quando a conexão voltar (a nuvem confere o PIN). Enquanto isso, chame o almoxarifado por rádio.` };
                };
                if (D && D.semInternet && D.semInternet()) {
                    if (podeGuardar) return guardarAgora();
                    return { ok: false, erro: "Sem internet agora. Chame o almoxarifado por rádio." };
                }
                let resp;
                try { resp = await Nuvem.cliente().rpc("reposicao_linha_parada", { p_empresa: Nuvem.empresa().id, p_posto: idPosto, p_fluxo: idFluxo || "", p_pin: pin }); } catch (e) { resp = { error: e }; }
                const { data, error } = resp;
                if (error && podeGuardar && D.erroDeRede(error)) { if (typeof Conexao !== "undefined") Conexao.checar(); return guardarAgora(); }
                if (error) return { ok: false, erro: erroDe(error) };
                if (data?.erro) return { ok: false, erro: data.erro };
                await carregar(true);
                return { ok: true };
            }
            const p = posto(idPosto);
            if (!p) return { ok: false, erro: `O posto ${idPosto} não existe.` };
            if (!p.permiteUrgente) return { ok: false, erro: "Este posto não aceita pedido urgente." };
            if (pin != null && String(pin) !== Despacho.pinLocal()) return { ok: false, erro: "PIN não confere." };
            const f = (p.fluxos || []).find(x => x.id === idFluxo) || fluxoViagem(p);
            if (!f) return { ok: false, erro: "Este posto não tem fluxo de reposição nem de transferência." };
            const x = lerLocal();
            let r = x.reposicoes.filter(o => o.posto === idPosto && (o.modo || "reposicao") === f.modo && ["aberto", "no_carrinho", "na_rua"].includes(o.estado)).sort((a, b) => a.id - b.id)[0];
            if (r && r.parada) return { ok: false, erro: `A linha parada já está marcada no pedido ${r.id}.` };
            if (!r) {
                r = { id: ++x.seqR, posto: idPosto, origem: "tablet", bandejas: 1, itens: [], urgente: true, estado: "aberto", viagem: null, motivo: "", criadoPor: `Posto ${idPosto}`,
                      criadoEm: agora(), entregueEm: null, modo: f.modo, fluxo: f.id, falta: "", faltaEm: null, primeira: true };
                x.reposicoes.push(r);
            }
            Object.assign(r, { parada: true, paradaEm: agora(), paradaFim: null, paradaPor: pin != null ? "líder (PIN)" : "Almoxarifado", urgente: true, primeira: true });
            gravarLocal(x);
            return { ok: true, reposicao: r };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }
    // Falta material: para o pedido, o posto vê o aviso, fica no histórico. Texto vazio tira o aviso.
    async function faltaReposicao(id, texto) {
        texto = String(texto || "").trim().slice(0, 120);
        try {
            if (naNuvem()) {
                const { error } = await Nuvem.cliente().rpc("reposicao_falta", { p_empresa: Nuvem.empresa().id, p_id: id, p_texto: texto });
                if (error) return { ok: false, erro: erroDe(error) };
                await carregar(true);
                return { ok: true };
            }
            const x = lerLocal();
            const r = x.reposicoes.find(o => o.id === id);
            if (!r || r.estado !== "aberto") return { ok: false, erro: "Só um pedido que ainda não foi para o carrinho." };
            Object.assign(r, { falta: texto, faltaEm: texto ? agora() : null });
            if (texto) { x.faltas = (x.faltas || []).concat([{ reposicao: id, posto: r.posto, texto, em: agora() }]).slice(-500); }
            gravarLocal(x);
            return { ok: true };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }
    // Urgente: vai como a primeira da próxima viagem (ou deixa de ir)
    async function primeiraDaProxima(id, valor = true) {
        try {
            if (naNuvem()) {
                const { error } = await Nuvem.cliente().rpc("reposicao_primeira", { p_empresa: Nuvem.empresa().id, p_id: id, p_valor: Boolean(valor) });
                if (error) return { ok: false, erro: erroDe(error) };
                await carregar(true);
                return { ok: true };
            }
            const x = lerLocal();
            const r = x.reposicoes.find(o => o.id === id);
            if (!r || r.estado !== "aberto") return { ok: false, erro: "Só um pedido que ainda não foi para o carrinho." };
            r.primeira = Boolean(valor);
            gravarLocal(x);
            return { ok: true };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }
    // Viagem expressa: um carrinho só com este pedido, pronto para sair agora
    function vagaParaExpressa(r) {
        const sup = supermercadoDe(r);
        const livre = c => c.ativo && !d.vagas.some(o => o.carrinho === c.id) && !d.viagens.some(x => x.carrinho === c.id && ["na_rua", "pronto"].includes(x.estado));
        const daqui = d.vagas.filter(v => !sup || !v.supermercado || v.supermercado === sup);
        const comCarrinho = daqui.find(v => v.estado === "montando" && v.carrinho && !(viagemDaVaga(v)?.fila || []).length);
        if (comCarrinho) return { vaga: comCarrinho, carrinho: comCarrinho.carrinho };
        const vazia = daqui.find(v => v.estado === "livre");
        const car = d.carrinhos.find(livre);
        return vazia && car ? { vaga: vazia, carrinho: car.id } : null;
    }
    async function viagemExpressa(id) {
        const r = d.reposicoes.find(o => o.id === id);
        if (!r || r.estado !== "aberto") return { ok: false, erro: "Só um pedido que ainda não foi para o carrinho." };
        const alvo = vagaParaExpressa(r);
        if (!alvo) return { ok: false, erro: "Nenhuma vaga livre com carrinho para a viagem expressa. Use “primeira da próxima” ou libere uma vaga." };
        const fila = Array.from({ length: Math.min(r.bandejas, capacidade(alvo.carrinho)) }, () => ({ posto: r.posto, reposicao: r.id }));
        return montar(alvo.vaga.id, { carrinho: alvo.carrinho, circuito: "", saida: null, fila, pronto: true, expressa: true });
    }

    // ---------- montar a viagem ----------
    // fila: [{ posto, reposicao }] na ordem de entrega
    function conferirFila(fila, idCarrinho) {
        if (fila.length > capacidade(idCarrinho)) return `O carrinho ${idCarrinho} leva no máximo ${capacidade(idCarrinho)} bandejas.`;
        const vistos = [];
        let ultimo = null;
        for (const b of fila) {
            if (b.posto !== ultimo && vistos.includes(b.posto)) return `As bandejas do posto ${b.posto} têm de ficar seguidas.`;
            ultimo = b.posto;
            vistos.push(b.posto);
        }
        return null;
    }
    // recolher (0.42): os postos que só recolhem as vazias, depois das entregas
    async function montar(idVaga, { carrinho: idCarrinho, circuito: idCircuito = "", saida = null, fila = [], pronto = false, expressa = false, recolher = [] }) {
        const erro = conferirFila(fila, idCarrinho);
        if (erro) return { ok: false, erro };
        if (pronto && !fila.length) return { ok: false, erro: "O carrinho está vazio." };
        recolher = (recolher || []).filter((p, i, l) => l.indexOf(p) === i && !fila.some(b => b.posto === p)).slice(0, Math.max(0, capacidade(idCarrinho) - fila.length));
        try {
            if (naNuvem()) {
                const { data, error } = await Nuvem.cliente().rpc("montar_viagem", { p_empresa: Nuvem.empresa().id, p_vaga: idVaga, p_carrinho: idCarrinho,
                    p_circuito: idCircuito || "", p_saida: saida ? new Date(saida).toISOString() : null, p_fila: fila, p_pronto: Boolean(pronto), p_expressa: Boolean(expressa),
                    p_recolher: recolher });
                if (error) return { ok: false, erro: erroDe(error) };
                await carregar(true);
                return { ok: true, viagem: data?.viagem ? viagemDoBanco(data.viagem) : null };
            }
            const x = lerLocal();
            const v = x.vagas.find(o => o.id === idVaga);
            if (!v) return { ok: false, erro: `A vaga ${idVaga} não existe.` };
            if (v.estado === "na_rua") return { ok: false, erro: "O carrinho desta vaga está na rua." };
            if (!x.carrinhos.some(c => c.id === idCarrinho)) return { ok: false, erro: `O carrinho ${idCarrinho} não existe.` };
            if (x.vagas.some(o => o.id !== idVaga && o.carrinho === idCarrinho)) return { ok: false, erro: `O carrinho ${idCarrinho} está em outra vaga.` };
            let via = v.viagem ? x.viagens.find(o => o.id === v.viagem && ["montando", "pronto"].includes(o.estado)) : null;
            const ids = fila.map(b => b.reposicao).filter(Boolean);
            if (x.reposicoes.some(r => ids.includes(r.id) && (!["aberto", "no_carrinho"].includes(r.estado) || (r.viagem && via && r.viagem !== via.id) || (r.viagem && !via))))
                return { ok: false, erro: "Um dos pedidos já está em outro carrinho ou já saiu." };
            if (!via) {
                via = { id: ++x.seqV, circuito: "", saidaPrevista: null, vaga: idVaga, carrinho: idCarrinho, estado: "montando", fila: [], entregues: 0, agv: null, pedidos: [],
                        vazias: 0, motivo: "", criadoEm: agora(), prontoEm: null, saiuEm: null, concluidaEm: null, recolher: [], retirada: false, encostos: {} };
                x.viagens.push(via);
            }
            x.reposicoes.forEach(r => { if (r.viagem === via.id && r.estado === "no_carrinho" && !ids.includes(r.id)) { r.estado = "aberto"; r.viagem = null; } });
            Object.assign(via, { circuito: idCircuito || "", saidaPrevista: saida || null, carrinho: idCarrinho, fila: fila.slice(), estado: pronto ? "pronto" : "montando", prontoEm: pronto ? agora() : null,
                expressa: Boolean(expressa || via.expressa), recolher: recolher.slice(), retirada: false, encostos: via.encostos || {} });
            x.reposicoes.forEach(r => { if (ids.includes(r.id)) { r.estado = "no_carrinho"; r.viagem = via.id; } });
            Object.assign(v, { carrinho: idCarrinho, viagem: via.id, vazias: 0, estado: pronto ? "pronto" : "montando" });
            gravarLocal(x);
            return { ok: true, viagem: via };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }
    async function definirVaga(idVaga, idCarrinho, estado) {
        try {
            if (naNuvem()) {
                const { error } = await Nuvem.cliente().rpc("definir_vaga", { p_empresa: Nuvem.empresa().id, p_vaga: idVaga, p_carrinho: idCarrinho || "", p_estado: estado });
                if (error) return { ok: false, erro: erroDe(error) };
                await carregar(true);
                return { ok: true };
            }
            const x = lerLocal();
            const v = x.vagas.find(o => o.id === idVaga);
            if (!v) return { ok: false, erro: "Vaga não encontrada." };
            if (v.estado === "na_rua") return { ok: false, erro: "O carrinho desta vaga está na rua." };
            if (idCarrinho && x.vagas.some(o => o.id !== idVaga && o.carrinho === idCarrinho)) return { ok: false, erro: `O carrinho ${idCarrinho} está em outra vaga.` };
            const via = v.viagem ? x.viagens.find(o => o.id === v.viagem && ["montando", "pronto"].includes(o.estado)) : null;
            if (via) {
                x.reposicoes.forEach(r => { if (r.viagem === via.id && r.estado === "no_carrinho") { r.estado = "aberto"; r.viagem = null; } });
                via.estado = "cancelada"; via.motivo = "desfeita no almoxarifado";
            }
            Object.assign(v, { carrinho: estado === "livre" ? "" : (idCarrinho || ""), estado, viagem: null, vazias: estado === "vazias" ? v.vazias : 0 });
            gravarLocal(x);
            return { ok: true };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }

    // 0.42: viagem só de retirada: o carrinho vazio parado na vaga sai para recolher as vazias
    async function montarRetirada(idVaga, postos) {
        postos = (postos || []).filter((p, i, l) => p && l.indexOf(p) === i);
        if (!postos.length) return { ok: false, erro: "Nenhum posto para recolher." };
        try {
            if (naNuvem()) {
                const { data, error } = await Nuvem.cliente().rpc("montar_retirada", { p_empresa: Nuvem.empresa().id, p_vaga: idVaga, p_postos: postos });
                if (error) return { ok: false, erro: erroDe(error) };
                await carregar(true);
                return { ok: true, viagem: data?.viagem ? viagemDoBanco(data.viagem) : null };
            }
            const x = lerLocal();
            const v = x.vagas.find(o => o.id === idVaga);
            if (!v || v.estado !== "montando" || !v.carrinho) return { ok: false, erro: `A vaga ${idVaga} não tem um carrinho vazio parado.` };
            let via = v.viagem ? x.viagens.find(o => o.id === v.viagem && ["montando", "pronto"].includes(o.estado)) : null;
            if (via && ((via.fila || []).length || via.estado === "pronto")) return { ok: false, erro: "O carrinho desta vaga está sendo montado." };
            const car = x.carrinhos.find(c => c.id === v.carrinho);
            if (postos.length > (car ? car.niveis * car.porNivel : 4)) return { ok: false, erro: "Postos demais para um carrinho." };
            if (!via) {
                via = { id: ++x.seqV, circuito: "", saidaPrevista: null, vaga: idVaga, carrinho: v.carrinho, estado: "pronto", fila: [], entregues: 0, agv: null, pedidos: [],
                        vazias: 0, motivo: "", criadoEm: agora(), prontoEm: agora(), saiuEm: null, concluidaEm: null, recolher: [], retirada: true, encostos: {} };
                x.viagens.push(via);
            }
            Object.assign(via, { estado: "pronto", retirada: true, recolher: postos.slice(), fila: [], circuito: "", saidaPrevista: null, expressa: false, prontoEm: agora() });
            Object.assign(v, { viagem: via.id, estado: "pronto", vazias: 0 });
            gravarLocal(x);
            return { ok: true, viagem: via };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }

    // 0.42: o supermercado diz o que montou na bandeja (os part numbers das vazias com "de": "vazia" e a quantidade)
    const itemLimpo = i => Object.assign({ pn: String(i.pn || "").trim().slice(0, 30), cor: String(i.cor || "").slice(0, 12), nome: String(i.nome || "").slice(0, 60) },
        i.de === "vazia" ? { de: "vazia", qtd: Math.max(1, Math.min(20, Math.round(Number(i.qtd) || 1))) } : {});
    async function reposicaoMontagem(id, itens, bandejas) {
        itens = (itens || []).filter(i => i && String(i.pn || "").trim()).slice(0, 40).map(itemLimpo);
        try {
            if (naNuvem()) {
                const { data, error } = await Nuvem.cliente().rpc("reposicao_montagem", { p_empresa: Nuvem.empresa().id, p_id: id, p_itens: itens, p_bandejas: bandejas });
                if (error) return { ok: false, erro: erroDe(error) };
                const r = data?.reposicao ? reposicaoDoBanco(data.reposicao) : null;
                if (r) { const i = d.reposicoes.findIndex(o => o.id === r.id); if (i >= 0) d.reposicoes[i] = r; avisar(); }
                return { ok: true, reposicao: r };
            }
            const x = lerLocal();
            const r = x.reposicoes.find(o => o.id === id);
            if (!r) return { ok: false, erro: "Pedido não encontrado." };
            if (!["aberto", "no_carrinho"].includes(r.estado)) return { ok: false, erro: "Este pedido já saiu." };
            r.itens = itens;
            r.bandejas = Math.max(1, Math.min(4, Math.round(Number(bandejas) || r.bandejas || 1)));
            gravarLocal(x);
            return { ok: true, reposicao: r };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }
    // "Nenhuma vazia veio deste posto": o cartão só de vazias é cancelado; o com pedido perde a marca
    async function semVazias(id) {
        try {
            if (naNuvem()) {
                const { error } = await Nuvem.cliente().rpc("reposicao_sem_vazias", { p_empresa: Nuvem.empresa().id, p_id: id });
                if (error) return { ok: false, erro: erroDe(error) };
                await carregar(true);
                return { ok: true };
            }
            const x = lerLocal();
            const r = x.reposicoes.find(o => o.id === id);
            if (!r || !["aberto", "no_carrinho"].includes(r.estado)) return { ok: false, erro: "Este pedido já saiu." };
            if (r.origem === "vazias" && !r.itens.some(i => i.de !== "vazia")) Object.assign(r, { estado: "cancelado", viagem: null, motivo: "nenhuma vazia veio deste posto" });
            else Object.assign(r, { vaziasEm: null, itens: r.itens.filter(i => i.de !== "vazia") });
            gravarLocal(x);
            return { ok: true };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }
    // junta um pedido novo na bandeja do mesmo posto (que já está no carrinho ou aberta)
    async function juntarReposicao(idDe, idPara) {
        try {
            if (naNuvem()) {
                const { error } = await Nuvem.cliente().rpc("juntar_reposicao", { p_empresa: Nuvem.empresa().id, p_de: idDe, p_para: idPara });
                if (error) return { ok: false, erro: erroDe(error) };
                await carregar(true);
                return { ok: true };
            }
            const x = lerLocal();
            const a = x.reposicoes.find(o => o.id === idDe), b = x.reposicoes.find(o => o.id === idPara);
            if (!a || !b || a === b) return { ok: false, erro: "Pedido não encontrado." };
            if (a.posto !== b.posto) return { ok: false, erro: "Só pedidos do mesmo posto." };
            if (a.estado !== "aberto") return { ok: false, erro: `O pedido ${a.id} já foi para um carrinho.` };
            if (!["aberto", "no_carrinho"].includes(b.estado)) return { ok: false, erro: `O pedido ${b.id} já saiu.` };
            const chave = i => JSON.stringify(itemLimpo(i));
            const vistos = new Set(b.itens.map(chave));
            a.itens.forEach(i => { if (!vistos.has(chave(i))) { b.itens.push(i); vistos.add(chave(i)); } });
            if (b.itens.length > 40) return { ok: false, erro: "Itens demais para uma bandeja só (máximo 40)." };
            Object.assign(b, { urgente: b.urgente || a.urgente, primeira: b.primeira || a.primeira, parada: b.parada || a.parada,
                paradaEm: b.paradaEm || a.paradaEm, paradaPor: b.parada ? b.paradaPor : a.paradaPor,
                vaziasEm: [a.vaziasEm, b.vaziasEm].filter(Boolean).sort((p, q) => p - q)[0] || null,
                origem: ["programacao", "vazias"].includes(b.origem) ? a.origem : b.origem });
            Object.assign(a, { estado: "cancelado", motivo: `juntou no pedido ${b.id}` });
            gravarLocal(x);
            return { ok: true, reposicao: b };
        } catch (e) { return { ok: false, erro: erroDe(e) }; }
    }

    /* ========================================================
       A VIAGEM NO DESPACHO (usado pelo despacho.js na aba que despacha)
       ======================================================== */

    // postos da viagem, na ordem, com quantas bandejas cada um
    function paradas(v) {
        const r = [];
        (v.fila || []).forEach((b, i) => {
            const u = r[r.length - 1];
            if (u && u.posto === b.posto) u.bandejas++;
            else r.push({ posto: b.posto, bandejas: 1, inicio: i });
        });
        return r;
    }
    // 0.42: as entregas e depois os postos que só recolhem as vazias (um encosto cada)
    function paradasTodas(v) {
        return paradas(v).concat((v.recolher || []).map(p => ({ posto: p, bandejas: 0, inicio: (v.fila || []).length, recolher: true })));
    }
    // viagens prontas que já podem sair (sem saída marcada, ou até 2 min antes dela)
    function viagensParaSair(t = agora()) {
        return d.viagens.filter(v => v.estado === "pronto" && !(v.pedidos || []).length && (!v.saidaPrevista || v.saidaPrevista - t <= 120000));
    }
    function marcarPedidosLocal(idViagem, ids) {
        if (naNuvem()) return;
        const x = lerLocal();
        const v = x.viagens.find(o => o.id === idViagem);
        if (v) { v.pedidos = ids; gravarLocal(x); }
    }
    function encostoMm() {
        if (typeof Configuracao !== "undefined") return Configuracao.valor("encostoMm");
        return (typeof Planta !== "undefined" && Planta.ENCOSTO) ? Planta.ENCOSTO.padrao : 200;
    }
    // a missão VG<viagem>-<n> montada na hora, a partir da vaga e dos pontos dos postos
    function missaoDaViagem(id) {
        const m = RE_MISSAO.exec(String(id || ""));
        if (!m) return null;
        const v = viagemPorId(m[1]);
        if (!v) return null;
        const n = Number(m[2]);
        const vaga = d.vagas.find(o => o.id === v.vaga);
        const car = carrinho(v.carrinho);
        const ps = paradasTodas(v);
        const urgente = viagemUrgente(v);
        const base = { id: String(id), prioridade: urgente ? 3 : 2, grupo: "Viagens", modelo: "", viagem: v.id };
        if (n === 0) return Object.assign(base, { nome: `Viagem ${v.id}: pegar o carrinho ${v.carrinho}`, etapas: [{ tipo: "IR_PARA", destino: vaga?.ponto || "" }, Object.assign({ tipo: "CARREGAR" }, car?.tag ? { carrinho: car.tag } : {})] });
        if (n === ps.length + 1) return Object.assign(base, { nome: `Viagem ${v.id}: devolver o carrinho na ${vaga?.nome || v.vaga}`, etapas: [{ tipo: "IR_PARA", destino: vaga?.ponto || "" }, { tipo: "DESCARREGAR" }] });
        const p = ps[n - 1];
        if (!p) return null;
        const po = posto(p.posto);
        const reps = (v.fila || []).filter(b => b.posto === p.posto && b.reposicao).map(b => d.reposicoes.find(r => r.id === b.reposicao)).filter(Boolean);
        const f = po && ((po.fluxos || []).find(x => reps.some(r => r.fluxo === x.id)) || fluxoViagem(po));
        const espera = f && f.encostoS != null ? f.encostoS : (typeof Configuracao !== "undefined" ? Configuracao.valor("esperaEncostoS", po) : ESPERA_ENCOSTO_S);
        const destino = po?.estacao || po?.ponto || "";
        // 0.42: só recolher: encosta uma vez (o carrinho já não tem cheias: não solta nada) e as vazias entram
        if (p.recolher) {
            const fr = fluxoReposicao(po);
            const esp = fr && fr.encostoS != null ? fr.encostoS : (typeof Configuracao !== "undefined" ? Configuracao.valor("esperaEncostoS", po) : ESPERA_ENCOSTO_S);
            return Object.assign(base, { nome: `Viagem ${v.id}: ${nomePosto(p.posto)} (recolher as vazias)`,
                etapas: [{ tipo: "IR_PARA", destino, chegada: "encostar", encostoMm: encostoMm(), encostos: 1, esperaEncostoS: esp }] });
        }
        // 0.40: transferência: encosta uma vez, avisa o posto e espera passarem as caixas
        if (f && f.modo === "transferencia") {
            const esperar = f.espera === "tempo" ? { tipo: "AGUARDAR", tempo: f.segundos || 60 } : { tipo: "AGUARDAR_CONFIRMACAO", mensagem: "Caixas passadas" };
            return Object.assign(base, { nome: `Viagem ${v.id}: ${nomePosto(p.posto)} (transferência)`,
                etapas: [{ tipo: "IR_PARA", destino, chegada: "encostar", encostoMm: encostoMm(), encostos: 1, esperaEncostoS: 0 },
                    { tipo: "AVISAR", mensagem: `Atta chegou: passe as caixas${f.nome ? " de " + f.nome.toLowerCase() : ""}` }, esperar] });
        }
        return Object.assign(base, { nome: `Viagem ${v.id}: ${nomePosto(p.posto)} (${p.bandejas} bandeja${p.bandejas > 1 ? "s" : ""})`,
            etapas: [{ tipo: "IR_PARA", destino, chegada: "encostar", encostoMm: encostoMm(), encostos: p.bandejas, esperaEncostoS: espera }] });
    }
    // viagem expressa ou com algum pedido urgente / de linha parada: as missões saem urgentes
    function viagemUrgente(v) {
        if (!v) return false;
        if (v.expressa) return true;
        const ids = new Set((v.fila || []).map(b => b.reposicao).filter(Boolean));
        return d.reposicoes.some(r => ids.has(r.id) && (r.urgente || r.parada));
    }
    function missoesDasViagens() {
        const r = [];
        d.viagens.filter(v => ["pronto", "na_rua"].includes(v.estado)).forEach(v => {
            for (let n = 0; n <= paradasTodas(v).length + 1; n++) { const m = missaoDaViagem(`VG${v.id}-${n}`); if (m) r.push(m); }
        });
        return r;
    }
    async function avancar(idViagem, passo, agv = null, motivo = "") {
        if (naNuvem()) {
            const { error } = await Nuvem.cliente().rpc("avancar_viagem", { p_empresa: Nuvem.empresa().id, p_viagem: idViagem, p_passo: passo, p_agv: agv, p_motivo: motivo });
            if (!error) await carregar(true);
            return !error;
        }
        const x = lerLocal();
        const v = x.viagens.find(o => o.id === idViagem);
        if (!v) return false;
        const ps = paradasTodas(v);
        if (passo === 0 && v.estado === "pronto") {
            Object.assign(v, { estado: "na_rua", saiuEm: agora(), agv: agv || v.agv });
            const vg = x.vagas.find(o => o.id === v.vaga); if (vg) vg.estado = "na_rua";
            x.reposicoes.forEach(r => { if (r.viagem === v.id && r.estado === "no_carrinho") r.estado = "na_rua"; });
        } else if (passo > 0 && passo <= ps.length) {
            const p = ps[passo - 1];
            if (!p.recolher) v.entregues = Math.min(v.fila.length, p.inicio + p.bandejas);
            v.vazias = Math.min(8, v.vazias + 1);
            if (v.estado === "pronto") v.estado = "na_rua";
            // 0.42: o encosto zera o relógio da retirada do posto
            v.encostos = Object.assign({}, v.encostos || {}, { [p.posto]: agora() });
            x.retiradas = Object.assign({}, x.retiradas || {}, { [p.posto]: agora() });
            if (!p.recolher) x.reposicoes.forEach(r => { if (r.viagem === v.id && r.posto === p.posto && ["no_carrinho", "na_rua"].includes(r.estado)) { r.estado = "entregue"; r.entregueEm = agora(); if (r.parada && !r.paradaFim) r.paradaFim = agora(); } });
        } else if (passo === -1) {
            if (!["concluida", "cancelada"].includes(v.estado)) {
                // 0.42: as vazias dos postos com retirada viram "chegaram as vazias" no almoxarifado
                Object.entries(v.encostos || {}).forEach(([idP, t]) => {
                    if (!retiradaMin(idP)) return;
                    const aberto = x.reposicoes.filter(r => r.posto === idP && r.estado === "aberto" && (r.modo || "reposicao") === "reposicao").sort((a, b) => a.criadoEm - b.criadoEm)[0];
                    if (aberto) { aberto.vaziasEm = Math.min(aberto.vaziasEm || t, t); return; }
                    const f = fluxoReposicao(posto(idP));
                    x.reposicoes.push({ id: ++x.seqR, posto: idP, origem: "vazias", bandejas: 1, itens: [], urgente: false, estado: "aberto", viagem: null, motivo: "",
                        criadoPor: "Retirada das vazias", criadoEm: agora(), entregueEm: null, modo: "reposicao", fluxo: f ? f.id : "", parada: false, paradaEm: null, paradaFim: null,
                        paradaPor: "", falta: "", faltaEm: null, primeira: false, vaziasEm: t });
                });
            }
            if (v.estado !== "cancelada") Object.assign(v, { estado: "concluida", concluidaEm: agora() });
            const vg = x.vagas.find(o => o.id === v.vaga);
            if (vg) Object.assign(vg, { estado: "vazias", viagem: null, carrinho: v.carrinho, vazias: Math.min(8, Math.max(1, v.vazias)) });
        } else if (passo === -2) {
            v.motivo = String(motivo || "").slice(0, 200);
        }
        gravarLocal(x);
        return true;
    }
    // o despacho avisa quando um pedido de viagem termina
    async function aoPedidoDaViagem(pedido, estado) {
        const m = RE_MISSAO.exec(String(pedido?.missao || ""));
        if (!m) return;
        const v = viagemPorId(m[1]);
        if (!v) return;
        const n = Number(m[2]);
        if (estado === "em_execucao" && n === 0) return avancar(v.id, 0, pedido.agv);
        if (estado === "concluido") {
            const k = paradasTodas(v).length;
            if (n === 0) return avancar(v.id, 0, pedido.agv);
            if (n === k + 1) {
                // 0.40: ciclos: a viagem inteira conta para o Atta e para o carrinho de rota
                if (typeof Configuracao !== "undefined") { Configuracao.contarCiclo("carrinho", v.carrinho); if (pedido.agv) Configuracao.contarCiclo("agv", pedido.agv); }
                return avancar(v.id, -1, pedido.agv);
            }
            return avancar(v.id, n, pedido.agv);
        }
        if (estado === "falhou") return avancar(v.id, -2, pedido.agv, `missão ${pedido.missao} falhou${pedido.motivo ? ": " + pedido.motivo : ""}`);
    }

    /* ========================================================
       SAÍDAS DOS CIRCUITOS E INDICADORES
       ======================================================== */

    const hm = t => { const [h, m] = String(t || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
    function saidasDe(c, de = agora() - 15 * 60000, ate = agora() + 3 * 3600000) {
        const r = [];
        if (!c || !c.ativo) return r;
        const dia0 = new Date(de); dia0.setHours(0, 0, 0, 0);
        for (let dia = dia0.getTime(); dia <= ate; dia += 86400000) {
            for (let m = hm(c.primeira); m <= hm(c.ultima); m += Math.max(5, c.cadaMin || 30)) {
                const t = dia + m * 60000;
                if (t >= de && t <= ate) r.push(t);
            }
        }
        return r;
    }
    function proximasSaidas(horas = 3) {
        const r = [];
        d.circuitos.filter(c => c.ativo).forEach(c => saidasDe(c, agora() - 15 * 60000, agora() + horas * 3600000).forEach(t => r.push({ circuito: c, quando: t })));
        return r.sort((a, b) => a.quando - b.quando);
    }
    // indicadores do período (para a faixa "Hoje" e a aba Abastecimento)
    function indicadores(desde, ate) {
        const vs = d.viagens.filter(v => (v.prontoEm || v.criadoEm) >= desde && (v.prontoEm || v.criadoEm) < ate && v.estado !== "cancelada");
        const saidas = vs.filter(v => v.saidaPrevista && v.prontoEm);
        const noHorario = saidas.filter(v => v.prontoEm <= v.saidaPrevista).length;
        const rs = d.reposicoes.filter(r => r.criadoEm >= desde && r.criadoEm < ate);
        const entregues = rs.filter(r => r.estado === "entregue" && r.entregueEm);
        const tempos = entregues.map(r => (r.entregueEm - r.criadoEm) / 60000).sort((a, b) => a - b);
        const feitas = vs.filter(v => ["na_rua", "concluida"].includes(v.estado));
        const ocup = feitas.map(v => v.fila.length / capacidade(v.carrinho));
        const montagem = vs.filter(v => v.prontoEm && v.criadoEm).map(v => (v.prontoEm - v.criadoEm) / 60000);
        const porPosto = {};
        rs.forEach(r => {
            const p = porPosto[r.posto] || (porPosto[r.posto] = { posto: r.posto, pedidos: 0, bandejas: 0, entregues: 0, tempo: [], itens: {} });
            if (r.origem !== "vazias") p.pedidos++;
            p.bandejas += r.bandejas;
            if (r.estado === "entregue" && r.entregueEm) { p.entregues++; p.tempo.push((r.entregueEm - r.criadoEm) / 60000); }
            r.itens.forEach(i => { p.itens[i.pn] = (p.itens[i.pn] || 0) + 1; });
        });
        const porHora = {};
        feitas.forEach(v => { const h = new Date(v.saiuEm || v.prontoEm).getHours(); porHora[h] = (porHora[h] || 0) + (v.entregues || 0); });
        const media = l => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
        const abertos = d.reposicoes.filter(r => r.estado === "aberto");
        return {
            viagens: vs.length, feitas: feitas.length,
            saidasNoHorario: saidas.length ? noHorario / saidas.length : null, saidasComHora: saidas.length,
            bandejasEntregues: feitas.reduce((s, v) => s + (v.entregues || 0), 0),
            pedidos: rs.filter(r => r.origem !== "vazias").length, cancelados: rs.filter(r => r.estado === "cancelado" && r.origem !== "vazias").length, urgentes: rs.filter(r => r.origem === "almoxarifado").length,
            vazias: rs.filter(r => r.origem === "vazias" && r.estado !== "cancelado").length,
            tempoMedio: media(tempos), tempoP90: tempos.length ? tempos[Math.min(tempos.length - 1, Math.floor(tempos.length * 0.9))] : null,
            ocupacao: media(ocup), montagem: media(montagem),
            viagensEvitadas: feitas.reduce((s, v) => s + Math.max(0, paradas(v).length - 1), 0),
            problemas: vs.filter(v => v.motivo).map(v => ({ viagem: v.id, motivo: v.motivo, em: v.saiuEm || v.prontoEm })),
            porPosto: Object.values(porPosto).map(p => Object.assign(p, { tempoMedio: media(p.tempo), maisPedidos: Object.entries(p.itens).sort((a, b) => b[1] - a[1]).slice(0, 3) })).sort((a, b) => b.bandejas - a.bandejas),
            porHora, esperando: abertos.length, maisAntigo: abertos.length ? Math.min(...abertos.map(r => r.criadoEm)) : null
        };
    }

    /* ========================================================
       DESENHO DO CARRINHO (de lado, frente à direita, animado)
       ======================================================== */

    const NS = "http://www.w3.org/2000/svg";
    const X0 = 58, X1 = 322, TW = 120, TH = 36;
    const PISTAS = { v1: [58, 50], v2: [112, 104], n1: [170, 178], n2: [228, 236] };
    const SLOT_X = [X1 - 4 - TW, X1 - 4 - 2 * TW - 4];
    const yPista = (p, x) => { const [a, b] = PISTAS[p]; return a + (b - a) * (x - X0) / (X1 - X0); };
    const angPista = p => { const [a, b] = PISTAS[p]; return Math.atan2(b - a, X1 - X0) * 180 / Math.PI; };
    function estrutura(niveis, comAtta) {
        const ps = niveis === 1 ? ["v2", "n1"] : ["v1", "v2", "n1", "n2"];
        let s = `<rect x="44" y="24" width="292" height="232" rx="3" fill="none" stroke="var(--alm-metal)" stroke-width="5"/><line x1="190" y1="26" x2="190" y2="254" stroke="var(--alm-metal)" stroke-width="3"/>`;
        ps.forEach(p => {
            const [a, b] = PISTAS[p];
            s += `<line x1="${X0}" y1="${a + 3}" x2="${X1}" y2="${b + 3}" stroke="var(--alm-metal-e)" stroke-width="4" stroke-linecap="round"/>`;
            for (let x = X0 + 6; x < X1; x += 16) s += `<circle cx="${x}" cy="${(yPista(p, x) + 3).toFixed(1)}" r="2.2" fill="var(--alm-rolete)"/>`;
        });
        s += `<rect x="44" y="256" width="292" height="8" rx="2" fill="var(--alm-metal-e)"/><circle cx="68" cy="276" r="11" fill="var(--alm-roda)" stroke="var(--alm-metal)" stroke-width="2"/><circle cx="312" cy="276" r="11" fill="var(--alm-roda)" stroke="var(--alm-metal)" stroke-width="2"/>`;
        if (comAtta) s += `<rect x="96" y="262" width="190" height="26" rx="5" fill="#1B2430"/><text x="191" y="279" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">ATTA</text>`;
        const t = (y, txt) => `<text x="40" y="${y}" text-anchor="end" font-size="10" fill="var(--muted)">${txt}</text>`;
        s += t(PISTAS.v1[0] - 8, "vazias") + t(PISTAS.n1[0] - 12, "nível 1") + (niveis === 2 ? t(PISTAS.n2[0] - 12, "nível 2") : "");
        s += `<path d="M342 ${PISTAS.n1[1] - 8} l14 0 m-5 -5 l5 5 l-5 5" stroke="var(--muted)" stroke-width="2" fill="none"/><text x="350" y="${PISTAS.n1[1] + 10}" text-anchor="middle" font-size="10" fill="var(--muted)">frente</text>`;
        return s;
    }
    function trayG(id, p, n, vazia) {
        const g = document.createElementNS(NS, "g");
        g.setAttribute("class", "alm-bdj"); g.dataset.id = id;
        const cor = vazia ? "var(--alm-vazia)" : corPosto(p);
        g.innerHTML = `<rect x="0" y="${-TH}" width="${TW}" height="${TH}" rx="5" fill="${cor}" ${vazia ? 'stroke="var(--border-forte, #9aa6b4)" stroke-dasharray="4 3"' : ""}/>
            <rect x="4" y="${-TH + 4}" width="${TW / 2 - 6}" height="${TH - 12}" rx="3" fill="rgba(255,255,255,.16)"/><rect x="${TW / 2 + 2}" y="${-TH + 4}" width="${TW / 2 - 6}" height="${TH - 12}" rx="3" fill="rgba(255,255,255,.16)"/>
            ${vazia ? `<text x="${TW / 2}" y="${-TH / 2 + 4}" text-anchor="middle" font-size="11" fill="var(--muted)">vazias</text>` :
            `<circle cx="16" cy="${-TH / 2}" r="10" fill="rgba(0,0,0,.28)"/><text x="16" y="${-TH / 2 + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#fff">${n}</text>
             <text x="34" y="${-TH / 2 - 1}" font-size="13" font-weight="700" fill="#fff">${esc(String(p).slice(0, 8))}</text>
             <text x="34" y="${-TH / 2 + 12}" font-size="10" fill="#fff">${esc(nomePosto(p).slice(0, 14))}</text>`}`;
        return g;
    }
    function poe(g, x, pista, op = 1) {
        g.style.transform = `translate(${x}px, ${yPista(pista, x + TW / 2)}px) rotate(${angPista(pista)}deg)`;
        g.style.opacity = op;
    }
    class Carrinho {
        constructor(el, niveis, comAtta) {
            this.niveis = niveis;
            el.innerHTML = `<svg class="alm-carro-svg" viewBox="-4 0 376 300" role="img" aria-label="Carrinho de rota visto de lado"><g>${estrutura(niveis, comAtta)}</g><g class="alm-bdjs"></g></svg>`;
            this.svg = el.querySelector("svg"); this.g = el.querySelector(".alm-bdjs"); this.nos = new Map();
        }
        // fila: [{ id, posto }] na ordem de entrega; nivel 1 recebe as primeiras (porNivel), o 2 as seguintes
        // guia (0.41): quantas o separador já carregou; as outras ficam apagadas e a próxima pisca
        set(fila, entregues, vazias, porNivel, entrada = "tras", guia = null) {
            const alvo = new Map();
            const niv = i => (i < porNivel ? "n1" : "n2");
            const resto = fila.map((b, i) => ({ ...b, n: i + 1, nivel: niv(i) })).filter((b, i) => i >= entregues);
            for (const nv of ["n1", "n2"]) resto.filter(b => b.nivel === nv).forEach((b, k) => alvo.set(b.id, { x: SLOT_X[Math.min(k, 1)] - Math.max(0, k - 1) * (TW + 4), pista: nv, b }));
            for (let k = 0; k < Math.min(4, vazias); k++) alvo.set("vz" + k, { x: [X0 + 4, X0 + 8 + TW][k % 2], pista: k < 2 ? "v2" : "v1", vazia: true });
            for (const [id, a] of alvo) {
                let g = this.nos.get(id);
                if (!g) {
                    g = trayG(id, a.b?.posto, a.b?.n, a.vazia); this.g.appendChild(g); this.nos.set(id, g);
                    g.style.transition = "none";
                    if (a.vazia) poe(g, 380, a.pista, 0); else poe(g, entrada === "tras" ? -150 : a.x, a.pista, entrada === "tras" ? 0 : 1);
                    g.getBoundingClientRect();
                    g.style.transition = "";
                }
                poe(g, a.x, a.pista, 1);
                if (a.b) {
                    const i = a.b.n - 1;
                    g.classList.toggle("falta", Boolean(guia) && i > guia.carregadas);
                    g.classList.toggle("proxima", Boolean(guia) && i === guia.carregadas);
                }
            }
            for (const [id, g] of this.nos) if (!alvo.has(id)) {
                const i = fila.findIndex(b => b.id === id);
                poe(g, 400, id.startsWith("vz") ? "v2" : niv(Math.max(0, i)), 0);
                this.nos.delete(id);
                setTimeout(() => g.remove(), 950);
            }
        }
    }

    /* ========================================================
       TELA DO ALMOXARIFADO
       ======================================================== */

    let aberta = null;              // vaga aberta (modal)
    let edicao = {};                // vaga -> { carrinho, circuito, saida, fila } enquanto monta
    const carros = new Map();
    let timer = null, tv = false;
    const hhmm = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const minutosAte = t => Math.round((t - agora()) / 60000);
    const viagemDaVaga = v => (v.viagem ? viagemPorId(v.viagem) : null);

    // 0.41: a guia de carga: quantas bandejas o separador já pôs no carrinho (esta tela, este navegador)
    const assinaturaFila = fila => fila.map(b => `${b.posto}:${b.reposicao || ""}`).join("|");
    function lerGuia() { try { return JSON.parse(localStorage.getItem("almGuiaCarga") || "{}"); } catch (e) { return {}; } }
    function carregadasDe(vagaId, fila) {
        const g = lerGuia()[vagaId];
        if (!g || g.ass !== assinaturaFila(fila)) {
            // a fila mudou: mantém as que continuam iguais no começo
            const antes = g && g.ass ? g.ass.split("|") : [];
            const agora_ = assinaturaFila(fila).split("|");
            let k = 0; while (k < Math.min(g ? g.n : 0, antes.length, agora_.length) && antes[k] === agora_[k]) k++;
            return Math.min(k, fila.length);
        }
        return Math.max(0, Math.min(g.n, fila.length));
    }
    function gravarCarregadas(vagaId, fila, n) {
        const t = lerGuia();
        t[vagaId] = { ass: assinaturaFila(fila), n: Math.max(0, Math.min(n, fila.length)) };
        try { localStorage.setItem("almGuiaCarga", JSON.stringify(t)); } catch (e) { /* sem espaço */ }
    }
    // onde fica a bandeja i (0 = a primeira empurrada, a primeira a sair)
    function lugarNoCarrinho(i, car) {
        const pn = car?.porNivel || 2;
        if ((car?.niveis || 2) === 1) return i === 0 ? "frente" : i === 1 ? "trás" : `${i + 1}ª posição`;
        return `nível ${i < pn ? 1 : 2}, ${(i % pn) === 0 ? "frente" : "trás"}`;
    }

    function filaDaVaga(v) {
        if (edicao[v.id]) return edicao[v.id].fila;
        const via = viagemDaVaga(v);
        return via ? via.fila : [];
    }
    function idsFila(fila) { return fila.map((b, i) => Object.assign({ id: `${b.reposicao || "p"}-${b.posto}-${i}` }, b)); }
    function carroEm(el, chave, niveis, comAtta) {
        let c = carros.get(chave);
        if (!c || !el.contains(c.svg) || c.niveis !== niveis) { c = new Carrinho(el, niveis, comAtta); carros.set(chave, c); }
        return c;
    }
    function miniFila(fila, cap) {
        let s = "";
        for (let i = 0; i < cap; i++) {
            const b = fila[i];
            s += b ? `<i style="background:${corPosto(b.posto)}" title="${esc(nomePosto(b.posto))}">${esc(String(b.posto).slice(0, 3))}</i>` : `<i class="livre"></i>`;
        }
        return `<span class="alm-mini">${s}</span>`;
    }

    function htmlFaixaHoje() {
        const ini = new Date(); ini.setHours(0, 0, 0, 0);
        const k = indicadores(ini.getTime(), agora() + 1);
        const pct = v => (v == null ? "—" : `${Math.round(v * 100)}%`);
        const min = v => (v == null ? "—" : `${Math.round(v)} min`);
        const cards = [
            ["Saídas no horário", pct(k.saidasNoHorario), k.saidasComHora ? `${k.saidasComHora} saída${k.saidasComHora > 1 ? "s" : ""} hoje` : "nenhuma saída ainda"],
            ["Bandejas entregues", String(k.bandejasEntregues), `${k.feitas} viage${k.feitas === 1 ? "m" : "ns"}`],
            ["Pedidos esperando", String(k.esperando), k.maisAntigo ? `o mais antigo há ${Math.max(0, -minutosAte(k.maisAntigo))} min` : "nenhum"],
            ["Do pedido à entrega", min(k.tempoMedio), "média de hoje"],
            ["Ocupação do carrinho", k.ocupacao == null ? "—" : `${Math.round(k.ocupacao * 100)}%`, "bandejas por viagem"]
        ];
        return `<div class="alm-hoje" aria-label="Hoje">${cards.map(([t, v, s]) => `<div class="alm-kpi"><span>${t}</span><b>${v}</b><small>${esc(s)}</small></div>`).join("")}
            <button type="button" class="btn btn-mini alm-ver-periodo" data-alm="periodo">Ver o período</button></div>`;
    }

    function htmlSaidas() {
        const PX = tv ? 7 : 5.5, LARG = 180 * PX, NOME = 120;
        const lista = d.circuitos.filter(c => c.ativo);
        if (!lista.length) return `<p class="suave alm-sem-circuito">Sem circuito: cada carrinho sai assim que fica pronto, e o Eciton põe as bandejas na ordem da rota. Circuito (saídas em horas marcadas) é opcional${podeCadastrar() ? `: <button type="button" class="btn-link" data-alm="config">Configurar</button>` : ""}.</p>`;
        let h = `<div class="alm-lt" style="min-width:${LARG + NOME}px"><div class="alm-regua" style="width:${LARG}px;margin-left:${NOME}px">`;
        for (let m = 1; m <= 180; m++) { const t = agora() + m * 60000; if (new Date(t).getMinutes() % 30 === 0) h += `<span style="left:${m * PX}px">${hhmm(t)}</span>`; }
        h += `</div>`;
        lista.forEach((c, ci) => {
            h += `<div class="alm-lt-linha"><div class="alm-lt-nome"><b>${esc(c.nome)}</b><small>${esc(c.postos.join(" → ") || "sem postos")} · a cada ${c.cadaMin} min</small></div><div class="alm-lt-faixa">${ci === 0 ? `<div class="alm-lt-agora"><span>agora</span></div>` : `<div class="alm-lt-agora"></div>`}`;
            saidasDe(c, agora() - 5 * 60000, agora() + 180 * 60000).forEach((t, i) => {
                const via = d.viagens.find(v => v.circuito === c.id && v.saidaPrevista && Math.abs(v.saidaPrevista - t) < 60000 && v.estado !== "cancelada");
                const falta = minutosAte(t);
                let cls = "", rot = "sem carrinho";
                if (via) {
                    cls = via.estado === "montando" ? "montando" : "pronto";
                    rot = via.estado === "montando" ? `montando · ${via.vaga}` : via.estado === "pronto" ? `pronto · ${via.vaga}` : via.estado === "na_rua" ? `saiu${via.agv ? " · " + via.agv : ""}` : "concluída";
                }
                if ((!via || via.estado === "montando") && falta <= 10) { cls = "atraso"; rot = via ? `não pronto · ${via.vaga}` : "sem carrinho"; }
                const pediram = new Set(d.reposicoes.filter(r => r.estado === "aberto" && c.postos.includes(r.posto)).map(r => r.posto));
                const naViagem = new Set((via?.fila || []).map(b => b.posto));
                const chips = c.postos.map(p => {
                    const tem = via ? naViagem.has(p) : (i === 0 && pediram.has(p));
                    const prog = c.programados.includes(p);
                    if (!tem && !prog) return "";
                    return `<i class="${tem ? "" : "prev"}" style="background:${corPosto(p)}" title="${esc(nomePosto(p))}${tem ? "" : " · programado"}">${esc(String(p).slice(0, 3))}</i>`;
                }).join("");
                h += `<div class="alm-saida ${cls}" style="left:${Math.max(0, falta) * PX}px"><div class="h">${hhmm(t)}<small>${falta <= 0 ? "agora" : `em ${falta} min`}</small></div>
                    <small class="alm-rot">${esc(rot)}</small><div class="alm-mini-l">${chips || `<small class="alm-rot">nada pedido ainda</small>`}</div></div>`;
            });
            h += `</div></div>`;
        });
        return h + `</div>`;
    }

    function htmlVagas() {
        const sup = supermercadoEscolhido();
        const lista = vagas().filter(v => !sup || !v.supermercado || v.supermercado === sup);
        if (!lista.length) return ui.vazio({ titulo: "Nenhuma vaga", texto: "Cadastre as vagas do almoxarifado (onde o Atta pega e devolve o carrinho de rota).", acao: podeCadastrar() ? { rotulo: "Configurar", atributos: 'data-alm="config"' } : null });
        const ordem = v => {
            const via = viagemDaVaga(v);
            if (v.estado === "vazias") return 0;
            if (via?.saidaPrevista && ["montando", "pronto"].includes(via.estado)) return 1 + via.saidaPrevista / 1e13;
            return { montando: 2, pronto: 3, na_rua: 4, livre: 5 }[v.estado] || 6;
        };
        return lista.slice().sort((a, b) => ordem(a) - ordem(b)).map(v => {
            const via = viagemDaVaga(v);
            const fila = filaDaVaga(v);
            const cap = capacidade(v.carrinho);
            const [rot, cls] = ESTADOS_VAGA[v.estado] || ESTADOS_VAGA.livre;
            const c = via?.circuito ? circuito(via.circuito) : null;
            const falta = via?.saidaPrevista ? minutosAte(via.saidaPrevista) : null;
            const atraso = v.estado === "montando" && falta != null && falta <= 10;
            let linha = "";
            if (v.estado === "livre") linha = "Sem carrinho";
            else if (v.estado === "vazias") linha = `${v.vazias} bandeja${v.vazias === 1 ? "" : "s"} vazia${v.vazias === 1 ? "" : "s"} para tirar`;
            else if (v.estado === "na_rua") linha = `Na rua${via?.agv ? " com o " + via.agv : ""}`;
            else linha = `${fila.length} de ${cap} bandejas${c ? ` · ${c.nome}` : ""}${via?.saidaPrevista ? ` · sai ${hhmm(via.saidaPrevista)}` : ""}`;
            return `<button type="button" class="alm-vaga ${atraso ? "atraso" : ""} ${v.estado === "vazias" ? "atencao" : ""}" data-alm-vaga="${esc(v.id)}" aria-label="Abrir a ${esc(v.nome)}">
                <span class="alm-vaga-cab"><b>${esc(v.nome)}</b><span class="alm-estado ${cls}">${rot}</span>${v.carrinho ? `<span class="tag">carrinho ${esc(v.carrinho)}</span>` : ""}</span>
                ${v.carrinho ? miniFila(fila, cap) : ""}
                <span class="alm-vaga-linha">${esc(linha)}</span>
                ${falta != null && ["montando", "pronto"].includes(v.estado) ? `<span class="alm-falta ${atraso ? "vermelho" : ""}">${falta <= 0 ? "saída agora" : `sai em ${falta} min`}</span>` : ""}
            </button>`;
        }).join("");
    }

    function htmlNaRua() {
        const lista = d.viagens.filter(v => v.estado === "na_rua" || (v.estado === "pronto" && (v.pedidos || []).length));
        if (!lista.length) return `<p class="suave alm-sem-rua">Nenhum Atta na rua.</p>`;
        return lista.map(v => {
            const ps = paradasTodas(v);
            const feitaP = p => Boolean((v.encostos || {})[p.posto]) || (!p.recolher && v.entregues >= p.inicio + p.bandejas);
            const pts = [{ nome: "Almox.", feita: true, casa: true }, ...ps.map(p => ({ nome: `${nomePosto(p.posto)}${p.recolher ? " ↺" : p.bandejas > 1 ? ` ×${p.bandejas}` : ""}`, letra: p.posto, cor: corPosto(p.posto), feita: feitaP(p), recolher: p.recolher })), { nome: "Almox.", casa: true }];
            const kProx = ps.findIndex(p => !feitaP(p));
            const idx = v.estado === "pronto" ? 0 : kProx < 0 ? pts.length - 1 : 1 + kProx;
            const prox = v.fila[v.entregues];
            const pRec = kProx >= 0 && ps[kProx].recolher ? ps[kProx] : null;
            const comVazias = Object.keys(v.encostos || {}).filter(id => retiradaMin(id));
            return `<div class="alm-viagem" data-alm-viagem="${v.id}">
                <div><div class="alm-vaga-cab"><b>${esc(v.agv || "Atta")}</b><span class="tag">viagem ${v.id} · carrinho ${esc(v.carrinho)} · ${esc(v.vaga)}</span></div>
                <div class="alm-rota"><div class="alm-rota-linha"></div><div class="alm-rota-paradas" style="--n:${pts.length}">${pts.map(q => `<div class="alm-parada ${q.feita && !q.casa ? "feita" : ""}" title="${esc(q.nome)}"><i style="background:${q.cor || "var(--alm-metal-e)"}">${q.casa ? "⌂" : esc(String(q.letra).slice(0, 3))}</i><span>${esc(q.nome)}</span></div>`).join("")}</div>
                <div class="alm-atta" style="left:calc(34px + (100% - 68px) * ${idx / (pts.length - 1)})">ATTA</div></div>
                <p class="suave">${v.estado === "pronto" ? (v.retirada ? "Saindo para recolher as vazias: o Atta vai pegar o carrinho vazio." : "Saindo: o Atta vai pegar o carrinho.") : prox && kProx >= 0 && !pRec ? `Próximo encosto: solta a ${v.entregues + 1}ª bandeja (${esc(nomePosto(prox.posto))}).` : pRec ? `Próximo encosto: só recolher as vazias de ${esc(nomePosto(pRec.posto))}.` : `Voltando com ${v.vazias} bandeja${v.vazias === 1 ? "" : "s"} vazia${v.vazias === 1 ? "" : "s"}${comVazias.length ? ` (de ${esc(comVazias.map(nomePosto).join(", "))})` : ""}.`}${v.motivo ? ` <b class="vermelho">${esc(v.motivo)}</b>` : ""}</p></div>
                <div class="alm-carro" data-alm-carro-rua="${v.id}"></div></div>`;
        }).join("");
    }

    /* ---------- 0.40: a fila de preparo (todos os modos que preparam algo) ---------- */
    const somVistos = new Set();
    let supFiltro = null;
    const chaveSup = () => `almoxSupermercado:${window.Nuvem && Nuvem.usuario ? (Nuvem.usuario()?.id || "") : ""}`;
    function supermercadoEscolhido() {
        if (supFiltro == null) { try { supFiltro = localStorage.getItem(chaveSup()) || ""; } catch (e) { supFiltro = ""; } }
        return supFiltro;
    }
    function supermercadosEmUso() {
        const planta = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        const ids = new Set();
        postosAtuais().filter(p => p.ativo !== false).forEach(p => (p.fluxos || []).forEach(f => { if (f.de) ids.add(f.de); }));
        return [...ids].map(id => [id, typeof Fluxos !== "undefined" ? Fluxos.nomeEstacao(planta, id) : id]);
    }
    function bipAlmox() {
        try {
            const C = window.AudioContext || window.webkitAudioContext;
            if (!C) return;
            const ctx = bipAlmox.ctx || (bipAlmox.ctx = new C());
            [0, 0.25, 0.5].forEach((t, k) => {
                const o = ctx.createOscillator(), g = ctx.createGain();
                o.frequency.value = k % 2 ? 660 : 990;
                g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
                g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + t + 0.02);
                g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.2);
                o.connect(g).connect(ctx.destination);
                o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.22);
            });
        } catch (e) { /* sem som */ }
    }
    // 0.42: o prazo de saída de um pedido de reposição (a ordem da lista "Entregas, em ordem"):
    // pedido do tablet = hora do pedido + tempo prometido ao posto; programado = a saída do circuito;
    // vazias = hora da retirada + o intervalo da retirada do posto. Vale o menor.
    const prazoPedidoMin = () => (typeof Configuracao !== "undefined" ? Configuracao.valor("prazoPedidoMin") : 30);
    const temPedido = r => r.origem !== "vazias";
    function prazoDe(r, saida = null) {
        const l = [];
        if (r.origem === "programacao") l.push(saida || r.criadoEm);
        else if (temPedido(r)) l.push(r.criadoEm + prazoPedidoMin() * 60000);
        if (r.vaziasEm) l.push(r.vaziasEm + (retiradaMin(r.posto) || prazoPedidoMin()) * 60000);
        return l.length ? Math.min(...l) : r.criadoEm;
    }
    // Os itens da fila: { tipo: "rep" | "ped", id, posto, modo, nivel (3 parada, 2 urgente, 1 normal), prazo, ... }
    function itensDaFila() {
        const sup = supermercadoEscolhido();
        const itens = [];
        d.reposicoes.filter(r => ["aberto", "no_carrinho"].includes(r.estado)).forEach(r => {
            const s = supermercadoDe(r);
            if (sup && s && s !== sup) return;
            const c = d.circuitos.find(x => x.ativo && x.postos.includes(r.posto));
            const saida = c ? saidasDe(c, agora() - 60000, agora() + 6 * 3600000)[0] || null : null;
            itens.push({ tipo: "rep", id: r.id, r, posto: r.posto, modo: r.modo || "reposicao", nivel: r.parada ? 3 : r.urgente ? 2 : 1, prazo: prazoDe(r, saida), hora: saida || r.criadoEm, saida,
                criadoEm: r.criadoEm, sup: s, pedido: temPedido(r) });
        });
        if (typeof Despacho !== "undefined" && typeof Fluxos !== "undefined") {
            const c = typeof contextoFluxos === "function" ? contextoFluxos() : { postos: postosAtuais() };
            Despacho.lista().filter(p => p.estado === "preparando").forEach(p => {
                const pr = Fluxos.preparo(p, c);
                if (!pr) return;
                if (sup && pr.supermercado && pr.supermercado !== sup) return;
                const adiado = p.adiadoAte && p.adiadoAte > agora() ? p.adiadoAte : null;
                const alerta = (typeof Configuracao !== "undefined" ? Configuracao.valor("preparoAlertaMin") : 20) * 60000;
                itens.push({ tipo: "ped", id: p.id, p, pr, posto: p.posto, modo: pr.modo, nivel: p.parada ? 3 : p.urgente ? 2 : 1, prazo: (adiado || p.criadoEm) + alerta, hora: adiado || p.criadoEm,
                    criadoEm: p.criadoEm, sup: pr.supermercado, adiado, pedido: true });
            });
        }
        // linha parada, urgente, o prazo; no empate, o que foi pedido passa na frente das vazias
        return itens.sort((a, b) => (b.nivel - a.nivel) || (a.prazo - b.prazo) || ((b.pedido ? 1 : 0) - (a.pedido ? 1 : 0)) || (a.criadoEm - b.criadoEm));
    }
    const NOME_MODO = { reposicao: "Reposição", transferencia: "Transferência", troca: "Troca" };
    function motivoNaFila(x) {
        if (x.nivel === 3) return "linha parada";
        if (x.nivel === 2) return "urgente";
        if (x.prazo != null) return x.prazo < agora() ? `atrasado (era até ${hhmm(x.prazo)})` : `sair até ${hhmm(x.prazo)}`;
        return x.saida ? `sai ${hhmm(x.saida)}` : "por ordem de chegada";
    }
    function htmlFila() {
        const itens = itensDaFila();
        // som: um urgente ou linha parada novo na fila
        itens.filter(x => x.nivel >= 2).forEach(x => { const k = `${x.tipo}${x.id}${x.nivel}`; if (!somVistos.has(k)) { somVistos.add(k); if (somVistos.size > 1 || itens.length) bipAlmox(); } });
        const vMont = aberta ? d.vagas.find(v => v.id === aberta && ["livre", "montando", "pronto", "vazias"].includes(v.estado)) : null;
        const filaAberta = vMont ? filaDaVaga(vMont) : [];
        const modos = [...new Set(itens.map(x => x.modo))];
        const lista = itens.map((x, i) => {
            const cor = x.nivel === 3 ? "parada" : x.nivel === 2 ? "urgente" : "";
            const marca = `<div class="alm-fila-cab"><span class="alm-fila-n">${i + 1}º</span><span class="alm-fila-motivo ${cor} ${x.nivel === 1 && x.prazo < agora() ? "atrasado" : ""}">${esc(motivoNaFila(x))}</span></div>`;
            if (x.tipo === "ped") {
                const p = x.p, pr = x.pr;
                return `<div class="alm-ped alm-fila-item ${cor}" data-fila="ped-${p.id}"><span class="alm-bolinha" style="background:${corPosto(p.posto)}">${esc(String(p.posto).slice(0, 3))}</span>
                    <div>${marca}<b>${esc(pr.nomePosto)} · ${esc(pr.carrinho || "carrinho")}</b><small>${modos.length > 1 ? `${NOME_MODO.troca} · ` : ""}${pr.material ? esc(pr.material) + " · " : ""}pedido #${p.id} · há ${Math.max(0, -minutosAte(p.criadoEm))} min${pr.tag ? ` · tag ${esc(pr.tag)}` : ""}${x.adiado ? ` · adiado para ${hhmm(x.adiado)}` : ""}</small>
                    ${p.falta ? `<p class="alm-falta-txt">Falta: ${esc(p.falta)}</p>` : ""}
                    ${podeMontar() ? `<div class="alm-ped-acoes so-edicao"><button type="button" class="btn btn-mini btn-primario" data-alm-ped="pronto" data-id="${p.id}">Carrinho pronto</button>
                        <button type="button" class="btn btn-mini" data-alm-ped="falta" data-id="${p.id}">${p.falta ? "Mudar a falta" : "Falta material"}</button>
                        <button type="button" class="btn btn-mini" data-alm-ped="adiar" data-id="${p.id}">Adiar</button></div>` : ""}</div></div>`;
            }
            const r = x.r;
            const via = r.viagem ? viagemPorId(r.viagem) : null;
            const naMontagem = filaAberta.some(b => b.reposicao === r.id);
            return `<div class="alm-ped alm-fila-item ${via || naMontagem ? "no-carrinho" : ""} ${cor}" data-fila="rep-${r.id}"><span class="alm-bolinha" style="background:${corPosto(r.posto)}">${esc(String(r.posto).slice(0, 3))}</span>
                <div>${marca}<b>${esc(nomePosto(r.posto))}</b><small>${modos.length > 1 ? `${NOME_MODO[x.modo] || ""} · ` : ""}${r.origem === "tablet" ? "Chamado do tablet" : r.origem === "programacao" ? "Programação" : r.origem === "vazias" ? "Chegaram as vazias" : r.origem === "integracao" ? "MES/ERP" : "Almoxarifado"}${r.vaziasEm && r.origem !== "vazias" ? " + chegaram as vazias" : ""} · há ${Math.max(0, -minutosAte(r.criadoEm))} min · ${r.bandejas} bandeja${r.bandejas > 1 ? "s" : ""}${via ? ` · no carrinho ${esc(via.carrinho)}` : ""}${r.primeira && !via ? " · primeira da próxima" : ""}</small>
                ${r.itens.length ? `<div class="alm-pns">${r.itens.map(i => `<span class="alm-pn" style="background:${COR_CARTAO[i.cor] || "#E9EDF2"}" title="${esc(i.nome || "")}">${esc(i.pn)}</span>`).join("")}</div>` : ""}
                ${r.falta ? `<p class="alm-falta-txt">Falta: ${esc(r.falta)}</p>` : ""}
                <div class="alm-ped-acoes so-edicao">${vMont && podeMontar() ? `<button type="button" class="btn btn-mini ${naMontagem ? "" : "btn-primario"}" data-alm-por="${r.id}">${naMontagem ? "Tirar do carrinho" : `Pôr na ${esc(vMont.nome)}`}</button>` : ""}
                ${podeMontar() && r.estado === "aberto" && x.nivel >= 2 ? `<button type="button" class="btn btn-mini btn-primario" data-alm-rep="expressa" data-id="${r.id}">Viagem expressa</button>
                    <button type="button" class="btn btn-mini" data-alm-rep="primeira" data-id="${r.id}">${r.primeira ? "Tirar de primeira" : "Primeira da próxima"}</button>` : ""}
                ${podeMontar() && r.estado === "aberto" ? `<button type="button" class="btn btn-mini" data-alm-rep="falta" data-id="${r.id}">${r.falta ? "Mudar a falta" : "Falta material"}</button>` : ""}
                ${podeMontar() ? `<button type="button" class="btn btn-mini" data-alm-cancelar="${r.id}">Cancelar</button>` : ""}</div></div></div>`;
        }).join("");
        return lista || `<p class="suave">Nada para preparar agora.</p>`;
    }
    function htmlSupermercado() {
        const sups = supermercadosEmUso();
        if (sups.length < 2) return "";
        const atual = supermercadoEscolhido();
        return `<label class="alm-sup"><span>Supermercado</span><select data-alm-sup>${[["", "Todos"]].concat(sups).map(([v, t]) => `<option value="${esc(v)}" ${v === atual ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
    }
    // fazer fora de ordem: avisa se há linha parada ou urgente na frente
    async function conferirOrdem(chave) {
        const itens = itensDaFila();
        const i = itens.findIndex(x => `${x.tipo}-${x.id}` === chave);
        const antes = itens.slice(0, Math.max(0, i)).filter(x => x.nivel > (itens[i]?.nivel || 1));
        if (!antes.length) return true;
        const a = antes[0];
        return ui.confirmar({ titulo: "Fora de ordem", texto: `Antes deste há ${antes.length === 1 ? "um pedido" : antes.length + " pedidos"} com prioridade maior (${nomePosto(a.posto)}: ${motivoNaFila(a)}). Fazer este mesmo assim?`, confirmar: "Fazer este" });
    }

    function htmlAvisos() {
        const av = [];
        d.vagas.forEach(v => {
            const via = viagemDaVaga(v);
            if (v.estado === "montando" && via?.saidaPrevista) {
                const f = minutosAte(via.saidaPrevista);
                if (f <= 15) av.push([f <= 10 ? "vermelho" : "", `${esc(circuito(via.circuito)?.nome || "A saída")} das ${hhmm(via.saidaPrevista)}: o carrinho ${esc(v.carrinho)} (${esc(v.nome)}) ainda não está pronto.`]);
            }
            if (v.estado === "vazias") av.push(["", `${esc(v.nome)}: tire as vazias do carrinho ${esc(v.carrinho)} e monte a próxima saída.`]);
        });
        d.viagens.filter(v => v.estado === "na_rua" && v.motivo).forEach(v => av.push(["vermelho", `Viagem ${v.id} (${esc(v.agv || "")}): ${esc(v.motivo)}`]));
        d.reposicoes.filter(r => r.estado === "aberto" && r.falta).forEach(r => av.push(["vermelho", `${esc(nomePosto(r.posto))}: falta material (${esc(r.falta)}). O posto está vendo o aviso.`]));
        // 0.42: retirada atrasada (vencida há mais de 5 min e sem viagem que passe no posto)
        const atrasados = [...new Set(d.vagas.map(v => v.supermercado || ""))].flatMap(sup => vencidosSemViagem(sup, 5)).filter((x, i, l) => l.indexOf(x) === i);
        if (atrasados.length) av.push(["vermelho", `Retirada das vazias atrasada: ${esc(atrasados.slice(0, 6).map(nomePosto).join(", "))}${atrasados.length > 6 ? ` e mais ${atrasados.length - 6}` : ""}. Nenhum carrinho vazio parado para recolher: esvazie um carrinho que chegou, ou marque pronto o que está montando (a retirada vai junto).`]);
        const velhos = d.reposicoes.filter(r => r.estado === "aberto" && agora() - r.criadoEm > 60 * 60000);
        if (velhos.length) av.push(["", `${velhos.length} pedido${velhos.length > 1 ? "s esperam" : " espera"} há mais de 1 hora.`]);
        return av.map(([c, t]) => `<div class="alm-alerta ${c}"><i>!</i><span>${t}</span></div>`).join("");
    }

    function desenhar() {
        const caixa = document.getElementById("almoxConteudo");
        if (!caixa || !document.getElementById("almoxarifado")?.classList.contains("ativa")) return;
        if (!caixa.querySelector(".alm-grade")) {
            caixa.innerHTML = `
                <div class="barra-acoes alm-barra">
                    <div class="grupo"><b class="alm-relogio" id="almRelogio"></b></div>
                    <div class="grupo">
                        <button type="button" class="btn btn-mini btn-primario so-edicao" data-alm="montar">Montar carrinho</button>
                        <button type="button" class="btn btn-mini so-edicao" data-alm="novo-pedido">${ui.icone("mais", "icone-p")}Pedido</button>
                        <button type="button" class="btn btn-mini so-edicao" data-alm="config" ${podeCadastrar() ? "" : "hidden"}>Configurar</button>
                        <button type="button" class="btn btn-mini so-edicao" data-alm="tv">Modo TV</button>
                    </div>
                </div>
                <div id="almHoje"></div>
                <div id="almAvisos" class="alm-avisos" aria-live="polite"></div>
                <div class="alm-grade">
                    <section class="card alm-c-saidas"><div class="card-header"><h3>Próximas saídas · 3 horas</h3><span class="suave" id="almNSaidas"></span></div><div class="alm-lt-rolo" id="almSaidas"></div>
                        <div class="alm-legenda"><span style="--c:var(--green)">pronto ou saiu</span><span style="--c:var(--accent)">montando</span><span style="--c:var(--border)">sem carrinho ainda</span><span style="--c:var(--red)">sai em menos de 10 min e não está pronto</span></div></section>
                    <section class="card alm-c-vagas"><div class="card-header"><h3>Vagas</h3><span class="suave">toque numa vaga para abrir o carrinho</span></div><div class="alm-vagas" id="almVagas"></div></section>
                    <section class="card alm-c-rua"><div class="card-header"><h3>Na rua</h3><span class="suave">cada encosto solta a próxima bandeja</span></div><div id="almRua" class="alm-lista"></div></section>
                    <section class="card alm-c-pedidos"><div class="card-header"><h3>Fila de preparo</h3><span class="suave" id="almNPed"></span><span id="almSup"></span></div><div id="almPedidos" class="alm-lista"></div></section>
                </div>
                <div class="alm-tv-sair"><button type="button" class="btn" data-alm="sair-tv">Sair do modo TV</button><button type="button" class="btn" data-alm="sair-conta">Sair da conta</button></div>`;
        }
        document.getElementById("almRelogio").textContent = hhmm(agora());
        // 0.40: só o que a fábrica usa: sem reposição/transferência (e sem cadastro de rota), some o carrinho de rota
        const usaRota = postosDeViagem().length > 0 || d.vagas.length > 0 || d.circuitos.length > 0;
        caixa.classList.toggle("sem-rota", !usaRota);
        ["almHoje"].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = !usaRota; });
        caixa.querySelectorAll(".alm-c-saidas, .alm-c-vagas, .alm-c-rua").forEach(el => { el.hidden = !usaRota; });
        const bPedido = caixa.querySelector('[data-alm="novo-pedido"]'); if (bPedido) bPedido.hidden = !usaRota;
        ui.trocarHtml(document.getElementById("almHoje"), htmlFaixaHoje());
        ui.trocarHtml(document.getElementById("almAvisos"), htmlAvisos());
        ui.trocarHtml(document.getElementById("almSaidas"), htmlSaidas());
        document.getElementById("almNSaidas").textContent = `${proximasSaidas().length} saídas`;
        ui.trocarHtml(document.getElementById("almVagas"), htmlVagas());
        const rua = document.getElementById("almRua");
        if (ui.trocarHtml(rua, htmlNaRua())) carros.forEach((_, k) => { if (k.startsWith("rua")) carros.delete(k); });
        rua.querySelectorAll("[data-alm-carro-rua]").forEach(el => {
            const v = viagemPorId(el.dataset.almCarroRua);
            if (!v) return;
            const car = carrinho(v.carrinho);
            carroEm(el, "rua" + v.id, car?.niveis || 2, true).set(idsFila(v.fila), v.entregues, v.vazias, car?.porNivel || 2, "nada");
        });
        const nFila = itensDaFila().length;
        document.getElementById("almNPed").textContent = `${nFila} na fila`;
        ui.trocarHtml(document.getElementById("almSup"), htmlSupermercado());
        ui.trocarHtml(document.getElementById("almPedidos"), htmlFila());
        if (aberta) desenharModal();
    }

    /* ---------- a vaga aberta (modal com o carrinho grande) ---------- */
    function sugerirFila(v, idCircuito, idCarrinho) {
        const c = circuito(idCircuito);
        const cap = capacidade(idCarrinho);
        const ordem = c ? c.postos : [];
        // 0.42: na ordem da lista "Entregas, em ordem" (linha parada, urgente, prazo); o circuito só dá a ordem da rota
        const ordemLista = new Map(itensDaFila().filter(x => x.tipo === "rep").map((x, i) => [x.id, i]));
        const abertos = d.reposicoes.filter(r => r.estado === "aberto" || (r.estado === "no_carrinho" && r.viagem === v.viagem))
            .filter(r => !c || c.postos.includes(r.posto) || r.parada || r.primeira || r.urgente)
            .filter(r => !r.falta)
            .filter(r => { const s = supermercadoDe(r); return !v.supermercado || !s || s === v.supermercado; })
            .sort((a, b) => ((ordemLista.get(a.id) ?? 999) - (ordemLista.get(b.id) ?? 999)) || (ordem.indexOf(a.posto) - ordem.indexOf(b.posto)) || (a.criadoEm - b.criadoEm));
        const fila = [];
        const tem = new Set();
        for (const r of abertos) {
            if (tem.has(r.posto)) continue;
            if (fila.length + r.bandejas > cap) continue;
            for (let i = 0; i < r.bandejas; i++) fila.push({ posto: r.posto, reposicao: r.id });
            tem.add(r.posto);
        }
        // programados do circuito: 1 bandeja em toda saída, mesmo sem pedido
        (c?.programados || []).forEach(p => { if (!tem.has(p) && fila.length < cap) { fila.push({ posto: p, reposicao: null }); tem.add(p); } });
        return ordenarFila(fila, c);
    }
    function ordenarFila(fila, c) {
        const ordem = c ? c.postos : [];
        const primeiro = {};
        fila.forEach((b, i) => { if (primeiro[b.posto] == null) primeiro[b.posto] = i; });
        // linha parada, urgente e "primeira da próxima": a primeira parada (a linha parada antes do urgente)
        const peso = p => { const rs = fila.filter(b => b.posto === p && b.reposicao).map(b => d.reposicoes.find(x => x.id === b.reposicao)).filter(Boolean);
            return rs.some(r => r.parada) ? -3 : rs.some(r => r.urgente || r.primeira) ? -2 : 0; };
        // fora do circuito escolhido: a ordem do circuito do posto (se houver), senão a de chegada no carrinho
        // sem circuito: a ordem dos códigos dos postos (A1, A2… seguem a linha)
        const porCodigo = [...new Set(fila.map(b => b.posto))].sort((a, b) => String(a).localeCompare(String(b), "pt-BR", { numeric: true }));
        const doCircuito = p => { for (const c of d.circuitos) { const i = (c.postos || []).indexOf(p); if (i >= 0) return 50 + i; } return 100 + porCodigo.indexOf(p); };
        const pos = p => (peso(p) || (ordem.includes(p) ? ordem.indexOf(p) : doCircuito(p)));
        return fila.slice().sort((a, b) => pos(a.posto) - pos(b.posto));
    }
    function abrirVaga(id) {
        aberta = id;
        const v = d.vagas.find(o => o.id === id);
        if (!v) return;
        const via = viagemDaVaga(v);
        if (["livre", "montando", "vazias", "pronto"].includes(v.estado)) {
            const livres = d.carrinhos.filter(c => c.ativo && !d.vagas.some(o => o.id !== v.id && o.carrinho === c.id) && !d.viagens.some(x => x.carrinho === c.id && x.estado === "na_rua"));
            edicao[id] = edicao[id] || { carrinho: v.carrinho || livres[0]?.id || "", circuito: via?.circuito || d.circuitos[0]?.id || "", saida: via?.saidaPrevista || null, fila: via ? via.fila.slice() : [] };
            if (!edicao[id].saida && edicao[id].circuito) edicao[id].saida = saidasDe(circuito(edicao[id].circuito), agora() - 60000, agora() + 6 * 3600000)[0] || null;
        }
        let fundo = document.getElementById("almModal");
        if (!fundo) {
            fundo = document.createElement("div");
            fundo.id = "almModal";
            fundo.className = "modal-overlay ativo alm-modal-fundo";
            fundo.innerHTML = `<div class="modal alm-modal" role="dialog" aria-modal="true" aria-labelledby="almModalTitulo"><div class="modal-cabecalho"><div><h2 id="almModalTitulo"></h2><p class="suave" id="almModalSub"></p></div>
                <button type="button" class="btn btn-mini" data-alm="fechar" aria-label="Fechar">×</button></div><div class="modal-corpo alm-modal-corpo"><section class="alm-ed-lista" id="almEdLista" aria-label="Entregas, em ordem" hidden></section><div class="alm-ed-centro"><div class="alm-carro alm-carro-grande" id="almCarroGrande"></div></div><div id="almModalLado" class="alm-ed-lado"></div></div></div>`;
            document.body.appendChild(fundo);
        }
        desenharModal(true);
    }
    function abrirMontagem() {
        const sup = supermercadoEscolhido();
        const l = vagas().filter(v => !sup || !v.supermercado || v.supermercado === sup);
        const v = l.find(x => x.estado === "montando" && (viagemDaVaga(x)?.fila || []).length) || l.find(x => x.estado === "montando")
            || l.find(x => x.estado === "vazias") || l.find(x => x.estado === "livre");
        if (!v) { ui.aviso(l.length ? "Nenhuma vaga com carrinho para montar agora: os carrinhos estão prontos ou na rua." : "Cadastre as vagas em Configurar.", "aviso"); return; }
        abrirVaga(v.id);
    }
    function fecharVaga() {
        if (timerFila) { clearTimeout(timerFila); timerFila = null; const id = aberta, e = edicao[id], v = d.vagas.find(o => o.id === id);
            if (v && e && e.carrinho) montar(v.id, { carrinho: e.carrinho, circuito: e.circuito, saida: e.circuito ? e.saida : null, fila: e.fila, pronto: false }).then(r => { if (!r.ok) ui.aviso(r.erro, "erro"); }); }
        aberta = null;
        document.getElementById("almModal")?.remove();
        carros.forEach((_, k) => { if (k.startsWith("grande")) carros.delete(k); });
        desenhar();
    }
    /* ---------- 0.42: o editor do carrinho ----------
       À esquerda, "Entregas, em ordem": um cartão por posto (pedido do tablet, programação,
       urgente, linha parada e as vazias que chegaram), na ordem que o Eciton decide. Tocar no
       cartão põe a bandeja do posto no carrinho e abre a bandeja: o pedido já vem preenchido;
       para as vazias, a grade de part numbers do posto (um toque por caixa). O Eciton escolhe o
       lugar de cada bandeja pela rota e mostra a ordem de carga; "Carrinho pronto" monta a
       viagem e as retiradas entram sozinhas. */
    const MONTAR_S = 180;            // ~3 min para separar uma bandeja e carregar (estimativa da chegada)
    const ENCOSTO_S = 14;            // um encosto com a espera
    const pontoDoPosto = id => { const p = posto(id); return p ? (p.estacao || p.ponto || "") : ""; };
    function estimarS(origem, destinos) {
        try {
            if (!origem || !destinos.length || typeof Despachante === "undefined") return null;
            const r = Despachante.prever(plantaPublicada(), { id: "eta", nome: "eta", etapas: destinos.filter(Boolean).map(x => ({ tipo: "IR_PARA", destino: x })) }, origem, null);
            return r && r.ok ? Math.round((r.aproximacao || 0) + (r.tempo || 0)) : null;
        } catch (e) { return null; }
    }
    function etaJuntar(v, e, idPosto) {
        const ps = paradas({ fila: ordenarFila(e.fila, circuito(e.circuito)) });
        const k = ps.findIndex(p => p.posto === idPosto);
        if (k < 0) return null;
        const s = estimarS(v.ponto, ps.slice(0, k + 1).map(p => pontoDoPosto(p.posto)));
        if (s == null) return null;
        let sai = agora() + MONTAR_S * 1000;
        if (e.saida) sai = Math.max(sai, e.saida - 120000);
        return sai + (s + ps.slice(0, k + 1).reduce((t, p) => t + p.bandejas * ENCOSTO_S, 0)) * 1000;
    }
    function etaExpressa(v, r) {
        const alvo = vagaParaExpressa(r);
        const origem = alvo ? alvo.vaga.ponto : v.ponto;
        const s = estimarS(origem, [pontoDoPosto(r.posto)]);
        return s == null ? null : agora() + (MONTAR_S + s + r.bandejas * ENCOSTO_S) * 1000;
    }
    // a bandeja do carrinho que pode sair para dar lugar a um urgente: a de menor prioridade (sem urgente)
    function menosImportante(fila) {
        const grupos = paradas({ fila }).map(p => {
            const rs = fila.filter(b => b.posto === p.posto && b.reposicao).map(b => d.reposicoes.find(x => x.id === b.reposicao)).filter(Boolean);
            return { posto: p.posto, bandejas: p.bandejas, urg: rs.some(r => r.urgente || r.parada), prazo: rs.length ? Math.max(...rs.map(r => prazoDe(r))) : Infinity };
        }).filter(g => !g.urg).sort((a, b) => b.prazo - a.prazo);
        return grupos[0] || null;
    }
    function textoDoCartao(r) {
        const partes = [];
        if (r.parada) partes.push("Linha parada"); else if (r.urgente) partes.push("Urgente");
        const pedidos = r.itens.filter(i => i.de !== "vazia");
        if (r.origem === "programacao") partes.push("Programado");
        else if (temPedido(r)) partes.push(pedidos.length ? `Pediu ${pedidos.slice(0, 3).map(i => i.pn).join(", ")}${pedidos.length > 3 ? ` e mais ${pedidos.length - 3}` : ""}` : `Pediu ${r.bandejas} bandeja${r.bandejas > 1 ? "s" : ""}`);
        if (r.vaziasEm) partes.push(`chegaram as vazias (retirada às ${hhmm(r.vaziasEm)})`);
        if (r.falta) partes.push(`falta: ${r.falta}`);
        return partes.join(" · ");
    }
    function cartoesDaLista(v, e) {
        const naFila = new Set((e?.fila || []).map(b => b.reposicao).filter(Boolean));
        return itensDaFila().filter(x => x.tipo === "rep" && x.r.estado === "aberto" && !naFila.has(x.id) && (!v.supermercado || !x.sup || x.sup === v.supermercado));
    }
    function htmlCartao(x, i, v, e) {
        const r = x.r;
        const cap = capacidade(e.carrinho);
        const mesmo = e.fila.find(b => b.posto === r.posto && b.reposicao);
        const cabe = e.fila.length + r.bandejas <= cap;
        const urg = x.nivel >= 2;
        const atrasado = x.nivel === 1 && x.prazo < agora();
        const prazo = x.nivel === 3 ? "agora" : x.nivel === 2 ? "urgente" : atrasado ? `atrasado · era ${hhmm(x.prazo)}` : `até ${hhmm(x.prazo)}`;
        const nome = esc(nomePosto(r.posto));
        let acoes = "", nota = "", tocar = true;
        if (!e.carrinho) { tocar = false; nota = "Escolha o carrinho de rota."; }
        else if (mesmo) {
            tocar = false;
            nota = "Este posto já tem bandeja neste carrinho.";
            if (urg) {
                const tj = etaJuntar(v, e, r.posto), te = etaExpressa(v, r);
                const expressa = te != null && (tj == null || te < tj);
                acoes = `<button type="button" class="btn btn-mini ${expressa ? "" : "btn-primario"}" data-alm-ed-juntar="${r.id}" data-para="${mesmo.reposicao}">Juntar${tj ? ` · chega ~${hhmm(tj)}` : ""}</button>
                    <button type="button" class="btn btn-mini ${expressa ? "btn-primario" : ""}" data-alm-ed-expressa="${r.id}">Expressa${te ? ` · chega ~${hhmm(te)}` : ""}</button>`;
            } else acoes = `<button type="button" class="btn btn-mini btn-primario" data-alm-ed-juntar="${r.id}" data-para="${mesmo.reposicao}">Adicionar à bandeja de ${nome}</button>`;
        } else if (!cabe) {
            tocar = false;
            if (urg) {
                const exp = vagaParaExpressa(r);
                const troca = menosImportante(e.fila);
                nota = "O carrinho está cheio.";
                acoes = `${exp ? `<button type="button" class="btn btn-mini btn-primario" data-alm-ed-expressa="${r.id}">Expressa no outro carrinho</button>` : ""}
                    ${troca && troca.bandejas >= Math.min(r.bandejas, cap) - (cap - e.fila.length) ? `<button type="button" class="btn btn-mini ${exp ? "" : "btn-primario"}" data-alm-ed-trocar="${r.id}" data-sai="${esc(troca.posto)}">Trocar pela bandeja de ${esc(nomePosto(troca.posto))}</button>` : ""}`;
                if (!exp && !troca) nota = "O carrinho está cheio e não há outro carrinho livre: marque este pronto ou tire uma bandeja.";
            } else nota = "Carrinho cheio: vai no próximo.";
        }
        const cls = [x.nivel === 3 ? "parada" : x.nivel === 2 ? "urgente" : "", atrasado ? "atrasado" : "", tocar ? "" : "sem-toque", r.vaziasEm && !temPedido(r) ? "so-vazias" : ""].join(" ");
        const corpo = `<span class="alm-ed-n">${i + 1}</span><span class="alm-bolinha" style="background:${corPosto(r.posto)}">${esc(String(r.posto).slice(0, 3))}</span>
            <span class="alm-ed-txt"><b>${nome}</b><small>${esc(textoDoCartao(r))}</small></span><span class="alm-ed-prazo">${esc(prazo)}</span>`;
        return `<div class="alm-ed-card ${cls}" data-alm-ed-card="${r.id}">
            ${tocar ? `<button type="button" class="alm-ed-card-btn" data-alm-ed-por="${r.id}" aria-label="Pôr a bandeja de ${nome} no carrinho">${corpo}</button>` : `<div class="alm-ed-card-btn">${corpo}</div>`}
            ${nota || acoes ? `<div class="alm-ed-card-acoes">${nota ? `<small>${esc(nota)}</small>` : ""}${acoes}</div>` : ""}
        </div>`;
    }
    function htmlLista(v, e) {
        const l = cartoesDaLista(v, e);
        return `<div class="alm-ed-lista-cab"><h3>Entregas, em ordem</h3><span class="suave">${l.length ? "toque no cartão: ele vai para o carrinho" : ""}</span></div>
            ${l.length ? `<div class="alm-ed-cartoes">${l.map((x, i) => htmlCartao(x, i, v, e)).join("")}</div>` : `<p class="suave alm-ed-nada">Nada esperando. Os pedidos dos tablets, a programação e as vazias que chegarem aparecem aqui, na ordem.</p>`}`;
    }
    // os part numbers que voltaram já repostos: entregues por pedido entre a retirada anterior e esta
    function anteriorRetirada(idPosto, t) {
        const ts = d.viagens.map(v => (v.encostos || {})[idPosto]).filter(x => x && x < t - 1000);
        return ts.length ? Math.max(...ts) : t - 2 * (retiradaMin(idPosto) || 30) * 60000;
    }
    function jaRepostos(r) {
        const m = new Map();
        if (!r.vaziasEm) return m;
        const de = anteriorRetirada(r.posto, r.vaziasEm);
        d.reposicoes.filter(o => o.posto === r.posto && o.estado === "entregue" && o.entregueEm && o.entregueEm > de && o.entregueEm <= r.vaziasEm + 2000)
            .forEach(o => o.itens.filter(i => i.de !== "vazia").forEach(i => m.set(i.pn, o.entregueEm)));
        return m;
    }
    const pnsDoPosto = id => { const p = posto(id); const f = fluxoReposicao(p) || fluxoViagem(p); return (f && f.partNumbers) || p?.partNumbers || []; };
    function htmlBandeja(v, e, rid) {
        if (typeof rid === "string" && rid.startsWith("p:")) {
            const idP = rid.slice(2);
            return `<div class="alm-ed-bandeja"><div class="alm-ed-band-cab"><span class="alm-bolinha" style="background:${corPosto(idP)}">${esc(idP.slice(0, 3))}</span><b>${esc(nomePosto(idP))}</b><span class="tag">programado</span>
                <button type="button" class="btn btn-mini" data-alm="fecharBandeja" aria-label="Fechar a bandeja">×</button></div>
                <p class="suave">Uma bandeja em toda saída do circuito, mesmo sem pedido.</p>
                <div class="alm-acoes"><button type="button" class="btn btn-mini" data-alm-ed-tirar="${esc(rid)}">Tirar do carrinho</button></div></div>`;
        }
        const r = d.reposicoes.find(x => x.id === Number(rid));
        if (!r) return "";
        const pedidos = new Map(r.itens.filter(i => i.de !== "vazia").map(i => [i.pn, i]));
        const vazias = new Map(r.itens.filter(i => i.de === "vazia").map(i => [i.pn, i.qtd || 1]));
        const repostos = jaRepostos(r);
        const pns = pnsDoPosto(r.posto);
        const nCaixas = pedidos.size + [...vazias.values()].reduce((a, b) => a + b, 0);
        const livres = capacidade(e.carrinho) - e.fila.length;
        const chip = i => {
            const n = vazias.get(i.pn) || 0, ped = pedidos.has(i.pn), rep = repostos.get(i.pn);
            const sub = ped ? `já nesta bandeja${n ? ` · +${n}` : ""}` : rep && !n ? `já reposto às ${hhmm(rep)}` : n ? `${n} caixa${n > 1 ? "s" : ""}` : "";
            return `<span class="alm-ed-pn ${ped ? "pedido" : ""} ${rep && !n && !ped ? "reposto" : ""} ${n ? "com" : ""}" style="--cor:${COR_CARTAO[i.cor] || "#E9EDF2"}">
                <button type="button" data-alm-ed-pn="${esc(i.pn)}" aria-label="${esc(i.pn)}: mais uma caixa"><b>${esc(i.pn)}</b>${i.nome ? `<small>${esc(i.nome)}</small>` : ""}${sub ? `<em>${esc(sub)}</em>` : ""}</button>
                ${n ? `<button type="button" class="alm-ed-menos" data-alm-ed-menos="${esc(i.pn)}" aria-label="${esc(i.pn)}: uma caixa a menos">−</button>` : ""}</span>`;
        };
        const extras = [...pedidos.values()].filter(i => !pns.some(x => x.pn === i.pn));
        return `<div class="alm-ed-bandeja" aria-label="Bandeja de ${esc(nomePosto(r.posto))}">
            <div class="alm-ed-band-cab"><span class="alm-bolinha" style="background:${corPosto(r.posto)}">${esc(String(r.posto).slice(0, 3))}</span><b>Bandeja de ${esc(nomePosto(r.posto))}</b>
                ${r.parada ? `<span class="alm-fila-motivo parada">linha parada</span>` : r.urgente ? `<span class="alm-fila-motivo urgente">urgente</span>` : ""}
                <button type="button" class="btn btn-mini" data-alm="fecharBandeja" aria-label="Fechar a bandeja">×</button></div>
            <p class="suave">${esc(textoDoCartao(r))}</p>
            ${pedidos.size ? `<div class="alm-ed-rot">Pedido</div><div class="alm-pns">${[...pedidos.values()].map(i => `<span class="alm-pn" style="background:${COR_CARTAO[i.cor] || "#E9EDF2"}" title="${esc(i.nome || "")}">${esc(i.pn)}</span>`).join("")}</div>` : ""}
            ${pns.length ? `<div class="alm-ed-rot">${r.vaziasEm ? "Vazias que chegaram: toque uma vez em cada caixa" : "Mais algum? Toque uma vez por caixa"}</div>
                <div class="alm-ed-pns" role="group" aria-label="Part numbers do posto">${pns.map(chip).join("")}${extras.map(chip).join("")}</div>` : `<p class="suave">O posto não tem part numbers cadastrados.</p>`}
            <div class="alm-ed-band-pe">
                <span class="alm-ed-caixas">${nCaixas} caixa${nCaixas === 1 ? "" : "s"}</span>
                <span class="alm-ed-qtd">Bandejas <button type="button" data-alm-ed-bandejas="-1" aria-label="Uma bandeja a menos" ${r.bandejas <= 1 ? "disabled" : ""}>−</button><b aria-live="polite">${r.bandejas}</b><button type="button" data-alm-ed-bandejas="1" aria-label="Mais uma bandeja" ${r.bandejas >= 4 || livres <= 0 ? "disabled" : ""}>+</button></span>
            </div>
            <div class="alm-acoes">
                <button type="button" class="btn btn-mini" data-alm-ed-tirar="${r.id}">Tirar do carrinho</button>
                ${r.vaziasEm ? `<button type="button" class="btn btn-mini" data-alm-ed-semvazias="${r.id}">Nenhuma vazia veio deste posto</button>` : ""}
            </div></div>`;
    }
    function htmlSlots(e) {
        const cap = capacidade(e.carrinho);
        const car = carrinho(e.carrinho);
        let h = "";
        for (let i = 0; i < cap; i++) {
            const b = e.fila[i];
            const chave = b ? (b.reposicao ? String(b.reposicao) : `p:${b.posto}`) : "";
            const r = b && b.reposicao ? d.reposicoes.find(x => x.id === b.reposicao) : null;
            h += b ? `<button type="button" class="alm-ed-slot ${String(e.aberta) === chave ? "aberta" : ""} ${r && r.parada ? "parada" : r && r.urgente ? "urgente" : ""}" style="--cor:${corPosto(b.posto)}" data-alm-ed-abrir="${esc(chave)}">
                    <span>${i + 1}º · ${esc(lugarNoCarrinho(i, car))}</span><b>${esc(nomePosto(b.posto))}</b></button>`
                : `<span class="alm-ed-slot livre"><span>${i + 1}º · ${esc(lugarNoCarrinho(i, car))}</span><b>livre</b></span>`;
        }
        return `<div class="alm-ed-slots" style="--n:${cap}" aria-label="As bandejas do carrinho">${h}</div>`;
    }
    function desenharModal(forcar) {
        const v = d.vagas.find(o => o.id === aberta);
        const fundo = document.getElementById("almModal");
        if (!v || !fundo) return;
        const via = viagemDaVaga(v);
        const e = edicao[v.id];
        const fila = filaDaVaga(v);
        const car = carrinho(e?.carrinho || v.carrinho);
        const cap = capacidade(car?.id);
        const [rot] = ESTADOS_VAGA[v.estado] || ESTADOS_VAGA.livre;
        document.getElementById("almModalTitulo").textContent = `${v.nome} · ${rot}`;
        document.getElementById("almModalSub").textContent = car ? `Carrinho ${car.id}${car.tag ? ` · tag ${car.tag}` : ""} · ${cap} bandejas (${car.niveis} nível${car.niveis > 1 ? "eis" : ""} de ${car.porNivel})` : "Sem carrinho";
        const pode = podeMontar();
        const editando = Boolean(e) && pode && ["livre", "montando"].includes(v.estado);
        const montando = !["na_rua", "vazias", "pronto"].includes(v.estado) && fila.length > 0;
        const carregadas = montando ? carregadasDe(v.id, fila) : 0;
        fundo.querySelector(".alm-modal")?.classList.toggle("alm-editor", editando);
        const lista = document.getElementById("almEdLista");
        if (lista) { lista.hidden = !editando; if (editando) ui.trocarHtml(lista, htmlLista(v, e), forcar); }
        carroEm(document.getElementById("almCarroGrande"), `grande${v.id}${car?.id || ""}`, car?.niveis || 2, false)
            .set(idsFila(fila), v.estado === "na_rua" && via ? via.entregues : 0, v.estado === "vazias" ? v.vazias : 0, car?.porNivel || 2, "tras", montando && e?.guia ? { carregadas } : null);
        const ordemHtml = () => `<div class="alm-ordem" aria-label="Ordem de carga">${fila.map((b, i) => {
                const r = b.reposicao ? d.reposicoes.find(x => x.id === b.reposicao) : null;
                const cls = montando ? (i < carregadas ? "carregada" : i === carregadas ? "proxima" : "") : "";
                return `<div class="${cls}" ${cls === "proxima" ? 'aria-current="step"' : ""}><span class="n">${i < carregadas && montando ? "✓" : `${i + 1}º`}</span><span class="alm-bolinha p" style="background:${corPosto(b.posto)}">${esc(String(b.posto).slice(0, 3))}</span><span>${esc(nomePosto(b.posto))}${r ? "" : ' <small class="suave">programado</small>'}</span><span class="onde">${lugarNoCarrinho(i, car)}</span><span></span></div>`;
            }).join("")}</div>
            <p class="suave alm-dica"><b>Carregue nesta ordem</b>, por trás${car?.niveis === 2 ? ": o nível 1 primeiro, depois o nível 2" : ""}. A primeira que você empurra desce até a frente e é a primeira a sair. ${fila.length}/${cap} bandejas.</p>`;
        let h = "";
        if (v.estado === "na_rua") {
            const ps = via ? paradasTodas(via) : [];
            h = `<p>O carrinho ${esc(v.carrinho)} está na rua${via?.agv ? ` com o ${esc(via.agv)}` : ""}${via?.retirada ? ", só recolhendo as vazias" : ""}. Volta para esta vaga com as vazias.</p>
                ${ps.length ? `<p class="suave">Paradas: ${esc(ps.map(p => `${nomePosto(p.posto)}${p.recolher ? " (recolher)" : ""}`).join(" → "))}.</p>` : ""}`;
        } else if (v.estado === "vazias") {
            h = `<p>Chegou com ${v.vazias} bandeja${v.vazias === 1 ? "" : "s"} vazia${v.vazias === 1 ? "" : "s"}. Tire as vazias por trás: elas aparecem na lista de entregas, por posto, para você montar o que as caixas pedem.</p>
                ${pode ? `<div class="alm-acoes"><button type="button" class="btn btn-primario" data-alm="esvaziou">Esvaziei: montar a próxima</button><button type="button" class="btn" data-alm="liberar">Tirar o carrinho da vaga</button></div>` : ""}`;
        } else if (v.estado === "pronto" || !editando) {
            const rec = via ? via.recolher || [] : [];
            h = `${via?.retirada ? `<p><b>Viagem só de retirada.</b> O Atta leva este carrinho vazio para recolher as vazias de ${esc(rec.map(nomePosto).join(", "))}.</p>` : fila.length ? ordemHtml() : `<p class="suave">Carrinho vazio.</p>`}
                ${rec.length && !via?.retirada ? `<p class="alm-ed-recolher">Na volta recolhe as vazias de <b>${esc(rec.map(nomePosto).join(", "))}</b>.</p>` : ""}
                ${pode && v.estado === "pronto" ? `<div class="alm-acoes"><button type="button" class="btn" data-alm="reabrir">Reabrir para mexer</button></div>` : ""}`;
        } else {
            const livres = d.carrinhos.filter(c => c.ativo && (c.id === v.carrinho || (!d.vagas.some(o => o.id !== v.id && o.carrinho === c.id) && !d.viagens.some(x => x.carrinho === c.id && x.estado === "na_rua"))));
            const saidas = e.circuito ? saidasDe(circuito(e.circuito), agora() - 60000, agora() + 6 * 3600000).slice(0, 12) : [];
            const rec = e.carrinho ? recolherPara(v, e.fila, e.carrinho, via?.id ?? null) : [];
            const detalhe = e.guia && fila.length ? `${htmlGuiaCarga(fila, carregadas, car)}${ordemHtml()}`
                : e.aberta != null && fila.some(b => String(b.reposicao || `p:${b.posto}`) === String(e.aberta)) ? htmlBandeja(v, e, e.aberta)
                : `<p class="suave alm-ed-dica">${fila.length ? "Toque numa bandeja para conferir o que vai nela, ou num cartão da lista para pôr mais uma." : "Toque num cartão da lista: a bandeja daquele posto vai para o carrinho."}</p>`;
            h = `<div class="alm-campos">
                    <label class="campo"><span>Carrinho de rota</span><select data-alm-campo="carrinho">${livres.length ? livres.map(c => `<option value="${esc(c.id)}" ${c.id === e.carrinho ? "selected" : ""}>${esc(c.id)}${c.nome ? " · " + esc(c.nome) : ""}</option>`).join("") : `<option value="">nenhum carrinho livre</option>`}</select></label>
                    <label class="campo"><span>Circuito</span><select data-alm-campo="circuito"><option value="">Avulsa (sai quando ficar pronta)</option>${d.circuitos.filter(c => c.ativo).map(c => `<option value="${esc(c.id)}" ${c.id === e.circuito ? "selected" : ""}>${esc(c.nome)}</option>`).join("")}</select></label>
                    ${e.circuito ? `<label class="campo"><span>Saída</span><select data-alm-campo="saida">${saidas.map(t => `<option value="${t}" ${Math.abs(t - (e.saida || 0)) < 60000 ? "selected" : ""}>${hhmm(t)}</option>`).join("")}</select></label>` : ""}
                </div>
                ${e.carrinho ? htmlSlots(e) : ""}
                ${rec.length ? `<p class="alm-ed-recolher">Na volta recolhe as vazias de <b>${esc(rec.map(nomePosto).join(", "))}</b> (relógio da retirada vencendo).</p>` : ""}
                <div class="alm-ed-detalhe">${detalhe}</div>
                <div class="alm-acoes alm-ed-acoes">
                    ${fila.length ? `<button type="button" class="btn" data-alm="${e.guia ? "montagem" : "guia"}">${e.guia ? "Voltar à montagem" : "Ver ordem de carga"}</button>` : ""}
                    <button type="button" class="btn" data-alm="sugerir" ${e.carrinho ? "" : "disabled"}>Encher pela lista</button>
                    ${fila.length ? `<button type="button" class="btn" data-alm="limpar">Limpar</button>` : ""}
                    <button type="button" class="btn btn-primario" data-alm="pronto" ${fila.length && e.carrinho ? "" : "disabled"}>Carrinho pronto</button>
                    ${v.estado !== "livre" ? `<button type="button" class="btn" data-alm="liberar">Tirar o carrinho da vaga</button>` : ""}
                </div>`;
        }
        ui.trocarHtml(document.getElementById("almModalLado"), h, forcar);
    }

    // grava a montagem (sem marcar pronto): o tablet do posto já vê "separado no carrinho"
    let timerFila = null;
    function salvarFila(imediato) {
        clearTimeout(timerFila);
        const id = aberta;
        const rodar = async () => {
            const v = d.vagas.find(o => o.id === id), e = edicao[id];
            if (!v || !e || !e.carrinho) return;
            const r = await montar(v.id, { carrinho: e.carrinho, circuito: e.circuito, saida: e.circuito ? e.saida : null, fila: e.fila, pronto: false });
            if (!r.ok) ui.aviso(r.erro, "erro");
            if (aberta === id) { desenharModal(true); }
            desenhar();
        };
        if (imediato || !naNuvem()) return rodar();
        timerFila = setTimeout(rodar, 350);
    }
    function porNoCarrinho(e, r, bandejas = r.bandejas) {
        const cap = capacidade(e.carrinho);
        const cabem = Math.min(bandejas, cap - e.fila.length);
        if (cabem <= 0) return false;
        for (let i = 0; i < cabem; i++) e.fila.push({ posto: r.posto, reposicao: r.id });
        e.fila = ordenarFila(e.fila, circuito(e.circuito));
        e.aberta = r.id; e.guia = false;
        return true;
    }
    // muda o que vai na bandeja (part numbers das vazias e bandejas) e grava
    async function mudarBandeja(r, mudar) {
        const itens = r.itens.map(i => Object.assign({}, i));
        let bandejas = r.bandejas;
        const res = mudar(itens, bandejas);
        if (res && res.bandejas != null) bandejas = res.bandejas;
        r.itens = itens.filter(i => i.de !== "vazia" || (i.qtd || 0) > 0);
        r.bandejas = bandejas;
        desenharModal(true);
        const x = await reposicaoMontagem(r.id, r.itens, bandejas);
        if (!x.ok) { ui.aviso(x.erro, "erro"); await carregar(true); }
        desenharModal(true);
    }

    // 0.41: "Próxima: 3ª bandeja · Prensa 2 · nível 1, trás" e o botão Carreguei
    function htmlGuiaCarga(fila, carregadas, car) {
        if (carregadas >= fila.length) {
            return `<div class="alm-guia feita" role="status"><b>Todas as ${fila.length} bandejas carregadas.</b><span>Confira e marque “Carrinho pronto”.</span>
                <span class="alm-guia-acoes"><button type="button" class="btn btn-mini" data-alm="voltarUma">Voltar uma</button></span></div>`;
        }
        const b = fila[carregadas];
        const r = b.reposicao ? d.reposicoes.find(x => x.id === b.reposicao) : null;
        const itens = r && r.itens && r.itens.length ? r.itens.slice(0, 6).map(i => i.pn).join(", ") + (r.itens.length > 6 ? "…" : "") : "";
        return `<div class="alm-guia" role="status" aria-live="polite">
            <span class="alm-guia-n">${carregadas + 1}ª de ${fila.length}</span>
            <span class="alm-bolinha p" style="background:${corPosto(b.posto)}">${esc(String(b.posto).slice(0, 3))}</span>
            <span class="alm-guia-txt"><b>Bandeja de ${esc(nomePosto(b.posto))}</b><span>vai no <b>${lugarNoCarrinho(carregadas, car)}</b>${itens ? ` · ${esc(itens)}` : ""}</span></span>
            <span class="alm-guia-acoes">${carregadas ? `<button type="button" class="btn btn-mini" data-alm="voltarUma">Voltar uma</button>` : ""}<button type="button" class="btn btn-primario" data-alm="carreguei">Carreguei</button></span>
        </div>`;
    }

    async function salvarEdicao(pronto) {
        const v = d.vagas.find(o => o.id === aberta);
        const e = edicao[aberta];
        if (!v || !e) return;
        if (!e.carrinho) { ui.aviso("Escolha o carrinho de rota.", "aviso"); return; }
        clearTimeout(timerFila);
        const recolher = pronto ? recolherPara(v, e.fila, e.carrinho, viagemDaVaga(v)?.id ?? null) : [];
        const r = await montar(v.id, { carrinho: e.carrinho, circuito: e.circuito, saida: e.circuito ? e.saida : null, fila: e.fila, pronto, recolher });
        if (!r.ok) { ui.aviso(r.erro, "erro"); return; }
        if (pronto) { delete edicao[aberta]; ui.aviso(`${v.nome}: carrinho pronto. O despachante manda um Atta${e.saida ? ` para a saída das ${hhmm(e.saida)}` : ""}${recolher.length ? `; na volta ele recolhe as vazias de ${recolher.map(nomePosto).join(", ")}` : ""}.`, "sucesso"); fecharVaga(); }
        else desenhar();
    }

    async function novoPedido() {
        const ps = postosDeViagem();
        if (!ps.length) { ui.aviso("Nenhum posto com fluxo de reposição ou transferência. Configure em Operação › Postos.", "aviso"); return; }
        const v = await ui.formulario({ titulo: "Pedido para um posto", texto: "Para um posto que pediu por telefone ou rádio.", confirmar: "Pedir",
            campos: [{ nome: "posto", rotulo: "Posto", opcoes: ps.map(p => [p.id, `${p.nome || p.id} (${p.id}) · ${fluxoViagem(p).modo === "transferencia" ? "transferência" : "reposição"}`]), largo: true },
                { nome: "bandejas", rotulo: "Bandejas", opcoes: [["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]], valor: "1" }] });
        if (!v) return;
        const r = await pedirReposicao(v.posto, Number(v.bandejas), [], "almoxarifado", null, { fluxo: fluxoViagem(posto(v.posto))?.id || "" });
        if (!r.ok) ui.aviso(r.erro, "erro"); else ui.aviso(r.juntou ? "Juntou com o pedido aberto do posto." : "Pedido criado.", "sucesso");
    }

    function modoTv(on) {
        tv = on;
        document.body.classList.toggle("almox-tv", on);
        if (on) document.documentElement.requestFullscreen?.().catch(() => {});
        else if (document.fullscreenElement) document.exitFullscreen?.();
        const c = document.getElementById("almoxConteudo");
        if (c) c.innerHTML = "";
        carros.clear();
        desenhar();
    }
    async function sairDaConta() {
        if (!window.Nuvem || !Nuvem.emNuvem || !Nuvem.emNuvem()) { modoTv(false); ui.aviso("Sem nuvem não há conta para sair.", "aviso"); return; }
        const ok = await ui.confirmar({ titulo: "Sair da conta?", texto: "Esta tela volta para o login. As viagens continuam: quem entrar de novo vê tudo como está.", confirmar: "Sair" });
        if (ok) { modoTv(false); Nuvem.sair(); }
    }

    /* ---------- cadastros (Configurar) ---------- */
    async function configurar() {
        const linhas = (titulo, itens, add, attr, desc) => `<section class="alm-cfg-sec"><div class="alm-cfg-cab"><h3>${titulo}</h3><button type="button" class="btn btn-mini" data-alm-cfg-novo="${add}">${ui.icone("mais", "icone-p")}Novo</button></div>
            ${itens.length ? `<ul class="alm-cfg-lista">${itens.map(i => `<li><button type="button" class="alm-cfg-item" data-alm-cfg-${attr}="${esc(i.id)}"><b>${esc(i.id)}</b><span>${desc(i)}</span></button></li>`).join("")}</ul>` : `<p class="suave">Nenhum ainda.</p>`}</section>`;
        let fundo = document.getElementById("almCfg");
        if (!fundo) {
            fundo = document.createElement("div");
            fundo.id = "almCfg";
            fundo.className = "modal-overlay ativo";
            document.body.appendChild(fundo);
        }
        fundo.innerHTML = `<div class="modal alm-cfg" role="dialog" aria-modal="true" aria-labelledby="almCfgTitulo"><div class="modal-cabecalho"><div><h2 id="almCfgTitulo">Configurar o abastecimento</h2><p class="suave">Circuitos, carrinhos de rota e vagas do almoxarifado</p></div><button type="button" class="btn btn-mini" data-alm-cfg="fechar" aria-label="Fechar">×</button></div>
            <div class="modal-corpo">
            ${linhas("Circuitos", d.circuitos, "circuito", "circuito", c => `${esc(c.nome)} · ${esc(c.postos.join(" → ") || "sem postos")} · a cada ${c.cadaMin} min, ${esc(c.primeira)}–${esc(c.ultima)}${c.ativo ? "" : " · desligado"}`)}
            ${linhas("Carrinhos de rota", d.carrinhos, "carrinho", "carrinho", c => `${esc(c.nome || "")} ${c.tag ? `· tag ${esc(c.tag)}` : "· sem tag"} · ${c.niveis * c.porNivel} bandejas${c.ativo ? "" : " · fora de uso"}`)}
            ${linhas("Vagas", vagas(), "vaga", "vaga", v => `${esc(v.nome)} · ponto ${esc(v.ponto || "—")}${v.supermercado ? ` · ${esc(v.supermercado)}` : ""}`)}
            </div></div>`;
    }
    function pontosDaPlanta() {
        try { return (plantaPublicada()?.nos || []).filter(n => n.tipo !== "via").map(n => [n.id, `${n.id}${n.nome ? " · " + n.nome : ""}`]); } catch (e) { return []; }
    }
    const campoExcluir = id => (id ? [{ nome: "excluir", rotulo: "Excluir este cadastro", tipo: "checkbox", valor: false, largo: true }] : []);
    async function excluiu(v, tabela, id, fora) {
        if (!v.excluir || !id) return false;
        if (!await ui.confirmar({ titulo: `Excluir ${id}?`, texto: "Não volta. As viagens que já aconteceram continuam nos indicadores.", confirmar: "Excluir", perigo: true })) return true;
        await removerCadastro(tabela, id);
        ui.aviso(`${id} excluído.`, "sucesso");
        if (!fora) configurar();
        return true;
    }
    async function editarCadastro(tipo, id, opcoes = {}) {
        try {
            if (tipo === "circuito") {
                const c = circuito(id) || { id: "", nome: "", postos: [], programados: [], cadaMin: 30, primeira: "07:00", ultima: "22:00", ativo: true };
                const rep = postosDeViagem().map(p => p.id);
                const v = await ui.formulario({ titulo: id ? `Circuito ${id}` : "Novo circuito", confirmar: "Salvar", texto: `Postos com reposição ou transferência: ${rep.join(", ") || "nenhum ainda"}.`,
                    campos: [{ nome: "id", rotulo: "Código", valor: c.id, obrigatorio: true, max: 16 }, { nome: "nome", rotulo: "Nome", valor: c.nome, obrigatorio: true, max: 40 },
                        { nome: "postos", rotulo: "Postos, na ordem da rota (separados por vírgula)", valor: c.postos.join(", "), largo: true },
                        { nome: "programados", rotulo: "Recebem 1 bandeja em toda saída, mesmo sem pedir (opcional)", valor: c.programados.join(", "), largo: true },
                        { nome: "cadaMin", rotulo: "Sai a cada (min)", tipo: "number", valor: c.cadaMin }, { nome: "primeira", rotulo: "Primeira saída", valor: c.primeira, placeholder: "07:00" },
                        { nome: "ultima", rotulo: "Última saída", valor: c.ultima, placeholder: "22:00" }, { nome: "ativo", rotulo: "Ligado", tipo: "checkbox", valor: c.ativo, largo: false }].concat(campoExcluir(id)) });
                if (!v) return;
                if (await excluiu(v, "circuitos", id, opcoes.fora)) return;
                const lista = s => String(s || "").split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
                const postos = lista(v.postos), progr = lista(v.programados);
                const falta = postos.concat(progr).filter(p => !rep.includes(p));
                if (falta.length) { ui.aviso(`Não têm fluxo de reposição nem de transferência: ${falta.join(", ")}.`, "erro"); return; }
                if (!/^[A-Za-z0-9_-]{1,16}$/.test(v.id)) { ui.aviso("Código: até 16 letras, números, - ou _.", "erro"); return; }
                if (!/^[0-2]\d:[0-5]\d$/.test(v.primeira) || !/^[0-2]\d:[0-5]\d$/.test(v.ultima)) { ui.aviso("Horários no formato 07:00.", "erro"); return; }
                await salvarCadastro("circuitos", { id: v.id, nome: v.nome.trim(), postos, programados: progr.filter(p => postos.includes(p)), cadaMin: Math.max(5, Math.min(480, Math.round(Number(v.cadaMin) || 30))), primeira: v.primeira, ultima: v.ultima, ativo: v.ativo }, id || null);
            } else if (tipo === "carrinho") {
                const c = carrinho(id) || { id: "", nome: "", tag: "", niveis: 2, porNivel: 2, ativo: true };
                const v = await ui.formulario({ titulo: id ? `Carrinho ${id}` : "Novo carrinho de rota", confirmar: "Salvar",
                    campos: [{ nome: "id", rotulo: "Código (o da etiqueta do carrinho)", valor: c.id, obrigatorio: true, max: 16 }, { nome: "nome", rotulo: "Nome (opcional)", valor: c.nome, max: 40 },
                        { nome: "tag", rotulo: "Tag RFID (o Atta confere ao pegar)", valor: c.tag, max: 10, placeholder: "0C00000001" },
                        { nome: "niveis", rotulo: "Níveis de cheias", opcoes: [["2", "2 (caixas de 147 mm)"], ["1", "1 (caixas de 280 mm)"]], valor: String(c.niveis) },
                        { nome: "porNivel", rotulo: "Bandejas por nível", opcoes: [["2", "2"], ["3", "3"], ["4", "4"], ["1", "1"]], valor: String(c.porNivel) },
                        { nome: "ativo", rotulo: "Em uso", tipo: "checkbox", valor: c.ativo, largo: false }].concat(campoExcluir(id)) });
                if (!v) return;
                if (await excluiu(v, "carrinhos_rota", id, opcoes.fora)) return;
                if (!/^[A-Za-z0-9_-]{1,16}$/.test(v.id)) { ui.aviso("Código: até 16 letras, números, - ou _.", "erro"); return; }
                if (v.tag && !/^[0-9A-Fa-f]{1,10}$/.test(v.tag)) { ui.aviso("A tag tem até 10 dígitos hexadecimais.", "erro"); return; }
                await salvarCadastro("carrinhos_rota", { id: v.id, nome: v.nome.trim(), tag: v.tag.toUpperCase(), niveis: Number(v.niveis), porNivel: Number(v.porNivel), ativo: v.ativo }, id || null);
            } else {
                const vg = d.vagas.find(o => o.id === id) || { id: "", nome: "", ponto: "", ordem: d.vagas.length + 1, supermercado: "" };
                const pts = pontosDaPlanta();
                const sups = typeof Fluxos !== "undefined" ? Fluxos.estacoesDe(plantaPublicada(), "supermercado").map(e => [e.id, e.nome ? `${e.nome} (${e.id})` : e.id]) : [];
                const v = await ui.formulario({ titulo: id ? `Vaga ${id}` : "Nova vaga", confirmar: "Salvar",
                    campos: [{ nome: "id", rotulo: "Código", valor: vg.id, obrigatorio: true, max: 16 }, { nome: "nome", rotulo: "Nome", valor: vg.nome || (vg.id ? "" : `Vaga ${d.vagas.length + 1}`), obrigatorio: true, max: 40 },
                        pts.length ? { nome: "ponto", rotulo: "Ponto da planta (onde o Atta pega e devolve)", opcoes: [["", "—"]].concat(pts), valor: vg.ponto, largo: true } : { nome: "ponto", rotulo: "Ponto da planta", valor: vg.ponto, largo: true },
                        { nome: "ordem", rotulo: "Ordem na tela", tipo: "number", valor: vg.ordem }]
                        .concat(sups.length ? [{ nome: "supermercado", rotulo: "Supermercado desta vaga", opcoes: [["", sups.length === 1 ? "o único" : "qualquer um"]].concat(sups), valor: vg.supermercado || "", largo: true }] : [])
                        .concat(campoExcluir(id)) });
                if (!v) return;
                if (await excluiu(v, "vagas", id, opcoes.fora)) return;
                if (!/^[A-Za-z0-9_-]{1,16}$/.test(v.id)) { ui.aviso("Código: até 16 letras, números, - ou _.", "erro"); return; }
                await salvarCadastro("vagas", { id: v.id, nome: v.nome.trim(), ponto: v.ponto, ordem: Math.round(Number(v.ordem) || 0), supermercado: v.supermercado || "" }, id || null);
            }
            ui.aviso("Salvo.", "sucesso");
            if (!opcoes.fora) configurar();
        } catch (e) { ui.aviso(erroDe(e), "erro"); }
    }

    /* ---------- eventos ---------- */
    document.addEventListener("click", async evento => {
        const alvo = evento.target;
        const cfg = alvo.closest("#almCfg");
        if (cfg) {
            if (alvo === cfg || alvo.closest("[data-alm-cfg='fechar']")) { cfg.remove(); desenhar(); return; }
            const novo = alvo.closest("[data-alm-cfg-novo]");
            if (novo) { editarCadastro(novo.dataset.almCfgNovo, null); return; }
            const it = alvo.closest("[data-alm-cfg-circuito],[data-alm-cfg-carrinho],[data-alm-cfg-vaga]");
            if (it) {
                const [tipo, id] = it.dataset.almCfgCircuito ? ["circuito", it.dataset.almCfgCircuito] : it.dataset.almCfgCarrinho ? ["carrinho", it.dataset.almCfgCarrinho] : ["vaga", it.dataset.almCfgVaga];
                editarCadastro(tipo, id);
            }
            return;
        }
        const modal = alvo.closest("#almModal");
        if (modal && alvo === modal) { fecharVaga(); return; }
        const b = alvo.closest("[data-alm],[data-alm-vaga],[data-alm-por],[data-alm-cancelar],[data-alm-tirar],[data-alm-ped],[data-alm-rep]");
        if (!b || !(b.closest("#almoxarifado") || b.closest("#almModal") || b.closest(".alm-tv-sair"))) return;
        const e = aberta ? edicao[aberta] : null;
        if (b.dataset.almVaga) { abrirVaga(b.dataset.almVaga); return; }
        if (b.dataset.almPed) {
            const id = Number(b.dataset.id), acao = b.dataset.almPed;
            if (acao === "pronto") {
                if (!(await conferirOrdem(`ped-${id}`))) return;
                const r = await Despacho.marcarPronto(id);
                ui.aviso(r.ok ? `Pedido #${id} pronto: o despachante manda um Atta buscar.` : r.erro, r.ok ? "sucesso" : "erro");
            } else if (acao === "falta") {
                const v = await ui.formulario({ titulo: `Falta material · pedido #${id}`, texto: "O pedido para aqui e o posto vê o aviso. Fica no histórico. Apague o texto para tirar o aviso.", confirmar: "Salvar",
                    campos: [{ nome: "texto", rotulo: "O que falta", valor: Despacho.lista().find(p => p.id === id)?.falta || "", max: 120, largo: true, placeholder: "Ex.: chapa 2 mm, chega às 14h" }] });
                if (!v) return;
                const r = await Despacho.marcarFalta(id, v.texto);
                if (!r.ok) ui.aviso(r.erro, "erro");
            } else if (acao === "adiar") {
                const v = await ui.formulario({ titulo: `Adiar · pedido #${id}`, texto: "O pedido desce na fila até a hora escolhida. O posto vê a nova previsão.", confirmar: "Adiar",
                    campos: [{ nome: "min", rotulo: "Por quanto tempo", opcoes: [["10", "10 min"], ["20", "20 min"], ["30", "30 min"], ["60", "1 hora"], ["0", "Tirar o adiamento"]], valor: "20" }] });
                if (!v) return;
                const r = await Despacho.adiar(id, Number(v.min));
                if (!r.ok) ui.aviso(r.erro, "erro");
            }
            desenhar();
            return;
        }
        if (b.dataset.almRep) {
            const id = Number(b.dataset.id), acao = b.dataset.almRep;
            const r0 = d.reposicoes.find(x => x.id === id);
            if (!r0) return;
            let r;
            if (acao === "expressa") {
                if (!(await ui.confirmar({ titulo: "Viagem expressa", texto: `Um carrinho só com ${r0.bandejas} bandeja${r0.bandejas > 1 ? "s" : ""} de ${nomePosto(r0.posto)}, pronto para sair agora, com as missões urgentes. Monte o carrinho na vaga que o sistema escolher.`, confirmar: "Montar a expressa" }))) return;
                r = await viagemExpressa(id);
                if (r.ok) ui.aviso(`Viagem expressa na ${r.viagem?.vaga || "vaga"}: carregue as bandejas de ${nomePosto(r0.posto)}. O despachante já manda um Atta.`, "sucesso");
            } else if (acao === "primeira") {
                r = await primeiraDaProxima(id, !r0.primeira);
            } else if (acao === "falta") {
                const v = await ui.formulario({ titulo: `Falta material · ${nomePosto(r0.posto)}`, texto: "O pedido para aqui e o posto vê o aviso. Fica no histórico. Apague o texto para tirar o aviso.", confirmar: "Salvar",
                    campos: [{ nome: "texto", rotulo: "O que falta", valor: r0.falta || "", max: 120, largo: true, placeholder: "Ex.: parafuso M6, chega amanhã" }] });
                if (!v) return;
                r = await faltaReposicao(id, v.texto);
            }
            if (r && !r.ok) ui.aviso(r.erro, "erro");
            desenhar();
            return;
        }
        if (b.dataset.almPor) {
            if (!aberta || !e) return;
            const r = d.reposicoes.find(x => x.id === Number(b.dataset.almPor));
            if (!r) return;
            if (e.fila.some(x => x.reposicao === r.id)) e.fila = e.fila.filter(x => x.reposicao !== r.id);
            else {
                if (r.falta && !(await ui.confirmar({ titulo: "Este pedido está com falta", texto: `Marcado: falta ${r.falta}. Pôr no carrinho mesmo assim?`, confirmar: "Pôr" }))) return;
                if (!(await conferirOrdem(`rep-${r.id}`))) return;
                const cap = capacidade(e.carrinho);
                const cabem = Math.min(r.bandejas, cap - e.fila.length);
                if (cabem <= 0) { ui.aviso(`O carrinho já está cheio (${cap} bandejas).`, "aviso"); return; }
                for (let i = 0; i < cabem; i++) e.fila.push({ posto: r.posto, reposicao: r.id });
                e.fila = ordenarFila(e.fila, circuito(e.circuito));
                e.aberta = r.id; e.guia = false;
            }
            desenhar(); desenharModal(true); salvarFila();
            return;
        }
        if (b.dataset.almCancelar) {
            if (!await ui.confirmar({ titulo: "Cancelar o pedido?", texto: "O posto vê que o pedido foi cancelado.", confirmar: "Cancelar o pedido" })) return;
            const r = await cancelarReposicao(Number(b.dataset.almCancelar), "cancelado no almoxarifado");
            if (!r.ok) ui.aviso(r.erro, "erro");
            return;
        }
        if (b.dataset.almTirar != null && e) { e.fila.splice(Number(b.dataset.almTirar), 1); desenharModal(true); desenhar(); return; }
        const acao = b.dataset.alm;
        if (acao === "fechar") fecharVaga();
        if (acao === "config") configurar();
        if (acao === "tv") modoTv(true);
        if (acao === "sair-tv") modoTv(false);
        if (acao === "sair-conta") sairDaConta();
        if (acao === "novo-pedido") novoPedido();
        if (acao === "periodo") { if (typeof Indicadores !== "undefined" && Indicadores.abrirAba) Indicadores.abrirAba("abastecimento"); if (typeof mudarTela === "function") mudarTela("indicadores"); }
        if (acao === "sugerir" && e) {
            const v = d.vagas.find(o => o.id === aberta);
            const alvoFila = sugerirFila(v, e.circuito, e.carrinho);
            e.fila = []; e.aberta = null; e.guia = false;
            desenharModal(true);
            alvoFila.forEach((x, i) => setTimeout(() => { if (edicao[aberta] === e) { e.fila = alvoFila.slice(0, i + 1); desenharModal(true); } }, 300 * (i + 1)));
            setTimeout(() => { if (edicao[aberta] === e) salvarFila(true); desenhar(); }, 300 * (alvoFila.length + 1));
            if (!alvoFila.length) ui.aviso("Nada na lista para este carrinho.", "aviso");
        }
        if (acao === "limpar" && e) { e.fila = []; e.aberta = null; e.guia = false; desenharModal(true); desenhar(); salvarFila(); }
        if (acao === "guia" && e) { e.guia = true; desenharModal(true); }
        if (acao === "montagem" && e) { e.guia = false; desenharModal(true); }
        if (acao === "fecharBandeja" && e) { e.aberta = null; desenharModal(true); }
        if (acao === "montar") abrirMontagem();
        // 0.41: a guia de carga
        if ((acao === "carreguei" || acao === "voltarUma") && aberta) {
            const v = d.vagas.find(o => o.id === aberta);
            const fila = v ? filaDaVaga(v) : [];
            const n = carregadasDe(aberta, fila);
            gravarCarregadas(aberta, fila, acao === "carreguei" ? n + 1 : n - 1);
            desenharModal(true);
        }
        if (acao === "pronto") salvarEdicao(true);
        if (acao === "reabrir") {
            const v = d.vagas.find(o => o.id === aberta);
            const via = viagemDaVaga(v);
            if (via && (via.pedidos || []).length) { ui.aviso("O despachante já pediu um Atta para este carrinho.", "aviso"); return; }
            edicao[aberta] = { carrinho: v.carrinho, circuito: via?.circuito || "", saida: via?.saidaPrevista || null, fila: via ? via.fila.slice() : [] };
            const r = await montar(v.id, { carrinho: v.carrinho, circuito: via?.circuito, saida: via?.saidaPrevista, fila: edicao[aberta].fila, pronto: false });
            if (!r.ok) ui.aviso(r.erro, "erro");
            desenharModal(true);
        }
        if (acao === "esvaziou") {
            const v = d.vagas.find(o => o.id === aberta);
            const r = await definirVaga(v.id, v.carrinho, "montando");
            if (!r.ok) { ui.aviso(r.erro, "erro"); return; }
            delete edicao[aberta];
            abrirVaga(v.id);
        }
        if (acao === "liberar") {
            const v = d.vagas.find(o => o.id === aberta);
            if (!await ui.confirmar({ titulo: `Tirar o carrinho da ${v.nome}?`, texto: "A vaga fica livre. Se havia uma viagem sendo montada, os pedidos voltam para a fila.", confirmar: "Tirar" })) return;
            const r = await definirVaga(v.id, "", "livre");
            if (!r.ok) { ui.aviso(r.erro, "erro"); return; }
            delete edicao[aberta];
            fecharVaga();
        }
    });
    // 0.42: o editor do carrinho
    document.addEventListener("click", async evento => {
        const b = evento.target.closest("#almModal [data-alm-ed-por], #almModal [data-alm-ed-abrir], #almModal [data-alm-ed-pn], #almModal [data-alm-ed-menos], #almModal [data-alm-ed-bandejas], #almModal [data-alm-ed-tirar], #almModal [data-alm-ed-semvazias], #almModal [data-alm-ed-juntar], #almModal [data-alm-ed-expressa], #almModal [data-alm-ed-trocar]");
        if (!b || !aberta || !podeMontar()) return;
        const e = edicao[aberta];
        if (!e) return;
        const ds = b.dataset;
        if (ds.almEdPor) {
            const r = d.reposicoes.find(x => x.id === Number(ds.almEdPor));
            if (!r || r.estado !== "aberto") return;
            if (r.falta && !(await ui.confirmar({ titulo: "Este pedido está com falta", texto: `Marcado: falta ${r.falta}. Pôr no carrinho mesmo assim?`, confirmar: "Pôr" }))) return;
            if (!(await conferirOrdem(`rep-${r.id}`))) return;
            if (!porNoCarrinho(e, r)) { ui.aviso(`O carrinho já está cheio (${capacidade(e.carrinho)} bandejas).`, "aviso"); return; }
            desenharModal(true); salvarFila();
            return;
        }
        if (ds.almEdAbrir != null) { e.aberta = ds.almEdAbrir; e.guia = false; desenharModal(true); return; }
        if (ds.almEdTirar != null) {
            const k = ds.almEdTirar;
            e.fila = e.fila.filter(x => String(x.reposicao || `p:${x.posto}`) !== k);
            e.aberta = null;
            desenharModal(true); salvarFila();
            return;
        }
        if (ds.almEdSemvazias) {
            const id = Number(ds.almEdSemvazias);
            const r0 = d.reposicoes.find(x => x.id === id);
            if (!r0 || !(await ui.confirmar({ titulo: "Nenhuma vazia veio deste posto?", texto: r0.origem === "vazias" && !r0.itens.some(i => i.de !== "vazia") ? `O cartão de ${nomePosto(r0.posto)} sai da lista: o Atta encostou, mas o posto não tinha caixa vazia.` : `${nomePosto(r0.posto)} continua com o pedido do tablet; só a marca das vazias sai.`, confirmar: "Nenhuma veio" }))) return;
            const x = await semVazias(id);
            if (!x.ok) { ui.aviso(x.erro, "erro"); return; }
            const rr = d.reposicoes.find(o => o.id === id);
            if (!rr || rr.estado === "cancelado") { e.fila = e.fila.filter(o => o.reposicao !== id); e.aberta = null; salvarFila(); }
            desenharModal(true);
            return;
        }
        if (ds.almEdJuntar) {
            const de = Number(ds.almEdJuntar), para = Number(ds.para);
            const x = await juntarReposicao(de, para);
            if (!x.ok) { ui.aviso(x.erro, "erro"); return; }
            e.fila = ordenarFila(e.fila, circuito(e.circuito));
            e.aberta = para; e.guia = false;
            desenharModal(true); salvarFila();
            return;
        }
        if (ds.almEdExpressa) {
            const id = Number(ds.almEdExpressa);
            const r0 = d.reposicoes.find(x => x.id === id);
            if (!r0) return;
            if (!(await ui.confirmar({ titulo: "Viagem expressa", texto: `Um carrinho só com ${r0.bandejas} bandeja${r0.bandejas > 1 ? "s" : ""} de ${nomePosto(r0.posto)}, pronto para sair agora, com as missões urgentes. Monte o carrinho na vaga que o sistema escolher.`, confirmar: "Montar a expressa" }))) return;
            const x = await viagemExpressa(id);
            ui.aviso(x.ok ? `Viagem expressa na ${x.viagem?.vaga || "vaga"}: carregue as bandejas de ${nomePosto(r0.posto)}. O despachante já manda um Atta.` : x.erro, x.ok ? "sucesso" : "erro");
            desenharModal(true); desenhar();
            return;
        }
        if (ds.almEdTrocar) {
            const id = Number(ds.almEdTrocar), sai = ds.sai;
            const r0 = d.reposicoes.find(x => x.id === id);
            if (!r0) return;
            if (!(await ui.confirmar({ titulo: `Trocar a bandeja de ${nomePosto(sai)}?`, texto: `A bandeja de ${nomePosto(sai)} sai deste carrinho e volta para o topo da lista (as caixas dela ficam separadas na bancada, para o próximo carrinho). No lugar entra ${nomePosto(r0.posto)}.`, confirmar: "Trocar" }))) return;
            const saem = [...new Set(e.fila.filter(x => x.posto === sai && x.reposicao).map(x => x.reposicao))];
            e.fila = e.fila.filter(x => x.posto !== sai);
            if (!porNoCarrinho(e, r0)) { ui.aviso("Ainda não cabe.", "aviso"); return; }
            desenharModal(true);
            await salvarFila(true);
            for (const idR of saem) await primeiraDaProxima(idR, true);
            desenharModal(true);
            return;
        }
        const r = e.aberta != null ? d.reposicoes.find(x => String(x.id) === String(e.aberta)) : null;
        if (!r) return;
        if (ds.almEdPn != null) {
            const pn = ds.almEdPn;
            const ped = r.itens.some(i => i.de !== "vazia" && i.pn === pn);
            const temV = r.itens.some(i => i.de === "vazia" && i.pn === pn);
            const rep = jaRepostos(r).get(pn);
            if (ped && !temV && !(await ui.confirmar({ titulo: `${pn} já está nesta bandeja`, texto: `O posto pediu ${pn} pelo tablet: a caixa vazia que chegou é a mesma. Veio outra caixa de ${pn}?`, confirmar: "Veio outra: somar" }))) return;
            if (!ped && rep && !temV && !(await ui.confirmar({ titulo: `${pn} já foi reposto`, texto: `${pn} foi entregue às ${hhmm(rep)} por pedido: esta caixa vazia é a que voltou. Montar mais uma mesmo assim?`, confirmar: "Montar" }))) return;
            const info = pnsDoPosto(r.posto).find(i => i.pn === pn) || r.itens.find(i => i.pn === pn) || { pn };
            await mudarBandeja(r, itens => {
                const i = itens.find(x => x.de === "vazia" && x.pn === pn);
                if (i) i.qtd = Math.min(20, (i.qtd || 1) + 1);
                else if (itens.length >= 40) ui.aviso("Uma bandeja leva no máximo 40 itens.", "aviso");
                else itens.push({ pn, cor: info.cor || "", nome: info.nome || "", de: "vazia", qtd: 1 });
            });
            return;
        }
        if (ds.almEdMenos != null) { await mudarBandeja(r, itens => { const i = itens.find(x => x.de === "vazia" && x.pn === ds.almEdMenos); if (i) i.qtd = (i.qtd || 1) - 1; }); return; }
        if (ds.almEdBandejas != null) {
            const atual = e.fila.filter(x => x.reposicao === r.id).length;
            const n = Math.max(1, Math.min(4, atual + Number(ds.almEdBandejas)));
            if (n === atual) return;
            if (n > atual && e.fila.length + (n - atual) > capacidade(e.carrinho)) { ui.aviso("Não cabe mais uma bandeja neste carrinho.", "aviso"); return; }
            const i0 = e.fila.findIndex(x => x.reposicao === r.id);
            const sem = e.fila.filter(x => x.reposicao !== r.id);
            sem.splice(Math.max(0, i0), 0, ...Array.from({ length: n }, () => ({ posto: r.posto, reposicao: r.id })));
            e.fila = ordenarFila(sem, circuito(e.circuito));
            await mudarBandeja(r, () => ({ bandejas: n }));
            salvarFila();
        }
    });

    document.addEventListener("change", evento => {
        const sup = evento.target.closest("[data-alm-sup]");
        if (sup) { supFiltro = sup.value; try { localStorage.setItem(chaveSup(), supFiltro); } catch (e) { /* ignora */ } desenhar(); return; }
        const c = evento.target.closest("#almModal [data-alm-campo]");
        if (!c || !aberta || !edicao[aberta]) return;
        const e = edicao[aberta];
        if (c.dataset.almCampo === "carrinho") { e.carrinho = c.value; e.fila = e.fila.slice(0, capacidade(c.value)); }
        if (c.dataset.almCampo === "circuito") { e.circuito = c.value; e.saida = c.value ? (saidasDe(circuito(c.value), agora() - 60000, agora() + 6 * 3600000)[0] || null) : null; e.fila = ordenarFila(e.fila, circuito(c.value)); }
        if (c.dataset.almCampo === "saida") e.saida = Number(c.value) || null;
        desenharModal(true);
        if (e.carrinho && (e.fila.length || c.dataset.almCampo === "carrinho")) salvarFila();
    });
    document.addEventListener("keydown", evento => {
        if (evento.key !== "Escape") return;
        if (document.getElementById("almCfg")) { document.getElementById("almCfg").remove(); return; }
        if (aberta) fecharVaga();
    });

    // 0.42: viagem só de retirada. A aba que despacha confere a cada 20 s: posto com o relógio
    // vencido e nenhuma viagem que passe nele: o carrinho vazio parado numa vaga sai para recolher
    // (até a capacidade, com os que vencem em até 10 min).
    let ultimaVerificacao = 0, verificando = false;
    async function verificarRetiradas(forcar = false) {
        if (verificando || (!forcar && agora() - ultimaVerificacao < 20000)) return [];
        ultimaVerificacao = agora();
        if (typeof Despacho !== "undefined" && Despacho.lider && !Despacho.lider().eu) return [];
        if (naNuvem() && !(Nuvem.pode("despachar") || Nuvem.pode("almoxarifado"))) return [];
        verificando = true;
        const feitas = [];
        try {
            for (const sup of [...new Set(d.vagas.map(v => v.supermercado || ""))]) {
                if (!vencidosSemViagem(sup).length) continue;
                const vaga = vagas().find(v => (!sup || !v.supermercado || v.supermercado === sup) && v.estado === "montando" && v.carrinho
                    && !(viagemDaVaga(v)?.fila || []).length && viagemDaVaga(v)?.estado !== "pronto" && v.id !== aberta);
                if (!vaga) continue;
                const lista = ordenarRetirada(postosParaRecolher({ sup, max: capacidade(vaga.carrinho) }));
                if (!lista.length) continue;
                const r = await montarRetirada(vaga.id, lista);
                if (r.ok) feitas.push({ vaga: vaga.id, postos: lista });
                else console.warn("Retirada:", r.erro);
            }
        } finally { verificando = false; }
        return feitas;
    }

    function abrir() {
        carregar(true).then(desenhar);
        desenhar();
    }
    // recarrega da nuvem: a cada 5 s com a tela aberta (ou na aba que despacha), senão a cada 30 s
    function tique() {
        if (document.hidden) return;
        const tela = document.getElementById("almoxarifado")?.classList.contains("ativa");
        const lider = typeof Despacho !== "undefined" && Despacho.lider && Despacho.lider().eu;
        const posto = document.getElementById("posto")?.classList.contains("ativa");
        const intervalo = tela || lider || posto ? 5000 : 30000;
        if (lider || !naNuvem()) verificarRetiradas().catch(e => console.warn(e));
        if (naNuvem() && agora() - ultimaCarga >= intervalo - 200) carregar().then(() => { if (tela) desenhar(); }).catch(() => {});
        else if (tela && agora() % 5000 < 1000) desenhar();
    }
    // o que mudou (aqui ou em outra aba) aparece na hora
    ouvintes.add(() => { if (document.getElementById("almoxarifado")?.classList.contains("ativa")) desenhar(); });
    timer = setInterval(tique, 1000);
    setTimeout(() => carregar().catch(() => {}), 1500);
    addEventListener("storage", e => { if (e.key === CHAVE && !naNuvem()) { d = lerLocal(); avisar(); desenhar(); } });

    // 0.40: a fila de preparo também mostra os pedidos "preparando" do despacho
    setTimeout(() => { if (typeof Despacho !== "undefined" && Despacho.ouvir) Despacho.ouvir(() => { if (document.getElementById("almoxarifado")?.classList.contains("ativa")) desenhar(); avisar(); }); }, 0);
    // o login do almoxarifado abre direto nesta tela
    if (window.Nuvem && Nuvem.emNuvem && Nuvem.emNuvem() && Nuvem.papel() === "almoxarifado") setTimeout(() => mudarTela("almoxarifado"), 0);
    // número no menu: pedidos de reposição esperando
    ouvintes.add(() => {
        const b = document.getElementById("menuBadgeAlmox");
        if (!b) return;
        const n = d.reposicoes.filter(r => r.estado === "aberto").length + (typeof Despacho !== "undefined" ? Despacho.lista().filter(p => p.estado === "preparando").length : 0);
        b.hidden = !n;
        if (b.textContent !== String(n)) b.textContent = n;
    });

    return {
        carregar, circuitos, carrinhos, vagas, reposicoes, viagens, viagemPorId, paradas, capacidade, corPosto, COR_CARTAO, CORES,
        salvarCadastro, removerCadastro, pedirReposicao, cancelarReposicao, montar, definirVaga, sugerirFila,
        viagensParaSair, marcarPedidosLocal, missaoDaViagem, missoesDasViagens, avancar, aoPedidoDaViagem, RE_MISSAO,
        saidasDe, proximasSaidas, indicadores, abrir, desenhar, ouvir: f => { ouvintes.add(f); return () => ouvintes.delete(f); },
        abrirVaga, fecharVaga, modoTv, editarCadastro, configurar,
        linhaParada, faltaReposicao, primeiraDaProxima, viagemExpressa, viagemUrgente, itensDaFila, urgentesNoTurno, supermercadoDe,
        // 0.42
        paradasTodas, retiradaMin, vencimentoRetirada, postosParaRecolher, recolherPara, montarRetirada, verificarRetiradas, reposicaoMontagem, semVazias,
        juntarReposicao, prazoDe, jaRepostos, abrirMontagem, retiradas: () => d.retiradas, postoEmViagem, ordenarFila, vagaAberta: () => aberta
    };
})();
