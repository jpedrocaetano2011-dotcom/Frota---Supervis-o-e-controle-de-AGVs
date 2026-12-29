/* ============================================================
   POSTOS — cadastro (Operação › Postos) e a tela do posto (tablet)
   ============================================================
   0.40: o posto nasce de uma estação de função "posto" (ao publicar a
   planta) e tem FLUXOS: caminhos de material que chegam ou saem dele
   (fluxos.js). Cada fluxo diz o modo (troca, transferência, reposição,
   entre postos, retirada), de onde ou para onde e os detalhes do modo. Os
   botões do tablet e as missões saem dos fluxos; os botões extras chamam
   uma missão livre (escrita em Missões).
   Cadastro: lista à esquerda, o posto escolhido no painel à direita, com os
   fluxos (Receber / Enviar), os botões extras, o jeito do tablet (com a
   prévia) e as opções.
   A tela do posto (tablet) mostra um cartão por fluxo: o que está
   acontecendo cresce e sobe; o que pede atenção sobe em tela cheia com som.
*/

// desenhos pequenos de cada modo (cadastro, lista) e ícones dos módulos (botões do tablet)
const DESENHO_TIPO = {
    chamada: `<svg viewBox="0 0 64 40" aria-hidden="true"><rect x="8" y="6" width="22" height="28" rx="4" class="d-tablet"/><rect x="12" y="11" width="14" height="7" rx="2" class="d-botao"/><rect x="12" y="21" width="14" height="7" rx="2" class="d-botao"/><path d="M36 20h18M48 14l6 6-6 6" class="d-seta"/></svg>`,
    transferencia: `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M2 34h60" class="d-chao"/><rect x="4" y="22" width="12" height="7" rx="2" class="d-atta"/><rect x="17" y="14" width="16" height="15" rx="2" class="d-carro"/><rect x="38" y="14" width="18" height="15" rx="2" class="d-posto"/><path d="M33 10h6" class="d-seta"/></svg>`,
    troca: `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M2 34h60" class="d-chao"/><rect x="5" y="12" width="20" height="17" rx="2" class="d-carro"/><text x="15" y="24" class="d-n">1</text><rect x="32" y="12" width="20" height="17" rx="2" class="d-carro vazio"/><text x="42" y="24" class="d-n">2</text><path d="M54 8c4 4 4 10 0 14" class="d-seta"/></svg>`,
    reposicao: `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M2 34h60" class="d-chao"/><rect x="4" y="22" width="12" height="7" rx="2" class="d-atta"/><rect x="17" y="10" width="17" height="19" rx="2" class="d-carro"/><path d="M19 16h13M19 22h13" class="d-seta"/><rect x="40" y="18" width="16" height="11" rx="2" class="d-posto"/><path d="M42 23h12" class="d-seta"/></svg>`,
    entre_postos: `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M2 34h60" class="d-chao"/><rect x="4" y="14" width="16" height="15" rx="2" class="d-posto"/><rect x="44" y="14" width="16" height="15" rx="2" class="d-posto"/><path d="M23 21h16M34 16l5 5-5 5" class="d-seta"/></svg>`,
    retirada: `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M2 34h60" class="d-chao"/><rect x="4" y="14" width="16" height="15" rx="2" class="d-posto"/><path d="M42 16h16l-3 13H45z" class="d-carro"/><path d="M23 21h14M32 16l5 5-5 5" class="d-seta"/></svg>`
};
// 0.39: cores dos cartões da estante (o operador acha o item pela cor)
const CORES_CARTAO = [["amarelo", "Amarelo", "#F5C431"], ["rosa", "Rosa", "#F08CC8"], ["azul", "Azul", "#6FA8F0"], ["laranja", "Laranja", "#F39A4C"],
    ["vermelho", "Vermelho", "#F06A6A"], ["branco", "Branco", "#E9EDF2"], ["verde", "Verde", "#7ED39A"], ["roxo", "Roxo", "#B79CF0"], ["cinza", "Cinza", "#AEB8C4"]];
const corCartao = c => (CORES_CARTAO.find(x => x[0] === c) || CORES_CARTAO[5])[2];
const ICONE_MODULO = {
    E: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="8" y="10" width="32" height="20" rx="3" class="i-carga"/><path d="M12 30v6M36 30v6" class="i-traco"/><circle cx="12" cy="39" r="3" class="i-roda"/><circle cx="36" cy="39" r="3" class="i-roda"/></svg>`,
    G: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="13" y="18" width="22" height="16" rx="2" class="i-carga"/><path d="M8 12v20M40 12v20M8 12h8M40 12h-8" class="i-traco"/></svg>`,
    R: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="12" y="10" width="24" height="16" rx="2" class="i-carga"/><path d="M6 32h36" class="i-traco"/><circle cx="12" cy="36" r="3" class="i-roda"/><circle cx="24" cy="36" r="3" class="i-roda"/><circle cx="36" cy="36" r="3" class="i-roda"/></svg>`,
    T: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="4" y="22" width="14" height="10" rx="2" class="i-atta"/><path d="M18 27h6" class="i-traco"/><rect x="24" y="14" width="20" height="18" rx="2" class="i-carga"/><circle cx="29" cy="36" r="3" class="i-roda"/><circle cx="39" cy="36" r="3" class="i-roda"/></svg>`,
    "": `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 6c-7 0-12 5-12 12 0 9 12 22 12 22s12-13 12-22c0-7-5-12-12-12z" class="i-carga"/><circle cx="24" cy="18" r="4" class="i-roda"/></svg>`
};

