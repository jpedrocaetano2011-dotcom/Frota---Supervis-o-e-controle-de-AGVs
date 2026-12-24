/* ============================================================
   PAINEL DA E4M: CLIENTES E LICENÇAS (0.35)
   ============================================================
   Só o fornecedor (E4M), na nuvem da E4M (onde roda o 05_licencas.sql).
   Clientes, contratos (plano, Atta, pago até), a situação de cada um, as
   instalações nos servidores dos clientes (último contato, versão,
   diagnóstico) e o histórico. Ações: registrar pagamento (o mês segue o
   calendário do contrato), reativar na hora (canal aberto), suspender,
   código de ativação para fábrica sem internet, nova instalação.
*/
(function (raiz) {
    "use strict";
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const NOMES = { ok: "Em dia", aviso: "Vence em breve", carencia: "Carência", restrito: "Restrito", cancelado: "Cancelado" };
    const estado = { dados: null, filtro: "todos", busca: "", aberto: null, eventos: {}, chaveNova: null, codigo: null, carregando: false };
    const brl = v => v == null ? "a definir" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
    const dataBr = s => s ? new Date(String(s).slice(0, 10) + "T12:00:00").toLocaleDateString("pt-BR") : "—";
    const quando = iso => {
        if (!iso) return "nunca";
        const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
        return s < 90 ? "agora" : s < 3600 ? `há ${Math.round(s / 60)} min` : s < 86400 ? `há ${Math.round(s / 3600)} h` : `há ${Math.round(s / 86400)} d`;
    };
    const hojeIso = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const host = () => document.getElementById("licencasConteudo");
    const cli = () => Nuvem.cliente();
    const sitDoContrato = c => c.status === "suspenso" ? "restrito" : c.situacao;

    async function carregar() {
        if (estado.carregando) return;
        estado.carregando = true;
        try {
            // 0.40.1: sem nuvem (arquivo aberto no computador) não há banco: diz isso em vez do erro do JavaScript
            if (!cli()) { estado.dados = null; estado.erro = "A central de licenças fica na nuvem da E4M. Abra o Eciton publicado (com o config.js preenchido) e entre com a conta da E4M."; return; }
            const { data, error } = await cli().rpc("lic_painel");
            if (error) throw error;
            estado.dados = data;
            estado.erro = null;
        } catch (e) {
            estado.erro = /lic_painel|schema cache|does not exist/i.test(e.message || "")
                ? "A central de licenças não está instalada neste banco. Ela fica só na nuvem da E4M: rode o backend/supabase/05_licencas.sql lá."
                : "Não deu para carregar as licenças: " + (e.message || e);
        } finally { estado.carregando = false; }
        desenhar();
    }

    function resumo(cs) {
        const ativos = cs.filter(c => c.status !== "cancelado");
        const receita = ativos.filter(c => c.status === "ativo").reduce((t, c) => t + Number(c.valor_mensal ?? c.valor_calculado ?? 0), 0);
        const semPreco = ativos.some(c => c.valor_mensal == null && c.valor_calculado == null);
        const vencendo = ativos.filter(c => c.situacao === "aviso").length;
        const carencia = ativos.filter(c => c.situacao === "carencia").length;
        const restritos = ativos.filter(c => sitDoContrato(c) === "restrito").length;
        const inst = ativos.flatMap(c => c.instalacoes.filter(i => i.ativa));
        const sumidas = inst.filter(i => !i.ultimo_contato || Date.now() - Date.parse(i.ultimo_contato) > 26 * 3600e3).length;
        const algumPreco = ativos.some(c => c.valor_mensal != null || c.valor_calculado != null);
        const card = (n, rot, cls = "", dica = "") => `<div class="lic-kpi ${cls}" ${dica ? `title="${esc(dica)}"` : ""}><b>${n}</b><span>${rot}</span></div>`;
        return `<div class="lic-kpis">
            ${card(ativos.filter(c => c.status === "ativo").length, "contratos ativos")}
            ${card(algumPreco ? brl(receita) + (semPreco ? "*" : "") : "a definir", "por mês (contratos ativos)", "", semPreco ? "Há contrato sem preço: defina o preço do plano (Estudos › Tabela da E4M) ou o valor no contrato" : "")}
            ${card(vencendo, "vencem em 15 dias", vencendo ? "aviso" : "")}
            ${card(carencia, "em carência", carencia ? "carencia" : "")}
            ${card(restritos, "restritos ou suspensos", restritos ? "restrito" : "")}
            ${card(`${inst.length - sumidas}/${inst.length}`, "instalações falando com a E4M", sumidas ? "aviso" : "", "sem contato há mais de 26 h conta como sumida")}
        </div>`;
    }

    function linha(c) {
        const sit = sitDoContrato(c);
        const inst = c.instalacoes.filter(i => i.ativa);
        const ult = inst.map(i => i.ultimo_contato).filter(Boolean).sort().pop();
        const valor = c.valor_mensal ?? c.valor_calculado;
        const dias = c.dias_para_vencer;
        return `<tr data-lic-abrir="${c.id}" class="${estado.aberto === c.id ? "aberto" : ""}">
            <td><b>${esc(c.cliente)}</b>${c.empresa ? `<small class="suave">nuvem · ${esc(c.empresa)}</small>` : inst.length ? `<small class="suave">${inst.length} servidor${inst.length > 1 ? "es" : ""}</small>` : `<small class="suave">sem instalação</small>`}</td>
            <td>${esc(c.plano_nome)}${c.adicionais && c.adicionais.mira_pro ? " <small class='suave'>+ Mira Pro</small>" : ""}</td>
            <td class="num">${c.atta_em_uso ?? "—"} / <b>${c.atta}</b></td>
            <td>${dataBr(c.pago_ate)}<small class="suave">${c.status === "cancelado" ? "" : dias >= 0 ? `faltam ${dias} d` : `vencido há ${-dias} d`}</small></td>
            <td><span class="chip-licenca ${c.status === "cancelado" ? "cancelado" : sit}">${c.status === "suspenso" ? "Suspenso" : NOMES[c.situacao] || c.situacao}</span></td>
            <td>${c.empresa ? "<small class='suave'>na nuvem</small>" : inst.length ? quando(ult) : "—"}</td>
            <td class="num">${brl(valor)}</td>
            <td class="lic-acoes-linha"><button type="button" class="btn btn-mini" data-lic="pagar" data-id="${c.id}">Pagamento</button></td>
        </tr>${estado.aberto === c.id ? `<tr class="lic-detalhe-linha"><td colspan="8">${detalhe(c)}</td></tr>` : ""}`;
    }

    function detalhe(c) {
        const sit = sitDoContrato(c);
        const ev = estado.eventos[c.id];
        const inst = c.instalacoes.map(i => {
            const d = i.diagnostico || {};
            const sumida = !i.ultimo_contato || Date.now() - Date.parse(i.ultimo_contato) > 26 * 3600e3;
            return `<div class="lic-inst ${i.ativa ? "" : "desligada"}">
                <div class="lic-inst-cab"><b>${esc(i.nome)}</b> <small class="suave mono">${esc(i.prefixo)}…</small>
                    ${i.ativa ? `<span class="chip-licenca ${sumida ? "aviso" : "ok"}">${sumida ? "sem contato" : "falando"} · ${quando(i.ultimo_contato)}</span>` : `<span class="chip-licenca cancelado">desligada</span>`}
                    ${i.pedido ? `<small class="suave">pedido pendente: ${esc(i.pedido)}</small>` : ""}</div>
                <div class="lic-diag">
                    <span>Eciton <b>${esc(i.versao || d.versao || "—")}</b></span>
                    <span>Atta <b>${d.atta_online ?? "—"}</b> online de ${d.atta_cadastrados ?? "—"}</span>
                    <span>Alarmes abertos <b>${d.alarmes_abertos ?? "—"}</b>${d.alarmes_criticos ? ` (<b class="texto-alerta">${d.alarmes_criticos} críticos</b>)` : ""}</span>
                    <span>Disco livre <b>${d.disco_livre_gb != null ? d.disco_livre_gb + " GB" : "—"}</b></span>
                    <span title="Perguntas deste mês que passaram pela central (a Mira do servidor do cliente)">Mira no mês <b>${i.mira_mes?.mira?.n || 0}</b>${i.mira_mes?.pro?.n ? ` · Pro <b>${i.mira_mes.pro.n}</b>` : ""}</span>
                    <span>Ligado há <b>${d.uptime_h != null ? d.uptime_h + " h" : "—"}</b></span>
                    <span>Crachá emitido ${quando(i.ultimo_token_em)}</span>
                </div>
                ${d.log ? `<details class="lic-log"><summary>Registro do agente (${d.log.length} linhas)</summary><pre>${esc(d.log.join("\n"))}</pre></details>` : ""}
                ${i.ativa ? `<div class="editor-acoes">
                    <button type="button" class="btn btn-mini btn-primario" data-lic="conferir" data-inst="${i.id}" data-canal="${esc(i.canal)}" title="O servidor do cliente busca o crachá agora (canal aberto); sem canal, na próxima conferência">Reativar / conferir agora</button>
                    <button type="button" class="btn btn-mini" data-lic="diagnostico" data-inst="${i.id}" data-canal="${esc(i.canal)}">Pedir diagnóstico</button>
                    <button type="button" class="btn btn-mini" data-lic="codigo" data-inst="${i.id}" title="Para fábrica sem internet: um código assinado que o administrador cola no Eciton">Código de ativação</button>
                    <button type="button" class="btn btn-mini btn-perigo" data-lic="desligar" data-inst="${i.id}">Desligar</button>
                </div>` : `<div class="editor-acoes"><button type="button" class="btn btn-mini" data-lic="religar" data-inst="${i.id}">Religar</button></div>`}
                ${estado.codigo && estado.codigo.inst === i.id ? `<div class="lic-segredo"><b>Código de ativação</b> (vale até ${dataBr(estado.codigo.dados.valido_ate)}; o cliente cola em Usuários › Licença › Colar código):
                    <textarea readonly rows="3">${esc(estado.codigo.codigo)}</textarea><button type="button" class="btn btn-mini" data-lic="copiar" data-texto="${esc(estado.codigo.codigo)}">Copiar</button></div>` : ""}
            </div>`;
        }).join("");
        const chave = estado.chaveNova && estado.chaveNova.contrato === c.id ? `<div class="lic-segredo"><b>Chave da instalação "${esc(estado.chaveNova.nome)}" — aparece só agora.</b> Vai no <code>.env</code> do agente de licença no servidor do cliente:
            <textarea readonly rows="3">INSTALACAO_ID=${esc(estado.chaveNova.id)}\nINSTALACAO_CHAVE=${esc(estado.chaveNova.chave)}</textarea>
            <button type="button" class="btn btn-mini" data-lic="copiar" data-texto="${esc(`INSTALACAO_ID=${estado.chaveNova.id}\nINSTALACAO_CHAVE=${estado.chaveNova.chave}`)}">Copiar</button></div>` : "";
        return `<div class="lic-detalhe">
            <div class="lic-det-col">
                <h3>${esc(c.cliente)} <span class="chip-licenca ${c.status === "cancelado" ? "cancelado" : sit}">${c.status === "suspenso" ? "Suspenso" : NOMES[c.situacao] || c.situacao}</span></h3>
                <dl class="licenca-dados">
                    <dt>Plano</dt><dd>${esc(c.plano_nome)}${c.adicionais && c.adicionais.mira_pro ? " + Mira Pro" : ""}</dd>
                    <dt>Atta</dt><dd>${c.atta_em_uso ?? "—"} cadastrados de <b>${c.atta}</b></dd>
                    <dt>Início</dt><dd>${dataBr(c.inicio)}</dd>
                    <dt>Pago até</dt><dd><b>${dataBr(c.pago_ate)}</b> · carência de ${c.carencia_dias} dias (funciona até ${dataBr(new Date(Date.parse(c.pago_ate + "T12:00:00") + c.carencia_dias * 864e5).toISOString())})</dd>
                    <dt>Valor por mês</dt><dd>${brl(c.valor_mensal ?? c.valor_calculado)}${c.valor_mensal != null ? " <small class='suave'>(combinado no contrato)</small>" : " <small class='suave'>(preço do plano)</small>"}</dd>
                    <dt>Onde roda</dt><dd>${c.empresa ? `na nuvem da E4M (empresa ${esc(c.empresa)})` : "no servidor do cliente"}</dd>
                    ${c.obs ? `<dt>Observação</dt><dd>${esc(c.obs)}</dd>` : ""}
                </dl>
                <div class="editor-acoes">
                    <button type="button" class="btn btn-mini btn-primario" data-lic="pagar" data-id="${c.id}">Registrar pagamento</button>
                    <button type="button" class="btn btn-mini" data-lic="editar" data-id="${c.id}">Editar contrato</button>
                    ${c.status === "ativo" ? `<button type="button" class="btn btn-mini btn-perigo" data-lic="suspender" data-id="${c.id}">Suspender</button>` : `<button type="button" class="btn btn-mini" data-lic="ativar" data-id="${c.id}">${c.status === "cancelado" ? "Reabrir contrato" : "Tirar a suspensão"}</button>`}
                    ${c.status !== "cancelado" ? `<button type="button" class="btn btn-mini" data-lic="cancelar" data-id="${c.id}">Cancelar contrato</button>` : ""}
                    <button type="button" class="btn btn-mini" data-lic="cliente" data-cliente="${c.cliente_id}">Dados do cliente</button>
                </div>
            </div>
            <div class="lic-det-col">
                <h3>Servidores (instalações)</h3>
                ${c.empresa ? `<p class="suave">Este cliente usa o Eciton na nuvem da E4M: a licença vale direto, sem servidor nem agente.</p>` : ""}
                ${inst || (c.empresa ? "" : `<p class="suave">Nenhuma ainda. Crie a instalação antes de montar o servidor do cliente.</p>`)}
                ${chave}
                ${c.empresa ? "" : `<div class="editor-acoes"><button type="button" class="btn btn-mini" data-lic="instalacao" data-id="${c.id}">+ Nova instalação</button></div>`}
                <h3>Histórico</h3>
                ${ev ? (ev.length ? `<ul class="lic-eventos">${ev.slice(0, 30).map(x => `<li><span class="suave">${new Date(x.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span> ${textoEvento(x)}${x.por ? ` <small class="suave">· ${esc(x.por)}</small>` : ""}</li>`).join("")}</ul>` : `<p class="suave">Sem registros.</p>`) : `<p class="suave">Carregando…</p>`}
            </div>
        </div>`;
    }
    const nomePlano = id => ((estado.dados?.planos || []).find(p => p.id === id) || {}).nome || id;
    function textoEvento(x) {
        const d = x.detalhe || {};
        switch (x.tipo) {
            case "pagamento": return `Pagamento de ${d.meses} ${d.meses > 1 ? "meses" : "mês"}: pago até ${dataBr(d.de)} → <b>${dataBr(d.ate)}</b>${d.obs ? ` (${esc(d.obs)})` : ""}`;
            case "contrato_criado": return `Contrato criado: ${esc(nomePlano(d.plano))}, ${d.atta} Atta, pago até ${dataBr(d.pago_ate)}`;
            case "contrato_alterado": return `Contrato alterado${d.antes && d.depois ? `: ${["plano", "atta", "pago_ate", "carencia_dias"].filter(k => String(d.antes[k]) !== String(d.depois[k])).map(k => `${k.replace("_", " ")} ${esc(k === "pago_ate" ? dataBr(d.antes[k]) : d.antes[k])} → ${esc(k === "pago_ate" ? dataBr(d.depois[k]) : d.depois[k])}`).join(", ") || "sem mudança"}` : ""}`;
            case "suspenso": return `<b class="texto-alerta">Suspenso</b>${d.motivo ? `: ${esc(d.motivo)}` : ""}`;
            case "reativado": return `<b>Reativado</b>${d.motivo ? `: ${esc(d.motivo)}` : ""}`;
            case "cancelado": return `Cancelado${d.motivo ? `: ${esc(d.motivo)}` : ""}`;
            case "instalacao_criada": return `Nova instalação: ${esc(d.nome || x.instalacao || "")}`;
            case "instalacao_desligada": return `Instalação desligada: ${esc(x.instalacao || "")}`;
            case "instalacao_ligada": return `Instalação religada: ${esc(x.instalacao || "")}`;
            case "codigo_emitido": return `Código de ativação gerado (${esc(x.instalacao || "")}, pago até ${dataBr(d.pago_ate)})`;
            case "pedido_conferir": return `Pedido para conferir agora (${esc(x.instalacao || "")})`;
            case "pedido_diagnostico": return `Pedido de diagnóstico (${esc(x.instalacao || "")})`;
            default: return esc(x.tipo);
        }
    }

    function desenhar() {
        const h = host();
        if (!h) return;
        if (estado.erro) { h.innerHTML = `<section class="card"><p>${esc(estado.erro)}</p></section>`; return; }
        const d = estado.dados;
        if (!d) { h.innerHTML = `<section class="card"><p class="suave">Carregando…</p></section>`; return; }
        const cs = d.contratos || [];
        const filtros = [["todos", "Todos"], ["ok", "Em dia"], ["aviso", "Vencendo"], ["carencia", "Carência"], ["restrito", "Restritos e suspensos"], ["cancelado", "Cancelados"]];
        const visiveis = cs.filter(c => (estado.filtro === "todos" ? c.status !== "cancelado" : estado.filtro === "cancelado" ? c.status === "cancelado" : c.status !== "cancelado" && sitDoContrato(c) === estado.filtro))
            .filter(c => !estado.busca || (c.cliente + " " + (c.empresa || "") + " " + c.plano_nome).toLowerCase().includes(estado.busca.toLowerCase()));
        h.innerHTML = `
            ${resumo(cs)}
            <section class="card">
                <div class="lic-barra">
                    <div class="lic-filtros">${filtros.map(([k, t]) => `<button type="button" class="filtro ${estado.filtro === k ? "ativo" : ""}" data-lic-filtro="${k}" aria-pressed="${estado.filtro === k}">${t} <span class="n">${k === "todos" ? cs.filter(c => c.status !== "cancelado").length : k === "cancelado" ? cs.filter(c => c.status === "cancelado").length : cs.filter(c => c.status !== "cancelado" && sitDoContrato(c) === k).length}</span></button>`).join("")}</div>
                    <div class="lic-barra-dir"><input type="search" id="licBusca" placeholder="Buscar cliente" value="${esc(estado.busca)}" aria-label="Buscar cliente">
                        <button type="button" class="btn btn-mini" data-lic="novoCliente">+ Cliente</button>
                        <button type="button" class="btn btn-mini btn-primario" data-lic="novoContrato">+ Contrato</button></div>
                </div>
                ${visiveis.length ? `<div class="lic-tabela-rolagem"><table class="lic-tabela"><thead><tr><th>Cliente</th><th>Plano</th><th class="num">Atta</th><th>Pago até</th><th>Situação</th><th>Último contato</th><th class="num">Por mês</th><th></th></tr></thead>
                    <tbody>${visiveis.map(linha).join("")}</tbody></table></div>`
                    : `<p class="suave lic-vazio">${cs.length ? "Nenhum contrato neste filtro." : "Nenhum contrato ainda. Comece por “+ Cliente” e depois “+ Contrato”."}</p>`}
            </section>
            <p class="suave lic-rodape">Regras: o mês pago segue o calendário do contrato (pagar atrasado não empurra o vencimento). Aviso 15 dias antes; depois do vencimento, a carência (5 dias por padrão); depois, o modo restrito: os Atta terminam o que estão fazendo e param, ficam liberados a frota, a emergência e o controle manual. Preços: Estudos › <b>Tabela da E4M</b> (Silver, Gold, Platinum: fixo + por Atta) ou o valor combinado no contrato.</p>`;
    }

    /* ---------- ações ---------- */
    async function rpc(nome, args, ok) {
        const { data, error } = await cli().rpc(nome, args);
        if (error) { ui.aviso(error.message, "erro"); return null; }
        if (ok) ui.aviso(ok, "sucesso");
        return data ?? true;
    }
    const contrato = id => (estado.dados?.contratos || []).find(c => c.id === id);
    async function cutucar(canal, evento) {
        // o canal aberto: o agente do cliente ouve e busca o crachá na hora
        if (!canal) return;
        try {
            const ch = cli().channel("lic-" + canal);
            await ch.send({ type: "broadcast", event: evento, payload: { em: Date.now() } });
            cli().removeChannel(ch);
        } catch (e) { console.warn("canal da licença:", e); }
    }
    async function abrirEventos(id) {
        const ev = await rpc("lic_eventos_do_contrato", { p_contrato: id });
        estado.eventos[id] = Array.isArray(ev) ? ev : [];
        desenhar();
    }
    async function formContrato(c) {
        const d = estado.dados;
        if (!d.clientes.length) { ui.aviso("Cadastre o cliente primeiro (+ Cliente).", "aviso"); return; }
        const fimDoMes = () => { const h = new Date(hojeIso() + "T12:00:00"); return new Date(h.getFullYear(), h.getMonth() + 1, 0, 12).toISOString().slice(0, 10); };
        const r = await ui.formulario({
            titulo: c ? `Contrato · ${c.cliente}` : "Novo contrato",
            texto: c ? "" : "O período pago começa no início e anda de mês em mês. Cliente na nuvem da E4M: escolha a empresa. Cliente com servidor próprio: deixe em branco e crie a instalação depois.",
            confirmar: "Salvar",
            campos: [
                { nome: "cliente_id", rotulo: "Cliente", valor: c?.cliente_id || d.clientes[0].id, opcoes: d.clientes.map(x => [x.id, x.nome]), largo: true },
                { nome: "plano", rotulo: "Plano", valor: c?.plano || (d.planos[0] || {}).id, opcoes: d.planos.map(p => [p.id, p.nome]) },
                { nome: "atta", rotulo: "Atta contratados", valor: c?.atta ?? 1, tipo: "number" },
                { nome: "inicio", rotulo: "Início", valor: c?.inicio || hojeIso(), tipo: "date" },
                { nome: "pago_ate", rotulo: "Pago até", valor: c?.pago_ate || fimDoMes(), tipo: "date" },
                { nome: "carencia_dias", rotulo: "Carência (dias)", valor: c?.carencia_dias ?? 5, tipo: "number" },
                { nome: "valor_mensal", rotulo: "Valor por mês (vazio = preço do plano)", valor: c?.valor_mensal ?? "", tipo: "number" },
                { nome: "empresa_id", rotulo: "Na nuvem da E4M? Empresa", valor: c?.empresa_id || "", opcoes: [["", "— não: servidor do cliente —"]].concat(d.empresas.map(e => [e.id, `${e.nome} (${e.codigo})`])), largo: true },
                { nome: "mira_pro", rotulo: "Mira Pro contratada à parte", valor: Boolean(c?.adicionais?.mira_pro), tipo: "checkbox" },
                { nome: "obs", rotulo: "Observação", valor: c?.obs || "", largo: true }
            ]
        });
        if (!r) return;
        const id = await rpc("lic_salvar_contrato", { p: { id: c?.id || "", cliente_id: r.cliente_id, plano: r.plano, atta: Number(r.atta), inicio: r.inicio, pago_ate: r.pago_ate,
            carencia_dias: Number(r.carencia_dias), valor_mensal: r.valor_mensal === "" ? "" : Number(r.valor_mensal), empresa_id: r.empresa_id,
            adicionais: r.mira_pro ? { mira_pro: true } : {}, obs: r.obs } }, c ? "Contrato salvo." : "Contrato criado.");
        if (id) { estado.aberto = c?.id || id; await carregar(); abrirEventos(estado.aberto); }
    }
    async function formCliente(cl) {
        const r = await ui.formulario({
            titulo: cl ? `Cliente · ${cl.nome}` : "Novo cliente",
            confirmar: "Salvar",
            campos: [
                { nome: "nome", rotulo: "Nome (razão social ou fantasia)", valor: cl?.nome || "", largo: true, obrigatorio: true },
                { nome: "cnpj", rotulo: "CNPJ", valor: cl?.cnpj || "" },
                { nome: "cidade", rotulo: "Cidade", valor: cl?.cidade || "" },
                { nome: "contato_nome", rotulo: "Contato", valor: cl?.contato_nome || "" },
                { nome: "contato_telefone", rotulo: "Telefone / WhatsApp", valor: cl?.contato_telefone || "" },
                { nome: "contato_email", rotulo: "E-mail", valor: cl?.contato_email || "", tipo: "email", largo: true },
                { nome: "obs", rotulo: "Observação", valor: cl?.obs || "", largo: true }
            ]
        });
        if (!r) return;
        if (await rpc("lic_salvar_cliente", { p: Object.assign({ id: cl?.id || "" }, r) }, "Cliente salvo.")) carregar();
    }

    async function acao(b) {
        const a = b.dataset.lic, id = b.dataset.id, inst = b.dataset.inst;
        if (a === "novoCliente") return formCliente(null);
        if (a === "cliente") return formCliente((estado.dados.clientes || []).find(x => x.id === b.dataset.cliente));
        if (a === "novoContrato") return formContrato(null);
        if (a === "editar") return formContrato(contrato(id));
        if (a === "pagar") {
            const c = contrato(id);
            const r = await ui.formulario({
                titulo: `Pagamento · ${c.cliente}`,
                texto: `Pago até ${dataBr(c.pago_ate)}. O período anda no calendário do contrato: pagar atrasado não empurra o vencimento.`,
                confirmar: "Registrar",
                campos: [
                    { nome: "meses", rotulo: "Meses pagos", valor: "1", opcoes: [["1", "1 mês"], ["2", "2 meses"], ["3", "3 meses"], ["6", "6 meses"], ["12", "12 meses"]] },
                    { nome: "obs", rotulo: "Observação (nota, boleto)", valor: "" }
                ]
            });
            if (!r) return;
            const x = await rpc("lic_registrar_pagamento", { p_contrato: id, p_meses: Number(r.meses), p_obs: r.obs });
            if (!x) return;
            ui.aviso(`Pagamento registrado: pago até ${dataBr(x.pago_ate)}. ${c.empresa ? "Vale na hora." : "O servidor do cliente recebe o crachá novo em segundos (canal aberto) ou na próxima conferência."}`, "sucesso");
            c.instalacoes.filter(i => i.ativa).forEach(i => cutucar(i.canal, "conferir"));
            estado.aberto = id; await carregar(); abrirEventos(id);
            return;
        }
        if (a === "suspender" || a === "cancelar") {
            const c = contrato(id);
            const r = await ui.formulario({ titulo: a === "suspender" ? `Suspender · ${c.cliente}` : `Cancelar · ${c.cliente}`,
                texto: a === "suspender" ? "O Eciton do cliente entra no modo restrito assim que receber o crachá novo: os Atta terminam o que estão fazendo e param." : "O contrato encerra. A licença deixa de ser renovada.",
                confirmar: a === "suspender" ? "Suspender" : "Cancelar contrato", campos: [{ nome: "motivo", rotulo: "Motivo (fica no histórico)", valor: "", largo: true }] });
            if (!r) return;
            if (await rpc("lic_mudar_status", { p_contrato: id, p_status: a === "suspender" ? "suspenso" : "cancelado", p_motivo: r.motivo }, a === "suspender" ? "Contrato suspenso." : "Contrato cancelado.")) {
                c.instalacoes.filter(i => i.ativa).forEach(i => cutucar(i.canal, "conferir"));
                await carregar(); abrirEventos(id);
            }
            return;
        }
        if (a === "ativar") {
            const c = contrato(id);
            if (await rpc("lic_mudar_status", { p_contrato: id, p_status: "ativo", p_motivo: "" }, "Contrato ativo de novo.")) {
                c.instalacoes.filter(i => i.ativa).forEach(i => cutucar(i.canal, "conferir"));
                await carregar(); abrirEventos(id);
            }
            return;
        }
        if (a === "conferir" || a === "diagnostico") {
            if (await rpc("lic_pedir", { p_instalacao: inst, p_pedido: a })) {
                await cutucar(b.dataset.canal, a);
                ui.aviso(a === "conferir" ? "Pedido enviado: o servidor do cliente busca o crachá agora (se o canal aberto estiver ligado) ou na próxima conferência." : "Pedido enviado: o diagnóstico chega na próxima conversa do servidor.", "sucesso");
                await carregar(); if (estado.aberto) abrirEventos(estado.aberto);
            }
            return;
        }
        if (a === "codigo") {
            const { data, error } = await cli().functions.invoke("licenca", { body: { acao: "codigo", instalacao: inst } });
            if (error || !data || !data.codigo) {
                let msg = error ? error.message : (data && data.erro) || "sem resposta";
                try { const c2 = error && error.context && await error.context.json(); if (c2 && c2.erro) msg = c2.erro; } catch (e) { /* segue */ }
                ui.aviso("Não deu para gerar o código: " + msg, "erro"); return;
            }
            estado.codigo = { inst, codigo: data.codigo, dados: data.dados };
            desenhar(); if (estado.aberto) abrirEventos(estado.aberto);
            return;
        }
        if (a === "desligar" || a === "religar") {
            if (a === "desligar" && !(await ui.confirmar({ titulo: "Desligar a instalação?", texto: "Esse servidor para de receber o crachá (servidor trocado ou chave vazada). A licença dele vence no fim do período.", confirmar: "Desligar", perigo: true }))) return;
            if (await rpc("lic_desativar_instalacao", { p_instalacao: inst, p_ativa: a === "religar" })) { await carregar(); if (estado.aberto) abrirEventos(estado.aberto); }
            return;
        }
        if (a === "instalacao") {
            const r = await ui.formulario({ titulo: "Nova instalação", texto: "Um servidor do cliente (onde rodam o Eciton, o Supabase local e o agente de licença). A chave aparece uma vez só.", confirmar: "Criar",
                campos: [{ nome: "nome", rotulo: "Nome", valor: "Servidor da fábrica", largo: true }] });
            if (!r) return;
            const x = await rpc("lic_nova_instalacao", { p_contrato: id, p_nome: r.nome });
            if (x) { estado.chaveNova = { contrato: id, nome: r.nome, id: x.id, chave: x.chave }; await carregar(); abrirEventos(id); }
            return;
        }
        if (a === "copiar") {
            const t = b.dataset.texto;
            try { await navigator.clipboard.writeText(t); ui.aviso("Copiado.", "sucesso"); }
            catch (e) { const ta = b.parentNode.querySelector("textarea"); if (ta) { ta.select(); } ui.aviso("Selecionado: copie com Ctrl+C.", "info"); }
        }
    }

    function ligar() {
        const h = host();
        if (!h || h.dataset.ligado) return;
        h.dataset.ligado = "1";
        h.addEventListener("click", e => {
            const f = e.target.closest("[data-lic-filtro]");
            if (f) { estado.filtro = f.dataset.licFiltro; desenhar(); return; }
            const b = e.target.closest("[data-lic]");
            if (b) { acao(b).catch(err => ui.aviso(String(err.message || err), "erro")); return; }
            const tr = e.target.closest("[data-lic-abrir]");
            if (tr) {
                const id = tr.dataset.licAbrir;
                estado.aberto = estado.aberto === id ? null : id;
                if (estado.aberto && estado.chaveNova && estado.chaveNova.contrato !== id) estado.chaveNova = null;
                desenhar();
                if (estado.aberto) abrirEventos(id);
            }
        });
        h.addEventListener("input", e => { if (e.target.id === "licBusca") { estado.busca = e.target.value; const pos = e.target.selectionStart; desenhar(); const i = document.getElementById("licBusca"); if (i) { i.focus(); i.setSelectionRange(pos, pos); } } });
    }

    function abrir() {
        ligar();
        desenhar();
        carregar();
    }
    raiz.LicencasTela = { abrir, carregar, estado: () => estado };
})(typeof window !== "undefined" ? window : globalThis);
