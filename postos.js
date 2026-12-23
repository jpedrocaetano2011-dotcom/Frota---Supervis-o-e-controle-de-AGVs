/* ============================================================
   POSTOS — cadastro (Operação › Postos) e a tela do posto (tablet)
   ============================================================
   Posto = um lugar que pede missões. 0.38: três tipos:
     chamada        botões que chamam missões (pedir kit, levar vazio)
     transferencia  o carrinho do posto recebe as caixas do carrinho de rota
     troca          dois carrinhos (Carrinho 1 e 2), cada um com a sua vaga e a
                    sua tag; o Atta leva o vazio e traz o cheio à mesma vaga
     reposicao      (0.39) estante com muitos part numbers: o tablet marca o que
                    acabou e quantas bandejas; o almoxarifado monta o carrinho
                    de rota e o Atta solta a bandeja no encosto
   Cadastro: lista à esquerda, o posto escolhido no painel à direita.
   "Quem atende" sai sozinho da missão (os modelos que servem); o resto fica
   escondido em "mudar". O supermercado também é um posto (botões "pronto").
   A tela do posto é uma página só: mostra os postos do usuário logado
   (1 posto: tela inteira; 2: lado a lado; 3 ou mais: abas), com um desenho
   por tipo. O que pede atenção (confirmar, aviso) sobe em tela cheia com som.
*/

const TIPOS_POSTO = {
    chamada: { nome: "Chamada", texto: "Botões que chamam missões: pedir kit, levar o vazio." },
    transferencia: { nome: "Transferência", texto: "O carrinho de rota encosta e passa as caixas para o carrinho do posto." },
    troca: { nome: "Troca", texto: "Dois carrinhos: o Atta leva o vazio e traz o cheio à mesma vaga." },
    reposicao: { nome: "Reposição", texto: "Estante de muitos itens: o tablet marca o que acabou; a bandeja chega no carrinho de rota." }
};

// desenhos pequenos de cada tipo (cadastro) e ícones dos módulos (botões do tablet)
const DESENHO_TIPO = {
    chamada: `<svg viewBox="0 0 64 40" aria-hidden="true"><rect x="8" y="6" width="22" height="28" rx="4" class="d-tablet"/><rect x="12" y="11" width="14" height="7" rx="2" class="d-botao"/><rect x="12" y="21" width="14" height="7" rx="2" class="d-botao"/><path d="M36 20h18M48 14l6 6-6 6" class="d-seta"/></svg>`,
    transferencia: `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M2 34h60" class="d-chao"/><rect x="4" y="22" width="12" height="7" rx="2" class="d-atta"/><rect x="17" y="14" width="16" height="15" rx="2" class="d-carro"/><rect x="38" y="14" width="18" height="15" rx="2" class="d-posto"/><path d="M33 10h6" class="d-seta"/></svg>`,
    troca: `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M2 34h60" class="d-chao"/><rect x="5" y="12" width="20" height="17" rx="2" class="d-carro"/><text x="15" y="24" class="d-n">1</text><rect x="32" y="12" width="20" height="17" rx="2" class="d-carro vazio"/><text x="42" y="24" class="d-n">2</text><path d="M54 8c4 4 4 10 0 14" class="d-seta"/></svg>`,
    reposicao: `<svg viewBox="0 0 64 40" aria-hidden="true"><path d="M2 34h60" class="d-chao"/><rect x="4" y="22" width="12" height="7" rx="2" class="d-atta"/><rect x="17" y="10" width="17" height="19" rx="2" class="d-carro"/><path d="M19 16h13M19 22h13" class="d-seta"/><rect x="40" y="18" width="16" height="11" rx="2" class="d-posto"/><path d="M42 23h12" class="d-seta"/></svg>`
};
// 0.39: cores dos cartões da estante (o operador acha o item pela cor)
const CORES_CARTAO = [["amarelo", "Amarelo", "#F5C431"], ["rosa", "Rosa", "#F08CC8"], ["azul", "Azul", "#6FA8F0"], ["laranja", "Laranja", "#F39A4C"],
    ["vermelho", "Vermelho", "#F06A6A"], ["branco", "Branco", "#E9EDF2"], ["verde", "Verde", "#7ED39A"], ["roxo", "Roxo", "#B79CF0"], ["cinza", "Cinza", "#AEB8C4"]];