const Postos = (function () {
    "use strict";
    const esc = t => escaparHtml(t);
    let usuariosPosto = [];      // nuvem: [{ id, nome, email }] com papel posto
    let selecionado = null;      // id do posto aberto no painel ("" = novo)
    let rascunho = null;         // cópia em edição (o posto cru: fluxos, extras, tablet...)
    let filtro = "todos";
    let abertos = new Set();     // fluxos abertos para editar (id do fluxo)
    let abertoAtende = new Set();   // "f:<id do fluxo>" ou "b:<índice do extra>"

    const podeEditar = () => !window.Nuvem || Nuvem.pode("administrar");
    const ctx = (postos) => ({ planta: plantaPublicada(), postos: postos || Despacho.postos() });
    const nomeModelo = id => (typeof Modelos !== "undefined" ? Modelos.nome(id) : id);

    async function carregarUsuarios() {
        if (!window.Nuvem || !Nuvem.emNuvem() || !Nuvem.pode("administrar")) { usuariosPosto = []; return; }
        const { data } = await Nuvem.cliente().from("perfis").select("usuario_id, email, nome, papel").eq("empresa_id", Nuvem.empresa().id).eq("papel", "posto").order("email");
        usuariosPosto = (data || []).map(u => ({ id: u.usuario_id, nome: u.nome, email: u.email }));
    }

    // Módulos que a missão pede, pelas estações dela (0.16): kit = G, carrinho = E...
    function modulosDaMissao(idMissao) {
        const m = typeof obterMissaoPorId === "function" ? obterMissaoPorId(idMissao) : (missoes || []).find(x => x.id === idMissao);
        const planta = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        if (!m || !planta) return [];
        const mods = new Set();
        (m.etapas || []).filter(e => e.tipo === "IR_PARA").forEach(e => {
            const c = Planta.candidatosDestino(planta, e.destino);
            const carga = c?.estacao?.carga;
            if (carga && Planta.CARGAS[carga]) mods.add(Planta.CARGAS[carga].modulo);
        });
        // 0.38: missão que confere a tag do carrinho é de elevação
        if (!mods.size && (m.etapas || []).some(e => e.tipo === "CARREGAR" && e.carrinho)) mods.add("E");
        return [...mods];
    }
    // Modelos que servem para a missão (todos, se as estações não dizem a carga)
    function modelosCompativeis(idMissao) {
        const lista = typeof Modelos !== "undefined" ? Modelos.disponiveis() : [];
        const mods = modulosDaMissao(idMissao);
        return lista.filter(m => !mods.length || (mods.length === 1 && mods[0] === m.modulo));
    }
    // Modelos que servem para o fluxo: os módulos do modo, ou o que a estação do posto recebe
    function modelosDoFluxo(p, f) {
        const lista = typeof Modelos !== "undefined" ? Modelos.disponiveis() : [];
        const modo = Fluxos.MODOS[f.modo];
        const est = Fluxos.estacao(plantaPublicada(), p.estacao);
        const carga = est?.carga && Planta.CARGAS[est.carga] ? Planta.CARGAS[est.carga].modulo : null;
        const mods = modo?.modulos || (carga ? [carga] : null);
        return lista.filter(m => !mods || mods.includes(m.modulo));
    }
    const modulosDaFrota = () => [...new Set((typeof Modelos !== "undefined" ? Modelos.disponiveis() : []).map(m => m.modulo))];

    // estações de uma função, para os selects: [id, "Nome (ID)"]
    function opcoesEstacoes(funcao, atual) {
        const planta = plantaPublicada();
        const l = Fluxos.estacoesDe(planta, funcao).map(e => [e.id, e.nome ? `${e.nome} (${e.id})` : e.id]);
        if (atual && !l.some(([id]) => id === atual)) l.push([atual, `${atual} (não é ${Fluxos.FUNCOES[funcao].curto.toLowerCase()} na planta)`]);
        return l;
    }
    const options = (lista, atual, vazio) => (vazio != null ? `<option value="">${esc(vazio)}</option>` : "") +
        lista.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(atual ?? "") ? "selected" : ""}>${esc(t)}</option>`).join("");

    /* ========================================================
       LISTA
       ======================================================== */

    function pedidosAbertos(id) {
        return Despacho.lista().filter(p => p.posto === id && Despacho.ESTADOS_ATIVOS.includes(p.estado)).length;
    }
    // situação do posto na lista: desativado, sem fluxos, falta configurar, ok
    function situacao(p) {
        if (p.ativo === false) return { k: "desativado", texto: "desativado", cor: "cinza" };
        if (!(p.fluxos || []).length && !(p.extras || []).length) return { k: "sem", texto: "sem fluxos", cor: "ambar" };
        const c = ctx();
        if (!Fluxos.estacao(c.planta, p.estacao)) return { k: "falta", texto: "estação fora da planta", cor: "vermelho" };
        if ((p.fluxos || []).some(f => Fluxos.problemasDoFluxo(p, f, c).length)) return { k: "falta", texto: "falta configurar", cor: "vermelho" };
        return { k: "ok", texto: "", cor: "" };
    }

    // O que falta configurar na operação (planta, postos, almoxarifado)
    function htmlPendencias() {
        const c = ctx();
        const l = Fluxos.pendencias(Object.assign({}, c, { postos: Nuvem.postosCrus().map(p => Fluxos.normalizarPosto(p)), vagas: typeof Almox !== "undefined" ? Almox.vagas() : [] }));
        if (!l.length) return "";
        const erros = l.filter(x => x.nivel === "erro").length;
        return `<details class="pc-pendencias ${erros ? "erro" : ""}"><summary>${l.length} pendência${l.length > 1 ? "s" : ""}${erros ? ` · ${erros} impede${erros > 1 ? "m" : ""} pedidos` : ""}</summary>
            <ul>${l.slice(0, 30).map(x => `<li class="${x.nivel}">${x.posto ? `<button type="button" class="btn-link" data-pc-posto="${esc(x.posto)}">${esc(x.texto)}</button>` : x.tela === "almoxarifado" ? `<button type="button" class="btn-link" data-pc="irAlmox">${esc(x.texto)}</button>` : esc(x.texto)}</li>`).join("")}</ul></details>`;
    }

    function htmlLista(lista) {
        const busca = (document.getElementById("pcBusca")?.value || "").trim().toLowerCase();
        const sits = new Map(lista.map(p => [p.id, situacao(p)]));
        const cont = { todos: lista.length, sem: 0, falta: 0, desativado: 0 };
        lista.forEach(p => { const k = sits.get(p.id).k; if (cont[k] != null) cont[k]++; });
        if (filtro !== "todos" && !cont[filtro]) filtro = "todos";
        const vis = lista.filter(p => (filtro === "todos" || sits.get(p.id).k === filtro) && (!busca || `${p.id} ${p.nome} ${p.estacao}`.toLowerCase().includes(busca)));
        const chips = [["todos", "Todos"], ["sem", "Sem fluxos"], ["falta", "Falta configurar"], ["desativado", "Desativados"]].filter(([k]) => k === "todos" || cont[k])
            .map(([k, t]) => `<button type="button" class="mt-filtro ${filtro === k ? "ativo" : ""}" data-pc-filtro="${k}" aria-pressed="${filtro === k}">${t} <b>${cont[k]}</b></button>`).join("");
        const itens = vis.map(p => {
            const n = pedidosAbertos(p.id), s = sits.get(p.id);
            const sel = p.id === selecionado;
            const modos = [...new Set((p.fluxos || []).map(f => f.modo))];
            const desenho = DESENHO_TIPO[modos[0]] || DESENHO_TIPO.chamada;
            const nf = (p.fluxos || []).length;
            const sub = nf ? `${nf} fluxo${nf === 1 ? "" : "s"}` : (p.extras || []).length ? `${p.extras.length} botão extra${p.extras.length === 1 ? "" : "s"}` : "sem fluxos";
            const tablet = (p.usuarios || []).length;
            return `<button type="button" class="pc-item ${sel ? "selecionado" : ""} ${p.ativo === false ? "desativado" : ""}" data-pc-posto="${esc(p.id)}" aria-current="${sel}">
                <span class="pc-item-desenho">${desenho}</span>
                <span class="pc-item-txt"><b>${esc(p.nome || p.id)}</b><small><span class="mono">${esc(p.id)}</span> · ${sub}${s.texto ? ` · <em class="pc-sit ${s.cor}">${s.texto}</em>` : ""}</small></span>
                <span class="pc-item-dir">${n ? `<span class="mt-tag ambar" title="Pedidos em aberto">${n}</span>` : ""}${window.Nuvem?.emNuvem() ? `<span class="pc-tablet ${tablet ? "ok" : ""}" title="${tablet ? "Com tablet" : "Sem tablet ligado"}">${ui.icone("visao")}</span>` : ""}</span>
            </button>`;
        }).join("");
        return `<aside class="card pc-lista" aria-label="Postos">
            <div class="mt-gaveta-topo"><div><h2>Postos</h2><span class="suave">${lista.length} posto${lista.length === 1 ? "" : "s"}</span></div>
                <div class="pc-lista-acoes">
                    <details class="mt-mais"><summary class="btn btn-icone" aria-label="Mais" title="Mais"><svg class="icone" viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg></summary>
                        <div class="mt-mais-menu"><button type="button" id="btnExemplosDespacho" data-pc="exemplos" ${podeEditar() ? "" : "disabled"}>Adicionar os exemplos</button></div></details>
                    <button type="button" class="btn btn-primario" id="btnNovoPosto" data-pc="novo" ${podeEditar() ? "" : "disabled"}>+ Posto</button>
                </div></div>
            <label class="busca"><svg class="icone icone-p" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20 20l-4-4"/></svg><input id="pcBusca" placeholder="Buscar posto" aria-label="Buscar posto" value="${esc(busca)}"></label>
            <div class="mt-filtros">${chips}</div>
            ${typeof AssistenteFuncoes !== "undefined" ? AssistenteFuncoes.htmlAvisoPostos() : ""}
            ${htmlPendencias()}
            <div class="pc-itens">${itens || `<p class="suave pc-vazio">${lista.length ? "Nada encontrado." : "Nenhum posto ainda. Cada estação de função “Posto de linha” vira um posto quando você publica a planta (Planta › estação › Função)."}</p>`}</div>
        </aside>`;
    }

    /* ========================================================
       PAINEL DO POSTO
       ======================================================== */

    const opcoesMissao = sel => `<option value="">— missão —</option>` + (missoes || []).map(m =>
        `<option value="${esc(m.id)}" ${m.id === sel ? "selected" : ""}>${esc(m.id)} · ${esc(m.nome || "")}</option>`).join("") +
        (sel && !(missoes || []).some(m => m.id === sel) ? `<option value="${esc(sel)}" selected>${esc(sel)} (não existe)</option>` : "");

    // "Quem atende": automático pelos modelos que servem; "mudar" abre o resto.
    // alvo: o fluxo ou o botão extra (têm os mesmos campos); chave: "f:F3" ou "b:0"
    function htmlQuemAtende(alvo, servemLista, chave, pode) {
        if (typeof Modelos === "undefined" || !Modelos.disponiveis().length) return "";
        const servem = servemLista.map(m => m.id);
        const marcados = (alvo.modelos || []).length ? alvo.modelos.filter(x => servem.includes(x)) : servem;
        const auto = !(alvo.modelos || []).length || (marcados.length === servem.length && marcados.every(x => servem.includes(x)));
        const preferidos = new Set(alvo.preferidos || []);
        const resumo = `${marcados.map(nomeModelo).join(", ") || "nenhum modelo serve"}${auto ? " · automático" : ""}${preferidos.size ? ` · prefere ${[...preferidos].join(", ")}` : ""}`;
        const aberto = abertoAtende.has(chave);
        const frota = typeof agvs !== "undefined" ? Object.values(agvs).filter(a => marcados.includes(a.modelo)) : [];
        const espera = Number(alvo.esperaPreferidoS ?? 120);
        return `<div class="pc-atende" data-atende="${esc(chave)}">
            <button type="button" class="pc-atende-resumo" data-pc="atende" aria-expanded="${aberto}"><span>Quem atende</span><b>${esc(resumo)}</b><em>${aberto ? "fechar" : "mudar"}</em></button>
            ${aberto ? `<div class="pc-atende-corpo">
                <div class="pc-checks">${Modelos.disponiveis().map(m => {
                    const ok = servem.includes(m.id);
                    return `<label class="rotina-check ${ok ? "" : "nao-serve"}"><input type="checkbox" data-campo="modelo" data-modelo="${esc(m.id)}" ${marcados.includes(m.id) ? "checked" : ""} ${ok ? "" : "disabled"} ${pode}><span>${esc(m.nome)}</span></label>`;
                }).join("")}</div>
                ${frota.length ? `<div class="pc-checks"><span class="pc-mini-rot">Preferidos</span>${frota.map(a => `<label class="rotina-check"><input type="checkbox" data-campo="preferido" data-agv="${esc(a.id)}" ${preferidos.has(a.id) ? "checked" : ""} ${pode}><span>${esc(a.id)}</span></label>`).join("")}</div>
                <div class="pc-checks ${preferidos.size ? "" : "apagado"}"><label class="rotina-check"><input type="checkbox" data-campo="soEstes" ${alvo.soEstes ? "checked" : ""} ${pode}><span>Só estes (espera se estiverem ocupados)</span></label>
                    <label class="pc-mini-rot">sem eles, outro depois de <select data-campo="esperaPreferidoS" ${pode}>${[[60, "1 min"], [120, "2 min"], [300, "5 min"], [600, "10 min"]].map(([v, t]) => `<option value="${v}" ${v === espera ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>` : ""}
            </div>` : ""}
        </div>`;
    }
    // lê "quem atende" de um bloco aberto para o alvo
    function lerQuemAtende(bloco, alvo) {
        const atende = bloco.querySelector(":scope > .pc-atende .pc-atende-corpo, :scope .pc-atende-corpo");
        if (!atende) return;
        const modelos = [...atende.querySelectorAll('[data-campo="modelo"]')].filter(c => c.checked && !c.disabled).map(c => c.dataset.modelo);
        const preferidos = [...atende.querySelectorAll('[data-campo="preferido"]')].filter(c => c.checked).map(c => c.dataset.agv);
        if (modelos.length) alvo.modelos = modelos; else delete alvo.modelos;
        if (preferidos.length) {
            alvo.preferidos = preferidos;
            alvo.soEstes = Boolean(atende.querySelector('[data-campo="soEstes"]')?.checked);
            alvo.esperaPreferidoS = Number(atende.querySelector('[data-campo="esperaPreferidoS"]')?.value) || 120;
        } else { delete alvo.preferidos; delete alvo.soEstes; }
    }

    /* ---------------- os fluxos ---------------- */

    // A missão do fluxo em palavras ("vai à vaga S3, pega o carrinho...") e o tempo estimado
    function previaDoFluxo(p, f) {
        const c = ctx(previaPostos(p));
        const planta = c.planta;
        const nome = id => Fluxos.nomeEstacao(planta, id);
        const modo = Fluxos.MODOS[f.modo];
        if (modo?.viagem) {
            const enc = f.modo === "reposicao" ? "encosta uma vez por bandeja deste posto" : f.espera === "tempo" ? `encosta e espera ${f.segundos} s` : "encosta e espera o operador confirmar a transferência";
            return `<p class="pc-previa-txt">O almoxarifado monta a viagem num carrinho de rota${f.de ? ` (${esc(nome(f.de))})` : ""}. O Atta pega o carrinho na vaga, vai aos postos na ordem, ${enc}, e devolve o carrinho na vaga.</p>`;
        }
        const b = Fluxos.botoesDoFluxo(p, f, c).filter(x => !x.interno)[0];
        const m = b ? Fluxos.missao(b.missao, c) : null;
        if (!m) return `<p class="pc-previa-txt suave">A prévia aparece quando o fluxo estiver completo.</p>`;
        const carrinho = f.modo === "troca";
        const passos = m.etapas.map(e => e.tipo === "IR_PARA" ? `vai até ${nome(e.destino)}` : e.tipo === "CARREGAR" ? (e.carrinho ? `pega o carrinho (confere a tag ${e.carrinho})` : carrinho ? "pega o carrinho" : "pega a carga")
            : e.tipo === "DESCARREGAR" ? (carrinho ? "deixa o carrinho" : "deixa a carga") : e.tipo === "AGUARDAR" ? `espera ${e.tempo || 0} s` : e.tipo === "AGUARDAR_CONFIRMACAO" ? "espera a confirmação no tablet"
            : e.tipo === "AVISAR" ? "avisa o posto" : e.tipo === "ESPERAR_SINAL" ? "espera o sinal" : e.tipo === "ACIONAR_SAIDA" ? "aciona a saída" : e.tipo.toLowerCase().replace(/_/g, " "));
        let tempo = "";
        try {
            const est = Despachante.prever(planta, m, null, null);
            if (est && est.ok && est.tempo > 0) tempo = ` · cerca de ${Despacho.textoTempo(Math.round(est.tempo))}`;
        } catch (e) { /* sem prévia de tempo */ }
        const extra = f.modo === "troca" ? `<p class="pc-previa-txt suave">Depois o almoxarifado monta o carrinho e marca “pronto”; o Atta traz o carrinho cheio de volta à mesma vaga.</p>` : "";
        return `<ol class="pc-previa-passos">${passos.map(t => `<li>${esc(t)}</li>`).join("")}</ol><p class="pc-previa-tempo">${esc(m.id)}${tempo}</p>${extra}`;
    }
    // os postos com o rascunho no lugar do salvo (a prévia e as descrições usam o que está na tela)
    function previaPostos(p) {
        const crus = (window.Nuvem ? Nuvem.postosCrus() : []).filter(x => x.id !== p.id && x.id !== selecionado).concat([p]);
        const norm = crus.map(x => Fluxos.normalizarPosto(x));
        return norm.map(x => Fluxos.vivo(x, { postos: norm }));
    }

    function resumoProgramacao(p, f) {
        if (typeof Programacao === "undefined") return "";
        const modo = Fluxos.MODOS[f.modo];
        if (modo?.viagem) {
            const ci = typeof Almox !== "undefined" ? Almox.circuitos().find(c => c.id === f.circuito) : null;
            return ci ? `pelo circuito ${esc(ci.nome)} (a cada ${ci.cadaMin} min)${(ci.programados || []).includes(p.id) ? ", 1 bandeja em toda saída" : ""}` : "não (pedido pelo tablet)";
        }
        const missao = f.modo === "troca" ? Programacao.TROCA : Fluxos.botoesDoFluxo(p, f, ctx()).filter(x => !x.interno)[0]?.missao;
        const prog = missao ? Programacao.programa(p.id, missao) : null;
        if (!prog || !prog.ativo) return "não";
        return esc(Programacao.comoPede(prog) || "sim");
    }

    function htmlPnsCadastro(f, pode) {
        const pns = f.partNumbers || [];
        const opCor = sel => CORES_CARTAO.map(([k, r]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${r}</option>`).join("");
        const linhas = pns.map((i, n) => `<div class="pc-pn" data-pn="${n}">
                <span class="pc-pn-cor" style="background:${corCartao(i.cor)}" aria-hidden="true"></span>
                <input type="text" data-campo="pn" name="pn-${n}" autocomplete="off" data-lpignore="true" value="${esc(i.pn)}" maxlength="30" class="mono" placeholder="Part number" aria-label="Part number ${n + 1}" ${pode}>
                <input type="text" data-campo="pnNome" name="pn-nome-${n}" autocomplete="off" data-lpignore="true" value="${esc(i.nome || "")}" maxlength="60" placeholder="Descrição (opcional)" aria-label="Descrição do part number ${n + 1}" ${pode}>
                <select data-campo="pnCor" aria-label="Cor do cartão do part number ${n + 1}" ${pode}>${opCor(i.cor || "branco")}</select>
                ${pode ? "" : `<button type="button" class="btn btn-mini" data-pc="tirarPn" aria-label="Tirar o part number ${esc(i.pn || n + 1)}">×</button>`}
            </div>`).join("");
        return `<div class="pc-secao-pn"><span class="pc-rot">Part numbers da estante <small class="suave">${pns.length}/${Fluxos.LIMITE_PNS} · a cor é a do cartão da caixa</small></span>
                ${pns.length ? `<form class="pc-pns" autocomplete="off" onsubmit="return false">${linhas}</form>` : `<p class="suave">Nenhum part number ainda. O tablet mostra estes itens para o operador marcar o que acabou.</p>`}
                ${pode ? "" : `<div class="pc-pn-acoes"><button type="button" class="btn btn-mini" data-pc="maisPn">+ Part number</button><button type="button" class="btn btn-mini" data-pc="colarPns">Colar uma lista</button></div>`}</div>`;
    }

    function htmlFluxoCorpo(p, f, pode) {
        const modo = Fluxos.MODOS[f.modo];
        const campos = [];
        const placeholder = { troca: "Ex.: Chapa", transferencia: "Ex.: Componentes", reposicao: "Ex.: Fixadores", entre_postos: "Ex.: Peça estampada", retirada: "Ex.: Sucata" }[f.modo];
        campos.push(`<label class="mt-campo"><span>Material</span><input type="text" data-campo="fNome" value="${esc(f.nome || "")}" maxlength="40" placeholder="${esc(placeholder)}" ${pode}></label>`);
        if (modo.de) campos.push(`<label class="mt-campo"><span>De qual supermercado</span><select data-campo="fDe" ${pode}>${options(opcoesEstacoes("supermercado", f.de), f.de, "— escolha —")}</select></label>`);
        if (f.modo === "entre_postos") {
            const outros = Despacho.postos().filter(x => x.id !== p.id && x.id !== selecionado && x.ativo !== false).map(x => [x.id, `${x.nome || x.id} (${x.id})`]);
            campos.push(`<label class="mt-campo"><span>Para qual posto</span><select data-campo="fParaPosto" ${pode}>${options(outros, f.paraPosto, "— escolha —")}</select></label>`);
        }
        if (f.modo === "retirada") campos.push(`<label class="mt-campo"><span>Para qual expedição</span><select data-campo="fPara" ${pode}>${options(opcoesEstacoes("expedicao", f.para), f.para, "— escolha —")}</select></label>`);
        campos.push(`<label class="mt-campo"><span>Prioridade</span><select data-campo="fPrioridade" ${pode}>${options([[0, "Baixa"], [1, "Normal"], [2, "Alta"]], f.prioridade ?? 1)}</select></label>`);
        let blocos = "";
        if (f.modo === "troca") {
            const vagas = opcoesEstacoes("vaga");
            blocos += `<div class="pc-carrinhos">${(f.carrinhos || []).map((c, i) => `<div class="pc-carrinho" data-carrinho="${i}">
                <div class="pc-carrinho-desenho">${desenhoCarrinho(i + 1, "cheio", true)}</div>
                <div class="pc-carrinho-campos">
                    <label class="mt-campo"><span>Nome</span><input type="text" data-campo="cNome" value="${esc(c.nome || `Carrinho ${i + 1}`)}" maxlength="30" ${pode}></label>
                    <label class="mt-campo"><span>Tag do carrinho</span><input type="text" data-campo="cTag" value="${esc(c.tag || "")}" maxlength="10" placeholder="qualquer" spellcheck="false" autocomplete="off" class="mono" ${pode}></label>
                    <label class="mt-campo largo"><span>Vaga (onde ele fica no posto)</span><select data-campo="cVaga" ${pode}>${options(opcoesEstacoes("vaga", c.vaga), c.vaga, "— escolha —")}</select></label>
                    ${!pode && (f.carrinhos || []).length > 1 ? `<button type="button" class="btn btn-mini" data-pc="tirarCarrinho">Tirar o ${esc(c.nome)}</button>` : ""}
                </div>
            </div>`).join("")}</div>
            ${!pode && (f.carrinhos || []).length < Fluxos.LIMITE_CARRINHOS ? `<button type="button" class="btn btn-mini" data-pc="maisCarrinho">+ Carrinho</button>` : ""}
            ${vagas.length ? "" : `<p class="mt-nota">A planta ainda não tem nenhuma estação de função “Vaga”. Marque as vagas dos carrinhos no editor da planta.</p>`}`;
        }
        if (f.modo === "transferencia") {
            campos.push(`<label class="mt-campo"><span>Como o Atta sabe que acabou</span><select data-campo="fEspera" ${pode}>${options([["confirmacao", "O operador confirma no tablet"], ["tempo", "Tempo fixo"]], f.espera)}</select></label>`);
            if (f.espera === "tempo") campos.push(`<label class="mt-campo"><span>Segundos encostado</span><input type="number" data-campo="fSegundos" value="${esc(f.segundos ?? 60)}" min="10" max="900" step="5" ${pode}></label>`);
        }
        if (modo.viagem) {
            const circuitos = typeof Almox !== "undefined" ? Almox.circuitos().map(c => [c.id, c.nome]) : [];
            campos.push(`<label class="mt-campo"><span>Circuito (opcional)</span><select data-campo="fCircuito" ${pode}>${options(circuitos, f.circuito, "— pedido avulso —")}</select></label>`);
            if (f.modo === "reposicao") campos.push(`<label class="mt-campo"><span>Tempo encostado por bandeja (s)</span><input type="number" data-campo="fEncostoS" value="${esc(f.encostoS ?? "")}" min="0" max="60" step="1" placeholder="${typeof Configuracao !== "undefined" ? `${Configuracao.valor("esperaEncostoS")} (das Regras)` : "padrão"}" ${pode}></label>`);
            // 0.42: a retirada periódica das vazias (o relógio deste posto)
            if (f.modo === "reposicao") {
                const padrao = typeof Configuracao !== "undefined" ? Configuracao.valor("retiradaVaziasMin") : 30;
                const atual = f.retiradaMin == null || f.retiradaMin === "" ? "" : String(f.retiradaMin);
                const ops = [["", padrao ? `Padrão da fábrica (a cada ${padrao} min)` : "Padrão da fábrica (desligada)"]]
                    .concat([10, 15, 20, 30, 45, 60, 90, 120].map(m => [String(m), `A cada ${m} min`]))
                    .concat(atual && ![0, 10, 15, 20, 30, 45, 60, 90, 120].includes(Number(atual)) ? [[atual, `A cada ${atual} min`]] : [])
                    .concat([["0", "Desligada"]]);
                campos.push(`<label class="mt-campo"><span>Retirar as vazias</span><select data-campo="fRetirada" ${pode}>${options(ops, atual)}</select>
                    <small class="suave">${Fluxos.retiradaDoFluxo(f) ? "O Atta passa para levar as caixas vazias, mesmo sem pedido. Todo encosto aqui zera o relógio." : "Desligada: as vazias só saem quando o posto recebe alguma entrega."}</small></label>`);
            }
            blocos += htmlPnsCadastro(f, pode);
        }
        return `<div class="pc-fluxo-corpo">
            <div class="pc-fluxo-campos">${campos.join("")}</div>
            ${blocos}
            ${htmlQuemAtende(f, modelosDoFluxo(p, f), "f:" + f.id, pode)}
            <div class="pc-previa"><span class="pc-rot">O que o Atta faz</span>${previaDoFluxo(p, f)}</div>
            ${pode ? "" : `<div class="pc-fluxo-acoes"><button type="button" class="btn btn-mini btn-perigo-suave" data-pc="tirarFluxo">Tirar este fluxo</button></div>`}
        </div>`;
    }

    function htmlFluxo(p, f, i, pode) {
        const c = ctx(previaPostos(p));
        const aberto = abertos.has(f.id);
        const probs = Fluxos.problemasDoFluxo(p, f, c);
        const modo = Fluxos.MODOS[f.modo];
        return `<div class="pc-fluxo ${aberto ? "aberto" : ""} ${probs.length ? "com-problema" : ""} ${f._daMira ? "da-mira" : ""}" data-fluxo="${i}" data-fluxo-id="${esc(f.id)}">
            ${f._daMira ? `<p class="pc-da-mira">Montado pela Mira: confira e salve o posto (nada mudou ainda).</p>` : ""}
            <div class="pc-fluxo-topo">
                <span class="pc-fluxo-desenho">${DESENHO_TIPO[f.modo] || ""}</span>
                <span class="pc-fluxo-sentido ${modo.sentido}">${Fluxos.SENTIDOS[modo.sentido]}</span>
                <span class="pc-fluxo-nome"><b>${esc(Fluxos.nomeFluxo(f))}</b><small>${esc(Fluxos.descrever(p, f, c))}</small></span>
                <button type="button" class="btn btn-mini" data-pc="abrirFluxo" aria-expanded="${aberto}">${aberto ? "Fechar" : "Editar"}</button>
            </div>
            ${probs.length ? `<ul class="pc-fluxo-prob">${probs.map(t => `<li>${esc(t.charAt(0).toUpperCase() + t.slice(1))}.</li>`).join("")}</ul>` : ""}
            <div class="pc-fluxo-auto"><span>Pedir sozinho: <b>${resumoProgramacao(p, f)}</b></span>${selecionado !== "" && !modo.viagem && typeof Programacao !== "undefined" && Programacao.podeProgramar() ? `<button type="button" class="btn-link" data-pc="programar">Programar</button>` : ""}</div>
            ${aberto ? htmlFluxoCorpo(p, f, pode) : ""}
        </div>`;
    }

    /* ---------------- botões extras (missão livre) ---------------- */

    function htmlExtras(p, pode) {
        const botoes = (p.extras || []).map((b, i) => {
            const mods = modulosDaMissao(b.missao);
            return `<div class="pc-botao" data-botao="${i}">
                <div class="pc-botao-topo"><span class="pc-botao-icone">${ICONE_MODULO[mods.length === 1 ? mods[0] : ""] || ICONE_MODULO[""]}</span>
                    <input type="text" data-campo="rotulo" value="${esc(b.rotulo || "")}" placeholder="Rótulo (ex.: Buscar o carrinho da manutenção)" aria-label="Rótulo do botão extra ${i + 1}" maxlength="40" ${pode}>
                    <button type="button" class="pc-tirar" data-pc="tirarBotao" aria-label="Tirar o botão extra ${i + 1}" title="Tirar" ${pode}>${ui.icone("x")}</button></div>
                <label class="mt-campo"><span>Missão livre</span><select data-campo="missao" aria-label="Missão do botão extra ${i + 1}" ${pode}>${opcoesMissao(b.missao)}</select></label>
                <label class="mt-campo"><span>O que leva (opcional)</span><input type="text" data-campo="carga" value="${esc(b.carga || "")}" maxlength="120" placeholder="Ex.: Carrinho da manutenção" ${pode}></label>
                ${b.missao ? htmlQuemAtende(b, modelosCompativeis(b.missao), "b:" + i, pode) : ""}
            </div>`;
        }).join("");
        return `<div class="pc-botoes">${botoes}
            ${(p.extras || []).length < 6 && !pode ? `<button type="button" class="pc-botao-novo" data-pc="maisBotao">${ui.icone("mais")}<span>Botão extra</span></button>` : ""}</div>`;
    }

    /* ---------------- o tablet: ordem, nomes, esconder, sempre grande ---------------- */

    // as "peças" do tablet: um cartão por fluxo + o cartão dos botões extras
    function pecasDoTablet(p) {
        const l = (p.fluxos || []).map(f => ({ id: f.id, nome: Fluxos.nomeFluxo(f), modo: f.modo, f }));
        if ((p.extras || []).length) l.push({ id: "extras", nome: "Outros botões", modo: "chamada" });
        const ordem = (p.tablet && p.tablet.ordem) || [];
        return l.sort((a, b) => (ordem.indexOf(a.id) + 1 || 99) - (ordem.indexOf(b.id) + 1 || 99));
    }
    function htmlTabletCfg(p, pode) {
        const pecas = pecasDoTablet(p);
        if (!pecas.length) return `<p class="suave">Adicione um fluxo para ver o tablet.</p>`;
        const t = p.tablet || {};
        const c = ctx(previaPostos(p));
        const linhas = pecas.map((x, i) => {
            const botoes = x.f ? Fluxos.botoesDoFluxo(p, x.f, c).filter(b => !b.interno) : [];
            return `<div class="pc-tab-linha" data-peca="${esc(x.id)}">
                <span class="pc-tab-ordem">${!pode ? `<button type="button" class="btn btn-mini btn-icone" data-pc="subirPeca" aria-label="Subir ${esc(x.nome)}" ${i === 0 ? "disabled" : ""}>↑</button><button type="button" class="btn btn-mini btn-icone" data-pc="descerPeca" aria-label="Descer ${esc(x.nome)}" ${i === pecas.length - 1 ? "disabled" : ""}>↓</button>` : ""}</span>
                <span class="pc-tab-nome"><b>${esc(x.nome)}</b>${botoes.map(b => `<label class="pc-tab-rotulo"><span class="suave">Botão</span><input type="text" data-campo="tNome" data-missao="${esc(b.missao)}" value="${esc((t.nomes || {})[b.missao] || "")}" placeholder="${esc(b.rotulo)}" maxlength="40" ${pode}></label>`).join("")}</span>
                <label class="rotina-check"><input type="checkbox" data-campo="tOculto" ${(t.ocultos || []).includes(x.id) ? "checked" : ""} ${pode}><span>Esconder do tablet</span></label>
                <label class="rotina-check"><input type="checkbox" data-campo="tGrande" ${(t.grandes || []).includes(x.id) ? "checked" : ""} ${pode}><span>Sempre grande</span></label>
            </div>`;
        }).join("");
        return `<div class="pc-tablet-cfg">${linhas}</div>
            <div class="pc-tablet-previa" aria-label="Prévia do tablet">${typeof TelaPosto !== "undefined" ? TelaPosto.htmlPrevia(Fluxos.vivo(Fluxos.normalizarPosto(p), c)) : ""}</div>`;
    }

    function htmlPainel(p, criando) {
        const pode = podeEditar() ? "" : "disabled";
        const salvo = !criando && Despacho.postos().find(x => x.id === selecionado);
        const alterado = criando || !salvo || JSON.stringify(paraComparar(salvo)) !== JSON.stringify(paraComparar(p));
        const usuarios = window.Nuvem && Nuvem.emNuvem()
            ? `<section class="pc-secao"><h3>Tablets</h3>${usuariosPosto.length ? `<div class="pc-checks">${usuariosPosto.map(u => `<label class="rotina-check"><input type="checkbox" data-usuario="${esc(u.id)}" ${(p.usuarios || []).includes(u.id) ? "checked" : ""} ${pode}><span>${esc(u.nome || u.email)}</span></label>`).join("")}</div>`
                : `<p class="suave">Nenhum usuário com papel Posto. Convide em Usuários (um por posto).</p>`}</section>` : "";
        const estacoes = opcoesEstacoes("posto", p.estacao);
        const fluxos = p.fluxos || [];
        const grupo = (sentido, titulo) => {
            const l = fluxos.map((f, i) => [f, i]).filter(([f]) => Fluxos.MODOS[f.modo]?.sentido === sentido);
            return l.length ? `<div class="pc-fluxos-grupo"><span class="pc-rot">${titulo}</span>${l.map(([f, i]) => htmlFluxo(p, f, i, pode)).join("")}</div>` : "";
        };
        const desativado = p.ativo === false;
        return `<section class="card pc-painel" data-painel-posto="${esc(criando ? "" : p.id)}">
            <div class="pc-topo">
                <div class="mt-titulo">
                    <input type="text" class="mt-nome" data-campo="nome" value="${esc(p.nome || "")}" placeholder="Nome do posto" maxlength="60" aria-label="Nome do posto" ${pode}>
                    <div class="mt-meta">
                        <label class="mt-meta-campo">ID <input type="text" data-campo="id" value="${esc(p.id)}" maxlength="16" class="mono pc-id" ${pode}></label>
                        <label class="mt-meta-campo">Estação <select data-campo="estacao" ${pode}>${options(estacoes, p.estacao, "— escolha —")}</select></label>
                        <span class="mt-estado ${alterado ? "ambar" : "verde"}">${criando ? "novo, ainda não salvo" : alterado ? "alterações não salvas" : "salvo"}</span>
                    </div>
                </div>
                <div class="mt-acoes">
                    ${!criando && !desativado ? `<button type="button" class="btn" data-pc="abrirTela">Abrir a tela do posto</button>` : ""}
                    ${podeEditar() ? `<details class="mt-mais"><summary class="btn btn-icone" aria-label="Mais" title="Mais"><svg class="icone" viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg></summary>
                        <div class="mt-mais-menu">${criando ? `<button type="button" class="perigo" data-pc="descartar">Descartar</button>`
                            : `<button type="button" data-pc="${desativado ? "reativar" : "desativar"}">${desativado ? "Reativar o posto" : "Desativar o posto"}</button><button type="button" class="perigo" data-pc="excluir">Excluir o posto</button>`}</div></details>` : ""}
                    ${podeEditar() ? `<button type="button" class="btn btn-primario" data-pc="salvar">Salvar</button>` : ""}
                </div>
            </div>
            ${desativado ? `<p class="mt-nota pc-aviso-desativado">Posto desativado: a estação dele saiu da planta ou deixou de ser “Posto de linha”. O tablet não pede nada; o histórico continua.</p>` : ""}
            <div class="pc-corpo">
                <section class="pc-secao pc-secao-fluxos"><h3>Fluxos <small class="suave">o material que chega e o que sai deste posto</small></h3>
                    ${fluxos.length ? grupo("chega", "Receber") + grupo("sai", "Enviar") : `<p class="suave">Nenhum fluxo ainda. Um fluxo é um caminho de material: a chapa que chega por troca de carrinho, a peça que sai para a solda, a sucata que vai para a caçamba.</p>`}
                    ${!pode && fluxos.length < Fluxos.LIMITE_FLUXOS ? `<button type="button" class="btn" data-pc="maisFluxo">+ Adicionar fluxo</button>` : ""}
                </section>
                <section class="pc-secao"><h3>Botões extras <small class="suave">chamam uma missão livre (Missões), para o que nenhum fluxo cobre</small></h3>${htmlExtras(p, pode)}</section>
                <section class="pc-secao pc-secao-tablet"><h3>Tablet <small class="suave">ordem dos cartões, nomes dos botões e a prévia</small></h3>${htmlTabletCfg(p, pode)}</section>
                <section class="pc-secao pc-lado">
                    <h3>Opções</h3>
                    <label class="rotina-check"><input type="checkbox" data-campo="permiteUrgente" ${p.permiteUrgente ? "checked" : ""} ${pode}><span>Aceita pedido urgente e linha parada (com o PIN de um líder)</span></label>
                    ${htmlExcecoes(p, pode)}
                    ${!criando && typeof Programacao !== "undefined" ? `<details class="pc-pessoas"><summary>Pessoas do posto e PIN pessoal</summary>${Programacao.htmlPessoas(Fluxos.vivo(Fluxos.normalizarPosto(p), ctx()), podeEditar())}</details>` : ""}
                </section>
                ${usuarios}
            </div>
        </section>`;
    }

    // Exceções do posto (0.40): o valor que vale só aqui, no lugar do de Regras › Operação
    function htmlExcecoes(p, pode) {
        if (typeof Configuracao === "undefined") return "";
        const ex = (p.excecoes || {}).urgentesPorTurno;
        const geral = Configuracao.valor("urgentesPorTurno");
        const o = Configuracao.origem("urgentesPorTurno", p);
        return `<div class="pc-excecoes"><span class="pc-rot">Exceção deste posto</span>
            <label class="mt-campo"><span>Urgentes por turno</span><input type="number" data-campo="exUrgentes" min="0" max="50" step="1" value="${ex && ex.v != null ? esc(ex.v) : ""}" placeholder="${esc(geral ? `${geral} (da operação)` : "sem limite (da operação)")}" ${pode}></label>
            <small class="suave">${o.origem === "posto" ? `deste posto · por ${esc(o.por || "alguém")}${o.em ? ` em ${new Date(o.em).toLocaleDateString("pt-BR")}` : ""} · vazio volta ao da operação` : "vazio = o valor de Regras › Operação · 0 = sem limite"}</small></div>`;
    }

    const paraComparar = p => {
        const n = Fluxos.normalizarPosto(p);
        return { id: n.id, nome: n.nome || "", estacao: n.estacao, ativo: n.ativo, permiteUrgente: Boolean(n.permiteUrgente), pinPessoal: Boolean(n.pinPessoal),
            usuarios: (n.usuarios || []).slice().sort(), fluxos: n.fluxos, tablet: n.tablet, excecoes: Object.fromEntries(Object.entries(n.excecoes || {}).map(([k, o]) => [k, o && o.v])),
            extras: (n.extras || []).map(b => ({ rotulo: b.rotulo || "", missao: b.missao || "", carga: b.carga || "", modelos: b.modelos || [], preferidos: b.preferidos || [], soEstes: Boolean(b.soEstes) })) };
    };

    function lerColagem(texto) {
        // uma linha por item: "PN; descrição; cor" (aceita tab ou vírgula; a cor é opcional)
        const cores = new Map(CORES_CARTAO.map(([k, r]) => [r.toLowerCase(), k]).concat(CORES_CARTAO.map(([k]) => [k, k])));
        return String(texto || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
            const c = l.split(/\t|;|,/).map(x => x.trim());
            const cor = cores.get((c[2] || c[1] || "").toLowerCase());
            return { pn: (c[0] || "").slice(0, 30), nome: (cores.has((c[1] || "").toLowerCase()) ? "" : c[1] || "").slice(0, 60), cor: cor || "branco" };
        }).filter(i => i.pn);
    }

    // Lê o painel (os campos que estão na tela) para o rascunho
    function lerPainel(painel) {
        if (!painel || !rascunho) return rascunho;
        const v = c => painel.querySelector(`.pc-topo [data-campo="${c}"], .pc-lado [data-campo="${c}"]`);
        const r = rascunho;
        if (v("nome")) r.nome = v("nome").value.trim();
        if (v("id")) r.id = v("id").value.trim();
        if (v("estacao")) { r.estacao = v("estacao").value; r.ponto = r.estacao; }
        if (v("permiteUrgente")) r.permiteUrgente = v("permiteUrgente").checked;
        const exU = painel.querySelector('[data-campo="exUrgentes"]');
        if (exU) {
            r.excecoes = Object.assign({}, r.excecoes || {});
            const t = exU.value.trim();
            if (t === "") delete r.excecoes.urgentesPorTurno;
            else {
                const n = Math.max(0, Math.min(50, Math.round(Number(t) || 0)));
                if (!r.excecoes.urgentesPorTurno || r.excecoes.urgentesPorTurno.v !== n)
                    r.excecoes.urgentesPorTurno = { v: n, por: (window.Nuvem && Nuvem.usuario && (Nuvem.usuario()?.nome || Nuvem.usuario()?.email)) || "este navegador", em: Date.now() };
            }
        }
        // fluxos abertos
        painel.querySelectorAll(".pc-fluxo[data-fluxo]").forEach(bloco => {
            const f = (r.fluxos || [])[Number(bloco.dataset.fluxo)];
            const corpo = bloco.querySelector(".pc-fluxo-corpo");
            if (!f || !corpo) return;
            const q = c => corpo.querySelector(`[data-campo="${c}"]`);
            if (q("fNome")) f.nome = q("fNome").value.trim();
            if (q("fDe")) f.de = q("fDe").value;
            if (q("fParaPosto")) f.paraPosto = q("fParaPosto").value;
            if (q("fPara")) f.para = q("fPara").value;
            if (q("fPrioridade")) f.prioridade = Number(q("fPrioridade").value);
            if (q("fEspera")) f.espera = q("fEspera").value;
            if (q("fSegundos")) f.segundos = Math.max(10, Math.min(900, Math.round(Number(q("fSegundos").value) || 60)));
            if (q("fCircuito")) f.circuito = q("fCircuito").value;
            if (q("fEncostoS")) { const s = q("fEncostoS").value.trim(); if (s === "") delete f.encostoS; else f.encostoS = Math.max(0, Math.min(60, Math.round(Number(s) || 0))); }
            if (q("fRetirada")) { const s = q("fRetirada").value; if (s === "") delete f.retiradaMin; else f.retiradaMin = Math.max(0, Math.min(240, Math.round(Number(s) || 0))); }
            const cs = [...corpo.querySelectorAll("[data-carrinho]")];
            if (cs.length) f.carrinhos = cs.map((l, i) => {
                const g = c => l.querySelector(`[data-campo="${c}"]`)?.value || "";
                const tag = Planta.normalizarRfid ? Planta.normalizarRfid(g("cTag")) : g("cTag").trim().toUpperCase();
                return { id: "C" + (i + 1), nome: g("cNome").trim() || `Carrinho ${i + 1}`, tag: tag ? String(tag).slice(0, 10) : "", vaga: g("cVaga") };
            });
            const pns = [...corpo.querySelectorAll("[data-pn]")];
            if (pns.length || Fluxos.MODOS[f.modo]?.viagem) f.partNumbers = pns.map(l => ({ pn: l.querySelector('[data-campo="pn"]').value.trim(), nome: l.querySelector('[data-campo="pnNome"]').value.trim(), cor: l.querySelector('[data-campo="pnCor"]').value }));
            lerQuemAtende(corpo, f);
        });
        // botões extras
        const linhas = [...painel.querySelectorAll(".pc-botoes [data-botao]")];
        r.extras = linhas.map(l => {
            const antes = (r.extras || [])[Number(l.dataset.botao)] || {};
            const b = { rotulo: l.querySelector('[data-campo="rotulo"]').value.trim(), missao: l.querySelector('[data-campo="missao"]').value };
            const carga = (l.querySelector('[data-campo="carga"]')?.value || "").trim().slice(0, 120);
            if (carga) b.carga = carga;
            if (l.querySelector(".pc-atende-corpo")) lerQuemAtende(l, b);
            else ["modelos", "preferidos", "soEstes", "esperaPreferidoS"].forEach(k => { if (antes[k] !== undefined && antes.missao === b.missao) b[k] = antes[k]; });
            return b;
        });
        // tablet
        const t = r.tablet = Object.assign({ ordem: [], nomes: {}, ocultos: [], grandes: [] }, r.tablet || {});
        const tl = [...painel.querySelectorAll(".pc-tab-linha[data-peca]")];
        if (tl.length) {
            t.ocultos = tl.filter(l => l.querySelector('[data-campo="tOculto"]')?.checked).map(l => l.dataset.peca);
            t.grandes = tl.filter(l => l.querySelector('[data-campo="tGrande"]')?.checked).map(l => l.dataset.peca);
            t.nomes = {};
            painel.querySelectorAll('[data-campo="tNome"]').forEach(i => { const s = i.value.trim(); if (s) t.nomes[i.dataset.missao] = s.slice(0, 40); });
        }
        r.usuarios = painel.querySelector("[data-usuario]") ? [...painel.querySelectorAll("[data-usuario]")].filter(c => c.checked).map(c => c.dataset.usuario) : (r.usuarios || []);
        return r;
    }

    function desenhar() {
        const caixa = document.getElementById("postosLista");
        if (!caixa) return;
        const lista = Despacho.postos();
        if (selecionado === null && lista.length) selecionado = lista[0].id;
        if (selecionado && selecionado !== "" && !lista.some(p => p.id === selecionado)) selecionado = lista[0]?.id || null;
        const criando = selecionado === "";
        if (!rascunho || (!criando && rascunho._de !== selecionado)) {
            const cru = (window.Nuvem ? Nuvem.postosCrus() : []).find(p => p.id === selecionado);
            rascunho = cru ? Object.assign(Fluxos.normalizarPosto(JSON.parse(JSON.stringify(cru))), { _de: cru.id }) : null;
            abertoAtende = new Set();
            abertos = new Set();
        }
        // não redesenha o painel por cima de quem está digitando
        const foco = document.activeElement;
        const painelAtual = caixa.querySelector(".pc-painel");
        const digitando = foco && painelAtual && painelAtual.contains(foco) && foco.matches("input[type=text], input[type=number], input:not([type])");
        const painel = rascunho ? htmlPainel(rascunho, criando) : `<section class="card pc-painel pc-painel-vazio"><h2>Nenhum posto</h2><p class="suave">Os postos nascem da planta: marque as estações com a função “Posto de linha” no editor da planta e publique. Depois, configure aqui os fluxos de cada posto.</p></section>`;
        if (digitando) {
            const l = caixa.querySelector(".pc-lista");
            if (l) { const d = document.createElement("div"); d.innerHTML = htmlLista(lista); ui.trocarHtml(l, d.firstElementChild.innerHTML, true); }
            return;
        }
        ui.trocarHtml(caixa, htmlLista(lista) + painel, true);
    }
    function redesenharPainel() {
        const caixa = document.getElementById("postosLista");
        const atual = caixa?.querySelector(".pc-painel");
        if (!atual || !rascunho) return desenhar();
        const d = document.createElement("div");
        d.innerHTML = htmlPainel(rascunho, selecionado === "");
        atual.replaceWith(d.firstElementChild);
    }

    async function abrir(id) {
        await carregarUsuarios();
        if (id) { selecionado = id; rascunho = null; }
        desenhar();
        // a planta publicada antes da 0.40 (ou numa aba sem permissão) ainda não gerou os postos
        if (!id) await sincronizarComPlanta(plantaPublicada(), false);
    }

    function sujo() {
        if (!rascunho) return false;
        if (selecionado === "") return true;
        const salvo = Despacho.postos().find(p => p.id === selecionado);
        return Boolean(salvo && JSON.stringify(paraComparar(salvo)) !== JSON.stringify(paraComparar(rascunho)));
    }
    async function selecionar(id) {
        const painel = document.querySelector("#postosLista .pc-painel");
        if (rascunho && painel) lerPainel(painel);
        if (sujo() && id !== selecionado && !(await ui.confirmar({ titulo: "Descartar alterações?", texto: `O posto ${rascunho.id || "novo"} tem mudanças não salvas.`, confirmar: "Descartar", perigo: true }))) return;
        selecionado = id;
        rascunho = null;
        desenhar();
    }

    /* ---------------- + Adicionar fluxo: três perguntas ---------------- */

    async function adicionarFluxo() {
        const planta = plantaPublicada();
        const est = Fluxos.estacao(planta, rascunho.estacao);
        const sentido = await ui.formulario({
            titulo: "Novo fluxo · 1 de 3", texto: "O material chega a este posto ou sai dele?", confirmar: "Continuar",
            campos: [{ nome: "sentido", rotulo: "Sentido", tipo: "radio", valor: "chega", opcoes: [
                ["chega", "Chega material", "o posto recebe: troca de carrinho, transferência, reposição por bandejas"],
                ["sai", "Sai material", "o posto manda: para outro posto ou para uma expedição"]] }]
        });
        if (!sentido) return;
        const modos = Fluxos.modosPara(sentido.sentido, est, modulosDaFrota());
        const bons = modos.filter(m => m.ok);
        const ruins = modos.filter(m => !m.ok);
        if (!bons.length) { ui.aviso(`Nenhum modo serve aqui: ${ruins.map(m => `${m.nome} (${m.motivo})`).join("; ")}.`, "aviso"); return; }
        const futuros = Object.values(Fluxos.MODOS_FUTUROS).map(m => `${m.nome} (Atta ${m.modulo}, em breve)`);
        const modo = await ui.formulario({
            titulo: "Novo fluxo · 2 de 3", texto: `Como o material ${sentido.sentido === "chega" ? "chega" : "sai"}?${ruins.length ? ` Não servem aqui: ${ruins.map(m => `${m.nome} (${m.motivo})`).join("; ")}.` : ""}${futuros.length ? ` Previstos: ${futuros.join(", ")}.` : ""}`,
            confirmar: "Continuar",
            campos: [{ nome: "modo", rotulo: "Modo", tipo: "radio", valor: bons[0].id, opcoes: bons.map(m => [m.id, m.nome, m.texto]) }]
        });
        if (!modo) return;
        const def = Fluxos.MODOS[modo.modo];
        let onde = null;
        if (def.de) {
            const sups = opcoesEstacoes("supermercado");
            if (!sups.length) { ui.aviso("A planta ainda não tem nenhuma estação de função “Supermercado”. Marque o supermercado no editor da planta e publique.", "aviso"); return; }
            onde = await ui.formulario({ titulo: "Novo fluxo · 3 de 3", texto: "De qual supermercado o material vem?", confirmar: "Criar o fluxo",
                campos: [{ nome: "de", rotulo: "Supermercado", opcoes: sups, valor: sups[0][0], largo: true }, { nome: "nome", rotulo: "Material (opcional)", valor: "", max: 40, placeholder: "Ex.: Chapa" }] });
        } else if (def.para === "posto") {
            const outros = Despacho.postos().filter(x => x.id !== rascunho.id && x.id !== selecionado && x.ativo !== false).map(x => [x.id, `${x.nome || x.id} (${x.id})`]);
            if (!outros.length) { ui.aviso("Não há outro posto ativo para receber. Crie o posto de destino primeiro (estação de função “Posto de linha”).", "aviso"); return; }
            onde = await ui.formulario({ titulo: "Novo fluxo · 3 de 3", texto: "Para qual posto o material vai?", confirmar: "Criar o fluxo",
                campos: [{ nome: "paraPosto", rotulo: "Posto de destino", opcoes: outros, valor: outros[0][0], largo: true }, { nome: "nome", rotulo: "Material (opcional)", valor: "", max: 40, placeholder: "Ex.: Peça estampada" }] });
        } else if (def.para === "expedicao") {
            const exps = opcoesEstacoes("expedicao");
            if (!exps.length) { ui.aviso("A planta ainda não tem nenhuma estação de função “Expedição”. Marque a expedição (ou a caçamba) no editor da planta e publique.", "aviso"); return; }
            onde = await ui.formulario({ titulo: "Novo fluxo · 3 de 3", texto: "Para qual expedição o material vai?", confirmar: "Criar o fluxo",
                campos: [{ nome: "para", rotulo: "Expedição", opcoes: exps, valor: exps[0][0], largo: true }, { nome: "nome", rotulo: "Material (opcional)", valor: "", max: 40, placeholder: "Ex.: Sucata" }] });
        }
        if (!onde) return;
        const todos = (window.Nuvem ? Nuvem.postosCrus() : []).filter(x => x.id !== rascunho._de).concat([rascunho]);
        const f = Fluxos.normalizarFluxo({
            id: Fluxos.novoIdFluxo(todos), modo: modo.modo, nome: onde.nome || "", de: onde.de, paraPosto: onde.paraPosto, para: onde.para,
            carrinhos: modo.modo === "troca" ? [{ nome: "Carrinho 1" }, { nome: "Carrinho 2" }] : undefined,
            segundos: modo.modo === "transferencia" && typeof Configuracao !== "undefined" ? Configuracao.valor("esperaTransfS") : undefined
        });
        rascunho.fluxos = (rascunho.fluxos || []).concat([f]);
        abertos.add(f.id);
        redesenharPainel();
        setTimeout(() => document.querySelector(`#postosLista [data-fluxo-id="${f.id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 30);
    }

    // 0.41: a Mira montou um fluxo pela conversa. Abre o posto com o fluxo novo no rascunho
    // (aberto e marcado), para a pessoa conferir e salvar. Nada muda antes do Salvar.
    // dados: { modo, nome, de, para, paraPosto, carrinhos }
    async function abrirComFluxo(idPosto, dados) {
        if (typeof mudarTela === "function") mudarTela("postos");
        await carregarUsuarios();
        const cru = (window.Nuvem ? Nuvem.postosCrus() : []).find(p => p.id === idPosto);
        if (!cru) return { ok: false, erro: `O posto ${idPosto} não existe.` };
        if (sujo() && selecionado !== idPosto && !(await ui.confirmar({ titulo: "Descartar alterações?", texto: `O posto ${rascunho.id || "novo"} tem mudanças não salvas.`, confirmar: "Descartar", perigo: true }))) return { ok: false, erro: "Ficou como estava." };
        selecionado = idPosto;
        if (!rascunho || rascunho._de !== idPosto) rascunho = Object.assign(Fluxos.normalizarPosto(JSON.parse(JSON.stringify(cru))), { _de: cru.id });
        if ((rascunho.fluxos || []).length >= Fluxos.LIMITE_FLUXOS) { desenhar(); return { ok: false, erro: `O posto já tem ${Fluxos.LIMITE_FLUXOS} fluxos.` }; }
        const modo = Fluxos.MODOS[dados.modo] ? dados.modo : "entre_postos";
        const todos = (window.Nuvem ? Nuvem.postosCrus() : []).filter(x => x.id !== rascunho._de).concat([rascunho]);
        const n = Math.max(1, Math.min(Fluxos.LIMITE_CARRINHOS, Number(dados.carrinhos) || 2));
        const f = Fluxos.normalizarFluxo({
            id: Fluxos.novoIdFluxo(todos), modo, nome: dados.nome || "", de: dados.de || "", paraPosto: dados.paraPosto || "", para: dados.para || "",
            carrinhos: modo === "troca" ? Array.from({ length: n }, (_, i) => ({ nome: `Carrinho ${i + 1}` })) : undefined,
            segundos: modo === "transferencia" && typeof Configuracao !== "undefined" ? Configuracao.valor("esperaTransfS") : undefined
        });
        f._daMira = true;
        rascunho.fluxos = (rascunho.fluxos || []).concat([f]);
        abertos = new Set([f.id]);
        desenhar();
        setTimeout(() => document.querySelector(`#postosLista [data-fluxo-id="${f.id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
        ui.aviso(`Fluxo ${f.id} montado pela Mira no posto ${cru.nome || cru.id}. Confira (as vagas dos carrinhos, os part numbers…) e salve.`, "aviso");
        return { ok: true, fluxo: f.id };
    }

    /* ---------------- salvar ---------------- */

    async function salvar() {
        const painel = document.querySelector("#postosLista .pc-painel");
        const p = JSON.parse(JSON.stringify(lerPainel(painel)));
        const idAntigo = selecionado || null;
        delete p._de;
        if (!/^[A-Za-z0-9_-]{1,16}$/.test(p.id)) { ui.aviso("ID do posto: até 16 letras, números, - ou _.", "aviso"); return; }
        if (!p.nome) { ui.aviso("Dê um nome ao posto.", "aviso"); return; }
        if (!p.estacao) { ui.aviso("Escolha a estação do posto (uma estação de função “Posto de linha”).", "aviso"); return; }
        const outros = Despacho.postos().filter(x => x.id !== idAntigo);
        if (outros.some(x => x.id === p.id)) { ui.aviso(`Já existe o posto ${p.id}.`, "aviso"); return; }
        const dono = outros.find(x => (x.estacao || x.ponto) === p.estacao && x.ativo !== false);
        if (dono) { ui.aviso(`A estação ${p.estacao} já é do posto ${dono.nome || dono.id}. Cada estação de linha tem um posto só.`, "aviso"); return; }
        // part numbers: sem linhas vazias nem repetidos
        (p.fluxos || []).forEach(f => {
            if (Array.isArray(f.partNumbers)) { const vistos = new Set(); f.partNumbers = f.partNumbers.filter(i => i.pn).filter(i => !vistos.has(i.pn) && vistos.add(i.pn)).slice(0, Fluxos.LIMITE_PNS); }
            // quem atende: automático (os modelos que servem) quando ninguém mudou
            if (!(f.modelos || []).length) { const m = modelosDoFluxo(p, f).map(x => x.id); if (m.length) f.modelos = m; }
        });
        p.extras = (p.extras || []).filter(b => b.missao || b.rotulo);
        const semMissao = p.extras.find(b => !b.missao);
        if (semMissao) { ui.aviso(`Escolha a missão livre do botão “${semMissao.rotulo}”.`, "aviso"); return; }
        p.extras.forEach(b => {
            if (!(b.modelos || []).length) { const m = modelosCompativeis(b.missao).map(x => x.id); if (m.length) b.modelos = m; }
            if (!b.rotulo) b.rotulo = Despacho.nomeMissao(b.missao);
        });
        const semQuem = typeof Modelos !== "undefined" && Modelos.disponiveis().length && p.extras.find(b => !(b.modelos || []).length);
        if (semQuem) { ui.aviso(`Nenhum modelo de Atta serve para a missão do botão “${semQuem.rotulo}”. Confira as estações da missão.`, "aviso"); return; }
        // a missão livre tem de terminar sem carga (senão o Atta nunca fica livre)
        const comCarga = p.extras.find(b => typeof MissoesTela !== "undefined" && MissoesTela.terminaCarregada && MissoesTela.terminaCarregada(b.missao));
        if (comCarga) { ui.aviso(`A missão ${comCarga.missao} (botão “${comCarga.rotulo}”) termina com carga: o Atta precisa descarregar antes de acabar.`, "aviso"); return; }
        p.botoes = p.extras;
        const probs = (p.fluxos || []).flatMap(f => Fluxos.problemasDoFluxo(p, f, ctx(previaPostos(p))).map(t => `${Fluxos.nomeFluxo(f)}: ${t}`));
        if (probs.length && !(await ui.confirmar({ titulo: "Salvar com pendências?", texto: `Falta: ${probs.slice(0, 4).join("; ")}${probs.length > 4 ? "…" : ""}. Os botões destes fluxos ficam fora do tablet até completar.`, confirmar: "Salvar assim" }))) return;
        try {
            if (await Nuvem.salvarPosto(p, idAntigo)) {
                selecionado = p.id;
                rascunho = null;
                ui.aviso(`Posto ${p.nome || p.id} salvo.`, "sucesso");
                desenhar();
                if (typeof Pendencias !== "undefined") Pendencias.atualizar();
            }
        } catch (e) {
            ui.aviso(`Não foi possível salvar o posto: ${Nuvem.traduzirErro(e)}`, "erro");
        }
    }

    async function mudarAtivo(ativo) {
        const cru = (window.Nuvem ? Nuvem.postosCrus() : []).find(x => x.id === selecionado);
        if (!cru) return;
        if (!ativo && !(await ui.confirmar({ titulo: "Desativar o posto", texto: `O tablet do ${cru.nome || cru.id} deixa de pedir. Os pedidos antigos continuam no histórico.`, confirmar: "Desativar", perigo: true }))) return;
        try {
            await Nuvem.salvarPosto(Object.assign({}, cru, { ativo }), cru.id);
            rascunho = null; desenhar();
            ui.aviso(ativo ? "Posto reativado." : "Posto desativado.", "sucesso");
        } catch (e) { ui.aviso(Nuvem.traduzirErro(e), "erro"); }
    }

    async function novoPosto() {
        const planta = plantaPublicada();
        const usadas = new Set(Despacho.postos().map(p => p.estacao || p.ponto));
        const livres = Fluxos.estacoesDe(planta, "posto").filter(e => !usadas.has(e.id)).map(e => [e.id, e.nome ? `${e.nome} (${e.id})` : e.id]);
        if (!livres.length) { ui.aviso("Toda estação de função “Posto de linha” já tem posto. Para um posto novo, crie a estação no editor da planta e publique: o posto nasce sozinho.", "info"); return; }
        const v = await ui.formulario({ titulo: "Novo posto", texto: "Escolha a estação de linha. O posto ganha o nome dela (dá para mudar).", confirmar: "Criar",
            campos: [{ nome: "estacao", rotulo: "Estação", opcoes: livres, valor: livres[0][0], largo: true }] });
        if (!v) return;
        await selecionar("");
        if (selecionado !== "") return;
        const e = Fluxos.estacao(planta, v.estacao);
        const ids = new Set(Despacho.postos().map(p => p.id));
        let id = String(e.id).slice(0, 16);
        for (let k = 2; ids.has(id); k++) id = (String(e.id).slice(0, 13) + "-" + k).slice(0, 16);
        rascunho = Fluxos.normalizarPosto({ id, nome: e.nome || e.id, estacao: e.id, fluxos: [], botoes: [], usuarios: [], permiteUrgente: false });
        desenhar();
    }

    async function adicionarExemplos() {
        if (typeof PlantaExemplo === "undefined" || !PlantaExemplo.postos) return;
        const idsMissoes = new Set((missoes || []).map(m => m.id));
        const novasMissoes = PlantaExemplo.missoes().filter(m => !idsMissoes.has(m.id));
        const idsPostos = new Set(Despacho.postos().map(p => p.id));
        const novosPostos = PlantaExemplo.postos().filter(p => !idsPostos.has(p.id));
        if (!novasMissoes.length && !novosPostos.length) { ui.aviso("As missões e os postos de exemplo já estão aqui (mesmos IDs).", "info"); return; }
        const planta = plantaPublicada();
        const faltam = ["KITS", "SUB1", "PR1", "SOLDA", "EXPED", "CNC1", "INSP", "MONT", "SUPER"].filter(id => !(planta.estacoes || []).some(e => e.id === id));
        const texto = [
            novasMissoes.length ? `Missões livres: ${novasMissoes.map(m => m.id).join(", ")}.` : "",
            novosPostos.length ? `Postos: ${novosPostos.map(p => `${p.id} ${p.nome}`).join(", ")}.` : "",
            "Nada do que já existe é trocado (IDs repetidos ficam de fora).",
            faltam.length ? `Atenção: sua planta não tem ${faltam.slice(0, 4).join(", ")}${faltam.length > 4 ? "…" : ""}; os exemplos só funcionam na metalúrgica de exemplo (Planta › Exemplo).` : ""
        ].filter(Boolean).join(" ");
        if (!await ui.confirmar({ titulo: "Adicionar exemplos", texto, confirmar: "Adicionar" })) return;
        if (novasMissoes.length) {
            missoes.push(...novasMissoes);
            salvarMissoesNoNavegador();
            if (typeof renderizarListaMissoes === "function") renderizarListaMissoes();
        }
        try { if (novosPostos.length) await Nuvem.salvarPostos(novosPostos); } catch (e) { ui.aviso(`Postos: ${Nuvem.traduzirErro(e)}`, "erro"); }
        ui.aviso(`Adicionado: ${novasMissoes.length} missão(ões) e ${novosPostos.length} posto(s).`, "sucesso");
        desenhar();
    }

    /* ---------------- eventos do cadastro ---------------- */

    document.addEventListener("change", e => {
        const painel = e.target.closest("#postosLista .pc-painel");
        if (!painel || !rascunho) return;
        const c = e.target.dataset.campo;
        lerPainel(painel);
        const linha = e.target.closest("[data-botao]");
        if (c === "missao" && linha) {
            const b = rascunho.extras[Number(linha.dataset.botao)];
            if (b) { delete b.modelos; delete b.preferidos; delete b.soEstes; if (!b.rotulo) b.rotulo = Despacho.nomeMissao(b.missao); }
        }
        if (["missao", "modelo", "preferido", "estacao", "fDe", "fParaPosto", "fPara", "fEspera", "cVaga", "cTag", "pnCor", "tOculto", "tGrande", "fNome", "fCircuito"].includes(c)) redesenharPainel();
        else { const est = painel.querySelector(".mt-estado"); if (est && selecionado !== "") { est.textContent = "alterações não salvas"; est.className = "mt-estado ambar"; } }
    });
    document.addEventListener("input", e => {
        if (e.target.id === "pcBusca") { const caixa = document.querySelector("#postosLista .pc-lista"); if (caixa) { const d = document.createElement("div"); d.innerHTML = htmlLista(Despacho.postos()); caixa.querySelector(".pc-itens").innerHTML = d.querySelector(".pc-itens").innerHTML; } return; }
        const painel = e.target.closest("#postosLista .pc-painel");
        if (painel && rascunho && selecionado !== "") { const est = painel.querySelector(".mt-estado"); if (est) { est.textContent = "alterações não salvas"; est.className = "mt-estado ambar"; } }
    });

    document.addEventListener("click", async e => {
        if (!e.target.closest("#postos")) return;
        const item = e.target.closest("[data-pc-posto]");
        if (item) { selecionar(item.dataset.pcPosto); return; }
        const fi = e.target.closest("[data-pc-filtro]");
        if (fi) { filtro = fi.dataset.pcFiltro; desenhar(); return; }
        const b = e.target.closest("[data-pc]");
        if (!b) return;
        const acao = b.dataset.pc;
        const painel = b.closest(".pc-painel");
        if (acao === "novo") { novoPosto(); return; }
        if (acao === "exemplos") { b.closest("details")?.removeAttribute("open"); adicionarExemplos(); return; }
        if (acao === "irAlmox") { mudarTela("almoxarifado"); return; }
        if (!painel || !rascunho) return;
        lerPainel(painel);
        const bloco = b.closest(".pc-fluxo[data-fluxo]");
        const f = bloco ? rascunho.fluxos[Number(bloco.dataset.fluxo)] : null;
        if (acao === "maisFluxo") { adicionarFluxo(); return; }
        if (acao === "abrirFluxo" && f) { if (abertos.has(f.id)) abertos.delete(f.id); else abertos.add(f.id); redesenharPainel(); return; }
        if (acao === "tirarFluxo" && f) {
            if (!(await ui.confirmar({ titulo: "Tirar o fluxo", texto: `Tirar o fluxo “${Fluxos.nomeFluxo(f)}” (${Fluxos.MODOS[f.modo].nome})? Os pedidos antigos dele continuam no histórico.`, confirmar: "Tirar", perigo: true }))) return;
            rascunho.fluxos = rascunho.fluxos.filter(x => x !== f);
            abertos.delete(f.id);
            redesenharPainel(); return;
        }
        if (acao === "programar" && f) {
            if (sujo() && !(await ui.confirmar({ titulo: "Programar sem salvar?", texto: "O posto tem mudanças não salvas. A programação usa o que está salvo.", confirmar: "Ir assim" }))) return;
            const missao = f.modo === "troca" ? Programacao.TROCA : Fluxos.botoesDoFluxo(rascunho, f, ctx()).filter(x => !x.interno)[0]?.missao;
            if (missao) Programacao.editar(rascunho.id, missao);
            return;
        }
        if (acao === "maisCarrinho" && f) { f.carrinhos = (f.carrinhos || []).concat([{ id: "C" + ((f.carrinhos || []).length + 1), nome: `Carrinho ${(f.carrinhos || []).length + 1}`, vaga: "", tag: "" }]).slice(0, Fluxos.LIMITE_CARRINHOS); redesenharPainel(); return; }
        if (acao === "tirarCarrinho" && f) {
            const i = Number(b.closest("[data-carrinho]").dataset.carrinho);
            f.carrinhos.splice(i, 1);
            f.carrinhos.forEach((c, k) => { c.id = "C" + (k + 1); if (/^Carrinho \d+$/.test(c.nome)) c.nome = `Carrinho ${k + 1}`; });
            redesenharPainel(); return;
        }
        if (acao === "maisPn" && f) {
            f.partNumbers = (f.partNumbers || []).concat([{ pn: "", nome: "", cor: "amarelo" }]).slice(0, Fluxos.LIMITE_PNS);
            redesenharPainel();
            setTimeout(() => { const l = [...document.querySelectorAll(`#postosLista [data-fluxo-id="${f.id}"] [data-pn] [data-campo="pn"]`)].pop(); l?.focus(); }, 30);
            return;
        }
        if (acao === "tirarPn" && f) { f.partNumbers.splice(Number(b.closest("[data-pn]").dataset.pn), 1); redesenharPainel(); return; }
        if (acao === "colarPns" && f) {
            const v = await ui.formulario({ titulo: "Colar part numbers", texto: "Uma linha por item: part number; descrição; cor (a cor é opcional). Dá para colar direto de uma planilha.", confirmar: "Adicionar",
                campos: [{ nome: "lista", rotulo: "Lista", tipo: "textarea", valor: "", largo: true, placeholder: "3922907; Anel de retenção; amarelo\n5541120; Bucha 12 mm; rosa" }] });
            if (!v) return;
            const novos = lerColagem(v.lista);
            if (!novos.length) { ui.aviso("Nenhum part number na lista.", "aviso"); return; }
            const atuais = (f.partNumbers || []).filter(i => i.pn);
            const tem = new Set(atuais.map(i => i.pn));
            f.partNumbers = atuais.concat(novos.filter(i => !tem.has(i.pn))).slice(0, Fluxos.LIMITE_PNS);
            ui.aviso(`${f.partNumbers.length - atuais.length} part numbers adicionados.`, "sucesso");
            redesenharPainel();
            return;
        }
        if (acao === "maisBotao") { rascunho.extras = (rascunho.extras || []).concat([{ rotulo: "", missao: "" }]); redesenharPainel(); return; }
        if (acao === "tirarBotao") { rascunho.extras.splice(Number(b.closest("[data-botao]").dataset.botao), 1); abertoAtende = new Set([...abertoAtende].filter(k => !k.startsWith("b:"))); redesenharPainel(); return; }
        if (acao === "atende") {
            const k = b.closest("[data-atende]").dataset.atende;
            if (abertoAtende.has(k)) abertoAtende.delete(k);
            else {
                abertoAtende.add(k);
                const alvo = k.startsWith("f:") ? rascunho.fluxos.find(x => x.id === k.slice(2)) : rascunho.extras[Number(k.slice(2))];
                if (alvo && !(alvo.modelos || []).length) alvo.modelos = (k.startsWith("f:") ? modelosDoFluxo(rascunho, alvo) : modelosCompativeis(alvo.missao)).map(m => m.id);
            }
            redesenharPainel(); return;
        }
        if (acao === "subirPeca" || acao === "descerPeca") {
            const id = b.closest("[data-peca]").dataset.peca;
            const ordem = pecasDoTablet(rascunho).map(x => x.id);
            const i = ordem.indexOf(id), j = acao === "subirPeca" ? i - 1 : i + 1;
            if (i < 0 || j < 0 || j >= ordem.length) return;
            [ordem[i], ordem[j]] = [ordem[j], ordem[i]];
            rascunho.tablet = Object.assign({}, rascunho.tablet || {}, { ordem });
            redesenharPainel(); return;
        }
        if (acao === "salvar") return salvar();
        if (acao === "descartar") { selecionado = Despacho.postos()[0]?.id || null; rascunho = null; desenhar(); return; }
        if (acao === "desativar" || acao === "reativar") { b.closest("details")?.removeAttribute("open"); mudarAtivo(acao === "reativar"); return; }
        if (acao === "excluir") {
            const id = selecionado;
            b.closest("details")?.removeAttribute("open");
            if (!await ui.confirmar({ titulo: "Excluir posto", texto: `Excluir o posto ${id}? Os pedidos antigos dele continuam no histórico. Se a estação continuar na planta como “Posto de linha”, ele nasce de novo (vazio) na próxima publicação.`, confirmar: "Excluir", perigo: true })) return;
            try { await Nuvem.removerPosto(id); selecionado = null; rascunho = null; desenhar(); } catch (erro) { ui.aviso(Nuvem.traduzirErro(erro), "erro"); }
            return;
        }
        if (acao === "abrirTela") TelaPosto.abrir([selecionado]);
    });
    // PIN do líder no modo local: fica em Configurações (0.38)
    document.getElementById("pinLiderLocal")?.addEventListener("change", e => {
        const v = e.target.value.trim();
        if (!/^[0-9]{4,8}$/.test(v)) { ui.aviso("O PIN tem de 4 a 8 números.", "aviso"); e.target.value = Despacho.pinLocal(); return; }
        try { localStorage.setItem("pinLiderLocal", v); } catch (erro) { /* ignora */ }
        ui.aviso("PIN do líder (modo local) salvo neste navegador.", "sucesso");
    });
    function mostrarPinLocal() {
        const pin = document.getElementById("postosPinLocal");
        if (!pin) return;
        pin.hidden = Boolean(window.Nuvem && Nuvem.emNuvem());
        const campo = document.getElementById("pinLiderLocal");
        if (campo && document.activeElement !== campo) campo.value = Despacho.pinLocal();
    }
    setTimeout(mostrarPinLocal, 0);
    window.aoMudarPostos = () => {
        if (document.getElementById("postos")?.classList.contains("ativa") && selecionado !== "") {
            if (!sujo()) rascunho = null;
            desenhar();
        }
        TelaPosto.desenhar();
    };

    // 0.40: ao publicar a planta, cada estação "Posto de linha" sem posto ganha um (vazio);
    // o posto cuja estação saiu (ou mudou de função) fica desativado, com o histórico.
    let sincronizando = false;
    async function sincronizarComPlanta(planta, mostrar) {
        if (!window.Nuvem || typeof Fluxos === "undefined" || !planta || sincronizando) return;
        const crus = Nuvem.postosCrus().map(p => Fluxos.normalizarPosto(p));
        const r = Fluxos.aoPublicar(planta, crus);
        if (!r.novos.length && !r.desativar.length && !r.reativar.length) return;
        if (Nuvem.emNuvem() && !Nuvem.pode("administrar")) {
            if (mostrar) ui.aviso(`${r.novos.length ? `${r.novos.length} estação(ões) de linha sem posto` : "Postos a atualizar"}: um administrador abre Operação › Postos para concluir.`, "info");
            return;
        }
        const mudar = r.novos.concat(r.desativar.map(id => Object.assign({}, crus.find(p => p.id === id), { ativo: false })))
            .concat(r.reativar.map(id => Object.assign({}, crus.find(p => p.id === id), { ativo: true })));
        sincronizando = true;
        try { await Nuvem.salvarPostos(mudar); }
        catch (e) { ui.aviso(`Os postos da planta não foram atualizados: ${Nuvem.traduzirErro(e)}`, "erro"); return; }
        finally { sincronizando = false; }
        if (!mostrar) return;
        const nomes = ids => ids.map(id => { const p = crus.find(x => x.id === id) || r.novos.find(x => x.id === id); return p ? p.nome || p.id : id; }).join(", ");
        const partes = [];
        if (r.novos.length) partes.push(`${r.novos.length} posto${r.novos.length > 1 ? "s" : ""} novo${r.novos.length > 1 ? "s" : ""}: ${r.novos.map(p => p.nome || p.id).join(", ")}. Falta dizer os fluxos de cada um.`);
        if (r.desativar.length) partes.push(`Desativado${r.desativar.length > 1 ? "s" : ""} (a estação saiu da planta ou deixou de ser posto de linha): ${nomes(r.desativar)}. O histórico continua.`);
        if (r.reativar.length) partes.push(`Reativado${r.reativar.length > 1 ? "s" : ""}: ${nomes(r.reativar)}.`);
        if (!r.novos.length) { ui.aviso(partes.join(" "), "info"); return; }
        if (await ui.confirmar({ titulo: "Postos da planta", texto: partes.join("\n\n"), confirmar: "Configurar agora", cancelar: "Depois" })) {
            filtro = "sem";
            if (typeof mudarTela === "function") mudarTela("postos");
            setTimeout(() => abrir(r.novos[0].id), 30);
        }
    }
    // a estação mudou de ID no editor da planta: o posto e os fluxos acompanham
    async function renomearEstacao(antigo, novo) {
        if (!window.Nuvem || typeof Fluxos === "undefined" || (Nuvem.emNuvem() && !Nuvem.pode("administrar"))) return;
        const troca = v => (v === antigo ? novo : v);
        const mudados = [];
        Nuvem.postosCrus().forEach(p0 => {
            const p = JSON.parse(JSON.stringify(p0));
            const antes = JSON.stringify(p);
            if (p.estacao) p.estacao = troca(p.estacao);
            if (p.ponto) p.ponto = troca(p.ponto);
            (p.fluxos || []).forEach(f => {
                ["de", "para"].forEach(k => { if (f[k]) f[k] = troca(f[k]); });
                (f.carrinhos || []).forEach(c => { if (c.vaga) c.vaga = troca(c.vaga); });
            });
            if (JSON.stringify(p) !== antes) mudados.push(p);
        });
        if (!mudados.length) return;
        try { await Nuvem.salvarPostos(mudados); } catch (e) { ui.aviso(`Os postos não acompanharam a troca de ${antigo} para ${novo}: ${Nuvem.traduzirErro(e)}`, "erro"); }
    }

    return { abrir, desenhar, modelosCompativeis, modulosDaMissao, sincronizarComPlanta, renomearEstacao, abrirComFluxo };
})();

/* ============================================================
   TELA DO POSTO (tablet)
   ============================================================ */

// carrinho visto de lado: número grande, caixas KLT (cheio, pela metade ou vazio)
function desenhoCarrinho(n, estado, pequeno) {
    const caixas = estado === "cheio" || estado === "voltando" ? 6 : estado === "uso" ? 2 : 0;
    const pos = [[22, 62], [52, 62], [82, 62], [22, 28], [52, 28], [82, 28]];   // de baixo para cima
    const fantasma = estado === "fora" || estado === "indo";
    return `<svg viewBox="0 0 120 112" class="tp-carro ${fantasma ? "fantasma" : ""} ${pequeno ? "pequeno" : ""}" aria-hidden="true">
        <rect x="10" y="14" width="100" height="72" rx="6" class="c-quadro"/>
        <path d="M10 46h100" class="c-prateleira"/>
        ${pos.slice(0, caixas).map(([x, y]) => `<rect x="${x - 7}" y="${y - 6}" width="26" height="18" rx="3" class="c-caixa"/>`).join("")}
        <path d="M20 86v12M100 86v12" class="c-perna"/><circle cx="20" cy="102" r="6" class="c-roda"/><circle cx="100" cy="102" r="6" class="c-roda"/>
        <circle cx="16" cy="16" r="15" class="c-num-fundo"/><text x="16" y="23" class="c-num">${n}</text>
    </svg>`;
}

const TelaPosto = (function () {
    "use strict";
    const esc = t => escaparHtml(t);
    let abertos = null;          // ids (prévia aberta pelo admin/operador)
    let aba = null;
    let pinAberto = null;        // { titulo, aoConfirmar(pin) }
    let pinDigitado = "";
    const avisados = new Set();  // pedidos cuja chegada já foi avisada
    const juntos = new Set();    // "posto|botão" com "na mesma viagem" marcado (a tela redesenha a cada segundo)
    let travaTela = null;
    let laco = null;
    const adiadas = new Map();   // confirmações deixadas para depois: chave -> até quando
    const tocadas = new Set();   // confirmações que já tocaram o som
    let avisoAberto = null;      // { titulo, texto, ate }
    const passagens = {};        // posto -> último momento em que um Atta esteve lá (transferência)

    const ehTablet = () => Boolean(window.Nuvem && Nuvem.emNuvem() && Nuvem.papel() === "posto");
    const precisaPin = () => Boolean(window.Nuvem && Nuvem.emNuvem() && !Nuvem.pode("urgente"));
    const relativo = ms => (typeof tempoRelativo === "function" ? tempoRelativo(ms) : "");

    function meusPostos() {
        const todos = Despacho.postos();
        if (ehTablet()) {
            const eu = Nuvem.usuario()?.id;
            return todos.filter(p => (p.usuarios || []).includes(eu));
        }
        let ids = abertos;
        if (!ids) { try { ids = JSON.parse(sessionStorage.getItem("postosAbertos") || "null"); } catch (e) { ids = null; } }
        const lista = ids ? todos.filter(p => ids.includes(p.id)) : todos.slice(0, 1);
        return lista.length ? lista : todos.slice(0, 1);
    }

    function abrir(ids) {
        if (ids) {
            // 0.42.1: trocou de posto (o painel da demonstração): a faixa "chegou" era do outro
            if (JSON.stringify(ids) !== JSON.stringify(abertos)) { const f = document.getElementById("postoChegada"); if (f) { f.hidden = true; clearTimeout(f._t); } }
            abertos = ids;
            try { sessionStorage.setItem("postosAbertos", JSON.stringify(ids)); } catch (e) { /* ignora */ }
        }
        if (!document.getElementById("posto")?.classList.contains("ativa")) { mudarTela("posto"); return; }
        document.body.classList.add("tela-posto");
        manterTelaLigada();
        desenhar();
        if (!laco) laco = setInterval(() => {
            if (!document.getElementById("posto")?.classList.contains("ativa")) {
                clearInterval(laco); laco = null;
                document.body.classList.remove("tela-posto");
                return;
            }
            desenhar();
        }, 1000);
    }

    async function manterTelaLigada() {
        try {
            if (navigator.wakeLock && !travaTela) {
                travaTela = await navigator.wakeLock.request("screen");
                travaTela.addEventListener("release", () => { travaTela = null; });
            }
        } catch (e) { /* sem suporte ou sem permissão */ }
    }
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && document.getElementById("posto")?.classList.contains("ativa")) manterTelaLigada();
    });

    function nosDe(ponto) {
        if (!ponto) return new Set();
        const c = Planta.candidatosDestino(plantaPublicada(), ponto);
        return new Set((c?.nos || []).map(n => n.id).concat([ponto]));
    }
    function nosDoPosto(posto) {
        const s = nosDe(posto.ponto);
        (posto.carrinhos || []).forEach(c => nosDe(c.vaga).forEach(n => s.add(n)));
        return s;
    }

    // Botão B pode ir na mesma viagem do botão A (começa onde A termina)?
    function botaoJunto(posto, a) {
        const planta = plantaPublicada();
        const ma = Despacho.nomeMissao && obterMissaoPorId(a.missao);
        if (!ma) return null;
        const inicio = (ma.etapas || []).find(e => e.tipo === "IR_PARA");
        const cand = inicio ? Planta.candidatosDestino(planta, inicio.destino) : null;
        const partida = cand?.nos?.[0];
        if (!partida) return null;
        const pa = Despachante.prever(planta, ma, partida.id, partida.orientacaoChegada ?? 0);
        if (!pa.ok) return null;
        for (const b of posto.botoes || []) {
            if (b === a || b.missao === a.missao || b.interno) continue;
            const mb = obterMissaoPorId(b.missao);
            if (!mb) continue;
            const pb = Despachante.prever(planta, mb, pa.fim, null);
            if (pb.ok && pb.vazia) return b;
        }
        return null;
    }

    function posicaoNaFila(p) {
        const pend = Despachante.ordenar(Despacho.lista().filter(x => x.estado === "pendente"), Date.now(), {});
        const i = pend.findIndex(x => x.id === p.id);
        return i >= 0 ? i + 1 : null;
    }

    function statusPedido(p, posto) {
        const agv = p.agv ? agvs[p.agv] : null;
        if (p.estado === "preparando") {
            if (p.falta) return { titulo: "Falta material no almoxarifado", detalhe: p.falta, cor: "vermelho", falta: true };
            const adiado = p.adiadoAte && p.adiadoAte > Date.now();
            return { titulo: "No almoxarifado", detalhe: adiado ? `sendo preparado · previsto ${new Date(p.adiadoAte).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "sendo preparado", cor: p.parada ? "vermelho" : "ambar" };
        }
        if (p.estado === "pendente") {
            const n = posicaoNaFila(p);
            const marca = p.parada ? "linha parada" : p.urgente ? "urgente" : "";
            return { titulo: "Esperando um Atta", detalhe: n ? `${n}º na fila${marca ? " · " + marca : ""}` : marca, cor: p.urgente || p.parada ? "vermelho" : "cinza" };
        }
        const chegou = agv && nosDoPosto(posto).has(agv.pontoAtual) && p.estado === "em_execucao";
        if (chegou) return { titulo: `Atta ${p.agv} chegou`, detalhe: "no posto", cor: "verde", chegou: true };
        const f = Despacho.faltam(p);
        return {
            titulo: p.estado === "atribuido" && agv && MISSAO_OCUPADA.includes(agv.estadoMissao) && agv.missaoAtual !== p.missao
                ? `Atta ${p.agv} vem em seguida` : `Atta ${p.agv} a caminho`,
            detalhe: f != null ? `cerca de ${Despacho.textoTempo(f)}` : "", cor: "azul", faltam: f
        };
    }

    /* ---------------- ações raras: no "mais" de cada botão ---------------- */

    function htmlMais(itens) {
        if (!itens.length) return "";
        return `<details class="tp-mais"><summary aria-label="Mais opções" title="Mais"><svg class="icone" viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg></summary><div class="tp-mais-menu">${itens.join("")}</div></details>`;
    }
    function acoesPedido(aberto, posto, i) {
        const it = [];
        if (aberto && ["pendente", "preparando"].includes(aberto.estado) && posto.permiteUrgente && !aberto.urgente && (precisaPin() || !window.Nuvem || Nuvem.pode("urgente") || Nuvem.pode("pedir")))
            it.push(`<button type="button" data-posto="urgente" data-id="${aberto.id}">Tornar urgente</button>`);
        if (aberto && ["pendente", "preparando"].includes(aberto.estado)) it.push(`<button type="button" data-posto="cancelar" data-id="${aberto.id}">Cancelar o pedido</button>`);
        if (aberto) it.push(`<button type="button" data-posto="maisUm" data-posto-id="${esc(posto.id)}" data-botao="${i}">Pedir mais um</button>`);
        else if (posto.permiteUrgente) it.push(`<button type="button" data-posto="pedirUrgente" data-posto-id="${esc(posto.id)}" data-botao="${i}">Pedir como urgente</button>`);
        const b = posto.botoes[i];
        if (b && typeof Programacao !== "undefined" && Programacao.acoesTablet) it.push(...Programacao.acoesTablet(posto, b, i, b.missao));
        return it;
    }
    const linhaAuto = (posto, b, i) => (typeof Programacao !== "undefined" ? Programacao.htmlTablet(posto, b, i) : "");

    /* ---------------- CHAMADA: botões grandes com o desenho do módulo ---------------- */

    const rotuloDe = (posto, b) => (posto.tablet && posto.tablet.nomes && posto.tablet.nomes[b.missao]) || b.rotulo;
    function htmlChamada(posto, pedidos, lista) {
        const ativos = pedidos.filter(p => Despacho.ESTADOS_ATIVOS.includes(p.estado));
        const recentes = pedidos.filter(p => p.estado === "concluido" && Date.now() - (p.concluidoEm || 0) < 60000);
        const guardados = typeof Despacho.guardados === "function" ? Despacho.guardados().filter(g => g.posto === posto.id) : [];
        const botoes = lista || (posto.botoes || []).filter(b => !b.interno);
        return botoes.map(b0 => {
            const i = posto.botoes.indexOf(b0);
            const b = Object.assign({}, b0, { rotulo: rotuloDe(posto, b0) });
            const aberto = ativos.filter(p => p.missao === b.missao).sort((x, y) => y.id - x.id)[0];
            const guardado = guardados.filter(g => g.missao === b.missao).sort((x, y) => y.em - x.em)[0];
            const missao = obterMissaoPorId(b.missao);
            const mods = Postos.modulosDaMissao(b.missao);
            const ico = ICONE_MODULO[mods.length === 1 ? mods[0] : ""] || ICONE_MODULO[""];
            if (guardado && !aberto) {
                const tit = guardado.tipo === "linha_parada" ? "Linha parada guardada" : guardado.urgente ? "Urgente guardado neste tablet" : "Guardado neste tablet";
                return `<div class="tp-cartao ${guardado.urgente ? "vermelho" : "cinza"}"><span class="tp-cartao-icone">${ico}</span><div class="tp-cartao-txt"><b>${esc(b.rotulo)}</b><span>${tit}</span>
                    <small>Sem internet: sai sozinho quando a conexão voltar · pedido ${relativo(guardado.em)}</small></div></div>`;
            }
            if (aberto) {
                const s = statusPedido(aberto, posto);
                return `<div class="tp-cartao ${s.cor} ${s.chegou ? "chegou" : ""}" data-pedido="${aberto.id}">
                    <span class="tp-cartao-icone">${ico}</span>
                    <div class="tp-cartao-txt"><b>${esc(b.rotulo)} <span class="suave mono">#${aberto.id}</span>${aberto.origem === "programado" ? ` <span class="posto-tag-auto">automático</span>` : ""}</b>
                        <span class="tp-status">${esc(s.titulo)}</span><small>${esc(s.detalhe)}${aberto.carga ? " · " + esc(aberto.carga) : ""}</small></div>
                    ${htmlMais(acoesPedido(aberto, posto, i))}
                </div>${linhaAuto(posto, b, i)}`;
            }
            const entregue = recentes.filter(p => p.missao === b.missao).sort((x, y) => y.id - x.id)[0];
            const junto = botaoJunto(posto, b);
            return `<div class="tp-bloco">
                <button type="button" class="tp-botao" data-posto="pedir" data-posto-id="${esc(posto.id)}" data-botao="${i}" ${missao ? "" : "disabled"}>
                    <span class="tp-botao-icone">${ico}</span>
                    <span class="tp-botao-txt"><b>${esc(b.rotulo)}</b><small>${missao ? esc(missao.nome || b.missao) : "missão não encontrada"}${entregue ? ` · entregue ${relativo(entregue.concluidoEm)}` : ""}</small></span>
                </button>
                ${htmlMais(acoesPedido(null, posto, i))}
                ${linhaAuto(posto, b, i)}
                ${junto ? `<label class="posto-junto"><input type="checkbox" data-junto="${esc(posto.id)}|${i}" ${juntos.has(posto.id + "|" + i) ? "checked" : ""}><span>+ ${esc(junto.rotulo)} na mesma viagem</span></label>` : ""}
            </div>`;
        }).join("") || `<p class="suave">Sem botões. Configure em Operação › Postos.</p>`;
    }

    /* ---------------- TROCA: os carrinhos que revezam (1 a 4) ---------------- */

    function lerEmUso() { try { return JSON.parse(localStorage.getItem("trocaEmUso") || "{}"); } catch (e) { return {}; } }
    function gravarEmUso(posto, carrinho) {
        const x = lerEmUso(); x[posto] = carrinho;
        try { localStorage.setItem("trocaEmUso", JSON.stringify(x)); } catch (e) { /* ignora */ }
        if (typeof Programacao !== "undefined" && Programacao.definirCarrinho) Programacao.definirCarrinho(posto, carrinho);
    }
    function emUsoDe(posto) {
        const prog = typeof Programacao !== "undefined" && Programacao.carrinhoAtual ? Programacao.carrinhoAtual(posto.id) : "";
        return prog || lerEmUso()[posto.id] || posto.carrinhos?.[0]?.id || "C1";
    }

    // Onde está cada carrinho, pelos pedidos (levar vazio / trazer cheio)
    function estadoCarrinho(posto, c, pedidos) {
        const meus = pedidos.filter(p => p.missao === c.missao || p.missao === c.devolver).sort((a, b) => b.id - a.id);
        const ult = meus[0];
        if (!ult || ["cancelado", "falhou", "erro"].includes(ult.estado)) return { onde: "vaga", pedido: null };
        const levar = ult.missao === c.missao;
        const ativo = Despacho.ESTADOS_ATIVOS.includes(ult.estado);
        if (levar && ativo) return { onde: ult.estado === "pendente" ? "chamado" : "indo", pedido: ult };
        if (levar) return { onde: "supermercado", pedido: null };
        if (ult.estado === "preparando") return { onde: "supermercado", pedido: ult };
        if (ativo) return { onde: "voltando", pedido: ult };
        return { onde: "vaga", pedido: ult, voltou: ult.concluidoEm };
    }

    function htmlTroca(posto, pedidos) {
        const cs = posto.carrinhos || [];
        if (!cs.length) return `<p class="suave">Sem carrinhos configurados (Operação › Postos).</p>`;
        const emUso = emUsoDe(posto);
        const est = cs.map(c => estadoCarrinho(posto, c, pedidos));
        const naVaga = cs.filter((c, i) => est[i].onde === "vaga").map(c => c.id);
        // em uso: o marcado, se estiver na vaga; senão, o primeiro que está na vaga
        const usando = naVaga.includes(emUso) ? emUso : naVaga[0] || null;
        return `<div class="tp-troca n${cs.length}">${cs.map((c, i) => {
            const e = est[i];
            const n = i + 1;
            const proximo = cs.find((x, k) => x.id !== c.id && est[k].onde === "vaga");
            let visual = "cheio", titulo = "", sub = "", cor = "";
            if (e.onde === "vaga") {
                if (c.id === usando) { visual = "uso"; titulo = "Em uso"; cor = "azul"; sub = "quando acabar, peça a troca"; }
                else { visual = "cheio"; titulo = "Cheio, esperando"; cor = "verde"; sub = e.voltou ? `chegou ${relativo(e.voltou)}` : "pronto para usar"; }
            } else if (e.onde === "chamado") { visual = "uso"; titulo = "Esperando o Atta"; cor = e.pedido.parada || e.pedido.urgente ? "vermelho" : "ambar"; sub = (() => { const q = posicaoNaFila(e.pedido); return `${q ? `${q}º na fila` : ""}${e.pedido.parada ? " · linha parada" : e.pedido.urgente ? " · urgente" : ""}`; })(); }
            else if (e.onde === "indo") { visual = "indo"; titulo = "Indo para o supermercado"; cor = "cinza"; const s = statusPedido(e.pedido, posto); sub = s.chegou ? `Atta ${e.pedido.agv} pegando` : `Atta ${e.pedido.agv || ""}`; }
            else if (e.onde === "supermercado") {
                visual = "fora";
                const s = e.pedido ? statusPedido(e.pedido, posto) : null;
                titulo = s && s.falta ? "Falta material" : "No supermercado"; cor = s && s.falta ? "vermelho" : "cinza"; sub = s ? s.detalhe : "sendo abastecido";
            }
            else if (e.onde === "voltando") { visual = "voltando"; titulo = "Voltando cheio"; cor = "azul"; const s = statusPedido(e.pedido, posto); sub = s.detalhe || s.titulo; }
            const podeTrocar = e.onde === "vaga" && c.missao;
            const iBotao = (posto.botoes || []).findIndex(b => b.missao === (e.pedido ? e.pedido.missao : c.missao));
            return `<div class="tp-carrinho ${cor} ${c.id === usando ? "usando" : ""}">
                <div class="tp-carrinho-desenho">${desenhoCarrinho(n, visual)}${visual === "indo" ? `<span class="tp-seta sai">→ supermercado</span>` : visual === "voltando" ? `<span class="tp-seta vem">← voltando</span>` : ""}</div>
                <div class="tp-carrinho-txt"><b>${esc(c.nome || "Carrinho " + n)}</b><span class="tp-status">${esc(titulo)}</span><small>${esc(sub)}</small></div>
                ${podeTrocar ? `<button type="button" class="tp-botao tp-botao-troca" data-posto="trocar" data-posto-id="${esc(posto.id)}" data-carrinho="${esc(c.id)}"><span class="tp-botao-txt"><b>${esc(rotuloDe(posto, { missao: c.missao, rotulo: `Trocar o ${c.nome || "Carrinho " + n}` }))}</b><small>o Atta leva este vazio${proximo && c.id === usando ? ` · o ${esc(proximo.nome)} fica em uso` : ""}</small></span></button>` : ""}
                ${e.onde === "vaga" && c.id !== usando ? `<button type="button" class="btn-link tp-usando" data-posto="usando" data-posto-id="${esc(posto.id)}" data-carrinho="${esc(c.id)}">Estou usando este</button>` : ""}
                ${e.pedido && Despacho.ESTADOS_ATIVOS.includes(e.pedido.estado) && iBotao >= 0 ? htmlMais(acoesPedido(e.pedido, posto, iBotao)) : ""}
            </div>`;
        }).join("")}</div>
        ${typeof Programacao !== "undefined" && Programacao.htmlTabletTroca ? Programacao.htmlTabletTroca(posto) : ""}`;
    }

    /* ---------------- TRANSFERÊNCIA: o carrinho de rota chegando ---------------- */

    // Atta que vai passar neste posto (missão em andamento com Ir para aqui, ainda não feito)
    function quemVem(posto) {
        const meus = nosDoPosto(posto);
        let melhor = null;
        Object.values(typeof agvs === "object" ? agvs : {}).forEach(agv => {
            if (!MISSAO_OCUPADA.includes(agv.estadoMissao) || !agv.missaoAtual) return;
            const m = obterMissaoPorId(agv.missaoAtual);
            if (!m) return;
            if (meus.has(agv.pontoAtual)) { melhor = { agv, aqui: true, s: 0 }; return; }
            const a = typeof MissoesTela !== "undefined" ? MissoesTela.analisar(m) : null;
            if (!a || !a.ok || !a.compilada) return;
            const atual = Number(agv.etapaMissao) || 0;
            const passoAtual = a.compilada.etapas[atual]?.passo ?? 0;
            const alvo = (m.etapas || []).findIndex((e, i) => i >= passoAtual && e.tipo === "IR_PARA" && (meus.has(e.destino) || e.destino === posto.ponto));
            if (alvo < 0) return;
            // do que falta da etapa atual até chegar (o movimento do Ir para daqui)
            let s = 0;
            a.fases.forEach(f => { if (f.passo >= passoAtual && (f.passo < alvo || (f.passo === alvo && f.tipo === "mover"))) s += f.s; });
            if (!melhor || (!melhor.aqui && s < melhor.s)) melhor = { agv, aqui: false, s };
        });
        return melhor;
    }

    function htmlTransferencia(posto, pedidos, f) {
        const v = quemVem(posto);
        if (v && v.aqui) passagens[posto.id] = Date.now();
        const ultima = passagens[posto.id];
        const prox = typeof Programacao !== "undefined" && Programacao.proximaRotaDoPosto ? Programacao.proximaRotaDoPosto(posto) : null;
        const estado = !v ? "longe" : v.aqui ? "aqui" : v.s < 90 ? "perto" : "vindo";
        const titulo = !v ? "Nenhum Atta a caminho" : v.aqui ? `Atta ${v.agv.id} encostado` : `Atta ${v.agv.id} a caminho`;
        const sub = !v ? (prox ? `próxima rota ${prox}` : "") : v.aqui ? (v.agv.estadoMissao === "AGUARDANDO_CONFIRMACAO" ? "passe as caixas e confirme" : "transferindo") : `cerca de ${Despacho.textoTempo(Math.round(v.s))}`;
        return `<div class="tp-transf ${estado}">
            <svg viewBox="0 0 640 170" class="tp-transf-desenho" aria-hidden="true">
                <path d="M10 150h620" class="c-chao"/>
                <g class="tp-trem">
                    <rect x="0" y="112" width="70" height="30" rx="6" class="c-atta"/><circle cx="16" cy="146" r="6" class="c-roda"/><circle cx="54" cy="146" r="6" class="c-roda"/>
                    <rect x="78" y="48" width="130" height="86" rx="6" class="c-quadro"/><path d="M78 91h130" class="c-prateleira"/>
                    <rect x="88" y="60" width="34" height="22" rx="3" class="c-caixa"/><rect x="128" y="60" width="34" height="22" rx="3" class="c-caixa"/><rect x="168" y="60" width="30" height="22" rx="3" class="c-caixa"/>
                    <rect x="88" y="101" width="34" height="22" rx="3" class="c-caixa"/><rect x="128" y="101" width="34" height="22" rx="3" class="c-caixa"/>
                    <circle cx="92" cy="146" r="6" class="c-roda"/><circle cx="194" cy="146" r="6" class="c-roda"/>
                </g>
                <g class="tp-posto-carro"><rect x="460" y="48" width="140" height="86" rx="6" class="c-quadro posto"/><path d="M460 91h140" class="c-prateleira"/>
                    <rect x="470" y="101" width="34" height="22" rx="3" class="c-caixa"/><circle cx="474" cy="146" r="6" class="c-roda"/><circle cx="586" cy="146" r="6" class="c-roda"/>
                    <text x="530" y="36" class="c-rot">${esc(posto.nome || posto.id)}</text></g>
            </svg>
            <div class="tp-transf-txt"><span class="tp-status">${esc(titulo)}</span><small>${esc(sub)}</small>
                <small class="suave">${ultima ? `última passagem ${relativo(ultima)}` : ""}${ultima && prox && v ? " · " : ""}${prox && v ? `próxima rota ${prox}` : ""}</small></div>
        </div>
        ${f ? htmlReposicaoResumo(posto, f) : ""}`;
    }

    /* ---------------- REPOSIÇÃO (0.39): marcar o que acabou e pedir bandejas ---------------- */

    const marcadosRep = new Map();   // posto -> Set(pn)
    const bandejasRep = new Map();   // posto -> 1..4
    const filtroRep = new Map();     // posto -> texto da busca
    let enviandoRep = false;

    function statusReposicao(posto, modo) {
        if (typeof Almox === "undefined") return [];
        const rs = Almox.reposicoes().filter(r => r.posto === posto.id && (!modo || (r.modo || "reposicao") === modo));
        const ativos = rs.filter(r => ["aberto", "no_carrinho", "na_rua"].includes(r.estado));
        const recente = rs.filter(r => r.estado === "entregue" && Date.now() - (r.entregueEm || 0) < 10 * 60000).sort((a, b) => b.entregueEm - a.entregueEm)[0];
        const canc = rs.filter(r => r.estado === "cancelado" && Date.now() - (r.criadoEm || 0) < 30 * 60000 && r.origem === "tablet" && !/^juntou/.test(r.motivo || "")).slice(-1)[0];
        // 0.42: as vazias que voltaram (o posto não pediu) vêm depois do que ele pediu e do que acabou de chegar
        const soVazias = r => r.origem === "vazias" && r.estado === "aberto";
        const pedidos = ativos.filter(r => !soVazias(r)), vazias = ativos.filter(soVazias);
        return pedidos.concat(recente ? [recente] : []).concat(vazias).concat(canc && !ativos.length ? [canc] : []);
    }
    function linhaStatusRep(r) {
        const via = r.viagem ? Almox.viagemPorId(r.viagem) : null;
        const hm = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        let titulo, detalhe = "", cor = "ambar", passo = 0;
        if (r.estado === "aberto" && r.origem === "vazias") { titulo = "As suas vazias chegaram ao almoxarifado"; detalhe = `retiradas às ${hm(r.vaziasEm || r.criadoEm)} · o almoxarifado monta o que as caixas pedem`; }
        else if (r.estado === "aberto") { titulo = "Pedido no almoxarifado"; detalhe = `há ${Math.max(0, Math.round((Date.now() - r.criadoEm) / 60000))} min · esperando montar o carrinho`; }
        else if (r.estado === "no_carrinho") { titulo = "Separado no carrinho"; detalhe = via ? `carrinho ${via.carrinho}${via.saidaPrevista ? ` · sai ${hm(via.saidaPrevista)}` : " · sai quando o Atta pegar"}` : ""; cor = "azul"; passo = 1; }
        else if (r.estado === "na_rua") {
            const ps = via ? Almox.paradas(via) : [];
            const meu = ps.findIndex(p => p.posto === r.posto);
            const antes = ps.slice(0, Math.max(0, meu)).filter(p => via.entregues < p.inicio + p.bandejas).length;
            const posto = Despacho.postos().find(p => p.id === r.posto);
            const v = posto && via?.agv ? quemVem(posto) : null;
            const eta = v && v.agv.id === via.agv ? (v.aqui ? "chegou" : `chega em cerca de ${Despacho.textoTempo(Math.max(60, Math.round(v.s / 60) * 60))}`) : "";
            titulo = `${via?.agv ? "Atta " + via.agv : "O Atta"} a caminho`; detalhe = [antes ? `${antes} posto${antes > 1 ? "s" : ""} antes deste` : "você é o próximo", eta].filter(Boolean).join(" · "); cor = "azul"; passo = 2;
        } else if (r.estado === "entregue") { titulo = "Entregue"; detalhe = `às ${hm(r.entregueEm)} · ${r.bandejas} bandeja${r.bandejas > 1 ? "s" : ""}`; cor = "verde"; passo = 3; }
        else { titulo = "Pedido cancelado"; detalhe = r.motivo || ""; cor = "vermelho"; passo = -1; }
        if (r.estado === "aberto" && r.falta) { titulo = "Falta material no almoxarifado"; detalhe = r.falta; cor = "vermelho"; }
        const marca = r.parada ? "linha parada" : r.urgente ? "urgente" : "";
        if (marca && passo >= 0 && passo < 3) { detalhe = `${marca} · ${detalhe}`; if (cor !== "vermelho") cor = "vermelho"; }
        const etapas = ["Pedido", "No carrinho", "A caminho", "Entregue"];
        return `<div class="tp-rep-status ${cor}">
            <div class="tp-rep-st-cab"><b>${esc(titulo)}</b><span>${esc(detalhe)}</span></div>
            ${passo >= 0 ? `<ol class="tp-rep-passos">${etapas.map((e, i) => `<li class="${i < passo ? "feito" : i === passo ? "agora" : ""}">${e}</li>`).join("")}</ol>` : ""}
            ${r.itens.length ? `<div class="tp-rep-itens">${r.itens.map(i => `<span class="tp-pn mini" style="--cor:${corCartao(i.cor)}">${esc(i.pn)}</span>`).join("")}</div>` : ""}
            ${["aberto", "no_carrinho"].includes(r.estado) && r.origem !== "vazias" ? `<button type="button" class="btn btn-mini" data-posto="cancelarRep" data-id="${r.id}">Cancelar o pedido</button>` : ""}
        </div>`;
    }
    function htmlPns(posto, vis, marc) {
        return vis.map(i => `<button type="button" class="tp-pn ${marc.has(i.pn) ? "marcado" : ""}" style="--cor:${corCartao(i.cor)}" data-posto="pn" data-posto-id="${esc(posto.id)}" data-pn="${esc(i.pn)}" aria-pressed="${marc.has(i.pn)}"><b>${esc(i.pn)}</b>${i.nome ? `<small>${esc(i.nome)}</small>` : ""}</button>`).join("") || `<p class="suave">Nada encontrado.</p>`;
    }
    function htmlReposicao(posto, f) {
        const pns = posto.partNumbers || [];
        const marc = marcadosRep.get(posto.id) || new Set();
        const n = bandejasRep.get(posto.id) || 1;
        const filtro = (filtroRep.get(posto.id) || "").toLowerCase();
        const vis = pns.filter(i => !filtro || `${i.pn} ${i.nome || ""}`.toLowerCase().includes(filtro));
        const status = statusReposicao(posto, f ? f.modo : null);
        const aberto = status.find(r => r.estado === "aberto");
        return `<div class="tp-rep">
            <div class="tp-rep-esq">
                <div class="tp-rep-cab"><h3>O que acabou?</h3><span class="suave">${marc.size ? `${marc.size} marcado${marc.size > 1 ? "s" : ""}` : "toque nos itens"}</span>
                    ${pns.length > 16 ? `<input type="search" class="tp-rep-busca" data-rep-busca="${esc(posto.id)}" placeholder="Buscar part number" aria-label="Buscar part number" value="${esc(filtroRep.get(posto.id) || "")}">` : ""}</div>
                ${pns.length ? `<div class="tp-pns" role="group" aria-label="Part numbers">${htmlPns(posto, vis, marc)}</div>`
                    : `<p class="suave">Nenhum part number cadastrado para este posto. Dá para pedir só as bandejas.</p>`}
            </div>
            <div class="tp-rep-dir">
                <div class="tp-rep-qtd"><span>Bandejas</span>
                    <div class="tp-stepper"><button type="button" data-posto="bandejas" data-posto-id="${esc(posto.id)}" data-d="-1" aria-label="Menos" ${n <= 1 ? "disabled" : ""}>−</button><b aria-live="polite">${n}</b><button type="button" data-posto="bandejas" data-posto-id="${esc(posto.id)}" data-d="1" aria-label="Mais" ${n >= 4 ? "disabled" : ""}>+</button></div>
                    <small class="suave">uma bandeja por encosto</small></div>
                <button type="button" class="tp-rep-pedir" data-posto="pedirRep" data-posto-id="${esc(posto.id)}" data-fluxo="${esc(f ? f.id : "")}" ${enviandoRep ? "disabled" : ""}>${aberto ? "Juntar ao pedido aberto" : "Pedir reposição"}</button>
                ${posto.permiteUrgente && !aberto ? `<button type="button" class="btn tp-rep-urgente" data-posto="pedirRepUrgente" data-posto-id="${esc(posto.id)}" data-fluxo="${esc(f ? f.id : "")}" ${enviandoRep ? "disabled" : ""}>Pedir como urgente</button>` : ""}
                ${htmlRetiradaPosto(posto)}
                ${status.map(linhaStatusRep).join("")}
            </div>
        </div>`;
    }
    // 0.42: os part numbers que já estão no carrinho ou na rua para este posto, e quando chegam
    function aCaminho(posto) {
        const pns = new Set();
        let quando = null;
        if (typeof Almox === "undefined") return { pns, quando };
        Almox.reposicoes().filter(r => r.posto === posto.id && ["no_carrinho", "na_rua"].includes(r.estado)).forEach(r => {
            (r.itens || []).forEach(i => pns.add(i.pn));
            if (r.estado === "na_rua") {
                const v = quemVem(posto);
                if (v && v.agv) quando = v.aqui ? { agora: true } : { hhmm: new Date(Date.now() + Math.max(60, v.s) * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) };
            }
        });
        return { pns, quando };
    }
    function htmlRetiradaPosto(posto) {
        if (typeof Almox === "undefined" || !Almox.retiradaMin) return "";
        const a = aCaminho(posto);
        const min = Almox.retiradaMin(posto.id);
        const vence = min ? Almox.vencimentoRetirada(posto.id) : null;
        const emViagem = min && Almox.postoEmViagem(posto.id);
        const hm = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        const chegando = a.pns.size ? `<div class="tp-rep-chegando"><span>Chegando para você:</span>${[...a.pns].slice(0, 8).map(pn => `<span class="tp-pn mini" style="--cor:${corCartao((posto.partNumbers || []).find(i => i.pn === pn)?.cor)}">${esc(pn)}</span>`).join("")}${a.pns.size > 8 ? `<span class="suave">e mais ${a.pns.size - 8}</span>` : ""}</div>` : "";
        if (!min) return chegando;
        return `${chegando}<div class="tp-rep-retirada"><b>Retirada das vazias ${emViagem ? "a caminho" : vence ? `por volta das ${hm(Math.max(Date.now(), vence))}` : "fora do turno"}</b>
            <span class="suave">O Atta passa a cada ${min} min para levar as caixas vazias. O almoxarifado repõe o que vier vazio, mesmo sem pedido.</span></div>`;
    }
    // o cartão pequeno da reposição: o estado e o botão que abre a tela cheia
    function htmlReposicaoResumo(posto, f) {
        const status = statusReposicao(posto, f.modo);
        const ultimo = status[0];
        const pode = f.modo === "reposicao";
        return `<div class="tp-rep-resumo">
            ${ultimo ? linhaStatusRep(ultimo) : `<p class="suave">${pode ? "Nada pedido agora." : "Nenhuma entrega agora."}</p>`}
            ${status.length > 1 ? `<small class="suave">mais ${status.length - 1} pedido${status.length > 2 ? "s" : ""}</small>` : ""}
            ${pode || (posto.partNumbers || []).length ? `<button type="button" class="tp-rep-pedir" data-posto="abrirRep" data-posto-id="${esc(posto.id)}" data-fluxo="${esc(f.id)}">${pode ? "Pedir reposição" : "Pedir material"}</button>` : ""}
        </div>`;
    }
    function htmlRepCheia(posto, f) {
        return `<div class="tp-rep-cheia" role="dialog" aria-modal="true" aria-labelledby="tpRepTit">
            <header class="tp-rep-cheia-cab"><h2 id="tpRepTit">${esc(Fluxos.nomeFluxo(f))} · ${esc(posto.nome)}</h2>
                <button type="button" class="btn" data-posto="fecharRep">Voltar</button></header>
            ${htmlReposicao(posto, f)}
        </div>`;
    }

    async function pedirReposicao(posto, opcoes = {}) {
        if (typeof Almox === "undefined") return;
        const marc = marcadosRep.get(posto.id) || new Set();
        const itens = (posto.partNumbers || []).filter(i => marc.has(i.pn));
        const n = bandejasRep.get(posto.id) || 1;
        if (!itens.length && !await ui.confirmar({ titulo: "Pedir sem marcar os itens?", texto: `Pedir ${n} bandeja${n > 1 ? "s" : ""} sem dizer o que acabou? O almoxarifado não vai saber o que separar.`, confirmar: "Pedir assim" })) return;
        enviandoRep = true; desenhar();
        const idem = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).slice(0, 40);
        const fRep = (posto.fluxos || []).find(x => x.id === opcoes.fluxo);
        const r = await Almox.pedirReposicao(posto.id, n, itens, ehTablet() ? "tablet" : "almoxarifado", idem, { fluxo: opcoes.fluxo || "", urgente: Boolean(opcoes.urgente), pin: opcoes.pin ?? null,
            guardarSemInternet: ehTablet(), rotulo: fRep ? Fluxos.nomeFluxo(fRep) : "" });
        enviandoRep = false;
        if (!r.ok && r.guardado) {
            marcadosRep.delete(posto.id); bandejasRep.delete(posto.id);
            ui.aviso(r.erro, "aviso");
            repAberta = null;
            desenhar();
            return;
        }
        if (!r.ok) { ui.aviso(r.erro, "erro"); desenhar(); return; }
        marcadosRep.delete(posto.id); bandejasRep.delete(posto.id);
        ui.aviso(r.juntou ? "Juntou ao pedido que já estava aberto." : opcoes.urgente ? "Pedido urgente enviado: o almoxarifado vê no topo, com som." : "Pedido enviado ao almoxarifado.", "sucesso");
        repAberta = null;
        desenhar();
    }

    /* ---------------- o posto inteiro: um cartão por fluxo (0.40) ---------------- */

    let repAberta = null;        // "posto|fluxo" com a reposição em tela cheia

    // o que está acontecendo no fluxo (o cartão cresce e sobe)
    function fluxoAtivo(posto, f, pedidos) {
        if (f.modo === "reposicao" || f.modo === "transferencia") {
            if (f.modo === "transferencia") { const v = quemVem(posto); if (v && (v.aqui || v.s < 180)) return true; }
            return statusReposicao(posto, f.modo).some(r => ["aberto", "no_carrinho", "na_rua"].includes(r.estado));
        }
        const ms = new Set((posto.botoes || []).filter(b => b.fluxo === f.id).map(b => b.missao));
        return pedidos.some(p => ms.has(p.missao) && Despacho.ESTADOS_ATIVOS.includes(p.estado));
    }
    function cartaoFluxo(posto, f, pedidos) {
        if (f.modo === "troca") return htmlTroca(posto, pedidos);
        if (f.modo === "reposicao") return htmlReposicaoResumo(posto, f);
        if (f.modo === "transferencia") return htmlTransferencia(posto, pedidos, f);
        return `<div class="tp-botoes">${htmlChamada(posto, pedidos, (posto.botoes || []).filter(b => b.fluxo === f.id && !b.interno))}</div>`;
    }

    function htmlPosto(posto, previa) {
        const pedidos = previa ? [] : Despacho.lista().filter(p => p.posto === posto.id);
        const t = posto.tablet || {};
        const ocultos = new Set(t.ocultos || []), grandes = new Set(t.grandes || []);
        const ordem = t.ordem || [];
        const pos = id => { const k = ordem.indexOf(id); return k < 0 ? 99 : k; };
        // 1 fluxo de troca por posto (os carrinhos do posto "vivo" são os dele)
        const fluxos = (posto.fluxos || []).filter(f => !ocultos.has(f.id))
            .filter(f => f.modo !== "troca" || f.id === (posto.carrinhos[0] || {}).fluxo)
            .filter(f => f.modo === "reposicao" || f.modo === "transferencia" || (posto.botoes || []).some(b => b.fluxo === f.id));
        const extras = (posto.botoes || []).filter(b => !b.gerado);
        const cartoes = fluxos.map(f => ({ id: f.id, f, sentido: Fluxos.MODOS[f.modo].sentido, nome: Fluxos.nomeFluxo(f), modo: f.modo, ativo: !previa && fluxoAtivo(posto, f, pedidos) }));
        if (extras.length && !ocultos.has("extras")) cartoes.push({ id: "extras", sentido: "outros", nome: "Outros", modo: "chamada",
            ativo: !previa && pedidos.some(p => extras.some(b => b.missao === p.missao) && Despacho.ESTADOS_ATIVOS.includes(p.estado)) });
        cartoes.sort((a, b) => (b.ativo - a.ativo) || (pos(a.id) - pos(b.id)));
        const so1 = cartoes.length === 1;
        const html = c => {
            const corpo = c.f ? cartaoFluxo(posto, c.f, pedidos) : `<div class="tp-botoes">${htmlChamada(posto, pedidos, extras)}</div>`;
            const grande = so1 || c.ativo || grandes.has(c.id);
            return `<article class="tp-fluxo ${grande ? "grande" : "compacto"} ${c.ativo ? "ativo" : ""} tp-modo-${c.modo}" data-cartao="${esc(c.id)}">
                <header class="tp-fluxo-cab"><span class="tp-fluxo-desenho">${DESENHO_TIPO[c.modo] || ""}</span><b>${esc(c.nome)}</b>${c.f && Fluxos.MODOS[c.modo].nome !== c.nome ? `<small>${esc(Fluxos.MODOS[c.modo].nome)}</small>` : ""}</header>
                ${corpo}
            </article>`;
        };
        const grupos = [["chega", "Receber"], ["sai", "Enviar"], ["outros", "Outros botões"]].map(([k, titulo]) => [titulo, cartoes.filter(c => c.sentido === k)]).filter(([, l]) => l.length);
        // o ativo sobe: o grupo dele vem primeiro
        grupos.sort((a, b) => (b[1].some(c => c.ativo) - a[1].some(c => c.ativo)));
        const corpo = cartoes.length
            ? grupos.map(([titulo, l]) => `<div class="tp-grupo">${grupos.length > 1 ? `<h3 class="tp-grupo-tit">${titulo}</h3>` : ""}${l.map(html).join("")}</div>`).join("")
            : `<p class="suave">Este posto ainda não tem fluxos. Configure em Operação › Postos.</p>`;
        // a linha parada de um pedido ou (0.41) de uma reposição/transferência do posto
        const paradaRep = !previa && typeof Almox !== "undefined" && Almox.reposicoes ? Almox.reposicoes().find(r => r.posto === posto.id && r.parada && !r.paradaFim && ["aberto", "no_carrinho", "na_rua"].includes(r.estado)) : null;
        const parada = (!previa && pedidos.find(p => p.parada && Despacho.ESTADOS_ATIVOS.includes(p.estado))) || (paradaRep ? { paradaEm: paradaRep.paradaEm || paradaRep.criadoEm } : null);
        // 0.41: a linha parada guardada sem internet já conta o tempo (desde o aperto)
        const paradaGuardada = !previa && !parada && typeof Despacho.guardados === "function"
            ? Despacho.guardados().filter(g => g.posto === posto.id && (g.tipo === "linha_parada" || g.tipo === "linha_parada_rep")).sort((a, b) => a.em - b.em)[0] : null;
        const podeParar = posto.permiteUrgente && !previa && fluxos.some(f => Fluxos.MODOS[f.modo].sentido === "chega" || f.modo === "entre_postos" || f.modo === "retirada");
        return `<section class="posto-painel tp-painel ${parada || paradaGuardada ? "linha-parada" : ""}" data-painel="${esc(posto.id)}" aria-label="Posto ${esc(posto.nome)}">
            <header class="posto-cabecalho"><h2>${esc(posto.nome)}</h2><span class="posto-id">${esc(posto.id)}</span>
                ${parada ? `<span class="tp-parada-tag" role="status">Linha parada há ${Despacho.textoTempo(Math.round((Date.now() - parada.paradaEm) / 1000))}</span>` : ""}
                ${paradaGuardada ? `<span class="tp-parada-tag" role="status">Linha parada há ${Despacho.textoTempo(Math.round((Date.now() - paradaGuardada.em) / 1000))} · guardada sem internet</span>` : ""}
                ${podeParar && !parada && !paradaGuardada ? `<button type="button" class="tp-btn-parada" data-posto="linhaParada" data-posto-id="${esc(posto.id)}">Linha parada</button>` : ""}</header>
            ${previa ? "" : htmlGuardadosPosto(posto)}
            <div class="tp-cartoes">${corpo}</div>
        </section>`;
    }
    // 0.41: o que ficou guardado sem internet (linha parada, urgente, reposição), o que precisa do
    // PIN de novo (o tablet foi reiniciado antes de a conexão voltar) e o que não entrou
    function htmlGuardadosPosto(posto) {
        if (typeof Despacho.guardados !== "function") return "";
        const hora = ms => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        const gs = Despacho.guardados().filter(g => g.posto === posto.id && g.tipo !== "pedido");
        const semPin = Despacho.guardados().filter(g => g.posto === posto.id && Despacho.esperaPin(g));
        const recus = (Despacho.recusados ? Despacho.recusados() : []).filter(x => x.posto === posto.id);
        if (!gs.length && !semPin.length && !recus.length) return "";
        const linhas = [];
        gs.filter(g => !Despacho.esperaPin(g)).forEach(g => linhas.push(`<div class="tp-guardado"><b>${esc(Despacho.nomeGuardado(g))}</b>
            <span>Guardado às ${hora(g.em)}, sem internet. Sai sozinho quando a conexão voltar${g.comPin ? " (a nuvem confere o PIN)" : ""}.${g.urgente ? " Enquanto isso, chame o almoxarifado por rádio." : ""}</span></div>`));
        semPin.forEach(g => linhas.push(`<div class="tp-guardado atencao"><b>${esc(Despacho.nomeGuardado(g))}</b>
            <span>Guardado às ${hora(g.em)}. O tablet foi reiniciado e o PIN não fica gravado: peça ao líder para digitar de novo.</span>
            <span class="tp-guardado-acoes"><button type="button" class="btn btn-primario" data-posto="pinGuardado" data-idem="${esc(g.idem)}">Digitar o PIN</button>
            <button type="button" class="btn" data-posto="descartarGuardado" data-idem="${esc(g.idem)}">Descartar</button></span></div>`));
        recus.forEach(x => linhas.push(`<div class="tp-guardado erro"><b>${esc(Despacho.nomeGuardado(x))} não entrou</b>
            <span>Guardado às ${hora(x.em)}: ${esc(x.erro)}</span>
            <span class="tp-guardado-acoes"><button type="button" class="btn" data-posto="verRecusado" data-idem="${esc(x.idem)}">Entendi</button></span></div>`));
        return `<div class="tp-guardados" role="status">${linhas.join("")}</div>`;
    }

    // prévia para o cadastro (sem pedidos, sem cliques)
    function htmlPrevia(posto) {
        return `<div class="tp-previa" inert aria-hidden="true"><div class="tp-previa-tela">${htmlPosto(posto, true)}</div></div>`;
    }

    // Linha parada: o líder escolhe o fluxo (se houver mais de um) e digita o PIN
    async function linhaParada(posto) {
        const fluxos = (posto.fluxos || []).filter(f => (posto.botoes || []).some(b => b.fluxo === f.id) || f.modo === "reposicao" || f.modo === "transferencia")
            .filter(f => f.modo !== "troca" || f.id === (posto.carrinhos[0] || {}).fluxo);
        if (!fluxos.length) return;
        let f = fluxos[0];
        if (fluxos.length > 1) {
            const v = await ui.formulario({ titulo: "Linha parada", texto: "Por falta de qual material?", confirmar: "Continuar",
                campos: [{ nome: "fluxo", rotulo: "Material", tipo: "radio", valor: f.id, opcoes: fluxos.map(x => [x.id, Fluxos.nomeFluxo(x), Fluxos.MODOS[x.modo].nome]) }] });
            if (!v) return;
            f = fluxos.find(x => x.id === v.fluxo) || f;
        }
        const executar = async pin => {
            let r;
            const guardarSemInternet = ehTablet(), rotulo = Fluxos.nomeFluxo(f);
            if (f.modo === "reposicao" || f.modo === "transferencia") {
                r = typeof Almox !== "undefined" && Almox.linhaParada ? await Almox.linhaParada(posto.id, f.id, pin, { guardarSemInternet, rotulo }) : { ok: false, erro: "Almoxarifado indisponível." };
            } else {
                // troca: o pedido aberto do fluxo (de preferência o "trazer cheio", que é o material
                // chegando); sem pedido aberto, a troca do carrinho em uso (é ele que acabou).
                // Os outros modos: o botão do fluxo.
                let missao = (posto.botoes || []).find(b => b.fluxo === f.id && !b.interno)?.missao;
                if (f.modo === "troca") {
                    const doFluxo = new Set((posto.botoes || []).filter(b => b.fluxo === f.id).map(b => b.missao));
                    const abertos = Despacho.lista().filter(p => p.posto === posto.id && doFluxo.has(p.missao) && Despacho.ESTADOS_ATIVOS.includes(p.estado));
                    const aberto = abertos.find(p => /-T\d$/.test(p.missao)) || abertos[0];
                    if (aberto) missao = aberto.missao;
                    else { const c = posto.carrinhos.find(x => x.id === emUsoDe(posto)) || posto.carrinhos[0]; if (c) missao = c.missao; }
                }
                r = await Despacho.linhaParada({ posto: posto.id, missao, pin, guardarSemInternet, rotulo });
            }
            if (r.ok) { ui.aviso(`Linha parada marcada (${Fluxos.nomeFluxo(f)}). O pedido passa na frente de todos e o tempo está sendo contado.`, "sucesso"); bip(2); }
            else if (r.guardado) { ui.aviso(r.erro, "aviso"); bip(2); }
            else ui.aviso(r.erro, "erro");
            desenhar();
        };
        if (!precisaPin() && window.Nuvem && Nuvem.emNuvem()) {
            if (await ui.confirmar({ titulo: `Linha parada · ${Fluxos.nomeFluxo(f)}`, texto: "O pedido vai para o topo de tudo (acima de urgente) e o tempo até a entrega é contado nos indicadores. Fica registrado quem marcou.", confirmar: "Marcar linha parada", perigo: true })) executar(null);
            return;
        }
        pinAberto = { titulo: `Linha parada · ${Fluxos.nomeFluxo(f)}`, texto: "Peça para um líder digitar o PIN. O pedido vai para o topo de tudo.", executar };
        pinDigitado = "";
        desenharPin();
    }

    /* ---------------- o que pede atenção: confirmação e aviso em tela cheia ---------------- */

    // Atta parado esperando confirmação num dos meus postos
    function confirmacoesPendentes(lista) {
        const r = [];
        Object.values(typeof agvs === "object" ? agvs : {}).forEach(agv => {
            if (agv.estadoMissao !== "AGUARDANDO_CONFIRMACAO") return;
            const pedido = Despacho.lista().find(p => p.agv === agv.id && p.estado === "em_execucao" && lista.some(x => x.id === p.posto));
            const posto = lista.find(x => nosDoPosto(x).has(agv.pontoAtual)) || (pedido && lista.find(x => x.id === pedido.posto));
            if (!posto) return;
            const chave = `${agv.id}|${agv.missaoAtual}|${agv.etapaMissao}`;
            if ((adiadas.get(chave) || 0) > Date.now()) return;
            const semEncosto = encostoFalhou[agv.id] && Date.now() - encostoFalhou[agv.id] < 15 * 60000;
            r.push({ agv, posto, chave, encosto: Boolean(semEncosto),
                mensagem: semEncosto ? "O Atta não confirmou o encosto" : (mensagemDaEtapa(agv, "AGUARDAR_CONFIRMACAO") || "Confirmar") });
        });
        return r;
    }
    // a mensagem que a missão escreveu para esta etapa (compilado -> etapa da missão)
    function mensagemDaEtapa(agv, tipo, indice) {
        const m = obterMissaoPorId(agv.missaoAtual);
        if (!m) return "";
        const doTipo = (m.etapas || []).filter(e => e.tipo === tipo);
        if (doTipo.length === 1) return doTipo[0].mensagem || "";
        const a = typeof MissoesTela !== "undefined" ? MissoesTela.analisar(m) : null;
        const i = indice ?? Number(agv.etapaMissao);
        const passo = a?.compilada?.etapas?.find(x => x.indice === i)?.passo;
        const e = passo != null ? m.etapas[passo] : null;
        return (e && e.tipo === tipo ? e.mensagem : doTipo[0]?.mensagem) || "";
    }

    function desenharAtencao(lista) {
        const caixa = document.getElementById("postoAtencao");
        if (!caixa) return;
        const conf = confirmacoesPendentes(lista);
        if (conf.length) {
            const c = conf[0];
            if (!tocadas.has(c.chave)) { tocadas.add(c.chave); bip(3); }
            caixa.hidden = false;
            ui.trocarHtml(caixa, `<div class="tp-atencao confirmar" role="alertdialog" aria-modal="true" aria-labelledby="tpAtTit">
                <span class="tp-atencao-rot">${esc(c.posto.nome)} · Atta ${esc(c.agv.id)}</span>
                <h2 id="tpAtTit">${esc(c.mensagem)}</h2>
                <p>${c.encosto ? "Confira o carrinho do posto: está cheio (rampa abaixada), fora do lugar ou longe da faixa? Arrume e confirme para o Atta seguir." : "O Atta está parado esperando você. Confirme quando terminar."}</p>
                <button type="button" class="tp-atencao-ok" data-posto="confirmar" data-agv="${esc(c.agv.id)}">Confirmar</button>
                <button type="button" class="btn tp-atencao-depois" data-posto="depois" data-chave="${esc(c.chave)}">Ainda não (lembrar em 1 min)</button>
                ${conf.length > 1 ? `<small>Mais ${conf.length - 1} esperando confirmação.</small>` : ""}
            </div>`, true);
            return;
        }
        if (avisoAberto && avisoAberto.ate > Date.now()) {
            caixa.hidden = false;
            ui.trocarHtml(caixa, `<div class="tp-atencao aviso" role="alert" data-posto="fecharAviso">
                <span class="tp-atencao-rot">${esc(avisoAberto.rot)}</span><h2>${esc(avisoAberto.texto)}</h2><p>Toque para fechar.</p></div>`, true);
            return;
        }
        avisoAberto = null;
        caixa.hidden = true;
    }

    // evento AVISO do Atta (etapa Avisar o posto): aparece no tablet do posto onde ele está
    const encostoFalhou = {};   // 0.40: agv -> instante em que o encosto não foi confirmado
    function aoEvento(agv, tipo, dados) {
        if (tipo === "ENCOSTO_NAO_CONFIRMADO") { encostoFalhou[agv.id] = Date.now(); desenhar(); return; }
        if (tipo === "ENCOSTO_CONFIRMADO" || tipo === "CONFIRMACAO_RECEBIDA") { delete encostoFalhou[agv.id]; return; }
        if (tipo !== "AVISO") return;
        const lista = meusPostos();
        const posto = lista.find(x => nosDoPosto(x).has(agv.pontoAtual)) ||
            lista.find(x => Despacho.lista().some(p => p.agv === agv.id && p.posto === x.id && p.estado === "em_execucao"));
        if (!posto || !document.getElementById("posto")?.classList.contains("ativa")) return;
        const texto = mensagemDaEtapa(agv, "AVISAR", Number(dados?.indice ?? dados?.mensagem)) || `Atta ${agv.id} chegou`;
        avisoAberto = { texto, rot: `${posto.nome} · Atta ${agv.id}`, ate: Date.now() + 12000 };
        bip(2);
        desenhar();
    }

    function desenhar() {
        const caixa = document.getElementById("postoConteudo");
        if (!caixa || !document.getElementById("posto")?.classList.contains("ativa")) return;
        const lista = meusPostos();
        const sairPrevia = document.getElementById("postoSair");
        if (sairPrevia) sairPrevia.hidden = ehTablet();
        const sairConta = document.getElementById("postoSairConta");
        if (sairConta) {
            sairConta.hidden = !ehTablet();
            const quem = Nuvem.perfil?.()?.email || "";
            sairConta.title = quem ? `Sair da conta ${quem}` : "Sair da conta";
        }
        const lider = Despacho.lider();
        const aviso = document.getElementById("postoAvisoDespacho");
        if (aviso) aviso.hidden = Boolean(lider.eu || lider.nome);
        if (!lista.length) {
            ui.trocarHtml(caixa, `<div class="posto-vazio"><h2>Nenhum posto para este usuário</h2><p>Peça ao administrador para vincular este usuário a um posto em Operação › Postos.</p></div>`);
            return;
        }
        if (aba && !lista.some(p => p.id === aba)) aba = null;
        if (!aba) { try { aba = sessionStorage.getItem("postoAba"); } catch (e) { /* ignora */ } }
        if (!aba || !lista.some(p => p.id === aba)) aba = lista[0].id;
        let html;
        if (lista.length <= 2) {
            html = `<div class="posto-colunas n${lista.length}">${lista.map(p => htmlPosto(p)).join("")}</div>`;
        } else {
            const abas = lista.map(p => {
                const n = Despacho.lista().filter(x => x.posto === p.id && Despacho.ESTADOS_ATIVOS.includes(x.estado)).length;
                const chegando = Despacho.lista().some(x => x.posto === p.id && x.estado === "em_execucao" && agvs[x.agv] && nosDoPosto(p).has(agvs[x.agv].pontoAtual));
                return `<button type="button" class="posto-aba ${p.id === aba ? "ativa" : ""} ${chegando ? "chegando" : ""}" data-posto="aba" data-posto-id="${esc(p.id)}" aria-pressed="${p.id === aba}">${esc(p.nome)}${n ? ` <b>${n}</b>` : ""}</button>`;
            }).join("");
            html = `<div class="posto-abas" role="group" aria-label="Postos">${abas}</div>${htmlPosto(lista.find(p => p.id === aba))}`;
        }
        // reposição em tela cheia
        if (repAberta) {
            const [pid, fid] = repAberta.split("|");
            const p = lista.find(x => x.id === pid), f = p && (p.fluxos || []).find(x => x.id === fid);
            if (p && f) html += htmlRepCheia(p, f); else repAberta = null;
        }
        // não redesenha com um menu "mais" aberto nem com alguém digitando na busca
        if (caixa.querySelector(".tp-mais[open]") || (document.activeElement && document.activeElement.matches("[data-rep-busca]") && caixa.contains(document.activeElement))) { desenharAtencao(lista); return; }
        ui.trocarHtml(caixa, html);
        avisarChegadas(lista);
        desenharAtencao(lista);
        desenharPin();
    }

    // Faixa com som quando um Atta chega num dos postos do usuário
    function avisarChegadas(lista) {
        Despacho.lista().forEach(p => {
            const posto = lista.find(x => x.id === p.posto);
            const recente = p.estado === "concluido" && Date.now() - (p.concluidoEm || 0) < 15000;
            if (!posto || !(p.estado === "em_execucao" || recente) || avisados.has(p.id)) return;
            const agv = agvs[p.agv];
            if (!agv || !nosDoPosto(posto).has(agv.pontoAtual)) return;
            avisados.add(p.id);
            const faixa = document.getElementById("postoChegada");
            if (faixa) {
                faixa.textContent = `Atta ${p.agv} chegou · ${posto.nome}`;
                faixa.hidden = false;
                clearTimeout(faixa._t);
                faixa._t = setTimeout(() => { faixa.hidden = true; }, 8000);
            }
            bip();
        });
    }
    function bip(vezes = 2) {
        try {
            const C = window.AudioContext || window.webkitAudioContext;
            if (!C) return;
            const ctx = bip.ctx || (bip.ctx = new C());
            for (let k = 0; k < vezes; k++) {
                const atraso = k * 0.25;
                const o = ctx.createOscillator(), g = ctx.createGain();
                o.frequency.value = k % 2 ? 660 : 880;
                g.gain.setValueAtTime(0.0001, ctx.currentTime + atraso);
                g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + atraso + 0.02);
                g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + atraso + 0.18);
                o.connect(g).connect(ctx.destination);
                o.start(ctx.currentTime + atraso);
                o.stop(ctx.currentTime + atraso + 0.2);
            }
        } catch (e) { /* sem som */ }
    }

    /* ---------------- pedir ---------------- */

    function botaoDe(alvo) {
        const posto = Despacho.postos().find(p => p.id === alvo.dataset.postoId);
        const b = posto?.botoes?.[Number(alvo.dataset.botao)];
        return posto && b ? { posto, b: Object.assign({}, b, { rotulo: rotuloDe(posto, b) }) } : null;
    }

    async function pedir(posto, b, { repetir = false, pin = null, urgente = false } = {}) {
        if (typeof Licenca !== "undefined" && !Licenca.exigir("pedidos")) return null;   // 0.35
        const chave = posto.id + "|" + posto.botoes.findIndex(x => x.missao === b.missao);
        if (urgente && pin == null && window.Nuvem && Nuvem.emNuvem()) {
            const r0 = await Despacho.criar({ missao: b.missao, posto: posto.id, repetir, criadoPor: posto.nome, carga: b.carga || "" });
            if (!r0.ok) { ui.aviso(r0.erro, "erro"); return null; }
            const u = await Despacho.tornarUrgente(r0.pedido.id, null);
            ui.aviso(u.ok ? `${b.rotulo}: pedido #${r0.pedido.id} urgente.` : u.erro, u.ok ? "sucesso" : "erro");
            desenhar();
            return r0.pedido;
        }
        const marcado = juntos.has(chave) || Boolean(document.querySelector(`[data-junto="${CSS.escape(chave)}"]`)?.checked);
        const r = await Despacho.criar({ missao: b.missao, posto: posto.id, repetir, pin, criadoPor: posto.nome, carga: b.carga || "", guardarSemInternet: true });
        if (!r.ok && r.guardado) {
            if (marcado) {
                const junto = botaoJunto(posto, b);
                if (junto) await Despacho.criar({ missao: junto.missao, posto: posto.id, vinculoIdem: r.chave, repetir: true, criadoPor: posto.nome, carga: junto.carga || "", guardarSemInternet: true });
            }
            ui.aviso(pin != null ? `${b.rotulo}: ${r.erro}` : `${b.rotulo}: sem internet. O pedido ficou guardado neste tablet e sai sozinho quando a conexão voltar.`, "aviso");
            desenhar();
            return null;
        }
        if (!r.ok) {
            if (r.repetido) ui.aviso(`${b.rotulo}: já tem um pedido aguardando. Use “Pedir mais um” (no ⋯) se precisar de outro.`, "aviso");
            else ui.aviso(r.erro, "erro");
            return null;
        }
        if (marcado) {
            const junto = botaoJunto(posto, b);
            if (junto) {
                const r2 = await Despacho.criar({ missao: junto.missao, posto: posto.id, vinculo: r.pedido.id, repetir: true, criadoPor: posto.nome, carga: junto.carga || "" });
                if (!r2.ok) ui.aviso(`${junto.rotulo}: ${r2.erro}`, "aviso");
            }
        }
        ui.aviso(`${b.rotulo}: pedido #${r.pedido.id} feito${pin ? " (urgente)" : ""}.`, "sucesso");
        desenhar();
        return r.pedido;
    }

    // Troca: pede para levar este carrinho; o outro passa a ser o "em uso"
    async function trocar(posto, carrinhoId) {
        const c = (posto.carrinhos || []).find(x => x.id === carrinhoId);
        if (!c) return;
        const b0 = (posto.botoes || []).find(x => x.missao === c.missao) || { rotulo: `Trocar o ${c.nome}`, missao: c.missao };
        const b = Object.assign({}, b0, { rotulo: rotuloDe(posto, b0) });
        const pedidos = Despacho.lista().filter(p => p.posto === posto.id);
        const outros = (posto.carrinhos || []).filter(x => x.id !== carrinhoId);
        const naVaga = outros.find(x => estadoCarrinho(posto, x, pedidos).onde === "vaga");
        if (outros.length && !naVaga && !(await ui.confirmar({ titulo: `Trocar o ${c.nome}?`, texto: `Nenhum outro carrinho está no posto agora. Se o Atta levar o ${c.nome}, o posto fica sem material até um carrinho voltar.`, confirmar: "Trocar mesmo assim" }))) return;
        const r = await pedir(posto, b, {});
        if (r && naVaga) gravarEmUso(posto.id, naVaga.id);
    }

    // urgente: quem tem permissão confirma; o tablet pede o PIN do líder
    function comPinOuConfirmacao(titulo, executar) {
        if (!precisaPin() && window.Nuvem && Nuvem.emNuvem()) {
            ui.confirmar({ titulo, texto: "O pedido passa na frente da fila e no tráfego. Fica registrado quem marcou.", confirmar: "Marcar urgente" })
                .then(ok => { if (ok) executar(null); });
            return;
        }
        pinAberto = { titulo, executar };
        pinDigitado = "";
        desenharPin();
    }
    // PIN pessoal das pessoas do posto (programação: pausar, retomar, pular)
    function pedirPin(titulo, texto, executar) {
        pinAberto = { titulo, texto, executar, rotulo: "seu PIN" };
        pinDigitado = "";
        desenharPin();
    }

    function desenharPin() {
        const caixa = document.getElementById("postoPin");
        if (!caixa) return;
        if (!pinAberto) { caixa.hidden = true; return; }
        caixa.hidden = false;
        const html = `<div class="posto-pin" role="dialog" aria-modal="true" aria-labelledby="postoPinTitulo">
            <h2 id="postoPinTitulo">${esc(pinAberto.titulo)}</h2>
            <p>${esc(pinAberto.texto || "Peça para um líder digitar o PIN.")}</p>
            <div class="posto-pin-visor" aria-live="polite">${pinDigitado ? "•".repeat(pinDigitado.length) : `<span class='suave'>${esc(pinAberto.rotulo || "PIN do líder")}</span>`}</div>
            <div class="posto-pin-teclas">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-pin="${n}">${n}</button>`).join("")}
                <button type="button" data-pin="apagar" aria-label="Apagar">⌫</button><button type="button" data-pin="0">0</button>
                <button type="button" data-pin="ok" class="ok" ${pinDigitado.length >= 4 ? "" : "disabled"}>OK</button></div>
            <button type="button" class="btn" data-pin="fechar">Voltar</button>
        </div>`;
        ui.trocarHtml(caixa, html, true);
    }

    function confirmarEtapa(agvId) {
        const agv = agvs[agvId];
        if (!agv || agv.estadoMissao !== "AGUARDANDO_CONFIRMACAO") return;
        const ok = publicar(TOPICOS.comando.confirmarEtapa, JSON.stringify({ comando: "CONFIRMAR_ETAPA", missao: agv.missaoAtual, indice: Number(agv.etapaMissao) || 0 }), agv.id);
        ui.aviso(ok ? `Confirmado. O Atta ${agv.id} segue.` : "Sem conexão com o Atta: a confirmação não foi enviada. Aperte START MISSÃO no Atta.", ok ? "sucesso" : "erro");
    }

    document.addEventListener("click", async e => {
        const t = e.target.closest("[data-pin]");
        if (t && pinAberto) {
            const v = t.dataset.pin;
            if (v === "fechar") { pinAberto = null; desenharPin(); return; }
            if (v === "apagar") pinDigitado = pinDigitado.slice(0, -1);
            else if (v === "ok") {
                const acao = pinAberto;
                const pin = pinDigitado;
                pinAberto = null; pinDigitado = "";
                desenharPin();
                acao.executar(pin);
                return;
            } else if (pinDigitado.length < 8) pinDigitado += v;
            desenharPin();
            return;
        }
        const b = e.target.closest("[data-posto]");
        if (!b) return;
        const acao = b.dataset.posto;
        b.closest(".tp-mais")?.removeAttribute("open");
        if (acao === "aba") {
            aba = b.dataset.postoId;
            try { sessionStorage.setItem("postoAba", aba); } catch (erro) { /* ignora */ }
            desenhar();
            return;
        }
        if (acao === "confirmar") { confirmarEtapa(b.dataset.agv); setTimeout(desenhar, 300); return; }
        if (acao === "depois") { adiadas.set(b.dataset.chave, Date.now() + 60000); desenhar(); return; }
        if (acao === "fecharAviso") { avisoAberto = null; desenhar(); return; }
        if (acao === "trocar") {
            const posto = Despacho.postos().find(p => p.id === b.dataset.postoId);
            if (posto) await trocar(posto, b.dataset.carrinho);
            return;
        }
        if (acao === "pn") {
            const id = b.dataset.postoId;
            const set = marcadosRep.get(id) || new Set();
            if (set.has(b.dataset.pn)) set.delete(b.dataset.pn); else set.add(b.dataset.pn);
            marcadosRep.set(id, set);
            desenhar();
            return;
        }
        if (acao === "bandejas") {
            const id = b.dataset.postoId;
            bandejasRep.set(id, Math.max(1, Math.min(4, (bandejasRep.get(id) || 1) + Number(b.dataset.d))));
            desenhar();
            return;
        }
        if (acao === "pedirRep") {
            const posto = Despacho.postos().find(p => p.id === b.dataset.postoId);
            if (posto) await pedirReposicao(posto, { fluxo: b.dataset.fluxo });
            return;
        }
        if (acao === "pedirRepUrgente") {
            const posto = Despacho.postos().find(p => p.id === b.dataset.postoId);
            if (!posto) return;
            // 0.42: o que já está a caminho: avisa antes (não gasta o limite de urgentes à toa)
            const a = aCaminho(posto);
            const marc = marcadosRep.get(posto.id) || new Set();
            const jaVem = [...marc].filter(pn => a.pns.has(pn));
            if (jaVem.length && !(await ui.confirmar({ titulo: `${jaVem.join(", ")} já ${jaVem.length > 1 ? "estão" : "está"} a caminho`,
                texto: `${a.quando ? `Chega${a.quando.agora ? " agora" : ` por volta das ${a.quando.hhmm}`}. ` : "Já saiu do almoxarifado ou está no carrinho. "}Pedir como urgente mesmo assim?`, confirmar: "Pedir urgente mesmo assim" }))) return;
            comPinOuConfirmacao("Reposição urgente", pin => pedirReposicao(posto, { fluxo: b.dataset.fluxo, urgente: true, pin }));
            return;
        }
        if (acao === "abrirRep") { repAberta = `${b.dataset.postoId}|${b.dataset.fluxo}`; desenhar(); setTimeout(() => document.querySelector(".tp-rep-cheia .tp-pn, .tp-rep-cheia .tp-rep-pedir")?.focus(), 30); return; }
        if (acao === "fecharRep") { repAberta = null; desenhar(); return; }
        if (acao === "linhaParada") {
            const posto = Despacho.postos().find(p => p.id === b.dataset.postoId);
            if (posto) await linhaParada(posto);
            return;
        }
        // 0.41: guardados sem internet
        if (acao === "pinGuardado") {
            const g = Despacho.guardados().find(x => x.idem === b.dataset.idem);
            if (!g) return;
            pinAberto = { titulo: Despacho.nomeGuardado(g), texto: "Peça para um líder digitar o PIN. O pedido sai assim que a conexão voltar, com a hora em que foi feito.",
                executar: pin => { const r = Despacho.darPinGuardado(g.idem, pin); ui.aviso(r.ok ? "PIN anotado (só na memória do tablet). O pedido sai assim que a conexão voltar." : r.erro, r.ok ? "sucesso" : "erro"); desenhar(); } };
            pinDigitado = "";
            desenharPin();
            return;
        }
        if (acao === "descartarGuardado") {
            if (!await ui.confirmar({ titulo: "Descartar o pedido guardado?", texto: "Ele não vai sair quando a conexão voltar.", confirmar: "Descartar", perigo: true })) return;
            Despacho.descartarGuardado(b.dataset.idem);
            desenhar();
            return;
        }
        if (acao === "verRecusado") { Despacho.verRecusado(b.dataset.idem); desenhar(); return; }
        if (acao === "cancelarRep") {
            const id = Number(b.dataset.id);
            if (!await ui.confirmar({ titulo: "Cancelar o pedido de reposição?", texto: "O almoxarifado deixa de separar estas bandejas.", confirmar: "Cancelar o pedido", perigo: true })) return;
            const r = await Almox.cancelarReposicao(id, "cancelado no posto");
            if (!r.ok) ui.aviso(r.erro, "erro");
            desenhar();
            return;
        }
        if (acao === "usando") { gravarEmUso(b.dataset.postoId, b.dataset.carrinho); ui.aviso("Anotado: este carrinho está em uso.", "sucesso"); desenhar(); return; }
        if (acao === "pedir" || acao === "maisUm") {
            const x = botaoDe(b);
            if (x) await pedir(x.posto, x.b, { repetir: acao === "maisUm" });
            return;
        }
        if (acao === "pedirUrgente") {
            const x = botaoDe(b);
            if (!x) return;
            comPinOuConfirmacao(`${x.b.rotulo} · urgente`, pin => pedir(x.posto, x.b, { pin, repetir: true, urgente: true }));
            return;
        }
        if (acao === "urgente") {
            const id = Number(b.dataset.id);
            comPinOuConfirmacao(`Pedido #${id} · urgente`, async pin => {
                const r = await Despacho.tornarUrgente(id, pin);
                if (r.ok) ui.aviso(`Pedido #${id} agora é urgente.`, "sucesso"); else ui.aviso(r.erro, "erro");
                desenhar();
            });
            return;
        }
        if (acao === "cancelar") {
            const id = Number(b.dataset.id);
            if (!await ui.confirmar({ titulo: "Cancelar pedido", texto: `Cancelar o pedido #${id}?`, confirmar: "Cancelar pedido", perigo: true })) return;
            const r = await Despacho.cancelar(id);
            if (!r.ok) ui.aviso(r.erro, "erro");
            desenhar();
        }
    });
    document.addEventListener("input", e => {
        const q = e.target.closest("[data-rep-busca]");
        if (!q) return;
        filtroRep.set(q.dataset.repBusca, q.value);
        const posto = Despacho.postos().find(p => p.id === q.dataset.repBusca);
        const grade = q.closest(".tp-rep")?.querySelector(".tp-pns");
        if (!posto || !grade) return;
        const f = q.value.toLowerCase();
        grade.innerHTML = htmlPns(posto, (posto.partNumbers || []).filter(i => !f || `${i.pn} ${i.nome || ""}`.toLowerCase().includes(f)), marcadosRep.get(posto.id) || new Set());
    });
    document.addEventListener("change", e => {
        const c = e.target.closest("[data-junto]");
        if (c) { if (c.checked) juntos.add(c.dataset.junto); else juntos.delete(c.dataset.junto); }
    });
    document.getElementById("postoSair")?.addEventListener("click", () => {
        document.getElementById("postoMaisMenu")?.removeAttribute("open");
        document.body.classList.remove("tela-posto");
        mudarTela("postos");
    });
    document.getElementById("postoSairConta")?.addEventListener("click", async () => {
        const quem = Nuvem.perfil?.()?.email || "deste posto";
        const ok = await ui.confirmar({
            titulo: "Sair deste tablet?",
            texto: `A conta ${quem} sai deste aparelho. Para pedir de novo por aqui, é preciso entrar com o e-mail e a senha do posto.`,
            confirmar: "Sair"
        });
        if (ok) Nuvem.sair();
    });
    document.getElementById("postoTelaCheia")?.addEventListener("click", () => {
        document.getElementById("postoMaisMenu")?.removeAttribute("open");
        if (document.fullscreenElement) document.exitFullscreen?.();
        else document.documentElement.requestFullscreen?.().catch(() => {});
    });
    Despacho.ouvir(() => { if (document.getElementById("posto")?.classList.contains("ativa")) desenhar(); });

    return { abrir, desenhar, meusPostos, pedirPin, aoEvento, estadoCarrinho, emUsoDe, htmlPrevia };
})();

