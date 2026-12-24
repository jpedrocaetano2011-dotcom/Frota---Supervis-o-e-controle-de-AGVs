/* ============================================================
   0.41: ASSISTENTE DE FUNÇÕES DAS ESTAÇÕES
   ============================================================
   A função de cada estação (Posto de linha, Supermercado, Expedição,
   Vaga) decide o que nasce dela: postos, de onde o material sai, para
   onde vai, onde o carrinho espera. Planta que veio de um DXF, do estudo,
   de outra empresa ou de antes da 0.40 chega com tudo "Posto de linha".
   O assistente olha o nome de cada estação, sugere a função e a pessoa
   confirma numa tela só:
     - ao publicar, com as estações que nunca foram vistas e cujo nome diz
       outra coisa (Aplicar e publicar / Voltar);
     - no editor da planta, botão "Funções": todas as estações;
     - em Postos, quando a planta publicada ainda não tem função nenhuma.
   A regra (o que cada nome sugere) está em fluxos.js.
*/
const AssistenteFuncoes = (function () {
    "use strict";
    const OPCOES = () => Object.entries(Fluxos.FUNCOES).map(([id, f]) => [id, f.nome]);

    // Mostra a tela e aplica na planta (o rascunho do editor). Devolve:
    //   { mudou: n, aplicou: true } | { aplicou: false } (voltou) | { nada: true } (nada a sugerir)
    // opcoes: { todas, publicar, antes() (chamado antes de mudar: o desfazer do editor) }
    async function revisar(planta, opcoes = {}) {
        if (typeof Fluxos === "undefined" || !planta) return { nada: true };
        const lista = Fluxos.sugestoesDeFuncao(planta, { todas: Boolean(opcoes.todas) })
            .sort((a, b) => (b.nova - a.nova) || String(a.id).localeCompare(String(b.id), "pt-BR", { numeric: true }));
        if (!lista.length) {
            if (opcoes.todas) ui.aviso("A planta ainda não tem estações.", "info");
            return { nada: true };
        }
        const diferentes = lista.filter(x => x.nova).length;
        const texto = opcoes.todas
            ? `A função de cada estação decide o que nasce dela: Posto de linha vira um posto (com fluxos e tablet); Supermercado é de onde o material sai; Expedição, para onde vai; Vaga, onde um carrinho espera.${diferentes ? ` Pelo nome, ${diferentes === 1 ? "1 estação parece" : `${diferentes} estações parecem`} ter outra função (já vem escolhida; confira).` : ""}`
            : `Antes de publicar: pelo nome, ${lista.length === 1 ? "esta estação não parece" : "estas estações não parecem"} um posto de linha. Confira a função (já vem a sugestão). Ficou “Posto de linha” = continua posto; o Eciton não pergunta de novo.`;
        const v = await ui.formulario({
            titulo: opcoes.todas ? "Funções das estações" : "Funções das estações · antes de publicar",
            texto, confirmar: opcoes.publicar ? "Aplicar e publicar" : "Aplicar", cancelar: "Voltar",
            campos: lista.slice(0, 120).map(x => ({ nome: "f_" + x.id, rotulo: `${x.nome}${x.nome !== x.id ? ` (${x.id})` : ""}`, valor: x.proposta, opcoes: OPCOES(),
                dica: x.nova ? `sugestão pelo nome (estava: ${Fluxos.FUNCOES[x.atual].nome})` : "" }))
        });
        if (!v) return { aplicou: false };
        const escolhas = {};
        lista.slice(0, 120).forEach(x => { escolhas[x.id] = v["f_" + x.id] || x.proposta; });
        if (typeof opcoes.antes === "function") opcoes.antes();
        const n = Fluxos.aplicarFuncoes(planta, escolhas);
        return { aplicou: true, mudou: n };
    }

    // Em Postos: a planta publicada ainda não tem nenhuma função (veio de antes da 0.40)
    function htmlAvisoPostos() {
        const pl = typeof plantaPublicada === "function" ? plantaPublicada() : null;
        if (!pl || !Fluxos.plantaSemFuncoes(pl) || !Fluxos.sugestoesDeFuncao(pl).length) return "";
        if (window.Nuvem && Nuvem.emNuvem && Nuvem.emNuvem() && !Nuvem.pode("administrar")) return "";
        return `<div class="af-aviso" role="status"><span><b>As estações da planta ainda não têm função.</b> Todas contam como posto de linha, e algumas parecem supermercado, expedição ou vaga pelo nome.</span>
            <button type="button" class="btn btn-mini btn-primario" data-af="abrir">Ver as funções</button></div>`;
    }
    async function abrirNoEditor() {
        if (typeof mudarTela === "function") mudarTela("controlePlanta");
        await new Promise(r => setTimeout(r, 150));
        if (typeof EditorPlanta !== "undefined" && EditorPlanta.sugerirFuncoes) EditorPlanta.sugerirFuncoes();
    }
    document.addEventListener("click", e => { if (e.target.closest('[data-af="abrir"]')) abrirNoEditor(); });

    return { revisar, htmlAvisoPostos, abrirNoEditor };
})();
if (typeof window !== "undefined") window.AssistenteFuncoes = AssistenteFuncoes;
