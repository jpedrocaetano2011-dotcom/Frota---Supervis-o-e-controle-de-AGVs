/* ============================================================
   MISSÕES (0.38) — o editor em cima da planta
   ============================================================
   A missão é montada olhando o mapa: clicar numa estação manda o
   Atta até ela; cada etapa mostra no mapa o pedaço da rota dela
   (passar o mouse acende), com os pontos de atenção (zona lenta,
   faixa de pedestre, porta, cruzamento, elevador). Embaixo, a faixa
   do tempo da viagem; "Ver o Atta fazer" anda com ele pela rota.
   A lista fica numa gaveta à esquerda, com grupos e filtros, para
   não virar uma parede com 100 missões.

   Modelos: Transferência (o carrinho de rota passa pelos postos e
   encosta em cada um), Troca (dois carrinhos por posto: cria as
   missões de levar e trazer cada um, o posto e os botões do
   supermercado) e Em branco.

   Usa as globais de script.js: missoes, missaoEmEdicao, etapaEmEdicao,
   gerarIdMissao, salvarMissoesNoNavegador, usoDaMissao, nomeCurtoDestino.
*/

const MissoesTela = (function () {
    "use strict";
    const esc = t => escaparHtml(t);
    const $ = id => document.getElementById(id);

    /* ---------------- tipos de etapa (o que a pessoa vê) ---------------- */

    const SVG = d => `<svg class="icone" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
    const ICONE_EXTRA = {
        sinal: SVG("M12 3v6M8 5.5a7 7 0 1 0 8 0M12 15h.01"),
        saida: SVG("M4 12h10M10 7l5 5-5 5M18 5v14"),
        aviso: SVG("M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9zM10 20a2 2 0 0 0 4 0"),
        encostar: SVG("M4 12h9M10 8l4 4-4 4M17 5v14M20 5v14")
    };
    const icone = nome => ICONE_EXTRA[nome] || ui.icone(nome);

    // tipo guardado -> como aparece. "Esperar" é um só na tela (tempo, confirmação ou sinal).
    const TIPOS = {
        IR_PARA: { nome: "Ir para", icone: "local", cor: "ir" },
        CARREGAR: { nome: "Pegar carga", icone: "subir", cor: "carga" },
        DESCARREGAR: { nome: "Entregar carga", icone: "descer", cor: "carga" },
        AGUARDAR: { nome: "Esperar", icone: "relogio", cor: "esperar" },
        AGUARDAR_CONFIRMACAO: { nome: "Esperar", icone: "confirmar", cor: "esperar" },
        ESPERAR_SINAL: { nome: "Esperar", icone: "sinal", cor: "sinal" },
        ACIONAR: { nome: "Acionar saída", icone: "saida", cor: "sinal" },
        AVISAR: { nome: "Avisar o posto", icone: "aviso", cor: "aviso" }
    };
    const PALETA = [
        ["Mover", [["IR_PARA", "Ir para", "local"]]],
        ["Carga", [["CARREGAR", "Pegar", "subir"], ["DESCARREGAR", "Entregar", "descer"]]],
        ["Esperar", [["ESPERAR", "Esperar", "relogio"]]],
        ["Sinais", [["ACIONAR", "Acionar saída", "saida"], ["AVISAR", "Avisar o posto", "aviso"]]]
    ];
    const ESPERAS = ["AGUARDAR", "AGUARDAR_CONFIRMACAO", "ESPERAR_SINAL"];
    const CORES_FASE = { mover: "ir", encostar: "ir", afastar: "ir", carga: "carga", esperar: "esperar", sinal: "sinal", aviso: "aviso", elevador: "sinal" };

    /* ---------------- estado da tela ---------------- */

    let mapa = null;
    let analise = null;              // da missão em edição
    let hover = null;                // índice da etapa acesa
    let aberta = null;               // etapa com o formulário aberto
    let filtro = "todas";
    let sim = null;                  // "Ver o Atta fazer": { t, vel, ultimo, raf }
    let revVista = null;
    const cache = new Map();         // id -> { chave, a }
    let fechados = new Set();
    try { fechados = new Set(JSON.parse(localStorage.getItem("missoesGruposFechados") || "[]")); } catch (e) { /* ignora */ }

    const podeEditar = () => !window.Nuvem || Nuvem.pode("operar");
    const planta = () => plantaPublicada();

    /* ========================================================
       ANÁLISE: compila a missão e tira dela o que a tela mostra
       ======================================================== */

    // A viagem começa no primeiro destino (o despacho cuida de chegar lá)
    function partidaDe(m) {
        const p = planta();
        const primeira = (m.etapas || []).find(e => e.tipo === "IR_PARA" && e.destino);
        if (!primeira) return null;
        const no = Planta.candidatosDestino(p, primeira.destino)?.nos?.[0];
        return no ? { ponto: no.id, orientacao: no.orientacaoChegada ?? 0, texto: `a partir de ${nomeCurtoDestino(primeira.destino)}` } : null;
    }

    function tempoDe(e) {
        if (typeof Despachante !== "undefined" && Despachante.tempoEtapa) return Despachante.tempoEtapa(e, null);
        if (e.tipo === "AGUARDAR") return Number(e.tempo) || 0;
        return 8;
    }

    // Objetos da planta que o segmento atravessa (porta, faixa, zona lenta)
    function objetosNoSegmento(p, s, regra) {
        return (p.layout || []).filter(o => Planta.TIPOS_LAYOUT[o.tipo]?.regra === regra && Planta.segmentoCruzaRetangulo(p, s, o));
    }

    // Pontos (x, y no mundo) por onde o Atta passa num trecho; "pos" é onde ele está (encosto anda a partir dali)
    function pontosDoTrecho(p, tr, pos) {
        const a = Planta.noPorId(p, tr.origem), b = Planta.noPorId(p, tr.destino);
        if (!a || !b) return [];
        if (tr.origem === tr.destino) {
            const ini = pos || { x: a.x, y: a.y };
            const ang = (Number(tr.angulo) || 0) * Math.PI / 180, L = Number(tr.comprimento) || 0;
            return [ini, { x: ini.x + Math.cos(ang) * L, y: ini.y + Math.sin(ang) * L }];
        }
        if (tr.tipo === "CURVA") {
            const s = Planta.segmentoPorId(p, tr.segmento);
            if (s) {
                const pts = Planta.pontosSegmento(p, s, 0.2);
                return s.a === a.id ? pts : pts.slice().reverse();
            }
        }
        return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
    }

    function analisar(m) {
        const p = planta();
        const r = { ok: true, erro: "", erroPasso: null, partida: null, fases: [], total: 0, distancia: 0, manobras: 0, variaveis: 0,
            paradas: {}, trechosPorPasso: {}, pontos: [], pontosPorPasso: {}, tempoPorPasso: {}, avisos: [] };
        const etapas = (m && m.etapas) || [];
        if (!etapas.length) return r;
        const anda = etapas.some(e => e.tipo === "IR_PARA");
        const partida = anda ? partidaDe(m) : { ponto: null, orientacao: 0, texto: "" };
        r.partida = partida;
        if (anda && !partida) {
            r.ok = false;
            const i = etapas.findIndex(e => e.tipo === "IR_PARA");
            r.erro = etapas[i]?.destino ? `${etapas[i].destino} não existe na planta publicada.` : "Escolha o destino da primeira etapa Ir para.";
            r.erroPasso = i;
            return r;
        }
        const c = Planta.compilarMissao(p, m, partida);
        if (!c.sucesso) {
            r.ok = false;
            const n = /^Etapa (\d+):\s*/.exec(c.erro || "");
            r.erro = n ? c.erro.slice(n[0].length) : c.erro;
            r.erroPasso = n ? Number(n[1]) - 1 : null;
            return r;
        }
        r.compilada = c.pacote;
        const ptNo = id => { const n = Planta.noPorId(p, id); return n ? { x: n.x, y: n.y } : null; };
        let pos = partida && partida.ponto ? ptNo(partida.ponto) : null;
        let t0 = 0;
        const vistos = new Set();
        const marcar = (passo, ponto) => {
            const k = ponto.tipo + ":" + ponto.ref;
            (r.pontosPorPasso[passo] = r.pontosPorPasso[passo] || []).push(ponto);
            if (vistos.has(k)) return;
            vistos.add(k);
            r.pontos.push(Object.assign({ passo }, ponto));
        };
        c.pacote.etapas.forEach(e => {
            const passo = e.passo ?? e.indice;
            const s = Math.max(0, tempoDe(e));
            let tipo = "esperar", variavel = false;
            const caminho = [];
            if (e.tipo === "MOVIMENTO") {
                tipo = e.encosto === "encostar" ? "encostar" : e.encosto === "afastar" ? "afastar" : "mover";
                let frente = e.orientacaoInicial;
                (e.trechos || []).forEach((tr, k) => {
                    const lateral = tr.tipo === "LATERAL";
                    const alvo = lateral ? tr.orientacao : tr.angulo;
                    if (Math.abs(Planta.calcularGiro(frente, alvo)) > 1 && !e.encosto) r.manobras++;
                    frente = alvo;
                    r.distancia += Number(tr.comprimento) || 0;
                    const pts = pontosDoTrecho(p, tr, pos);
                    if (pts.length) { caminho.push({ pts, frente: tr.frente ?? alvo }); pos = pts[pts.length - 1]; }
                    if (e.encosto) return;
                    (r.trechosPorPasso[passo] = r.trechosPorPasso[passo] || []).push(tr);
                    const sg = Planta.segmentoPorId(p, tr.segmento);
                    if (sg) {
                        objetosNoSegmento(p, sg, "PORTA").forEach(o => marcar(passo, { tipo: "porta", ref: o.id, nome: o.nome || "Porta automática", x: o.x, y: o.y }));
                        if (tr.faixa) objetosNoSegmento(p, sg, "FAIXA").forEach(o => marcar(passo, {
                            tipo: o.tipo === "CRUZAMENTO_EMPILHADEIRA" ? "empilhadeira" : "faixa", ref: o.id,
                            nome: o.nome || Planta.TIPOS_LAYOUT[o.tipo].nome, x: o.x, y: o.y }));
                        const lentas = objetosNoSegmento(p, sg, "LENTA");
                        if (lentas.length) lentas.forEach(o => marcar(passo, { tipo: "lenta", ref: o.id, nome: o.nome || "Zona lenta", x: o.x, y: o.y, v: o.velocidadeMaxima }));
                        else if (Number(sg.velocidadeMaxima) > 0 && Number(tr.velocidade) > 0 && Number(tr.velocidade) < 0.06) {
                            const mid = pts[Math.floor(pts.length / 2)] || pts[0];
                            if (mid) marcar(passo, { tipo: "lenta", ref: sg.id, nome: `Trecho ${sg.id} lento`, x: mid.x, y: mid.y, v: tr.velocidade });
                        }
                    }
                });
                if (!e.encosto && e.destino) {
                    const n = ptNo(e.destino);
                    if (n) r.paradas[passo] = Object.assign({ no: e.destino }, n);
                }
            } else if (e.tipo === "ELEVADOR") {
                tipo = "elevador";
                const n = Planta.noPorId(p, e.origem), el = Planta.elevadorPorId ? Planta.elevadorPorId(p, e.elevador) : null;
                if (n) marcar(passo, { tipo: "elevador", ref: e.elevador || n.id, nome: el?.nome || "Elevador", x: n.x, y: n.y });
                const d = ptNo(e.destino);
                if (d) pos = d;
            } else if (e.tipo === "CARREGAR" || e.tipo === "DESCARREGAR") tipo = "carga";
            else if (e.tipo === "ACIONAR" || e.tipo === "ESPERAR_SINAL") { tipo = "sinal"; variavel = e.tipo === "ESPERAR_SINAL"; }
            else if (e.tipo === "AVISAR") tipo = "aviso";
            else if (e.tipo === "AGUARDAR_CONFIRMACAO") variavel = true;
            if (variavel) r.variaveis++;
            r.fases.push({ passo, tipo, s, variavel, inicio: t0, caminho, frente: e.orientacaoFinal ?? e.orientacaoInicial ?? 0 });
            r.tempoPorPasso[passo] = (r.tempoPorPasso[passo] || 0) + s;
            t0 += s;
        });
        r.total = t0;
        // a primeira parada é onde começa (a etapa não anda)
        const i0 = etapas.findIndex(e => e.tipo === "IR_PARA");
        if (i0 >= 0 && !r.paradas[i0] && partida?.ponto) r.paradas[i0] = Object.assign({ no: partida.ponto }, ptNo(partida.ponto));
        // conferências
        const ultima = etapas[etapas.length - 1];
        if (ultima && ultima.tipo === "CARREGAR") r.avisos.push("A missão termina com a carga erguida.");
        let carregado = false;
        etapas.forEach((e, i) => {
            if (e.tipo === "CARREGAR") { if (carregado) r.avisos.push(`Etapa ${i + 1}: pega carga já carregado.`); carregado = true; }
            if (e.tipo === "DESCARREGAR") { if (!carregado) r.avisos.push(`Etapa ${i + 1}: entrega sem ter pegado.`); carregado = false; }
        });
        if (etapas.length > Planta.LIMITES.etapasPorMissao) { r.ok = false; r.erro = `Máximo de ${Planta.LIMITES.etapasPorMissao} etapas por missão.`; }
        return r;
    }

    function analiseDe(m) {
        const p = planta();
        const chave = `${p.revisao || 0}|${JSON.stringify(m.etapas || [])}`;
        const c = cache.get(m.id);
        if (c && c.chave === chave) return c.a;
        let a;
        try { a = analisar(m); } catch (e) { a = { ok: false, erro: e.message, fases: [], total: 0, distancia: 0, paradas: {}, trechosPorPasso: {}, pontos: [], pontosPorPasso: {}, tempoPorPasso: {}, avisos: [], variaveis: 0, manobras: 0 }; }
        cache.set(m.id, { chave, a });
        return a;
    }

    /* ========================================================
       TEXTOS
       ======================================================== */

    function tempoTexto(s) {
        if (!(s > 0)) return "0 s";
        if (s < 90) return `${Math.round(s)} s`;
        const min = s / 60;
        return min < 10 ? `${ui.numero(Math.round(min * 10) / 10, 1)} min` : `${Math.round(min)} min`;
    }
    const nomeTipo = e => (TIPOS[e.tipo] || { nome: e.tipo }).nome;
    const canais = () => Planta.canaisIO(planta());
    function nomeCanal(tipo, id) {
        const c = canais().find(x => x.tipo === tipo && x.id === id);
        return c ? (c.nome || c.id) : (id || "?");
    }

    function tituloEtapa(e) {
        switch (e.tipo) {
            case "IR_PARA": return e.destino ? `Ir para ${nomeCurtoDestino(e.destino)}` : "Ir para…";
            case "CARREGAR": return "Pegar a carga";
            case "DESCARREGAR": return "Entregar a carga";
            case "AGUARDAR": return `Esperar ${e.tempo || "?"} s`;
            case "AGUARDAR_CONFIRMACAO": return "Esperar a confirmação";
            case "ESPERAR_SINAL": return `Esperar o sinal ${nomeCanal("sinal", e.sinal)}`;
            case "ACIONAR": return `Acionar ${nomeCanal("saida", e.saida)}`;
            case "AVISAR": return "Avisar o posto";
            default: return e.tipo;
        }
    }
    function detalheEtapa(e, i, a) {
        const t = a.tempoPorPasso[i];
        const partes = [];
        switch (e.tipo) {
            case "IR_PARA":
                if (e.chegada === "encostar") partes.push(`encosta de frente ${e.encostoMm || Planta.ENCOSTO.padrao} mm`);
                else if (e.chegada === "encostar_re") partes.push(`encosta de ré ${e.encostoMm || Planta.ENCOSTO.padrao} mm`);
                else partes.push("para na tag");
                break;
            case "CARREGAR": partes.push(e.carrinho ? `confere o carrinho ${e.carrinho}` : "confere a tag do carrinho ao subir"); break;
            case "AGUARDAR_CONFIRMACAO": partes.push(`“${e.mensagem || "Confirmar"}” · tablet do posto ou START MISSÃO`); if (e.max) partes.push(`${e.estouro === "seguir" ? "segue" : "avisa"} depois de ${e.max} s`); break;
            case "ESPERAR_SINAL": if (e.max) partes.push(`${e.estouro === "seguir" ? "segue" : "avisa"} depois de ${e.max} s`); else partes.push("sem limite de tempo"); break;
            case "ACIONAR": partes.push(`erro se o módulo não responder em ${e.max || 30} s`); break;
            case "AVISAR": partes.push(e.mensagem ? `“${e.mensagem}”` : "aviso na tela do posto"); break;
        }
        if (t > 0) partes.push(`~${tempoTexto(t)}${ESPERAS.includes(e.tipo) && e.tipo !== "AGUARDAR" ? " (varia)" : ""}`);
        return partes.join(" · ");
    }

    // ícones das etapas em miniatura (lista)
    function miniaturas(m) {
        const es = m.etapas || [];
        const n = 9;
        return es.slice(0, n).map(e => `<i class="mt-mini cor-${(TIPOS[e.tipo] || {}).cor || "esperar"}" title="${esc(tituloEtapa(e))}">${icone((TIPOS[e.tipo] || {}).icone || "info")}</i>`).join("")
            + (es.length > n ? `<span class="mt-mini-mais">+${es.length - n}</span>` : "");
    }

    /* ========================================================
       GAVETA (lista de missões)
       ======================================================== */

    const FILTROS = [["todas", "Todas"], ["uso", "Em uso"], ["problema", "Com problema"], ["transferencia", "Transferência"], ["troca", "Troca"]];

    function postosQueUsam(id) {
        return (typeof Despacho !== "undefined" ? Despacho.postos() : []).filter(p => (p.botoes || []).some(b => b.missao === id));
    }

    function renderizarLista() {
        const caixa = $("listaMissoes");
        if (!caixa) return;
        const p = planta();
        if (revVista !== null && revVista !== (p.revisao || 0) && missaoEmEdicao) { revVista = p.revisao || 0; renderizarEditor(); }
        const busca = ($("buscaMissoes")?.value || "").trim().toLowerCase();
        const nova = missaoEmEdicao && !missoes.some(m => m.id === missaoEmEdicao.id);
        const todas = nova ? missoes.concat([missaoEmEdicao]) : missoes.slice();
        const contagem = { todas: todas.length, uso: 0, problema: 0, transferencia: 0, troca: 0 };
        const itens = todas.map(m => {
            const fonte = missaoEmEdicao && missaoEmEdicao.id === m.id ? missaoEmEdicao : m;
            const a = analiseDe(fonte);
            const usos = usoDaMissao(m.id);
            const x = { m: fonte, a, usos, problema: !a.ok, postos: postosQueUsam(m.id) };
            if (usos.length) contagem.uso++;
            if (x.problema) contagem.problema++;
            if (fonte.modelo === "transferencia") contagem.transferencia++;
            if (fonte.modelo === "troca") contagem.troca++;
            return x;
        });
        const resumo = $("missoesResumo");
        if (resumo) resumo.textContent = `${todas.length} miss${todas.length === 1 ? "ão" : "ões"}${p.nos.length ? "" : " · publique a planta para ver as rotas"}`;
        const chips = $("mtFiltros");
        if (chips) ui.trocarHtml(chips, FILTROS.filter(([k]) => k === "todas" || contagem[k]).map(([k, t]) =>
            `<button type="button" class="mt-filtro ${filtro === k ? "ativo" : ""} ${k === "problema" ? "vermelho" : ""}" data-mt-filtro="${k}" aria-pressed="${filtro === k}">${t} <b>${contagem[k]}</b></button>`).join(""));
        const passa = x => (filtro === "todas" || (filtro === "uso" && x.usos.length) || (filtro === "problema" && x.problema) || x.m.modelo === filtro) &&
            (!busca || `${x.m.id} ${x.m.nome} ${x.m.grupo || ""} ${(x.m.etapas || []).map(tituloEtapa).join(" ")}`.toLowerCase().includes(busca));
        const vis = itens.filter(passa);
        if (!todas.length) {
            ui.trocarHtml(caixa, `<div class="vazio mt-lista-vazia">Nenhuma missão ainda.<br>Comece por um modelo: <b>+ Nova</b>.</div>`);
            return;
        }
        if (!vis.length) { ui.trocarHtml(caixa, `<div class="vazio mt-lista-vazia">Nada encontrado${busca ? ` para “${esc(busca)}”` : ""}.</div>`); return; }
        // grupos: o nome do grupo; sem grupo por último
        const grupos = new Map();
        vis.forEach(x => { const g = x.m.grupo || ""; if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(x); });
        const nomes = [...grupos.keys()].sort((a, b) => (a === "") - (b === "") || a.localeCompare(b, "pt-BR"));
        const umGrupo = nomes.length === 1 && nomes[0] === "";
        const html = nomes.map(g => {
            const lista = grupos.get(g).sort((a, b) => a.m.id.localeCompare(b.m.id, "pt-BR", { numeric: true }));
            const fechado = !busca && fechados.has(g) && !lista.some(x => x.m.id === missaoEmEdicao?.id);
            const corpo = fechado ? "" : lista.map(x => {
                const sel = missaoEmEdicao && x.m.id === missaoEmEdicao.id;
                const naoSalva = nova && x.m === missaoEmEdicao;
                return `<button type="button" class="missao-item mt-item ${sel ? "selecionada" : ""} ${x.problema ? "com-problema" : ""}" data-missao="${esc(x.m.id)}" aria-current="${sel}">
                    <span class="mt-item-topo"><b>${esc(x.m.nome || "Sem nome")}</b><span class="mono">${esc(x.m.id)}</span></span>
                    <span class="mt-item-minis">${miniaturas(x.m)}</span>
                    <span class="mt-item-pe">
                        ${x.problema ? `<span class="mt-tag vermelho">rota com problema</span>` : `<span class="mono">${x.a.total ? "~" + tempoTexto(x.a.total) : "—"}</span>`}
                        ${x.usos.length ? `<span class="mt-tag verde" title="${esc(x.usos.join(" · "))}">em uso</span>` : ""}
                        ${x.postos.length ? `<span class="mt-tag" title="Botão de ${esc(x.postos.map(q => q.nome || q.id).join(", "))}">${x.postos.length === 1 ? esc(x.postos[0].id) : x.postos.length + " postos"}</span>` : ""}
                        ${naoSalva ? `<span class="mt-tag ambar">não salva</span>` : ""}
                    </span>
                </button>`;
            }).join("");
            if (umGrupo) return corpo;
            return `<div class="mt-grupo ${fechado ? "fechado" : ""}">
                <button type="button" class="mt-grupo-titulo" data-mt-grupo="${esc(g)}" aria-expanded="${!fechado}">${ui.icone(fechado ? "baixo" : "cima")}<span>${esc(g || "Sem grupo")}</span><b>${lista.length}</b></button>
                ${corpo}
            </div>`;
        }).join("");
        ui.trocarHtml(caixa, html);
        const dl = $("gruposMissao");
        if (dl) {
            const gs = [...new Set(missoes.map(m => m.grupo).filter(Boolean))].sort();
            const h = gs.map(g => `<option value="${esc(g)}"></option>`).join("");
            if (dl.innerHTML !== h) dl.innerHTML = h;
        }
    }

    /* ========================================================
       EDITOR
       ======================================================== */

    function missaoAlteradaTela() {
        if (!missaoEmEdicao) return false;
        const salva = missoes.find(m => m.id === missaoEmEdicao.id);
        return !salva || JSON.stringify(salva) !== JSON.stringify(missaoEmEdicao);
    }

    function mostrarEditor(sim) {
        const ed = $("mtEditor"), vazio = $("mtVazio");
        if (ed) ed.hidden = !sim;
        if (vazio) vazio.hidden = sim;
    }

    function renderizarEstado() {
        const t = $("tituloConstrutorMissao");
        if (!t || !missaoEmEdicao) return;
        const nova = !missoes.some(m => m.id === missaoEmEdicao.id);
        const alterada = missaoAlteradaTela();
        t.textContent = nova ? "nova, ainda não salva" : alterada ? "alterações não salvas" : "salva";
        t.className = "mt-estado " + (nova || alterada ? "ambar" : "verde");
        $("mtId").textContent = missaoEmEdicao.id;
        ["btnDuplicarMissaoAtual", "btnExcluirMissaoAtual", "btnEnviarMissaoAGV"].forEach(id => { const b = $(id); if (b) b.disabled = nova; });
        const salvar = $("btnSalvarMissao");
        if (salvar) salvar.classList.toggle("pulsando", nova || alterada);
    }

    function renderizarEditor() {
        if (!missaoEmEdicao) { mostrarEditor(false); pararSimulacao(); return; }
        mostrarEditor(true);
        revVista = planta().revisao || 0;
        cache.delete(missaoEmEdicao.id);
        analise = analiseDe(missaoEmEdicao);
        const nome = $("nomeMissao"), grupo = $("grupoMissao"), prio = $("prioridadeMissao");
        if (nome && document.activeElement !== nome) nome.value = missaoEmEdicao.nome || "";
        if (grupo && document.activeElement !== grupo) grupo.value = missaoEmEdicao.grupo || "";
        if (prio) prio.value = String(missaoEmEdicao.prioridade ?? 1);
        const pode = podeEditar();
        [nome, grupo, prio].forEach(c => { if (c) c.disabled = !pode; });
        renderizarEstado();
        renderizarEtapas();
        renderizarTempo();
        renderizarMapa(true);
    }

    function renderizarEtapas() {
        const caixa = $("listaEtapasMissao");
        if (!caixa || !missaoEmEdicao) return;
        const a = analise;
        const es = missaoEmEdicao.etapas;
        const pode = podeEditar();
        let parada = 0;
        const html = es.map((e, i) => {
            const tp = TIPOS[e.tipo] || { nome: e.tipo, icone: "info", cor: "esperar" };
            const ehParada = e.tipo === "IR_PARA";
            if (ehParada) parada++;
            const erro = !a.ok && a.erroPasso === i;
            const pontos = agruparPontos(a.pontosPorPasso[i] || []);
            return `<li class="mt-etapa cor-${tp.cor} ${aberta === i ? "aberta" : ""} ${hover === i ? "acesa" : ""} ${erro ? "com-erro" : ""}" data-i="${i}">
                <div class="mt-etapa-linha" data-mt="abrir" role="button" tabindex="0" aria-expanded="${aberta === i}">
                    <span class="mt-etapa-icone">${ehParada ? `<b>${parada}</b>` : icone(tp.icone)}</span>
                    <span class="mt-etapa-txt"><b>${esc(tituloEtapa(e))}</b><small>${esc(erro ? a.erro : detalheEtapa(e, i, a))}</small></span>
                    ${pode ? `<span class="mt-etapa-acoes">
                        <button type="button" data-mt="subir" aria-label="Subir etapa ${i + 1}" title="Subir" ${i === 0 ? "disabled" : ""}>${ui.icone("cima")}</button>
                        <button type="button" data-mt="descer" aria-label="Descer etapa ${i + 1}" title="Descer" ${i === es.length - 1 ? "disabled" : ""}>${ui.icone("baixo")}</button>
                        <button type="button" data-mt="tirar" class="remover" aria-label="Tirar etapa ${i + 1}" title="Tirar">${ui.icone("x")}</button>
                    </span>` : ""}
                </div>
                ${pontos.length ? `<div class="mt-etapa-pontos">${pontos.map(x => `<span class="mt-ponto ${x.tipo}" title="${esc(x.nomes.join(", "))}">${PONTO_ICONE[x.tipo]}${esc(x.texto)}</span>`).join("")}</div>` : ""}
                ${aberta === i ? `<div class="mt-etapa-form">${formEtapa(e, i, pode)}</div>` : ""}
            </li>`;
        }).join("");
        ui.trocarHtml(caixa, html || "");
        const vazio = $("estadoVazioMissao");
        if (vazio) vazio.hidden = es.length > 0;
        const conf = $("previaVerificacoes");
        if (conf) {
            const itens = [];
            if (!planta().nos.length) itens.push(`<li class="aviso">${ui.icone("alerta")}Nenhuma planta publicada: desenhe e publique a planta para usar Ir para.</li>`);
            if (!a.ok && a.erroPasso == null && a.erro) itens.push(`<li class="erro">${ui.icone("erro")}${esc(a.erro)}</li>`);
            (a.avisos || []).forEach(t => itens.push(`<li class="aviso">${ui.icone("alerta")}${esc(t)}</li>`));
            ui.trocarHtml(conf, itens.join(""));
        }
        const pal = $("adicionarEtapa");
        if (pal) pal.hidden = !pode;
    }

    const PONTO_ICONE = {
        lenta: SVG("M4 16a8 8 0 0 1 16 0M12 16l4-5"), faixa: SVG("M5 5v14M9 5v14M13 5v14M17 5v14"),
        empilhadeira: SVG("M4 18h9V8H7l-3 4zM13 6v12h6M8 20a2 2 0 1 0 0-4a2 2 0 0 0 0 4z"), porta: SVG("M6 21V4h10v17M4 21h16M13 12h.01"),
        cruzamento: SVG("M12 3v18M3 12h18"), elevador: SVG("M5 3h14v18H5zM9 9l3-3 3 3M9 15l3 3 3-3")
    };
    const PONTO_NOME = { lenta: ["zona lenta", "zonas lentas"], faixa: ["faixa de pedestre", "faixas de pedestre"], empilhadeira: ["cruza empilhadeira", "cruza empilhadeira"],
        porta: ["porta", "portas"], cruzamento: ["cruzamento", "cruzamentos"], elevador: ["elevador", "elevadores"] };
    function agruparPontos(lista) {
        const g = new Map();
        lista.forEach(x => { if (!g.has(x.tipo)) g.set(x.tipo, new Set()); g.get(x.tipo).add(x.nome); });
        return [...g].map(([tipo, nomes]) => ({ tipo, nomes: [...nomes], texto: nomes.size === 1 ? (tipo === "cruzamento" ? "cruzamento" : [...nomes][0]) : `${nomes.size} ${PONTO_NOME[tipo][1]}` }));
    }

    /* ---------------- formulário de uma etapa (dentro do cartão) ---------------- */

    function formEtapa(e, i, pode) {
        const dis = pode ? "" : "disabled";
        const sel = (campo, opcoes, valor, rot) => `<label class="mt-campo"><span>${rot}</span><select data-f="${campo}" ${dis}>${opcoes.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(valor ?? "") ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
        const num = (campo, valor, rot, extra = "") => `<label class="mt-campo"><span>${rot}</span><input type="number" data-f="${campo}" value="${esc(valor ?? "")}" ${extra} ${dis}></label>`;
        const txt = (campo, valor, rot, extra = "") => `<label class="mt-campo"><span>${rot}</span><input type="text" data-f="${campo}" value="${esc(valor ?? "")}" ${extra} ${dis}></label>`;
        const limite = (rotulo) => `${num("max", e.max || "", rotulo, 'min="0" max="3600" step="5" placeholder="sem limite"')}
            ${e.max ? sel("estouro", [["alertar", "Avisa e continua esperando"], ["seguir", "Segue a missão"]], e.estouro || "alertar", "Passou do tempo") : ""}`;
        switch (e.tipo) {
            case "IR_PARA": {
                const ds = destinosMissao();
                const grupo = (tipo, rot) => { const it = ds.filter(d => d.tipo === tipo); return it.length ? `<optgroup label="${rot}">${it.map(d => `<option value="${esc(d.id)}" ${d.id === e.destino ? "selected" : ""}>${esc(d.nome ? `${d.nome} (${d.id})` : d.id)}</option>`).join("")}</optgroup>` : ""; };
                const encosta = e.chegada === "encostar" || e.chegada === "encostar_re";
                return `<label class="mt-campo largo"><span>Destino</span><select data-f="destino" ${dis}><option value="">Escolha (ou clique no mapa)</option>${grupo("ESTACAO", "Estações")}${grupo("ESPERA", "Pontos de espera")}${e.destino && !ds.some(d => d.id === e.destino) ? `<option value="${esc(e.destino)}" selected>${esc(e.destino)} (fora da planta)</option>` : ""}</select></label>
                    ${sel("chegada", [["", "Parar na tag"], ["encostar", "Encostar de frente"], ["encostar_re", "Encostar de ré"]], e.chegada || "", "Ao chegar")}
                    ${encosta ? num("encostoMm", e.encostoMm || Planta.ENCOSTO.padrao, "Anda depois da tag (mm)", `min="${Planta.ENCOSTO.minimo}" max="${Planta.ENCOSTO.maximo}" step="10"`) : ""}
                    ${encosta ? `<p class="mt-nota largo">Chega na tag, anda devagar (${ui.numero(Planta.ENCOSTO.velocidade, 2)} m/s, barreira curta) só a distância e para. Antes de sair dali, afasta o mesmo tanto.</p>` : ""}`;
            }
            case "CARREGAR":
                return `${txt("carrinho", e.carrinho || "", "Tag do carrinho (opcional)", 'maxlength="10" placeholder="qualquer carrinho" spellcheck="false"')}
                    <p class="mt-nota largo">Ao subir a mesa, o Atta lê a tag do carrinho. Sem tag: falha “não pegou o carrinho”. Com a tag escolhida e outra lida: “carrinho errado”.</p>`;
            case "DESCARREGAR": return `<p class="mt-nota largo">Baixa a mesa (E), abre a garra (G), empurra pela esteira (R) ou desengata (T).</p>`;
            case "AGUARDAR": case "AGUARDAR_CONFIRMACAO": case "ESPERAR_SINAL": {
                const sinais = canais().filter(c => c.tipo === "sinal");
                const por = e.tipo === "AGUARDAR" ? "tempo" : e.tipo === "AGUARDAR_CONFIRMACAO" ? "confirmacao" : "sinal";
                const opcoes = [["tempo", "Um tempo fixo"], ["confirmacao", "Confirmação (tablet do posto ou START MISSÃO)"], ["sinal", sinais.length ? "Um sinal do Eciton I/O (botão, sensor)" : "Um sinal do Eciton I/O (nenhum cadastrado)"]];
                let resto = "";
                if (por === "tempo") resto = num("tempo", e.tempo || "", "Quanto tempo (s)", 'min="1" max="3600" step="1"');
                if (por === "confirmacao") resto = txt("mensagem", e.mensagem || "", "O que aparece no tablet", 'maxlength="60" placeholder="Ex.: Carrinho trocado?"') + limite("Tempo máximo (s)");
                if (por === "sinal") resto = (sinais.length ? `<label class="mt-campo"><span>Sinal</span><select data-f="sinal" ${dis}><option value="">Escolha</option>${sinais.map(c => `<option value="${esc(c.id)}" ${c.id === e.sinal ? "selected" : ""}>${esc(c.nome || c.id)} · ${esc(c.dispositivo)}</option>`).join("")}</select></label>`
                    : `<p class="mt-nota largo">Cadastre os sinais em Planta › Eciton I/O (sinais e saídas do módulo).</p>`) + limite("Tempo máximo (s)");
                return sel("por", opcoes, por, "Esperar por") + resto;
            }
            case "ACIONAR": {
                const saidas = canais().filter(c => c.tipo === "saida");
                return (saidas.length ? `<label class="mt-campo"><span>Saída</span><select data-f="saida" ${dis}><option value="">Escolha</option>${saidas.map(c => `<option value="${esc(c.id)}" ${c.id === e.saida ? "selected" : ""}>${esc(c.nome || c.id)} · ${esc(c.dispositivo)}</option>`).join("")}</select></label>`
                    : `<p class="mt-nota largo">Cadastre as saídas em Planta › Eciton I/O.</p>`) + num("max", e.max || 30, "Erro se não responder em (s)", 'min="5" max="600" step="5"');
            }
            case "AVISAR":
                return `${txt("mensagem", e.mensagem || "", "Mensagem no tablet do posto", 'maxlength="60" placeholder="Ex.: Atta chegou com o carrinho de rota"')}
                    <p class="mt-nota largo">Aparece em tela cheia, com som, no tablet do posto que pediu. O Atta não espera.</p>`;
        }
        return "";
    }

    // Lê um campo do formulário da etapa
    function aplicarCampo(i, campo, valor) {
        const e = missaoEmEdicao.etapas[i];
        if (!e) return false;
        if (campo === "por") {
            // troca o jeito de esperar sem perder o que já foi escrito (a mensagem, o tempo, o sinal)
            const novo = { tipo: valor === "tempo" ? "AGUARDAR" : valor === "confirmacao" ? "AGUARDAR_CONFIRMACAO" : "ESPERAR_SINAL" };
            ["mensagem", "tempo", "sinal", "max", "estouro"].forEach(k => { if (e[k] !== undefined && e[k] !== "") novo[k] = e[k]; });
            if (valor === "tempo") { novo.tempo = novo.tempo || 30; delete novo.max; delete novo.estouro; }
            if (valor === "confirmacao" && !novo.mensagem) novo.mensagem = "Confirmar";
            if (valor === "sinal") novo.sinal = novo.sinal || "";
            if (novo.max && !novo.estouro) novo.estouro = "alertar";
            missaoEmEdicao.etapas[i] = novo;
            return true;
        }
        if (["tempo", "max", "encostoMm"].includes(campo)) {
            const n = Math.round(Number(valor));
            if (campo === "max" && !(n > 0)) { delete e.max; delete e.estouro; return true; }
            if (!(n > 0)) return false;
            e[campo] = campo === "encostoMm" ? Math.max(Planta.ENCOSTO.minimo, Math.min(Planta.ENCOSTO.maximo, n)) : Math.min(3600, n);
            if (campo === "max" && e.tipo !== "ACIONAR" && !e.estouro) e.estouro = "alertar";
            return true;
        }
        if (campo === "chegada") {
            if (valor) { e.chegada = valor; e.encostoMm = e.encostoMm || Planta.ENCOSTO.padrao; } else { delete e.chegada; delete e.encostoMm; }
            return true;
        }
        if (campo === "carrinho") {
            const v = Planta.normalizarRfid ? Planta.normalizarRfid(valor) : String(valor).trim().toUpperCase();
            if (v) e.carrinho = String(v).slice(0, 10); else delete e.carrinho;
            return true;
        }
        if (campo === "mensagem") { const v = String(valor).trim().slice(0, 60); if (v) e.mensagem = v; else delete e.mensagem; return true; }
        e[campo] = valor;
        return true;
    }

    /* ---------------- etapas: pôr, tirar, mover ---------------- */

    function novaEtapa(tipo) {
        if (tipo === "ESPERAR") return { tipo: "AGUARDAR_CONFIRMACAO", mensagem: "Confirmar" };
        if (tipo === "ACIONAR") return { tipo: "ACIONAR", saida: canais().find(c => c.tipo === "saida")?.id || "", max: 30 };
        if (tipo === "AVISAR") return { tipo: "AVISAR", mensagem: "Atta chegou" };
        if (tipo === "IR_PARA") return { tipo: "IR_PARA", destino: "" };
        return { tipo };
    }
    function adicionar(tipo, extra = {}) {
        if (!missaoEmEdicao || !podeEditar()) return;
        const e = Object.assign(novaEtapa(tipo), extra);
        const onde = aberta != null && aberta < missaoEmEdicao.etapas.length - 1 ? aberta + 1 : missaoEmEdicao.etapas.length;
        missaoEmEdicao.etapas.splice(onde, 0, e);
        aberta = ["CARREGAR", "DESCARREGAR"].includes(tipo) && !extra.abrir ? null : onde;
        alterou();
        setTimeout(() => document.querySelector(`#listaEtapasMissao [data-i="${onde}"]`)?.scrollIntoView({ block: "nearest" }), 20);
    }
    // Um campo que perde o foco no clique (change) redesenharia a lista no meio do clique e
    // o clique se perderia: com o botão apertado, o redesenho espera ele soltar.
    let apertado = false, pendente = false;
    document.addEventListener("pointerdown", () => { apertado = true; }, true);
    document.addEventListener("pointerup", () => { apertado = false; if (pendente) { pendente = false; setTimeout(() => { if (missaoEmEdicao) redesenhar(); }, 0); } }, true);
    function redesenhar() {
        renderizarEstado();
        renderizarEtapas();
        renderizarTempo();
        renderizarMapa(false);
        renderizarLista();
    }
    function alterou() {
        cache.delete(missaoEmEdicao.id);
        analise = analiseDe(missaoEmEdicao);
        if (apertado) { pendente = true; renderizarEstado(); return; }
        redesenhar();
    }

    /* ========================================================
       MAPA
       ======================================================== */

    function el(nome, attrs, pai) {
        const e = document.createElementNS("http://www.w3.org/2000/svg", nome);
        Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
        if (pai) pai.appendChild(e);
        return e;
    }
    const COR_PONTO = { lenta: "--amber", faixa: "--amber", empilhadeira: "--red", porta: "--cyan", cruzamento: "--amber", elevador: "--purple" };
    const LETRA_PONTO = { lenta: "lenta", faixa: "faixa", empilhadeira: "empil.", porta: "porta", cruzamento: "", elevador: "elev." };

    function sobreposicao(m, g, { Y, px, tema }) {
        const a = analise;
        if (!a || !missaoEmEdicao) return;
        const p = m.planta;
        const doAmb = (x, y) => true;
        const cor = v => tema.css(v) || tema.accent;
        // etapa acesa: o pedaço da rota dela, grosso
        if (hover != null && a.trechosPorPasso[hover]) {
            const pts = [];
            a.trechosPorPasso[hover].forEach(tr => pontosDoTrecho(p, tr, null).forEach((q, k) => { if (k || !pts.length) pts.push(q); }));
            if (pts.length > 1) el("path", { d: pts.map((q, k) => `${k ? "L" : "M"}${q.x},${Y(q.y)}`).join(""), fill: "none", stroke: cor("--amber"), "stroke-width": 9,
                "stroke-opacity": 0.85, "stroke-linejoin": "round", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, g);
        }
        // pontos de atenção
        a.pontos.forEach(q => {
            if (!doAmb(q.x, q.y)) return;
            const ac = hover != null && q.passo === hover;
            const grupo = el("g", { transform: `translate(${q.x},${Y(q.y)})`, class: "mt-mapa-ponto", "data-passo": q.passo }, g);
            const c = cor(COR_PONTO[q.tipo] || "--amber");
            el("title", {}, grupo).textContent = q.nome + (q.v ? ` · ${ui.numero(q.v, 2)} m/s` : "");
            if (q.tipo === "cruzamento") {
                const r = px(ac ? 7 : 5.5);
                el("rect", { x: -r, y: -r, width: 2 * r, height: 2 * r, transform: "rotate(45)", fill: c, stroke: tema.card, "stroke-width": 1.5, "vector-effect": "non-scaling-stroke" }, grupo);
                return;
            }
            const txt = LETRA_PONTO[q.tipo] || q.tipo;
            const w = px(10 + txt.length * 6.2), h = px(16);
            el("rect", { x: -w / 2, y: -h - px(4), width: w, height: h, rx: h / 2, fill: c, stroke: tema.card, "stroke-width": ac ? 2.5 : 1.5, "vector-effect": "non-scaling-stroke" }, grupo);
            const t = el("text", { x: 0, y: -px(8.5), "text-anchor": "middle", "font-size": px(10), "font-weight": 600, fill: "#fff", "font-family": "IBM Plex Sans, sans-serif" }, grupo);
            t.textContent = txt;
            el("circle", { r: px(2.5), fill: c }, grupo);
        });
        // paradas numeradas
        let n = 0;
        const usados = new Map();
        (missaoEmEdicao.etapas || []).forEach((e, i) => {
            if (e.tipo !== "IR_PARA") return;
            n++;
            const q = a.paradas[i];
            if (!q) return;
            const k = Math.round(q.x * 10) + "," + Math.round(q.y * 10);
            const desl = usados.get(k) || 0;
            usados.set(k, desl + 1);
            const ac = hover === i;
            const r = px(ac ? 13 : 11);
            const grupo = el("g", { transform: `translate(${q.x + px(16) + desl * px(22)},${Y(q.y) - px(16)})`, class: "mt-mapa-parada", "data-passo": i, style: "cursor:pointer" }, g);
            el("circle", { r: r + px(2), fill: tema.card }, grupo);
            el("circle", { r, fill: ac ? cor("--amber") : tema.accent }, grupo);
            const t = el("text", { x: 0, y: px(4), "text-anchor": "middle", "font-size": px(12), "font-weight": 700, fill: "#fff", "font-family": "IBM Plex Mono, monospace" }, grupo);
            t.textContent = n;
            el("title", {}, grupo).textContent = `${n}. ${tituloEtapa(e)}`;
        });
    }

    function criarMapa() {
        const host = $("missaoPreviaMapa");
        if (!host || mapa) return;
        mapa = MapaSVG.criar(host, { grade: false, rotulos: true, mostrarTags: false, rastro: false, tresD: false });
        mapa.sobreposicao = sobreposicao;
        mapa.svg.addEventListener("click", ev => {
            if (mapa.ultimoArrasteMoveu) return;
            const parada = ev.target.closest(".mt-mapa-parada, .mt-mapa-ponto");
            if (parada) { abrirEtapa(Number(parada.dataset.passo)); return; }
            const noEl = ev.target.closest('[data-tipo="no"]');
            if (!noEl || !missaoEmEdicao || !podeEditar()) return;
            const p = planta();
            const no = Planta.noPorId(p, noEl.dataset.id);
            if (!no) return;
            let destino = null;
            if (no.tipo === "ESTACAO") destino = Planta.estacaoDoNo(p, no)?.id || no.id;
            else if (no.tipo === "ESPERA") destino = no.id;
            if (!destino) { ui.aviso("Clique numa estação ou num ponto de espera.", "info"); return; }
            // a etapa aberta é um Ir para sem destino: preenche ela
            const e = aberta != null ? missaoEmEdicao.etapas[aberta] : null;
            if (e && e.tipo === "IR_PARA" && !e.destino) { e.destino = destino; alterou(); return; }
            adicionar("IR_PARA", { destino });
        });
        mapa.svg.addEventListener("mousemove", ev => {
            const q = ev.target.closest(".mt-mapa-parada, .mt-mapa-ponto");
            acender(q ? Number(q.dataset.passo) : null, true);
        });
        mapa.svg.addEventListener("mouseleave", () => acender(null, true));
    }

    function renderizarMapa(ajustar) {
        criarMapa();
        if (!mapa) return;
        const p = planta();
        if (mapa.planta !== p) { mapa.ajustado = false; mapa.definirPlanta(p); }
        const a = analise;
        const trechos = [];
        (a?.compilada?.etapas || []).forEach(e => { if (e.tipo === "MOVIMENTO" && !e.encosto) trechos.push(...e.trechos); });
        mapa.rota = trechos.length ? { trechos, atual: null } : null;
        mapa.destinos = new Set(Object.values(a?.paradas || {}).map(q => q.no));
        if (!sim) mapa.agvs = [];
        if (ajustar && !mapa.usuarioMexeu) enquadrar(); else mapa.desenhar();
        const info = $("missaoPreviaOrigem");
        if (info) info.textContent = !p.nos.length ? "Sem planta publicada" : podeEditar() ? "Clique numa estação para mandar o Atta até ela" : "";
    }

    // o mapa mostra a região da missão (rota e paradas), com folga
    function enquadrar() {
        const a = analise, p = planta();
        const pts = [];
        Object.values(a?.trechosPorPasso || {}).forEach(l => l.forEach(tr => pontosDoTrecho(p, tr, null).forEach(q => pts.push(q))));
        Object.values(a?.paradas || {}).forEach(q => pts.push(q));
        if (pts.length < 2) { mapa.ajustar(); return; }
        const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
        const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
        const r = mapa.svg.getBoundingClientRect();
        const prop = r.width > 0 && r.height > 0 ? r.height / r.width : 0.6;
        const largura = Math.max(w * 1.25 + 4, (h * 1.25 + 4) / prop);
        const d = p.dimensoes || {};
        if (d.largura && largura >= d.largura * 0.85) { mapa.ajustar(); return; }
        mapa.focar((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, largura * Math.min(1, prop));
        mapa.usuarioMexeu = false;
    }

    // acende uma etapa (lista, mapa e faixa do tempo juntos)
    function acender(i, doMapa) {
        if (hover === i) return;
        hover = i;
        document.querySelectorAll("#listaEtapasMissao .mt-etapa").forEach(li => li.classList.toggle("acesa", Number(li.dataset.i) === i));
        document.querySelectorAll("#mtTempo [data-passo]").forEach(b => b.classList.toggle("acesa", Number(b.dataset.passo) === i));
        if (mapa) mapa.desenhar();
        if (doMapa && i != null) document.querySelector(`#listaEtapasMissao [data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
    }
    function abrirEtapa(i) {
        aberta = aberta === i ? null : i;
        renderizarEtapas();
        document.querySelector(`#listaEtapasMissao [data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
    }

    /* ========================================================
       FAIXA DO TEMPO e "VER O ATTA FAZER"
       ======================================================== */

    function renderizarTempo() {
        const caixa = $("mtTempo");
        if (!caixa || !missaoEmEdicao) return;
        const a = analise;
        const etapas = missaoEmEdicao.etapas;
        if (!etapas.length || !a.ok || !a.total) {
            ui.trocarHtml(caixa, `<div class="mt-tempo-resumo suave">${!etapas.length ? "A faixa do tempo aparece quando a missão tiver etapas." : !a.ok ? "Corrija a etapa com problema para ver o tempo." : "Sem movimento."}</div>`);
            ["previaDistancia", "previaTempo", "previaManobras"].forEach(id => { const x = $(id); if (x) x.textContent = "--"; });
            return;
        }
        // blocos por etapa da missão (juntando as partes de uma mesma etapa)
        const blocos = [];
        a.fases.forEach(f => {
            const ult = blocos[blocos.length - 1];
            if (ult && ult.passo === f.passo) { ult.s += f.s; ult.variavel = ult.variavel || f.variavel; return; }
            blocos.push({ passo: f.passo, s: f.s, tipo: f.tipo, variavel: f.variavel });
        });
        const marcas = [0, 0.25, 0.5, 0.75, 1].map(k => `<span style="left:${k * 100}%">${k ? tempoTexto(a.total * k) : "0"}</span>`).join("");
        ui.trocarHtml(caixa, `
            <div class="mt-tempo-resumo">
                <span><b>~${tempoTexto(a.total)}</b> por viagem</span>
                <span id="previaDistancia" class="mono">${ui.numero(a.distancia, 1)} m</span>
                <span><b id="previaManobras" class="mono">${a.manobras}</b> manobra${a.manobras === 1 ? "" : "s"}</span>
                ${a.variaveis ? `<span class="ambar">${a.variaveis} espera${a.variaveis === 1 ? "" : "s"} que varia${a.variaveis === 1 ? "" : "m"} (conta ~15 s ou o máximo)</span>` : ""}
                <span id="previaTempo" hidden>${tempoTexto(a.total)}</span>
                <button type="button" class="btn btn-mini mt-ver" data-mt="ver">${sim ? "Parar" : "Ver o Atta fazer"}</button>
                <select id="mtVelocidade" class="mt-vel" aria-label="Velocidade da simulação">${[4, 10, 30].map(v => `<option value="${v}" ${(sim?.vel || 10) === v ? "selected" : ""}>×${v}</option>`).join("")}</select>
            </div>
            <div class="mt-tempo-faixa" role="img" aria-label="Tempo de cada etapa">
                ${blocos.map(b => `<i class="mt-bloco cor-${CORES_FASE[b.tipo] || "esperar"} ${b.variavel ? "varia" : ""} ${hover === b.passo ? "acesa" : ""}" style="flex-grow:${Math.max(b.s, a.total * 0.012)}" data-passo="${b.passo}" title="${esc(`${b.passo + 1}. ${tituloEtapa(etapas[b.passo] || {})} · ~${tempoTexto(b.s)}${b.variavel ? " (varia)" : ""}`)}"></i>`).join("")}
                <span class="mt-cursor" id="mtCursor" hidden></span>
            </div>
            <div class="mt-tempo-escala">${marcas}</div>`);
    }

    function posicaoNoTempo(a, t) {
        let f = a.fases[a.fases.length - 1];
        for (const x of a.fases) { if (t < x.inicio + x.s) { f = x; break; } }
        if (!f) return null;
        const k = f.s > 0 ? Math.min(1, Math.max(0, (t - f.inicio) / f.s)) : 1;
        if (!f.caminho.length) {
            // parado: fica onde a fase anterior acabou
            const i = a.fases.indexOf(f);
            for (let j = i - 1; j >= 0; j--) {
                const c = a.fases[j].caminho;
                if (c.length) { const u = c[c.length - 1]; const q = u.pts[u.pts.length - 1]; return { x: q.x, y: q.y, o: u.frente, passo: f.passo }; }
            }
            const q = a.partida?.ponto ? Planta.noPorId(planta(), a.partida.ponto) : null;
            return q ? { x: q.x, y: q.y, o: a.partida.orientacao || 0, passo: f.passo } : null;
        }
        // anda pelo caminho, proporcional à distância
        const pedacos = [];
        let total = 0;
        f.caminho.forEach(c => { for (let i = 1; i < c.pts.length; i++) { const L = Math.hypot(c.pts[i].x - c.pts[i - 1].x, c.pts[i].y - c.pts[i - 1].y); pedacos.push({ a: c.pts[i - 1], b: c.pts[i], L, frente: c.frente }); total += L; } });
        if (!pedacos.length || !total) { const q = f.caminho[0].pts[0]; return { x: q.x, y: q.y, o: f.caminho[0].frente, passo: f.passo }; }
        let d = k * total;
        for (const pc of pedacos) {
            if (d <= pc.L || pc === pedacos[pedacos.length - 1]) {
                const u = pc.L ? Math.min(1, d / pc.L) : 1;
                return { x: pc.a.x + (pc.b.x - pc.a.x) * u, y: pc.a.y + (pc.b.y - pc.a.y) * u, o: pc.frente, passo: f.passo };
            }
            d -= pc.L;
        }
        return null;
    }

    function verAttaFazer() {
        if (sim) { pararSimulacao(); renderizarTempo(); return; }
        if (!analise || !analise.ok || !analise.total) return;
        sim = { t: 0, vel: Number($("mtVelocidade")?.value) || 10, ultimo: performance.now(), raf: 0, quadro: 0 };
        renderizarTempo();
        const passo = agora => {
            if (!sim) return;
            if (!document.getElementById("missoes")?.classList.contains("ativa")) { pararSimulacao(); return; }
            const dt = Math.min(0.1, (agora - sim.ultimo) / 1000);
            sim.ultimo = agora;
            sim.t += dt * sim.vel;
            const a = analise;
            if (sim.t > a.total + 1.5 * sim.vel) { pararSimulacao(); renderizarTempo(); return; }
            const q = posicaoNoTempo(a, Math.min(sim.t, a.total));
            if (q && agora - sim.quadro > 33) {
                sim.quadro = agora;
                mapa.agvs = [{ id: "simulado", x: q.x, y: q.y, orientacao: q.o, estado: "EM_MISSAO", rotulo: "Atta", destaque: true, modulo: "E" }];
                const cur = $("mtCursor");
                if (cur) { cur.hidden = false; cur.style.left = `${Math.min(100, sim.t / a.total * 100)}%`; }
                if (q.passo !== hover) acender(q.passo, false); else mapa.desenhar();
                document.querySelectorAll("#listaEtapasMissao .mt-etapa").forEach(li => li.classList.toggle("agora", Number(li.dataset.i) === q.passo));
            }
            sim.raf = requestAnimationFrame(passo);
        };
        sim.raf = requestAnimationFrame(passo);
    }
    function pararSimulacao() {
        if (!sim) return;
        cancelAnimationFrame(sim.raf);
        sim = null;
        if (mapa) { mapa.agvs = []; mapa.desenhar(); }
        document.querySelectorAll("#listaEtapasMissao .mt-etapa.agora").forEach(li => li.classList.remove("agora"));
        hover = null;
    }

    /* ========================================================
       ABRIR, SALVAR, DESCARTAR...
       ======================================================== */

    async function podeTrocar() {
        if (!missaoAlteradaTela()) return true;
        return ui.confirmar({ titulo: "Descartar alterações?", texto: `A missão ${missaoEmEdicao.id} tem alterações que ainda não foram salvas.`, confirmar: "Descartar", perigo: true });
    }

    async function editar(id) {
        const m = missoes.find(x => x.id === id);
        if (!m) return;
        if (missaoEmEdicao && missaoEmEdicao.id !== id && !(await podeTrocar())) return;
        pararSimulacao();
        missaoEmEdicao = JSON.parse(JSON.stringify(m));
        aberta = null; hover = null;
        if (mapa) mapa.usuarioMexeu = false;
        renderizarLista();
        renderizarEditor();
        document.body.classList.remove("mt-gaveta-aberta");
    }

    function abrirTela() {
        renderizarLista();
        if (missaoEmEdicao) renderizarEditor();
        else if (missoes.length) editar(missoes[0].id);
        else mostrarEditor(false);
        if (mapa) setTimeout(() => { if (!mapa.usuarioMexeu) enquadrar(); }, 60);
    }

    function salvar() {
        if (window.Nuvem && !Nuvem.exigir("operar", "salvar missões")) return;
        if (typeof Licenca !== "undefined" && !Licenca.exigir("missoes")) return;
        if (!missaoEmEdicao) return;
        const nome = ($("nomeMissao")?.value || "").trim();
        if (!nome) { ui.aviso("Dê um nome para a missão.", "aviso"); $("nomeMissao")?.focus(); return; }
        if (!missaoEmEdicao.etapas.length) { ui.aviso("Adicione pelo menos uma etapa.", "aviso"); return; }
        const semDestino = missaoEmEdicao.etapas.findIndex(e => e.tipo === "IR_PARA" && !e.destino);
        if (semDestino >= 0) { ui.aviso(`Etapa ${semDestino + 1}: escolha o destino (ou clique numa estação no mapa).`, "aviso"); abrirEtapa(semDestino); return; }
        const semCanal = missaoEmEdicao.etapas.findIndex(e => (e.tipo === "ESPERAR_SINAL" && !e.sinal) || (e.tipo === "ACIONAR" && !e.saida));
        if (semCanal >= 0) { ui.aviso(`Etapa ${semCanal + 1}: escolha ${missaoEmEdicao.etapas[semCanal].tipo === "ACIONAR" ? "a saída" : "o sinal"} do Eciton I/O.`, "aviso"); abrirEtapa(semCanal); return; }
        missaoEmEdicao.nome = nome;
        const g = ($("grupoMissao")?.value || "").trim().slice(0, 40);
        if (g) missaoEmEdicao.grupo = g; else delete missaoEmEdicao.grupo;
        const copia = JSON.parse(JSON.stringify(missaoEmEdicao));
        const i = missoes.findIndex(m => m.id === copia.id);
        if (i >= 0) missoes[i] = copia; else missoes.push(copia);
        salvarMissoesNoNavegador();
        renderizarLista();
        renderizarEstado();
        if (typeof renderizarControleFilaAGV === "function") renderizarControleFilaAGV();
        ui.aviso(`Missão ${copia.id} salva.`, "sucesso");
    }

    async function descartar() {
        if (!missaoEmEdicao) return;
        if (missaoAlteradaTela() && !(await ui.confirmar({ titulo: "Descartar alterações?", texto: "As mudanças feitas nesta missão serão perdidas.", confirmar: "Descartar", perigo: true }))) return;
        const salva = missoes.find(m => m.id === missaoEmEdicao.id);
        missaoEmEdicao = null;
        if (salva) editar(salva.id);
        else if (missoes.length) editar(missoes[0].id);
        else { renderizarLista(); mostrarEditor(false); }
    }

    async function duplicar() {
        if (!missaoEmEdicao) return;
        const m = missoes.find(x => x.id === missaoEmEdicao.id);
        if (!m) return;
        if (window.Nuvem && !Nuvem.exigir("operar", "criar missões")) return;
        if (!(await podeTrocar())) return;
        const copia = JSON.parse(JSON.stringify(m));
        copia.id = gerarIdMissao();
        copia.nome = `${copia.nome} (cópia)`;
        missoes.push(copia);
        salvarMissoesNoNavegador();
        missaoEmEdicao = null;
        editar(copia.id);
        ui.aviso(`Missão copiada como ${copia.id}.`, "sucesso");
    }

    async function excluir() {
        if (!missaoEmEdicao) return;
        if (typeof Licenca !== "undefined" && !Licenca.exigir("missoes")) return;
        const id = missaoEmEdicao.id;
        const m = missoes.find(x => x.id === id);
        if (!m) return;
        if (window.Nuvem && !Nuvem.exigir("operar", "excluir missões")) return;
        const usos = usoDaMissao(id);
        const postos = postosQueUsam(id);
        const ok = await ui.confirmar({
            titulo: `Excluir ${id}?`,
            texto: `“${m.nome}” será apagada${window.Nuvem?.emNuvem() ? " para todos da empresa" : " deste navegador"}.${usos.length ? `\n\nAtenção: ${usos.join(", ")}.` : ""}${postos.length ? `\n\nÉ botão de ${postos.map(p => p.nome || p.id).join(", ")}: o botão fica sem missão.` : ""}`,
            confirmar: "Excluir", perigo: true
        });
        if (!ok) return;
        missoes.splice(missoes.findIndex(x => x.id === id), 1);
        salvarMissoesNoNavegador();
        missaoEmEdicao = null;
        if (missoes.length) editar(missoes[0].id); else { renderizarLista(); mostrarEditor(false); }
        if (typeof renderizarControleFilaAGV === "function") renderizarControleFilaAGV();
    }

    // Escolhe um AGV e carrega a missão nele (ou põe na fila se ele estiver ocupado)
    async function enviarParaAGV() {
        if (!missaoEmEdicao) return;
        if (missaoAlteradaTela()) { ui.aviso("Salve a missão antes de enviar.", "aviso"); return; }
        const id = missaoEmEdicao.id;
        const lista = Object.values(agvs);
        if (!lista.length) { ui.aviso("Nenhum AGV cadastrado.", "aviso"); return; }
        const escolhido = await new Promise(resolver => {
            const fundo = document.createElement("div");
            fundo.className = "modal-overlay ativo";
            const motivos = lista.map(agv => porQueMissaoNaoServe(agv, obterMissaoPorId(id) || missaoEmEdicao));
            const primeiro = motivos.findIndex(m => !m);
            fundo.innerHTML = `
                <div class="modal" role="dialog" aria-modal="true" aria-labelledby="enviarMissaoTitulo">
                    <div class="modal-cabecalho"><div><h2 id="enviarMissaoTitulo">Enviar ${esc(id)} para…</h2><p>Se o Atta estiver ocupado, a missão vai para a fila dele.</p></div></div>
                    <div class="modal-corpo"><fieldset class="opcoes-radio">${lista.map((agv, i) => {
                        const cat = categoriaEstadoAGV(agv), nao = motivos[i];
                        return `<label class="opcao-radio ${nao ? "nao-serve" : ""}"><input type="radio" name="agvDestino" value="${esc(agv.id)}" ${i === primeiro ? "checked" : ""} ${nao ? "disabled" : ""}>
                            <span><strong>AGV ${esc(agv.id)} · ${esc(agv.nome)}${typeof Modelos !== "undefined" && agv.modelo ? ` <em class="suave">${esc(Modelos.nome(agv.modelo))}</em>` : ""}</strong><small>${nao ? `Não serve: ${esc(nao)}` : cat.texto + (agv.online ? " · " + esc(descreverPosicaoAGV(agv)) : "")}</small></span></label>`;
                    }).join("")}</fieldset></div>
                    <div class="modal-acoes"><button type="button" class="btn" data-r="0">Voltar</button><button type="button" class="btn btn-primario" data-r="1">Enviar</button></div>
                </div>`;
            const fechar = v => { fundo.remove(); resolver(v); };
            fundo.addEventListener("click", e => {
                if (e.target === fundo) fechar(null);
                const b = e.target.closest("[data-r]");
                if (b) fechar(b.dataset.r === "1" ? fundo.querySelector('input[name="agvDestino"]:checked')?.value : null);
            });
            document.body.appendChild(fundo);
        });
        if (!escolhido) return;
        const agv = agvs[escolhido];
        if (podeCarregarMissao(agv) && agv.estadoMissao !== "CARREGADA") {
            if (iniciarMissaoPorId(agv.id, id)) ui.aviso(`Missão ${id} enviada ao AGV ${agv.id}. Aperte START MISSÃO no AGV para começar.`, "sucesso");
        } else if (adicionarNaFilaDoAGV(agv.id, id)) ui.aviso(`AGV ${agv.id} ocupado: ${id} vai para a fila dele e parte sozinha quando chegar a vez.`, "info");
        renderizarLista();
    }

    /* ========================================================
       NOVA MISSÃO: MODELOS
       ======================================================== */

    const DESENHO_MODELO = {
        transferencia: `<svg viewBox="0 0 160 70" aria-hidden="true"><path d="M8 58h144" class="m-chao"/><rect x="10" y="38" width="30" height="12" rx="3" class="m-atta"/><rect x="42" y="30" width="34" height="20" rx="3" class="m-carro"/><path d="M78 40h10" class="m-seta"/><rect x="92" y="26" width="26" height="24" rx="3" class="m-posto"/><rect x="122" y="26" width="26" height="24" rx="3" class="m-posto"/><path d="M98 20h14M128 20h14" class="m-caixa"/></svg>`,
        troca: `<svg viewBox="0 0 160 70" aria-hidden="true"><path d="M8 58h144" class="m-chao"/><rect x="14" y="26" width="34" height="24" rx="3" class="m-carro"/><text x="31" y="42" class="m-num">1</text><rect x="58" y="26" width="34" height="24" rx="3" class="m-carro vazio"/><text x="75" y="42" class="m-num">2</text><path d="M100 38c14-16 28-16 42 0" class="m-seta"/><rect x="112" y="40" width="30" height="10" rx="3" class="m-atta"/></svg>`,
        branco: `<svg viewBox="0 0 160 70" aria-hidden="true"><path d="M8 58h144" class="m-chao"/><circle cx="34" cy="34" r="9" class="m-ponto"/><path d="M44 34h30" class="m-tracejado"/><circle cx="84" cy="34" r="9" class="m-ponto"/><path d="M94 34h30" class="m-tracejado"/><path d="M134 26v16M126 34h16" class="m-mais"/></svg>`
    };

    async function escolherModelo() {
        if (window.Nuvem && !Nuvem.exigir("operar", "criar missões")) return;
        if (!(await podeTrocar())) return;
        const tipo = await new Promise(resolver => {
            const fundo = document.createElement("div");
            fundo.className = "modal-overlay ativo";
            fundo.innerHTML = `<div class="modal mt-modelos" role="dialog" aria-modal="true" aria-labelledby="mtModTit">
                <div class="modal-cabecalho"><div><h2 id="mtModTit">Nova missão</h2><p>Comece por um modelo. Depois dá para mudar tudo no mapa.</p></div></div>
                <div class="modal-corpo mt-modelos-grade">
                    <button type="button" class="mt-modelo" data-modelo="transferencia">${DESENHO_MODELO.transferencia}<b>Transferência</b><small>O carrinho de rota sai do supermercado, encosta em cada posto e passa as caixas. Uma missão.</small></button>
                    <button type="button" class="mt-modelo" data-modelo="troca">${DESENHO_MODELO.troca}<b>Troca</b><small>Dois carrinhos por posto: o Atta leva o vazio e traz o cheio. Cria as 4 missões, o posto e os botões do supermercado.</small></button>
                    <button type="button" class="mt-modelo" data-modelo="branco">${DESENHO_MODELO.branco}<b>Em branco</b><small>Monte etapa por etapa, clicando nas estações do mapa.</small></button>
                </div>
                <div class="modal-acoes"><button type="button" class="btn" data-modelo="">Voltar</button></div></div>`;
            const fechar = v => { fundo.remove(); resolver(v); };
            fundo.addEventListener("click", e => { if (e.target === fundo) fechar(null); const b = e.target.closest("[data-modelo]"); if (b) fechar(b.dataset.modelo || null); });
            document.addEventListener("keydown", function tecla(e) { if (e.key === "Escape") { document.removeEventListener("keydown", tecla, true); if (fundo.isConnected) fechar(null); } }, true);
            document.body.appendChild(fundo);
            fundo.querySelector(".mt-modelo")?.focus();
        });
        if (tipo === "branco") return novaEmBranco();
        if (tipo === "transferencia") return novaTransferencia();
        if (tipo === "troca") return novaTroca();
    }

    function novaEmBranco() {
        missaoEmEdicao = { id: gerarIdMissao(), nome: "", etapas: [] };
        aberta = null; hover = null;
        renderizarLista();
        renderizarEditor();
        setTimeout(() => $("nomeMissao")?.focus(), 30);
    }

    const opcoesEstacoes = (vazio) => [["", vazio]].concat(destinosMissao().filter(d => d.tipo === "ESTACAO").map(d => [d.id, d.nome ? `${d.nome} (${d.id})` : d.id]));

    async function novaTransferencia() {
        const est = opcoesEstacoes("—");
        if (est.length < 3) { ui.aviso("Publique uma planta com pelo menos duas estações (o supermercado e um posto).", "aviso"); return; }
        const sinais = canais().filter(c => c.tipo === "sinal");
        const v = await ui.formulario({
            titulo: "Transferência",
            texto: "O Atta sai do supermercado com o carrinho de rota, para em cada posto encostando no carrinho do posto, espera a transferência das caixas e volta.",
            confirmar: "Criar a missão",
            campos: [
                { nome: "nome", rotulo: "Nome", valor: "Abastecer a linha", obrigatorio: true, max: 60, largo: true },
                { nome: "sup", rotulo: "Supermercado (sai e volta)", opcoes: est, valor: est[1][0] },
                { nome: "chegada", rotulo: "Em cada posto", opcoes: [["encostar", "Encosta de frente"], ["encostar_re", "Encosta de ré"], ["", "Para na tag"]], valor: "encostar" },
                { nome: "p1", rotulo: "1º posto", opcoes: est, valor: est[2]?.[0] || "" },
                { nome: "p2", rotulo: "2º posto", opcoes: est, valor: "" },
                { nome: "p3", rotulo: "3º posto", opcoes: est, valor: "" },
                { nome: "p4", rotulo: "4º posto", opcoes: est, valor: "" },
                { nome: "espera", rotulo: "Como o Atta sabe que acabou a transferência", tipo: "radio", valor: "confirmacao", opcoes: [
                    ["confirmacao", "O operador confirma no tablet do posto", "ou aperta START MISSÃO no Atta"],
                    ["tempo", "Tempo fixo", "segue depois dos segundos abaixo"]].concat(sinais.length ? [["sinal", "Sinal do Eciton I/O", `o primeiro sinal: ${sinais[0].nome || sinais[0].id}`]] : []) },
                { nome: "segundos", rotulo: "Segundos (tempo fixo, ou o máximo da confirmação)", tipo: "number", valor: "60" },
                { nome: "encostoMm", rotulo: "Anda depois da tag (mm)", tipo: "number", valor: String(Planta.ENCOSTO.padrao) },
                { nome: "avisar", rotulo: "Avisar o posto quando o Atta chegar (tela cheia com som)", tipo: "checkbox", valor: true },
                { nome: "pegar", rotulo: "Pega o carrinho de rota no supermercado e deixa lá na volta", tipo: "checkbox", valor: true }
            ]
        });
        if (!v) return;
        const postos = [v.p1, v.p2, v.p3, v.p4].filter(Boolean);
        if (!v.sup || !postos.length) { ui.aviso("Escolha o supermercado e pelo menos um posto.", "aviso"); return; }
        const s = Math.max(1, Math.round(Number(v.segundos) || 60));
        const espera = () => v.espera === "tempo" ? { tipo: "AGUARDAR", tempo: s }
            : v.espera === "sinal" ? { tipo: "ESPERAR_SINAL", sinal: sinais[0].id, max: s * 3, estouro: "alertar" }
            : { tipo: "AGUARDAR_CONFIRMACAO", mensagem: "Transferência feita?", max: s, estouro: "alertar" };
        const etapas = [{ tipo: "IR_PARA", destino: v.sup }];
        if (v.pegar) etapas.push({ tipo: "CARREGAR" });
        postos.forEach(p => {
            const ir = { tipo: "IR_PARA", destino: p };
            if (v.chegada) { ir.chegada = v.chegada; ir.encostoMm = Math.max(Planta.ENCOSTO.minimo, Math.min(Planta.ENCOSTO.maximo, Math.round(Number(v.encostoMm) || Planta.ENCOSTO.padrao))); }
            etapas.push(ir);
            if (v.avisar) etapas.push({ tipo: "AVISAR", mensagem: "Atta chegou com o carrinho de rota" });
            etapas.push(espera());
        });
        etapas.push({ tipo: "IR_PARA", destino: v.sup });
        if (v.pegar) etapas.push({ tipo: "DESCARREGAR" });
        const m = { id: gerarIdMissao(), nome: v.nome.trim() || "Abastecer a linha", etapas, grupo: "Transferência", modelo: "transferencia" };
        if (etapas.length > Planta.LIMITES.etapasPorMissao) { ui.aviso(`Ficou com ${etapas.length} etapas (máximo ${Planta.LIMITES.etapasPorMissao}). Use menos postos por missão.`, "aviso"); return; }
        missaoEmEdicao = m;
        aberta = null;
        renderizarLista();
        renderizarEditor();
        ui.aviso("Missão montada. Confira no mapa e salve.", "info");
    }

    async function novaTroca() {
        const est = opcoesEstacoes("—");
        if (est.length < 4) { ui.aviso("Publique uma planta com o supermercado e as duas vagas dos carrinhos (três estações).", "aviso"); return; }
        const postos = typeof Despacho !== "undefined" ? Despacho.postos() : [];
        let n = 1;
        while (postos.some(p => p.id === "P" + n)) n++;
        const v = await ui.formulario({
            titulo: "Troca",
            texto: "Dois carrinhos por posto, cada um com a sua vaga e a sua tag. Quando o carrinho em uso acaba, o operador chama a troca: o Atta leva o vazio ao supermercado. Quando o supermercado termina de encher, aperta “pronto” e o Atta traz de volta à mesma vaga.",
            confirmar: "Criar",
            campos: [
                { nome: "id", rotulo: "ID do posto", valor: "P" + n, obrigatorio: true, max: 16 },
                { nome: "nome", rotulo: "Nome do posto", valor: "", obrigatorio: true, max: 60, placeholder: "Ex.: Montagem 2" },
                { nome: "sup", rotulo: "Supermercado", opcoes: est, valor: est[1][0], largo: true },
                { nome: "v1", rotulo: "Vaga do Carrinho 1", opcoes: est, valor: est[2][0] },
                { nome: "t1", rotulo: "Tag do Carrinho 1 (opcional)", valor: "", max: 10, placeholder: "ex.: 0C00A1B2C3" },
                { nome: "v2", rotulo: "Vaga do Carrinho 2", opcoes: est, valor: est[3][0] },
                { nome: "t2", rotulo: "Tag do Carrinho 2 (opcional)", valor: "", max: 10 },
                { nome: "botoesSup", rotulo: "Criar os botões “Carrinho N pronto” no posto do supermercado", tipo: "checkbox", valor: true }
            ]
        });
        if (!v) return;
        const id = v.id.trim();
        if (!/^[A-Za-z0-9_-]{1,16}$/.test(id)) { ui.aviso("ID do posto: até 16 letras, números, - ou _.", "aviso"); return; }
        if (!v.sup || !v.v1 || !v.v2) { ui.aviso("Escolha o supermercado e as duas vagas.", "aviso"); return; }
        if (v.v1 === v.v2) { ui.aviso("Cada carrinho tem a sua vaga: escolha duas estações diferentes.", "aviso"); return; }
        const tag = t => { const x = Planta.normalizarRfid ? Planta.normalizarRfid(t || "") : String(t || "").trim().toUpperCase(); return x ? String(x).slice(0, 10) : ""; };
        const nomePosto = v.nome.trim();
        const criadas = [];
        const carrinhos = [[1, v.v1, tag(v.t1)], [2, v.v2, tag(v.t2)]].map(([k, vaga, t]) => {
            const comTag = t ? { carrinho: t } : {};
            const levar = { id: gerarIdMissaoNovo(criadas), nome: `${id} · levar o Carrinho ${k} vazio`, grupo: `Troca · ${id}`, modelo: "troca",
                etapas: [{ tipo: "IR_PARA", destino: vaga }, Object.assign({ tipo: "CARREGAR" }, comTag), { tipo: "IR_PARA", destino: v.sup }, { tipo: "DESCARREGAR" }] };
            criadas.push(levar);
            const trazer = { id: gerarIdMissaoNovo(criadas), nome: `${id} · trazer o Carrinho ${k} cheio`, grupo: `Troca · ${id}`, modelo: "troca",
                etapas: [{ tipo: "IR_PARA", destino: v.sup }, Object.assign({ tipo: "CARREGAR" }, comTag), { tipo: "IR_PARA", destino: vaga }, { tipo: "DESCARREGAR" }] };
            criadas.push(trazer);
            return { id: "C" + k, nome: `Carrinho ${k}`, tag: t, vaga, missao: levar.id, devolver: trazer.id };
        });
        missoes.push(...criadas);
        salvarMissoesNoNavegador();
        // o posto (tipo troca) e os botões do supermercado
        const modelos = mid => (typeof Postos !== "undefined" && Postos.modelosCompativeis ? Postos.modelosCompativeis(mid).map(m => m.id) : []);
        const antigo = postos.find(p => p.id === id);
        const posto = Object.assign({ usuarios: [], permiteUrgente: false }, antigo || {}, {
            id, nome: nomePosto, ponto: v.v1, tipo: "troca", carrinhos,
            botoes: carrinhos.map(c => ({ rotulo: `Trocar o ${c.nome}`, missao: c.missao, modelos: modelos(c.missao), carrinho: c.id }))
        });
        let problemas = [];
        try { if (!(await Nuvem.salvarPosto(posto, antigo ? id : null))) problemas.push(`o posto ${id}`); }
        catch (e) { problemas.push(`o posto ${id} (${Nuvem.traduzirErro(e)})`); }
        if (v.botoesSup) {
            const novos = carrinhos.map(c => ({ rotulo: `${c.nome} do ${id} pronto`, missao: c.devolver, modelos: modelos(c.devolver), carga: `${c.nome} do ${nomePosto || id}` }));
            const atuais = typeof Despacho !== "undefined" ? Despacho.postos() : [];
            let sup = atuais.find(p => p.ponto === v.sup && (p.tipo || "chamada") === "chamada" && (p.botoes || []).length + novos.length <= 6);
            if (!sup) {
                let k = 1, sid = "SUPER";
                while (atuais.some(p => p.id === sid)) sid = "SUPER" + (++k);
                sup = { id: sid, nome: `Supermercado${k > 1 ? " " + k : ""}`, ponto: v.sup, tipo: "chamada", botoes: [], usuarios: [], permiteUrgente: false, novo: true };
            }
            const ehNovo = sup.novo; delete sup.novo;
            const s2 = Object.assign({}, sup, { botoes: (sup.botoes || []).concat(novos) });
            try { if (!(await Nuvem.salvarPosto(s2, ehNovo ? null : sup.id))) problemas.push(`os botões do supermercado`); }
            catch (e) { problemas.push(`os botões do supermercado (${Nuvem.traduzirErro(e)})`); }
        }
        renderizarLista();
        missaoEmEdicao = null;
        editar(criadas[0].id);
        ui.aviso(problemas.length ? `Missões criadas (${criadas.map(m => m.id).join(", ")}), mas não deu para salvar ${problemas.join(" e ")}. Quem configura postos é o administrador.`
            : `Troca do ${id} pronta: 4 missões, o posto ${id} com os dois carrinhos e os botões “pronto” no supermercado.`, problemas.length ? "aviso" : "sucesso");
    }
    // gerarIdMissao olha só "missoes": as criadas juntas ainda não estão lá
    function gerarIdMissaoNovo(criadas) {
        const ns = missoes.concat(criadas).map(m => Number(String(m.id).replace(/^M/, ""))).filter(Number.isFinite);
        return `M${String((ns.length ? Math.max(...ns) : 0) + 1).padStart(3, "0")}`;
    }

    /* ========================================================
       EVENTOS
       ======================================================== */

    function ligar() {
        const tela = $("missoes");
        if (!tela || tela.dataset.ligada) return;
        tela.dataset.ligada = "1";
        $("btnNovaMissao")?.addEventListener("click", escolherModelo);
        $("buscaMissoes")?.addEventListener("input", renderizarLista);
        $("btnSalvarMissao")?.addEventListener("click", salvar);
        $("btnCancelarMissao")?.addEventListener("click", descartar);
        $("btnDuplicarMissaoAtual")?.addEventListener("click", () => { $("mtMais")?.removeAttribute("open"); duplicar(); });
        $("btnExcluirMissaoAtual")?.addEventListener("click", () => { $("mtMais")?.removeAttribute("open"); excluir(); });
        $("btnEnviarMissaoAGV")?.addEventListener("click", enviarParaAGV);
        $("mtGaveta")?.addEventListener("click", () => document.body.classList.toggle("mt-gaveta-aberta"));
        $("nomeMissao")?.addEventListener("input", e => { if (missaoEmEdicao) { missaoEmEdicao.nome = e.target.value; renderizarEstado(); } });
        $("nomeMissao")?.addEventListener("change", () => renderizarLista());
        $("grupoMissao")?.addEventListener("change", e => {
            if (!missaoEmEdicao) return;
            const g = e.target.value.trim().slice(0, 40);
            if (g) missaoEmEdicao.grupo = g; else delete missaoEmEdicao.grupo;
            renderizarEstado(); renderizarLista();
        });
        $("prioridadeMissao")?.addEventListener("change", e => {
            if (!missaoEmEdicao) return;
            const v = Number(e.target.value);
            if (v === 1) delete missaoEmEdicao.prioridade; else missaoEmEdicao.prioridade = v;
            renderizarEstado();
        });
        tela.addEventListener("click", ev => {
            const f = ev.target.closest("[data-mt-filtro]");
            if (f) { filtro = f.dataset.mtFiltro; renderizarLista(); return; }
            const g = ev.target.closest("[data-mt-grupo]");
            if (g) {
                const k = g.dataset.mtGrupo;
                if (fechados.has(k)) fechados.delete(k); else fechados.add(k);
                try { localStorage.setItem("missoesGruposFechados", JSON.stringify([...fechados])); } catch (e) { /* ignora */ }
                renderizarLista(); return;
            }
            const item = ev.target.closest("[data-missao]");
            if (item) { if (!missaoEmEdicao || missaoEmEdicao.id !== item.dataset.missao) editar(item.dataset.missao); else document.body.classList.remove("mt-gaveta-aberta"); return; }
            const nova = ev.target.closest("[data-nova-etapa]");
            if (nova) { adicionar(nova.dataset.novaEtapa); return; }
            const mod = ev.target.closest("[data-mt-modelo]");
            if (mod) { const t = mod.dataset.mtModelo; if (t === "branco") novaEmBranco(); else if (t === "troca") novaTroca(); else if (t === "transferencia") novaTransferencia(); else escolherModelo(); return; }
            const b = ev.target.closest("[data-mt]");
            if (!b) return;
            const acao = b.dataset.mt;
            if (acao === "ver") { verAttaFazer(); return; }
            const li = b.closest("[data-i]");
            const i = li ? Number(li.dataset.i) : null;
            if (acao === "abrir" && i != null) { if (ev.target.closest(".mt-etapa-acoes")) return; abrirEtapa(i); return; }
            if (!missaoEmEdicao || i == null) return;
            const es = missaoEmEdicao.etapas;
            if (acao === "subir" && i > 0) { [es[i - 1], es[i]] = [es[i], es[i - 1]]; if (aberta === i) aberta = i - 1; else if (aberta === i - 1) aberta = i; alterou(); }
            if (acao === "descer" && i < es.length - 1) { [es[i + 1], es[i]] = [es[i], es[i + 1]]; if (aberta === i) aberta = i + 1; else if (aberta === i + 1) aberta = i; alterou(); }
            if (acao === "tirar") { es.splice(i, 1); if (aberta === i) aberta = null; else if (aberta > i) aberta--; hover = null; alterou(); }
        });
        tela.addEventListener("keydown", ev => {
            if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); salvar(); return; }
            const linha = ev.target.closest(".mt-etapa-linha");
            if (linha && (ev.key === "Enter" || ev.key === " ") && ev.target === linha) { ev.preventDefault(); abrirEtapa(Number(linha.closest("[data-i]").dataset.i)); }
        });
        // formulário de etapa: texto atualiza sem redesenhar; select/number redesenha
        tela.addEventListener("input", ev => {
            const c = ev.target.closest(".mt-etapa-form [data-f]");
            if (!c || !missaoEmEdicao) return;
            const i = Number(c.closest("[data-i]").dataset.i);
            if (c.type === "text") { aplicarCampo(i, c.dataset.f, c.value); renderizarEstado(); }
        });
        tela.addEventListener("change", ev => {
            const c = ev.target.closest(".mt-etapa-form [data-f]");
            if (c && missaoEmEdicao) {
                const i = Number(c.closest("[data-i]").dataset.i);
                if (aplicarCampo(i, c.dataset.f, c.value)) alterou(); else ui.aviso("Valor inválido.", "aviso");
                return;
            }
            if (ev.target.id === "mtVelocidade" && sim) sim.vel = Number(ev.target.value) || 10;
        });
        // passar o mouse acende a etapa no mapa
        tela.addEventListener("mouseover", ev => {
            const q = ev.target.closest("#listaEtapasMissao [data-i], #mtTempo [data-passo]");
            if (q && !sim) acender(Number(q.dataset.i ?? q.dataset.passo), false);
        });
        $("listaEtapasMissao")?.addEventListener("mouseleave", () => { if (!sim) acender(null, false); });
        $("mtTempo")?.addEventListener("mouseleave", () => { if (!sim) acender(null, false); });
        $("mtTempo")?.addEventListener("click", ev => { const q = ev.target.closest("[data-passo]"); if (q) abrirEtapa(Number(q.dataset.passo)); });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ligar); else ligar();

    return { abrirTela, renderizarLista, renderizarEditor, editar, escolherModelo, analisar, salvar, adicionar, pararSimulacao, TIPOS };
})();

/* nomes antigos que outras telas chamam */
function abrirTelaMissoes() { MissoesTela.abrirTela(); }
function renderizarListaMissoes() { MissoesTela.renderizarLista(); }
function editarMissao(id) { return MissoesTela.editar(id); }
function abrirNovaMissao() { return MissoesTela.escolherModelo(); }
function salvarMissao() { return MissoesTela.salvar(); }
function enviarMissaoParaAGV() { /* 0.38: no botão da tela */ document.getElementById("btnEnviarMissaoAGV")?.click(); }