// "Meu PIN": líder, operador ou admin define o próprio PIN (nuvem)
(function () {
    const b = document.getElementById("btnMeuPin");
    if (!b || !window.Nuvem || !Nuvem.emNuvem()) return;
    b.hidden = !["admin", "operador", "lider"].includes(Nuvem.papel());
    b.addEventListener("click", async () => {
        const pin = await Usuarios.pedirPin("você");
        if (!pin) return;
        const { error } = await Nuvem.cliente().rpc("definir_pin", { p_usuario: Nuvem.usuario().id, p_pin: pin });
        ui.aviso(error ? Nuvem.traduzirErro(error) : "Seu PIN foi definido.", error ? "erro" : "sucesso");
    });
})();

// Número no menu: pedidos esperando AGV
window.aoMudarDespacho = () => {
    const b = document.getElementById("menuBadgeDespacho");
    if (!b) return;
    const n = Despacho.lista().filter(p => p.estado === "pendente").length;
    b.hidden = !n;
    if (b.textContent !== String(n)) b.textContent = n;
};

// O tablet do posto (papel Posto na nuvem) abre direto na tela do posto
if (window.Nuvem && Nuvem.emNuvem() && Nuvem.papel() === "posto") {
    setTimeout(() => mudarTela("posto"), 0);
}
Despacho.iniciar();
