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

    let d = { circuitos: [], carrinhos: [], vagas: [], reposicoes: [], viagens: [] };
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
            if (x && typeof x === "object") return Object.assign({ circuitos: [], carrinhos: [], vagas: [], reposicoes: [], viagens: [], seqR: 0, seqV: 0 }, x);
        } catch (e) { /* ignora */ }
        return { circuitos: [], carrinhos: [], vagas: [], reposicoes: [], viagens: [], seqR: 0, seqV: 0 };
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
        falta: x.falta || "", faltaEm: ms(x.falta_em), primeira: Boolean(x.primeira) });
    const viagemDoBanco = x => ({ id: Number(x.id), circuito: x.circuito || "", saidaPrevista: ms(x.saida_prevista), vaga: x.vaga, carrinho: x.carrinho, estado: x.estado, expressa: Boolean(x.expressa),
        fila: Array.isArray(x.fila) ? x.fila : [], entregues: x.entregues || 0, agv: x.agv || null, pedidos: (x.pedidos || []).map(Number), vazias: x.vazias || 0, motivo: x.motivo || "",
        criadoEm: ms(x.criado_em), prontoEm: ms(x.pronto_em), saiuEm: ms(x.saiu_em), concluidaEm: ms(x.concluida_em) });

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
            const [ci, ca, va, re, vi] = await Promise.all([
                c.from("circuitos").select("*").eq("empresa_id", id).order("id"),
                c.from("carrinhos_rota").select("*").eq("empresa_id", id).order("id"),
                c.from("vagas").select("*").eq("empresa_id", id).order("ordem").order("id"),
                c.from("reposicoes").select("*").eq("empresa_id", id).or(`estado.in.(aberto,no_carrinho,na_rua),criado_em.gte.${desde}`).order("id").limit(5000),
                c.from("viagens").select("*").eq("empresa_id", id).or(`estado.in.(montando,pronto,na_rua),criado_em.gte.${desde}`).order("id").limit(3000)
            ]);
            // sem as tabelas (banco antes da 0.39): fica vazio, sem erro na tela
            if (!ci.error) d.circuitos = ci.data.map(circuitoDoBanco);
            if (!ca.error) d.carrinhos = ca.data.map(carrinhoDoBanco);
            if (!va.error) d.vagas = va.data.map(vagaDoBanco);
            if (!re.error) d.reposicoes = re.data.map(reposicaoDoBanco);
            if (!vi.error) d.viagens = vi.data.map(viagemDoBanco);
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
                if (aberto.origem === "programacao") aberto.origem = origem;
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
    async function montar(idVaga, { carrinho: idCarrinho, circuito: idCircuito = "", saida = null, fila = [], pronto = false, expressa = false }) {
        const erro = conferirFila(fila, idCarrinho);
        if (erro) return { ok: false, erro };
        if (pronto && !fila.length) return { ok: false, erro: "O carrinho está vazio." };
        try {
            if (naNuvem()) {
                const { data, error } = await Nuvem.cliente().rpc("montar_viagem", { p_empresa: Nuvem.empresa().id, p_vaga: idVaga, p_carrinho: idCarrinho,
                    p_circuito: idCircuito || "", p_saida: saida ? new Date(saida).toISOString() : null, p_fila: fila, p_pronto: Boolean(pronto), p_expressa: Boolean(expressa) });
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
                        vazias: 0, motivo: "", criadoEm: agora(), prontoEm: null, saiuEm: null, concluidaEm: null };
                x.viagens.push(via);
            }
            x.reposicoes.forEach(r => { if (r.viagem === via.id && r.estado === "no_carrinho" && !ids.includes(r.id)) { r.estado = "aberto"; r.viagem = null; } });
            Object.assign(via, { circuito: idCircuito || "", saidaPrevista: saida || null, carrinho: idCarrinho, fila: fila.slice(), estado: pronto ? "pronto" : "montando", prontoEm: pronto ? agora() : null, expressa: Boolean(expressa || via.expressa) });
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
        const ps = paradas(v);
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
            for (let n = 0; n <= paradas(v).length + 1; n++) { const m = missaoDaViagem(`VG${v.id}-${n}`); if (m) r.push(m); }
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
        const ps = paradas(v);
        if (passo === 0 && v.estado === "pronto") {
            Object.assign(v, { estado: "na_rua", saiuEm: agora(), agv: agv || v.agv });
            const vg = x.vagas.find(o => o.id === v.vaga); if (vg) vg.estado = "na_rua";
            x.reposicoes.forEach(r => { if (r.viagem === v.id && r.estado === "no_carrinho") r.estado = "na_rua"; });
        } else if (passo > 0 && passo <= ps.length) {
            const p = ps[passo - 1];
            v.entregues = Math.min(v.fila.length, p.inicio + p.bandejas);
            v.vazias = Math.min(8, v.vazias + 1);
            if (v.estado === "pronto") v.estado = "na_rua";
            x.reposicoes.forEach(r => { if (r.viagem === v.id && r.posto === p.posto && ["no_carrinho", "na_rua"].includes(r.estado)) { r.estado = "entregue"; r.entregueEm = agora(); if (r.parada && !r.paradaFim) r.paradaFim = agora(); } });
        } else if (passo === -1) {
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
            const k = paradas(v).length;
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
            p.pedidos++; p.bandejas += r.bandejas;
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
            pedidos: rs.length, cancelados: rs.filter(r => r.estado === "cancelado").length, urgentes: rs.filter(r => r.origem === "almoxarifado").length,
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
        if (!lista.length) return ui.vazio({ titulo: "Nenhum circuito", texto: "Cadastre os circuitos (a ordem dos postos e de quanto em quanto tempo sai) em Configurar." , acao: podeCadastrar() ? { rotulo: "Configurar", atributos: 'data-alm="config"' } : null });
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
            const ps = paradas(v);
            const pts = [{ nome: "Almox.", feita: true, casa: true }, ...ps.map(p => ({ nome: `${nomePosto(p.posto)}${p.bandejas > 1 ? ` ×${p.bandejas}` : ""}`, letra: p.posto, cor: corPosto(p.posto), feita: v.entregues >= p.inicio + p.bandejas })), { nome: "Almox.", casa: true }];
            const idx = v.estado === "pronto" ? 0 : v.entregues >= v.fila.length ? pts.length - 1 : 1 + ps.findIndex(p => v.entregues < p.inicio + p.bandejas);
            const prox = v.fila[v.entregues];
            return `<div class="alm-viagem" data-alm-viagem="${v.id}">
                <div><div class="alm-vaga-cab"><b>${esc(v.agv || "Atta")}</b><span class="tag">viagem ${v.id} · carrinho ${esc(v.carrinho)} · ${esc(v.vaga)}</span></div>
                <div class="alm-rota"><div class="alm-rota-linha"></div><div class="alm-rota-paradas">${pts.map(q => `<div class="alm-parada ${q.feita && !q.casa ? "feita" : ""}"><i style="background:${q.cor || "var(--alm-metal-e)"}">${q.casa ? "⌂" : esc(String(q.letra).slice(0, 3))}</i>${esc(q.nome)}</div>`).join("")}</div>
                <div class="alm-atta" style="left:calc(34px + (100% - 68px) * ${idx / (pts.length - 1)})">ATTA</div></div>
                <p class="suave">${v.estado === "pronto" ? "Saindo: o Atta vai pegar o carrinho." : prox ? `Próximo encosto: solta a ${v.entregues + 1}ª bandeja (${esc(nomePosto(prox.posto))}).` : `Entregou tudo. Voltando com ${v.vazias} bandeja${v.vazias === 1 ? "" : "s"} vazia${v.vazias === 1 ? "" : "s"}.`}${v.motivo ? ` <b class="vermelho">${esc(v.motivo)}</b>` : ""}</p></div>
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
    // Os itens da fila: { tipo: "rep" | "ped", id, posto, modo, nivel (3 parada, 2 urgente, 1 normal), hora (saída ou pedido), ... }
    function itensDaFila() {
        const sup = supermercadoEscolhido();
        const itens = [];
        d.reposicoes.filter(r => ["aberto", "no_carrinho"].includes(r.estado)).forEach(r => {
            const s = supermercadoDe(r);
            if (sup && s && s !== sup) return;
            const c = d.circuitos.find(x => x.ativo && x.postos.includes(r.posto));
            const saida = c ? saidasDe(c, agora() - 60000, agora() + 6 * 3600000)[0] || null : null;
            itens.push({ tipo: "rep", id: r.id, r, posto: r.posto, modo: r.modo || "reposicao", nivel: r.parada ? 3 : r.urgente ? 2 : 1, hora: saida || r.criadoEm, saida, criadoEm: r.criadoEm, sup: s });
        });
        if (typeof Despacho !== "undefined" && typeof Fluxos !== "undefined") {
            const c = typeof contextoFluxos === "function" ? contextoFluxos() : { postos: postosAtuais() };
            Despacho.lista().filter(p => p.estado === "preparando").forEach(p => {
                const pr = Fluxos.preparo(p, c);
                if (!pr) return;
                if (sup && pr.supermercado && pr.supermercado !== sup) return;
                const adiado = p.adiadoAte && p.adiadoAte > agora() ? p.adiadoAte : null;
                itens.push({ tipo: "ped", id: p.id, p, pr, posto: p.posto, modo: pr.modo, nivel: p.parada ? 3 : p.urgente ? 2 : 1, hora: adiado || p.criadoEm, criadoEm: p.criadoEm, sup: pr.supermercado, adiado });
            });
        }
        return itens.sort((a, b) => (b.nivel - a.nivel) || (a.hora - b.hora) || (a.criadoEm - b.criadoEm));
    }
    const NOME_MODO = { reposicao: "Reposição", transferencia: "Transferência", troca: "Troca" };
    function motivoNaFila(x, i) {
        if (x.nivel === 3) return "linha parada";
        if (x.nivel === 2) return "urgente";
        if (x.saida) return `sai ${hhmm(x.saida)}`;
        return i === 0 ? "o mais antigo" : "por ordem de chegada";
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
            const marca = `<div class="alm-fila-cab"><span class="alm-fila-n">${i + 1}º</span><span class="alm-fila-motivo ${cor}">${esc(motivoNaFila(x, i))}</span></div>`;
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
                <div>${marca}<b>${esc(nomePosto(r.posto))}</b><small>${modos.length > 1 ? `${NOME_MODO[x.modo] || ""} · ` : ""}${r.origem === "tablet" ? "Chamado do tablet" : r.origem === "programacao" ? "Programação" : "Almoxarifado"} · há ${Math.max(0, -minutosAte(r.criadoEm))} min · ${r.bandejas} bandeja${r.bandejas > 1 ? "s" : ""}${via ? ` · no carrinho ${esc(via.carrinho)}` : ""}${r.primeira && !via ? " · primeira da próxima" : ""}</small>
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
        return ui.confirmar({ titulo: "Fora de ordem", texto: `Antes deste há ${antes.length === 1 ? "um pedido" : antes.length + " pedidos"} com prioridade maior (${nomePosto(a.posto)}: ${motivoNaFila(a, 0)}). Fazer este mesmo assim?`, confirmar: "Fazer este" });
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
        const abertos = d.reposicoes.filter(r => r.estado === "aberto" || (r.estado === "no_carrinho" && r.viagem === v.viagem))
            .filter(r => !c || c.postos.includes(r.posto) || r.parada || r.primeira)
            .filter(r => !r.falta)
            .filter(r => { const s = supermercadoDe(r); return !v.supermercado || !s || s === v.supermercado; })
            // 0.40: linha parada e "primeira da próxima" entram primeiro; depois a ordem do circuito
            .sort((a, b) => ((b.parada ? 2 : b.primeira || b.urgente ? 1 : 0) - (a.parada ? 2 : a.primeira || a.urgente ? 1 : 0)) || (ordem.indexOf(a.posto) - ordem.indexOf(b.posto)) || (a.criadoEm - b.criadoEm));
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
        // linha parada / primeira da próxima: a primeira a sair do carrinho
        const antes = new Set(fila.filter(b => { const r = b.reposicao && d.reposicoes.find(x => x.id === b.reposicao); return r && (r.parada || r.primeira); }).map(b => b.posto));
        const pos = p => (antes.has(p) ? -1 : ordem.includes(p) ? ordem.indexOf(p) : 100 + primeiro[p]);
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
                <button type="button" class="btn btn-mini" data-alm="fechar" aria-label="Fechar">×</button></div><div class="modal-corpo alm-modal-corpo"><div class="alm-carro alm-carro-grande" id="almCarroGrande"></div><div id="almModalLado"></div></div></div>`;
            document.body.appendChild(fundo);
        }
        desenharModal(true);
    }
    function fecharVaga() {
        aberta = null;
        document.getElementById("almModal")?.remove();
        carros.forEach((_, k) => { if (k.startsWith("grande")) carros.delete(k); });
        desenhar();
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
        // 0.41: montando: a próxima posição a carregar acende no desenho e na lista
        const montando = !["na_rua", "vazias", "pronto"].includes(v.estado) && fila.length > 0;
        const carregadas = montando ? carregadasDe(v.id, fila) : 0;
        carroEm(document.getElementById("almCarroGrande"), `grande${v.id}${car?.id || ""}`, car?.niveis || 2, false)
            .set(idsFila(fila), v.estado === "na_rua" && via ? via.entregues : 0, v.estado === "vazias" ? v.vazias : 0, car?.porNivel || 2, "tras", montando ? { carregadas } : null);
        let h = "";
        if (v.estado === "na_rua") {
            h = `<p>O carrinho ${esc(v.carrinho)} está na rua${via?.agv ? ` com o ${esc(via.agv)}` : ""}. Volta para esta vaga com as vazias.</p>`;
        } else if (v.estado === "vazias") {
            h = `<p>Chegou com ${v.vazias} bandeja${v.vazias === 1 ? "" : "s"} vazia${v.vazias === 1 ? "" : "s"}. Tire as vazias por trás e monte a próxima saída neste carrinho.</p>
                ${pode ? `<div class="alm-acoes"><button type="button" class="btn btn-primario" data-alm="esvaziou">Esvaziei: montar a próxima</button><button type="button" class="btn" data-alm="liberar">Tirar o carrinho da vaga</button></div>` : ""}`;
        } else {
            const livres = d.carrinhos.filter(c => c.ativo && (c.id === v.carrinho || (!d.vagas.some(o => o.id !== v.id && o.carrinho === c.id) && !d.viagens.some(x => x.carrinho === c.id && x.estado === "na_rua"))));
            const saidas = e?.circuito ? saidasDe(circuito(e.circuito), agora() - 60000, agora() + 6 * 3600000).slice(0, 12) : [];
            const pronto = v.estado === "pronto";
            h = `${pode && !pronto ? `<div class="alm-campos">
                    <label class="campo"><span>Carrinho de rota</span><select data-alm-campo="carrinho">${livres.length ? livres.map(c => `<option value="${esc(c.id)}" ${c.id === e?.carrinho ? "selected" : ""}>${esc(c.id)}${c.nome ? " · " + esc(c.nome) : ""}</option>`).join("") : `<option value="">nenhum carrinho livre</option>`}</select></label>
                    <label class="campo"><span>Circuito</span><select data-alm-campo="circuito"><option value="">Avulsa (sai quando ficar pronta)</option>${d.circuitos.filter(c => c.ativo).map(c => `<option value="${esc(c.id)}" ${c.id === e?.circuito ? "selected" : ""}>${esc(c.nome)}</option>`).join("")}</select></label>
                    ${e?.circuito ? `<label class="campo"><span>Saída</span><select data-alm-campo="saida">${saidas.map(t => `<option value="${t}" ${Math.abs(t - (e.saida || 0)) < 60000 ? "selected" : ""}>${hhmm(t)}</option>`).join("")}</select></label>` : ""}
                </div>` : ""}
                ${montando && pode ? htmlGuiaCarga(fila, carregadas, car) : ""}
                <div class="alm-ordem" aria-label="Ordem de carga">${fila.length ? fila.map((b, i) => {
                    const r = b.reposicao ? d.reposicoes.find(x => x.id === b.reposicao) : null;
                    const lugar = lugarNoCarrinho(i, car);
                    const cls = montando ? (i < carregadas ? "carregada" : i === carregadas ? "proxima" : "") : "";
                    return `<div class="${cls}" ${cls === "proxima" ? 'aria-current="step"' : ""}><span class="n">${i < carregadas && montando ? "✓" : `${i + 1}º`}</span><span class="alm-bolinha p" style="background:${corPosto(b.posto)}">${esc(String(b.posto).slice(0, 3))}</span><span>${esc(nomePosto(b.posto))}${r ? "" : ' <small class="suave">programado</small>'}</span><span class="onde">${lugar}</span>
                        ${pode && !pronto ? `<button type="button" class="btn btn-mini" data-alm-tirar="${i}" aria-label="Tirar a bandeja ${i + 1}">×</button>` : ""}</div>`;
                }).join("") : `<p class="suave">Nenhuma bandeja ainda. Use "Montar pelos pedidos" ou "Pôr na ${esc(v.nome)}" nos pedidos.</p>`}</div>
                <p class="suave alm-dica"><b>Carregue nesta ordem</b>, por trás${car?.niveis === 2 ? ": o nível 1 primeiro, depois o nível 2" : ""}. A primeira que você empurra desce até a frente e é a primeira a sair. ${fila.length}/${cap} bandejas.</p>
                ${pode ? `<div class="alm-acoes">${pronto ? `<button type="button" class="btn" data-alm="reabrir">Reabrir para mexer</button>` :
                    `<button type="button" class="btn" data-alm="sugerir">Montar pelos pedidos</button><button type="button" class="btn" data-alm="limpar">Limpar</button>
                     <button type="button" class="btn btn-primario" data-alm="pronto" ${fila.length && e?.carrinho ? "" : "disabled"}>Carrinho pronto</button>`}
                    ${!pronto && v.estado !== "livre" ? `<button type="button" class="btn" data-alm="liberar">Tirar o carrinho da vaga</button>` : ""}</div>` : ""}`;
        }
        ui.trocarHtml(document.getElementById("almModalLado"), h, forcar);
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
        const r = await montar(v.id, { carrinho: e.carrinho, circuito: e.circuito, saida: e.circuito ? e.saida : null, fila: e.fila, pronto });
        if (!r.ok) { ui.aviso(r.erro, "erro"); return; }
        if (pronto) { delete edicao[aberta]; ui.aviso(`${v.nome}: carrinho pronto. O despachante manda um Atta${e.saida ? ` para a saída das ${hhmm(e.saida)}` : ""}.`, "sucesso"); fecharVaga(); }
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
            }
            desenhar(); desenharModal(true);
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
            e.fila = [];
            desenharModal(true);
            alvoFila.forEach((x, i) => setTimeout(() => { if (edicao[aberta] === e) { e.fila = alvoFila.slice(0, i + 1); desenharModal(true); } }, 300 * (i + 1)));
            setTimeout(() => desenhar(), 300 * (alvoFila.length + 1));
            if (!alvoFila.length) ui.aviso("Nenhum pedido aberto para este circuito.", "aviso");
        }
        if (acao === "limpar" && e) { e.fila = []; desenharModal(true); desenhar(); }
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
    });
    document.addEventListener("keydown", evento => {
        if (evento.key !== "Escape") return;
        if (document.getElementById("almCfg")) { document.getElementById("almCfg").remove(); return; }
        if (aberta) fecharVaga();
    });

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
        linhaParada, faltaReposicao, primeiraDaProxima, viagemExpressa, viagemUrgente, itensDaFila, urgentesNoTurno, supermercadoDe
    };
})();
