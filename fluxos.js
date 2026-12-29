/* ============================================================
   FLUXOS (0.40) — o que passa por cada posto
   ============================================================
   A planta diz a FUNÇÃO de cada estação: posto de linha, supermercado
   (de onde o material sai), expedição (para onde vai) ou vaga (onde um
   carrinho espera). Cada estação de função "posto" vira um posto, e o
   posto tem FLUXOS: caminhos de material que chegam ou saem dele.

   Um fluxo responde a quatro perguntas:
     sentido   o material chega ou sai?
     modo      como: troca, transferência, reposição, entre postos, retirada
     de/para   de qual supermercado / para qual posto ou expedição
     detalhes  do modo: os carrinhos e as vagas da troca, os part numbers...

   Daqui saem (só regras: sem tela e sem banco; roda no Node nos testes):
     - os botões do tablet e as regras de quem atende;
     - as missões, montadas na hora pelo despacho, com código fixo
         F3-L1  troca: levar o Carrinho 1 vazio ao supermercado
         F3-T1  troca: trazer o Carrinho 1 cheio do supermercado
         F5-E   entre postos: levar a carga para o outro posto
         F6-R   retirada: levar a carga para a expedição
       (transferência e reposição saem em viagem: VG<viagem>-<n>, no Almox);
     - o contrato de cada modo (prepara? em quê? o que libera a saída?);
     - as pendências da operação (o que falta configurar);
     - os postos que nascem ou somem quando a planta é publicada.
*/
(function (raiz, fabrica) {
    if (typeof module === "object" && module.exports) module.exports = fabrica();
    else raiz.Fluxos = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    /* ---------------- funções da estação ---------------- */

    const FUNCOES = {
        posto:        { nome: "Posto de linha", curto: "Posto",        texto: "Onde o material é usado. Vira um posto em Operação › Postos." },
        supermercado: { nome: "Supermercado",   curto: "Supermercado", texto: "De onde o material sai: almoxarifado, centro de distribuição." },
        expedicao:    { nome: "Expedição",      curto: "Expedição",    texto: "Para onde o material vai: produto acabado, descarte, caçamba." },
        vaga:         { nome: "Vaga",           curto: "Vaga",         texto: "Onde um carrinho espera: no supermercado ou ao lado de um posto." }
    };
    const funcaoDe = e => (e && FUNCOES[e.funcao] ? e.funcao : "posto");

    /* 0.41: o assistente de funções sugere a função pelo nome da estação (o id, o nome e a
       máquina). A pessoa confirma numa tela só; a estação confirmada fica com "funcaoVista"
       e não é sugerida de novo. A ordem importa: "Vaga do almoxarifado" é vaga. */
    const PADROES_FUNCAO = [
        ["vaga", /(^|[^a-z])(vaga|buffer|pulm[aã]o|estacionamento|parking)/i],
        ["supermercado", /(almox|supermerc|supermarket|estoque|armaz[eé]m|dep[oó]sito|picking|kanban|recebimento|centro de distribui|(^|[^a-z])(super|cd|sm\d*)($|[^a-z]))/i],
        ["expedicao", /(expedi|(^|[^a-z])doca|ca[çc]amba|sucata|descarte|refugo|produto acabado|acabados|embarque|shipping|(^|[^a-z])exped?($|[^a-z]))/i]
    ];
    function sugerirFuncao(e) {
        const texto = [e && e.id, e && e.nome, e && e.maquina].filter(Boolean).join(" ");
        for (const [f, re] of PADROES_FUNCAO) if (re.test(texto)) return f;
        return "posto";
    }
    // As estações para o assistente: por padrão, só as que nunca foram vistas, estão como posto
    // (o padrão) e o nome diz outra coisa; com todas, todas (a tela "Funções" do editor).
    function sugestoesDeFuncao(planta, opcoes = {}) {
        // proposta: o que já vem escolhido na tela (a sugestão só onde a pessoa ainda não decidiu)
        return ((planta && planta.estacoes) || []).map(e => {
            const x = { id: e.id, nome: e.nome || e.id, maquina: e.maquina || "", atual: funcaoDe(e), sugerida: sugerirFuncao(e), vista: Boolean(e.funcaoVista) };
            x.nova = !x.vista && x.atual === "posto" && x.sugerida !== "posto";
            x.proposta = x.nova ? x.sugerida : x.atual;
            return x;
        }).filter(x => opcoes.todas || x.nova);
    }
    // A planta ainda não disse a função de nenhuma estação (publicada antes da 0.40)
    const plantaSemFuncoes = planta => ((planta && planta.estacoes) || []).length > 0 && !planta.estacoes.some(e => (e.funcao && FUNCOES[e.funcao]) || e.funcaoVista);
    // Aplica as escolhas { idEstacao: funcao } e marca as estações como vistas; devolve quantas mudaram
    function aplicarFuncoes(planta, escolhas) {
        let n = 0;
        ((planta && planta.estacoes) || []).forEach(e => {
            if (!Object.prototype.hasOwnProperty.call(escolhas || {}, e.id)) return;
            const f = FUNCOES[escolhas[e.id]] ? escolhas[e.id] : "posto";
            if (funcaoDe(e) !== f) n++;
            if (f === "posto") delete e.funcao; else e.funcao = f;
            e.funcaoVista = true;
        });
        return n;
    }
    const estacoesDe = (planta, funcao) => ((planta && planta.estacoes) || []).filter(e => funcaoDe(e) === funcao);
    const estacao = (planta, id) => ((planta && planta.estacoes) || []).find(e => e.id === id) || null;
    const nomeEstacao = (planta, id) => { const e = estacao(planta, id); return e ? (e.nome || e.id) : String(id || ""); };

    /* ---------------- modos (o "contrato" de cada um) ----------------
       prepara: o almoxarifado prepara algo antes de o Atta sair?
       libera:  o que libera a saída ("pronto" do almoxarifado ou o próprio pedido)
       viagem:  sai numa viagem do carrinho de rota (Almox), não em missão própria
       modulos: Atta que fazem (null = o que a estação recebe) */
    const MODOS = {
        troca: {
            nome: "Troca de carrinho", sentido: "chega", prepara: true, libera: "pronto", unidade: "carrinho do posto", modulos: ["E"], de: "supermercado",
            texto: "Dois carrinhos revezam ao lado do posto. Quando um acaba, o Atta leva o vazio ao supermercado, o almoxarifado monta e o Atta traz cheio de volta."
        },
        transferencia: {
            nome: "Transferência", sentido: "chega", prepara: true, libera: "pronto", unidade: "carrinho de rota", modulos: ["E"], de: "supermercado", viagem: true,
            texto: "O almoxarifado carrega um carrinho de rota; o Atta encosta no carrinho do posto, espera passarem as caixas e volta."
        },
        reposicao: {
            nome: "Reposição por bandejas", sentido: "chega", prepara: true, libera: "pronto", unidade: "bandejas no carrinho de rota", modulos: ["E"], de: "supermercado", viagem: true,
            texto: "O tablet marca os part numbers que acabaram; o almoxarifado monta as bandejas e o Atta encosta uma vez por bandeja."
        },
        entre_postos: {
            nome: "Entre postos", sentido: "sai", prepara: false, libera: "pedido", unidade: "a carga do posto", modulos: null, para: "posto",
            texto: "O Atta busca a carga neste posto e entrega em outro posto da linha."
        },
        retirada: {
            nome: "Retirada", sentido: "sai", prepara: false, libera: "pedido", unidade: "a carga do posto", modulos: null, para: "expedicao",
            texto: "O Atta busca a carga neste posto e leva para uma expedição (acabado, descarte, caçamba)."
        }
    };
    // previstos na estrutura, para quando os Atta chegarem
    const MODOS_FUTUROS = {
        milk_run: { nome: "Milk run com comboio", modulo: "T", texto: "O Atta T faz a volta com o comboio e para em cada posto." },
        enderecada: { nome: "Entrega endereçada", modulo: "G", texto: "O Atta G pega e entrega a caixa numa posição da estante." }
    };
    const SENTIDOS = { chega: "Chega", sai: "Sai" };

    const RE_MISSAO = /^(F\d{1,5})-(L\d|T\d|E|R)$/;
    const RE_ID_FLUXO = /^F\d{1,5}$/;
    const LIMITE_FLUXOS = 8;
    const LIMITE_CARRINHOS = 4;
    const LIMITE_PNS = 120;

    /* ---------------- normalizar (o que vem do banco ou do formulário) ---------------- */

    const txt = (v, max) => String(v ?? "").trim().slice(0, max);
    const lista = v => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
    const tag = t => String(t ?? "").replace(/[^0-9A-Fa-f]/g, "").toUpperCase().slice(0, 10);

    function normalizarFluxo(f) {
        f = f && typeof f === "object" ? f : {};
        const modo = MODOS[f.modo] ? f.modo : "entre_postos";
        const n = {
            id: RE_ID_FLUXO.test(String(f.id || "")) ? String(f.id) : "",
            nome: txt(f.nome, 40),
            modo,
            sentido: MODOS[modo].sentido,
            modelos: lista(f.modelos),
            preferidos: lista(f.preferidos),
            soEstes: Boolean(f.soEstes),
            esperaPreferidoS: [60, 120, 300, 600].includes(Number(f.esperaPreferidoS)) ? Number(f.esperaPreferidoS) : 120,
            prioridade: [0, 1, 2].includes(Number(f.prioridade)) ? Number(f.prioridade) : 1
        };
        if (MODOS[modo].de) n.de = txt(f.de, 16);
        if (modo === "troca") {
            n.carrinhos = (Array.isArray(f.carrinhos) ? f.carrinhos : []).slice(0, LIMITE_CARRINHOS).map((c, i) => ({
                id: "C" + (i + 1), nome: txt(c && c.nome, 30) || `Carrinho ${i + 1}`, vaga: txt(c && c.vaga, 16), tag: tag(c && c.tag)
            }));
        }
        if (modo === "reposicao" || modo === "transferencia") {
            n.partNumbers = (Array.isArray(f.partNumbers) ? f.partNumbers : []).slice(0, LIMITE_PNS)
                .map(i => ({ pn: txt(i && i.pn, 30), nome: txt(i && i.nome, 60), cor: txt(i && i.cor, 12) }))
                .filter(i => i.pn);
            n.circuito = txt(f.circuito, 16);
        }
        if (modo === "transferencia") {
            n.espera = ["confirmacao", "tempo"].includes(f.espera) ? f.espera : "confirmacao";
            n.segundos = Math.max(10, Math.min(900, Math.round(Number(f.segundos) || 60)));
        }
        if (modo === "entre_postos") n.paraPosto = txt(f.paraPosto, 16);
        if (modo === "retirada") n.para = txt(f.para, 16);
        // exceções do posto (0.40): só quando diferente do padrão do modo
        if (Number(f.encostoS) >= 0 && f.encostoS !== "" && f.encostoS != null) n.encostoS = Math.max(0, Math.min(60, Math.round(Number(f.encostoS))));
        // 0.42: o intervalo da retirada das vazias deste posto (sem o campo = o padrão de Regras; 0 = desligada)
        if (modo === "reposicao" && f.retiradaMin !== "" && f.retiradaMin != null && Number.isFinite(Number(f.retiradaMin))) n.retiradaMin = Math.max(0, Math.min(240, Math.round(Number(f.retiradaMin))));
        return n;
    }

    function normalizarTablet(t) {
        t = t && typeof t === "object" ? t : {};
        const nomes = {};
        Object.entries(t.nomes && typeof t.nomes === "object" ? t.nomes : {}).forEach(([k, v]) => { const s = txt(v, 40); if (s) nomes[String(k).slice(0, 24)] = s; });
        return { ordem: lista(t.ordem).slice(0, 20), nomes, ocultos: lista(t.ocultos).slice(0, 20), grandes: lista(t.grandes).slice(0, 20) };
    }

    // Completa o posto com os campos da 0.40 (sem perder os antigos)
    function normalizarPosto(p) {
        p = Object.assign({}, p || {});
        p.estacao = txt(p.estacao || p.ponto, 16);
        p.ponto = p.estacao || txt(p.ponto, 16);
        p.ativo = p.ativo !== false;
        p.fluxos = (Array.isArray(p.fluxos) ? p.fluxos : []).slice(0, LIMITE_FLUXOS).map(normalizarFluxo);
        p.tablet = normalizarTablet(p.tablet);
        p.extras = (Array.isArray(p.extras) ? p.extras : Array.isArray(p.botoes) ? p.botoes.filter(b => b && !b.gerado) : []);
        return p;
    }

    // O posto como as telas usam: os botões gerados + os extras, e os campos de antes
    // (tipo, carrinhos, partNumbers, circuito) tirados dos fluxos, para a Programação,
    // o Almoxarifado e os Indicadores continuarem iguais.
    function vivo(p, ctx) {
        const v = normalizarPosto(p);
        v.botoes = botoes(v, ctx);
        const troca = v.fluxos.find(f => f.modo === "troca");
        v.carrinhos = troca ? troca.carrinhos.map((c, i) => ({ id: c.id, nome: c.nome, tag: c.tag, vaga: c.vaga, missao: `${troca.id}-L${i + 1}`, devolver: `${troca.id}-T${i + 1}`, fluxo: troca.id })) : [];
        const rep = v.fluxos.find(f => f.modo === "reposicao") || v.fluxos.find(f => f.modo === "transferencia");
        v.partNumbers = rep ? rep.partNumbers || [] : [];
        v.circuito = rep ? rep.circuito || "" : "";
        v.tipos = [...new Set(v.fluxos.map(f => f.modo))];
        v.tipo = troca ? "troca" : v.tipos.includes("reposicao") ? "reposicao" : v.tipos.includes("transferencia") ? "transferencia" : "chamada";
        return v;
    }

    // Próximo id livre de fluxo (F1, F2...): único na empresa, nunca reaproveitado no mesmo cadastro
    function novoIdFluxo(postos, reservados) {
        let max = 0;
        (postos || []).forEach(p => (p.fluxos || []).forEach(f => { const m = /^F(\d+)$/.exec(f.id || ""); if (m) max = Math.max(max, Number(m[1])); }));
        (reservados || []).forEach(id => { const m = /^F(\d+)$/.exec(id || ""); if (m) max = Math.max(max, Number(m[1])); });
        return "F" + (max + 1);
    }

    /* ---------------- consultas ---------------- */

    function fluxoPorId(postos, idFluxo) {
        for (const p of postos || []) for (const f of p.fluxos || []) if (f.id === idFluxo) return { posto: p, fluxo: f };
        return null;
    }
    const postoPorId = (postos, id) => (postos || []).find(p => p.id === id) || null;
    const modoDe = f => MODOS[f && f.modo] || null;

    // Os modos que fazem sentido para esta estação e esta frota (filtra a 2ª pergunta)
    function modosPara(sentido, estacaoDoPosto, modulosDaFrota) {
        const mods = new Set(modulosDaFrota || []);
        const carga = estacaoDoPosto && estacaoDoPosto.carga;
        const moduloEstacao = carga === "CARRINHO" ? "E" : carga === "KIT" ? "G" : carga === "ESTEIRA" ? "R" : carga === "COMBOIO" ? "T" : null;
        return Object.entries(MODOS).filter(([, m]) => m.sentido === sentido).map(([id, m]) => {
            let motivo = "";
            if (m.modulos) {
                if (moduloEstacao && !m.modulos.includes(moduloEstacao)) motivo = `a estação recebe ${carga === "KIT" ? "kit" : carga === "ESTEIRA" ? "esteira" : "comboio"}, e este modo é do Atta ${m.modulos.join("/")}`;
                else if (mods.size && !m.modulos.some(x => mods.has(x))) motivo = `não há Atta ${m.modulos.join("/")} na frota`;
            } else if (moduloEstacao && mods.size && !mods.has(moduloEstacao)) motivo = `não há Atta ${moduloEstacao} na frota`;
            return { id, nome: m.nome, texto: m.texto, ok: !motivo, motivo };
        });
    }

    // Descrição curta de um fluxo ("Troca de carrinho · do Supermercado A · vagas S3 e S4")
    function descrever(posto, f, ctx) {
        const planta = ctx && ctx.planta;
        const m = modoDe(f);
        if (!m) return "";
        const partes = [m.nome];
        if (m.de) partes.push(f.de ? `do ${nomeEstacao(planta, f.de)}` : "sem supermercado");
        if (f.modo === "troca") {
            const v = (f.carrinhos || []).map(c => c.vaga).filter(Boolean);
            partes.push(v.length ? `${v.length === 1 ? "vaga" : "vagas"} ${v.join(" e ")}` : "sem vagas");
        }
        if (f.modo === "reposicao") partes.push(`${(f.partNumbers || []).length} part number${(f.partNumbers || []).length === 1 ? "" : "s"}`);
        if (f.modo === "entre_postos") { const d = postoPorId(ctx && ctx.postos, f.paraPosto); partes.push(d ? `para ${d.nome || d.id}` : "sem destino"); }
        if (f.modo === "retirada") partes.push(f.para ? `para ${nomeEstacao(planta, f.para)}` : "sem destino");
        return partes.join(" · ");
    }

    /* ---------------- botões e missões geradas ---------------- */

    // "Sucata" vira "sucata" no meio da frase; siglas (CNC, KLT) ficam como estão
    const minuscula = s => (/^[A-ZÀ-Ý][a-zà-ÿ]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
    const nomeFluxo = (f) => f.nome || (f.modo === "troca" ? "Carrinho" : MODOS[f.modo]?.nome || "Fluxo");

    // Botões que o fluxo gera (o tablet mostra os que não são "interno")
    function botoesDoFluxo(posto, f, ctx) {
        const base = { fluxo: f.id, gerado: true, modelos: f.modelos || [], preferidos: f.preferidos || [], soEstes: Boolean(f.soEstes), esperaPreferidoS: f.esperaPreferidoS || 120 };
        if (f.modo === "troca") {
            return (f.carrinhos || []).flatMap((c, i) => [
                Object.assign({}, base, { rotulo: `Trocar o ${c.nome}`, missao: `${f.id}-L${i + 1}`, carrinho: c.id, variante: "levar" }),
                Object.assign({}, base, { rotulo: `${c.nome} cheio`, missao: `${f.id}-T${i + 1}`, carrinho: c.id, variante: "trazer", interno: true })
            ]);
        }
        if (f.modo === "entre_postos") {
            const d = postoPorId(ctx && ctx.postos, f.paraPosto);
            return [Object.assign({}, base, { rotulo: f.nome ? `Levar ${minuscula(f.nome)}` : `Levar para ${d ? d.nome || d.id : "o outro posto"}`, missao: `${f.id}-E`, variante: "entre" })];
        }
        if (f.modo === "retirada") {
            return [Object.assign({}, base, { rotulo: f.nome ? `Levar ${minuscula(f.nome)}` : "Levar a carga", missao: `${f.id}-R`, variante: "retirada" })];
        }
        return [];   // transferência e reposição: o tablet pede pela viagem (Almox)
    }

    // Todos os botões do posto: os gerados pelos fluxos + os extras (missão livre)
    function botoes(posto, ctx) {
        // só os botões cuja missão monta (fluxo incompleto não aparece no tablet)
        const c = Object.assign({}, ctx || {});
        if (!fluxoPorId(c.postos, ((posto.fluxos || [])[0] || {}).id)) c.postos = ((c.postos || []).filter(p => p.id !== posto.id)).concat([posto]);
        const gerados = (posto.fluxos || []).flatMap(f => botoesDoFluxo(posto, f, c)).filter(b => missao(b.missao, c));
        const extras = (posto.extras || []).map(b => Object.assign({}, b, { gerado: false }));
        return gerados.concat(extras);
    }

    // A missão de um código gerado (null se não for nosso ou se faltar algo)
    function missao(id, ctx) {
        const m = RE_MISSAO.exec(String(id || ""));
        if (!m) return null;
        const achado = fluxoPorId(ctx && ctx.postos, m[1]);
        if (!achado) return null;
        const { posto, fluxo: f } = achado;
        const v = m[2];
        const base = { id: String(id), prioridade: f.prioridade ?? 1, grupo: `Posto ${posto.nome || posto.id}`, modelo: f.modo, gerada: true, posto: posto.id, fluxo: f.id };
        const estPosto = posto.estacao || posto.ponto;
        // com a planta, as estações têm de existir nela (senão o botão nem aparece)
        const pl = ctx && ctx.planta;
        const existe = id => !pl || Boolean(estacao(pl, id));
        if (f.modo === "troca" && /^[LT]\d$/.test(v)) {
            const c = (f.carrinhos || [])[Number(v.slice(1)) - 1];
            if (!c || !c.vaga || !f.de || !existe(c.vaga) || !existe(f.de)) return null;
            const carregar = Object.assign({ tipo: "CARREGAR" }, c.tag ? { carrinho: c.tag } : {});
            if (v[0] === "L") {
                return Object.assign(base, { nome: `${posto.nome || posto.id} · levar o ${c.nome} vazio`, variante: "levar", carrinho: c.id,
                    etapas: [{ tipo: "IR_PARA", destino: c.vaga }, carregar, { tipo: "IR_PARA", destino: f.de }, { tipo: "DESCARREGAR" }] });
            }
            return Object.assign(base, { nome: `${posto.nome || posto.id} · trazer o ${c.nome} cheio`, variante: "trazer", carrinho: c.id,
                etapas: [{ tipo: "IR_PARA", destino: f.de }, Object.assign({}, carregar), { tipo: "IR_PARA", destino: c.vaga }, { tipo: "DESCARREGAR" }] });
        }
        if (f.modo === "entre_postos" && v === "E") {
            const d = postoPorId(ctx && ctx.postos, f.paraPosto);
            const destino = d && (d.estacao || d.ponto);
            if (!estPosto || !destino || !existe(estPosto) || !existe(destino) || d.ativo === false) return null;
            return Object.assign(base, { nome: `${posto.nome || posto.id} → ${d.nome || d.id}${f.nome ? " · " + f.nome : ""}`, variante: "entre",
                etapas: [{ tipo: "IR_PARA", destino: estPosto }, { tipo: "CARREGAR" }, { tipo: "IR_PARA", destino }, { tipo: "DESCARREGAR" }] });
        }
        if (f.modo === "retirada" && v === "R") {
            if (!estPosto || !f.para || !existe(estPosto) || !existe(f.para)) return null;
            return Object.assign(base, { nome: `${posto.nome || posto.id} → ${nomeEstacao(ctx && ctx.planta, f.para)}${f.nome ? " · " + f.nome : ""}`, variante: "retirada",
                etapas: [{ tipo: "IR_PARA", destino: estPosto }, { tipo: "CARREGAR" }, { tipo: "IR_PARA", destino: f.para }, { tipo: "DESCARREGAR" }] });
        }
        return null;
    }

    // Todas as missões geradas (para o despacho prever as rotas)
    function missoes(ctx) {
        const r = [];
        (ctx && ctx.postos || []).filter(p => p.ativo !== false).forEach(p => (p.fluxos || []).forEach(f =>
            botoesDoFluxo(p, f, ctx).forEach(b => { const m = missao(b.missao, ctx); if (m) r.push(m); })));
        return r;
    }
    const ehGerada = id => RE_MISSAO.test(String(id || ""));

    // O que nasce quando um pedido termina: a troca traz o carrinho cheio depois de levar o vazio.
    // Devolve { missao, posto, preparando: true } ou null.
    function depoisDeConcluir(pedido, ctx) {
        const m = RE_MISSAO.exec(String(pedido && pedido.missao || ""));
        if (!m || m[2][0] !== "L") return null;
        const achado = fluxoPorId(ctx && ctx.postos, m[1]);
        if (!achado || achado.fluxo.modo !== "troca") return null;
        return { missao: `${m[1]}-T${m[2].slice(1)}`, posto: achado.posto.id, preparando: true, vinculo: pedido.id };
    }

    // Para o almoxarifado: o que preparar neste pedido (só os que esperam "pronto")
    function preparo(pedido, ctx) {
        const m = RE_MISSAO.exec(String(pedido && pedido.missao || ""));
        if (!m) return null;
        const achado = fluxoPorId(ctx && ctx.postos, m[1]);
        if (!achado) return null;
        const { posto, fluxo: f } = achado;
        if (f.modo === "troca" && m[2][0] === "T") {
            const c = (f.carrinhos || [])[Number(m[2].slice(1)) - 1];
            return { modo: "troca", posto: posto.id, nomePosto: posto.nome || posto.id, fluxo: f.id, material: f.nome || "", carrinho: c ? c.nome : "", tag: c ? c.tag : "",
                supermercado: f.de || "", onde: f.de || "" };
        }
        return null;
    }

    /* ---------------- pendências e validação ---------------- */

    // O que falta para o fluxo funcionar (lista de textos; vazia = ok)
    function problemasDoFluxo(posto, f, ctx) {
        const planta = ctx && ctx.planta;
        const r = [];
        const m = modoDe(f);
        if (!m) return ["modo desconhecido"];
        if (m.de) {
            const e = estacao(planta, f.de);
            if (!f.de) r.push("falta escolher o supermercado");
            else if (!e) r.push(`o supermercado ${f.de} não está mais na planta`);
            else if (funcaoDe(e) !== "supermercado") r.push(`a estação ${f.de} não é mais um supermercado`);
        }
        if (f.modo === "troca") {
            if (!(f.carrinhos || []).length) r.push("falta pelo menos um carrinho");
            (f.carrinhos || []).forEach(c => {
                const e = estacao(planta, c.vaga);
                if (!c.vaga) r.push(`${c.nome}: falta a vaga`);
                else if (!e) r.push(`${c.nome}: a vaga ${c.vaga} não está mais na planta`);
                else if (funcaoDe(e) !== "vaga") r.push(`${c.nome}: a estação ${c.vaga} não é uma vaga`);
            });
            const vagas = (f.carrinhos || []).map(c => c.vaga).filter(Boolean);
            if (new Set(vagas).size !== vagas.length) r.push("cada carrinho precisa da sua vaga");
        }
        if (f.modo === "reposicao" && !(f.partNumbers || []).length) r.push("falta pelo menos um part number");
        // um fluxo de cada um destes modos por posto (o tablet e o almoxarifado contam com isso)
        const UNICO = { troca: "só um fluxo de troca por posto: ponha até 4 carrinhos no mesmo fluxo", reposicao: "só um fluxo de reposição por posto: ponha todos os part numbers no mesmo fluxo", transferencia: "só um fluxo de transferência por posto" };
        if (UNICO[f.modo]) { const primeiro = (posto.fluxos || []).find(x => x.modo === f.modo); if (primeiro && primeiro !== f && primeiro.id !== f.id) r.push(UNICO[f.modo]); }
        if (f.modo === "entre_postos") {
            const d = postoPorId(ctx && ctx.postos, f.paraPosto);
            if (!f.paraPosto) r.push("falta escolher o posto de destino");
            else if (!d) r.push(`o posto ${f.paraPosto} não existe mais`);
            else if (d.id === posto.id) r.push("o destino não pode ser o próprio posto");
            else if (d.ativo === false) r.push(`o posto ${d.nome || d.id} está desativado`);
        }
        if (f.modo === "retirada") {
            const e = estacao(planta, f.para);
            if (!f.para) r.push("falta escolher a expedição");
            else if (!e) r.push(`a expedição ${f.para} não está mais na planta`);
            else if (funcaoDe(e) !== "expedicao") r.push(`a estação ${f.para} não é uma expedição`);
        }
        return r;
    }

    // 0.42: o intervalo da retirada das vazias de um fluxo de reposição (min; 0 = desligada)
    // ctx.retiradaPadrao: o valor de Regras (sem ele, 30)
    function retiradaDoFluxo(f, ctx) {
        if (!f || f.modo !== "reposicao") return 0;
        if (f.retiradaMin != null && f.retiradaMin !== "" && Number.isFinite(Number(f.retiradaMin))) return Math.max(0, Math.min(240, Math.round(Number(f.retiradaMin))));
        const padrao = ctx && ctx.retiradaPadrao != null ? ctx.retiradaPadrao
            : (typeof Configuracao !== "undefined" && Configuracao.valor ? Configuracao.valor("retiradaVaziasMin") : 30);
        return Math.max(0, Math.min(240, Math.round(Number(padrao) || 0)));
    }

    // Pendências da operação. ctx: { planta, postos, vagas (Almox), modelos }
    // Cada uma: { nivel: "erro" | "aviso", texto, posto?, tela: "postos" | "almoxarifado" | "planta" }
    function pendencias(ctx) {
        const planta = ctx && ctx.planta;
        const postos = (ctx && ctx.postos) || [];
        const r = [];
        if (!planta) return r;
        postos.filter(p => p.ativo !== false).forEach(p => {
            const e = estacao(planta, p.estacao || p.ponto);
            if (!e) { r.push({ nivel: "erro", texto: `${p.nome || p.id}: a estação ${p.estacao || p.ponto || "(nenhuma)"} não está na planta publicada.`, posto: p.id, tela: "postos" }); return; }
            if (!(p.fluxos || []).length && !(p.extras || []).length) r.push({ nivel: "aviso", texto: `${p.nome || p.id}: posto sem fluxo.`, posto: p.id, tela: "postos" });
            (p.fluxos || []).forEach(f => problemasDoFluxo(p, f, ctx).forEach(t =>
                r.push({ nivel: "erro", texto: `${p.nome || p.id} · ${nomeFluxo(f)}: ${t}.`, posto: p.id, tela: "postos" })));
            // 0.42: sem retirada periódica, as vazias só saem quando o posto recebe alguma entrega
            (p.fluxos || []).filter(f => f.modo === "reposicao" && retiradaDoFluxo(f, ctx) === 0).forEach(f =>
                r.push({ nivel: "aviso", texto: `${p.nome || p.id} · ${nomeFluxo(f)}: sem retirada periódica: só recebe o que for pedido no tablet ou programado.`, posto: p.id, tela: "postos" }));
        });
        // supermercado usado por reposição/transferência precisa de vaga no Almoxarifado
        const vagas = (ctx && ctx.vagas) || [];
        const usados = new Set();
        postos.filter(p => p.ativo !== false).forEach(p => (p.fluxos || []).forEach(f => { if (MODOS[f.modo] && MODOS[f.modo].viagem && f.de) usados.add(f.de); }));
        usados.forEach(s => {
            const temVaga = vagas.some(v => (v.supermercado || "") === s || (!v.supermercado && usados.size === 1));
            if (!temVaga) r.push({ nivel: "aviso", texto: `${nomeEstacao(planta, s)}: nenhuma vaga de carrinho de rota cadastrada (Almoxarifado › Configurar).`, tela: "almoxarifado" });
        });
        return r;
    }

    // Ao publicar a planta: postos novos (estações de função posto sem posto), a desativar e a reativar
    function aoPublicar(planta, postos) {
        const porEstacao = new Map();
        (postos || []).forEach(p => { const e = p.estacao || p.ponto; if (e) porEstacao.set(e, p); });
        const ids = new Set((postos || []).map(p => p.id));
        const novos = [], desativar = [], reativar = [];
        estacoesDe(planta, "posto").forEach(e => {
            const p = porEstacao.get(e.id);
            if (p) { if (p.ativo === false) reativar.push(p.id); return; }
            let id = String(e.id).slice(0, 16);
            for (let k = 2; ids.has(id); k++) id = (String(e.id).slice(0, 13) + "-" + k).slice(0, 16);
            ids.add(id);
            novos.push(normalizarPosto({ id, nome: e.nome || e.id, estacao: e.id, ativo: true, fluxos: [], botoes: [], usuarios: [], permiteUrgente: false }));
        });
        (postos || []).forEach(p => {
            if (p.ativo === false) return;
            const e = estacao(planta, p.estacao || p.ponto);
            if (!e || funcaoDe(e) !== "posto") desativar.push(p.id);
        });
        return { novos, desativar, reativar };
    }

    return {
        FUNCOES, MODOS, MODOS_FUTUROS, SENTIDOS, RE_MISSAO, LIMITE_FLUXOS, LIMITE_CARRINHOS, LIMITE_PNS,
        funcaoDe, estacoesDe, estacao, nomeEstacao, sugerirFuncao, sugestoesDeFuncao, plantaSemFuncoes, aplicarFuncoes,
        normalizarFluxo, normalizarPosto, normalizarTablet, novoIdFluxo, vivo,
        fluxoPorId, modoDe, modosPara, descrever, nomeFluxo,
        botoesDoFluxo, botoes, missao, missoes, ehGerada, depoisDeConcluir, preparo,
        problemasDoFluxo, pendencias, aoPublicar, retiradaDoFluxo
    };
});
