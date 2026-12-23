/* ============================================================
   0.37: CÓPIA DOS DADOS DA EMPRESA (tela Usuários, administrador)
   ============================================================
   Exportar: um arquivo .json com a configuração (frota, planta com o
   desenho, missões, postos, programação, calendário, sinalização,
   baterias, tráfego, aparência, alertas) e, se marcar, o histórico.
   Importar: escolhe o que volta. A planta entra no RASCUNHO (confira e
   publique); o resto grava direto. Sem nuvem (navegador): a cópia é o
   que está guardado neste navegador.
   Senhas (MQTT, integrações, PIN) não vão no arquivo.
*/
const CopiaDados = (function () {
    "use strict";
    const esc = t => String(t ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const naNuvem = () => Boolean(window.Nuvem && Nuvem.emNuvem && Nuvem.emNuvem());
    const PARTES = [
        ["agvs", "Frota (cadastro dos Atta)"], ["planta", "Planta (vai para o rascunho)"], ["missoes", "Missões"],
        ["postos", "Postos"], ["programacoes", "Programação dos postos"], ["calendario", "Calendário"], ["sinalizacao", "Sinalização"],
        ["bateria", "Regras de bateria"], ["trafego", "Regras do tráfego"], ["ambiente", "Aparência (nome, logo)"], ["alertas", "Alertas por e-mail"], ["regras", "Regras da operação"]
    ];
    // sem nuvem: as chaves do navegador que são dados do Eciton
    const CHAVES_LOCAIS = /^(planta|missoes|agvs|postos|pedidos|configOperacao|almoxFrota|manutencoes|copias|historico|calendario|sinalizacao|bateria|programacao|trafego|ambiente|alarmes|atividade|medicoesEscala|ecitonPadroesCamadas)/i;

    function podeUsar() {
        if (!naNuvem()) return true;
        return Nuvem.pode && Nuvem.pode("administrar");
    }

    function html() {
        if (!podeUsar()) return "";
        return `<section class="card copia-bloco" aria-labelledby="copiaTitulo">
            <div class="card-header"><div><h2 id="copiaTitulo">Cópia dos dados</h2><span>${naNuvem() ? "da empresa, num arquivo" : "deste navegador, num arquivo"}</span></div></div>
            <p class="suave">Guarde uma cópia de tempos em tempos, ou leve a configuração para outro Eciton (da nuvem para o servidor da fábrica, por exemplo). Senhas não vão no arquivo.</p>
            <div class="grupo">
                ${naNuvem() ? `<label class="config-chave"><input type="checkbox" data-copia="historico"><span>Com o histórico dos últimos 90 dias (pedidos, alarmes, ações, manutenções)</span></label>` : ""}
            </div>
            <div class="grupo copia-acoes">
                <button type="button" class="btn btn-primario" data-copia="exportar">Baixar a cópia (.json)</button>
                <label class="btn"><input type="file" accept=".json,application/json" data-copia="arquivo" hidden>Importar uma cópia…</label>
            </div>
        </section>`;
    }

    function desenhar() {
        const host = document.getElementById("copiaDadosHost");
        if (host) host.innerHTML = html();
    }

    function baixar(nome, texto) {
        const blob = new Blob([texto], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = nome;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    const hoje = () => new Date().toISOString().slice(0, 10);

    async function exportar(comHistorico) {
        if (!naNuvem()) {
            const dados = {};
            for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (CHAVES_LOCAIS.test(k)) dados[k] = localStorage.getItem(k); }
            baixar(`eciton-copia-navegador-${hoje()}.json`, JSON.stringify({ formato: "eciton-copia-local", versao: 1, gerado_em: new Date().toISOString(), dados }));
            return { local: Object.keys(dados).length };
        }
        const e = Nuvem.empresa();
        const { data, error } = await Nuvem.cliente().rpc("exportar_empresa", { p_empresa: e.id, p_historico_dias: comHistorico ? 90 : 0 });
        if (error) throw error;
        // o desenho do DXF fica no Storage: a cópia leva ele dentro (o arquivo funciona em qualquer Eciton)
        if (data.planta) { await Nuvem.hidratarPlanta(data.planta.rascunho); await Nuvem.hidratarPlanta(data.planta.publicada); }
        baixar(`eciton-copia-${e.codigo}-${hoje()}.json`, JSON.stringify(data));
        return data;
    }

    function resumo(d) {
        const n = k => Array.isArray(d[k]) ? d[k].length : d[k] ? 1 : 0;
        return { agvs: n("agvs"), planta: d.planta && (d.planta.rascunho || d.planta.publicada) ? 1 : 0, missoes: n("missoes"), postos: n("postos"), programacoes: n("programacoes"),
            calendario: n("calendario"), sinalizacao: n("sinalizacao"), bateria: n("bateria"), trafego: n("trafego"), ambiente: n("ambiente"), alertas: n("alertas"), regras: d.regras && Object.keys(d.regras).length ? 1 : 0 };
    }

    async function escolherPartes(d) {
        const r = resumo(d);
        const campos = PARTES.filter(([k]) => r[k]).map(([k, nome]) => ({ nome: k, rotulo: `${nome}${r[k] > 1 ? ` (${r[k]})` : ""}`, tipo: "checkbox", valor: k !== "ambiente" && k !== "alertas" }));
        if (!campos.length) { ui.aviso("A cópia está vazia.", "aviso"); return null; }
        const v = await ui.formulario({ titulo: `Importar a cópia de ${d.empresa?.nome || "outra empresa"} (${new Date(d.gerado_em).toLocaleDateString("pt-BR")})`,
            texto: "O que vier troca o que existe com o mesmo código (Atta, missão, posto). O que não vier fica. A planta entra no rascunho: confira e publique.", confirmar: "Importar", campos });
        if (!v) return null;
        return PARTES.map(([k]) => k).filter(k => v[k] === true || v[k] === "on" || v[k] === "true");
    }

    async function importar(arquivo) {
        let d;
        try { d = JSON.parse(await arquivo.text()); } catch (e) { ui.aviso("O arquivo não é uma cópia do Eciton (JSON inválido).", "erro"); return; }
        if (d && d.formato === "eciton-copia-local") {
            if (naNuvem()) { ui.aviso("Esta cópia é de um navegador sem nuvem. Abra o Eciton sem login para importar, ou importe só a planta pelo editor.", "aviso"); return; }
            if (!await ui.confirmar({ titulo: "Voltar a cópia deste navegador?", texto: `Os dados guardados neste navegador são trocados pelos da cópia de ${new Date(d.gerado_em).toLocaleString("pt-BR")}. A página recarrega.`, confirmar: "Voltar a cópia", perigo: true })) return;
            Object.entries(d.dados || {}).forEach(([k, v]) => { if (CHAVES_LOCAIS.test(k)) { try { localStorage.setItem(k, v); } catch (e) { /* cheio */ } } });
            location.reload();
            return;
        }
        if (!d || d.formato !== "eciton-copia") { ui.aviso("O arquivo não é uma cópia do Eciton.", "erro"); return; }
        if (!naNuvem()) { ui.aviso("Esta cópia é de uma empresa na nuvem: entre no Eciton com login para importar.", "aviso"); return; }
        const partes = await escolherPartes(d);
        if (!partes || !partes.length) return;
        const servidor = partes.filter(k => k !== "planta");
        let feito = {};
        if (servidor.length) {
            const { data, error } = await Nuvem.cliente().rpc("importar_empresa", { p_empresa: Nuvem.empresa().id, p_dados: d, p_partes: servidor });
            if (error) { ui.aviso("Não deu para importar: " + Nuvem.traduzirErro(error), "erro"); return; }
            feito = data || {};
        }
        if (partes.includes("planta") && d.planta && typeof EditorPlanta !== "undefined" && EditorPlanta.alterarComDesfazer) {
            const nova = d.planta.rascunho || d.planta.publicada;
            await Nuvem.hidratarPlanta(nova);
            EditorPlanta.alterarComDesfazer(pl => { Object.keys(pl).forEach(k => delete pl[k]); Object.assign(pl, Planta.normalizar(nova)); pl.revisao = EditorPlanta.publicada ? (EditorPlanta.publicada()?.revisao || pl.revisao) : pl.revisao; });
            feito.planta = 1;
        }
        const txt = Object.entries(feito).map(([k, n]) => `${(PARTES.find(p => p[0] === k) || [k, k])[1].replace(/ \(.*\)$/, "")}${n > 1 ? " (" + n + ")" : ""}`).join(", ");
        ui.aviso(`Importado: ${txt || "nada"}.${feito.planta ? " A planta está no rascunho: confira e publique." : ""} A página recarrega para mostrar tudo.`, "sucesso");
        setTimeout(() => location.reload(), 2500);
    }

    document.addEventListener("click", async ev => {
        const b = ev.target.closest('[data-copia="exportar"]');
        if (!b) return;
        b.disabled = true;
        try {
            const comHistorico = Boolean(document.querySelector('[data-copia="historico"]')?.checked);
            await exportar(comHistorico);
            ui.aviso("Cópia baixada. Guarde num lugar seguro (ela tem a configuração da empresa inteira).", "sucesso");
        } catch (e) { ui.aviso("Não deu para gerar a cópia: " + (window.Nuvem ? Nuvem.traduzirErro(e) : e.message), "erro"); }
        finally { b.disabled = false; }
    });
    document.addEventListener("change", ev => {
        const i = ev.target.closest('[data-copia="arquivo"]');
        if (!i || !i.files?.[0]) return;
        const f = i.files[0];
        i.value = "";
        importar(f).catch(e => ui.aviso("Não deu para importar: " + e.message, "erro"));
    });

    return { desenhar, exportar, importar, resumo, PARTES };
})();
if (typeof window !== "undefined") window.CopiaDados = CopiaDados;
