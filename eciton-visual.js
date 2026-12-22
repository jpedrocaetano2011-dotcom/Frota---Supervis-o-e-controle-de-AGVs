/* ============================================================
   ECITON · VISUAL NOVO — casca (marca, trilha, contagem, ao vivo)
   ============================================================
   Só lê o estado do app (agvs, planta, empresa) e escreve nos
   elementos novos do cabeçalho e da marca. Não muda nenhum dado.
*/
const EcitonVisual = (function () {
    "use strict";
    const $ = id => document.getElementById(id);
    const TELAS_DO_AGV = ["visaoGeral", "controleManual", "sensores", "diagnostico", "historico", "configuracoes"];

    function trocar(el, texto) { if (el && el.textContent !== texto) el.textContent = texto; }

    /* ---------- Ambiente do cliente: nome, planta, sigla ou logo, tema padrão e cor ----------
       Com nuvem: tabela ambiente_config da empresa (vale em todos os aparelhos; só o
       administrador muda). Sem nuvem: neste navegador. Só tons frios na cor de destaque:
       verde, âmbar, vermelho e roxo são as cores de estado dos Atta. */
    const PALETA = {
        azul: ["Azul", "#1E63C7", "#4D94FF"],
        ceu: ["Céu", "#0369A1", "#38BDF8"],
        petroleo: ["Petróleo", "#0B6E79", "#34C3CF"],
        indigo: ["Índigo", "#4338CA", "#8B93FF"],
        marinho: ["Marinho", "#1F3A68", "#7FA6E0"]
    };
    const LOGO_OK = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
    function lerLocal() { try { const c = JSON.parse(localStorage.getItem("ambienteCliente") || "null"); return c && typeof c === "object" ? c : {}; } catch (e) { return {}; } }
    function gravarLocal(c) { try { localStorage.setItem("ambienteCliente", JSON.stringify(c)); } catch (e) { /* sem armazenamento */ } }
    let cfgSalvo = lerLocal(), previa = null, nuvemPara = null, nuvemEm = 0;
    function emNuvem() { try { return Boolean(window.Nuvem && Nuvem.emNuvem()); } catch (e) { return false; } }
    function empresaNuvem() { try { return emNuvem() ? Nuvem.empresa() : null; } catch (e) { return null; } }
    function ambiente() {
        if (previa) return previa;
        const emp = empresaNuvem();
        if (emp) return cfgSalvo.empresaId === emp.id ? cfgSalvo : {};
        return cfgSalvo.empresaId ? {} : cfgSalvo;
    }
    function podeEditarAmbiente() {
        try { return !emNuvem() || Nuvem.pode("administrar"); } catch (e) { return false; }
    }
    async function carregarDaNuvem(emp) {
        nuvemPara = emp.id; nuvemEm = Date.now();
        try {
            const { data, error } = await Nuvem.cliente().from("ambiente_config").select("nome_exibido, planta, sigla, logo, tema, cor").eq("empresa_id", emp.id).maybeSingle();
            if (error) throw error;
            cfgSalvo = data ? { empresaId: emp.id, empresa: data.nome_exibido || "", planta: data.planta || "", sigla: data.sigla || "", logo: data.logo || "",
                tema: data.tema || "auto", cor: data.cor || "azul" } : { empresaId: emp.id };
            gravarLocal(cfgSalvo);
            aplicarAmbiente();
        } catch (e) { console.warn("Ambiente do cliente (nuvem):", e?.message || e); }
    }
    function temaManual() { try { return localStorage.getItem("temaManual") === "1"; } catch (e) { return false; } }
    document.addEventListener("click", e => { if (e.target.closest("[data-acao-tema]")) { try { localStorage.setItem("temaManual", "1"); } catch (x) { /* ignora */ } } }, true);
    function aplicarAmbiente(forcarTema) {
        const c = ambiente();
        let st = $("ambienteCor");
        const cor = c.cor && c.cor !== "azul" ? PALETA[c.cor] : null;
        if (!cor) { if (st) st.remove(); }
        else {
            if (!st) { st = document.createElement("style"); st.id = "ambienteCor"; document.head.appendChild(st); }
            st.textContent = `:root{--accent:${cor[1]};--accent-hover:color-mix(in srgb,${cor[1]} 82%,#000);--accent-soft:color-mix(in srgb,${cor[1]} 12%,#fff)}
:root[data-tema="escuro"]{--accent:${cor[2]};--accent-hover:color-mix(in srgb,${cor[2]} 75%,#fff);--accent-soft:color-mix(in srgb,${cor[2]} 20%,#0B111A)}`;
        }
        if ((c.tema === "claro" || c.tema === "escuro") && (forcarTema || !temaManual()) && window.ui && ui.temaAtual() !== c.tema) ui.aplicarTema(c.tema);
        atualizar();
    }
    function empresa() {
        const a = ambiente();
        if (a.empresa) return String(a.empresa);
        try { if (window.Nuvem && Nuvem.emNuvem() && Nuvem.empresa()) return Nuvem.empresa().nome || ""; } catch (e) {}
        const mc = $("marcaCliente");
        return mc && !mc.hidden ? mc.textContent.trim() : "";
    }
    function nomePlanta() {
        const a = ambiente();
        if (a.planta) return String(a.planta);
        try { return (typeof plantaPublicada === "function" && plantaPublicada()?.nome) || ""; } catch (e) { return ""; }
    }
    // sigla do cliente: só a que ele escolheu (o logo da E4M e a marca do Eciton já ficam no topo)
    function sigla(c) {
        const a = c || ambiente();
        return a.sigla ? String(a.sigla).replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase() : "";
    }
    function telaAtiva() { return document.querySelector(".tela.ativa")?.id || ""; }
    function agvEscolhido() {
        try { if (typeof agvAtual === "function") return agvAtual(); } catch (e) {}
        return null;
    }

    function atualizar() {
        const emp = empresa(), pl = nomePlanta();
        const linha = [emp, pl].filter(Boolean).join(" · ");
        trocar($("marcaPlanta"), linha || "Supervisão de frota");
        const sg = $("marcaSigla");
        const a = ambiente();
        if (sg) {
            const temLogo = Boolean(a.logo && LOGO_OK.test(a.logo)), sl = sigla(a);
            sg.hidden = !temLogo && !sl;
            if (temLogo) { if (!sg.classList.contains("com-imagem")) { sg.classList.add("com-imagem"); } const u = `url("${a.logo}")`; if (sg.style.backgroundImage !== u) sg.style.backgroundImage = u; trocar(sg, ""); }
            else { sg.classList.remove("com-imagem"); sg.style.backgroundImage = ""; trocar(sg, sl); }
        }

        const empN = empresaNuvem();
        if (empN && (nuvemPara !== empN.id || Date.now() - nuvemEm > 120000)) carregarDaNuvem(empN);
        const bp = $("btnPersonalizar");
        if (bp) bp.hidden = !podeEditarAmbiente();
        const marca = document.querySelector(".marca-eciton");
        if (marca) marca.classList.toggle("editavel", podeEditarAmbiente());

        const tela = telaAtiva();
        const bread = $("topoBread");
        if (bread) {
            const agv = TELAS_DO_AGV.includes(tela) ? agvEscolhido() : null;
            const txt = agv ? `Atta escolhido · ${agv.id}${agv.nome ? " — " + agv.nome : ""}` : (linha || "Supervisão de frota");
            trocar(bread, txt);
        }

        const lista = typeof agvs === "object" && agvs ? Object.values(agvs) : [];
        const online = lista.filter(x => x && x.online).length;
        const pil = $("topoContagem");
        if (pil) {
            pil.hidden = !lista.length;
            pil.classList.toggle("verde", online > 0);
            pil.classList.toggle("cinza", online === 0);
            trocar($("topoContagemTexto"), online ? `${online} Atta online` : `${lista.length} Atta · nenhum online`);
        }
        atualizarVisaoGeral();
        try { camposDeVisao(); } catch (e) { console.error("Campos de visão:", e); }
        const vivo = $("aoVivo");
        if (vivo) {
            vivo.classList.toggle("sem-sinal", online === 0);
            trocar($("aoVivoTexto"), online ? "AO VIVO" : "SEM SINAL");
        }
    }

    // Visão geral: o Atta no palco e o nome no título do card de estado
    function atualizarVisaoGeral() {
        if (telaAtiva() !== "visaoGeral") return;
        const agv = agvEscolhido();
        const palco = $("vgPalco"), img = $("vgPalcoImg"), tit = $("vgTituloAtta");
        if (!agv) { trocar(tit, "Estado"); return; }
        trocar(tit, `Atta ${agv.id}${agv.nome ? " · " + agv.nome : ""}`);
        if (palco && img) {
            const modelo = typeof Modelos !== "undefined" ? Modelos.doAgv(agv) : null;
            const src = typeof Modelos !== "undefined" ? (modelo ? Modelos.retrato(modelo) : "img/modelos/atta-e.webp") : "";
            palco.classList.toggle("sem-imagem", !src);
            palco.classList.toggle("offline", !agv.online);
            if (src && img.getAttribute("src") !== src) img.setAttribute("src", src);
        }
    }

    // ---------- a janela "Ambiente do cliente" ----------
    function escA(t) { return String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
    let temaAntes = null;
    function lerForm(f) {
        const v = n => (f.elements[n]?.value || "").trim();
        return { empresa: v("empresa").slice(0, 60), planta: v("planta").slice(0, 60), sigla: v("sigla").replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase(),
            logo: f.dataset.logo || "", tema: f.querySelector('input[name="tema"]:checked')?.value || "auto", cor: f.querySelector('input[name="cor"]:checked')?.value || "azul" };
    }
    function abrirAmbiente() {
        if (!podeEditarAmbiente() || $("evAmb")) return;
        const c = Object.assign({ tema: "auto", cor: "azul" }, ambiente());
        temaAntes = window.ui ? ui.temaAtual() : null;
        const emp = empresaNuvem();
        const plantaPadrao = (() => { try { return plantaPublicada()?.nome || ""; } catch (e) { return ""; } })();
        const caixa = document.createElement("div");
        caixa.className = "ev-modal"; caixa.id = "evAmb";
        caixa.innerHTML = `<form class="ev-modal-janela ev-amb" role="dialog" aria-modal="true" aria-labelledby="evAmbTit" novalidate>
            <div class="ev-modal-barra"><b id="evAmbTit">Ambiente do cliente</b><span class="suave">${emp ? `vale para todos da ${escA(emp.nome)}` : "sem nuvem: vale neste navegador"}</span>
                <button type="button" class="ev-3d-fechar" data-amb-fechar aria-label="Fechar">×</button></div>
            <div class="ev-amb-corpo">
                <p class="suave">O nome e as cores que aparecem no supervisório. Você vê a mudança na hora, no próprio app; ela só fica valendo quando salvar.</p>
                <div class="ev-amb-linha">
                    <label class="campo"><span>Nome da empresa</span><input name="empresa" maxlength="60" value="${escA(c.empresa)}" placeholder="${escA(emp?.nome || "ex.: ACME Metalúrgica")}" autocomplete="organization"></label>
                    <label class="campo"><span>Nome da planta</span><input name="planta" maxlength="60" value="${escA(c.planta)}" placeholder="${escA(plantaPadrao || "ex.: Planta 1")}"></label>
                </div>
                <div class="ev-amb-marca">
                    <span class="marca-sigla ev-amb-previa" id="evAmbPrevia"></span>
                    <label class="campo"><span>Sigla (opcional)</span><input name="sigla" maxlength="3" value="${escA(c.sigla)}" placeholder="até 3 letras"></label>
                    <div class="ev-amb-logo-botoes"><button type="button" class="btn btn-mini" data-amb-logo>Usar um logo</button><button type="button" class="btn btn-mini" data-amb-sem-logo ${c.logo ? "" : "hidden"}>Tirar o logo</button>
                        <small class="suave">Aparece pequeno, ao lado do nome da empresa (o logo da E4M continua no topo). PNG, JPG ou WebP; o site reduz.</small><input type="file" accept="image/png,image/jpeg,image/webp" hidden data-amb-arquivo></div>
                </div>
                <fieldset class="ev-amb-grupo"><legend>Tema padrão</legend><div class="ev-seg">
                    ${[["auto", "Cada um escolhe"], ["claro", "Claro"], ["escuro", "Escuro"]].map(([k, n]) => `<label><input type="radio" name="tema" value="${k}" ${c.tema === k ? "checked" : ""}><span>${n}</span></label>`).join("")}</div>
                    <small class="suave">O botão de tema do menu continua valendo para cada pessoa.</small></fieldset>
                <fieldset class="ev-amb-grupo"><legend>Cor de destaque</legend><div class="ev-cores">
                    ${Object.entries(PALETA).map(([k, [n, cl, ce]]) => `<label title="${n}"><input type="radio" name="cor" value="${k}" ${c.cor === k ? "checked" : ""}><span class="ev-cor" style="--cl:${cl};--ce:${ce}"></span><small>${n}</small></label>`).join("")}</div>
                    <small class="suave">Verde, âmbar, vermelho e roxo ficam reservados para os estados dos Atta (pronto, atenção, falha, manutenção), para um alarme nunca se confundir com a marca.</small></fieldset>
            </div>
            <div class="ev-modal-rodape"><button type="button" class="btn" data-amb-padrao>Voltar ao padrão E4M</button><span class="ev-espaco"></span>
                <button type="button" class="btn" data-amb-fechar>Cancelar</button><button type="submit" class="btn btn-primario">Salvar</button></div>
        </form>`;
        document.body.appendChild(caixa);
        const f = caixa.querySelector("form");
        if (c.logo && LOGO_OK.test(c.logo)) f.dataset.logo = c.logo;
        const atualizarPrevia = () => {
            previa = lerForm(f);
            const pv = $("evAmbPrevia");
            if (pv) {
                if (previa.logo) { pv.classList.add("com-imagem"); pv.style.backgroundImage = `url("${previa.logo}")`; pv.textContent = ""; }
                else { pv.classList.remove("com-imagem"); pv.style.backgroundImage = ""; pv.textContent = sigla(previa) || "—"; }
                pv.classList.toggle("vazia", !previa.logo && !sigla(previa));
            }
            f.querySelector("[data-amb-sem-logo]").hidden = !previa.logo;
            aplicarAmbiente(true);
        };
        f.addEventListener("input", atualizarPrevia);
        f.addEventListener("change", atualizarPrevia);
        f.addEventListener("submit", async e => { e.preventDefault(); await salvarAmbiente(lerForm(f), f); });
        caixa.addEventListener("click", async e => {
            if (e.target === caixa || e.target.closest("[data-amb-fechar]")) { fecharAmbiente(true); return; }
            if (e.target.closest("[data-amb-logo]")) { f.querySelector("[data-amb-arquivo]").click(); return; }
            if (e.target.closest("[data-amb-sem-logo]")) { delete f.dataset.logo; atualizarPrevia(); return; }
            if (e.target.closest("[data-amb-padrao]")) {
                f.elements.empresa.value = ""; f.elements.planta.value = ""; f.elements.sigla.value = ""; delete f.dataset.logo;
                f.querySelector('input[name="tema"][value="auto"]').checked = true; f.querySelector('input[name="cor"][value="azul"]').checked = true;
                atualizarPrevia();
            }
        });
        f.querySelector("[data-amb-arquivo]").addEventListener("change", async e => {
            const arq = e.target.files && e.target.files[0];
            e.target.value = "";
            if (!arq) return;
            try { f.dataset.logo = await reduzirLogo(arq); atualizarPrevia(); }
            catch (x) { if (window.ui) ui.aviso(x.message || "Não deu para usar esta imagem.", "erro"); }
        });
        atualizarPrevia();
        f.elements.empresa.focus();
    }
    function fecharAmbiente(desfazer) {
        const c = $("evAmb");
        if (c) c.remove();
        previa = null;
        if (desfazer && temaAntes && window.ui && ui.temaAtual() !== temaAntes) ui.aplicarTema(temaAntes);
        aplicarAmbiente();
    }
    function reduzirLogo(arq) {
        return new Promise((ok, falha) => {
            if (!/^image\/(png|jpeg|webp)$/.test(arq.type)) { falha(new Error("Use uma imagem PNG, JPG ou WebP.")); return; }
            if (arq.size > 8 * 1024 * 1024) { falha(new Error("Imagem grande demais (até 8 MB).")); return; }
            const url = URL.createObjectURL(arq), img = new Image();
            img.onload = () => {
                URL.revokeObjectURL(url);
                for (const lado of [160, 112, 80]) {
                    const k = Math.min(1, lado / Math.max(img.width, img.height));
                    const cv = document.createElement("canvas");
                    cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
                    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
                    let d = cv.toDataURL("image/webp", 0.9);
                    if (!/^data:image\/webp/.test(d)) d = cv.toDataURL("image/png");
                    if (d.length <= 110000 && LOGO_OK.test(d)) { ok(d); return; }
                }
                falha(new Error("Não deu para reduzir o logo o bastante. Tente uma imagem mais simples."));
            };
            img.onerror = () => { URL.revokeObjectURL(url); falha(new Error("Não deu para abrir esta imagem.")); };
            img.src = url;
        });
    }
    async function salvarAmbiente(novo, f) {
        const botao = f.querySelector('button[type="submit"]');
        botao.disabled = true;
        const emp = empresaNuvem();
        try {
            if (emp) {
                const { error } = await Nuvem.cliente().rpc("salvar_ambiente_config", { p_empresa: emp.id, p_cfg: novo });
                if (error) {
                    const falta = /salvar_ambiente_config|ambiente_config|schema cache/i.test(error.message || "");
                    throw new Error(falta ? "O banco ainda não tem o ambiente do cliente: rode o 01_esquema.sql atual no SQL Editor do Supabase." : (window.Nuvem && Nuvem.traduzirErro ? Nuvem.traduzirErro(error) : error.message));
                }
                cfgSalvo = Object.assign({}, novo, { empresaId: emp.id });
            } else {
                cfgSalvo = Object.assign({}, novo);
            }
            gravarLocal(cfgSalvo);
            const c = $("evAmb"); if (c) c.remove();
            previa = null;
            aplicarAmbiente(true);
            if (window.ui) ui.aviso(emp ? "Ambiente salvo para toda a empresa." : "Ambiente salvo neste navegador.", "sucesso");
        } catch (e) {
            botao.disabled = false;
            if (window.ui) ui.aviso(e.message || String(e), "erro");
        }
    }
    document.addEventListener("keydown", e => { if (e.key === "Escape" && $("evAmb")) fecharAmbiente(true); });
    document.addEventListener("click", e => {
        if (e.target.closest("#btnPersonalizar") || (e.target.closest(".marca-eciton.editavel") && !$("evAmb"))) abrirAmbiente();
    });

    // ---------- Sensores: campos de visão (vista de cima, só os sensores reais do Atta) ----------
    // VL53L1X esquerdo (d1) e direito (d2) olhando para a frente, a barreira, o QTR-8RC e o RFID.
    function camposDeVisao() {
        if (telaAtiva() !== "sensores") return;
        const svg = $("cvSvg"), dl = $("cvLeituras"), pil = $("cvPilula");
        const agv = agvEscolhido();
        if (!svg || !dl) return;
        const fmtM = mm => (mm / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " m";
        const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
        const on = Boolean(agv && agv.online);
        const vl = agv?.sensores?.vl53 || {}, qtr = agv?.sensores?.qtr || {}, rfid = agv?.sensores?.rfid || {};
        const limite = Number(vl.limite) || 1000, ALC = 2000, L = 200;          // 2 m de alcance desenhado = 200 px
        const cx = 260, frente = 236, esc_ = d => Math.min(1, d / ALC) * L;
        const tg = Math.tan(13.5 * Math.PI / 180);                              // campo do VL53L1X: ~27°
        const cone = (x, d, valido, lado, nome) => {
            if (!on) return "";
            if (typeof d !== "number") return "";
            if (!valido) return `<text x="${x + lado * 8}" y="${frente - 30}" text-anchor="${lado < 0 ? "end" : "start"}" class="cv-txt aviso">${nome}: sem leitura</text>`;
            const livre = d < 0, comp = livre ? L : esc_(d), perto = !livre && d < limite;
            const y = frente - comp, w = comp * tg;
            const cls = perto ? "perto" : livre ? "livre" : "ok";
            return `<path d="M${x} ${frente} L${(x - w).toFixed(1)} ${y.toFixed(1)} A${comp.toFixed(1)} ${comp.toFixed(1)} 0 0 1 ${(x + w).toFixed(1)} ${y.toFixed(1)} Z" class="cv-cone ${cls}"/>
                ${livre ? "" : `<line x1="${(x - w).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + w).toFixed(1)}" y2="${y.toFixed(1)}" class="cv-eco ${cls}"/>`}
                <text x="${x + lado * (w + 10)}" y="${(livre ? frente - L + 14 : y + 4).toFixed(1)}" text-anchor="${lado < 0 ? "end" : "start"}" class="cv-txt ${cls}">${livre ? `${nome} · livre` : `${nome} · ${fmtM(d)}`}</text>`;
        };
        const yLim = frente - esc_(limite);
        const p = Number(qtr.posicao);
        const fr = Number.isFinite(p) ? 1 - Math.max(0, Math.min(7000, p)) / 7000 : 0.5;     // 0 = esquerda do Atta
        const xLinha = cx - 34 + fr * 68;
        const lidoHa = rfid.quando ? (Date.now() - new Date(rfid.quando).getTime()) / 1000 : 1e9;
        const rfidVivo = on && lidoHa < 4;
        svg.innerHTML = `
            <defs><pattern id="cvGrade" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" class="cv-grade"/></pattern></defs>
            <rect x="0" y="0" width="520" height="340" fill="url(#cvGrade)"/>
            ${on ? `<line x1="${cx - 150}" y1="${yLim.toFixed(1)}" x2="${cx + 150}" y2="${yLim.toFixed(1)}" class="cv-barreira"/>
                <text x="${cx + 154}" y="${(yLim + 4).toFixed(1)}" class="cv-txt barreira">barreira ${fmtM(limite)}</text>` : ""}
            ${cone(cx - 22, vl.d1, vl.v1 !== false, -1, "esquerdo")}
            ${cone(cx + 22, vl.d2, vl.v2 !== false, 1, "direito")}
            <g class="cv-atta ${on ? "" : "off"}">
                <rect x="${cx - 44}" y="${frente}" width="88" height="86" rx="10" class="cv-chassi"/>
                <rect x="${cx - 54}" y="${frente + 12}" width="10" height="22" rx="3" class="cv-roda"/><rect x="${cx + 44}" y="${frente + 12}" width="10" height="22" rx="3" class="cv-roda"/>
                <rect x="${cx - 54}" y="${frente + 54}" width="10" height="22" rx="3" class="cv-roda"/><rect x="${cx + 44}" y="${frente + 54}" width="10" height="22" rx="3" class="cv-roda"/>
                <circle cx="${cx - 22}" cy="${frente + 3}" r="3.5" class="cv-sensor"/><circle cx="${cx + 22}" cy="${frente + 3}" r="3.5" class="cv-sensor"/>
                <rect x="${cx - 36}" y="${frente + 14}" width="72" height="9" rx="2" class="cv-qtr"/>
                ${Array.from({ length: 8 }, (_, i) => `<rect x="${cx - 33 + i * 8.6}" y="${frente + 16}" width="6" height="5" rx="1" class="cv-qtr-s"/>`).join("")}
                ${on && qtr.linha ? `<line x1="${xLinha.toFixed(1)}" y1="${frente + 10}" x2="${xLinha.toFixed(1)}" y2="${frente + 27}" class="cv-linha"/>` : ""}
                <circle cx="${cx}" cy="${frente + 52}" r="${rfidVivo ? 13 : 9}" class="cv-rfid ${rfidVivo ? "vivo" : ""}"/>
                <text x="${cx}" y="${frente + 55}" text-anchor="middle" class="cv-txt mini">RFID</text>
                <path d="M${cx - 8} ${frente - 8} L${cx} ${frente - 17} L${cx + 8} ${frente - 8}" class="cv-seta"/>
            </g>
            <text x="${cx + 52}" y="${frente + 22}" class="cv-txt mini">QTR-8RC${on ? (qtr.linha ? " · linha" : " · sem linha") : ""}</text>
            ${on ? "" : `<text x="${cx}" y="120" text-anchor="middle" class="cv-txt aviso">${agv ? "Atta offline: sem leituras" : "Escolha um Atta"}</text>`}`;
        const b = agv?.barreira;
        if (pil) {
            pil.className = `pilula ${!on ? "cinza" : b === "INVADIDA" ? "vermelho" : b === "FALHA_LEITURA" ? "ambar" : "verde"}`;
            trocar(pil, !on ? "sem dados" : b === "INVADIDA" ? "obstáculo na barreira" : b === "FALHA_LEITURA" ? "falha de leitura" : "tudo livre");
        }
        const dist = (d, v) => !on || typeof d !== "number" ? "--" : v === false ? "sem leitura" : d < 0 ? "livre (fora de alcance)" : fmtM(d);
        const tagTxt = rfid.ultimo && rfid.ultimo !== "--" ? `${rfid.ultimo}${typeof descreverTag === "function" ? " · " + descreverTag(rfid.ultimo) : ""}` : "nenhuma tag";
        const html = `
            <div><dt>Distância · esquerdo</dt><dd class="mono">${esc(dist(vl.d1, vl.v1))}</dd></div>
            <div><dt>Distância · direito</dt><dd class="mono">${esc(dist(vl.d2, vl.v2))}</dd></div>
            <div><dt>Barreira</dt><dd>${esc(!on ? "--" : b === "INVADIDA" ? "invadida" : b === "FALHA_LEITURA" ? "falha de leitura" : "livre")} <small>limite ${esc(fmtM(limite))}</small></dd></div>
            <div><dt>Linha (QTR-8RC)</dt><dd class="mono">${esc(!on ? "--" : qtr.linha ? `posição ${Number.isFinite(p) ? p : "--"}` : "sem linha")}</dd></div>
            <div><dt>Última tag (RFID)</dt><dd class="mono">${esc(on || rfid.ultimo ? tagTxt : "--")}</dd></div>`;
        if (dl.dataset.html !== html) { dl.dataset.html = html; dl.innerHTML = html; }
    }

    // ---------- o Atta em 3D (os visualizadores do Atta E e do Atta T), numa janela por cima ----------
    // modo: "montado" | "explodido" | "passos" (montagem passo a passo)
    function abrir3D(modulo, modo) {
        const arq = String(modulo).toUpperCase() === "T" ? "atta-t" : "atta-e";
        fechar3D();
        const caixa = document.createElement("div");
        caixa.className = "ev-3d";
        caixa.id = "ev3d";
        caixa.setAttribute("role", "dialog");
        caixa.setAttribute("aria-modal", "true");
        caixa.setAttribute("aria-label", `Atta ${arq.slice(-1).toUpperCase()} em 3D`);
        caixa.innerHTML = `<div class="ev-3d-janela">
            <div class="ev-3d-barra"><b>Atta ${arq.slice(-1).toUpperCase()} em 3D</b>
                <span class="ev-3d-dica">precisa de internet para carregar o 3D</span>
                <button type="button" class="ev-3d-fechar" data-ev3d-fechar aria-label="Fechar">×</button></div>
            <iframe src="img/modelos/3d/${arq}.html#${modo || "montado"}" title="Atta em 3D" loading="eager"></iframe>
        </div>`;
        document.body.appendChild(caixa);
        caixa.querySelector("[data-ev3d-fechar]").focus();
    }
    function fechar3D() { const c = $("ev3d"); if (c) c.remove(); }
    document.addEventListener("click", e => {
        const ab = e.target.closest("[data-abrir-3d]");
        if (ab) { e.preventDefault(); e.stopPropagation(); abrir3D(ab.dataset.abrir3d, ab.dataset.modo || "montado"); return; }
        if (e.target.closest("[data-ev3d-fechar]") || e.target.id === "ev3d") { fechar3D(); return; }
        const md = e.target.closest("[data-ev3d-modo]");
        if (md) {
            const fr = document.querySelector("#ev3d iframe");
            if (fr) { const base = fr.src.split("#")[0]; fr.src = base + "#" + md.dataset.ev3dModo; }
            document.querySelectorAll("[data-ev3d-modo]").forEach(b => b.classList.toggle("ativo", b === md));
        }
    }, true);
    document.addEventListener("keydown", e => { if (e.key === "Escape" && $("ev3d")) fechar3D(); });

    function iniciar() {
        const rodape = document.querySelector(".rodape-pop") || document.querySelector(".sidebar-footer");   // 0.38: no menu da conta
        if (rodape && !$("btnPersonalizar")) {
            const bt = document.createElement("button");
            bt.type = "button"; bt.id = "btnPersonalizar"; bt.className = "btn-tema btn-personalizar";
            bt.innerHTML = `<span class="ev-gota" aria-hidden="true"></span>Personalizar`;
            bt.title = "Nome da empresa, planta, logo, tema e cor";
            rodape.appendChild(bt);
        }
        aplicarAmbiente();
        atualizar();
        setInterval(atualizar, 500);
        document.addEventListener("click", e => { if (e.target.closest("[data-tela], .agv-card, [data-abrir]")) setTimeout(atualizar, 60); });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
    return { atualizar, ambiente, sigla, abrir3D, fechar3D, abrirAmbiente, PALETA };
})();
