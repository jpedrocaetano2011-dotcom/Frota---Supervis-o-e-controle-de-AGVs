/* ============================================================
   ESCALA DA PLANTA (0.25): obrigatória e conferível
   ============================================================
   Todos os tempos do Eciton (rotas, estudo, fila, bateria) saem dos metros
   da planta. Uma planta na escala errada (DXF em milímetro lido como
   centímetro, imagem sem referência) faz tudo errar junto, sem aviso.

     planta.escala = { confirmada, por, em, metodo, nota }   (vai com a planta)
       metodo: "dxf"     o usuário conferiu a unidade e o tamanho no import
               "medida"  mediu uma distância real (ferramenta Escala/Medir)
               "manual"  confirmou olhando a barra e as medidas
               "atta"    as medições dos Atta batem (só sugere; quem confirma é gente)

   As medições: o Atta 0.25 manda status/medicao a cada trecho de tag a tag
   (distância pelas rodas, sem a correção das tags do meio). Uma reta
   medido = k · mapa + b separa a escala (k) da antecipação da leitura (b,
   uns 3 cm). k fora de 1 ± 3 % com trechos suficientes = planta fora de escala.
*/
const Escala = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const CHAVE = "medicoesEscala";
    const MAX = 400;
    const TOLERANCIA = 0.03;
    const METODOS = { dxf: "unidade e tamanho do DXF conferidos", medida: "distância medida no local", manual: "conferida à mão", atta: "medições dos Atta" };

    let medicoes = [];
    try { medicoes = JSON.parse(localStorage.getItem(CHAVE) || "[]"); if (!Array.isArray(medicoes)) medicoes = []; } catch (e) { medicoes = []; }
    let ouvintes = [];

    function normalizar(e) {
        if (!e || typeof e !== "object" || !e.confirmada) return null;
        return { confirmada: true, por: String(e.por || "").slice(0, 80), em: String(e.em || ""), metodo: METODOS[e.metodo] ? e.metodo : "manual", nota: String(e.nota || "").slice(0, 160) };
    }
    function quem() {
        try {
            if (window.Nuvem && Nuvem.perfil) { const p = Nuvem.perfil(); if (p && (p.nome || p.apelido)) return p.nome || p.apelido; }
        } catch (e) { /* sem nuvem */ }
        return "este computador";
    }
    function confirmar(planta, metodo, nota) {
        if (!planta) return null;
        planta.escala = { confirmada: true, por: quem(), em: new Date().toISOString(), metodo, nota: nota || "" };
        return planta.escala;
    }
    function invalidar(planta) { if (planta && planta.escala) planta.escala = null; }
    const confirmada = planta => Boolean(planta && planta.escala && planta.escala.confirmada);
    function texto(planta) {
        const e = planta && normalizar(planta.escala);
        if (!e) return "escala não confirmada";
        const d = e.em ? new Date(e.em) : null;
        return `escala confirmada por ${e.por} em ${d && !isNaN(d) ? d.toLocaleDateString("pt-BR") : "?"}`;
    }

    /* ---------------- medições dos Atta ---------------- */

    function registrarMedicao(agvId, m) {
        const medido = Number(m.medido), mapa = Number(m.mapa);
        if (!(medido > 0.05 && mapa > 0.05)) return;
        medicoes.push({ agv: String(agvId), de: String(m.de || ""), para: String(m.para || ""), medido, mapa, tipo: m.tipo === "CURVA" ? "CURVA" : "LINHA", em: Date.now() });
        if (medicoes.length > MAX) medicoes = medicoes.slice(-MAX);
        try { localStorage.setItem(CHAVE, JSON.stringify(medicoes)); } catch (e) { /* cheio */ }
        ouvintes.forEach(f => { try { f(); } catch (e) { /* ignora */ } });
    }
    function limparMedicoes() { medicoes = []; try { localStorage.removeItem(CHAVE); } catch (e) { /* ignora */ } }

    // mínimos quadrados: medido = k·mapa + b
    function analise(lista = medicoes) {
        const l = lista.filter(m => m.tipo === "LINHA");
        const n = l.length;
        if (n < 3) return { n, suficiente: false, texto: n ? `${n} trecho(s) medido(s): poucos para concluir` : "nenhuma medição dos Atta ainda" };
        const mx = l.reduce((s, m) => s + m.mapa, 0) / n, my = l.reduce((s, m) => s + m.medido, 0) / n;
        const sxx = l.reduce((s, m) => s + (m.mapa - mx) ** 2, 0), sxy = l.reduce((s, m) => s + (m.mapa - mx) * (m.medido - my), 0);
        const menor = Math.min(...l.map(m => m.mapa)), maior = Math.max(...l.map(m => m.mapa));
        let k, b;
        if (sxx > 1e-6 && maior - menor >= 0.5) { k = sxy / sxx; b = my - k * mx; }
        else { b = -0.03; k = (my - b) / mx; }   // trechos todos do mesmo tamanho: assume a antecipação típica
        const desvio = k - 1;
        const suficiente = n >= 5 && maior >= 1;
        const fora = suficiente && Math.abs(desvio) > TOLERANCIA;
        const pct = Math.round(desvio * 1000) / 10;
        return {
            n, k, b, desvio, suficiente, fora, menor, maior,
            texto: !suficiente ? `${n} trechos medidos (precisa de 5, com algum de 1 m ou mais)`
                : fora ? `os Atta medem ${Math.abs(pct)} % ${desvio > 0 ? "a mais" : "a menos"} que a planta: a planta está ${desvio > 0 ? "menor" : "maior"} que o real (fator ${k.toFixed(3)})`
                : `os Atta confirmam a escala (fator ${k.toFixed(3)}, ${n} trechos)`
        };
    }

    /* ---------------- passo da escala na importação do DXF ---------------- */

    // d = Dxf.paraDesenho(...). Devolve { escala, confirmada } ou null (cancelou).
    // 0.28: sugestao = Dxf.sugerirRecorte(d): com várias ilhas, mostra a escolha da área
    function passoDxf(d, sugestao) {
        return new Promise(resolver => {
            const fatorLido = Number(d.fator) || 1;
            const unidades = (typeof Dxf !== "undefined" ? Object.entries(Dxf.UNIDADES) : []).filter(([k, v]) => v[1] > 0);
            const atual = unidades.find(([, v]) => Math.abs(v[1] - fatorLido) < 1e-9);
            const fundo = document.createElement("div");
            fundo.className = "modal-overlay ativo";
            const opcoes = unidades.map(([k, [nome, f]]) => `<option value="${f}" ${atual && atual[0] === k ? "selected" : ""}>${esc(nome)}${atual && atual[0] === k ? " (do arquivo)" : ""}</option>`).join("");
            fundo.innerHTML = `
                <div class="modal ui-confirmar escala-passo" role="dialog" aria-modal="true" aria-labelledby="escalaPassoTitulo" style="max-width:560px">
                    <div class="modal-cabecalho"><div><h2 id="escalaPassoTitulo">Escala do desenho</h2><span class="suave">${esc(d.nome || "")}</span></div></div>
                    <div class="modal-corpo escala-passo-corpo">
                        <p>Os tempos do Eciton saem dos metros da planta. Pela unidade do arquivo, o desenho inteiro mede</p>
                        <div class="escala-passo-tamanho mono" data-tamanho></div>
                        ${sugestao && sugestao.recortar && typeof AreaDesenho !== "undefined" ? `<div class="escala-passo-area"><span class="editor-subtitulo">Área da planta</span><div data-area></div></div>` : ""}
                        <label class="campo"><span>Unidade do arquivo</span><select data-unidade>${opcoes || `<option value="${fatorLido}">${esc(d.unidade)}</option>`}</select>
                            <small class="suave">${esc(String(d.unidade || "").includes("estimado") ? "O arquivo não diz a unidade: o Eciton estimou pelo tamanho." : `O arquivo diz: ${d.unidade}.`)}</small></label>
                        <label class="config-chave"><input type="checkbox" data-confere><span>Eu sei que bate com o real<small class="suave" style="display:block">A referência é você: compare com uma medida que você conhece (o comprimento do galpão, por exemplo). Na dúvida, deixe desmarcado e confira depois no editor, em <b>Escala → Conferir com uma medida</b>. Nada quebra até lá; o Eciton só avisa antes de publicar.</small></span></label>
                    </div>
                    <div class="modal-acoes"><button type="button" class="btn" data-r="0">Cancelar a importação</button><button type="button" class="btn btn-primario" data-r="1">Importar</button></div>
                </div>`;
            const sel = fundo.querySelector("[data-unidade]"), tam = fundo.querySelector("[data-tamanho]");
            const fator = () => Number(sel.value) / fatorLido;
            let area = null, medida = { largura: d.largura, altura: d.altura };
            const mostrar = () => {
                const f = fator();
                const L = medida.largura * f, A = medida.altura * f;
                const fmt = v => v >= 100 ? Math.round(v).toLocaleString("pt-BR") : v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
                tam.innerHTML = `${fmt(L)} m × ${fmt(A)} m${L > 2000 || A > 2000 ? ` <span class="texto-alerta">grande demais para um galpão: unidade errada?</span>` : L < 3 && A < 3 ? ` <span class="texto-alerta">pequeno demais: unidade errada?</span>` : ""}`;
            };
            sel.addEventListener("change", mostrar);
            const caixaArea = fundo.querySelector("[data-area]");
            if (caixaArea) {
                const m = fundo.querySelector(".escala-passo"); m.style.maxWidth = "none"; m.style.width = "min(760px, 100%)";
                area = AreaDesenho.montar(caixaArea, d, sugestao, res => { medida = { largura: res.largura, altura: res.altura }; mostrar(); });
            }
            mostrar();
            const fim = v => { fundo.remove(); resolver(v); };
            fundo.addEventListener("click", e => {
                if (e.target === fundo) return;
                const b = e.target.closest("[data-r]");
                if (!b) return;
                fim(b.dataset.r === "1" ? { escala: fator(), confirmada: fundo.querySelector("[data-confere]").checked, unidade: sel.selectedOptions[0]?.textContent || "", recorte: area ? area.recorte() : null } : null);
            });
            document.body.appendChild(fundo);
            sel.focus();
        });
    }

    /* ---------------- bloco no painel da planta (editor) ---------------- */

    function htmlBloco(planta) {
        const e = planta && normalizar(planta.escala);
        const a = analise();
        return `<div class="editor-bloco escala-bloco ${e ? "ok" : "pendente"}">
            <span class="editor-subtitulo">Escala</span>
            <p class="editor-texto">${e ? `<strong>Confirmada</strong> por ${esc(e.por)} em ${esc(new Date(e.em).toLocaleDateString("pt-BR"))} · ${esc(METODOS[e.metodo])}${e.nota ? ` · ${esc(e.nota)}` : ""}`
                : `<strong class="texto-alerta">Não confirmada.</strong> Os tempos e as distâncias do Eciton dependem dela. A referência é você: clique nas duas pontas de uma medida que você conhece no local e diga quanto ela tem.`}</p>
            <p class="editor-texto suave escala-atta ${a.fora ? "texto-alerta" : ""}">Atta: ${esc(a.texto)}</p>
            ${a.fora ? `<div class="editor-acoes"><button class="btn btn-mini btn-primario" data-acao="escalaPelosAtta" title="Muda o tamanho de tudo no andar aberto pelo fator que os Atta mediram (Ctrl+Z desfaz)">Corrigir pela medida dos Atta (× ${a.k.toFixed(3).replace(".", ",")})</button></div>` : ""}
            <div class="editor-acoes">
                <button class="btn btn-mini ${e ? "" : "btn-primario"}" data-acao="ferramentaEscala" title="Dois cliques no mapa e a medida do local: confirma se bater, corrige se não">${e ? "Conferir de novo" : "Conferir com uma medida"}</button>
                ${e ? `<button class="btn btn-mini" data-acao="escalaDesconfirmar">Desfazer confirmação</button>` : `<button class="btn btn-mini" data-acao="escalaConfirmar" title="Para quando você já conferiu fora daqui (ex.: o projetista garante a escala)">Já conferi, só confirmar</button>`}
                ${a.n ? `<button class="btn btn-mini" data-acao="escalaLimparMedicoes" title="Começar de novo depois de corrigir a planta">Zerar medições</button>` : ""}
            </div>
        </div>`;
    }

    async function perguntarConfirmacao(planta) {
        const r = await ui.formulario({
            titulo: "Confirmar a escala",
            texto: "Use quando você já conferiu de outro jeito (o projetista garante a escala, você mediu a planta impressa…). Para conferir aqui, feche e use \"Conferir com uma medida\".",
            confirmar: "Confirmar",
            campos: [{ nome: "nota", rotulo: "O que você mediu (fica registrado)", valor: "", placeholder: "ex.: parede norte 48,0 m (trena a laser)", largo: true, max: 160 }]
        });
        if (!r) return false;
        confirmar(planta, r.nota ? "medida" : "manual", r.nota || "");
        return true;
    }

    // antes de publicar: true = pode seguir
    async function conferirAntesDePublicar(planta) {
        if (confirmada(planta)) {
            const a = analise();
            if (!a.fora) return true;
            return ui.confirmar({ titulo: "Os Atta discordam da escala", texto: `A escala foi confirmada, mas ${a.texto}. Publicar assim mesmo?`, confirmar: "Publicar assim mesmo", perigo: true });
        }
        const r = await ui.formulario({
            titulo: "A escala nunca foi confirmada",
            texto: "Tempos de rota, estudo de frota, fila e bateria saem dos metros desta planta. Se ela estiver fora de escala, tudo erra junto, sem aviso.",
            confirmar: "Continuar",
            campos: [{ nome: "acao", tipo: "radio", rotulo: "O que fazer", valor: "confirmar", opcoes: [
                ["confirmar", "Confirmar agora", "Eu conferi uma medida real e a planta bate."],
                ["publicar", "Publicar sem confirmar", "Fica o aviso na planta; confirme depois."]] }]
        });
        if (!r) return false;
        if (r.acao === "confirmar") return perguntarConfirmacao(planta);
        return true;
    }

    return {
        normalizar, confirmar, invalidar, confirmada, texto, METODOS,
        registrarMedicao, analise, limparMedicoes, medicoes: () => medicoes.slice(),
        aoMedir: f => ouvintes.push(f),
        passoDxf, htmlBloco, perguntarConfirmacao, conferirAntesDePublicar
    };
})();