const corCartao = c => (CORES_CARTAO.find(x => x[0] === c) || CORES_CARTAO[5])[2];
const ICONE_MODULO = {
    E: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="8" y="10" width="32" height="20" rx="3" class="i-carga"/><path d="M12 30v6M36 30v6" class="i-traco"/><circle cx="12" cy="39" r="3" class="i-roda"/><circle cx="36" cy="39" r="3" class="i-roda"/><path d="M14 17h20M14 23h20" class="i-traco fino"/></svg>`,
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
    let rascunho = null;         // cópia em edição
    let filtroTipo = "todos";
    let abertoAtende = new Set();   // botões com "quem atende" aberto

    const podeEditar = () => !window.Nuvem || Nuvem.pode("administrar");
    const tipoDe = p => (p && TIPOS_POSTO[p.tipo] ? p.tipo : "chamada");

    function pontosDaPlanta() {
        const planta = plantaPublicada();
        const estacoes = (planta.estacoes || []).map(e => ({ id: e.id, texto: `${e.nome || "estação"} (${e.id})` }));
        const nos = planta.nos.filter(n => n.tipo === "ESTACAO" && !planta.estacoes.some(e => e.id === n.id))
            .map(n => ({ id: n.id, texto: `${n.nome ? n.nome + " " : ""}(${n.id})` }));
        return estacoes.concat(nos);
    }

    async function carregarUsuarios() {
        if (!window.Nuvem || !Nuvem.emNuvem() || !Nuvem.pode("administrar")) { usuariosPosto = []; return; }
        const { data } = await Nuvem.cliente().from("perfis").select("usuario_id, email, nome, papel").eq("empresa_id", Nuvem.empresa().id).eq("papel", "posto").order("email");
        usuariosPosto = (data || []).map(u => ({ id: u.usuario_id, nome: u.nome, email: u.email }));
    }

    // Módulos que a missão pede, pelas estações dela (0.16): kit = G, carrinho = E...
    function modulosDaMissao(idMissao) {
        const m = (missoes || []).find(x => x.id === idMissao);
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
    const nomeModelo = id => (typeof Modelos !== "undefined" ? Modelos.nome(id) : id);

    /* ========================================================
       LISTA
       ======================================================== */

    function pedidosAbertos(id) {
        return Despacho.lista().filter(p => p.posto === id && Despacho.ESTADOS_ATIVOS.includes(p.estado)).length;
    }

    function htmlLista(lista) {
        const busca = (document.getElementById("pcBusca")?.value || "").trim().toLowerCase();
        const cont = { todos: lista.length, chamada: 0, transferencia: 0, troca: 0, reposicao: 0 };
        lista.forEach(p => cont[tipoDe(p)]++);
        const vis = lista.filter(p => (filtroTipo === "todos" || tipoDe(p) === filtroTipo) && (!busca || `${p.id} ${p.nome} ${p.ponto}`.toLowerCase().includes(busca)));
        const chips = [["todos", "Todos"], ["chamada", "Chamada"], ["transferencia", "Transferência"], ["troca", "Troca"], ["reposicao", "Reposição"]].filter(([k]) => k === "todos" || cont[k])
            .map(([k, t]) => `<button type="button" class="mt-filtro ${filtroTipo === k ? "ativo" : ""}" data-pc-filtro="${k}" aria-pressed="${filtroTipo === k}">${t} <b>${cont[k]}</b></button>`).join("");
        const itens = vis.map(p => {
            const t = tipoDe(p), n = pedidosAbertos(p.id);
            const sel = p.id === selecionado;
            const sub = t === "troca" ? `${(p.carrinhos || []).length} carrinhos` : t === "reposicao" ? `${(p.partNumbers || []).length} part numbers` : `${(p.botoes || []).length} botõ${(p.botoes || []).length === 1 ? "ão" : "es"}`;
            const tablet = (p.usuarios || []).length;
            return `<button type="button" class="pc-item ${sel ? "selecionado" : ""}" data-pc-posto="${esc(p.id)}" aria-current="${sel}">
                <span class="pc-item-desenho">${DESENHO_TIPO[t]}</span>
                <span class="pc-item-txt"><b>${esc(p.nome || p.id)}</b><small><span class="mono">${esc(p.id)}</span> · ${TIPOS_POSTO[t].nome} · ${sub}${p.ponto ? "" : " · <em>sem ponto</em>"}</small></span>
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
            <div class="pc-itens">${itens || `<p class="suave pc-vazio">${lista.length ? "Nada encontrado." : "Nenhum posto ainda. Um posto é quem pede missões pelo tablet: “Prensa 1”, com os botões “Pedir kit” e “Levar vazio”."}</p>`}</div>
        </aside>`;
    }

    /* ========================================================
       PAINEL DO POSTO
       ======================================================== */

    const opcoesMissao = sel => `<option value="">— missão —</option>` + (missoes || []).map(m =>
        `<option value="${esc(m.id)}" ${m.id === sel ? "selected" : ""}>${esc(m.id)} · ${esc(m.nome || "")}</option>`).join("") +
        (sel && !(missoes || []).some(m => m.id === sel) ? `<option value="${esc(sel)}" selected>${esc(sel)} (não existe)</option>` : "");

    // "Quem atende": automático pelos modelos que servem; "mudar" abre o resto
    function htmlQuemAtende(b, i, pode) {
        if (typeof Modelos === "undefined" || !Modelos.disponiveis().length || !b.missao) return "";
        const servem = modelosCompativeis(b.missao).map(m => m.id);
        const marcados = (b.modelos || []).length ? b.modelos : servem;
        const auto = !(b.modelos || []).length || (marcados.length === servem.length && marcados.every(x => servem.includes(x)));
        const preferidos = new Set(b.preferidos || []);
        const resumo = `${marcados.map(nomeModelo).join(", ") || "nenhum modelo serve"}${auto ? " · automático" : ""}${preferidos.size ? ` · prefere ${[...preferidos].join(", ")}` : ""}`;
        const aberto = abertoAtende.has(i);
        const frota = typeof agvs !== "undefined" ? Object.values(agvs).filter(a => marcados.includes(a.modelo)) : [];
        const espera = Number(b.esperaPreferidoS ?? 120);
        return `<div class="pc-atende" data-atende="${i}">
            <button type="button" class="pc-atende-resumo" data-pc="atende" aria-expanded="${aberto}"><span>Quem atende</span><b>${esc(resumo)}</b><em>${aberto ? "fechar" : "mudar"}</em></button>
            ${aberto ? `<div class="pc-atende-corpo">
                <div class="pc-checks">${Modelos.disponiveis().map(m => {
                    const ok = servem.includes(m.id);
                    return `<label class="rotina-check ${ok ? "" : "nao-serve"}"><input type="checkbox" data-campo="modelo" data-modelo="${esc(m.id)}" ${marcados.includes(m.id) ? "checked" : ""} ${ok ? "" : "disabled"} ${pode}><span>${esc(m.nome)}</span></label>`;
                }).join("")}</div>
                ${frota.length ? `<div class="pc-checks"><span class="pc-mini-rot">Preferidos</span>${frota.map(a => `<label class="rotina-check"><input type="checkbox" data-campo="preferido" data-agv="${esc(a.id)}" ${preferidos.has(a.id) ? "checked" : ""} ${pode}><span>${esc(a.id)}</span></label>`).join("")}</div>
                <div class="pc-checks ${preferidos.size ? "" : "apagado"}"><label class="rotina-check"><input type="checkbox" data-campo="soEstes" ${b.soEstes ? "checked" : ""} ${pode}><span>Só estes (espera se estiverem ocupados)</span></label>
                    <label class="pc-mini-rot">sem eles, outro depois de <select data-campo="esperaPreferidoS" ${pode}>${[[60, "1 min"], [120, "2 min"], [300, "5 min"], [600, "10 min"]].map(([v, t]) => `<option value="${v}" ${v === espera ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>` : ""}
            </div>` : ""}
        </div>`;
    }

    function htmlBotoes(p, pode) {
        const botoes = (p.botoes || []).map((b, i) => {
            const mods = modulosDaMissao(b.missao);
            return `<div class="pc-botao" data-botao="${i}">
                <div class="pc-botao-topo"><span class="pc-botao-icone">${ICONE_MODULO[mods.length === 1 ? mods[0] : ""] || ICONE_MODULO[""]}</span>
                    <input type="text" data-campo="rotulo" value="${esc(b.rotulo || "")}" placeholder="Rótulo (ex.: Pedir kit)" aria-label="Rótulo do botão ${i + 1}" maxlength="40" ${pode}>
                    ${pode ? "" : ""}<button type="button" class="pc-tirar" data-pc="tirarBotao" aria-label="Tirar o botão ${i + 1}" title="Tirar" ${pode}>${ui.icone("x")}</button></div>
                <label class="mt-campo"><span>Missão</span><select data-campo="missao" aria-label="Missão do botão ${i + 1}" ${pode}>${opcoesMissao(b.missao)}</select></label>
                <label class="mt-campo"><span>O que leva (opcional)</span><input type="text" data-campo="carga" value="${esc(b.carga || "")}" maxlength="120" placeholder="Kit chicote 45" ${pode}></label>
                ${htmlQuemAtende(b, i, pode)}
            </div>`;
        }).join("");
        return `<div class="pc-botoes">${botoes}
            ${(p.botoes || []).length < 6 && !pode ? `<button type="button" class="pc-botao-novo" data-pc="maisBotao">${ui.icone("mais")}<span>Botão</span></button>` : ""}</div>`;
    }

    function htmlCarrinhos(p, pode) {
        const pontos = pontosDaPlanta();
        const cs = (p.carrinhos && p.carrinhos.length ? p.carrinhos : [{ id: "C1", nome: "Carrinho 1" }, { id: "C2", nome: "Carrinho 2" }]);
        return `<div class="pc-carrinhos">${cs.map((c, i) => `<div class="pc-carrinho" data-carrinho="${i}">
            <div class="pc-carrinho-desenho">${desenhoCarrinho(i + 1, "cheio", true)}</div>
            <div class="pc-carrinho-campos">
                <label class="mt-campo"><span>Nome</span><input type="text" data-campo="cNome" value="${esc(c.nome || `Carrinho ${i + 1}`)}" maxlength="30" ${pode}></label>
                <label class="mt-campo"><span>Tag do carrinho</span><input type="text" data-campo="cTag" value="${esc(c.tag || "")}" maxlength="10" placeholder="qualquer" spellcheck="false" class="mono" ${pode}></label>
                <label class="mt-campo largo"><span>Vaga (onde ele fica no posto)</span><select data-campo="cVaga" ${pode}><option value="">—</option>${pontos.map(o => `<option value="${esc(o.id)}" ${o.id === c.vaga ? "selected" : ""}>${esc(o.texto)}</option>`).join("")}</select></label>
                <label class="mt-campo"><span>Levar vazio (missão)</span><select data-campo="cMissao" ${pode}>${opcoesMissao(c.missao)}</select></label>
                <label class="mt-campo"><span>Trazer cheio (missão)</span><select data-campo="cDevolver" ${pode}>${opcoesMissao(c.devolver)}</select></label>
            </div>
        </div>`).join("")}</div>
        <p class="mt-nota">O tablet mostra os dois carrinhos e um botão “Trocar” em cada. “Trazer cheio” sai pelo botão “pronto” do supermercado (Missões › + Nova › Troca cria tudo junto).</p>`;
    }

    // missões de transferência que passam neste posto
    function rotasQuePassam(p) {
        if (!p.ponto) return [];
        const planta = plantaPublicada();
        const nos = new Set((Planta.candidatosDestino(planta, p.ponto)?.nos || []).map(n => n.id).concat([p.ponto]));
        return (missoes || []).filter(m => (m.etapas || []).some(e => e.tipo === "IR_PARA" && (e.destino === p.ponto || nos.has(e.destino))) &&
            (m.modelo === "transferencia" || (m.etapas || []).some(e => e.chegada)));
    }

    function htmlPainel(p, criando) {
        const pode = podeEditar() ? "" : "disabled";
        const t = tipoDe(p);
        const pontos = pontosDaPlanta();
        const salvo = !criando && Despacho.postos().find(x => x.id === selecionado);
        const alterado = criando || !salvo || JSON.stringify(normalizarParaComparar(salvo)) !== JSON.stringify(normalizarParaComparar(p));
        const usuarios = window.Nuvem && Nuvem.emNuvem()
            ? `<section class="pc-secao"><h3>Tablets</h3>${usuariosPosto.length ? `<div class="pc-checks">${usuariosPosto.map(u => `<label class="rotina-check"><input type="checkbox" data-usuario="${esc(u.id)}" ${(p.usuarios || []).includes(u.id) ? "checked" : ""} ${pode}><span>${esc(u.nome || u.email)}</span></label>`).join("")}</div>`
                : `<p class="suave">Nenhum usuário com papel Posto. Convide em Usuários (um por posto).</p>`}</section>` : "";
        let corpo = "";
        if (t === "troca") corpo = `<section class="pc-secao"><h3>Os dois carrinhos</h3>${htmlCarrinhos(p, pode)}</section>`;
        else if (t === "reposicao") corpo = htmlReposicaoCadastro(p, pode);
        else {
            const rotas = t === "transferencia" ? rotasQuePassam(p) : [];
            corpo = (t === "transferencia" ? `<section class="pc-secao"><h3>Rotas que passam aqui</h3>${rotas.length ? `<ul class="pc-rotas">${rotas.map(m => `<li><button type="button" class="btn-link" data-pc="abrirMissao" data-missao="${esc(m.id)}">${esc(m.id)} · ${esc(m.nome)}</button></li>`).join("")}</ul>` : `<p class="suave">Nenhuma missão de transferência encosta em ${esc(p.ponto || "—")}. Crie em Missões › + Nova › Transferência.</p>`}</section>` : "") +
                `<section class="pc-secao"><h3>Botões do tablet ${t === "transferencia" ? "<small class='suave'>(opcional: chamar a rota agora, levar vazio)</small>" : ""}</h3>${htmlBotoes(p, pode)}</section>`;
        }
        return `<section class="card pc-painel" data-painel-posto="${esc(criando ? "" : p.id)}">
            <div class="pc-topo">
                <div class="mt-titulo">
                    <input type="text" class="mt-nome" data-campo="nome" value="${esc(p.nome || "")}" placeholder="Nome do posto" maxlength="60" aria-label="Nome do posto" ${pode}>
                    <div class="mt-meta">
                        <label class="mt-meta-campo">ID <input type="text" data-campo="id" value="${esc(p.id)}" maxlength="16" class="mono pc-id" ${pode}></label>
                        <label class="mt-meta-campo">Ponto <select data-campo="ponto" ${pode}><option value="">— sem ponto —</option>${pontos.map(o => `<option value="${esc(o.id)}" ${o.id === p.ponto ? "selected" : ""}>${esc(o.texto)}</option>`).join("")}${p.ponto && !pontos.some(o => o.id === p.ponto) ? `<option value="${esc(p.ponto)}" selected>${esc(p.ponto)} (não existe na planta)</option>` : ""}</select></label>
                        <span class="mt-estado ${alterado ? "ambar" : "verde"}">${criando ? "novo, ainda não salvo" : alterado ? "alterações não salvas" : "salvo"}</span>
                    </div>
                </div>
                <div class="mt-acoes">
                    ${!criando ? `<button type="button" class="btn" data-pc="abrirTela">Abrir a tela do posto</button>` : ""}
                    ${podeEditar() ? `<details class="mt-mais"><summary class="btn btn-icone" aria-label="Mais" title="Mais"><svg class="icone" viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg></summary>
                        <div class="mt-mais-menu"><button type="button" class="perigo" data-pc="${criando ? "descartar" : "excluir"}">${criando ? "Descartar" : "Excluir o posto"}</button></div></details>` : ""}
                    ${podeEditar() ? `<button type="button" class="btn btn-primario" data-pc="salvar">Salvar</button>` : ""}
                </div>
            </div>
            <div class="pc-tipos" role="radiogroup" aria-label="Tipo de posto">${Object.entries(TIPOS_POSTO).map(([k, x]) =>
                `<label class="pc-tipo ${t === k ? "ativo" : ""}"><input type="radio" name="pcTipo" data-campo="tipo" value="${k}" ${t === k ? "checked" : ""} ${pode}>${DESENHO_TIPO[k]}<span><b>${x.nome}</b><small>${x.texto}</small></span></label>`).join("")}</div>
            <div class="pc-corpo">
                ${corpo}
                <section class="pc-secao pc-lado">
                    <h3>Opções</h3>
                    <label class="rotina-check"><input type="checkbox" data-campo="permiteUrgente" ${p.permiteUrgente ? "checked" : ""} ${pode}><span>Aceita pedido urgente (com o PIN de um líder)</span></label>
                    ${!criando && typeof Programacao !== "undefined" ? `<details class="pc-pessoas"><summary>Pessoas do posto e PIN pessoal</summary>${Programacao.htmlPessoas(p, podeEditar())}</details>` : ""}
                </section>
                ${usuarios}
            </div>
        </section>`;
    }
    // 0.39: Reposição: os part numbers da estante (com a cor do cartão) e o circuito do carrinho de rota
    function htmlReposicaoCadastro(p, pode) {
        const pns = p.partNumbers || [];
        const circuitos = typeof Almox !== "undefined" ? Almox.circuitos() : [];
        const noCircuito = circuitos.filter(c => c.postos.includes(p.id)).map(c => c.nome);
        const opCor = sel => CORES_CARTAO.map(([k, r]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${r}</option>`).join("");
        const linhas = pns.map((i, n) => `<div class="pc-pn" data-pn="${n}">
                <span class="pc-pn-cor" style="background:${corCartao(i.cor)}" aria-hidden="true"></span>
                <input type="text" data-campo="pn" value="${esc(i.pn)}" maxlength="30" class="mono" placeholder="Part number" aria-label="Part number ${n + 1}" ${pode}>
                <input type="text" data-campo="pnNome" value="${esc(i.nome || "")}" maxlength="60" placeholder="Descrição (opcional)" aria-label="Descrição" ${pode}>
                <select data-campo="pnCor" aria-label="Cor do cartão" ${pode}>${opCor(i.cor || "branco")}</select>
                ${pode ? "" : `<button type="button" class="btn btn-mini" data-pc="tirarPn" aria-label="Tirar ${esc(i.pn)}">×</button>`}
            </div>`).join("");
        return `<section class="pc-secao pc-secao-pn"><h3>Part numbers da estante <small class="suave">${pns.length}/120 · a cor é a do cartão da caixa</small></h3>
                ${pns.length ? `<div class="pc-pns">${linhas}</div>` : `<p class="suave">Nenhum part number ainda. O tablet mostra estes itens para o operador marcar o que acabou.</p>`}
                ${pode ? "" : `<div class="pc-pn-acoes"><button type="button" class="btn btn-mini" data-pc="maisPn">+ Part number</button><button type="button" class="btn btn-mini" data-pc="colarPns">Colar uma lista</button></div>`}
            </section>
            <section class="pc-secao"><h3>Como chega</h3>
                <p class="suave">O almoxarifado monta as bandejas num carrinho de rota. O Atta encosta neste posto uma vez por bandeja: cada encosto solta a cheia e recolhe a vazia.</p>
                <p>${noCircuito.length ? `No circuito ${esc(noCircuito.join(", "))}.` : `Em nenhum circuito ainda: o pedido sai numa viagem avulsa. Cadastre os circuitos no Almoxarifado › Configurar.`}</p>
                ${p.ponto ? "" : `<p class="vermelho">Escolha o ponto da planta onde o Atta encosta.</p>`}
            </section>`;
    }
    function lerColagem(texto) {
        // uma linha por item: "PN; descrição; cor" (aceita tab ou vírgula; a cor é opcional)
        const cores = new Map(CORES_CARTAO.map(([k, r]) => [r.toLowerCase(), k]).concat(CORES_CARTAO.map(([k]) => [k, k])));
        return String(texto || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
            const c = l.split(/\t|;|,/).map(x => x.trim());
            const cor = cores.get((c[2] || c[1] || "").toLowerCase());
            return { pn: (c[0] || "").slice(0, 30), nome: (cores.has((c[1] || "").toLowerCase()) ? "" : c[1] || "").slice(0, 60), cor: cor || "branco" };
        }).filter(i => i.pn);
    }
    const normalizarParaComparar = p => ({ id: p.id, nome: p.nome || "", ponto: p.ponto || "", tipo: tipoDe(p), permiteUrgente: Boolean(p.permiteUrgente), pinPessoal: Boolean(p.pinPessoal),
        usuarios: (p.usuarios || []).slice().sort(), botoes: (p.botoes || []).map(b => ({ rotulo: b.rotulo || "", missao: b.missao || "", carga: b.carga || "", modelos: b.modelos || [], preferidos: b.preferidos || [], soEstes: Boolean(b.soEstes) })),
        carrinhos: tipoDe(p) === "troca" ? (p.carrinhos || []) : [],
        partNumbers: tipoDe(p) === "reposicao" ? (p.partNumbers || []).map(i => ({ pn: i.pn, nome: i.nome || "", cor: i.cor || "" })) : [] });

    // Lê o painel (os campos que estão na tela) para o rascunho
    function lerPainel(painel) {
        if (!painel || !rascunho) return rascunho;
        const v = c => painel.querySelector(`[data-campo="${c}"]`);
        const r = rascunho;
        if (v("nome")) r.nome = v("nome").value.trim();
        if (v("id")) r.id = v("id").value.trim();
        if (v("ponto")) r.ponto = v("ponto").value;
        const tipo = painel.querySelector('[data-campo="tipo"]:checked');
        if (tipo) r.tipo = tipo.value;
        if (v("permiteUrgente")) r.permiteUrgente = v("permiteUrgente").checked;
        if (v("pinPessoal")) r.pinPessoal = v("pinPessoal").checked;
        const pns = [...painel.querySelectorAll("[data-pn]")];
        if (pns.length || r.tipo === "reposicao") r.partNumbers = pns.map(l => ({ pn: l.querySelector('[data-campo="pn"]').value.trim(), nome: l.querySelector('[data-campo="pnNome"]').value.trim(), cor: l.querySelector('[data-campo="pnCor"]').value }));
        const linhas = [...painel.querySelectorAll("[data-botao]")];
        if (linhas.length || !["troca", "reposicao"].includes(r.tipo)) r.botoes = linhas.map(l => {
            const b = { rotulo: l.querySelector('[data-campo="rotulo"]').value.trim(), missao: l.querySelector('[data-campo="missao"]').value };
            const antes = (r.botoes || [])[Number(l.dataset.botao)] || {};
            const carga = (l.querySelector('[data-campo="carga"]')?.value || "").trim().slice(0, 120);
            if (carga) b.carga = carga;
            const atende = l.querySelector(".pc-atende-corpo");
            if (atende) {
                const modelos = [...atende.querySelectorAll('[data-campo="modelo"]')].filter(c => c.checked && !c.disabled).map(c => c.dataset.modelo);
                const preferidos = [...atende.querySelectorAll('[data-campo="preferido"]')].filter(c => c.checked).map(c => c.dataset.agv);
                if (modelos.length) b.modelos = modelos;
                if (preferidos.length) {
                    b.preferidos = preferidos;
                    if (atende.querySelector('[data-campo="soEstes"]')?.checked) b.soEstes = true;
                    b.esperaPreferidoS = Number(atende.querySelector('[data-campo="esperaPreferidoS"]')?.value) || 120;
                }
            } else ["modelos", "preferidos", "soEstes", "esperaPreferidoS", "carrinho"].forEach(k => { if (antes[k] !== undefined && antes.missao === b.missao) b[k] = antes[k]; });
            return b;
        });
        const cs = [...painel.querySelectorAll("[data-carrinho]")];
        if (cs.length) r.carrinhos = cs.map((l, i) => {
            const q = c => l.querySelector(`[data-campo="${c}"]`)?.value || "";
            const tag = Planta.normalizarRfid ? Planta.normalizarRfid(q("cTag")) : q("cTag").trim().toUpperCase();
            return { id: "C" + (i + 1), nome: q("cNome").trim() || `Carrinho ${i + 1}`, tag: tag ? String(tag).slice(0, 10) : "", vaga: q("cVaga"), missao: q("cMissao"), devolver: q("cDevolver") };
        });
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
            const base = lista.find(p => p.id === selecionado);
            rascunho = base ? Object.assign(JSON.parse(JSON.stringify(base)), { _de: base.id }) : null;
            abertoAtende = new Set();
        }
        // não redesenha o painel por cima de quem está digitando
        const foco = document.activeElement;
        const painelAtual = caixa.querySelector(".pc-painel");
        const digitando = foco && painelAtual && painelAtual.contains(foco) && foco.matches("input[type=text], input:not([type]), input[type=password]");
        const painel = rascunho ? htmlPainel(rascunho, criando) : `<section class="card pc-painel pc-painel-vazio"><h2>Nenhum posto</h2><p class="suave">Crie o primeiro com <b>+ Posto</b>, ou pelos modelos em Missões › + Nova (a Troca cria o posto e os botões do supermercado).</p></section>`;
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

    async function abrir() {
        await carregarUsuarios();
        desenhar();
    }

    async function selecionar(id) {
        const painel = document.querySelector("#postosLista .pc-painel");
        if (rascunho && painel) lerPainel(painel);
        const salvo = selecionado ? Despacho.postos().find(p => p.id === selecionado) : null;
        const sujo = rascunho && (selecionado === "" || (salvo && JSON.stringify(normalizarParaComparar(salvo)) !== JSON.stringify(normalizarParaComparar(rascunho))));
        if (sujo && id !== selecionado && !(await ui.confirmar({ titulo: "Descartar alterações?", texto: `O posto ${rascunho.id || "novo"} tem mudanças não salvas.`, confirmar: "Descartar", perigo: true }))) return;
        selecionado = id;
        rascunho = null;
        desenhar();
    }

    // troca: os botões saem dos carrinhos (Trocar o Carrinho 1, 2)
    function botoesDaTroca(p) {
        return (p.carrinhos || []).filter(c => c.missao).map(c => {
            const antes = (p.botoes || []).find(b => b.carrinho === c.id || b.missao === c.missao) || {};
            const b = { rotulo: `Trocar o ${c.nome}`, missao: c.missao, carrinho: c.id };
            ["modelos", "preferidos", "soEstes", "esperaPreferidoS"].forEach(k => { if (antes[k] !== undefined && antes.missao === c.missao) b[k] = antes[k]; });
            return b;
        });
    }

    async function salvar() {
        const painel = document.querySelector("#postosLista .pc-painel");
        const p = JSON.parse(JSON.stringify(lerPainel(painel)));
        const idAntigo = selecionado || null;
        delete p._de;
        if (!/^[A-Za-z0-9_-]{1,16}$/.test(p.id)) { ui.aviso("ID do posto: até 16 letras, números, - ou _.", "aviso"); return; }
        if (!p.nome) { ui.aviso("Dê um nome ao posto.", "aviso"); return; }
        if (Despacho.postos().some(x => x.id === p.id && x.id !== idAntigo)) { ui.aviso(`Já existe o posto ${p.id}.`, "aviso"); return; }
        p.tipo = tipoDe(p);
        if (p.tipo === "troca") {
            p.carrinhos = (p.carrinhos || []).slice(0, 2);
            if (p.carrinhos.length < 2 || p.carrinhos.some(c => !c.vaga || !c.missao)) { ui.aviso("Troca: cada carrinho precisa da vaga e da missão de levar vazio.", "aviso"); return; }
            if (p.carrinhos[0].vaga === p.carrinhos[1].vaga) { ui.aviso("Cada carrinho tem a sua vaga: escolha duas estações diferentes.", "aviso"); return; }
            p.botoes = botoesDaTroca(p);
            if (!p.ponto) p.ponto = p.carrinhos[0].vaga;
        } else p.carrinhos = [];
        if (p.tipo === "reposicao") {
            // 0.39: sem botões; o tablet pede bandejas ao almoxarifado
            p.botoes = [];
            const vistos = new Set();
            p.partNumbers = (p.partNumbers || []).filter(i => i.pn).filter(i => !vistos.has(i.pn) && vistos.add(i.pn)).slice(0, 120);
            if (!p.ponto) { ui.aviso("Reposição: escolha o ponto da planta onde o Atta encosta.", "aviso"); return; }
        } else p.partNumbers = [];
        p.botoes = (p.botoes || []).filter(b => b.missao || b.rotulo);
        const semMissao = p.botoes.find(b => !b.missao);
        if (semMissao) { ui.aviso(`Escolha a missão do botão “${semMissao.rotulo}”.`, "aviso"); return; }
        // quem atende: automático (os modelos que servem para a missão) quando ninguém mudou
        p.botoes.forEach(b => {
            if (!(b.modelos || []).length) { const m = modelosCompativeis(b.missao).map(x => x.id); if (m.length) b.modelos = m; }
            if (!b.rotulo) b.rotulo = Despacho.nomeMissao(b.missao);
        });
        const semQuem = typeof Modelos !== "undefined" && Modelos.disponiveis().length && p.botoes.find(b => !(b.modelos || []).length);
        if (semQuem) { ui.aviso(`Nenhum modelo de Atta serve para a missão do botão “${semQuem.rotulo}”. Confira as estações da missão.`, "aviso"); return; }
        try {
            if (await Nuvem.salvarPosto(p, idAntigo)) {
                selecionado = p.id;
                rascunho = null;
                ui.aviso(`Posto ${p.id} salvo.`, "sucesso");
                desenhar();
            }
        } catch (e) {
            ui.aviso(`Não foi possível salvar o posto: ${Nuvem.traduzirErro(e)}`, "erro");
        }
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
            novasMissoes.length ? `Missões: ${novasMissoes.map(m => m.id).join(", ")}.` : "",
            novosPostos.length ? `Postos: ${novosPostos.map(p => `${p.id} ${p.nome}`).join(", ")}.` : "",
            "Nada do que já existe é trocado (IDs repetidos ficam de fora).",
            faltam.length ? `Atenção: sua planta não tem ${faltam.slice(0, 4).join(", ")}${faltam.length > 4 ? "…" : ""}; essas missões só funcionam na metalúrgica de exemplo (Planta › Exemplo), ou depois de você trocar os destinos.` : ""
        ].filter(Boolean).join(" ");
        if (!await ui.confirmar({ titulo: "Adicionar exemplos do Despacho", texto, confirmar: "Adicionar" })) return;
        if (novasMissoes.length) {
            missoes.push(...novasMissoes);
            salvarMissoesNoNavegador();
            if (typeof renderizarListaMissoes === "function") renderizarListaMissoes();
        }
        try { for (const p of novosPostos) await Nuvem.salvarPosto(p, null); } catch (e) { ui.aviso(`Postos: ${Nuvem.traduzirErro(e)}`, "erro"); }
        ui.aviso(`Adicionado: ${novasMissoes.length} missão(ões) e ${novosPostos.length} posto(s).`, "sucesso");
        desenhar();
    }

    /* ---------------- eventos do cadastro ---------------- */

    document.addEventListener("change", e => {
        const painel = e.target.closest("#postosLista .pc-painel");
        if (!painel || !rascunho) return;
        const c = e.target.dataset.campo;
        const linha = e.target.closest("[data-botao]");
        lerPainel(painel);
        if (c === "missao" && linha) {
            const b = rascunho.botoes[Number(linha.dataset.botao)];
            if (b) { delete b.modelos; delete b.preferidos; delete b.soEstes; if (!b.rotulo) b.rotulo = Despacho.nomeMissao(b.missao); }
        }
        if (["tipo", "missao", "modelo", "preferido", "ponto", "cMissao", "cVaga", "pnCor"].includes(c)) redesenharPainel();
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
        const f = e.target.closest("[data-pc-filtro]");
        if (f) { filtroTipo = f.dataset.pcFiltro; desenhar(); return; }
        const b = e.target.closest("[data-pc]");
        if (!b) return;
        const acao = b.dataset.pc;
        const painel = b.closest(".pc-painel");
        if (acao === "novo") {
            const usados = new Set(Despacho.postos().map(p => p.id));
            let n = 1;
            while (usados.has("P" + n)) n++;
            await selecionar("");
            if (selecionado !== "") return;
            rascunho = { id: "P" + n, nome: "", ponto: "", tipo: "chamada", botoes: [{ rotulo: "Pedir kit", missao: "" }], permiteUrgente: false, usuarios: [], carrinhos: [] };
            desenhar();
            setTimeout(() => document.querySelector('#postosLista .pc-painel [data-campo="nome"]')?.focus(), 30);
            return;
        }
        if (acao === "exemplos") { b.closest("details")?.removeAttribute("open"); adicionarExemplos(); return; }
        if (!painel || !rascunho) return;
        lerPainel(painel);
        if (acao === "maisPn") {
            rascunho.partNumbers = (rascunho.partNumbers || []).concat([{ pn: "", nome: "", cor: "amarelo" }]).slice(0, 120);
            redesenharPainel();
            setTimeout(() => { const l = [...document.querySelectorAll('#postosLista [data-pn] [data-campo="pn"]')].pop(); l?.focus(); }, 30);
            return;
        }
        if (acao === "tirarPn") { rascunho.partNumbers.splice(Number(b.closest("[data-pn]").dataset.pn), 1); redesenharPainel(); return; }
        if (acao === "colarPns") {
            const v = await ui.formulario({ titulo: "Colar part numbers", texto: "Uma linha por item: part number; descrição; cor (a cor é opcional). Dá para colar direto de uma planilha.", confirmar: "Adicionar",
                campos: [{ nome: "lista", rotulo: "Lista", tipo: "textarea", valor: "", largo: true, placeholder: "3922907; Anel de retenção; amarelo\n5541120; Bucha 12 mm; rosa" }] });
            if (!v) return;
            const novos = lerColagem(v.lista);
            if (!novos.length) { ui.aviso("Nenhum part number na lista.", "aviso"); return; }
            const atuais = (rascunho.partNumbers || []).filter(i => i.pn);
            const tem = new Set(atuais.map(i => i.pn));
            rascunho.partNumbers = atuais.concat(novos.filter(i => !tem.has(i.pn))).slice(0, 120);
            ui.aviso(`${rascunho.partNumbers.length - atuais.length} part numbers adicionados.`, "sucesso");
            redesenharPainel();
            return;
        }
        if (acao === "maisBotao") { rascunho.botoes = (rascunho.botoes || []).concat([{ rotulo: "", missao: "" }]); redesenharPainel(); return; }
        if (acao === "tirarBotao") { rascunho.botoes.splice(Number(b.closest("[data-botao]").dataset.botao), 1); abertoAtende = new Set(); redesenharPainel(); return; }
        if (acao === "atende") {
            const i = Number(b.closest("[data-atende]").dataset.atende);
            if (abertoAtende.has(i)) abertoAtende.delete(i); else {
                abertoAtende.add(i);
                const bt = rascunho.botoes[i];
                if (bt && !(bt.modelos || []).length) bt.modelos = modelosCompativeis(bt.missao).map(m => m.id);
            }
            redesenharPainel(); return;
        }
        if (acao === "salvar") return salvar();
        if (acao === "descartar") { selecionado = Despacho.postos()[0]?.id || null; rascunho = null; desenhar(); return; }
        if (acao === "excluir") {
            const id = selecionado;
            b.closest("details")?.removeAttribute("open");
            if (!await ui.confirmar({ titulo: "Excluir posto", texto: `Excluir o posto ${id}? Os pedidos antigos dele continuam no histórico.`, confirmar: "Excluir", perigo: true })) return;
            try { await Nuvem.removerPosto(id); selecionado = null; rascunho = null; desenhar(); } catch (erro) { ui.aviso(Nuvem.traduzirErro(erro), "erro"); }
            return;
        }
        if (acao === "abrirTela") TelaPosto.abrir([selecionado]);
        if (acao === "abrirMissao") { mudarTela("missoes"); setTimeout(() => MissoesTela.editar(b.dataset.missao), 50); }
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
            const salvo = Despacho.postos().find(p => p.id === selecionado);
            const sujo = rascunho && salvo && JSON.stringify(normalizarParaComparar(salvo)) !== JSON.stringify(normalizarParaComparar(rascunho));
            if (!sujo) rascunho = null;
            desenhar();
        }
        TelaPosto.desenhar();
    };

    return { abrir, desenhar, modelosCompativeis, modulosDaMissao };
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
    const tipoDe = p => (p && TIPOS_POSTO[p.tipo] ? p.tipo : "chamada");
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
            if (b === a || b.missao === a.missao) continue;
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
        if (p.estado === "pendente") {
            const n = posicaoNaFila(p);
            return { titulo: "Esperando um Atta", detalhe: n ? `${n}º na fila${p.urgente ? " · urgente" : ""}` : (p.urgente ? "urgente" : ""), cor: p.urgente ? "vermelho" : "cinza" };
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
        if (aberto && aberto.estado === "pendente" && posto.permiteUrgente && !aberto.urgente && (precisaPin() || !window.Nuvem || Nuvem.pode("urgente") || Nuvem.pode("pedir")))
            it.push(`<button type="button" data-posto="urgente" data-id="${aberto.id}">Tornar urgente</button>`);
        if (aberto && aberto.estado === "pendente") it.push(`<button type="button" data-posto="cancelar" data-id="${aberto.id}">Cancelar o pedido</button>`);
        if (aberto) it.push(`<button type="button" data-posto="maisUm" data-posto-id="${esc(posto.id)}" data-botao="${i}">Pedir mais um</button>`);
        else if (posto.permiteUrgente) it.push(`<button type="button" data-posto="pedirUrgente" data-posto-id="${esc(posto.id)}" data-botao="${i}">Pedir como urgente</button>`);
        if (typeof Programacao !== "undefined" && Programacao.acoesTablet) it.push(...Programacao.acoesTablet(posto, posto.botoes[i], i));
        return it;
    }
    const linhaAuto = (posto, b, i) => (typeof Programacao !== "undefined" ? Programacao.htmlTablet(posto, b, i) : "");

    /* ---------------- CHAMADA: botões grandes com o desenho do módulo ---------------- */

    function htmlChamada(posto, pedidos) {
        const ativos = pedidos.filter(p => Despacho.ESTADOS_ATIVOS.includes(p.estado));
        const recentes = pedidos.filter(p => p.estado === "concluido" && Date.now() - (p.concluidoEm || 0) < 60000);
        const guardados = typeof Despacho.guardados === "function" ? Despacho.guardados().filter(g => g.posto === posto.id) : [];
        return (posto.botoes || []).map((b, i) => {
            const aberto = ativos.filter(p => p.missao === b.missao).sort((x, y) => y.id - x.id)[0];
            const guardado = guardados.filter(g => g.missao === b.missao).sort((x, y) => y.em - x.em)[0];
            const missao = obterMissaoPorId(b.missao);
            const mods = Postos.modulosDaMissao(b.missao);
            const ico = ICONE_MODULO[mods.length === 1 ? mods[0] : ""] || ICONE_MODULO[""];
            if (guardado && !aberto) {
                return `<div class="tp-cartao cinza"><span class="tp-cartao-icone">${ico}</span><div class="tp-cartao-txt"><b>${esc(b.rotulo)}</b><span>Guardado neste tablet</span>
                    <small>Sem internet: sai sozinho quando a conexão voltar · ${relativo(guardado.em)}</small></div></div>`;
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
        }).join("") || `<p class="suave">Este posto não tem botões. Configure em Operação › Postos.</p>`;
    }

    /* ---------------- TROCA: os dois carrinhos ---------------- */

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
        if (!ult || ult.estado === "cancelado" || ult.estado === "erro") return { onde: "vaga", pedido: null };
        const levar = ult.missao === c.missao;
        const ativo = Despacho.ESTADOS_ATIVOS.includes(ult.estado);
        if (levar && ativo) return { onde: ult.estado === "pendente" ? "chamado" : "indo", pedido: ult };
        if (levar) return { onde: "supermercado", pedido: ult };
        if (ativo) return { onde: "voltando", pedido: ult };
        return { onde: "vaga", pedido: ult, voltou: ult.concluidoEm };
    }

    function htmlTroca(posto, pedidos) {
        const cs = posto.carrinhos || [];
        if (cs.length < 2) return `<p class="suave">Este posto de troca não tem os dois carrinhos configurados (Operação › Postos).</p>`;
        const emUso = emUsoDe(posto);
        const est = cs.map(c => estadoCarrinho(posto, c, pedidos));
        const naVaga = cs.filter((c, i) => est[i].onde === "vaga").map(c => c.id);
        // em uso: o marcado, se estiver na vaga; senão, o que está na vaga
        const usando = naVaga.includes(emUso) ? emUso : naVaga[0] || null;
        return `<div class="tp-troca">${cs.map((c, i) => {
            const e = est[i];
            const n = i + 1;
            const outro = cs[1 - i], eOutro = est[1 - i];
            let visual = "cheio", titulo = "", sub = "", cor = "";
            if (e.onde === "vaga") {
                if (c.id === usando) { visual = "uso"; titulo = "Em uso"; cor = "azul"; sub = "quando acabar, peça a troca"; }
                else { visual = "cheio"; titulo = "Cheio, esperando"; cor = "verde"; sub = e.voltou ? `chegou ${relativo(e.voltou)}` : "pronto para usar"; }
            } else if (e.onde === "chamado") { visual = "uso"; titulo = "Esperando o Atta"; cor = "ambar"; sub = (() => { const q = posicaoNaFila(e.pedido); return q ? `${q}º na fila` : ""; })(); }
            else if (e.onde === "indo") { visual = "indo"; titulo = "Indo para o supermercado"; cor = "cinza"; const s = statusPedido(e.pedido, posto); sub = s.chegou ? `Atta ${e.pedido.agv} pegando` : `Atta ${e.pedido.agv || ""}`; }
            else if (e.onde === "supermercado") { visual = "fora"; titulo = "No supermercado"; cor = "cinza"; sub = "sendo abastecido"; }
            else if (e.onde === "voltando") { visual = "voltando"; titulo = "Voltando cheio"; cor = "azul"; const s = statusPedido(e.pedido, posto); sub = s.detalhe || s.titulo; }
            const podeTrocar = e.onde === "vaga" && c.missao;
            return `<div class="tp-carrinho ${cor} ${c.id === usando ? "usando" : ""}">
                <div class="tp-carrinho-desenho">${desenhoCarrinho(n, visual)}${visual === "indo" ? `<span class="tp-seta sai">→ supermercado</span>` : visual === "voltando" ? `<span class="tp-seta vem">← voltando</span>` : ""}</div>
                <div class="tp-carrinho-txt"><b>${esc(c.nome || "Carrinho " + n)}</b><span class="tp-status">${esc(titulo)}</span><small>${esc(sub)}</small></div>
                ${podeTrocar ? `<button type="button" class="tp-botao tp-botao-troca" data-posto="trocar" data-posto-id="${esc(posto.id)}" data-carrinho="${esc(c.id)}"><span class="tp-botao-txt"><b>Trocar o ${esc(c.nome || "Carrinho " + n)}</b><small>o Atta leva este vazio${eOutro.onde === "vaga" ? ` · o ${esc(outro.nome)} fica em uso` : ""}</small></span></button>` : ""}
                ${e.onde === "vaga" && c.id !== usando ? `<button type="button" class="btn-link tp-usando" data-posto="usando" data-posto-id="${esc(posto.id)}" data-carrinho="${esc(c.id)}">Estou usando este</button>` : ""}
                ${e.pedido && Despacho.ESTADOS_ATIVOS.includes(e.pedido.estado) ? htmlMais(acoesPedido(e.pedido, posto, (posto.botoes || []).findIndex(b => b.missao === e.pedido.missao))) : ""}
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

    function htmlTransferencia(posto, pedidos) {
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
        ${(posto.botoes || []).length ? `<div class="tp-botoes">${htmlChamada(posto, pedidos)}</div>` : ""}`;
    }

    /* ---------------- REPOSIÇÃO (0.39): marcar o que acabou e pedir bandejas ---------------- */

    const marcadosRep = new Map();   // posto -> Set(pn)
    const bandejasRep = new Map();   // posto -> 1..4
    const filtroRep = new Map();     // posto -> texto da busca
    let enviandoRep = false;

    function statusReposicao(posto) {
        if (typeof Almox === "undefined") return [];
        const rs = Almox.reposicoes().filter(r => r.posto === posto.id);
        const ativos = rs.filter(r => ["aberto", "no_carrinho", "na_rua"].includes(r.estado));
        const recente = rs.filter(r => r.estado === "entregue" && Date.now() - (r.entregueEm || 0) < 10 * 60000).sort((a, b) => b.entregueEm - a.entregueEm)[0];
        const canc = rs.filter(r => r.estado === "cancelado" && Date.now() - (r.criadoEm || 0) < 30 * 60000 && r.origem === "tablet").slice(-1)[0];
        return ativos.concat(recente ? [recente] : []).concat(canc && !ativos.length ? [canc] : []);
    }
    function linhaStatusRep(r) {
        const via = r.viagem ? Almox.viagemPorId(r.viagem) : null;
        const hm = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        let titulo, detalhe = "", cor = "ambar", passo = 0;
        if (r.estado === "aberto") { titulo = "Pedido no almoxarifado"; detalhe = `há ${Math.max(0, Math.round((Date.now() - r.criadoEm) / 60000))} min · esperando montar o carrinho`; }
        else if (r.estado === "no_carrinho") { titulo = "Separado no carrinho"; detalhe = via ? `carrinho ${via.carrinho}${via.saidaPrevista ? ` · sai ${hm(via.saidaPrevista)}` : " · sai quando o Atta pegar"}` : ""; cor = "azul"; passo = 1; }
        else if (r.estado === "na_rua") {
            const ps = via ? Almox.paradas(via) : [];
            const meu = ps.findIndex(p => p.posto === r.posto);
            const antes = ps.slice(0, Math.max(0, meu)).filter(p => via.entregues < p.inicio + p.bandejas).length;
            titulo = `${via?.agv ? "Atta " + via.agv : "O Atta"} a caminho`; detalhe = antes ? `${antes} posto${antes > 1 ? "s" : ""} antes deste` : "você é o próximo"; cor = "azul"; passo = 2;
        } else if (r.estado === "entregue") { titulo = "Entregue"; detalhe = `às ${hm(r.entregueEm)} · ${r.bandejas} bandeja${r.bandejas > 1 ? "s" : ""}`; cor = "verde"; passo = 3; }
        else { titulo = "Pedido cancelado"; detalhe = r.motivo || ""; cor = "vermelho"; passo = -1; }
        const etapas = ["Pedido", "No carrinho", "A caminho", "Entregue"];
        return `<div class="tp-rep-status ${cor}">
            <div class="tp-rep-st-cab"><b>${esc(titulo)}</b><span>${esc(detalhe)}</span></div>
            ${passo >= 0 ? `<ol class="tp-rep-passos">${etapas.map((e, i) => `<li class="${i < passo ? "feito" : i === passo ? "agora" : ""}">${e}</li>`).join("")}</ol>` : ""}
            ${r.itens.length ? `<div class="tp-rep-itens">${r.itens.map(i => `<span class="tp-pn mini" style="--cor:${corCartao(i.cor)}">${esc(i.pn)}</span>`).join("")}</div>` : ""}
            ${["aberto", "no_carrinho"].includes(r.estado) ? `<button type="button" class="btn btn-mini" data-posto="cancelarRep" data-id="${r.id}">Cancelar o pedido</button>` : ""}
        </div>`;
    }
    function htmlPns(posto, vis, marc) {
        return vis.map(i => `<button type="button" class="tp-pn ${marc.has(i.pn) ? "marcado" : ""}" style="--cor:${corCartao(i.cor)}" data-posto="pn" data-posto-id="${esc(posto.id)}" data-pn="${esc(i.pn)}" aria-pressed="${marc.has(i.pn)}"><b>${esc(i.pn)}</b>${i.nome ? `<small>${esc(i.nome)}</small>` : ""}</button>`).join("") || `<p class="suave">Nada encontrado.</p>`;
    }
    function htmlReposicao(posto) {
        const pns = posto.partNumbers || [];
        const marc = marcadosRep.get(posto.id) || new Set();
        const n = bandejasRep.get(posto.id) || 1;
        const filtro = (filtroRep.get(posto.id) || "").toLowerCase();
        const vis = pns.filter(i => !filtro || `${i.pn} ${i.nome || ""}`.toLowerCase().includes(filtro));
        const status = statusReposicao(posto);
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
                <button type="button" class="tp-rep-pedir" data-posto="pedirRep" data-posto-id="${esc(posto.id)}" ${enviandoRep ? "disabled" : ""}>${aberto ? "Juntar ao pedido aberto" : "Pedir reposição"}</button>
                ${status.map(linhaStatusRep).join("")}
            </div>
        </div>`;
    }
    async function pedirReposicao(posto) {
        if (typeof Almox === "undefined") return;
        const marc = marcadosRep.get(posto.id) || new Set();
        const itens = (posto.partNumbers || []).filter(i => marc.has(i.pn));
        const n = bandejasRep.get(posto.id) || 1;
        if (!itens.length && !await ui.confirmar({ titulo: "Pedir sem marcar os itens?", texto: `Pedir ${n} bandeja${n > 1 ? "s" : ""} sem dizer o que acabou? O almoxarifado não vai saber o que separar.`, confirmar: "Pedir assim" })) return;
        enviandoRep = true; desenhar();
        const idem = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).slice(0, 40);
        const r = await Almox.pedirReposicao(posto.id, n, itens, ehTablet() ? "tablet" : "almoxarifado", idem);
        enviandoRep = false;
        if (!r.ok) { ui.aviso(r.erro, "erro"); desenhar(); return; }
        marcadosRep.delete(posto.id); bandejasRep.delete(posto.id);
        ui.aviso(r.juntou ? "Juntou ao pedido que já estava aberto." : "Pedido enviado ao almoxarifado.", "sucesso");
        desenhar();
    }

    /* ---------------- o posto inteiro ---------------- */

    function htmlPosto(posto) {
        const pedidos = Despacho.lista().filter(p => p.posto === posto.id);
        const t = tipoDe(posto);
        const corpo = t === "troca" ? htmlTroca(posto, pedidos) : t === "reposicao" ? htmlReposicao(posto) : t === "transferencia" ? htmlTransferencia(posto, pedidos) : `<div class="tp-botoes">${htmlChamada(posto, pedidos)}</div>`;
        return `<section class="posto-painel tp-painel tp-tipo-${t}" data-painel="${esc(posto.id)}" aria-label="Posto ${esc(posto.nome)}">
            <header class="posto-cabecalho"><h2>${esc(posto.nome)}</h2><span class="posto-id">${esc(posto.id)}</span></header>
            ${corpo}
        </section>`;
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
            r.push({ agv, posto, chave, mensagem: mensagemDaEtapa(agv, "AGUARDAR_CONFIRMACAO") || "Confirmar" });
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
                <p>O Atta está parado esperando você. Confirme quando terminar.</p>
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
    function aoEvento(agv, tipo, dados) {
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
            html = `<div class="posto-colunas n${lista.length}">${lista.map(htmlPosto).join("")}</div>`;
        } else {
            const abas = lista.map(p => {
                const n = Despacho.lista().filter(x => x.posto === p.id && Despacho.ESTADOS_ATIVOS.includes(x.estado)).length;
                const chegando = Despacho.lista().some(x => x.posto === p.id && x.estado === "em_execucao" && agvs[x.agv] && nosDoPosto(p).has(agvs[x.agv].pontoAtual));
                return `<button type="button" class="posto-aba ${p.id === aba ? "ativa" : ""} ${chegando ? "chegando" : ""}" data-posto="aba" data-posto-id="${esc(p.id)}" aria-pressed="${p.id === aba}">${esc(p.nome)}${n ? ` <b>${n}</b>` : ""}</button>`;
            }).join("");
            html = `<div class="posto-abas" role="group" aria-label="Postos">${abas}</div>${htmlPosto(lista.find(p => p.id === aba))}`;
        }
        // não redesenha com um menu "mais" aberto
        if (caixa.querySelector(".tp-mais[open]")) { desenharAtencao(lista); return; }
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
        return posto && b ? { posto, b } : null;
    }

    async function pedir(posto, b, { repetir = false, pin = null, urgente = false } = {}) {
        if (typeof Licenca !== "undefined" && !Licenca.exigir("pedidos")) return null;   // 0.35
        const chave = posto.id + "|" + posto.botoes.indexOf(b);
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
            ui.aviso(`${b.rotulo}: sem internet. O pedido ficou guardado neste tablet e sai sozinho quando a conexão voltar.`, "aviso");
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
        const outro = (posto.carrinhos || []).find(x => x.id !== carrinhoId);
        if (!c) return;
        const b = (posto.botoes || []).find(x => x.carrinho === c.id || x.missao === c.missao) || { rotulo: `Trocar o ${c.nome}`, missao: c.missao };
        const pedidos = Despacho.lista().filter(p => p.posto === posto.id);
        const eOutro = outro ? estadoCarrinho(posto, outro, pedidos) : null;
        if (eOutro && eOutro.onde !== "vaga" && !(await ui.confirmar({ titulo: `Trocar o ${c.nome}?`, texto: `O ${outro.nome} ainda não voltou ao posto. Se o Atta levar o ${c.nome} agora, o posto fica sem carrinho até o ${outro.nome} voltar.`, confirmar: "Trocar mesmo assim" }))) return;
        const r = await pedir(posto, b, {});
        if (r && outro) gravarEmUso(posto.id, outro.id);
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
            if (posto) await pedirReposicao(posto);
            return;
        }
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

    return { abrir, desenhar, meusPostos, pedirPin, aoEvento, estadoCarrinho, emUsoDe };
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
