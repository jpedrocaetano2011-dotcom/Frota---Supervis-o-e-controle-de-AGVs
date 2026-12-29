/* ============================================================
   EDITOR DA PLANTA (tela "Controle da Planta")
   ============================================================
   Rascunho x publicada:
   - O editor sempre mexe no RASCUNHO (salvo sozinho no navegador).
   - As missoes usam a planta PUBLICADA. "PUBLICAR" valida o rascunho
     e, se nao houver erros, vira a nova revisao publicada.
*/

(function (raiz) {
    "use strict";

    const CHAVE_RASCUNHO = "plantaAGV2";
    const CHAVE_PUBLICADA = "plantaAGV2Publicada";
    const MAX_DESFAZER = 60;

    const FERRAMENTAS = {
        SELECIONAR: { tecla: "v", dica: "Clique para selecionar. Arraste pontos e objetos. Arraste o fundo para mover a vista; use a roda para zoom." },
        ESTACAO:    { tecla: "e", dica: "Clique para criar uma estação (o ponto onde o AGV para). Sobre uma linha, a estação é inserida nela. Para uma estação com mais de uma entrada, use “+ Outro acesso” nas propriedades." },
        REFERENCIA: { tecla: "r", dica: "Clique para criar um ponto de referência (cruzamento, curva, entrada de estação). Sobre uma linha, divide a linha." },
        ESPERA:     { tecla: "w", dica: "Clique para criar um ponto de espera (estacionamento do AGV)." },
        BERCO:      { tecla: "b", dica: "Clique para criar um berço: a casa (e o carregador) de um ou mais AGVs. Coloque num ramal, fora do caminho. Os AGVs de cada berço são escolhidos em Frota › Rotina." },
        // 0.29: a cabine do elevador neste andar (o mesmo elevador em cada andar)
        ELEVADOR:   { tecla: "y", dica: "Clique dentro da cabine do elevador para criar a parada deste andar e ligue-a ao corredor com uma Linha. Em cada andar, uma parada do mesmo elevador." },
        SEGMENTO:   { tecla: "s", dica: "Clique no ponto inicial e depois nos próximos para desenhar a linha. Clicar no vazio cria um ponto. Esc termina." },
        LATERAL:    { tecla: "l", dica: "Troca lateral: clique num ponto de uma faixa e depois no ponto em frente, na faixa paralela. O AGV anda de lado entre eles, sem fita." },
        TAG:        { tecla: "t", dica: "Clique sobre uma linha para colocar uma tag RFID intermediária." },
        OBJETO:     { tecla: "o", dica: "Arraste para desenhar o objeto escolhido (ou clique para o tamanho padrão)." },
        ESCALA:     { tecla: "k", dica: "Conferir a escala: clique no começo e no fim de uma medida que você conhece no local. Pega os cantos do desenho (F3). Esc ou Voltar sai sem mudar nada." },
        // 0.25: medir (não muda a planta); pega pontos, cantos do DXF e a grade
        MEDIR:      { tecla: "m", dica: "Medir: clique em dois pontos. Pega os pontos da planta e os cantos do DXF (F3 liga/desliga); Alt = sem ajuste. Não muda a planta." },
        // 0.17: só pelo painel do desenho (sem tecla)
        ALINHAR:    { tecla: "", dica: "Alinhar o desenho: clique num canto do desenho e depois onde ele fica na planta; faça o mesmo com um segundo canto." }
    };

    const estado = {
        escalaResultado: null,   // 0.32: { real, dif } depois de "Conferir"
        faixaEmCima: false,
        rascunho: null,
        publicada: null,
        avisosMigracao: [],
        mapa: null,
        ferramenta: "SELECIONAR",
        tipoObjeto: "MAQUINA",
        selecao: null,           // { tipo: "no"|"segmento"|"layout", id, tag? }
        desfazer: [],
        refazer: [],
        inicioSegmento: null,
        inicioLateral: null,
        novoAcessoDe: null,      // estação que vai ganhar um acesso no próximo clique
        ultimaFaixa: null,       // { origem, nova, pares, sugestao } logo depois de criar uma faixa paralela
        ponteiro: null,          // posicao do mouse no mundo
        arrasto: null,
        retangulo: null,
        escala: [],
        medida: [],              // 0.25: ferramenta Medir
        snap: { objetos: true }, // 0.25: pegar pontos e cantos do DXF (F3)
        comprimento: "",         // 0.25: comprimento digitado enquanto desenha a linha
        validacao: { erros: [], avisos: [] },
        ambiente: null,          // 0.29: ambiente (andar) aberto no editor
        revisao: null,           // 0.29: diferenças da última revisão do desenho { amb, novos, removidos }
        cobertura: { ativa: false, res: null, assinatura: "" },   // 0.30: o que do DXF já é 3D e o que falta
        previaParedes: null,     // 0.30: paredes achadas pela geometria, antes de gerar { amb, lista, metros, opcoes }
        tipoMancha: {},          // 0.30: tipo escolhido para cada pendência / camada
        usarGrade: true,
        iniciado: false,
        timerSalvar: null,
        timerValidar: null,
        ganchos: {
            aoPublicar: null,          // (planta) => void
            aoRenomearNo: null,        // (antigo, novo) => void
            ultimosRfids: null,        // () => [{ agv, codigo }]
            missoesUsandoNo: null      // (id) => [nomes]
        }
    };


    /* ========================================================
       ARMAZENAMENTO
       ======================================================== */

    function lerJSON(chave) {
        try {
            const texto = localStorage.getItem(chave);
            return texto ? JSON.parse(texto) : null;
        } catch (erro) {
            return null;
        }
    }

    // Com a nuvem, só o administrador altera a planta; os outros só olham.
    function somenteLeitura() {
        if (Trava.outraAba()) return true;   // 0.25: a planta está sendo editada em outra aba
        if (typeof Licenca !== "undefined" && !Licenca.permite()) return true;   // 0.35: licença vencida: a planta fica só para ver
        return typeof Nuvem !== "undefined" && !Nuvem.pode("administrar");
    }

    function carregar() {
        let rascunho = lerJSON(CHAVE_RASCUNHO);
        let publicada = lerJSON(CHAVE_PUBLICADA);
        const daNuvem = typeof Nuvem !== "undefined" ? Nuvem.plantaDaNuvem() : null;

        if (daNuvem) {
            // A planta da empresa vem do banco (sem exemplo nem migração).
            publicada = daNuvem.publicada;
            rascunho = daNuvem.rascunho || (publicada ? Planta.clonar(publicada) : null);
        } else if (!rascunho && !publicada) {
            // Primeira vez com o editor novo: migra a planta antiga, se houver.
            const antiga = lerJSON("plantaAGVOperacional") || lerJSON("plantaAGV");
            if (antiga && Array.isArray(antiga.pontos) && antiga.pontos.length) {
                const migracao = Planta.migrarV1(antiga);
                publicada = migracao.planta;
                publicada.revisao = 1;
                rascunho = Planta.clonar(publicada);
                estado.avisosMigracao = migracao.avisos;
            } else if (typeof PlantaExemplo !== "undefined") {
                // Primeira vez que o site abre: planta de exemplo publicada
                // (apresentação e AGV virtual) e as missões de exemplo.
                publicada = PlantaExemplo.planta();
                rascunho = Planta.clonar(publicada);
                try {
                    if (!localStorage.getItem("missoesAGV")) localStorage.setItem("missoesAGV", JSON.stringify(PlantaExemplo.missoes()));
                    if (!localStorage.getItem("postosFrota") && PlantaExemplo.postos) localStorage.setItem("postosFrota", JSON.stringify(PlantaExemplo.postos()));
                } catch (erro) { /* sem espaço: segue sem as missões */ }
            }
        }
        estado.publicada = publicada ? Planta.normalizar(publicada) : Planta.criarVazia();
        estado.rascunho = rascunho ? Planta.normalizar(rascunho) : Planta.clonar(estado.publicada);
        salvarAgora(true);
    }

    function salvarAgora(soNoNavegador) {
        // 0.22: no modo estudo a planta é a do prospect (não vai para a empresa nem para o navegador)
        if (estado.estudo) {
            clearTimeout(estado.estudo.timer);
            const copia = Planta.clonar(estado.rascunho);
            estado.estudo.timer = setTimeout(() => { try { estado.estudo?.aoSalvar(copia, false); } catch (e) { console.error(e); } }, soNoNavegador ? 0 : 300);
            return true;
        }
        if (!soNoNavegador && typeof Nuvem !== "undefined") Nuvem.salvarPlanta(estado.rascunho, estado.publicada);
        try {
            localStorage.setItem(CHAVE_RASCUNHO, JSON.stringify(estado.rascunho));
            localStorage.setItem(CHAVE_PUBLICADA, JSON.stringify(estado.publicada));
            Trava.salvou();   // 0.25: a outra aba recarrega
            return true;
        } catch (erro) {
            ui.aviso("Não foi possível salvar a planta no navegador (espaço cheio). " +
                  "Tente uma imagem de fundo menor ou remova a imagem.", "erro");
            return false;
        }
    }

    function agendarSalvar() {
        clearTimeout(estado.timerSalvar);
        estado.timerSalvar = setTimeout(salvarAgora, 400);
    }


    /* ========================================================
       DESFAZER / REFAZER
       ======================================================== */

    function instantaneo() {
        // A imagem de fundo (texto grande) e compartilhada, nao copiada.
        const imagem = estado.rascunho.fundo?.imagem;
        // 0.17: as linhas do DXF também (são as mesmas em todas as versões do desfazer)
        const linhasDesenho = estado.rascunho.desenho?.linhas;
        // 0.29: e as dos outros ambientes
        const outros = (estado.rascunho.ambientes || []).slice(1).map(a => ({ id: a.id, imagem: a.fundo?.imagem, linhas: a.desenho?.linhas }));
        const copia = JSON.parse(JSON.stringify(estado.rascunho, (k, v) => (k === "imagem" || (k === "linhas" && Array.isArray(v)) ? undefined : v)));
        return { planta: copia, imagem, linhasDesenho, outros };
    }

    function restaurar(foto) {
        const planta = Planta.clonar(foto.planta);
        if (planta.fundo && foto.imagem) planta.fundo.imagem = foto.imagem;
        if (planta.desenho && foto.linhasDesenho) planta.desenho.linhas = foto.linhasDesenho;
        (foto.outros || []).forEach(o => {
            const a = (planta.ambientes || []).find(x => x.id === o.id);
            if (!a) return;
            if (a.fundo && o.imagem) a.fundo.imagem = o.imagem;
            if (a.desenho && o.linhas) a.desenho.linhas = o.linhas;
        });
        estado.rascunho = Planta.normalizar(planta);
    }

    function registrarDesfazer() {
        Trava.garantir();   // 0.25: quem muda a planta fica com a trava
        estado.desfazer.push(instantaneo());
        if (estado.desfazer.length > MAX_DESFAZER) estado.desfazer.shift();
        estado.refazer = [];
    }

    function desfazer() {
        if (!estado.desfazer.length) return;
        estado.refazer.push(instantaneo());
        restaurar(estado.desfazer.pop());
        validarSelecao();
        alterado();
    }

    function refazerAcao() {
        if (!estado.refazer.length) return;
        estado.desfazer.push(instantaneo());
        restaurar(estado.refazer.pop());
        validarSelecao();
        alterado();
    }


    /* ========================================================
       OPERACOES SOBRE O RASCUNHO
       ======================================================== */

    const p = () => estado.rascunho;
    // 0.29: ambientes (andares/áreas). A() = onde ficam o desenho, o fundo, o tamanho e o galpão 3D
    // do ambiente aberto (o principal é a própria planta); amb() = o id dele.
    const amb = () => { const pl = p(); return pl && Planta.ambientePorId(pl, estado.ambiente) ? estado.ambiente : Planta.ambientePrincipal(pl || {}); };
    const A = () => Planta.dadosAmbiente(p(), amb());
    const doAmbiente = el => Planta.ambienteDe(p(), el) === amb();
    const marcarAmbiente = el => { if (amb() !== Planta.ambientePrincipal(p())) el.amb = amb(); else delete el.amb; return el; };

    function arredondarGrade(valor) {
        if (!estado.usarGrade) return Planta.arred(valor, 3);
        const g = p().grade || 0.5;
        return Planta.arred(Math.round(valor / g) * g, 3);
    }

    // Ids de pontos e de estações não podem se repetir entre si
    function idLivre(prefixo) {
        return Planta.proximoId([...p().nos, ...(p().estacoes || [])], prefixo);
    }

    function idAcessoLivre(estacaoId) {
        let n = Planta.acessosDaEstacao(p(), estacaoId).length + 1;
        while (Planta.noPorId(p(), `${estacaoId}-${n}`) || Planta.estacaoPorId(p(), `${estacaoId}-${n}`)) n++;
        return `${estacaoId}-${n}`;
    }

    function criarNo(tipo, x, y, estacaoId) {
        const id = tipo === "ESTACAO" && estacaoId ? idAcessoLivre(estacaoId) : idLivre(Planta.prefixoNo(tipo));
        const no = {
            id, tipo, nome: "", x: Planta.arred(x), y: Planta.arred(y), rfid: "",
            orientacaoChegada: tipo === "ESTACAO" || tipo === "BERCO" ? 90 : null, barreira: 0
        };
        if (tipo === "ESTACAO") {
            if (!estacaoId) {
                p().estacoes.push({ id, nome: "" });
                estacaoId = id;
            } else {
                const outro = Planta.acessosDaEstacao(p(), estacaoId)[0];
                if (outro) no.orientacaoChegada = outro.orientacaoChegada;
            }
            no.estacao = estacaoId;
        }
        if (tipo === "ELEVADOR") {
            // 0.29: parada de elevador: o elevador do outro andar (ou um novo), virado para cima
            const pl = p();
            const existente = (pl.elevadores || []).find(e => !Planta.paradasDoElevador(pl, e.id).some(n => Planta.ambienteDe(pl, n) === amb()));
            const id = existente ? existente.id : Planta.proximoId(pl.elevadores || [], "EL").replace(/^EL0/, "EL");
            if (!existente) { pl.elevadores = (pl.elevadores || []).concat([Object.assign({ id, nome: "Elevador " + id.replace(/^EL/, ""), dispositivo: "" }, Planta.ELEVADOR_PADRAO)]); }
            const outra = Planta.paradasDoElevador(pl, id)[0];
            no.elevador = id;
            no.porta = outra ? outra.porta : 90;
            no.rele = 0;
        }
        marcarAmbiente(no);
        p().nos.push(no);
        if (tipo === "ELEVADOR") Planta.sincronizarElevadores(p());
        return no;
    }

    // Estação sem nenhum acesso some junto
    function limparEstacoesVazias() {
        p().estacoes = (p().estacoes || []).filter(e => Planta.acessosDaEstacao(p(), e.id).length > 0);
    }

    function tornarEstacao(no) {
        if (no.estacao && Planta.estacaoPorId(p(), no.estacao)) return;
        const id = Planta.estacaoPorId(p(), no.id) ? idLivre("E") : no.id;
        p().estacoes.push({ id, nome: no.nome || "" });
        no.nome = "";
        no.estacao = id;
    }

    function criarSegmento(a, b) {
        if (a === b) return null;
        const existe = p().segmentos.find(s => Planta.tipoSegmento(s) === "LINHA" && ((s.a === a && s.b === b) || (s.a === b && s.b === a)));
        if (existe) return existe;
        const s = { id: Planta.proximoId(p().segmentos, "S"), tipo: "LINHA", a, b, sentido: "DUPLO", velocidadeMaxima: 0, barreira: 0, tags: [] };
        p().segmentos.push(s);
        return s;
    }

    // Projeta um ponto num segmento: { distancia, x, y, comprimento }
    function projetar(segmento, ponto) {
        const a = Planta.noPorId(p(), segmento.a), b = Planta.noPorId(p(), segmento.b);
        const dx = b.x - a.x, dy = b.y - a.y;
        const L = Math.hypot(dx, dy) || 1;
        let t = ((ponto.x - a.x) * dx + (ponto.y - a.y) * dy) / (L * L);
        t = Math.max(0, Math.min(1, t));
        return { distancia: t * L, x: a.x + dx * t, y: a.y + dy * t, comprimento: L };
    }

    // Insere um no no meio de um segmento (divide em dois)
    function dividirSegmento(segmento, ponto, tipo, estacaoId) {
        if (Planta.tipoSegmento(segmento) !== "LINHA") return null;   // troca lateral e curva não se dividem
        const proj = projetar(segmento, ponto);
        if (proj.distancia < 0.1 || proj.comprimento - proj.distancia < 0.1) return null;
        const no = criarNo(tipo, proj.x, proj.y, estacaoId);
        const tags = segmento.tags || [];
        const novo = {
            id: Planta.proximoId(p().segmentos, "S"), tipo: "LINHA", a: no.id, b: segmento.b, sentido: segmento.sentido,
            velocidadeMaxima: segmento.velocidadeMaxima, barreira: segmento.barreira,
            ...(segmento.guia ? { guia: segmento.guia } : {}), ...(segmento.modulos ? { modulos: segmento.modulos.slice() } : {}), ...(segmento.ramal ? { ramal: true } : {}),
            tags: tags.filter(t => t.distancia > proj.distancia).map(t => ({ rfid: t.rfid, distancia: Planta.arred(t.distancia - proj.distancia) }))
        };
        segmento.tags = tags.filter(t => t.distancia < proj.distancia);
        segmento.b = no.id;
        p().segmentos.push(novo);
        return no;
    }

    async function excluirSelecao() {
        const sel = estado.selecao;
        if (!sel) return;
        if (sel.tipo === "no") {
            const no = Planta.noPorId(p(), sel.id);
            const ultimoAcesso = no?.estacao && Planta.acessosDaEstacao(p(), no.estacao).length === 1 ? no.estacao : null;
            const usos = estado.ganchos.missoesUsandoNo
                ? [...new Set([...estado.ganchos.missoesUsandoNo(sel.id), ...(ultimoAcesso ? estado.ganchos.missoesUsandoNo(ultimoAcesso) : [])])]
                : [];
            if (usos.length && !(await ui.confirmar({
                titulo: `Excluir ${sel.id}?`,
                texto: `${ultimoAcesso ? `É o único acesso da estação ${ultimoAcesso}, que` : "Este ponto"} é destino nas missões: ${usos.join(", ")}.`,
                confirmar: "Excluir mesmo assim", perigo: true
            }))) {
                return;
            }
        }
        registrarDesfazer();
        if (sel.tipo === "no") {
            p().nos = p().nos.filter(n => n.id !== sel.id);
            p().segmentos = p().segmentos.filter(s => s.a !== sel.id && s.b !== sel.id);
            limparEstacoesVazias();
        } else if (sel.tipo === "segmento") {
            if (sel.tag !== undefined && sel.tag !== null) {
                const s = Planta.segmentoPorId(p(), sel.id);
                if (s) s.tags.splice(sel.tag, 1);
                estado.selecao = { tipo: "segmento", id: sel.id };
                alterado();
                return;
            }
            p().segmentos = p().segmentos.filter(s => s.id !== sel.id);
        } else if (sel.tipo === "layout") {
            p().layout = p().layout.filter(o => o.id !== sel.id);
        }
        estado.selecao = null;
        alterado();
    }

    function renomearNo(antigo, novo) {
        novo = String(novo || "").trim();
        if (!novo || novo === antigo) return false;
        if (!/^[A-Za-z0-9_-]+$/.test(novo) || novo.length > Planta.LIMITES.tamanhoId) {
            ui.aviso(`Use até ${Planta.LIMITES.tamanhoId} caracteres: letras, números, _ ou -.`, "aviso");
            return false;
        }
        if (Planta.noPorId(p(), novo) || (Planta.estacaoPorId(p(), novo) && Planta.noPorId(p(), antigo)?.estacao !== novo)) {
            ui.aviso(`Já existe um ponto ou estação ${novo}.`, "aviso");
            return false;
        }
        const no = Planta.noPorId(p(), antigo);
        no.id = novo;
        p().segmentos.forEach(s => {
            if (s.a === antigo) s.a = novo;
            if (s.b === antigo) s.b = novo;
        });
        estado.selecao = { tipo: "no", id: novo };
        if (estado.ganchos.aoRenomearNo) estado.ganchos.aoRenomearNo(antigo, novo);
        return true;
    }

    function renomearEstacao(antigo, novo) {
        novo = String(novo || "").trim();
        if (!novo || novo === antigo) return false;
        if (!/^[A-Za-z0-9_-]+$/.test(novo) || novo.length > Planta.LIMITES.tamanhoId) {
            ui.aviso(`Use até ${Planta.LIMITES.tamanhoId} caracteres: letras, números, _ ou -.`, "aviso");
            return false;
        }
        const ocupado = Planta.estacaoPorId(p(), novo) || (Planta.noPorId(p(), novo) && Planta.noPorId(p(), novo).estacao !== antigo);
        if (ocupado) {
            ui.aviso(`Já existe um ponto ou estação ${novo}.`, "aviso");
            return false;
        }
        const estacao = Planta.estacaoPorId(p(), antigo);
        estacao.id = novo;
        Planta.acessosDaEstacao(p(), antigo).forEach(no => { no.estacao = novo; });
        p().nos.forEach(no => { if (no.estacao === antigo) no.estacao = novo; });
        if (estado.ganchos.aoRenomearNo) estado.ganchos.aoRenomearNo(antigo, novo);
        return true;
    }

    // Escala tudo em torno de um ponto (corrige desenho feito na escala errada)
    function escalarTudo(fator, origem) {
        const e = (v, o) => Planta.arred(o + (v - o) * fator, 3);
        const planta = p();
        // 0.29: só o ambiente aberto (cada andar tem a sua escala)
        const nos = planta.nos.filter(doAmbiente), ids = new Set(nos.map(n => n.id));
        nos.forEach(n => { n.x = e(n.x, origem.x); n.y = e(n.y, origem.y); });
        planta.layout.filter(doAmbiente).forEach(o => {
            o.x = e(o.x, origem.x); o.y = e(o.y, origem.y);
            o.largura = Planta.arred(o.largura * fator); o.profundidade = Planta.arred(o.profundidade * fator);
        });
        planta.segmentos.filter(s => ids.has(s.a)).forEach(s => s.tags.forEach(t => { t.distancia = Planta.arred(t.distancia * fator); }));
        if (A().fundo) {
            A().fundo.x = e(A().fundo.x, origem.x);
            A().fundo.y = e(A().fundo.y, origem.y);
            A().fundo.largura = Planta.arred(A().fundo.largura * fator);
            A().fundo.altura = Planta.arred(A().fundo.altura * fator);
        }
        if (A().desenho) {   // 0.25: o DXF escala junto (antes ficava para trás)
            A().desenho.x = e(A().desenho.x, origem.x);
            A().desenho.y = e(A().desenho.y, origem.y);
            A().desenho.escala = Math.max(1e-4, Math.round(A().desenho.escala * fator * 100000) / 100000);
        }
        A().dimensoes.largura = Math.max(1, Planta.arred(A().dimensoes.largura * fator, 2));
        A().dimensoes.altura = Math.max(1, Planta.arred(A().dimensoes.altura * fator, 2));
    }


    /* ========================================================
       ATUALIZACAO DA TELA
       ======================================================== */

    // Modelos da frota (0.16): a validação confere se cada um chega nas estações dele
    // 0.37: a largura do Atta mais largo da frota (ficha do modelo, em mm); sem ficha, 0,60 m
    function blocoFolga(planta) {
        const lista = Planta.folgasLaterais(planta, { larguraAtta: larguraFrota() });
        const folga = planta.folgaLateral ?? 0.2;
        return `<div class="editor-bloco folga-bloco ${lista.length ? "pendente" : "ok"}">
            <span class="editor-subtitulo">Folga lateral</span>
            <div class="editor-linha">${campoNumero("Folga de cada lado", "plantaFolga", Math.round(folga * 100), 1, "cm", 'min="0" max="100" title="Espaço livre entre a lateral do Atta e o objeto mais perto"')}
                <p class="editor-texto suave" style="align-self:end">Atta de ${Math.round((larguraFrota() || 0.6) * 100)} cm${larguraFrota() ? " (o mais largo da frota)" : " (padrão; cadastre a largura no modelo)"}</p></div>
            <p class="editor-texto ${lista.length ? "texto-alerta" : "suave"}">${lista.length ? `<b>${lista.length} trecho${lista.length > 1 ? "s" : ""}</b> passa${lista.length > 1 ? "m" : ""} perto demais de um objeto (o Atta raspa).` : "Nenhuma fita passa perto demais de um objeto."}</p>
            ${lista.length ? `<div class="editor-acoes"><button class="btn btn-mini btn-primario" data-acao="proximaFolga">Ver o próximo</button></div>` : ""}
        </div>`;
    }
    function larguraFrota() {
        if (typeof Modelos === "undefined" || !Modelos.porId || typeof agvs === "undefined") return null;
        const l = [...new Set(Object.values(agvs).map(a => a.modelo).filter(Boolean))].map(id => Modelos.porId(id))
            .map(m => Number(String(m?.ficha?.largura_carregado_mm ?? m?.ficha?.largura_mm ?? "").replace(",", "."))).filter(v => v > 200 && v < 3000);
        return l.length ? Math.max(...l) / 1000 : null;
    }
    function perfisDaFrota() {
        if (typeof Modelos === "undefined" || !Modelos.perfil || typeof agvs === "undefined") return [];
        const ids = [...new Set(Object.values(agvs).map(a => a.modelo).filter(Boolean))];
        return ids.map(id => Modelos.porId(id)).filter(Boolean).map(m => ({ nome: m.nome, perfil: Modelos.perfil(m) }));
    }

    function validarSelecao() {
        const sel = estado.selecao;
        if (!sel) return;
        const existe =
            (sel.tipo === "no" && Planta.noPorId(p(), sel.id)) ||
            (sel.tipo === "segmento" && Planta.segmentoPorId(p(), sel.id)) ||
            (sel.tipo === "layout" && p().layout.find(o => o.id === sel.id)) ||
            (sel.tipo === "mancha" && calcularCobertura() && manchaPorChave(sel.id));
        if (!existe) estado.selecao = null;
        if (estado.novoAcessoDe && !Planta.estacaoPorId(p(), estado.novoAcessoDe)) estado.novoAcessoDe = null;
    }

    function alterado() {
        agendarSalvar();
        desenharMapa();
        renderizarPropriedades();
        atualizarStatus();
        clearTimeout(estado.timerValidar);
        estado.timerValidar = setTimeout(() => {
            estado.validacao = Planta.validar(p(), { perfis: perfisDaFrota(), larguraAtta: larguraFrota() });
            renderizarValidacao();
            desenharMapa();
        }, 200);
    }

    /* ---------------- 0.30: cobertura 3D do desenho ---------------- */
    function vistaAtual() { return Planta.multiAmbiente(p()) ? Planta.vistaAmbiente(p(), amb()) : p(); }
    function assinaturaCobertura(v) {
        const d = v.desenho;
        if (!d) return "";
        let soma = 0;
        v.layout.forEach(o => { soma += o.x * 1.3 + o.y * 1.7 + o.largura * 2.1 + o.profundidade * 2.9 + (o.rotacao || 0) * 0.01 + o.tipo.length; });
        return [amb(), d.nome, d.linhas.length, d.x, d.y, d.rotacao, d.escala, d.camadas.map(c => c.uso[0] + (c.visivel ? 1 : 0) + (c.semObjeto === true ? "s" : c.semObjeto === false ? "n" : "")).join(""),
            (d.ignorar || []).length, v.layout.length, soma.toFixed(3)].join("|");
    }
    function calcularCobertura() {
        const c = estado.cobertura;
        if (!c.ativa || typeof Cobertura === "undefined" || !A().desenho) {
            c.res = null; c.assinatura = "";
            estado.diferencas = [];
            if (estado.mapa) estado.mapa.cobertura = null;
            return null;
        }
        const v = vistaAtual();
        const ass = assinaturaCobertura(v);
        if (ass !== c.assinatura || !c.res) {
            c.res = Cobertura.calcular(v);
            c.assinatura = ass;
        }
        if (estado.mapa) estado.mapa.cobertura = { pendentes: c.res.pendentes };
        estado.diferencas = diferencasAtuais();
        return c.res;
    }
    const manchaPorChave = chave => (estado.cobertura.res?.manchas || []).find(m => m.chave === chave) || null;

    function desenharMapa() {
        const mapa = estado.mapa;
        if (!mapa) return;
        calcularCobertura();
        mapa.planta = p();
        mapa.selecao = estado.selecao;
        mapa.destaques = new Set(estado.validacao.erros.map(e => e.alvo));
        mapa.desenhar();
    }

    function semPublicar() {
        const limpa = planta => JSON.stringify(Object.assign({}, planta, { revisao: 0 }));
        return limpa(estado.rascunho) !== limpa(estado.publicada);
    }

    function atualizarStatus() {
        const status = document.getElementById("editorStatus");
        if (!status) return;
        const rev = estado.publicada.revisao || 0;
        if (estado.estudo) {
            status.textContent = semPublicar() ? "Planta do estudo · salvando no estudo" : "Planta do estudo";
            status.className = "editor-status pendente";
        } else if (semPublicar()) {
            status.textContent = rev ? `Alterações não publicadas · em uso: rev ${rev}` : "Rascunho ainda não publicado";
            status.className = "editor-status pendente";
        } else {
            status.textContent = rev ? `Publicada · rev ${rev}` : "Planta vazia";
            status.className = "editor-status ok";
        }
        const btnDesfazer = document.getElementById("editorDesfazer");
        const btnRefazer = document.getElementById("editorRefazer");
        if (btnDesfazer) btnDesfazer.disabled = !estado.desfazer.length;
        if (btnRefazer) btnRefazer.disabled = !estado.refazer.length;
    }

    function selecionarFerramenta(nome) {
        estado.ferramenta = nome;
        estado.inicioSegmento = null;
        estado.inicioLateral = null;
        if (nome !== "ESTACAO") estado.novoAcessoDe = null;
        estado.escala = [];
        estado.medida = [];
        estado.comprimento = "";
        document.querySelectorAll("[data-ferramenta]").forEach(b => {
            b.classList.toggle("ativo", b.dataset.ferramenta === nome);
        });
        const dica = document.getElementById("editorDica");
        if (dica) dica.textContent = estado.novoAcessoDe && nome === "ESTACAO"
            ? `Clique onde fica o outro acesso da estação ${estado.novoAcessoDe} (outro lado da máquina, outra faixa…).`
            : FERRAMENTAS[nome]?.dica || "";
        const container = document.getElementById("editorMapa");
        if (container) container.dataset.ferramenta = nome;
        estado.escalaResultado = null;
        desenharMapa();
        renderizarPropriedades();
        // 0.32: a escala é guiada por uma faixa em cima do mapa (antes as instruções
        // ficavam só no painel da direita, muitas vezes fora da tela)
        if (nome === "ESCALA") {
            // o topo da página é fixo: rola até o mapa ficar logo abaixo dele
            const card = document.querySelector(".editor-mapa-card");
            const topo = document.querySelector("header.topo");
            if (card) {
                const alvo = card.getBoundingClientRect().top - (topo ? Math.max(0, topo.getBoundingClientRect().bottom) : 0) - 8;
                if (Math.abs(alvo) > 4) window.scrollBy(0, alvo);
            }
            atualizarFaixaEscala();
        }
    }

    /* 0.32: faixa da escala, em cima do mapa. Passo 1 e 2 = os cliques; passo 3 =
       a medida do local; depois, o resultado (bateu / corrigir). "Voltar" sempre. */
    function faixaEscalaHtml() {
        const [a, b] = estado.escala;
        const lado = `<button type="button" class="btn btn-mini faixa-lado" data-acao="faixaLado" title="A faixa está em cima do ponto que você quer? Mude de lado">${estado.faixaEmCima ? "▼ Levar para baixo" : "▲ Levar para cima"}</button>`;
        const voltar = `<button type="button" class="btn btn-mini" data-acao="voltarPlanta" title="Sai sem mudar nada (Esc)">Voltar</button>${lado}`;
        const de = pt => pt && pt.de ? ` <small>(${esc(pt.de)})</small>` : "";
        if (!a) return `<b>Conferir a escala · 1 de 3</b>
            <p>Clique no <b>começo</b> de uma medida que você conhece no local: o comprimento de uma parede do galpão, o vão entre dois pilares. Quanto maior, melhor. O clique pega os cantos do desenho.</p>
            <div class="faixa-acoes">${voltar}</div>`;
        if (!b) return `<b>Conferir a escala · 2 de 3</b>
            <p>Agora clique no <b>fim</b> da medida.${de(a)}</p>
            <div class="faixa-acoes"><button type="button" class="btn btn-mini" data-acao="escalaRecomecar">Recomeçar</button>${voltar}</div>`;
        const medido = Math.hypot(b.x - a.x, b.y - a.y);
        const r = estado.escalaResultado;
        if (r) {
            const pct = (r.dif * 100).toFixed(1).replace(".", ",");
            return `<b>A planta está ${r.dif > 0 ? "maior" : "menor"} que o real (${r.dif > 0 ? "+" : ""}${pct} %)</b>
                <p>No desenho: <b class="mono">${Planta.arred(medido, 2)} m</b> · no local: <b class="mono">${Planta.arred(r.real, 2)} m</b>. Corrigir muda o tamanho de tudo neste andar (desenho, pontos, linhas, tags, objetos) para bater com o local.</p>
                <div class="faixa-acoes"><button type="button" class="btn btn-mini btn-primario" data-acao="escalaCorrigir">Corrigir para ${Planta.arred(r.real, 2)} m</button>
                    <button type="button" class="btn btn-mini" data-acao="escalaRecomecar" title="Medir de novo, em outro lugar">Medi errado, recomeçar</button>${voltar}</div>`;
        }
        return `<b>Conferir a escala · 3 de 3</b>
            <p>No desenho essa medida dá <b class="mono">${Planta.arred(medido, 2)} m</b>${de(b)}. Quanto ela tem no local (trena, laser, projeto)?</p>
            <div class="faixa-linha"><input type="number" id="editorEscalaReal" min="0.01" step="0.01" value="${Planta.arred(medido, 2)}" aria-label="Medida no local"><em>m</em>
                <button type="button" class="btn btn-mini btn-primario" data-acao="escalaConferir">Conferir</button></div>
            <div class="faixa-acoes"><button type="button" class="btn btn-mini" data-acao="escalaRecomecar">Recomeçar</button>${voltar}</div>
            <p class="suave">Não sabe a medida agora? Volte: a escala fica "não confirmada" e nada quebra; dá para conferir depois.</p>`;
    }

    function atualizarFaixaEscala() {
        const card = document.querySelector(".editor-mapa-card");
        if (!card) return;
        let faixa = card.querySelector(".editor-faixa");
        const ativa = estado.ferramenta === "ESCALA" && !somenteLeitura();
        if (!ativa) { if (faixa) faixa.remove(); return; }
        if (!faixa) {
            faixa = document.createElement("div");
            faixa.className = "editor-faixa";
            faixa.setAttribute("role", "dialog");
            faixa.setAttribute("aria-label", "Conferir a escala");
            faixa.addEventListener("pointerdown", e => e.stopPropagation());
            faixa.addEventListener("click", aoClicarPainel);
            faixa.addEventListener("keydown", e => {
                if (e.key === "Escape") { e.preventDefault(); voltarParaPlanta(); return; }
                if (e.key === "Enter" && e.target.id === "editorEscalaReal") { e.preventDefault(); faixa.querySelector('[data-acao="escalaConferir"]')?.click(); }
            });
            card.appendChild(faixa);
        }
        const chave = JSON.stringify([estado.escala, estado.escalaResultado, estado.faixaEmCima]);
        if (faixa.dataset.chave !== chave) {
            faixa.dataset.chave = chave;
            faixa.innerHTML = faixaEscalaHtml();
        }
        // em baixo do mapa (o padrão) ou em cima; nunca sobre o rodapé
        const mapa = document.getElementById("editorMapa");
        faixa.style.top = estado.faixaEmCima || !mapa ? "" : Math.max(12, mapa.offsetTop + mapa.offsetHeight - faixa.offsetHeight - 12) + "px";
    }

    function voltarParaPlanta() {
        estado.selecao = null;
        estado.escala = [];
        estado.medida = [];
        estado.escalaResultado = null;
        estado.inicioSegmento = null;
        estado.inicioLateral = null;
        estado.novoAcessoDe = null;
        if (estado.ferramenta === "ESCALA" || estado.ferramenta === "MEDIR") selecionarFerramenta("SELECIONAR");
        else { desenharMapa(); renderizarPropriedades(); }
    }


    /* ========================================================
       PAINEL DE PROPRIEDADES
       ======================================================== */

    const esc = valor => String(valor ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    // Biblioteca agrupada (0.16) para o seletor de objeto
    function opcoesBiblioteca(atual) {
        return (Planta.GRUPOS_LAYOUT || [["", ""]]).map(([g, titulo]) => {
            const itens = Object.entries(Planta.TIPOS_LAYOUT).filter(([, v]) => (v.grupo || "") === g);
            if (!itens.length) return "";
            return `<optgroup label="${esc(titulo)}">${itens.map(([k, v]) => `<option value="${k}" ${k === atual ? "selected" : ""}>${esc(v.nome)}</option>`).join("")}</optgroup>`;
        }).join("");
    }
    /* 0.33: parede que é faixa pintada no chão (e o contrário) */
    const ESP_DEM = 0.12;
    const paredesFinas = (planta, esp = ESP_DEM) => planta.layout.filter(o => o.tipo === "PAREDE" && doAmbiente(o) && Number(o.profundidade) <= esp + 0.005);
    // a volta inteira (peças do mesmo tipo, deste andar, encostadas pela ponta)
    function aVolta(planta, o) {
        if (typeof Cobertura === "undefined" || !Cobertura.ligadas) return [o];
        const lista = planta.layout.filter(x => x.tipo === o.tipo && doAmbiente(x));
        return Cobertura.ligadas(lista, lista.indexOf(o)).map(k => lista[k]);
    }
    function blocoParedeDemarcacao(planta, o) {
        if (o.tipo === "PAREDE") {
            const finas = paredesFinas(planta).length;
            const volta = aVolta(planta, o).length;
            return `<div class="editor-bloco"><span class="editor-subtitulo">É uma faixa pintada no chão?</span>
                <p class="editor-texto suave">Limite de posto de trabalho ou de área não é parede: a demarcação de piso não é obstáculo (as linhas passam por cima).</p>
                <div class="editor-acoes"><button class="btn btn-mini" data-acao="virarDemarcacao">É demarcação de piso</button>
                ${volta > 1 ? `<button class="btn btn-mini" data-acao="voltaViraDemarcacao" title="Esta e as paredes encostadas nela (o contorno inteiro)">A volta toda (${volta} peças)</button>` : ""}
                ${finas > 1 ? `<button class="btn btn-mini" data-acao="finasViramDemarcacao" title="Todas as paredes deste andar com até ${ESP_DEM * 100} cm de espessura">As ${finas} paredes finas (até ${ESP_DEM * 100} cm) são demarcação</button>` : ""}</div></div>`;
        }
        if (o.tipo === "DEMARCACAO") {
            const volta = aVolta(planta, o).length;
            return `<div class="editor-acoes"><button class="btn btn-mini" data-acao="virarParede" title="Era parede mesmo (divisória fina): vira obstáculo">É parede (obstáculo)</button>
                ${volta > 1 ? `<button class="btn btn-mini" data-acao="voltaViraParede" title="Esta e as demarcações encostadas nela (o contorno inteiro)">A volta toda é parede (${volta} peças)</button>` : ""}</div>
                ${blocoAcharAreas(planta)}`;
        }
        return "";
    }
    // 0.37: as áreas de trabalho fechadas pelas demarcações (nome pelo texto do desenho)
    function blocoAcharAreas(planta) {
        const n = planta.layout.filter(o => o.tipo === "DEMARCACAO" && doAmbiente(o)).length;
        if (n < 3) return "";
        return `<div class="editor-bloco"><span class="editor-subtitulo">Áreas de trabalho</span>
            <p class="editor-texto suave">Cada espaço fechado pelas demarcações vira uma área com nome grande (Prensa 1, Extrusão 2...), lido de longe no mapa e no 3D. O nome vem do texto escrito no desenho, quando tem.</p>
            <div class="editor-acoes"><button class="btn btn-mini btn-primario" data-acao="acharAreas">Achar as áreas pelas demarcações</button></div></div>`;
    }
    function acharAreas() {
        const planta = p();
        const lista = Planta.acharAreasPorDemarcacao(planta, amb());
        if (!lista.length) { ui.aviso("Nenhum espaço fechado pelas demarcações deste andar (ou todos já têm área). Desenhe a área à mão: biblioteca › Postos e logística › Área de trabalho.", "info"); return; }
        const d = A().desenho;
        const nomeDoDesenho = q => {
            if (!d || typeof InterpretarPlanta === "undefined" || typeof Dxf === "undefined" || !Dxf.daPlanta) return "";
            const c = Dxf.daPlanta(d, q.x, q.y), e = d.escala || 1;
            return InterpretarPlanta.textoEm(d, c.x, c.y, q.largura / e, q.profundidade / e, (q.rotacao || 0) - (d.rotacao || 0), 0) || "";
        };
        const nomes = lista.map(nomeDoDesenho);
        const comNome = nomes.filter(Boolean).length;
        ui.confirmar({ titulo: `${lista.length} área${lista.length > 1 ? "s" : ""} fechada${lista.length > 1 ? "s" : ""} pelas demarcações`,
            texto: `${comNome ? `${comNome} com o nome escrito no desenho (${nomes.filter(Boolean).slice(0, 4).join(", ")}${comNome > 4 ? "…" : ""}); ` : ""}${lista.length - comNome ? `${lista.length - comNome} como "Área N" (troque o nome no painel de cada uma). ` : ""}Elas aparecem em azul claro com o nome grande. Ctrl+Z desfaz.`,
            confirmar: `Criar ${lista.length} área${lista.length > 1 ? "s" : ""}` }).then(ok => {
            if (!ok) return;
            registrarDesfazer();
            let k = planta.layout.filter(o => o.tipo === "AREA_TRABALHO").length;
            const criadas = lista.map((q, i) => {
                const o = { id: Planta.proximoId(planta.layout, "L"), tipo: "AREA_TRABALHO", nome: (nomes[i] || `Área ${++k}`).slice(0, 40), x: q.x, y: q.y, largura: q.largura, profundidade: q.profundidade, rotacao: q.rotacao || 0 };
                marcarAmbiente(o);
                planta.layout.push(o);
                return o;
            });
            alterado();
            estado.selecao = { tipo: "layout", id: criadas[0].id };
            desenharMapa(); renderizarPropriedades();
            ui.aviso(`${criadas.length} área${criadas.length > 1 ? "s" : ""} de trabalho criada${criadas.length > 1 ? "s" : ""}. Clique em cada uma para dar o nome.`, "sucesso");
        });
    }

    function trocarParedeDemarcacao(lista, paraDem) {
        if (!lista.length) return;
        registrarDesfazer();
        lista.forEach(o => {
            o.tipo = paraDem ? "DEMARCACAO" : "PAREDE";
            if (o.origemGeo === "parede" || o.origemGeo === "demarcacao") o.origemGeo = paraDem ? "demarcacao" : "parede";
            delete o.altura;
        });
        alterado();
        ui.aviso(paraDem ? `${lista.length === 1 ? "Virou demarcação de piso" : `${lista.length} paredes viraram demarcação de piso`}: não é mais obstáculo.` : "Virou parede (obstáculo).", "sucesso");
    }

    function textoRegraObjeto(o) {
        const tipo = Planta.TIPOS_LAYOUT[o.tipo] || {};
        if (tipo.regra === "FAIXA") return `${o.tipo === "FAIXA_PEDESTRE" ? "Faixa de pedestre" : "Cruzamento com empilhadeira"}: o Atta para ${Planta.FAIXA.pausaS} s antes, atravessa devagar com o LED piscando e nunca para em cima (nenhum ponto pode ficar aqui).`;
        if (tipo.regra === "LIVRE") return "Área livre obrigatória (frente de quadro elétrico, hidrante, saída de emergência): nenhum ponto de parada pode ficar aqui.";
        if (tipo.regra === "PORTA") return "Porta automática: ligada a um Eciton I/O, o Atta pede para abrir, espera o sensor confirmar e só então passa. Nenhum ponto pode ficar embaixo dela.";
        if (o.tipo === "ZONA_PROIBIDA") return o.horario ? "Nenhuma linha passa por aqui no horário abaixo: os Atta desviam ou esperam." : "Nenhuma linha pode passar por aqui.";
        if (o.tipo === "AREA_TRABALHO") return "Área de trabalho: o nome aparece grande no mapa e no chão do 3D, para achar de longe (Prensa 1, Extrusão 2...). Não é obstáculo. Postos e pontos sem nome próprio que ficam dentro dela passam a se chamar pelo nome da área (\"Prensa 1 (E04)\").";
        if (o.tipo === "DEMARCACAO") return "Faixa pintada no chão (limite de posto de trabalho, de área). Não é obstáculo: as linhas passam por cima e o Atta não a enxerga; aparece em amarelo no 2D e no 3D.";
        if (o.tipo === "ZONA_LENTA") return "Linhas que cruzam a zona ficam limitadas a esta velocidade. Use para corredor com pessoas (0,8 m/s é o padrão dos Atta de produção). Cada Atta respeita também o teto da placa dele (o protótipo anda a até 0,10 m/s).";
        if (tipo.solido) return "Objeto sólido: as linhas não podem atravessá-lo e o AGV virtual o enxerga nos sensores de distância.";
        return "Referência visual.";
    }

    /* ---------- Eciton I/O (0.19) ---------- */
    const opcoesRele = (vazio = "— nenhum —") => [["0", vazio]].concat([1, 2, 3, 4].map(n => [String(n), `Relé ${n}`]));
    const opcoesEntrada = (vazio = "— nenhuma —") => [["0", vazio]].concat([1, 2, 3, 4].map(n => [String(n), `Entrada ${n}`]));

    // Módulos da planta (no painel da planta)
    function blocoDispositivos(planta) {
        const lista = planta.dispositivos || [];
        return `
            <div class="editor-bloco" data-config>
                <span class="editor-subtitulo">Eciton I/O (portas, semáforos e alarme)</span>
                <p class="editor-texto suave">Cada módulo é um controlador na parede, com 4 relés e 4 entradas, no mesmo broker dos Atta. Ligue portas automáticas, faixas e cruzamentos a ele (selecione o objeto). O estado ao vivo fica em Dispositivos.</p>
                ${lista.map(d => {
                    const ligados = Planta.objetosIo(planta, d.id);
                    return `<div class="editor-dispositivo">
                        <div class="editor-linha">
                            <label class="editor-campo"><span>${esc(d.id)}</span><input data-campo="dispNome" data-id="${esc(d.id)}" value="${esc(d.nome || "")}" placeholder="Ex.: Portas do almoxarifado"></label>
                            <div class="editor-acoes compacto"><button class="btn btn-mini btn-perigo" data-acao="removerDispositivo" data-id="${esc(d.id)}" aria-label="Remover ${esc(d.id)}">✕</button></div>
                        </div>
                        <div class="editor-linha">
                            ${campoSelect("Alarme de incêndio", "dispAlarme", d.alarme?.entrada || 0, opcoesEntrada("— sem alarme —")).replace('data-campo="dispAlarme"', `data-campo="dispAlarme" data-id="${esc(d.id)}"`)}
                            ${d.alarme ? campoSelect("Contato", "dispAlarmeNf", d.alarme.nf ? "nf" : "na", [["nf", "NF (fio rompido = alarme)"], ["na", "NA"]]).replace('data-campo="dispAlarmeNf"', `data-campo="dispAlarmeNf" data-id="${esc(d.id)}"`) : ""}
                        </div>
                        <small class="suave">${ligados.length ? ligados.map(o => esc(o.nome || Planta.TIPOS_LAYOUT[o.tipo].nome) + " (" + esc(o.id) + ")").join(", ") : "Nada ligado ainda."}${d.alarme ? " · alarme na entrada " + d.alarme.entrada : ""}</small>
                        ${blocoCanais(d)}
                    </div>`;
                }).join("")}
                <button class="btn btn-mini" data-acao="novoDispositivo">+ Módulo Eciton I/O</button>
            </div>`;
    }

    // 0.38: canais para as missões: sinal (entrada → "Esperar sinal") e saída (relé → "Acionar saída")
    function blocoCanais(d) {
        const sel = (campo, i, valor, opcoes) => `<select data-campo="${campo}" data-id="${esc(d.id)}" data-i="${i}" aria-label="${campo}">${opcoes.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(valor) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
        const linhaSinal = (x, i) => `<div class="editor-canal">
                <span class="editor-canal-tipo sinal" title="Sinal: zona ${esc(Planta.zonaSinal(x.id))}">sinal</span>
                <b class="mono">${esc(x.id)}</b>
                <input data-campo="sinalNome" data-id="${esc(d.id)}" data-i="${i}" value="${esc(x.nome || "")}" placeholder="Ex.: Botão do posto 14" aria-label="Nome do sinal ${esc(x.id)}">
                ${sel("sinalEntrada", i, x.entrada || 0, opcoesEntrada("— entrada —"))}
                <label class="editor-canal-nf"><input type="checkbox" data-campo="sinalNf" data-id="${esc(d.id)}" data-i="${i}" ${x.nf ? "checked" : ""}> NF</label>
                <button class="btn btn-mini btn-perigo" data-acao="removerCanal" data-tipo="sinais" data-id="${esc(d.id)}" data-i="${i}" aria-label="Remover ${esc(x.id)}">✕</button>
            </div>`;
        const linhaSaida = (x, i) => `<div class="editor-canal">
                <span class="editor-canal-tipo saida" title="Saída: zona ${esc(Planta.zonaSaida(x.id))}">saída</span>
                <b class="mono">${esc(x.id)}</b>
                <input data-campo="saidaNome" data-id="${esc(d.id)}" data-i="${i}" value="${esc(x.nome || "")}" placeholder="Ex.: Batente do supermercado" aria-label="Nome da saída ${esc(x.id)}">
                ${sel("saidaRele", i, x.rele || 0, opcoesRele("— relé —"))}
                <label class="editor-canal-nf">pulso <input type="number" min="0.1" max="30" step="0.1" data-campo="saidaPulso" data-id="${esc(d.id)}" data-i="${i}" value="${(x.pulso || 1000) / 1000}" aria-label="Pulso em segundos"> s</label>
                <button class="btn btn-mini btn-perigo" data-acao="removerCanal" data-tipo="saidas" data-id="${esc(d.id)}" data-i="${i}" aria-label="Remover ${esc(x.id)}">✕</button>
            </div>`;
        return `<div class="editor-canais">
            <span class="editor-subtitulo-mini">Para as missões</span>
            ${(d.sinais || []).map(linhaSinal).join("")}${(d.saidas || []).map(linhaSaida).join("")}
            ${!(d.sinais || []).length && !(d.saidas || []).length ? `<small class="suave">Sinal: um botão no posto ou "máquina pronta", para a etapa Esperar sinal. Saída: um relé (batente, luz, sirene), para a etapa Acionar saída.</small>` : ""}
            <div class="editor-acoes compacto">
                ${(d.sinais || []).length < 4 ? `<button class="btn btn-mini" data-acao="novoCanal" data-tipo="sinais" data-id="${esc(d.id)}">+ Sinal</button>` : ""}
                ${(d.saidas || []).length < 4 ? `<button class="btn btn-mini" data-acao="novoCanal" data-tipo="saidas" data-id="${esc(d.id)}">+ Saída</button>` : ""}
            </div>
        </div>`;
    }

    // Porta automática / faixa / cruzamento: ligação com o módulo
    function blocoIoObjeto(planta, o) {
        const regra = Planta.TIPOS_LAYOUT[o.tipo]?.regra;
        if (regra !== "PORTA" && regra !== "FAIXA") return "";
        const disp = planta.dispositivos || [];
        const io = o.io || {};
        const seletor = campoSelect("Módulo", "ioDispositivo", io.dispositivo || "", [["", regra === "PORTA" ? "— escolha —" : "— sem semáforo —"]].concat(disp.map(d => [d.id, d.nome ? `${d.id} · ${d.nome}` : d.id])));
        if (!disp.length) {
            return `<div class="editor-bloco" data-config><span class="editor-subtitulo">${regra === "PORTA" ? "Eciton I/O" : "Semáforo e botão (Eciton I/O)"}</span>
                <p class="editor-texto suave">${regra === "PORTA" ? "A porta precisa de um módulo Eciton I/O para abrir para o Atta." : "Opcional: um semáforo para a empilhadeira ou o pedestre, e um botão que segura os Atta."} Crie o módulo no painel da planta (clique num lugar vazio do mapa).</p>
                <button class="btn btn-mini" data-acao="novoDispositivo">+ Módulo Eciton I/O</button></div>`;
        }
        if (regra === "PORTA") {
            return `<div class="editor-bloco"><span class="editor-subtitulo">Eciton I/O</span>
                ${seletor}
                ${o.io ? `
                    <div class="editor-linha">
                        ${campoSelect("Relé que abre", "ioRele", io.rele || 0, opcoesRele("— escolha —"))}
                        ${campoSelect("Sensor “aberta”", "ioAberta", io.aberta || 0, opcoesEntrada("— escolha —"))}
                    </div>
                    <div class="editor-linha">
                        ${campoSelect("Sensor “fechada”", "ioFechada", io.fechada || 0, opcoesEntrada("— sem sensor —"))}
                        ${campoNumero("Fecha depois de", "ioFechar", io.fechar, 1, "s", 'min="1" max="120"')}
                    </div>
                    ${campoNumero("Tempo máximo para abrir", "ioAbrirMax", io.abrirMax, 1, "s", 'min="2" max="120"')}
                    <p class="editor-texto suave">Ligue o relé na entrada da porta que a <b>mantém aberta</b> enquanto o contato está fechado (a mesma do radar ou do botão). O sensor “aberta” (fim de curso) é obrigatório: o Atta só passa com a porta confirmada aberta. Sem o “fechada”, vale o “aberta” desligado.</p>` : ""}
                <div class="editor-acoes"><button class="btn btn-mini" data-acao="criarPontosPorta">Criar pontos dos dois lados</button></div>
                <small class="suave">Divide a fita a ${Planta.IO.pontoPorta.toString().replace(".", ",")} m de cada lado da porta: ela abre só quando o Atta chega perto.</small>
            </div>`;
        }
        return `<div class="editor-bloco"><span class="editor-subtitulo">Semáforo e botão (Eciton I/O)</span>
            ${seletor}
            ${o.io ? `
                <div class="editor-linha">
                    ${campoSelect("Relé vermelho", "ioVermelho", io.vermelho || 0, opcoesRele())}
                    ${campoSelect("Relé verde", "ioVerde", io.verde || 0, opcoesRele())}
                </div>
                <div class="editor-linha">
                    ${campoSelect("Botão", "ioBotao", io.botao || 0, opcoesEntrada("— sem botão —"))}
                    ${campoNumero("Segura os Atta por", "ioSegurar", io.segurar, 1, "s", 'min="3" max="600"')}
                </div>
                <p class="editor-texto suave">Vermelho para a empilhadeira ou o pedestre enquanto um Atta reserva ou passa. O botão faz os Atta esperarem (o módulo ocupa o cruzamento) pelo tempo escolhido depois de soltar.</p>` : ""}
        </div>`;
    }

    // Zona lenta / proibida só num horário
    function blocoHorario(o) {
        if (!Planta.TEM_HORARIO.includes(o.tipo)) return "";
        const h = o.horario;
        const NOMES = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
        return `<div class="editor-bloco" data-config><span class="editor-subtitulo">Quando vale</span>
            <label class="config-chave"><input type="checkbox" data-campo="horarioLigado" ${h ? "checked" : ""}><span>Só num horário (ex.: troca de turno)</span></label>
            ${h ? `<div class="editor-linha">
                    <label class="editor-campo"><span>Das</span><input type="time" data-campo="horarioDe" value="${esc(h.de)}"></label>
                    <label class="editor-campo"><span>Às</span><input type="time" data-campo="horarioAte" value="${esc(h.ate)}"></label>
                </div>
                <div class="editor-dias">${NOMES.map((n, i) => `<label class="config-chave"><input type="checkbox" data-campo="horarioDia" data-dia="${i}" ${h.dias.includes(i) ? "checked" : ""}><span>${n}</span></label>`).join("")}</div>
                <small class="suave">Vale ${esc(Planta.descreverHorario(h))} (hora deste computador). A regra entra nas missões que saírem nesse horário.</small>` : `<small class="suave">Vale sempre.</small>`}
        </div>`;
    }

    // A estação: o que ela é, quem atende e os acessos (0.18.1: sem formulário dentro de formulário)
    function blocoEstacao(planta, no, estacao, acessos, maquinas, unico) {
        const carga = Planta.CARGAS[estacao.carga] ? estacao.carga : "";
        const modulo = carga ? Planta.CARGAS[carga].modulo : null;
        const catalogo = typeof Modelos !== "undefined" ? Modelos.lista() : [];
        const servem = catalogo.filter(m => !modulo || m.modulo === modulo);
        const marcados = (estacao.modelos || []).filter(id => servem.some(m => m.id === id));
        const nomes = ids => ids.map(id => catalogo.find(m => m.id === id)?.nome || id).join(", ");
        let quem;
        if (!servem.length) quem = `<p class="editor-aviso">Não há nenhum Atta ${esc(modulo)} no catálogo da empresa: ninguém vai atender esta estação. Troque o tipo de carga ou cadastre o modelo em Modelos.</p>`;
        else if (marcados.length) quem = `<p class="editor-resumo">Vêm para cá: <b>${esc(nomes(marcados))}</b>.</p>`;
        else quem = `<p class="editor-resumo">Vêm para cá: <b>${modulo ? (servem.length === 1 ? esc(servem[0].nome) : `qualquer Atta ${esc(modulo)}`) : "qualquer Atta"}</b>.</p>`;
        const escolha = servem.length > 1 ? `
            <div class="editor-campo"><span>Só estes modelos <em class="suave">(opcional)</em></span>
                <div class="editor-modelos">${servem.map(m => `<label class="config-chave"><input type="checkbox" data-campo="estacaoModelo" data-modelo="${esc(m.id)}" ${marcados.includes(m.id) ? "checked" : ""}><span>${esc(m.nome)}</span></label>`).join("")}</div>
            </div>` : "";
        return `
            <span class="editor-subtitulo editor-secao-titulo">Estação</span>
            ${unico ? "" : campo("ID da estação (o destino das missões)", "estacaoId", estacao.id, `maxlength="${Planta.LIMITES.tamanhoId}"`)}
            ${campo("Nome", "estacaoNome", estacao.nome, 'placeholder="Ex.: Prensa 1"')}
            ${typeof Fluxos !== "undefined" ? (() => {
                const f = Fluxos.funcaoDe(estacao);
                return campoSelect("Função", "estacaoFuncao", f, Object.entries(Fluxos.FUNCOES).map(([k, v]) => [k, v.nome]))
                    + `<small class="suave">${esc(Fluxos.FUNCOES[f].texto)}</small>`;
            })() : ""}
            ${maquinas.length ? (() => {
                const dist = o => Math.max(0, Math.hypot(o.x - no.x, o.y - no.y) - Math.min(o.largura, o.profundidade) / 2);
                const ordem = maquinas.slice().sort((a, b) => dist(a) - dist(b));
                const nomeDe = o => o.nome || Planta.TIPOS_LAYOUT[o.tipo]?.nome || o.id;
                const perto = ordem[0] && dist(ordem[0]) <= 4 ? ordem[0] : null;
                return campoSelect("Máquina atendida", "estacaoMaquina", estacao.maquina || "", [["", "— nenhuma —"]].concat(ordem.map(o => [o.id, `${nomeDe(o)} · a ${String(Math.round(dist(o) * 10) / 10).replace(".", ",")} m`])))
                    + (!estacao.maquina && perto ? `<div class="editor-sugestao">Mais perto: <b>${esc(nomeDe(perto))}</b> <button class="btn btn-mini" data-acao="usarMaquina" data-id="${esc(perto.id)}">Usar</button></div>` : "")
                    + `<small class="suave">Só para identificar: liga a estação à máquina do desenho (e dá o nome à estação, se ela não tiver). Não muda o despacho.</small>`;
            })() : ""}
            <span class="editor-subtitulo editor-secao-titulo">Quem atende</span>
            ${campoSelect("Tipo de carga", "estacaoCarga", carga, [["", "Qualquer carga · qualquer Atta"]].concat(Object.entries(Planta.CARGAS).map(([k, v]) => [k, `${v.nome} · Atta ${v.modulo}`])))}
            ${escolha}
            ${quem}
            <p class="editor-texto suave">${modulo ? `A planta confere se o Atta ${esc(modulo)} consegue chegar e sair daqui${modulo === "T" ? " (o comboio não anda de ré nem gira no ponto)" : ""}. ` : ""}Para dar preferência a um Atta em cada botão, use Postos › quem atende.</p>
            <span class="editor-subtitulo editor-secao-titulo">Acessos</span>
            ${acessos.length > 1 ? `<div class="editor-acessos">
                ${acessos.map(a => `<div class="editor-acesso ${a.id === no.id ? "atual" : ""}"><span>${esc(a.id)}${a.nome ? " · " + esc(a.nome) : ""} · chega a ${a.orientacaoChegada ?? "?"}°</span>${a.id === no.id ? "<span>este</span>" : `<button class="btn btn-mini" data-acao="selecionarNo" data-id="${esc(a.id)}">Ver</button>`}</div>`).join("")}
            </div>
            <p class="editor-texto suave">A missão vai para a estação ${esc(estacao.id)} e o AGV usa o acesso de caminho mais curto.</p>`
            : `<p class="editor-texto suave">Um acesso só (este ponto). Para chegar dos dois lados da máquina ou por outra faixa, crie outro.</p>`}
            ${estado.novoAcessoDe === estacao.id
                ? `<div class="editor-esperando"><b>Agora clique no mapa</b> onde fica o outro acesso (do outro lado da máquina ou em outra faixa). Ele já nasce ligado à estação ${esc(estacao.id)}. <button class="btn btn-mini" data-acao="cancelarAcesso">Cancelar</button></div>`
                : `<button class="btn btn-mini" data-acao="novoAcesso">+ Outro acesso</button>`}
            ${(planta.estacoes || []).length > 1 ? `<details class="editor-mais"><summary>Ligar este ponto a outra estação</summary>
                ${campoSelect("Este ponto é acesso de", "noEstacao", estacao.id, planta.estacoes.map(e => [e.id, e.nome ? `${e.id} · ${e.nome}` : e.id]))}
            </details>` : ""}`;
    }

    // Modelo 3D próprio (GLB, 0.17) de um objeto
    function blocoModelo3d(o) {
        const ref = o.modelo3d ? (p().modelos3d || []).find(m => m.id === o.modelo3d) : null;
        return `<div class="editor-bloco" data-config>
            <span class="editor-subtitulo">Modelo 3D</span>
            ${ref ? `<p class="editor-texto"><strong>${esc(ref.nome)}</strong> · ${ref.tamanho >= 104858 ? (ref.tamanho / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(ref.tamanho / 1024)) + " kB"}</p>
                ${campoSelect("Tamanho no 3D", "objAjuste3d", o.ajuste3d || "caber", [["caber", "Cabe no retângulo do objeto"], ["real", "Tamanho real do arquivo (metros)"]])}
                <div class="editor-acoes"><button class="btn btn-mini" data-acao="escolherGlbObjeto">Trocar</button><button class="btn btn-mini" data-acao="removerGlbObjeto">Voltar ao modelo padrão</button></div>`
                : `<p class="editor-texto suave">No 3D aparece o modelo padrão da biblioteca. Para mostrar a máquina de verdade, use o GLB do fabricante ou do SketchUp/Blender (até ${Arquivos3D.LIMITE / 1048576} MB).</p>
                <button class="btn btn-mini" data-acao="escolherGlbObjeto">Usar um modelo 3D (GLB)</button>`}
        </div>`;
    }
    // O galpão em 3D (GLB, 0.17) no painel da planta
    function blocoGalpao3d(planta) {
        const g = A().galpao3d;
        const ref = g ? (planta.modelos3d || []).find(m => m.id === g.modelo) : null;
        return `<div class="editor-bloco" data-config>
            <span class="editor-subtitulo">Galpão em 3D (GLB)</span>
            ${ref ? `<p class="editor-texto"><strong>${esc(ref.nome)}</strong> · ${ref.tamanho >= 104858 ? (ref.tamanho / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(ref.tamanho / 1024)) + " kB"}</p>
                <div class="editor-linha">${campoNumero("X", "galpaoX", g.x, 0.05, "m")}${campoNumero("Y", "galpaoY", g.y, 0.05, "m")}</div>
                <div class="editor-linha">${campoNumero("Rotação", "galpaoRotacao", g.rotacao, 0.5, "°")}${campoNumero("Escala", "galpaoEscala", g.escala, 0.001, "×", 'min="0.0001"')}</div>
                <div class="editor-acoes"><button class="btn btn-mini" data-acao="escolherGlbGalpao">Trocar</button><button class="btn btn-mini btn-perigo" data-acao="removerGlbGalpao">Remover</button></div>`
                : `<p class="editor-texto suave">O prédio (paredes, pilares, estrutura) exportado do Revit, SketchUp ou Blender, em metros. Exporte sem o telhado para ver o lado de dentro. Aparece só na vista 3D; a origem do arquivo vai no X/Y abaixo.</p>
                <button class="btn btn-mini" data-acao="escolherGlbGalpao">Importar GLB do galpão</button>`}
        </div>`;
    }
    // Tira da lista os modelos que nenhum objeto (nem o galpão) usa mais
    function limparModelos3d(planta) {
        const usados = new Set(planta.layout.map(o => o.modelo3d).filter(Boolean).concat(planta.galpao3d ? [planta.galpao3d.modelo] : [])
            .concat((planta.ambientes || []).slice(1).map(a => a.galpao3d && a.galpao3d.modelo).filter(Boolean)));
        planta.modelos3d = (planta.modelos3d || []).filter(m => usados.has(m.id));
    }
    async function importarGlb(arquivo) {
        const destino = estado.glbDestino;
        if (!destino) return;
        try {
            ui.aviso(`Enviando ${arquivo.name}…`, "info");
            const ref = await Arquivos3D.salvar(arquivo);
            registrarDesfazer();
            const planta = p();
            planta.modelos3d = planta.modelos3d || [];
            if (!planta.modelos3d.some(m => m.id === ref.id)) planta.modelos3d.push(ref);
            if (destino.tipo === "objeto") {
                const o = planta.layout.find(x => x.id === destino.id);
                if (!o) return;
                o.modelo3d = ref.id; o.ajuste3d = o.ajuste3d || "caber";
            } else {
                A().galpao3d = Object.assign({ x: 0, y: 0, rotacao: 0, escala: 1 }, A().galpao3d || {}, { modelo: ref.id });
            }
            limparModelos3d(planta);
            alterado();
            ui.aviso(`${ref.nome} pronto. Veja na vista 3D (botão 3D no mapa).`, "sucesso");
        } catch (e) {
            ui.aviso(e.message, "erro");
        }
    }

    // A planta antiga não tem a lista: cria com o principal (o "Térreo")
    function garantirAmbientes(planta) {
        if (!Array.isArray(planta.ambientes) || !planta.ambientes.length) planta.ambientes = [Object.assign({}, Planta.AMB_PADRAO)];
        return planta.ambientes;
    }
    function novoElevador(planta) {
        const ids = new Set((planta.elevadores || []).map(e => e.id));
        let n = 1;
        while (ids.has("EL" + n)) n++;
        const e = Object.assign({ id: "EL" + n, nome: "Elevador " + n, dispositivo: "" }, Planta.ELEVADOR_PADRAO);
        planta.elevadores = (planta.elevadores || []).concat([e]);
        return e;
    }
    function criarAmbiente(tipo) {
        const planta = p();
        const lista = garantirAmbientes(planta);
        const ids = new Set(lista.map(a => a.id));
        let n = lista.length, id;
        do { id = (tipo === "area" ? "B" : "A") + n++; } while (ids.has(id));
        const andares = lista.filter(a => a.tipo === "andar");
        const cota = tipo === "andar" ? Planta.arred(Math.max(...andares.map(a => a.cota || 0), 0) + 3.5, 2) : 0;
        const base = A();
        const x = tipo === "area" ? Planta.arred(Math.max(...lista.map(a => (a.x || 0) + (Planta.dadosAmbiente(planta, a.id).dimensoes?.largura || 20))) + 5, 2) : 0;
        const nome = tipo === "area" ? `Área ${lista.filter(a => a.tipo === "area").length + 2}` : (andares.length === 1 ? "1º andar" : `${andares.length}º andar`);
        lista.push({ id, nome, tipo, cota, x, y: 0, dimensoes: { largura: base.dimensoes.largura, altura: base.dimensoes.altura }, desenho: null, fundo: null, galpao3d: null });
        return id;
    }
    function abrirAmbiente(id) {
        estado.ambiente = id;
        estado.selecao = null;
        estado.inicioSegmento = null;
        if (estado.mapa) { estado.mapa.ambiente = id; estado.mapa.ajustar(); if (estado.mapa.vista3d && estado.mapa.vista3d.focar) estado.mapa.vista3d.focar(id); }
        renderizarPropriedades();
        desenharMapa();
    }

    // 0.29: ambientes (andares ou áreas ao lado), cada um com desenho, pontos e tags
    function blocoAmbientes(planta) {
        const lista = Planta.ambientes(planta), atual = Planta.ambientePorId(planta, amb()) || lista[0];
        const principal = lista[0].id === atual.id;
        const conta = a => planta.nos.filter(n => Planta.ambienteDe(planta, n) === a.id).length;
        return `<div class="editor-bloco">
            <span class="editor-subtitulo">Ambientes (andares)</span>
            <div class="editor-ambientes">${lista.map(a => `<button type="button" class="editor-ambiente-chip ${a.id === atual.id ? "ativo" : ""}" data-acao="abrirAmbiente" data-valor="${esc(a.id)}" title="${conta(a)} pontos">${esc(a.nome)}</button>`).join("")}
                <button type="button" class="btn btn-mini" data-acao="novoAmbiente" data-valor="andar" title="Outro andar (mezanino, 1º andar...) com o seu desenho, pontos e tags">+ Andar</button>
                <button type="button" class="btn btn-mini" data-acao="novoAmbiente" data-valor="area" title="Outro prédio ou área ao lado (ligada por um corredor ou elevador)">+ Área</button></div>
            ${lista.length > 1 || atual.nome !== Planta.AMB_PADRAO.nome ? `
                <div class="editor-linha">
                    ${campo("Nome do ambiente", "ambNome", atual.nome, 'maxlength="40"')}
                    ${campoSelect("Tipo", "ambTipo", atual.tipo, Object.entries(Planta.TIPOS_AMBIENTE))}
                </div>
                <div class="editor-linha">
                    ${atual.tipo === "andar" ? campoNumero("Altura do piso", "ambCota", atual.cota, 0.1, "m") : ""}
                    ${campoNumero("Posição X (3D)", "ambX", atual.x, 0.5, "m")}
                    ${campoNumero("Posição Y (3D)", "ambY", atual.y, 0.5, "m")}
                </div>
                <p class="editor-texto suave">Entre andares, o Atta só passa pelo elevador: ponha um ponto <strong>Elevador</strong> na cabine de cada andar (o mesmo elevador) e ligue-o ao corredor.</p>
                ${principal ? "" : `<div class="editor-acoes"><button class="btn btn-mini btn-perigo" data-acao="removerAmbiente">Remover este ambiente</button></div>`}` : `<p class="editor-texto suave">Um prédio com mezanino ou vários andares? Crie um ambiente para cada um: cada um tem o seu desenho, pontos e tags, e o Atta passa de um para o outro pelo elevador.</p>`}
        </div>`;
    }

    // 0.29: parada de elevador (a cabine neste ambiente)
    function blocoElevador(planta, no) {
        const e = Planta.elevadorPorId(planta, no.elevador) || {};
        const paradas = Planta.paradasDoElevador(planta, no.elevador);
        const outras = paradas.filter(n => n !== no).map(n => `${esc(n.id)} (${esc(Planta.ambientePorId(planta, Planta.ambienteDe(planta, n))?.nome || "")})`);
        const disp = planta.dispositivos || [];
        const elevadores = (planta.elevadores || []).map(x => [x.id, `${x.nome} (${x.id})`]).concat([["__novo", "+ Novo elevador"]]);
        const estado3d = typeof Dispositivos !== "undefined" && Dispositivos.estadoElevador ? Dispositivos.estadoElevador(e.id) : null;
        return `<div class="editor-bloco destaque">
            <span class="editor-subtitulo">Elevador</span>
            <div class="editor-linha">
                ${campoSelect("Elevador", "elevId", no.elevador, elevadores)}
                ${campo("Nome", "elevNome", e.nome || "", 'maxlength="40"')}
            </div>
            <p class="editor-texto">${outras.length ? `Vai para: ${outras.join(", ")}` : `<span class="texto-alerta">Só esta parada.</span> Abra o outro andar e ponha lá um ponto Elevador deste mesmo elevador.`}</p>
            <div class="editor-campo"><span>Porta: o Atta entra virado para</span>
                <div class="editor-orientacao compacto">${[[90, "↑"], [0, "→"], [270, "↓"], [180, "←"]].map(([a, sm]) => `<button class="btn ${no.porta === a ? "ativo" : ""}" data-acao="portaElevador" data-valor="${a}">${sm} ${a}°</button>`).join("")}</div>
                <small class="suave">Dentro da cabine ele não gira para entrar; para sair pela mesma porta, gira no meio da cabine.</small></div>
            <div class="editor-linha">
                ${campoSelect("Eciton I/O", "elevDispositivo", e.dispositivo || "", [["", "— escolha —"]].concat(disp.map(d => [d.id, d.nome ? `${d.id} · ${d.nome}` : d.id])))}
                ${campoSelect("Relé desta parada", "noRele", String(no.rele || 0), [["0", "—"]].concat([1, 2, 3, 4].map(r => [String(r), "Relé " + r])))}
            </div>
            <div class="editor-linha">
                ${campoSelect("Entrada “porta aberta”", "elevEntPorta", String(e.entPorta || 1), [1, 2, 3, 4].map(r => [String(r), "Entrada " + r]))}
                ${campoNumero("Espera da cabine", "elevEspera", e.esperaS || 15, 1, "s", 'min="1"')}
                ${campoNumero("Viagem por andar", "elevViagem", e.viagemS || 5, 1, "s", 'min="1"')}
            </div>
            <p class="editor-texto suave">O relé de cada parada é o contato seco da interface do elevador que chama/manda a cabine para aquele andar (pulso). A entrada “porta aberta” confirma que a cabine chegou: só aí o Atta entra ou sai.${disp.length ? "" : " Crie o Eciton I/O em Dispositivos (no painel da planta)."}</p>
            ${estado3d ? `<p class="editor-texto mono">${esc(estado3d)}</p>` : ""}
        </div>`;
    }

    // Desenho do CAD (DXF, 0.17) no painel da planta
    function blocoDesenho(planta) {
        const d = A().desenho;
        if (!d) return `<div class="editor-bloco">
                <span class="editor-subtitulo">Desenho do CAD (DXF)</span>
                <p class="editor-texto suave">O layout do AutoCAD por baixo da planta, em escala. Camadas de parede viram sólidas (a fita não atravessa) e paredes no 3D. DWG: no AutoCAD, Salvar como › DXF.</p>
                <button class="btn btn-mini" data-acao="escolherDxf">Importar DXF</button>
            </div>`;
        const alinhando = estado.ferramenta === "ALINHAR";
        const passo = estado.alinhar?.pontos?.length || 0;
        const textosPasso = ["Clique num canto do desenho (ele pega o canto mais perto).", "Agora clique onde esse canto fica na planta.", "Clique num segundo canto do desenho, longe do primeiro.", "Clique onde o segundo canto fica na planta."];
        return `<div class="editor-bloco">
                <span class="editor-subtitulo">Desenho do CAD (DXF)</span>
                <p class="editor-texto"><strong>${esc(d.nome)}</strong> · ${Planta.arred(d.largura * d.escala, 1)} × ${Planta.arred(d.altura * d.escala, 1)} m · ${esc(d.unidade || "")}</p>
                ${blocoCobertura(d)}
                ${blocoPadrao(d)}
                <label class="editor-campo"><span>Opacidade</span><input type="range" min="0.05" max="1" step="0.05" data-campo="desenhoOpacidade" value="${d.opacidade}"></label>
                <div class="editor-linha">
                    ${campoNumero("X", "desenhoX", d.x, 0.05, "m")}
                    ${campoNumero("Y", "desenhoY", d.y, 0.05, "m")}
                </div>
                <div class="editor-linha">
                    ${campoNumero("Rotação", "desenhoRotacao", Planta.arred(d.rotacao, 2), 0.5, "°")}
                    ${campoNumero("Escala", "desenhoEscala", d.escala, 0.001, "×", 'min="0.0001"')}
                </div>
                <div class="editor-camadas">
                    ${d.camadas.map((c, i) => c.linhas ? `<div class="editor-camada">
                        <label class="config-chave"><input type="checkbox" data-campo="camadaVisivel" data-indice="${i}" ${c.visivel ? "checked" : ""}><span>${esc(c.nome)}</span></label>
                        <select data-campo="camadaUso" data-indice="${i}" aria-label="Uso da camada ${esc(c.nome)}">
                            ${[["fundo", "Só fundo"], ["paredes", "Paredes"], ["oculta", "Ocultar"]].map(([v, t]) => `<option value="${v}" ${c.uso === v ? "selected" : ""}>${t}</option>`).join("")}
                        </select><small class="suave">${c.linhas}</small></div>` : "").join("")}
                </div>
                ${alinhando ? `<div class="editor-aviso">Alinhar (${passo + 1}/4): ${textosPasso[Math.min(3, passo)]}</div>
                    <label class="config-chave"><input type="checkbox" data-campo="alinharEscala" ${estado.alinhar?.escala ? "checked" : ""}><span>Ajustar a escala também (o desenho não está em metros)</span></label>` : ""}
                <div class="editor-acoes">
                    <button class="btn btn-mini" data-acao="${alinhando ? "cancelarAlinhar" : "alinharDesenho"}">${alinhando ? "Cancelar alinhamento" : "Alinhar por 2 pontos"}</button>
                    <button class="btn btn-mini" data-acao="areaDoDesenho" title="Faz o retângulo da planta (Largura × Altura, lá em cima) cobrir o desenho inteiro. Não muda a escala nem move nada que você desenhou">Ajustar a área ao desenho</button>
                    <button class="btn btn-mini" data-acao="recortarDesenho" title="Tira do desenho os cortes, a legenda e os detalhes soltos longe da planta">Recortar área</button>
                    <button class="btn btn-mini btn-primario" data-acao="revisarDxf" title="O layout mudou no CAD: troca o desenho pela revisão nova sem perder pontos, linhas, tags e objetos">Atualizar (nova revisão)</button>
                    ${(d.objetos || []).length ? `<button class="btn btn-mini btn-primario" data-acao="interpretarDxf" title="Blocos e formas do DXF viram objetos 3D (e obstáculos)">Interpretar em 3D</button>` : ""}
                    <button class="btn btn-mini btn-perigo" data-acao="removerDesenho">Remover</button>
                </div>
                ${(d.avisos || []).length ? `<p class="editor-texto suave">${(d.avisos || []).map(esc).join(" ")}</p>` : ""}
                ${estado.revisao && estado.revisao.amb === amb() ? `<div class="editor-aviso"><strong>Revisão de ${esc(estado.revisao.quando)}:</strong> <span style="color:var(--green)">+${estado.revisao.novos.length} trechos novos</span> (verde no mapa) e <span style="color:var(--red)">−${estado.revisao.removidos.length} que saíram</span> (vermelho tracejado). Confira as fitas perto das mudanças.
                    <div class="editor-acoes"><button class="btn btn-mini" data-acao="ocultarRevisao">Ocultar diferenças</button></div></div>` : ""}
            </div>`;
    }

    /* 0.30: cobertura 3D: o que do desenho já virou objeto, as paredes pela geometria e as pendências */
    const pct = v => `${Math.round(v * 100)}%`;
    const metros = v => v >= 1000 ? `${(v / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(v)} m`;
    function blocoCobertura(d) {
        if (typeof Cobertura === "undefined") return "";
        const c = estado.cobertura;
        const pv = estado.previaParedes && estado.previaParedes.amb === amb() ? estado.previaParedes : null;
        const geo = p().layout.filter(o => (o.origemGeo === "parede" || o.origemGeo === "porta" || o.origemGeo === "demarcacao") && doAmbiente(o)).length;
        const previa = pv ? `<div class="editor-aviso cobertura-previa">
                <strong>Prévia: ${pv.lista.length} paredes, ${metros(pv.metros)}${(pv.portas || []).length ? `, ${pv.portas.length} porta${pv.portas.length > 1 ? "s" : ""}` : ""}${(pv.demarcacoes || []).length ? ` e ${pv.demarcacoes.length} demarcações de piso (${metros(pv.metrosDem)})` : ""}</strong> (paredes em branco, portas em azul, demarcações em amarelo no mapa). Parede: duas linhas paralelas na mesma camada (ou o contorno de uma hachura fina). Linha dupla fina (faixa pintada: limite de posto de trabalho, de área) vira demarcação de piso, que não é obstáculo. Porta: o arco de abertura com a dobradiça na ponta de uma parede.
                <div class="editor-linha">
                    ${campoNumero("Espessura de", "paredeEspMin", Math.round((pv.opcoes.espMin ?? 0.08) * 100), 1, "cm", 'min="2" max="100"')}
                    ${campoNumero("até", "paredeEspMax", Math.round((pv.opcoes.espMax ?? 0.4) * 100), 1, "cm", 'min="5" max="120"')}
                    ${campoNumero("Mín.", "paredeCompMin", pv.opcoes.compMin ?? 1, 0.1, "m", 'min="0.3" max="20"')}
                </div>
                <div class="editor-linha">${campoNumero("Linha dupla até", "paredeEspDem", Math.round((pv.opcoes.espDemarcacao ?? 0.12) * 100), 1, "cm", 'min="0" max="40" title="Até esta espessura é faixa pintada no chão (demarcação), não parede. 0 = tudo é parede"')}<p class="editor-texto suave" style="align-self:end">é <b>demarcação de piso</b> (0 = tudo é parede)</p></div>
                ${geo ? `<p class="editor-texto suave">As ${geo} paredes e portas achadas antes neste desenho são trocadas por estas.</p>` : ""}
                <div class="editor-acoes"><button class="btn btn-mini btn-primario" data-acao="gerarParedes">Gerar ${pv.lista.length} paredes${(pv.portas || []).length ? `, ${pv.portas.length} portas` : ""}${(pv.demarcacoes || []).length ? ` e ${pv.demarcacoes.length} demarcações` : ""}</button><button class="btn btn-mini" data-acao="cancelarParedes">Cancelar</button></div>
            </div>` : "";
        // 0.33: paredes finas já geradas (antes da 0.33 a faixa pintada no chão virava parede)
        const finas = pv ? [] : paredesFinas(p());
        const avisoAreas = pv ? "" : blocoAcharAreas(p());
        const avisoFinas = finas.length ? `<div class="editor-aviso"><b>${finas.length} paredes finas</b> (até ${ESP_DEM * 100} cm, ${metros(finas.reduce((t, o) => t + o.largura, 0))}). Linha dupla fina costuma ser faixa pintada no chão (limite de posto de trabalho, de área), não parede.
                <div class="editor-acoes"><button class="btn btn-mini btn-primario" data-acao="finasViramDemarcacao">Virar demarcação de piso</button></div></div>` : "";
        if (!c.ativa) return `<div class="cobertura-bloco">
                <div class="editor-acoes"><button class="btn btn-mini btn-primario" data-acao="coberturaLigar" title="Mostra no 2D o que já virou objeto 3D e o que ainda falta">Cobertura 3D</button>
                <button class="btn btn-mini" data-acao="acharParedes" title="O CAD não tem camada de parede? Acha as paredes pelas linhas duplas, as demarcações de piso pelas linhas duplas finas e as portas pelo arco">Achar paredes e portas</button></div>${previa}${avisoFinas}${avisoAreas}</div>`;
        const r = calcularCobertura() || { total: 0, manchas: [], porCamada: [], camadasPeloNome: [] };
        const camadas = d.camadas;
        const linhaCamada = x => `<div class="cobertura-camada">
                <div><b>${esc(x.camada)}</b><small class="suave">${x.n} pendência${x.n === 1 ? "" : "s"} · ${metros(x.comp)} de traço</small></div>
                <div class="cobertura-camada-acoes">
                    <select data-campo="camadaTodasTipo" data-indice="${x.c}" aria-label="Tipo para as pendências da camada ${esc(x.camada)}">${opcoesBiblioteca(estado.tipoMancha["camada:" + x.c] || "MAQUINA")}</select>
                    <button class="btn btn-mini" data-acao="camadaTodasViram" data-valor="${x.c}" title="Cada pendência desta camada vira um objeto deste tipo">Todas viram</button>
                    <button class="btn btn-mini" data-acao="camadaSoDesenho" data-valor="${x.c}" title="A camada é marcação, texto, mobília: não precisa de objeto">Só desenho</button>
                    <button class="btn btn-mini" data-acao="camadaParede" data-valor="${x.c}" title="Parede de uma linha só: cada linha desta camada vira parede">É parede</button>
                </div></div>`;
        // 0.37: pendências parecidas em grupos (mesma camada e o mesmo tamanho): uma decisão para o grupo todo
        const grupos = gruposPendencias(r);
        const linhaGrupo = (g, i) => `<div class="cobertura-camada cobertura-grupo">
                <div><b>${g.lista.length} × ${String(g.w).replace(".", ",")} × ${String(g.h).replace(".", ",")} m</b><small class="suave">camada ${esc(g.camada)}${g.texto ? ` · “${esc(g.texto)}”` : ""}</small></div>
                <div class="cobertura-camada-acoes">
                    <select data-campo="grupoTipo" data-indice="${i}" aria-label="Tipo para o grupo de ${g.lista.length} pendências">${opcoesBiblioteca(estado.tipoMancha["grupo:" + g.chave] || g.sugestao || "MAQUINA")}</select>
                    <button class="btn btn-mini" data-acao="grupoViram" data-valor="${i}" title="As ${g.lista.length} viram objetos deste tipo">Todas viram</button>
                    <button class="btn btn-mini" data-acao="grupoVer" data-valor="${i}" title="Mostra uma por uma no mapa">Ver</button>
                    <button class="btn btn-mini" data-acao="grupoSoDesenho" data-valor="${i}" title="Não precisam de objeto (mobília, símbolo, marcação)">Só desenho</button>
                </div></div>`;
        const blocoGrupos = grupos.length ? `<span class="editor-subtitulo">Pendências parecidas (${grupos.reduce((t, g) => t + g.lista.length, 0)} em ${grupos.length} grupos)</span><div class="cobertura-camadas">${grupos.slice(0, 10).map(linhaGrupo).join("")}</div>
            ${grupos.length > 10 ? `<p class="editor-texto suave">E mais ${grupos.length - 10} grupos.</p>` : ""}` : "";
        const peloNome = r.camadasPeloNome || [];
        const conferidas = camadas.map((x, i) => ({ i, x })).filter(o => o.x.semObjeto === true);
        return `<div class="cobertura-bloco ativo">
                <div class="cobertura-cabeca"><span class="editor-subtitulo">Cobertura 3D</span><button class="btn btn-mini" data-acao="coberturaDesligar">Esconder</button></div>
                <div class="cobertura-barra" title="Verde: já é 3D · cinza: só desenho · laranja: falta">
                    <span class="em3d" style="width:${(r.total ? (r.obj + r.parede) / r.total : 0) * 100}%"></span><span class="so" style="width:${(r.total ? (r.soDesenho + r.conferido) / r.total : 0) * 100}%"></span><span class="falta" style="width:${(r.total ? r.pendente / r.total : 0) * 100}%"></span>
                </div>
                <p class="editor-texto"><strong>${pct(r.pronto || 0)} conferido</strong> · ${pct(r.em3d || 0)} já é 3D · ${pct(r.total ? (r.soDesenho + r.conferido) / r.total : 0)} só desenho · <span class="cobertura-falta">${r.manchas.length} pendência${r.manchas.length === 1 ? "" : "s"} (${metros(r.pendente || 0)})</span></p>
                <p class="editor-texto suave">No mapa: objeto 3D preenchido, traço que falta em laranja e cada pendência num tracejado (clique nele). Quando não sobrar nada laranja, a planta está fiel ao desenho.</p>
                <div class="editor-acoes">
                    ${r.manchas.length ? `<button class="btn btn-mini btn-primario" data-acao="proximaPendencia">Próxima pendência</button>` : ""}
                    <button class="btn btn-mini" data-acao="acharParedes">Achar paredes e portas</button>
                </div>
                ${previa}${avisoFinas}${avisoAreas}
                ${blocoGrupos}
                ${r.porCamada.length ? `<span class="editor-subtitulo">Pendências por camada</span><div class="cobertura-camadas">${r.porCamada.slice(0, 12).map(linhaCamada).join("")}</div>
                    ${r.porCamada.length > 12 ? `<p class="editor-texto suave">E mais ${r.porCamada.length - 12} camadas com pendências.</p>` : ""}` : `<p class="editor-texto">Nenhuma pendência: tudo o que é coisa de verdade no desenho já tem objeto 3D.</p>`}
                ${blocoDiferencas()}
                ${peloNome.length || conferidas.length ? `<details class="cobertura-detalhes"><summary>Camadas tratadas como só desenho (${peloNome.length + conferidas.length})</summary>
                    ${peloNome.map(x => `<div class="cobertura-camada"><div><b>${esc(x.camada)}</b><small class="suave">pelo nome (marcação, texto, cota...)</small></div><button class="btn btn-mini" data-acao="camadaTemObjeto" data-valor="${x.c}">Não: tem objeto</button></div>`).join("")}
                    ${conferidas.map(o => `<div class="cobertura-camada"><div><b>${esc(o.x.nome)}</b><small class="suave">você marcou</small></div><button class="btn btn-mini" data-acao="camadaTemObjeto" data-valor="${o.i}">Desfazer</button></div>`).join("")}
                    ${(d.ignorar || []).length ? `<div class="cobertura-camada"><div><b>${d.ignorar.length} pendências</b><small class="suave">conferidas uma a uma como só desenho</small></div><button class="btn btn-mini" data-acao="limparIgnoradas">Voltar a mostrar</button></div>` : ""}
                </details>` : ""}
            </div>`;
    }

    /* 0.31: padrão de camadas (o jeito de desenhar de cada projetista/cliente) */
    const CHAVE_PADROES = "ecitonPadroesCamadas";
    function lerPadroes() { try { const l = JSON.parse(localStorage.getItem(CHAVE_PADROES) || "[]"); return Array.isArray(l) ? l.filter(x => x && x.nome && x.camadas) : []; } catch (e) { return []; } }
    function gravarPadroes(l) { try { localStorage.setItem(CHAVE_PADROES, JSON.stringify(l.slice(0, 50))); } catch (e) { ui.aviso("Não deu para guardar o padrão neste navegador (sem espaço).", "erro"); } }
    function padraoQueCombina(d) {
        const nomes = d.camadas.filter(c => c.linhas > 0).map(c => c.nome);
        if (!nomes.length) return null;
        let melhor = null;
        lerPadroes().forEach(pd => {
            const n = nomes.filter(x => pd.camadas[x]).length;
            if (n / nomes.length >= 0.5 && (!melhor || n > melhor.n)) melhor = { pd, n, total: nomes.length };
        });
        return melhor;
    }
    function padraoDoDesenho(d, nome) {
        const camadas = {};
        d.camadas.forEach(c => { camadas[c.nome] = Object.assign({ uso: c.uso, visivel: c.visivel !== false }, typeof c.semObjeto === "boolean" ? { semObjeto: c.semObjeto } : {}); });
        return { nome, em: new Date().toISOString().slice(0, 10), camadas, grupos: typeof InterpretarPlanta !== "undefined" ? InterpretarPlanta.lerPerfil(p()) : {}, paredes: estado.opcoesParedes || {} };
    }
    function aplicarPadrao(pd) {
        registrarDesfazer();
        const d = A().desenho;
        let n = 0;
        d.camadas.forEach(c => {
            const x = pd.camadas[c.nome];
            if (!x) return;
            if (["fundo", "paredes", "oculta"].includes(x.uso)) c.uso = x.uso;
            c.visivel = x.visivel !== false;
            if (typeof x.semObjeto === "boolean") c.semObjeto = x.semObjeto; else delete c.semObjeto;
            n++;
        });
        if (pd.grupos && typeof InterpretarPlanta !== "undefined") InterpretarPlanta.guardarPerfil(p(), pd.grupos);
        if (pd.paredes) estado.opcoesParedes = pd.paredes;
        d.padrao = pd.nome;
        alterado();
        ui.aviso(`Padrão ${pd.nome}: ${n} camadas ajustadas${pd.grupos && Object.keys(pd.grupos).length ? `, ${Object.keys(pd.grupos).length} escolhas do Interpretar` : ""}. Agora: Interpretar em 3D e Achar paredes e portas.`, "sucesso");
    }
    function blocoPadrao(d) {
        const m = padraoQueCombina(d);
        const lista = lerPadroes();
        const sugere = m && m.pd.nome !== d.padrao;
        // sem sugestão, o bloco fica fechado (o painel do desenho já é comprido)
        return `<details class="cobertura-padrao cobertura-detalhes" data-detalhe="padrao" ${sugere || estado.padraoAberto ? "open" : ""}><summary>Padrão de camadas${d.padrao ? `: ${esc(d.padrao)}` : sugere ? ": tem um que combina" : ""}</summary>
            ${sugere ? `<div class="editor-aviso">O padrão <b>${esc(m.pd.nome)}</b> combina com ${m.n} de ${m.total} camadas deste desenho. Ele traz o uso de cada camada, o que é só desenho, as escolhas do Interpretar e a espessura das paredes.
                <div class="editor-acoes"><button class="btn btn-mini btn-primario" data-acao="padraoAplicar" data-valor="${esc(m.pd.nome)}">Aplicar ${esc(m.pd.nome)}</button></div></div>` : ""}
            <p class="editor-texto suave">Depois de acertar as camadas de um projetista ou cliente, salve o padrão: o próximo DXF dele já entra resolvido.</p>
            <div class="editor-acoes">
                <button class="btn btn-mini" data-acao="padraoSalvar">Salvar padrão</button>
                ${lista.length ? `<button class="btn btn-mini" data-acao="padraoExportar" title="Arquivo para levar a outro computador">Exportar (${lista.length})</button>` : ""}
                <button class="btn btn-mini" data-acao="padraoImportar">Importar</button>
            </div>
            ${lista.length ? `<div class="cobertura-camadas">${lista.map(pd => `<div class="cobertura-camada"><div><b>${esc(pd.nome)}</b><small class="suave">${Object.keys(pd.camadas).length} camadas · ${esc(pd.em || "")}</small></div>
                <div class="cobertura-camada-acoes"><button class="btn btn-mini" data-acao="padraoAplicar" data-valor="${esc(pd.nome)}">Aplicar</button><button class="btn btn-mini" data-acao="padraoApagar" data-valor="${esc(pd.nome)}">Apagar</button></div></div>`).join("")}</div>` : ""}
        </details>`;
    }

    /* 0.31: diferenças com a fábrica (onde os Atta param por obstáculo e a planta não tem nada) */
    function diferencasAtuais() {
        if (typeof Cobertura === "undefined" || typeof CamadasMapa === "undefined") return [];
        const pl = p(), multi = Planta.multiAmbiente(pl);
        return Cobertura.diferencas(vistaAtual(), CamadasMapa.agregado("obst", "7"), { amb: amb(), multi, principal: Planta.ambientePrincipal(pl), ignorar: pl.ignorarDiferencas || [] });
    }
    function blocoDiferencas() {
        const lista = estado.diferencas || [];
        const min = sg => sg >= 3600 ? `${(sg / 3600).toFixed(1).replace(".", ",")} h` : `${Math.round(sg / 60)} min`;
        return `<span class="editor-subtitulo">Diferenças com a fábrica</span>
            ${lista.length ? `<p class="editor-texto">Nos últimos 7 dias os Atta pararam por obstáculo em <b>${lista.length} lugar${lista.length > 1 ? "es" : ""}</b> onde a planta não tem nada perto (vermelho no mapa). Pode ser máquina nova, palete fixo, parede: aí a planta está desatualizada.</p>
                <div class="cobertura-camadas">${lista.slice(0, 8).map(x => `<div class="cobertura-camada"><div><b>(${x.x.toFixed(0)}, ${x.y.toFixed(0)}) m</b><small class="suave">parados ${min(x.segundos)} por obstáculo</small></div>
                    <div class="cobertura-camada-acoes"><button class="btn btn-mini" data-acao="difIr" data-valor="${esc(x.chave)}">Ir</button><button class="btn btn-mini" data-acao="difCriar" data-valor="${esc(x.chave)}" title="Põe uma máquina de 1 × 1 m ali para você ajustar">Criar objeto</button><button class="btn btn-mini" data-acao="difIgnorar" data-valor="${esc(x.chave)}" title="Era gente, empilhadeira, palete de passagem">Não é fixo</button></div></div>`).join("")}</div>`
            : `<p class="editor-texto suave">Nenhuma: onde os Atta pararam por obstáculo nos últimos 7 dias, a planta tem objeto perto (ou ainda não há dados).</p>`}`;
    }

    function painelMancha(m) {
        const tipo = estado.tipoMancha[m.chave] || m.sugestao;
        const iguais = typeof Cobertura !== "undefined" && estado.cobertura.res ? Cobertura.iguais(estado.cobertura.res, m).length : 1;
        const textos = { objeto: "Traço sem objeto 3D em cima.", linha: "Linha comprida e fina: parede de uma linha só, marcação no piso, tubulação ou contorno.", grande: "Muita coisa junta (mais de 25 m): costuma ser contorno de área ou parede de uma linha só." };
        const pecas = m.tipo === "objeto" && Cobertura.preenchimento(m) < 0.8 ? Cobertura.objetosDaMancha(m, tipo, { res: estado.cobertura.res }).length : 1;
        const espParede = estado.tipoMancha["esp:" + m.chave] || 15;
        return `<p class="editor-texto">${textos[m.tipo] || ""}</p>
            ${m.texto ? `<p class="editor-texto">Escrito no desenho: <b>${esc(m.texto)}</b></p>` : ""}
            <p class="editor-texto mono">${String(m.w).replace(".", ",")} × ${String(m.h).replace(".", ",")} m · ${Planta.arred(m.rotacao, 1)}° · ${metros(m.comp)} de traço</p>
            <p class="editor-texto suave">Camada <b>${esc(m.camada)}</b>${m.bloco ? ` · dentro do bloco <b>${esc(m.bloco)}</b>` : ""}</p>
            ${m.dica === "mezanino" ? `<div class="editor-aviso">Isto parece um <b>mezanino</b>. Se o Atta não sobe nele, é só desenho (ou um objeto alto); se sobe, use <b>+ Andar</b> e importe o desenho dele lá.</div>` : ""}
            <div class="editor-bloco"><span class="editor-subtitulo">Virar objeto</span>
                <label class="editor-campo"><span>Tipo</span><select data-campo="manchaTipo" data-id="${esc(m.chave)}">${opcoesBiblioteca(tipo)}</select></label>
                <div class="editor-acoes">
                    <button class="btn btn-mini btn-primario" data-acao="manchaVirar">${pecas > 1 ? `Virar objeto (${pecas} peças)` : "Virar objeto"}</button>
                    ${iguais > 1 ? `<button class="btn btn-mini" data-acao="manchaIguais" title="Mesma camada e o mesmo tamanho (±10%)">Converter as ${iguais} iguais</button>` : ""}
                </div>
                <p class="editor-texto suave">Tamanho, posição e giro vêm do desenho${pecas > 1 ? "; a forma não é um retângulo (L, T, U), então vira peças que seguem o contorno" : ""}. Depois dá para ajustar como qualquer objeto.</p>
            </div>
            <div class="editor-bloco"><span class="editor-subtitulo">É parede de uma linha só</span>
                <div class="editor-linha">${campoNumero("Espessura", "manchaEspParede", espParede, 1, "cm", `min="5" max="60" data-id="${esc(m.chave)}"`)}</div>
                <div class="editor-acoes"><button class="btn btn-mini" data-acao="manchaParede" title="Os traços retos (1 m ou mais) desta pendência viram paredes">Virar parede</button></div>
            </div>
            <div class="editor-bloco"><span class="editor-subtitulo">Não precisa de objeto</span>
                <div class="editor-acoes">
                    <button class="btn btn-mini" data-acao="manchaIgnorar">É só desenho</button>
                    <button class="btn btn-mini" data-acao="camadaSoDesenho" data-valor="${m.c}" title="Tudo o que está na camada ${esc(m.camada)} é só desenho">Camada inteira é só desenho</button>
                </div>
            </div>
            <div class="editor-acoes"><button class="btn btn-mini" data-acao="proximaPendencia">Próxima pendência</button><button class="btn btn-mini" data-acao="voltarPlanta" title="Volta ao painel da planta sem mudar nada (Esc)">Voltar para a planta</button></div>`;
    }

    function campo(rotulo, nomeCampo, valor, extra = "") {
        return `<label class="editor-campo"><span>${rotulo}</span><input data-campo="${nomeCampo}" value="${esc(valor)}" ${extra}></label>`;
    }

    function campoNumero(rotulo, nomeCampo, valor, passo = 0.01, unidade = "", extra = "") {
        return `<label class="editor-campo"><span>${rotulo}</span><div class="editor-com-unidade"><input type="number" step="${passo}" data-campo="${nomeCampo}" value="${esc(valor)}" ${extra}>${unidade ? `<em>${unidade}</em>` : ""}</div></label>`;
    }

    function campoSelect(rotulo, nomeCampo, valor, opcoes) {
        return `<label class="editor-campo"><span>${rotulo}</span><select data-campo="${nomeCampo}">${opcoes.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(valor) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
    }

    // 0.32: fora do painel da planta (pendência, objeto, ponto, medir, escala),
    // sempre há um "Voltar" no topo; Esc faz o mesmo
    // 0.37: no celular o painel vira uma folha que sobe de baixo. Recolhida mostra só
    // o título; ao escolher algo no mapa ela sobe até a metade; a alça abre e fecha.
    const celular = () => typeof matchMedia === "function" && matchMedia("(max-width: 760px)").matches;
    let selecaoFolha = "";
    function atualizarFolha() {
        const aside = document.getElementById("editorLateral"), alca = document.getElementById("editorFolhaAlca");
        if (!aside || !alca) return;
        const t = document.getElementById("editorPropTitulo")?.textContent || "Planta";
        document.getElementById("editorFolhaTitulo").textContent = t;
        const resumo = document.getElementById("editorValidacaoResumo")?.textContent || "";
        document.getElementById("editorFolhaResumo").textContent = resumo;
        const chave = estado.selecao ? estado.selecao.tipo + ":" + estado.selecao.id : "";
        if (celular() && chave !== selecaoFolha) {
            selecaoFolha = chave;
            definirFolha(chave ? "meio" : (aside.dataset.folha === "cheia" ? "cheia" : "fechada"));
            if (chave) setTimeout(mostrarAcimaDaFolha, 260);
        }
    }
    // o escolhido fica no meio da parte do mapa que a folha não cobre
    function mostrarAcimaDaFolha() {
        const m = estado.mapa, sel = estado.selecao, aside = document.getElementById("editorLateral");
        if (!m || !sel || !aside) return;
        const pl = p();
        let alvo = null;
        if (sel.tipo === "no") alvo = Planta.noPorId(pl, sel.id);
        else if (sel.tipo === "layout") alvo = pl.layout.find(o => o.id === sel.id);
        else if (sel.tipo === "segmento") {
            const sg = Planta.segmentoPorId(pl, sel.id), a = sg && Planta.noPorId(pl, sg.a), b = sg && Planta.noPorId(pl, sg.b);
            if (a && b) alvo = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        }
        if (!alvo) return;
        const r = m.svg.getBoundingClientRect(), topoFolha = aside.getBoundingClientRect().top;
        const alto = Math.max(80, Math.min(r.bottom, topoFolha, innerHeight) - Math.max(r.top, 0));
        const ppm = m.pixelsPorMetro();
        m.vista.x = alvo.x - r.width / 2 / ppm;
        m.vista.y = m.Y(alvo.y) - (Math.max(r.top, 0) - r.top + alto / 2) / ppm;
        m.usuarioMexeu = true;
        m.aplicarVista();
        m.desenhar();
    }
    function definirFolha(modo) {
        const aside = document.getElementById("editorLateral"), alca = document.getElementById("editorFolhaAlca");
        if (!aside) return;
        aside.dataset.folha = modo;
        if (alca) alca.setAttribute("aria-expanded", String(modo !== "fechada"));
    }
    if (typeof document !== "undefined") document.addEventListener("click", ev => {
        if (!ev.target.closest("#editorFolhaAlca")) return;
        const aside = document.getElementById("editorLateral");
        const atual = aside?.dataset.folha || "fechada";
        definirFolha(atual === "fechada" ? "meio" : atual === "meio" ? "cheia" : "fechada");
    });

    function renderizarPropriedades() {
        renderizarPropriedadesBase();
        atualizarFaixaEscala();
        try { atualizarFolha(); } catch (e) { /* ignora */ }
        const painel = document.getElementById("editorPropriedades");
        if (!painel || (raiz.CorridaTags && CorridaTags.ativa())) return;
        // o topo da página pode ser fixo: o mapa e o "Voltar" grudam logo abaixo dele
        const topo = document.querySelector("header.topo");
        const fixo = topo && /sticky|fixed/.test(getComputedStyle(topo).position) ? Math.max(0, Math.round(topo.getBoundingClientRect().bottom)) : 0;
        document.documentElement.style.setProperty("--topo-fixo", fixo + "px");
        const fora = estado.selecao || estado.ferramenta === "MEDIR" || estado.ferramenta === "ESCALA";
        if (!fora || painel.querySelector(".editor-voltar")) return;
        const barra = document.createElement("div");
        barra.className = "editor-voltar";
        barra.innerHTML = `<button type="button" class="btn btn-mini" data-acao="voltarPlanta" title="Volta ao painel da planta sem mudar nada">← Voltar para a planta</button><kbd>Esc</kbd>`;
        painel.prepend(barra);
    }

    function renderizarPropriedadesBase() {
        const painel = document.getElementById("editorPropriedades");
        const titulo = document.getElementById("editorPropTitulo");
        if (!painel) return;
        const sel = estado.selecao;
        const planta = p();

        // 0.20: corrida das tags (o painel vira o painel da corrida)
        if (raiz.CorridaTags && CorridaTags.ativa()) {
            titulo.textContent = "Corrida das tags";
            painel.innerHTML = CorridaTags.html(planta, sel);
            return;
        }

        if (estado.ferramenta === "MEDIR") {
            titulo.textContent = "Medir";
            const [a, b] = estado.medida;
            if (!a || !b) {
                painel.innerHTML = `<p class="editor-texto">Clique no ${a ? "segundo" : "primeiro"} ponto. ${estado.snap.objetos ? "Pega os pontos e os cantos do DXF (F3 desliga)." : "Snap de objeto desligado (F3 liga)."}</p>`;
                return;
            }
            const L = Math.hypot(b.x - a.x, b.y - a.y);
            painel.innerHTML = `<p class="editor-texto"><strong class="mono" style="font-size:20px">${Planta.arred(L, 3)} m</strong></p>
                <p class="editor-texto suave mono">Δx ${Planta.arred(b.x - a.x, 3)} m · Δy ${Planta.arred(b.y - a.y, 3)} m · ${Planta.anguloEntre(a, b)}°</p>
                <p class="editor-texto suave">${esc(a.de || "")}${a.de || b.de ? " → " : ""}${esc(b.de || "")}</p>
                <div class="editor-bloco"><span class="editor-subtitulo">Conferir a escala com esta medida</span>
                    <p class="editor-texto suave">Meça a mesma distância no local (trena, laser) e escreva aqui.</p>
                    ${campoNumero("Medido no local", "medidaReal", Planta.arred(L, 3), 0.01, "m", 'id="editorMedidaReal"')}
                    <div class="editor-acoes"><button class="btn btn-primario btn-mini" data-acao="conferirMedida">Conferir</button></div></div>`;
            return;
        }

        if (estado.ferramenta === "ESCALA") {
            titulo.textContent = "Conferir a escala";
            painel.innerHTML = `<p class="editor-texto">Siga a faixa em cima do mapa: dois cliques e a medida do local.</p>
                <div class="editor-bloco"><span class="editor-subtitulo">Qual é a referência?</span>
                    <p class="editor-texto">É você quem dá: uma distância que você <b>sabe</b> no local. O Eciton só sabe o que o arquivo diz; ele não tem como saber se o desenho está certo.</p>
                    <p class="editor-texto suave">Boas medidas: o comprimento de uma parede do galpão, o vão entre dois pilares, a largura de um corredor (quanto maior, menor o erro). Se bater (até 1 %), a escala fica confirmada; se não, dá para corrigir a planta inteira por ela.</p></div>
                <p class="editor-texto suave">Depois de publicada, os Atta também conferem: a distância que eles andam entre duas tags é comparada com a planta.</p>`;
            return;
        }

        if (!sel) {
            titulo.textContent = "Planta";
            const f = A().fundo;
            painel.innerHTML = `
                ${Planta.multiAmbiente(planta) ? blocoAmbientes(planta) : ""}
                ${campo("Nome", "plantaNome", planta.nome)}
                <div class="editor-linha">
                    ${campoNumero("Largura", "plantaLargura", A().dimensoes.largura, 0.5, "m", 'min="1"')}
                    ${campoNumero("Altura", "plantaAltura", A().dimensoes.altura, 0.5, "m", 'min="1"')}
                </div>
                ${campoNumero("Passo da grade", "plantaGrade", planta.grade, 0.05, "m", 'min="0.05"')}
                <div class="editor-acoes"><button class="btn btn-mini" data-acao="plantaPdf" data-valor="A3" title="O andar aberto, com o carimbo e a barra de escala: imprime ou salva como PDF">Planta em PDF (A3)</button><button class="btn btn-mini" data-acao="plantaPdf" data-valor="A4">A4</button></div>
                <div class="editor-bloco">
                    <span class="editor-subtitulo">Imagem de fundo</span>
                    ${f ? `
                        <label class="editor-campo"><span>Opacidade</span><input type="range" min="0.05" max="1" step="0.05" data-campo="fundoOpacidade" value="${f.opacidade ?? 0.5}"></label>
                        <div class="editor-linha">
                            ${campoNumero("X", "fundoX", f.x, 0.05, "m")}
                            ${campoNumero("Y", "fundoY", f.y, 0.05, "m")}
                        </div>
                        ${campoNumero("Largura da imagem", "fundoLargura", f.largura, 0.05, "m")}
                        <div class="editor-acoes">
                            <button class="btn btn-mini" data-acao="ferramentaEscala" title="Dois cliques no mapa e a medida do local">Conferir a escala</button>
                            <button class="btn btn-mini" data-acao="areaDaImagem" title="Faz o retângulo da planta (Largura × Altura) cobrir a imagem inteira. Não muda a escala">Ajustar a área à imagem</button>
                            <button class="btn btn-mini btn-perigo" data-acao="removerFundo">Remover</button>
                        </div>` : `
                        <p class="editor-texto suave">Importe a planta baixa (foto, PDF exportado como imagem, CAD) para desenhar por cima.</p>
                        <button class="btn btn-mini" data-acao="escolherImagem">Importar imagem</button>`}
                </div>
                ${typeof Escala !== "undefined" ? Escala.htmlBloco(planta) : ""}
                ${blocoFolga(planta)}
                ${blocoDesenho(planta)}
                ${blocoGalpao3d(planta)}
                ${Planta.multiAmbiente(planta) ? "" : blocoAmbientes(planta)}
                ${blocoDispositivos(planta)}
                <div class="editor-bloco">
                    <span class="editor-subtitulo">Resumo</span>
                    <p class="editor-texto">${(planta.estacoes || []).length} estações (${planta.nos.filter(n => n.tipo === "ESTACAO").length} acessos) · ${planta.nos.length} pontos · ${planta.segmentos.filter(x => Planta.tipoSegmento(x) === "LINHA").length} linhas · ${planta.segmentos.filter(x => Planta.tipoSegmento(x) === "LATERAL").length} trocas laterais · ${planta.layout.length} objetos</p>
                    ${typeof PlantaExemplo !== "undefined" && planta.nome === PlantaExemplo.NOME_ORION ? `<div class="editor-aviso"><strong>Planta de demonstração.</strong> A Metalúrgica Orion é fictícia: serve para apresentar o abastecimento com os Atta virtuais. O painel “Demonstração” (no canto) abre o tablet de qualquer posto, o Almoxarifado e o Despacho.</div>` : ""}
                    ${typeof PlantaExemplo !== "undefined" && planta.nome === PlantaExemplo.NOME ? `<div class="editor-aviso"><strong>Planta de exemplo.</strong> Serve para apresentar o sistema e testar com o AGV virtual. Para a sua fábrica, edite esta planta ou comece uma vazia e desenhe as suas linhas, estações e tags.</div>` : ""}
                    ${estado.avisosMigracao.length ? `<div class="editor-aviso"><strong>Planta antiga convertida:</strong><ul>${estado.avisosMigracao.map(a => `<li>${esc(a)}</li>`).join("")}</ul></div>` : ""}
                </div>
                <div class="editor-acoes">
                    <button class="btn btn-mini" data-acao="descartarRascunho" ${semPublicar() ? "" : "disabled"}>Descartar alterações</button>
                    ${typeof PlantaExemplo !== "undefined" ? `<button class="btn btn-mini" data-acao="plantaExemplo">Carregar planta de exemplo</button>` : ""}
                    ${typeof PlantaExemplo !== "undefined" && PlantaExemplo.hotel ? `<button class="btn btn-mini" data-acao="plantaHotel" title="Térreo e 1º andar com elevador: abas, Eciton I/O e AGV virtual subindo e descendo">Exemplo com andares (hotel)</button>` : ""}
                    ${typeof Demonstracao !== "undefined" && (!window.Nuvem || !Nuvem.emNuvem || !Nuvem.emNuvem()) ? `<button class="btn btn-mini btn-primario" data-acao="demonstracao" title="Metalúrgica Orion: 24 postos, supermercado, 6 Atta virtuais e pedidos acontecendo sozinhos">Demonstração do abastecimento (fábrica grande)</button>` : ""}
                    <button class="btn btn-mini btn-perigo" data-acao="plantaVazia">Nova planta vazia</button>
                </div>`;
            return;
        }

        if (sel.tipo === "no") {
            const no = Planta.noPorId(planta, sel.id);
            const estacao = no.tipo === "ESTACAO" ? Planta.estacaoPorId(planta, no.estacao) : null;
            const acessos = estacao ? Planta.acessosDaEstacao(planta, estacao.id) : [];
            titulo.textContent = no.tipo === "ESTACAO" ? (acessos.length > 1 ? `Acesso da estação ${estacao.id}` : "Estação") : no.tipo === "ESPERA" ? "Ponto de espera" : no.tipo === "BERCO" ? "Berço" : no.tipo === "ELEVADOR" ? "Parada de elevador" : "Referência";
            const donos = no.tipo === "BERCO" && estado.ganchos.agvsDoBerco ? estado.ganchos.agvsDoBerco(no.id) : [];
            const ligados = planta.segmentos.filter(s => s.a === no.id || s.b === no.id).length;
            const rfids = estado.ganchos.ultimosRfids ? estado.ganchos.ultimosRfids() : [];
            const maquinas = planta.layout.filter(o => Planta.TIPOS_LAYOUT[o.tipo]?.solido);
            // estação de um acesso só, com o mesmo id do ponto: um identificador só
            const unico = Boolean(estacao) && acessos.length <= 1 && estacao.id === no.id;
            painel.innerHTML = `
                <div class="editor-linha">
                    ${campo("Identificador", unico ? "estacaoENo" : "noId", no.id, `maxlength="${Planta.LIMITES.tamanhoId}"`)}
                    ${campoSelect("Tipo", "noTipo", no.tipo, [["ESTACAO", "Estação"], ["REFERENCIA", "Referência"], ["ESPERA", "Espera"], ["BERCO", "Berço"], ["ELEVADOR", "Elevador"]])}
                </div>
                ${no.tipo === "ELEVADOR" ? blocoElevador(planta, no) : ""}
                ${no.tipo === "ESTACAO" && estacao ? blocoEstacao(planta, no, estacao, acessos, maquinas, unico) : ""}
                ${no.tipo !== "ESTACAO" ? campo("Nome", "noNome", no.nome, 'placeholder="Ex.: Cruzamento 3"') : ""}
                ${no.tipo === "ESTACAO" ? `<span class="editor-subtitulo editor-secao-titulo">Este ponto${acessos.length > 1 ? ` (acesso ${esc(no.id)})` : ""}</span>` : ""}
                ${no.tipo === "ESTACAO" && (acessos.length > 1 || no.nome) ? campo("Nome do acesso", "noNome", no.nome, 'placeholder="Ex.: lado norte (opcional)"') : ""}
                <div class="editor-linha">
                    ${campoNumero("X", "noX", no.x, 0.01, "m")}
                    ${campoNumero("Y", "noY", no.y, 0.01, "m")}
                </div>
                ${campo("Tag RFID no centro", "noRfid", no.rfid, 'placeholder="ex.: 0A0000001C" maxlength="14" spellcheck="false" title="10 caracteres hexadecimais, como o AGV lê"')}
                ${raiz.CorridaTags ? CorridaTags.htmlEscanear(no) : ""}
                ${no.tipo === "BERCO" ? `
                    <div class="editor-bloco destaque">
                        <span class="editor-subtitulo">Casa de</span>
                        <p class="editor-texto">${donos.length ? donos.map(a => `<strong>${esc(a)}</strong>`).join(", ") : "nenhum AGV ainda"}</p>
                        <p class="editor-texto suave">Escolha os AGVs de cada berço em Frota › Rotina. Pode ser o mesmo berço para AGVs de turnos diferentes. A tag RFID do berço faz o AGV se reconhecer ao ser ligado aqui.</p>
                    </div>
                    <div class="editor-bloco">
                        <label class="config-chave"><input type="checkbox" data-campo="noCarregador" ${no.carregador ? "checked" : ""}><span>Tem carregador de bateria</span></label>
                        ${no.carregador ? `<p class="editor-texto suave">Carrega (vazio = todos os modelos):</p>
                        <div class="editor-modelos">${(typeof Modelos !== "undefined" ? Modelos.lista().filter(m => m.ativo !== false) : []).map(m => `<label class="config-chave"><input type="checkbox" data-campo="noCarregaModelo" data-modelo="${esc(m.id)}" ${(no.carregaModelos || []).includes(m.id) ? "checked" : ""}><span>${esc(m.nome)}</span></label>`).join("")}</div>
                        <p class="editor-texto suave">A guia Baterias manda os Atta para cá quando precisam carregar (fila dos carregadores).</p>` : ""}
                    </div>` : ""}
                ${no.tipo === "ESTACAO" || no.tipo === "BERCO" ? `
                    <div class="editor-bloco">
                        <span class="editor-subtitulo">Orientação de chegada</span>
                        <p class="editor-texto suave">Para onde a frente do AGV aponta quando ele para ${no.tipo === "BERCO" ? "no berço" : "na estação"}.</p>
                        <div class="editor-orientacao">
                            ${[[90, "↑"], [0, "→"], [270, "↓"], [180, "←"]].map(([a, s]) => `<button class="btn ${no.orientacaoChegada === a ? "ativo" : ""}" data-acao="orientacao" data-valor="${a}">${s} ${a}°</button>`).join("")}
                            <input type="number" step="1" min="0" max="359" data-campo="noOrientacao" value="${no.orientacaoChegada ?? ""}">
                        </div>
                    </div>` : ""}
                ${campoNumero("Barreira neste ponto", "noBarreira", no.barreira || "", 10, "mm", 'min="0" placeholder="padrão do AGV"')}
                <p class="editor-texto suave">Use quando o AGV para de frente para uma máquina (ex.: 300 mm). Mínimo ${Planta.LIMITES.barreiraMinima} mm.</p>
                <p class="editor-texto suave">${ligados} segmento(s) ligado(s).</p>
                ${planta.segmentos.filter(x => Planta.tipoSegmento(x) === "LINHA" && (x.a === no.id || x.b === no.id)).length === 2 ? `
                    <div class="editor-bloco">
                        <span class="editor-subtitulo">Curva para rebocador neste canto</span>
                        <p class="editor-texto suave">O comboio carregado não gira no ponto. A curva corta o canto; os outros Atta podem usar o canto ou a curva (o Eciton escolhe o mais rápido).</p>
                        <div class="editor-linha">
                            ${campoNumero("Raio", "cantoRaio", estado.raioCanto ?? 1.5, 0.1, "m", `min="${Planta.RAIO_MINIMO_CURVA}"`)}
                            <div class="editor-acoes compacto"><button class="btn btn-mini" data-acao="criarConcordancia">Criar curva</button></div>
                        </div>
                    </div>` : ""}
                <div class="editor-acoes"><button class="btn btn-mini btn-perigo" data-acao="excluir">Excluir ponto</button></div>`;
            return;
        }

        // Guia, módulos e ramal (0.16): o mesmo bloco para reta e curva
        const blocoModulos = s => `
                <div class="editor-bloco">
                    <span class="editor-subtitulo">Quem passa aqui</span>
                    ${campoSelect("Guia no chão", "segGuia", s.guia || "", [["", `Padrão da planta (${Planta.GUIAS[planta.guiaPadrao || "OPTICA"]})`]].concat(Object.entries(Planta.GUIAS)))}
                    <div class="editor-campo"><span>Só estes módulos</span>
                        <div class="editor-modelos">${["E", "G", "R", "T"].map(m => `<label class="config-chave"><input type="checkbox" data-campo="segModulo" data-modulo="${m}" ${(s.modulos || []).includes(m) ? "checked" : ""}><span>Atta ${m}</span></label>`).join("")}</div>
                        <small class="suave">Nenhum marcado: todos. Sem fita (LiDAR): só Atta -L passa.</small>
                    </div>
                    <label class="config-chave"><input type="checkbox" data-campo="segRamal" ${s.ramal ? "checked" : ""}><span>Ramal: quem volta daqui para a linha principal cede a vez</span></label>
                </div>`;

        if (sel.tipo === "segmento" && Planta.tipoSegmento(Planta.segmentoPorId(planta, sel.id)) === "CURVA") {
            const s = Planta.segmentoPorId(planta, sel.id);
            const g = Planta.geometriaCurva(planta, s);
            const d = Planta.descreverSegmento(planta, s, s.a);
            titulo.textContent = `Curva ${s.id}`;
            painel.innerHTML = `
                <p class="editor-texto"><strong>${esc(s.a)} → ${esc(s.b)}</strong> · ${Planta.arred(d.comprimento, 2)} m · sai a ${d.saida}°, chega a ${d.chegada}°</p>
                <p class="editor-texto suave">Fita em arco. O Atta segue a curva sem parar; na ponta onde a fita se divide ele segue a borda do lado certo (precisa de tag RFID no ponto).</p>
                <div class="editor-linha">
                    ${campoNumero("Raio", "segRaio", s.raio, 0.05, "m", `min="${Planta.RAIO_MINIMO_CURVA}"`)}
                    ${campoSelect("Vira para", "segLado", s.lado, [["ESQ", `esquerda (de ${s.a})`], ["DIR", `direita (de ${s.a})`]])}
                </div>
                ${g && g.raioPedido < g.corda / 2 - 0.001 ? `<div class="editor-aviso">O raio precisa ser pelo menos ${Planta.arred(g.corda / 2, 2)} m (metade da distância entre os pontos).</div>` : ""}
                ${campoSelect("Sentido", "segSentido", s.sentido, [["DUPLO", "Mão dupla"], ["A_PARA_B", `Só ${s.a} → ${s.b}`], ["B_PARA_A", `Só ${s.b} → ${s.a}`]])}
                ${campoNumero("Velocidade máx.", "segVelocidade", s.velocidadeMaxima || "", 0.005, "m/s", `min="0" max="${Planta.LIMITES.velocidadeMaxima}" placeholder="padrão"`)}
                ${blocoModulos(s)}
                <div class="editor-acoes">
                    <button class="btn btn-mini" data-acao="inverterSegmento">Inverter A/B</button>
                    <button class="btn btn-mini btn-perigo" data-acao="excluir">Excluir curva</button>
                </div>`;
            return;
        }

        if (sel.tipo === "segmento") {
            const s = Planta.segmentoPorId(planta, sel.id);
            const a = Planta.noPorId(planta, s.a), b = Planta.noPorId(planta, s.b);
            const L = Planta.comprimentoSegmento(planta, s);
            const lateral = Planta.tipoSegmento(s) === "LATERAL";
            const gemeo = Planta.segmentoGemeo(planta, s);
            const ang = Planta.anguloExato(a, b);
            const resto = ((ang % 45) + 45) % 45;
            const desvio = Math.min(resto, 45 - resto);
            const faixa = estado.ultimaFaixa && estado.ultimaFaixa.nova === s.id ? estado.ultimaFaixa : null;
            titulo.textContent = lateral ? `Troca lateral ${s.id}` : `Linha ${s.id}`;
            const vZona = Planta.velocidadeSegmento(planta, s);
            if (lateral) {
                const sugestao = Planta.sugestaoTrocaFaixa(L);
                painel.innerHTML = `
                    <p class="editor-texto"><strong>${esc(s.a)} ↔ ${esc(s.b)}</strong> · ${Planta.arred(L, 3)} m · ${Planta.anguloEntre(a, b)}°</p>
                    <p class="editor-texto suave">O AGV anda de lado entre as duas faixas, sem fita e sem girar, e encontra a outra linha pelo QTR (ou pela tag do ponto de chegada). Os sensores de distância não olham para o lado: o trecho é feito devagar.</p>
                    ${campoSelect("Sentido", "segSentido", s.sentido, [["DUPLO", "Nos dois sentidos"], ["A_PARA_B", `Só ${s.a} → ${s.b}`], ["B_PARA_A", `Só ${s.b} → ${s.a}`]])}
                    ${sugestao && sugestao.tipo !== "LATERAL" ? `<div class="editor-aviso">${esc(sugestao.texto)}</div>` : ""}
                    ${!Planta.lateralPerpendicular(planta, s) ? `<div class="editor-aviso">A troca lateral deve cruzar as duas faixas em 90°. Mova um dos pontos para ficar em frente ao outro.</div>` : ""}
                    <div class="editor-acoes"><button class="btn btn-mini btn-perigo" data-acao="excluir">Excluir troca lateral</button></div>`;
                return;
            }
            painel.innerHTML = `
                <p class="editor-texto"><strong>${esc(s.a)} → ${esc(s.b)}</strong> · ${Planta.arred(L, 3)} m · ${Planta.arred(ang, 1)}°</p>
                ${faixa ? `
                    <div class="editor-bloco destaque">
                        <span class="editor-subtitulo">Faixa paralela criada</span>
                        <p class="editor-texto">${esc(faixa.sugestao?.texto || "")}</p>
                        <div class="editor-acoes">
                            <button class="btn btn-mini ${faixa.sugestao?.tipo === "LATERAL" ? "btn-primario" : ""}" data-acao="ligarPontas" data-tipo="LATERAL">Ligar as pontas: troca lateral</button>
                            <button class="btn btn-mini ${faixa.sugestao?.tipo === "LINHA" ? "btn-primario" : ""}" data-acao="ligarPontas" data-tipo="LINHA">Ligar as pontas: retorno com fita</button>
                            <button class="btn btn-mini" data-acao="esquecerFaixa">Não ligar agora</button>
                        </div>
                    </div>` : ""}
                ${desvio > 0.05 && desvio < 5 ? `<div class="editor-aviso">Está a ${Planta.arred(desvio, 1)}° de ${Math.round(ang / 45) * 45 % 360}°: o AGV faria um giro pequeno à toa. <button class="btn btn-mini" data-acao="alinhar" data-id="${esc(s.id)}">Alinhar</button></div>` : ""}
                ${campoSelect("Sentido", "segSentido", s.sentido, [["DUPLO", "Mão dupla"], ["A_PARA_B", `Só ${s.a} → ${s.b}`], ["B_PARA_A", `Só ${s.b} → ${s.a}`]])}
                ${gemeo ? `<p class="editor-texto suave">Tem o sentido contrário em <a href="#" data-acao="selecionarSegmento" data-id="${esc(gemeo.id)}">${esc(gemeo.id)}</a> (mesma fita, com tags e velocidade próprias).</p>` : ""}
                <div class="editor-linha">
                    ${campoNumero("Velocidade máx.", "segVelocidade", s.velocidadeMaxima || "", 0.005, "m/s", `min="0" max="${Planta.LIMITES.velocidadeMaxima}" placeholder="padrão"`)}
                    ${campoNumero("Barreira", "segBarreira", s.barreira || "", 10, "mm", 'min="0" placeholder="padrão"')}
                </div>
                ${vZona && vZona !== s.velocidadeMaxima ? `<p class="editor-texto suave">Limitado a ${vZona} m/s por zona lenta.</p>` : ""}
                ${blocoModulos(s)}
                <div class="editor-bloco">
                    <span class="editor-subtitulo">Ramal (para o rebocador e para parar fora do corredor)</span>
                    <p class="editor-texto suave">Sai da linha em curva, corre paralelo e volta. Quem para no ramal deixa a linha principal livre; para voltar, cede a vez.</p>
                    <div class="editor-linha">
                        ${campoNumero("Começa a", "ramalDe", estado.ramal?.de ?? Planta.arred(Math.min(2, L / 4), 2), 0.1, "m", 'min="0.15"')}
                        ${campoNumero("Termina a", "ramalAte", estado.ramal?.ate ?? Planta.arred(Math.max(0.3, L - Math.min(2, L / 4)), 2), 0.1, "m", 'min="0.3"')}
                    </div>
                    <div class="editor-linha">
                        ${campoNumero("Afastamento", "ramalAfastamento", estado.ramal?.afastamento ?? 1.5, 0.1, "m", 'min="0.3"')}
                        ${campoNumero("Raio das curvas", "ramalRaio", estado.ramal?.raio ?? 1.5, 0.1, "m", `min="${Planta.RAIO_MINIMO_CURVA}"`)}
                    </div>
                    ${campoSelect("Lado", "ramalLado", estado.ramal?.lado ?? "ESQ", [["ESQ", `à esquerda de ${s.a}→${s.b}`], ["DIR", `à direita de ${s.a}→${s.b}`]])}
                    <p class="editor-texto suave">Distâncias medidas a partir de ${esc(s.a)} (o segmento tem ${Planta.arred(L, 2)} m).</p>
                    <div class="editor-acoes"><button class="btn btn-mini" data-acao="criarRamal">Criar ramal</button></div>
                </div>
                <div class="editor-bloco">
                    <span class="editor-subtitulo">Tags intermediárias (máx. ${Planta.LIMITES.checkpointsPorTrecho})</span>
                    <p class="editor-texto suave">Corrigem a odometria no meio do caminho. Distância medida a partir de ${esc(s.a)}.</p>
                    ${(s.tags || []).map((t, i) => `
                        <div class="editor-tag ${sel.tag === i ? "selecionada" : ""}" style="display:grid;grid-template-columns:1fr 110px 36px;gap:6px">
                            <input data-campo="tagRfid" data-indice="${i}" value="${esc(t.rfid)}" placeholder="ex.: 0A000000C1" maxlength="14" spellcheck="false" title="10 caracteres hexadecimais, como o AGV lê">
                            <div class="editor-com-unidade"><input type="number" step="0.01" min="0" max="${Planta.arred(L, 2)}" data-campo="tagDistancia" data-indice="${i}" value="${t.distancia}"><em>m</em></div>
                            <button class="btn btn-mini" data-acao="removerTag" data-indice="${i}" title="Remover tag" aria-label="Remover tag">✕</button>
                        </div>`).join("")}
                    <button class="btn btn-mini" data-acao="adicionarTag" ${(s.tags || []).length >= Planta.LIMITES.checkpointsPorTrecho ? "disabled" : ""}>+ Tag no meio</button>
                </div>
                <div class="editor-bloco">
                    <span class="editor-subtitulo">Dupla faixa</span>
                    <p class="editor-texto suave">Duas faixas paralelas de sentido único (ida e volta). A distância entre elas depende do espaço: até ${Planta.DISTANCIA_SUGESTAO_LATERAL} m o site sugere troca lateral; acima disso, retorno com fita.</p>
                    <div class="editor-linha">
                        ${campoNumero("Distância", "paralelaDistancia", estado.distanciaParalela ?? 0.5, 0.05, "m", `min="${Planta.LIMITES.lateralMinima}" id="editorDistanciaParalela"`)}
                        ${campoSelect("Lado", "paralelaLado", estado.ladoParalela ?? 1, [[1, `à esquerda de ${s.a}→${s.b}`], [-1, `à direita de ${s.a}→${s.b}`]])}
                    </div>
                    <div class="editor-acoes">
                        <button class="btn btn-mini" data-acao="criarParalela">Criar faixa paralela</button>
                        ${gemeo ? "" : `<button class="btn btn-mini" data-acao="criarGemeo" title="Segmento de sentido contrário sobre a mesma fita">+ Sentido contrário na mesma fita</button>`}
                    </div>
                </div>
                <div class="editor-acoes">
                    <button class="btn btn-mini" data-acao="inverterSegmento">Inverter A/B</button>
                    <button class="btn btn-mini btn-perigo" data-acao="excluir">Excluir linha</button>
                </div>`;
            return;
        }

        if (sel.tipo === "mancha") {
            const m = manchaPorChave(sel.id);
            if (m) { titulo.textContent = "Pendência do desenho"; painel.innerHTML = painelMancha(m); return; }
        }

        if (sel.tipo === "layout") {
            const o = planta.layout.find(x => x.id === sel.id);
            titulo.textContent = Planta.TIPOS_LAYOUT[o.tipo]?.nome || "Objeto";
            painel.innerHTML = `
                <div class="editor-linha">
                    <label class="editor-campo"><span>Tipo</span><select data-campo="objTipo">${opcoesBiblioteca(o.tipo)}</select></label>
                    ${campo("Nome", "objNome", o.nome || "", 'placeholder="Ex.: Prensa 3"')}
                </div>
                <div class="editor-linha">
                    ${campoNumero("Centro X", "objX", o.x, 0.01, "m")}
                    ${campoNumero("Centro Y", "objY", o.y, 0.01, "m")}
                </div>
                <div class="editor-linha">
                    ${campoNumero("Largura", "objLargura", o.largura, 0.05, "m", 'min="0.05"')}
                    ${campoNumero("Profundidade", "objProfundidade", o.profundidade, 0.05, "m", 'min="0.05"')}
                </div>
                <div class="editor-linha">
                    ${campoNumero("Rotação", "objRotacao", o.rotacao, 1, "°")}
                    <div class="editor-acoes compacto"><button class="btn btn-mini" data-acao="girarObjeto" data-valor="90">⟲ 90°</button><button class="btn btn-mini" data-acao="girarObjeto" data-valor="-90">⟳ 90°</button></div>
                </div>
                ${o.tipo === "ZONA_LENTA" ? campoNumero("Velocidade máx. na zona", "objVelocidade", o.velocidadeMaxima || "", 0.005, "m/s", `min="0" max="${Planta.LIMITES.velocidadeMaxima}"`) : ""}
                ${(Planta.TIPOS_LAYOUT[o.tipo]?.altura || 0) > 0 ? campoNumero("Altura (vista 3D)", "objAltura", o.altura || "", 0.1, "m", `min="0" placeholder="${Planta.TIPOS_LAYOUT[o.tipo].altura}"`) : ""}
                <p class="editor-texto suave">${esc(textoRegraObjeto(o))}</p>
                ${blocoIoObjeto(planta, o)}
                ${blocoHorario(o)}
                ${blocoParedeDemarcacao(planta, o)}
                ${(Planta.TIPOS_LAYOUT[o.tipo]?.altura || 0) > 0 || o.modelo3d ? blocoModelo3d(o) : ""}
                <div class="editor-acoes">
                    <button class="btn btn-mini" data-acao="duplicarObjeto">Duplicar</button>
                    <button class="btn btn-mini btn-perigo" data-acao="excluir">Excluir</button>
                </div>`;
        }
    }

    function aoMudarCampo(evento) {
        if (somenteLeitura()) { renderizarPropriedades(); return; }
        const alvo = evento.target;
        const nome = alvo.dataset.campo;
        if (!nome) return;
        const valor = alvo.value;
        const num = Number(valor);
        const planta = p();
        const sel = estado.selecao;

        if (nome === "escalaReal" || nome === "medidaReal") return;
        if (nome === "paralelaDistancia") { estado.distanciaParalela = num; return; }
        if (nome === "paralelaLado") { estado.ladoParalela = num; return; }
        // ferramentas de ramal e de canto (0.16): só guardam o valor até clicar em criar
        const chavesRamal = { ramalDe: "de", ramalAte: "ate", ramalAfastamento: "afastamento", ramalRaio: "raio", ramalLado: "lado" };
        if (chavesRamal[nome]) { estado.ramal = Object.assign({}, estado.ramal, { [chavesRamal[nome]]: nome === "ramalLado" ? valor : num }); return; }
        if (nome === "cantoRaio") { estado.raioCanto = num; return; }
        if (nome === "alinharEscala") { estado.alinhar = Object.assign({ pontos: [] }, estado.alinhar, { escala: alvo.checked }); return; }
        // 0.30: tipo escolhido para uma pendência ou camada (só guarda) e as opções da prévia de paredes
        if (nome === "manchaTipo") { estado.tipoMancha[alvo.dataset.id] = valor; renderizarPropriedades(); return; }
        if (nome === "manchaEspParede") { estado.tipoMancha["esp:" + alvo.dataset.id] = num; return; }
        if (nome === "camadaTodasTipo") { estado.tipoMancha["camada:" + alvo.dataset.indice] = valor; return; }
        if (nome === "grupoTipo") { const g = gruposPendencias(estado.cobertura.res || calcularCobertura())[Number(alvo.dataset.indice)]; if (g) estado.tipoMancha["grupo:" + g.chave] = valor; return; }
        if (nome === "paredeEspMin" || nome === "paredeEspMax" || nome === "paredeCompMin" || nome === "paredeEspDem") {
            const o = Object.assign({}, estado.previaParedes?.opcoes);
            o[{ paredeEspMin: "espMin", paredeEspMax: "espMax", paredeCompMin: "compMin", paredeEspDem: "espDemarcacao" }[nome]] = nome === "paredeCompMin" ? num : Math.max(0, num) / 100;
            acharParedes(o);
            return;
        }
        registrarDesfazer();

        switch (nome) {
            case "plantaNome": planta.nome = valor; break;
            case "plantaLargura": if (num >= 1) A().dimensoes.largura = num; break;
            case "plantaAltura": if (num >= 1) A().dimensoes.altura = num; break;
            case "plantaGrade": if (num >= 0.05) planta.grade = num; break;
            case "plantaFolga": if (num >= 0 && num <= 100) planta.folgaLateral = Planta.arred(num / 100, 2); break;
            case "fundoOpacidade": A().fundo.opacidade = num; break;
            case "desenhoOpacidade": A().desenho.opacidade = num; break;
            case "galpaoX": A().galpao3d.x = num || 0; break;
            case "galpaoY": A().galpao3d.y = num || 0; break;
            case "galpaoRotacao": A().galpao3d.rotacao = ((num || 0) % 360 + 360) % 360; break;
            case "galpaoEscala": if (num > 0) A().galpao3d.escala = num; break;
            case "desenhoX": A().desenho.x = num || 0; break;
            case "desenhoY": A().desenho.y = num || 0; break;
            case "desenhoRotacao": A().desenho.rotacao = ((num || 0) % 360 + 360) % 360; break;
            case "desenhoEscala": if (num > 0) { A().desenho.escala = num; if (typeof Escala !== "undefined") Escala.invalidar(planta); } break;
            case "camadaVisivel": A().desenho.camadas[Number(alvo.dataset.indice)].visivel = alvo.checked; break;
            case "camadaUso": A().desenho.camadas[Number(alvo.dataset.indice)].uso = valor; break;
            case "dispNome": { const d = (planta.dispositivos || []).find(x => x.id === alvo.dataset.id); if (d) d.nome = valor.trim().slice(0, 40); break; }
            case "dispAlarme": {
                const d = (planta.dispositivos || []).find(x => x.id === alvo.dataset.id);
                if (d) d.alarme = num >= 1 ? { entrada: num, nf: d.alarme ? d.alarme.nf : true } : null;
                break;
            }
            case "dispAlarmeNf": { const d = (planta.dispositivos || []).find(x => x.id === alvo.dataset.id); if (d && d.alarme) d.alarme.nf = valor === "nf"; break; }
            // 0.38: canais das missões
            case "sinalNome": case "sinalEntrada": case "sinalNf": case "saidaNome": case "saidaRele": case "saidaPulso": {
                const d = (planta.dispositivos || []).find(x => x.id === alvo.dataset.id);
                const lista = d && (nome.startsWith("sinal") ? d.sinais : d.saidas);
                const x = lista && lista[Number(alvo.dataset.i)];
                if (!x) break;
                if (nome === "sinalNome" || nome === "saidaNome") x.nome = valor.trim().slice(0, 32);
                else if (nome === "sinalEntrada") x.entrada = num || 0;
                else if (nome === "sinalNf") x.nf = alvo.checked;
                else if (nome === "saidaRele") x.rele = num || 0;
                else if (nome === "saidaPulso") x.pulso = Math.min(30000, Math.max(100, Math.round((num || 1) * 1000)));
                break;
            }
            // 0.29: o ambiente aberto
            case "ambNome": { const a = Planta.ambientePorId(planta, amb()); if (a && valor.trim()) { garantirAmbientes(planta); Planta.ambientePorId(planta, amb()).nome = valor.trim().slice(0, 40); } break; }
            case "ambTipo": garantirAmbientes(planta); Planta.ambientePorId(planta, amb()).tipo = valor === "area" ? "area" : "andar"; break;
            case "ambCota": garantirAmbientes(planta); Planta.ambientePorId(planta, amb()).cota = Planta.arred(num || 0, 2); break;
            case "ambX": garantirAmbientes(planta); Planta.ambientePorId(planta, amb()).x = Planta.arred(num || 0, 2); break;
            case "ambY": garantirAmbientes(planta); Planta.ambientePorId(planta, amb()).y = Planta.arred(num || 0, 2); break;
            case "fundoX": A().fundo.x = num; break;
            case "fundoY": A().fundo.y = num; break;
            case "fundoLargura":
                if (num > 0) {
                    A().fundo.altura = Planta.arred(A().fundo.altura * num / A().fundo.largura);
                    A().fundo.largura = num;
                }
                break;
        }

        if (sel?.tipo === "no") {
            const no = Planta.noPorId(planta, sel.id);
            switch (nome) {
                case "noId": if (!renomearNo(no.id, valor)) { estado.desfazer.pop(); renderizarPropriedades(); return; } break;
                case "noTipo":
                    no.tipo = valor;
                    if ((valor === "ESTACAO" || valor === "BERCO") && (no.orientacaoChegada === null || no.orientacaoChegada === undefined)) no.orientacaoChegada = 90;
                    if (valor === "ESTACAO") tornarEstacao(no);
                    if (valor !== "ESTACAO") {
                        if (valor !== "BERCO") no.orientacaoChegada = null;
                        delete no.estacao;
                        limparEstacoesVazias();
                    }
                    if (valor === "ELEVADOR") {
                        // 0.29: vira parada do elevador que ainda não tem parada neste ambiente
                        const livre = (planta.elevadores || []).find(e => !Planta.paradasDoElevador(planta, e.id).some(n => n !== no && Planta.ambienteDe(planta, n) === amb()));
                        no.elevador = livre ? livre.id : novoElevador(planta).id;
                        no.porta = Planta.paradasDoElevador(planta, no.elevador).find(n => n !== no)?.porta ?? 90;
                        no.rele = 0;
                    } else { delete no.elevador; delete no.porta; delete no.rele; }
                    Planta.sincronizarElevadores(planta);
                    break;
                case "elevId":
                    no.elevador = valor === "__novo" ? novoElevador(planta).id : valor;
                    Planta.sincronizarElevadores(planta);
                    break;
                case "elevNome": { const e = Planta.elevadorPorId(planta, no.elevador); if (e && valor.trim()) e.nome = valor.trim().slice(0, 40); break; }
                case "elevDispositivo": { const e = Planta.elevadorPorId(planta, no.elevador); if (e) e.dispositivo = valor; break; }
                case "elevEntPorta": { const e = Planta.elevadorPorId(planta, no.elevador); if (e) e.entPorta = Math.max(1, Math.min(4, num || 1)); break; }
                case "elevEspera": { const e = Planta.elevadorPorId(planta, no.elevador); if (e && num >= 1) e.esperaS = Math.min(600, num); break; }
                case "elevViagem": { const e = Planta.elevadorPorId(planta, no.elevador); if (e && num >= 1) e.viagemS = Math.min(120, num); break; }
                case "noRele": no.rele = Math.max(0, Math.min(4, Math.round(num) || 0)); break;
                case "estacaoId": if (!renomearEstacao(no.estacao, valor)) { estado.desfazer.pop(); renderizarPropriedades(); return; } break;
                case "estacaoENo": {
                    const antigo = no.id;
                    if (!renomearEstacao(no.estacao, valor) || !renomearNo(antigo, valor.trim())) { estado.desfazer.pop(); renderizarPropriedades(); return; }
                    break;
                }
                case "estacaoNome": { const e = Planta.estacaoPorId(planta, no.estacao); if (e) e.nome = valor.trim(); break; }
                case "estacaoFuncao": {
                    const e = Planta.estacaoPorId(planta, no.estacao);
                    if (e) { if (["supermercado", "expedicao", "vaga"].includes(valor)) e.funcao = valor; else delete e.funcao; e.funcaoVista = true; }   // 0.41: escolhida à mão: o assistente não pergunta
                    break;
                }
                case "estacaoMaquina": {
                    const e = Planta.estacaoPorId(planta, no.estacao);
                    if (e) {
                        if (valor) {
                            e.maquina = valor;
                            const o = planta.layout.find(x => x.id === valor);
                            if (o && !e.nome) e.nome = o.nome || Planta.TIPOS_LAYOUT[o.tipo]?.nome || o.id;
                        } else delete e.maquina;
                    }
                    break;
                }
                case "estacaoCarga": {
                    const e = Planta.estacaoPorId(planta, no.estacao);
                    if (e) {
                        if (Planta.CARGAS[valor]) e.carga = valor; else delete e.carga;
                        // modelos marcados de outro módulo não servem mais: saem
                        const mod = Planta.CARGAS[e.carga]?.modulo;
                        if (mod && e.modelos && typeof Modelos !== "undefined") {
                            const ok = e.modelos.filter(id => (Modelos.lista().find(m => m.id === id)?.modulo || mod) === mod);
                            if (ok.length) e.modelos = ok; else delete e.modelos;
                        }
                    }
                    break;
                }
                case "estacaoModelo": {
                    const e = Planta.estacaoPorId(planta, no.estacao);
                    if (e) {
                        const l = new Set(e.modelos || []);
                        if (alvo.checked) l.add(alvo.dataset.modelo); else l.delete(alvo.dataset.modelo);
                        if (l.size) e.modelos = [...l].sort(); else delete e.modelos;
                    }
                    break;
                }
                case "noEstacao":
                    if (Planta.estacaoPorId(planta, valor)) { no.estacao = valor; limparEstacoesVazias(); }
                    break;
                case "noNome": no.nome = valor.trim(); break;
                case "noX": no.x = num; break;
                case "noY": no.y = num; break;
                case "noRfid": no.rfid = Planta.normalizarRfid(valor); break;
                case "noOrientacao": no.orientacaoChegada = valor === "" ? null : Planta.normalizarAngulo(num); break;
                case "noBarreira": no.barreira = Math.max(0, Math.round(num) || 0); break;
                case "noCarregador": if (alvo.checked) no.carregador = true; else { delete no.carregador; delete no.carregaModelos; } break;
                case "noCarregaModelo": {
                    const l = new Set(no.carregaModelos || []);
                    if (alvo.checked) l.add(alvo.dataset.modelo); else l.delete(alvo.dataset.modelo);
                    if (l.size) no.carregaModelos = [...l].sort(); else delete no.carregaModelos;
                    break;
                }
            }
        }
        if (sel?.tipo === "segmento") {
            const s = Planta.segmentoPorId(planta, sel.id);
            const i = Number(alvo.dataset.indice);
            switch (nome) {
                case "segSentido": s.sentido = valor; break;
                case "segGuia": if (Planta.GUIAS[valor]) s.guia = valor; else delete s.guia; break;
                case "segModulo": {
                    const m = alvo.dataset.modulo;
                    const lista = new Set(s.modulos || []);
                    if (alvo.checked) lista.add(m); else lista.delete(m);
                    if (lista.size) s.modulos = ["E", "G", "R", "T"].filter(x => lista.has(x)); else delete s.modulos;
                    break;
                }
                case "segRamal": if (alvo.checked) s.ramal = true; else delete s.ramal; break;
                case "segRaio": if (num > 0) s.raio = Planta.arred(num); break;
                case "segLado": s.lado = valor === "DIR" ? "DIR" : "ESQ"; break;
                case "segVelocidade": s.velocidadeMaxima = Math.max(0, Math.min(Planta.LIMITES.velocidadeMaxima, num || 0)); break;
                case "segBarreira": s.barreira = Math.max(0, Math.round(num) || 0); break;
                case "tagRfid": s.tags[i].rfid = Planta.normalizarRfid(valor); break;
                case "tagDistancia": s.tags[i].distancia = Planta.arred(Math.max(0, num || 0)); break;
            }
        }
        if (sel?.tipo === "layout") {
            const o = planta.layout.find(x => x.id === sel.id);
            switch (nome) {
                case "objTipo": o.tipo = valor; break;
                case "objNome": o.nome = valor.trim(); break;
                case "objX": o.x = num; break;
                case "objY": o.y = num; break;
                case "objLargura": if (num > 0) o.largura = num; break;
                case "objProfundidade": if (num > 0) o.profundidade = num; break;
                case "objRotacao": o.rotacao = ((num % 360) + 360) % 360; break;
                case "objVelocidade": o.velocidadeMaxima = Math.max(0, Math.min(Planta.LIMITES.velocidadeMaxima, num || 0)); break;
                case "objAltura": if (num > 0) o.altura = Planta.arred(num, 2); else delete o.altura; break;
                case "objAjuste3d": o.ajuste3d = valor === "real" ? "real" : "caber"; break;
                // 0.19: Eciton I/O e horário
                case "ioDispositivo":
                    if (!valor) delete o.io;
                    else {
                        const porta = Planta.TIPOS_LAYOUT[o.tipo]?.regra === "PORTA";
                        o.io = Object.assign(porta ? { rele: 0, aberta: 0, fechada: 0, fechar: Planta.IO.fecharPadrao, abrirMax: Planta.IO.abrirMaxPadrao }
                                                   : { vermelho: 0, verde: 0, botao: 0, segurar: Planta.IO.segurarPadrao }, o.io || {}, { dispositivo: valor });
                    }
                    break;
                case "ioRele": case "ioAberta": case "ioFechada": case "ioVermelho": case "ioVerde": case "ioBotao":
                    if (o.io) o.io[nome.slice(2, 3).toLowerCase() + nome.slice(3)] = Math.max(0, Math.min(4, Math.round(num) || 0));
                    break;
                case "ioFechar": if (o.io) o.io.fechar = Math.max(1, Math.min(120, Math.round(num) || Planta.IO.fecharPadrao)); break;
                case "ioAbrirMax": if (o.io) o.io.abrirMax = Math.max(2, Math.min(120, Math.round(num) || Planta.IO.abrirMaxPadrao)); break;
                case "ioSegurar": if (o.io) o.io.segurar = Math.max(3, Math.min(600, Math.round(num) || Planta.IO.segurarPadrao)); break;
                case "horarioLigado":
                    if (alvo.checked) o.horario = o.horario || { de: "13:50", ate: "14:10", dias: [1, 2, 3, 4, 5] };
                    else delete o.horario;
                    break;
                case "horarioDe": case "horarioAte":
                    if (o.horario) { const h = Object.assign({}, o.horario, { [nome === "horarioDe" ? "de" : "ate"]: valor }); const n = Planta.normalizarHorario(h); if (n) o.horario = n; }
                    break;
                case "horarioDia":
                    if (o.horario) {
                        const d = Number(alvo.dataset.dia);
                        const dias = new Set(o.horario.dias);
                        if (alvo.checked) dias.add(d); else dias.delete(d);
                        if (dias.size) o.horario.dias = [...dias].sort();
                    }
                    break;
            }
        }
        alterado();
    }

    function aoClicarPainel(evento) {
        const botao = evento.target.closest("[data-acao]");
        if (!botao) return;
        const acao = botao.dataset.acao;
        if (somenteLeitura() && acao !== "selecionarNo" && acao !== "plantaPdf") return;
        const planta = p();
        const sel = estado.selecao;

        switch (acao) {
            // 0.29: ambientes e elevador
            case "abrirAmbiente": abrirAmbiente(botao.dataset.valor); return;
            case "novoAmbiente": { registrarDesfazer(); const id = criarAmbiente(botao.dataset.valor); alterado(); abrirAmbiente(id); ui.aviso("Ambiente criado. Importe o desenho dele (DXF ou imagem) e desenhe as linhas; entre andares, use pontos Elevador.", "info"); return; }
            case "removerAmbiente": {
                const a = Planta.ambientePorId(planta, amb());
                if (!a || a.id === Planta.ambientePrincipal(planta)) return;
                const n = planta.nos.filter(doAmbiente).length, o = planta.layout.filter(doAmbiente).length;
                ui.confirmar({ titulo: `Remover ${a.nome}?`, texto: n || o ? `Saem junto ${n} pontos (com as linhas e tags) e ${o} objetos deste ambiente.` : "O ambiente está vazio.", confirmar: "Remover", perigo: true }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    const ids = new Set(planta.nos.filter(doAmbiente).map(x => x.id));
                    planta.nos = planta.nos.filter(x => !ids.has(x.id));
                    planta.segmentos = planta.segmentos.filter(x => !ids.has(x.a) && !ids.has(x.b));
                    planta.layout = planta.layout.filter(x => !doAmbiente(x));
                    planta.ambientes = planta.ambientes.filter(x => x.id !== a.id);
                    limparEstacoesVazias();
                    Planta.sincronizarElevadores(planta);
                    alterado();
                    abrirAmbiente(Planta.ambientePrincipal(planta));
                });
                return;
            }
            case "portaElevador": { const no = Planta.noPorId(planta, sel.id); registrarDesfazer(); no.porta = Number(botao.dataset.valor); alterado(); return; }
            case "excluir": excluirSelecao(); return;
            case "selecionarNo": estado.selecao = { tipo: "no", id: botao.dataset.id }; desenharMapa(); renderizarPropriedades(); return;
            case "selecionarSegmento": evento.preventDefault(); estado.selecao = { tipo: "segmento", id: botao.dataset.id }; desenharMapa(); renderizarPropriedades(); return;
            case "novoAcesso": {
                const no = Planta.noPorId(planta, sel.id);
                estado.novoAcessoDe = no.estacao;
                selecionarFerramenta("ESTACAO");
                renderizarPropriedades();
                ui.aviso(`Clique no mapa onde fica o outro acesso da estação ${no.estacao}.`, "info");
                return;
            }
            case "cancelarAcesso": estado.novoAcessoDe = null; selecionarFerramenta("SELECIONAR"); renderizarPropriedades(); return;
            case "novoDispositivo": {
                registrarDesfazer();
                planta.dispositivos = planta.dispositivos || [];
                const id = Planta.proximoId(planta.dispositivos, "IO").replace(/^IO0(\d)$/, "IO$1");
                planta.dispositivos.push({ id, nome: "", alarme: null });
                // vindo do painel de um objeto: já liga a ele
                const o = sel?.tipo === "layout" ? planta.layout.find(x => x.id === sel.id) : null;
                if (o && ["PORTA", "FAIXA"].includes(Planta.TIPOS_LAYOUT[o.tipo]?.regra) && !o.io) {
                    o.io = Planta.TIPOS_LAYOUT[o.tipo].regra === "PORTA"
                        ? { dispositivo: id, rele: 1, aberta: 1, fechada: 0, fechar: Planta.IO.fecharPadrao, abrirMax: Planta.IO.abrirMaxPadrao }
                        : { dispositivo: id, vermelho: 0, verde: 0, botao: 0, segurar: Planta.IO.segurarPadrao };
                }
                ui.aviso(`Módulo ${id} criado. Ligue as portas e cruzamentos a ele e publique a planta: a configuração vai sozinha para o módulo.`, "sucesso");
                alterado();
                return;
            }
            case "novoCanal": case "removerCanal": {
                const d = (planta.dispositivos || []).find(x => x.id === botao.dataset.id);
                if (!d) return;
                registrarDesfazer();
                const tipo = botao.dataset.tipo === "saidas" ? "saidas" : "sinais";
                d[tipo] = d[tipo] || [];
                if (acao === "removerCanal") d[tipo].splice(Number(botao.dataset.i), 1);
                else {
                    const usados = new Set((planta.dispositivos || []).flatMap(x => (x.sinais || []).concat(x.saidas || []).map(c => c.id)));
                    const base = tipo === "sinais" ? "BTN" : "OUT";
                    let n = 1; while (usados.has(base + n)) n++;
                    d[tipo].push(tipo === "sinais" ? { id: base + n, nome: "", entrada: 0, nf: false } : { id: base + n, nome: "", rele: 0, pulso: 1000 });
                }
                alterado();
                return;
            }
            case "removerDispositivo": {
                const id = botao.dataset.id;
                const ligados = Planta.objetosIo(planta, id);
                ui.confirmar({ titulo: `Remover o módulo ${id}?`, texto: ligados.length ? `${ligados.length} objeto(s) ficam sem Eciton I/O (as portas deixam de abrir para os Atta).` : "Nada está ligado a ele.", confirmar: "Remover", perigo: true }).then(okRemover => {
                    if (!okRemover) return;
                    registrarDesfazer();
                    planta.dispositivos = (planta.dispositivos || []).filter(d => d.id !== id);
                    ligados.forEach(o => delete o.io);
                    alterado();
                });
                return;
            }
            case "criarPontosPorta": {
                registrarDesfazer();
                const r = Planta.criarPontosPorta(planta, sel.id);
                if (!r.sucesso) { estado.desfazer.pop(); ui.aviso(r.erro, "aviso"); return; }
                ui.aviso(`Pontos ${r.pontos.join(" e ")} criados dos dois lados da porta. Ponha uma tag RFID em cada um.`, "sucesso");
                alterado();
                return;
            }
            case "usarMaquina": {
                const no = Planta.noPorId(planta, sel.id), e = no && Planta.estacaoPorId(planta, no.estacao), o = planta.layout.find(x => x.id === botao.dataset.id);
                if (!e || !o) return;
                registrarDesfazer();
                e.maquina = o.id;
                if (!e.nome) e.nome = o.nome || Planta.TIPOS_LAYOUT[o.tipo]?.nome || o.id;
                alterado();
                return;
            }
            case "alinhar": {
                registrarDesfazer();
                const seg = Planta.segmentoPorId(planta, botao.dataset.id);
                // move o ponto com menos ligações
                const grau = id => planta.segmentos.filter(x => x.a === id || x.b === id).length;
                Planta.alinharSegmento(planta, seg.id, grau(seg.a) < grau(seg.b) ? seg.a : seg.b);
                alterado();
                return;
            }
            case "criarParalela": {
                const seg = Planta.segmentoPorId(planta, sel.id);
                const distancia = Number(document.getElementById("editorDistanciaParalela")?.value) || 0.5;
                const lado = Number(estado.ladoParalela ?? 1) || 1;
                registrarDesfazer();
                const r = Planta.criarFaixaParalela(planta, seg.id, distancia, lado);
                if (!r.sucesso) { estado.desfazer.pop(); ui.aviso(r.erro, "aviso"); return; }
                const [a2, b2] = r.pontos;
                estado.ultimaFaixa = { origem: seg.id, nova: r.segmento.id, pares: [[seg.a, a2.id], [seg.b, b2.id]], sugestao: r.sugestao };
                estado.selecao = { tipo: "segmento", id: r.segmento.id };
                alterado();
                return;
            }
            case "ligarPontas": {
                const f = estado.ultimaFaixa;
                if (!f) return;
                registrarDesfazer();
                const tipo = botao.dataset.tipo;
                const criados = [];
                f.pares.forEach(([x, y]) => {
                    const r = Planta.ligarFaixas(planta, x, y, tipo);
                    if (r.sucesso) criados.push(r.segmento.id);
                });
                estado.ultimaFaixa = null;
                ui.aviso(`${criados.length} ligação(ões) ${tipo === "LATERAL" ? "de troca lateral" : "com fita"} criada(s): ${criados.join(", ")}.`, "sucesso");
                alterado();
                return;
            }
            case "esquecerFaixa": estado.ultimaFaixa = null; renderizarPropriedades(); return;
            case "criarRamal": {
                const s = Planta.segmentoPorId(p(), estado.selecao?.id);
                if (!s) return;
                const L = Planta.comprimentoSegmento(p(), s);
                const painelAtual = document.getElementById("editorPropriedades");
                const ler = (campoNome, padrao) => { const x = Number(painelAtual?.querySelector(`[data-campo="${campoNome}"]`)?.value); return Number.isFinite(x) && x > 0 ? x : padrao; };
                const opcoes = {
                    de: ler("ramalDe", Math.min(2, L / 4)), ate: ler("ramalAte", L - Math.min(2, L / 4)),
                    afastamento: ler("ramalAfastamento", 1.5), raio: ler("ramalRaio", 1.5),
                    lado: painelAtual?.querySelector('[data-campo="ramalLado"]')?.value || "ESQ"
                };
                registrarDesfazer();
                const r = Planta.criarRamal(p(), s.id, opcoes);
                if (!r.sucesso) { estado.desfazer.pop(); ui.aviso(r.erro, "aviso"); return; }
                estado.ramal = null;
                estado.selecao = { tipo: "segmento", id: r.segmentos.find(x => x.tipo === "LINHA" && x.a === r.paralelo[0].id)?.id || r.segmentos[0].id };
                ui.aviso(`Ramal criado: ${r.comprimentoUtil} m paralelos para parar fora da linha. Ponha tags RFID nas duas bifurcações (${r.entrada.id} e ${r.saida.id}).`, "sucesso");
                alterado();
                return;
            }
            case "criarConcordancia": {
                const no = Planta.noPorId(p(), estado.selecao?.id);
                if (!no) return;
                const raio = Number(document.querySelector('#editorPropriedades [data-campo="cantoRaio"]')?.value) || estado.raioCanto || 1.5;
                registrarDesfazer();
                const r = Planta.criarCurvaConcordancia(p(), no.id, raio);
                if (!r.sucesso) { estado.desfazer.pop(); ui.aviso(r.erro, "aviso"); return; }
                estado.selecao = { tipo: "segmento", id: r.curva.id };
                ui.aviso(`Curva de ${Planta.arred(raio, 2)} m criada. Ponha tags RFID em ${r.pontos.map(x => x.id).join(" e ")} (onde a fita se divide).`, "sucesso");
                alterado();
                return;
            }
            case "criarGemeo": {
                const seg = Planta.segmentoPorId(planta, sel.id);
                registrarDesfazer();
                if (seg.sentido === "DUPLO") seg.sentido = "A_PARA_B";
                const gemeo = {
                    id: Planta.proximoId(planta.segmentos, "S"), tipo: "LINHA", a: seg.a, b: seg.b,
                    sentido: seg.sentido === "A_PARA_B" ? "B_PARA_A" : "A_PARA_B",
                    velocidadeMaxima: seg.velocidadeMaxima, barreira: seg.barreira, tags: []
                };
                planta.segmentos.push(gemeo);
                estado.selecao = { tipo: "segmento", id: gemeo.id };
                ui.aviso(`${gemeo.id} criado no sentido contrário de ${seg.id}. Use quando a ida e a volta precisam de tags ou velocidades diferentes.`, "info");
                alterado();
                return;
            }
            case "escolherImagem": document.getElementById("editorArquivoImagem")?.click(); return;
            case "escolherDxf": document.getElementById("editorArquivoDxf")?.click(); return;
            case "escolherGlbObjeto": estado.glbDestino = { tipo: "objeto", id: estado.selecao?.id }; document.getElementById("editorArquivoGlb")?.click(); return;
            case "escolherGlbGalpao": estado.glbDestino = { tipo: "galpao" }; document.getElementById("editorArquivoGlb")?.click(); return;
            case "removerGlbObjeto": {
                const o = p().layout.find(x => x.id === estado.selecao?.id);
                if (!o) return;
                registrarDesfazer(); delete o.modelo3d; delete o.ajuste3d; limparModelos3d(p()); alterado();
                return;
            }
            case "removerGlbGalpao": registrarDesfazer(); A().galpao3d = null; limparModelos3d(p()); alterado(); return;
            case "alinharDesenho": estado.alinhar = { pontos: [], escala: false }; estado.selecao = null; selecionarFerramenta("ALINHAR"); return;
            case "cancelarAlinhar": estado.alinhar = null; selecionarFerramenta("SELECIONAR"); return;
            case "recortarDesenho": recortarDesenho(); return;
            case "revisarDxf": estado.dxfRevisao = true; document.getElementById("editorArquivoDxf")?.click(); return;
            // 0.30: cobertura 3D e pendências
            case "coberturaLigar": estado.cobertura.ativa = true; desenharMapa(); renderizarPropriedades(); return;
            case "coberturaDesligar": estado.cobertura.ativa = false; if (sel?.tipo === "mancha") estado.selecao = null; desenharMapa(); renderizarPropriedades(); return;
            case "acharParedes": acharParedes(estado.previaParedes?.opcoes || estado.opcoesParedes || {}); return;
            case "cancelarParedes": estado.previaParedes = null; desenharMapa(); renderizarPropriedades(); return;
            case "gerarParedes": gerarParedes(); return;
            case "proximaPendencia": proximaPendencia(); return;
            case "manchaVirar": { const m = manchaPorChave(sel?.id); if (m) virarManchas([m], estado.tipoMancha[m.chave] || m.sugestao, true); return; }
            case "manchaParede": {
                const m = manchaPorChave(sel?.id);
                if (!m) return;
                const esp = (estado.tipoMancha["esp:" + m.chave] || 15) / 100;
                const ws = Cobertura.paredesDaMancha(m, esp, estado.cobertura.res);
                if (!ws.length) { ui.aviso("Esta pendência não tem traço reto de 1 m ou mais para virar parede.", "aviso"); return; }
                registrarDesfazer();
                ws.forEach(w => { const o = Object.assign({ id: Planta.proximoId(p().layout, "L") }, w); marcarAmbiente(o); p().layout.push(o); });
                estado.selecao = null;
                alterado();
                ui.aviso(`${ws.length} parede${ws.length > 1 ? "s" : ""} de ${Math.round(esp * 100)} cm (${metros(ws.reduce((a, w) => a + w.largura, 0))}).`, "sucesso");
                proximaPendencia(true);
                return;
            }
            case "padraoAplicar": { const pd = lerPadroes().find(x => x.nome === botao.dataset.valor); if (pd) aplicarPadrao(pd); return; }
            case "padraoApagar": gravarPadroes(lerPadroes().filter(x => x.nome !== botao.dataset.valor)); renderizarPropriedades(); return;
            case "padraoSalvar":
                ui.perguntar({ titulo: "Nome do padrão", texto: "Quem desenha assim (projetista, escritório, cliente). O próximo DXF com as mesmas camadas recebe as mesmas escolhas.", valor: A().desenho.padrao || "", confirmar: "Salvar" }).then(nome => {
                    nome = String(nome || "").trim().slice(0, 60);
                    if (!nome) return;
                    const pd = padraoDoDesenho(A().desenho, nome);
                    gravarPadroes([pd].concat(lerPadroes().filter(x => x.nome !== nome)));
                    A().desenho.padrao = nome;
                    alterado();
                    ui.aviso(`Padrão ${nome} guardado (${Object.keys(pd.camadas).length} camadas).`, "sucesso");
                });
                return;
            case "padraoExportar": {
                const blob = new Blob([JSON.stringify({ tipo: "eciton-padroes-camadas", versao: 1, padroes: lerPadroes() }, null, 1)], { type: "application/json" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = "padroes-de-camadas-eciton.json";
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                return;
            }
            case "padraoImportar": {
                const entrada = document.createElement("input");
                entrada.type = "file"; entrada.accept = "application/json,.json";
                entrada.addEventListener("change", () => {
                    const f = entrada.files && entrada.files[0];
                    if (!f) return;
                    f.text().then(t => {
                        const j = JSON.parse(t);
                        const novos = (Array.isArray(j) ? j : j.padroes || []).filter(x => x && typeof x.nome === "string" && x.camadas && typeof x.camadas === "object");
                        if (!novos.length) throw new Error("vazio");
                        const nomes = new Set(novos.map(x => x.nome));
                        gravarPadroes(novos.concat(lerPadroes().filter(x => !nomes.has(x.nome))));
                        ui.aviso(`${novos.length} padrão(ões) importado(s).`, "sucesso");
                        renderizarPropriedades();
                    }).catch(() => ui.aviso("Este arquivo não é um arquivo de padrões de camadas do Eciton.", "erro"));
                });
                entrada.click();
                return;
            }
            case "difIr": case "difCriar": case "difIgnorar": {
                const x = (estado.diferencas || []).find(q => q.chave === botao.dataset.valor);
                if (!x) return;
                if (acao === "difIr") { if (estado.mapa?.focar) estado.mapa.focar(x.x, x.y, 8); return; }
                registrarDesfazer();
                if (acao === "difCriar") {
                    const o = { id: Planta.proximoId(p().layout, "L"), tipo: "MAQUINA", nome: "Visto pelos Atta", x: x.x, y: x.y, largura: 1, profundidade: 1, rotacao: 0 };
                    marcarAmbiente(o);
                    p().layout.push(o);
                    estado.selecao = { tipo: "layout", id: o.id };
                    if (estado.mapa?.focar) estado.mapa.focar(x.x, x.y, 8);
                } else p().ignorarDiferencas = (p().ignorarDiferencas || []).concat(x.chave);
                alterado();
                return;
            }
            case "camadaParede": {
                const cam = A().desenho.camadas[Number(botao.dataset.valor)];
                if (!cam) return;
                registrarDesfazer();
                cam.uso = "paredes";
                alterado();
                ui.aviso(`Camada ${cam.nome}: cada linha dela é uma parede (no 2D, no 3D e para a fita).`, "info");
                return;
            }
            case "manchaIguais": { const m = manchaPorChave(sel?.id); if (m) virarManchas(Cobertura.iguais(estado.cobertura.res, m), estado.tipoMancha[m.chave] || m.sugestao); return; }
            case "grupoViram": { const g = grupoDoBotao(botao); if (g) virarManchas(g.lista, estado.tipoMancha["grupo:" + g.chave] || g.sugestao || "MAQUINA"); return; }
            case "grupoVer": {
                const g = grupoDoBotao(botao);
                if (!g) return;
                const atual = estado.selecao?.tipo === "mancha" ? g.lista.findIndex(m => m.chave === estado.selecao.id) : -1;
                const m = g.lista[(atual + 1) % g.lista.length];
                estado.selecao = { tipo: "mancha", id: m.chave };
                if (estado.mapa && estado.mapa.focar) estado.mapa.focar(m.cx, m.cy, Math.max(6, Math.max(m.w, m.h) * 3));
                desenharMapa(); renderizarPropriedades();
                return;
            }
            case "grupoSoDesenho": {
                const g = grupoDoBotao(botao);
                if (!g) return;
                registrarDesfazer();
                const d = A().desenho;
                d.ignorar = (d.ignorar || []).concat(g.lista.map(m => m.chave));
                estado.selecao = null;
                alterado();
                ui.aviso(`${g.lista.length} pendências marcadas como só desenho (Ctrl+Z desfaz).`, "sucesso");
                return;
            }
            case "manchaIgnorar": {
                const m = manchaPorChave(sel?.id);
                if (!m) return;
                registrarDesfazer();
                const d = A().desenho;
                d.ignorar = (d.ignorar || []).concat(m.chave);
                estado.selecao = null;
                alterado();
                proximaPendencia(true);
                return;
            }
            case "limparIgnoradas": registrarDesfazer(); delete A().desenho.ignorar; alterado(); return;
            case "camadaSoDesenho": case "camadaTemObjeto": {
                const cam = A().desenho.camadas[Number(botao.dataset.valor)];
                if (!cam) return;
                registrarDesfazer();
                cam.semObjeto = acao === "camadaSoDesenho";
                if (sel?.tipo === "mancha") estado.selecao = null;
                alterado();
                ui.aviso(acao === "camadaSoDesenho" ? `Camada ${cam.nome}: só desenho (não precisa de objeto 3D).` : `Camada ${cam.nome}: o que estiver nela sem objeto volta a aparecer como pendência.`, "info");
                return;
            }
            case "camadaTodasViram": {
                const c = Number(botao.dataset.valor);
                const lista = (estado.cobertura.res?.manchas || []).filter(m => m.c === c && m.tipo === "objeto");
                if (!lista.length) { ui.aviso("Nesta camada só sobraram linhas compridas ou áreas grandes: confira uma a uma.", "aviso"); return; }
                virarManchas(lista, estado.tipoMancha["camada:" + c] || "MAQUINA");
                return;
            }
            case "ocultarRevisao": estado.revisao = null; desenharMapa(); renderizarPropriedades(); return;
            case "areaDoDesenho": {
                const d = A().desenho;
                if (!d) return;
                registrarDesfazer();
                const cantos = [[0, 0], [d.largura, 0], [0, d.altura], [d.largura, d.altura]].map(([x, y]) => Dxf.paraPlanta(d, x, y));
                const minX = Math.min(...cantos.map(c => c.x)), minY = Math.min(...cantos.map(c => c.y));
                if (minX < 0 || minY < 0) { d.x -= Math.min(0, minX); d.y -= Math.min(0, minY); }
                A().dimensoes.largura = Planta.arred(Math.max(...cantos.map(c => c.x)) - Math.min(0, minX), 2);
                A().dimensoes.altura = Planta.arred(Math.max(...cantos.map(c => c.y)) - Math.min(0, minY), 2);
                estado.mapa.ajustar();
                alterado();
                return;
            }
            case "removerDesenho":
                ui.confirmar({ titulo: "Remover o desenho do CAD?", texto: "Os pontos, linhas e objetos continuam onde estão.", confirmar: "Remover", perigo: true }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    A().desenho = null;
                    alterado();
                });
                return;
            case "ferramentaEscala": selecionarFerramenta("ESCALA"); return;
            case "conferirMedida": {
                const [a, b] = estado.medida;
                const real = Number(document.getElementById("editorMedidaReal")?.value);
                const medido = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
                if (!(real > 0) || !(medido > 0)) return;
                const dif = (medido - real) / real;
                if (Math.abs(dif) <= 0.01) {
                    registrarDesfazer();
                    Escala.confirmar(p(), "medida", `Medir: ${Planta.arred(medido, 2)} m na planta, ${Planta.arred(real, 2)} m no local`);
                    alterado();
                    ui.aviso(`Bateu (${(dif * 100).toFixed(1).replace(".", ",")} %). Escala confirmada.`, "sucesso");
                    renderizarPropriedades();
                    return;
                }
                ui.confirmar({ titulo: "A planta está fora de escala", texto: `Na planta: ${Planta.arred(medido, 3)} m; no local: ${Planta.arred(real, 3)} m (${(dif * 100).toFixed(1).replace(".", ",")} %). Corrigir a planta inteira (pontos, objetos, tags, imagem e DXF) por esta medida?`, confirmar: "Corrigir a escala" }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    escalarTudo(real / medido, a);
                    Escala.confirmar(p(), "medida", `corrigida pela medida de ${Planta.arred(real, 2)} m no local`);
                    estado.medida = [];
                    estado.mapa.ajustar();
                    alterado();
                    renderizarPropriedades();
                });
                return;
            }
            case "interpretarDxf":
                interpretarDesenho();
                return;
            case "escalaConfirmar":
                Escala.perguntarConfirmacao(p()).then(ok => { if (ok) { alterado(); renderizarPropriedades(); } });
                return;
            case "escalaDesconfirmar":
                registrarDesfazer();
                Escala.invalidar(p());
                alterado();
                renderizarPropriedades();
                return;
            case "escalaLimparMedicoes":
                Escala.limparMedicoes();
                renderizarPropriedades();
                return;
            case "cancelarEscala": selecionarFerramenta("SELECIONAR"); return;
            // 0.32: voltar ao painel da planta sem mudar nada (pendência, objeto, escala, medir)
            case "voltarPlanta": voltarParaPlanta(); return;
            case "virarDemarcacao": case "virarParede": {
                const o = planta.layout.find(x => x.id === estado.selecao?.id);
                if (o) trocarParedeDemarcacao([o], acao === "virarDemarcacao");
                return;
            }
            case "finasViramDemarcacao": trocarParedeDemarcacao(paredesFinas(planta), true); return;
            case "acharAreas": acharAreas(); return;
            case "plantaPdf": {
                if (typeof PlantaPdf === "undefined") return;
                const emp = window.Nuvem && Nuvem.empresa && Nuvem.empresa() ? Nuvem.empresa().nome : "";
                PlantaPdf.abrir(p(), { formato: botao.dataset.valor || "A3", ambiente: amb(), empresa: emp, rascunho: true });
                return;
            }
            case "proximaFolga": {
                const lista = Planta.folgasLaterais(planta, { larguraAtta: larguraFrota() });
                if (!lista.length) { ui.aviso("Nenhuma fita perto demais de um objeto.", "sucesso"); return; }
                estado.folgaIndice = ((estado.folgaIndice ?? -1) + 1) % lista.length;
                const f = lista[estado.folgaIndice];
                estado.marcaFolga = f;
                estado.selecao = { tipo: "segmento", id: f.segmento };
                if (estado.mapa && estado.mapa.focar) estado.mapa.focar(f.x, f.y, 6);
                desenharMapa(); renderizarPropriedades();
                ui.aviso(f.msg, "aviso");
                return;
            }
            case "voltaViraDemarcacao": case "voltaViraParede": {
                const o = planta.layout.find(x => x.id === estado.selecao?.id);
                if (o) trocarParedeDemarcacao(aVolta(planta, o), acao === "voltaViraDemarcacao");
                return;
            }
            case "faixaLado":
                estado.faixaEmCima = !estado.faixaEmCima;
                atualizarFaixaEscala();
                return;
            case "escalaRecomecar":
                estado.escala = [];
                estado.escalaResultado = null;
                desenharMapa();
                renderizarPropriedades();
                return;
            case "escalaConferir": {
                const [a, b] = estado.escala;
                const real = Number(String(document.getElementById("editorEscalaReal")?.value || "").replace(",", "."));
                const medido = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
                if (!(real > 0) || !(medido > 0)) { ui.aviso("Escreva a medida do local em metros.", "aviso"); return; }
                const dif = (medido - real) / real;
                if (Math.abs(dif) <= 0.01) {
                    registrarDesfazer();
                    Escala.confirmar(p(), "medida", `${Planta.arred(medido, 2)} m na planta, ${Planta.arred(real, 2)} m no local`);
                    alterado();
                    ui.aviso(`Bateu (diferença de ${(dif * 100).toFixed(1).replace(".", ",")} %). Escala confirmada.`, "sucesso");
                    voltarParaPlanta();
                    return;
                }
                estado.escalaResultado = { real, dif };
                desenharMapa();
                renderizarPropriedades();
                return;
            }
            // 0.37: os Atta mediram de tag a tag e a planta está X % fora: corrige pelo fator deles
            case "escalaPelosAtta": {
                const a = Escala.analise();
                if (!a.fora || !(a.k > 0.5 && a.k < 2)) { ui.aviso("As medições dos Atta não pedem correção.", "info"); return; }
                const pct = ((a.k - 1) * 100).toFixed(1).replace(".", ",");
                ui.confirmar({ titulo: "Corrigir a escala pelos Atta?", texto: `Os Atta mediram ${a.n} trechos de tag a tag. Tudo no andar aberto muda de tamanho ${a.k > 1 ? "+" : ""}${pct} % (fator ${a.k.toFixed(3).replace(".", ",")}): pontos, linhas, objetos, o desenho e a área. Ctrl+Z desfaz. As medições recomeçam do zero.`, confirmar: "Corrigir" }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    escalarTudo(a.k, { x: 0, y: 0 });
                    Escala.confirmar(p(), "atta", `corrigida pelas medições dos Atta (fator ${a.k.toFixed(3)}, ${a.n} trechos)`);
                    Escala.limparMedicoes();
                    alterado();
                    estado.mapa.ajustar();
                    renderizarPropriedades();
                    ui.aviso(`Escala corrigida pelos Atta (${a.k > 1 ? "+" : ""}${pct} %). Publique para os Atta receberem as distâncias novas.`, "sucesso");
                });
                return;
            }
            case "escalaCorrigir": {
                const [a, b] = estado.escala;
                const r = estado.escalaResultado;
                if (!a || !b || !r) return;
                const medido = Math.hypot(b.x - a.x, b.y - a.y);
                registrarDesfazer();
                escalarTudo(r.real / medido, a);
                Escala.confirmar(p(), "medida", `corrigida pela medida de ${Planta.arred(r.real, 2)} m no local (estava ${Planta.arred(medido, 2)} m)`);
                alterado();
                ui.aviso(`Planta corrigida: ${Planta.arred(medido, 2)} m → ${Planta.arred(r.real, 2)} m. Escala confirmada (Ctrl+Z desfaz).`, "sucesso");
                voltarParaPlanta();
                estado.mapa.ajustar();
                return;
            }
            case "aplicarEscala": {
                const [a, b] = estado.escala;
                const real = Number(document.getElementById("editorEscalaReal")?.value);
                const medido = Math.hypot(b.x - a.x, b.y - a.y);
                if (!(real > 0) || !(medido > 0)) return;
                registrarDesfazer();
                escalarTudo(real / medido, a);
                // 0.25: corrigir por uma distância real medida também confirma a escala
                if (typeof Escala !== "undefined") Escala.confirmar(p(), "medida", `corrigida por uma distância de ${Planta.arred(real, 3)} m`);
                selecionarFerramenta("SELECIONAR");
                estado.mapa.ajustar();
                alterado();
                return;
            }
            case "areaDaImagem":
                registrarDesfazer();
                A().dimensoes.largura = Planta.arred(A().fundo.x + A().fundo.largura, 2);
                A().dimensoes.altura = Planta.arred(A().fundo.y + A().fundo.altura, 2);
                estado.mapa.ajustar();
                alterado();
                return;
            case "removerFundo":
                ui.confirmar({ titulo: "Remover a imagem de fundo?", texto: "Os pontos, linhas e objetos continuam onde estão.", confirmar: "Remover", perigo: true }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    A().fundo = null;
                    alterado();
                });
                return;
            case "descartarRascunho":
                ui.confirmar({ titulo: "Descartar as alterações?", texto: "O rascunho volta a ser igual à planta publicada.", confirmar: "Descartar", perigo: true }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    estado.rascunho = Planta.clonar(estado.publicada);
                    estado.selecao = null;
                    alterado();
                });
                return;
            case "plantaVazia":
                ui.confirmar({ titulo: "Começar uma planta vazia?", texto: "A planta publicada continua em uso até você publicar a nova.", confirmar: "Começar do zero", perigo: true }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    estado.rascunho = Planta.criarVazia();
                    estado.rascunho.revisao = estado.publicada.revisao;
                    estado.selecao = null;
                    estado.mapa.ajustar();
                    alterado();
                });
                return;
            case "plantaExemplo":
                ui.confirmar({ titulo: "Carregar a planta de exemplo?", texto: "O rascunho atual é trocado pelo galpão de exemplo. A planta publicada continua em uso até você publicar.", confirmar: "Carregar exemplo" }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    estado.rascunho = PlantaExemplo.planta();
                    estado.rascunho.revisao = estado.publicada.revisao;
                    estado.selecao = null;
                    estado.mapa.ajustar();
                    alterado();
                    if (estado.ganchos.aoCarregarExemplo) estado.ganchos.aoCarregarExemplo();
                });
                return;
            case "demonstracao":
                if (typeof Demonstracao !== "undefined") Demonstracao.carregar(true);
                return;
            case "plantaHotel":
                ui.confirmar({ titulo: "Carregar o hotel de exemplo?", texto: "O rascunho atual é trocado por um hotel de dois andares (Térreo e 1º andar) com um elevador comandado pelo Eciton I/O IO1. Publique e ligue o IO1 virtual em Dispositivos para ver o Atta virtual subir e descer (missões M201 e M202).", confirmar: "Carregar hotel" }).then(ok => {
                    if (!ok) return;
                    registrarDesfazer();
                    estado.rascunho = PlantaExemplo.hotel();
                    estado.rascunho.revisao = estado.publicada.revisao;
                    estado.selecao = null;
                    estado.ambiente = null;
                    if (estado.mapa) { estado.mapa.ambiente = null; estado.mapa.ajustar(); }
                    alterado();
                    if (estado.ganchos.aoCarregarHotel) estado.ganchos.aoCarregarHotel();
                });
                return;
            case "usarRfid": {
                const no = Planta.noPorId(planta, sel.id);
                registrarDesfazer();
                no.rfid = Planta.normalizarRfid(botao.dataset.rfid);
                alterado();
                return;
            }
            case "orientacao": {
                const no = Planta.noPorId(planta, sel.id);
                registrarDesfazer();
                no.orientacaoChegada = Number(botao.dataset.valor);
                alterado();
                return;
            }
            case "adicionarTag": {
                const s = Planta.segmentoPorId(planta, sel.id);
                registrarDesfazer();
                s.tags.push({ rfid: "", distancia: Planta.arred(Planta.comprimentoSegmento(planta, s) / 2, 2) });
                estado.selecao = { tipo: "segmento", id: s.id, tag: s.tags.length - 1 };
                alterado();
                return;
            }
            case "removerTag": {
                const s = Planta.segmentoPorId(planta, sel.id);
                registrarDesfazer();
                s.tags.splice(Number(botao.dataset.indice), 1);
                estado.selecao = { tipo: "segmento", id: s.id };
                alterado();
                return;
            }
            case "inverterSegmento": {
                const s = Planta.segmentoPorId(planta, sel.id);
                registrarDesfazer();
                const L = Planta.comprimentoSegmento(planta, s);
                [s.a, s.b] = [s.b, s.a];
                s.tags.forEach(t => { t.distancia = Planta.arred(L - t.distancia); });
                if (s.sentido === "A_PARA_B") s.sentido = "B_PARA_A";
                else if (s.sentido === "B_PARA_A") s.sentido = "A_PARA_B";
                if (s.tipo === "CURVA") s.lado = s.lado === "DIR" ? "ESQ" : "DIR";   // mesma curva vista do outro lado
                alterado();
                return;
            }
            case "girarObjeto": {
                const o = planta.layout.find(x => x.id === sel.id);
                registrarDesfazer();
                o.rotacao = (((o.rotacao + Number(botao.dataset.valor)) % 360) + 360) % 360;
                alterado();
                return;
            }
            case "duplicarObjeto": {
                const o = planta.layout.find(x => x.id === sel.id);
                registrarDesfazer();
                const copia = Object.assign({}, o, { id: Planta.proximoId(planta.layout, "L"), x: Planta.arred(o.x + planta.grade), y: Planta.arred(o.y - planta.grade) });
                planta.layout.push(copia);
                estado.selecao = { tipo: "layout", id: copia.id };
                alterado();
                return;
            }
        }
    }


    /* ========================================================
       VALIDACAO
       ======================================================== */

    function renderizarValidacao() {
        const lista = document.getElementById("editorValidacao");
        const resumo = document.getElementById("editorValidacaoResumo");
        if (!lista) return;
        const { erros, avisos } = estado.validacao;
        if (resumo) {
            resumo.textContent = erros.length ? `${erros.length} erro(s)` : avisos.length ? `${avisos.length} aviso(s)` : "Tudo certo";
            resumo.className = `pilula ${erros.length ? "vermelho" : avisos.length ? "ambar" : "verde"}`;
        }
        if (!erros.length && !avisos.length) {
            lista.innerHTML = `<p class="editor-texto suave">Nenhum problema encontrado.</p>`;
            return;
        }
        const alinhaveis = avisos.filter(a => a.alinhar);
        lista.innerHTML = (alinhaveis.length > 1 ? `<button class="btn btn-mini" data-alinhar-todos="1">Alinhar as ${alinhaveis.length} linhas tortas</button>` : "") +
            erros.map(e => `<div class="editor-problema erro" role="button" tabindex="0" data-alvo="${esc(e.alvo)}">${esc(e.msg)}</div>`).join("") +
            avisos.map(a => `<div class="editor-problema aviso" role="button" tabindex="0" data-alvo="${esc(a.alvo)}"><span>${esc(a.msg)}</span>${a.alinhar ? `<button class="btn btn-mini" data-alinhar="${esc(a.alvo)}">Alinhar</button>` : ""}</div>`).join("");
    }

    function alinharSegmentos(ids) {
        const planta = p();
        registrarDesfazer();
        const grau = id => planta.segmentos.filter(x => x.a === id || x.b === id).length;
        ids.forEach(id => {
            const seg = Planta.segmentoPorId(planta, id);
            if (seg) Planta.alinharSegmento(planta, seg.id, grau(seg.a) < grau(seg.b) ? seg.a : seg.b);
        });
        alterado();
    }

    function focarAlvo(id) {
        const planta = p();
        const estacao = Planta.estacaoPorId(planta, id);
        if (estacao && !Planta.noPorId(planta, id)) {
            const acesso = Planta.acessosDaEstacao(planta, id)[0];
            if (acesso) id = acesso.id;
        }
        if (Planta.noPorId(planta, id)) estado.selecao = { tipo: "no", id };
        else if (Planta.segmentoPorId(planta, id)) estado.selecao = { tipo: "segmento", id };
        else if (planta.layout.find(o => o.id === id)) estado.selecao = { tipo: "layout", id };
        else return;
        selecionarFerramenta("SELECIONAR");
    }


    /* ========================================================
       PUBLICAR, IMPORTAR, EXPORTAR, IMAGEM
       ======================================================== */

    async function publicar() {
        if (estado.estudo) return usarNoEstudo();
        if (typeof Licenca !== "undefined" && !Licenca.exigir("planta")) return;   // 0.35
        if (typeof Nuvem !== "undefined" && !Nuvem.exigir("administrar", "publicar a planta")) return;
        estado.validacao = Planta.validar(p(), { perfis: perfisDaFrota(), larguraAtta: larguraFrota() });
        renderizarValidacao();
        desenharMapa();
        if (!estado.validacao.valida) {
            ui.aviso(`A planta tem ${estado.validacao.erros.length} erro(s). Corrija antes de publicar (veja o painel Validação).`, "erro");
            return;
        }
        if (!semPublicar()) {
            ui.aviso("Não há alterações para publicar.", "info");
            return;
        }
        // 0.25: escala obrigatória e conferível
        if (typeof Escala !== "undefined" && !(await Escala.conferirAntesDePublicar(p()))) return;
        // 0.41: estações que pelo nome não parecem posto de linha (DXF, estudo, cópia, planta antiga)
        let jaConfirmou = false;
        if (typeof AssistenteFuncoes !== "undefined") {
            const r = await AssistenteFuncoes.revisar(p(), { publicar: true, antes: registrarDesfazer });
            if (r.aplicou === false) return;
            if (r.aplicou) { alterado(); jaConfirmou = true; if (r.mudou) ui.aviso(`${r.mudou} estaç${r.mudou === 1 ? "ão mudou" : "ões mudaram"} de função.`, "sucesso"); }
        }
        const avisos = estado.validacao.avisos.length ? `\n\n${estado.validacao.avisos.length} aviso(s) na validação (não impedem).` : "";
        if (!jaConfirmou && !(await ui.confirmar({
            titulo: `Publicar a revisão ${(estado.publicada.revisao || 0) + 1}?`,
            texto: "As próximas missões usam a planta nova. Missões já carregadas nos AGVs continuam com a revisão anterior." + avisos,
            confirmar: "Publicar"
        }))) {
            return;
        }
        const nova = Planta.clonar(p());
        nova.revisao = (estado.publicada.revisao || 0) + 1;
        estado.publicada = nova;
        estado.rascunho.revisao = nova.revisao;
        estado.avisosMigracao = [];
        salvarAgora();
        atualizarStatus();
        renderizarPropriedades();
        if (estado.ganchos.aoPublicar) estado.ganchos.aoPublicar(estado.publicada, { local: true });
        ui.aviso(`Planta publicada: revisão ${estado.publicada.revisao}.`, "sucesso");
    }

    function exportar() {
        const planta = p();
        const texto = JSON.stringify(planta, null, 2);
        const blob = new Blob([texto], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        const nome = (planta.nome || "planta").normalize("NFD").replace(/[^\w-]+/g, "_");
        a.href = url;
        a.download = `${nome}-rev${planta.revisao || 0}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function importarTexto(texto) {
        let dados;
        try {
            dados = JSON.parse(texto);
        } catch (erro) {
            ui.aviso("Arquivo inválido: não é um JSON.", "erro");
            return;
        }
        let planta;
        if (dados && (dados.versao === 2 || dados.versao === 3) && Array.isArray(dados.nos)) {
            planta = Planta.normalizar(dados);
        } else if (dados && Array.isArray(dados.pontos)) {
            const m = Planta.migrarV1(dados);
            planta = m.planta;
            estado.avisosMigracao = m.avisos;
        } else {
            ui.aviso("Arquivo não reconhecido como planta.", "erro");
            return;
        }
        registrarDesfazer();
        planta.revisao = estado.publicada.revisao;
        estado.rascunho = planta;
        estado.selecao = null;
        estado.mapa.ajustar();
        alterado();
    }

    // DXF (0.17): lê, simplifica e põe por baixo da planta, no canto (0, 0)
    async function importarDxf(arquivo) {
        if (arquivo.size > Dxf.LIMITE_BYTES) { ui.aviso(`DXF maior que ${Math.round(Dxf.LIMITE_BYTES / 1048576)} MB: apague o que não interessa (textos, cotas, detalhes) e exporte de novo.`, "erro"); return; }
        if (/\.dwg$/i.test(arquivo.name)) { ui.aviso("DWG não dá para ler no navegador. No AutoCAD: Salvar como › DXF (ou converta com o ODA File Converter, que é grátis).", "erro"); return; }
        try {
            // arquivo grande: lê em fluxo (a memória não cresce com o tamanho) e mostra o andamento
            const mbs = arquivo.size / 1048576;
            const aviso = mbs >= 8 ? ui.aviso(`Lendo o DXF (${mbs.toFixed(0)} MB)… pode levar alguns segundos. Não feche a página.`, "info") : null;
            const lido = await Dxf.lerArquivo(arquivo, {}, f => {
                const p = aviso && aviso.querySelector("p");
                if (p) p.textContent = `Lendo o DXF (${mbs.toFixed(0)} MB)… ${Math.round(f * 100)}%`;
            });
            if (aviso) aviso.remove();
            let d = Dxf.paraDesenho(lido, arquivo.name);
            // 0.28: o DXF tem cortes, legenda e detalhes longe da planta? sugere a área
            const sugestao = Dxf.sugerirRecorte ? Dxf.sugerirRecorte(d) : null;
            // 0.25: passo da escala (unidade e tamanho total em metros)
            const passo = typeof Escala !== "undefined" ? await Escala.passoDxf(d, sugestao) : { escala: 1, confirmada: false };
            if (!passo) { ui.aviso("Importação cancelada.", "info"); return; }
            // recorta ANTES de simplificar: o orçamento de pontos vai todo para a planta (mais detalhe)
            if (passo.recorte) d = Dxf.paraDesenho(lido, arquivo.name, { recorte: passo.recorte });
            registrarDesfazer();
            const planta = p();
            A().desenho = Planta.normalizarDesenho(d);
            A().desenho.avisos = d.avisos.concat(d.recorte ? [`Recortado: ${Planta.arred(d.largura, 1)} × ${Planta.arred(d.altura, 1)} de ${Planta.arred(d.recorte.original.largura, 1)} × ${Planta.arred(d.recorte.original.altura, 1)} (o resto do arquivo ficou de fora).`] : []);
            A().desenho.escala = Math.max(1e-4, passo.escala || 1);
            if (typeof Escala !== "undefined") {
                Escala.invalidar(planta);
                if (passo.confirmada) Escala.confirmar(planta, "dxf", `${passo.unidade}: ${Planta.arred(d.largura * passo.escala, 1)} × ${Planta.arred(d.altura * passo.escala, 1)} m`);
            }
            // 0.28: planta só com objetos gerados do DXF anterior: eles eram daquele desenho e saem
            // (interprete de novo); a planta fica do tamanho do desenho novo
            let geradosAntes = 0;
            const nosAqui = planta.nos.filter(doAmbiente), objsAqui = planta.layout.filter(doAmbiente);
            if (!nosAqui.length && objsAqui.length && objsAqui.every(o => o.origemDxf)) { geradosAntes = objsAqui.length; planta.layout = planta.layout.filter(o => !doAmbiente(o)); }
            // ambiente vazio: do tamanho do desenho
            if (!nosAqui.length && !planta.layout.some(doAmbiente)) {
                A().dimensoes.largura = Math.max(1, Planta.arred(d.largura * A().desenho.escala, 2));
                A().dimensoes.altura = Math.max(1, Planta.arred(d.altura * A().desenho.escala, 2));
            }
            estado.mapa.ajustar();
            alterado();
            const paredes = d.camadas.filter(c => c.uso === "paredes" && c.linhas).map(c => c.nome);
            // 0.25: oferece interpretar em 3D (sem travar a tela: um aviso com o botão)
            if ((d.objetos || []).length && typeof InterpretarPlanta !== "undefined") setTimeout(() => {
                const n = InterpretarPlanta.grupos(p()).reduce((t, g) => t + g.itens.length, 0);
                if (!n) return;
                const el = ui.aviso(`O desenho tem ${n} blocos e formas (máquinas, pilares, racks...). Dá para transformar em objetos 3D, que também viram obstáculo para a fita.`, "info");
                const b = document.createElement("button");
                b.type = "button"; b.className = "btn btn-mini toast-acao"; b.textContent = "Interpretar em 3D";
                b.addEventListener("click", () => { el.remove(); interpretarDesenho(); });
                el.querySelector("p")?.after(b);
            }, 400);
            ui.aviso(`Desenho importado: ${d.linhas.length} linhas em ${d.camadas.filter(c => c.linhas).length} camadas, ${Planta.arred(d.largura, 1)} × ${Planta.arred(d.altura, 1)} m (${d.unidade}).` +
                (geradosAntes ? ` Os ${geradosAntes} objetos gerados do desenho anterior saíram: use Interpretar em 3D de novo.` : "") +
                (paredes.length ? ` Camadas como parede: ${paredes.join(", ")}.` : " Marque as camadas de parede no painel da planta.") + (d.avisos.length ? " " + d.avisos.join(" ") : ""), "sucesso");
        } catch (e) {
            ui.aviso("Não foi possível ler o DXF: " + e.message, "erro");
        }
    }

    // 0.29: nova revisão do DXF sem perder o trabalho. A revisão entra no MESMO lugar
    // (as linhas que não mudaram votam no deslocamento: não depende da origem do
    // arquivo), na mesma área recortada, com o mesmo uso de cada camada. Mostra o
    // que entrou e o que saiu; os objetos gerados do DXF que continuam no lugar ficam
    // (com as suas correções), os novos são gerados e os que sumiram saem.
    async function atualizarDesenho(arquivo) {
        const d0 = A().desenho;
        if (!d0) return importarDxf(arquivo);
        if (arquivo.size > Dxf.LIMITE_BYTES) { ui.aviso(`DXF maior que ${Math.round(Dxf.LIMITE_BYTES / 1048576)} MB.`, "erro"); return; }
        if (/\.dwg$/i.test(arquivo.name)) { ui.aviso("DWG não dá para ler no navegador. No AutoCAD: Salvar como › DXF.", "erro"); return; }
        let lido, cheio, reg;
        try {
            const mbs = arquivo.size / 1048576;
            const aviso = mbs >= 8 ? ui.aviso(`Lendo a revisão (${mbs.toFixed(0)} MB)…`, "info") : null;
            lido = await Dxf.lerArquivo(arquivo, { fator: d0.fator }, f => { const q = aviso && aviso.querySelector("p"); if (q) q.textContent = `Lendo a revisão (${mbs.toFixed(0)} MB)… ${Math.round(f * 100)}%`; });
            if (aviso) aviso.remove();
            cheio = Dxf.paraDesenho(lido, arquivo.name, { fator: d0.fator });
            reg = Dxf.registrar(d0, cheio);
        } catch (e) { ui.aviso("Não foi possível ler o DXF: " + e.message, "erro"); return; }
        if (!reg || reg.confianca < 0.15) {
            const ok = await ui.confirmar({ titulo: "Não achei onde a revisão encaixa", texto: "Quase nenhuma linha comprida do desenho atual aparece na revisão (é outro arquivo, outra escala ou o desenho girou). Importar como desenho novo? Depois use “Alinhar por 2 pontos”.", confirmar: "Importar como novo" });
            if (ok) importarDxf(arquivo);
            return;
        }
        // monta a revisão na área r (sistema do arquivo novo) e confere com a atual
        const montar = r => {
            const novo = r ? Dxf.paraDesenho(lido, arquivo.name, { fator: d0.fator, recorte: r }) : cheio;
            // canto (0, 0) do novo, no sistema do desenho atual
            const base = { x: (novo.recorte ? novo.recorte.x0 : 0) + reg.dx, y: (novo.recorte ? novo.recorte.y0 : 0) + reg.dy };
            const borda = d0.recorte ? { x0: 0, y0: 0, x1: d0.largura, y1: d0.altura } : null;
            const dif = Dxf.diferencas(d0, novo, base.x, base.y, 20000, borda);
            return { novo, base, dif };
        };
        const areaAtual = d0.recorte ? { x0: -reg.dx, y0: -reg.dy, x1: d0.largura - reg.dx, y1: d0.altura - reg.dy } : null;
        let r = montar(areaAtual);
        // objetos gerados do DXF: os que continuam (mesmo bloco/forma no mesmo lugar) ficam
        const planta = p();
        const gerados = planta.layout.filter(o => o.origemDxf && doAmbiente(o));
        const casar = (rev) => {
            const pos = Dxf.paraPlanta(d0, rev.base.x, rev.base.y);
            const dPos = Object.assign({}, rev.novo, { x: pos.x, y: pos.y, rotacao: d0.rotacao || 0, escala: d0.escala || 1 });
            const chaveDe = o => o.f === "BLOCO" ? "b:" + o.b : `c:${o.c}|${o.f}`;
            const grade = new Map(), k = (x, y) => Math.round(x * 4) + "," + Math.round(y * 4);
            (rev.novo.objetos || []).forEach(o => { const w = Dxf.paraPlanta(dPos, o.x, o.y); const item = { o, w, chave: chaveDe(o), usado: false }; const kk = k(w.x, w.y); if (!grade.has(kk)) grade.set(kk, []); grade.get(kk).push(item); });
            const acha = g => {
                const [gx, gy] = [Math.round(g.x * 4), Math.round(g.y * 4)];
                for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const it of grade.get((gx + i) + "," + (gy + j)) || []) if (!it.usado && it.chave === g.origemDxf && Math.hypot(it.w.x - g.x, it.w.y - g.y) < 0.25) { it.usado = true; return it; }
                return null;
            };
            const ficam = [], sumiram = [];
            gerados.forEach(g => (acha(g) ? ficam : sumiram).push(g));
            const sobra = [...grade.values()].flat().filter(it => !it.usado).map(it => it.o);
            return { dPos, ficam, sumiram, sobra };
        };
        let c = casar(r);
        const fmt = n => n.toLocaleString("pt-BR");
        const escolha = await new Promise(resolver => {
            const fundo = document.createElement("div");
            fundo.className = "modal-overlay ativo";
            fundo.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="revTitulo" style="width:min(620px,100%)">
                <div class="modal-cabecalho"><div><h2 id="revTitulo">Atualizar o desenho</h2><span class="suave">${esc(d0.nome)} → ${esc(arquivo.name)}</span></div></div>
                <div class="modal-corpo">
                    <p class="editor-texto">A revisão encaixou no desenho atual (${Math.round(reg.confianca * 100)}% das linhas compridas conferem). Pontos, linhas, tags, estações e os seus objetos não mudam.</p>
                    <div class="revisao-resumo">
                        <div class="mais"><b>+${fmt(r.dif.novos.length)}</b><span class="suave">trechos novos</span></div>
                        <div class="menos"><b>−${fmt(r.dif.removidos.length)}</b><span class="suave">trechos que saíram</span></div>
                        <div><b>${fmt(r.dif.iguais)}</b><span class="suave">iguais</span></div>
                    </div>
                    ${gerados.length ? `<div class="editor-bloco"><span class="editor-subtitulo">Objetos gerados do DXF</span>
                        <p class="editor-texto">${fmt(c.ficam.length)} continuam no lugar (com as suas correções).</p>
                        <label class="config-chave"><input type="checkbox" data-r-gerar checked><span>Gerar os novos do desenho (${fmt(c.sobra.length)} blocos e formas, com as escolhas de antes)</span></label>
                        <label class="config-chave"><input type="checkbox" data-r-tirar ${c.sumiram.length ? "checked" : "disabled"}><span>Tirar os ${fmt(c.sumiram.length)} que sumiram do desenho</span></label></div>` : ""}
                    ${d0.recorte ? `<label class="config-chave"><input type="checkbox" data-r-area><span>A obra cresceu: escolher a área de novo</span></label>` : ""}
                </div>
                <div class="modal-acoes"><button type="button" class="btn" data-r="0">Cancelar</button><button type="button" class="btn btn-primario" data-r="1">Atualizar</button></div></div>`;
            document.body.appendChild(fundo);
            fundo.addEventListener("click", e => {
                const b = e.target.closest("[data-r]");
                if (!b) return;
                const v = b.dataset.r === "1" ? { gerar: Boolean(fundo.querySelector("[data-r-gerar]")?.checked), tirar: Boolean(fundo.querySelector("[data-r-tirar]")?.checked), area: Boolean(fundo.querySelector("[data-r-area]")?.checked) } : null;
                fundo.remove();
                resolver(v);
            });
        });
        if (!escolha) return;
        if (escolha.area && typeof AreaDesenho !== "undefined") {
            const area = await AreaDesenho.escolher(cheio);
            if (area) { r = montar(area); c = casar(r); }
        }
        registrarDesfazer();
        // camadas: o uso e a visibilidade de antes, pelo nome
        const usoAntes = new Map((d0.camadas || []).map(cm => [cm.nome, cm]));
        const novo = Planta.normalizarDesenho(Object.assign({}, r.novo, {
            x: c.dPos.x, y: c.dPos.y, rotacao: d0.rotacao || 0, escala: d0.escala || 1, opacidade: d0.opacidade,
            camadas: r.novo.camadas.map(cm => usoAntes.has(cm.nome) ? Object.assign({}, cm, { uso: usoAntes.get(cm.nome).uso, visivel: usoAntes.get(cm.nome).visivel },
                typeof usoAntes.get(cm.nome).semObjeto === "boolean" ? { semObjeto: usoAntes.get(cm.nome).semObjeto } : {}) : cm),
            // 0.30: pendências conferidas como "só desenho" continuam (mesma chave = mesmo lugar)
            ignorar: d0.ignorar
        }));
        novo.avisos = (r.novo.avisos || []).concat([`Revisão de ${new Date().toLocaleDateString("pt-BR")}: +${r.dif.novos.length} / −${r.dif.removidos.length} trechos.`]);
        A().desenho = novo;
        let gerou = 0, tirou = 0;
        if (escolha.tirar && c.sumiram.length) { const fora = new Set(c.sumiram); planta.layout = planta.layout.filter(o => !fora.has(o)); tirou = c.sumiram.length; }
        if (escolha.gerar && c.sobra.length && typeof InterpretarPlanta !== "undefined") {
            const tmp = Object.assign({}, Planta.vistaAmbiente(planta, amb()), { desenho: Object.assign({}, novo, { objetos: c.sobra }), layout: [] });
            const lista = InterpretarPlanta.grupos(tmp);
            InterpretarPlanta.gerar(tmp, lista, {}).forEach(o => { o.id = Planta.proximoId(planta.layout, "L"); marcarAmbiente(o); planta.layout.push(o); gerou++; });
        }
        // o desenho cresceu para fora da área do ambiente: a área cresce junto (só para cima/direita)
        const cantos = [[0, 0], [novo.largura, 0], [0, novo.altura], [novo.largura, novo.altura]].map(([x, y]) => Dxf.paraPlanta(novo, x, y));
        const maxX = Math.max(...cantos.map(q => q.x)), maxY = Math.max(...cantos.map(q => q.y)), minX = Math.min(...cantos.map(q => q.x)), minY = Math.min(...cantos.map(q => q.y));
        if (maxX > A().dimensoes.largura) A().dimensoes.largura = Planta.arred(maxX, 2);
        if (maxY > A().dimensoes.altura) A().dimensoes.altura = Planta.arred(maxY, 2);
        // diferenças no mapa (no sistema da planta)
        const naPlanta = t => { const a = Dxf.paraPlanta(d0, t[0], t[1]), b = Dxf.paraPlanta(d0, t[2], t[3]); return [a.x, a.y, b.x, b.y]; };
        estado.revisao = { amb: amb(), quando: new Date().toLocaleDateString("pt-BR"), novos: r.dif.novos.map(naPlanta), removidos: r.dif.removidos.map(naPlanta) };
        estado.mapa && estado.mapa.desenhar();
        alterado();
        ui.aviso(`Desenho atualizado: +${r.dif.novos.length} / −${r.dif.removidos.length} trechos.` + (gerou ? ` ${gerou} objetos novos.` : "") + (tirou ? ` ${tirou} objetos que sumiram saíram.` : "")
            + (minX < -0.5 || minY < -0.5 ? " Parte do desenho ficou antes do canto (0, 0): use “Ajustar a área ao desenho”." : "") + " Confira os erros de validação perto das mudanças.", "sucesso");
    }

    // 0.28: move a planta inteira (pontos, objetos, fundo, desenho, galpão 3D)
    function deslocarTudo(dx, dy) {
        const planta = p();
        const m = (o) => { if (o) { o.x = Planta.arred(o.x + dx, 3); o.y = Planta.arred(o.y + dy, 3); } };
        planta.nos.filter(doAmbiente).forEach(m);
        planta.layout.filter(doAmbiente).forEach(m);
        m(A().fundo); m(A().desenho); m(A().galpao3d);
    }

    // 0.28: recorta um desenho já importado na área escolhida e ajusta a planta a ela
    async function recortarDesenho() {
        const d0 = A().desenho;
        if (!d0 || typeof AreaDesenho === "undefined") return;
        const r = await AreaDesenho.escolher(d0);
        if (!r) return;
        let novo;
        try { novo = Dxf.recortar(d0, r); } catch (e) { ui.aviso(e.message, "erro"); return; }
        registrarDesfazer();
        const planta = p();
        // a área recortada, na planta
        const cantos = [[0, 0], [novo.largura, 0], [0, novo.altura], [novo.largura, novo.altura]].map(([x, y]) => Dxf.paraPlanta(novo, x, y));
        const minX = Math.min(...cantos.map(c => c.x)), minY = Math.min(...cantos.map(c => c.y));
        const maxX = Math.max(...cantos.map(c => c.x)), maxY = Math.max(...cantos.map(c => c.y));
        // objetos gerados do DXF que ficaram fora da área saem; os seus ficam
        const dentro = o => o.x >= minX - 0.01 && o.x <= maxX + 0.01 && o.y >= minY - 0.01 && o.y <= maxY + 0.01;
        const antes = planta.layout.length;
        planta.layout = planta.layout.filter(o => !o.origemDxf || !doAmbiente(o) || dentro(o));
        const tirados = antes - planta.layout.length;
        const foraNos = planta.nos.filter(n => doAmbiente(n) && !dentro(n)).length;
        A().desenho = Object.assign(Planta.normalizarDesenho(novo), { avisos: (d0.avisos || []).filter(a => !/^Recortado:/.test(a)).concat([`Recortado: ${Planta.arred(novo.largura, 1)} × ${Planta.arred(novo.altura, 1)} de ${Planta.arred(novo.recorte.original.largura, 1)} × ${Planta.arred(novo.recorte.original.altura, 1)}.`]) });
        deslocarTudo(-minX, -minY);
        A().dimensoes.largura = Math.max(1, Planta.arred(maxX - minX, 2));
        A().dimensoes.altura = Math.max(1, Planta.arred(maxY - minY, 2));
        estado.selecao = null;
        estado.mapa.ajustar();
        alterado();
        ui.aviso(`Planta recortada: ${Planta.arred(A().dimensoes.largura, 1)} × ${Planta.arred(A().dimensoes.altura, 1)} m.` + (tirados ? ` ${tirados} objetos gerados do DXF fora da área saíram.` : "")
            + (foraNos ? ` Atenção: ${foraNos} pontos ficaram fora da área.` : ""), foraNos ? "aviso" : "sucesso");
    }

    // 0.25: blocos e formas do DXF viram objetos do layout (3D e obstáculo)
    /* ---------------- 0.30: paredes pela geometria e pendências ---------------- */
    function acharParedes(opcoes = {}) {
        if (typeof Cobertura === "undefined" || !A().desenho) return;
        // as achadas antes saem da conta (vão ser trocadas)
        const v = vistaAtual();
        const semGeo = Object.assign({}, v, { layout: v.layout.filter(o => o.origemGeo !== "parede") });
        const semGeo2 = Object.assign({}, semGeo, { layout: semGeo.layout.filter(o => o.origemGeo !== "porta" && o.origemGeo !== "demarcacao") });
        const r = Cobertura.paredes(semGeo2, opcoes);
        // 0.31: as portas pelo arco de abertura (com as paredes novas)
        // 0.33: e com as linhas duplas finas: a que tem porta é divisória (parede), não faixa no chão
        const pt = Cobertura.portas(semGeo2, r.paredes.concat(r.demarcacoes || []));
        const sep = Cobertura.divisorias(r.demarcacoes || [], pt.portas);
        if (sep.paredes.length) {
            r.paredes = r.paredes.concat(sep.paredes);
            r.metros += sep.paredes.reduce((t, w) => t + w.largura, 0);
            r.demarcacoes = sep.demarcacoes;
            r.metrosDemarcacao = sep.demarcacoes.reduce((t, w) => t + w.largura, 0);
        }
        estado.opcoesParedes = opcoes;
        estado.previaParedes = { amb: amb(), lista: r.paredes, metros: r.metros, portas: pt.portas, demarcacoes: r.demarcacoes || [], metrosDem: r.metrosDemarcacao || 0, opcoes };
        if (!r.paredes.length && !pt.portas.length && !(r.demarcacoes || []).length) ui.aviso("Não achei linhas duplas com cara de parede nem arcos de porta neste desenho (com estas espessuras).", "aviso");
        desenharMapa();
        renderizarPropriedades();
    }
    function gerarParedes() {
        const pv = estado.previaParedes;
        if (!pv || pv.amb !== amb()) return;
        registrarDesfazer();
        const planta = p();
        const antes = planta.layout.filter(o => (o.origemGeo === "parede" || o.origemGeo === "porta" || o.origemGeo === "demarcacao") && doAmbiente(o)).length;
        planta.layout = planta.layout.filter(o => !((o.origemGeo === "parede" || o.origemGeo === "porta" || o.origemGeo === "demarcacao") && doAmbiente(o)));
        pv.lista.concat(pv.portas || [], pv.demarcacoes || []).forEach(w => {
            const o = { id: Planta.proximoId(planta.layout, "L"), tipo: w.tipo, nome: w.nome || "", x: w.x, y: w.y, largura: w.largura, profundidade: w.profundidade, rotacao: w.rotacao, origemGeo: w.origemGeo };
            marcarAmbiente(o);
            planta.layout.push(o);
        });
        estado.previaParedes = null;
        alterado();
        const np = (pv.portas || []).length, nd = (pv.demarcacoes || []).length;
        ui.aviso(`${pv.lista.length} paredes (${metros(pv.metros)})${np ? `, ${np} porta${np > 1 ? "s" : ""}` : ""}${nd ? ` e ${nd} demarcações de piso (${metros(pv.metrosDem)})` : ""} criadas${antes ? `, no lugar das ${antes} de antes` : ""}. Parede é obstáculo para a fita; porta e demarcação de piso não.`, "sucesso");
    }
    function virarManchas(lista, tipo, exato) {
        if (!lista.length || !Planta.TIPOS_LAYOUT[tipo]) return;
        registrarDesfazer();
        const planta = p();
        lista.forEach(m => {
            // 0.31: forma em L/T/U vira peças que seguem o contorno
            const objs = exato ? Cobertura.objetosDaMancha(m, tipo, { res: estado.cobertura.res }) : [Cobertura.objetoDaMancha(m, tipo)];
            objs.forEach(ob => {
                const o = Object.assign({ id: Planta.proximoId(planta.layout, "L") }, ob);
                marcarAmbiente(o);
                planta.layout.push(o);
            });
        });
        estado.selecao = null;
        alterado();
        ui.aviso(lista.length === 1 ? `Virou ${Planta.TIPOS_LAYOUT[tipo].nome.toLowerCase()}.` : `${lista.length} pendências viraram ${Planta.TIPOS_LAYOUT[tipo].nome.toLowerCase()}.`, "sucesso");
        proximaPendencia(true);
    }
    // a maior pendência que sobrou (depois da que está aberta), com a vista nela
    // 0.37: grupos de pendências iguais (2 ou mais), do maior para o menor
    function gruposPendencias(r) {
        const mapa = new Map();
        (r?.manchas || []).filter(m => m.tipo === "objeto").forEach(m => {
            let g = mapa.get(m.grupoForma);
            if (!g) mapa.set(m.grupoForma, g = { chave: m.grupoForma, lista: [], camada: m.camada, w: Planta.arred(Math.max(m.w, m.h), 1), h: Planta.arred(Math.min(m.w, m.h), 1), sugestao: m.sugestao, texto: m.texto || m.bloco || "" });
            g.lista.push(m);
        });
        return [...mapa.values()].filter(g => g.lista.length >= 2).sort((a, b) => b.lista.length - a.lista.length);
    }
    function grupoDoBotao(botao) { return gruposPendencias(estado.cobertura.res || calcularCobertura())[Number(botao.dataset.valor)]; }

    function proximaPendencia(silencioso) {
        if (!estado.cobertura.ativa) { estado.cobertura.ativa = true; }
        const r = calcularCobertura();
        const lista = (r?.manchas || []).filter(m => m.tipo !== "grande");
        if (!lista.length) {
            if (!silencioso) ui.aviso("Nenhuma pendência: tudo o que é coisa de verdade no desenho já tem objeto 3D.", "sucesso");
            renderizarPropriedades();
            return;
        }
        const atual = estado.selecao?.tipo === "mancha" ? lista.findIndex(m => m.chave === estado.selecao.id) : -1;
        const m = lista[(atual + 1) % lista.length];
        estado.selecao = { tipo: "mancha", id: m.chave };
        if (estado.mapa && estado.mapa.focar) estado.mapa.focar(m.cx, m.cy, Math.max(6, Math.max(m.w, m.h) * 3));
        desenharMapa();
        renderizarPropriedades();
    }

    function interpretarDesenho() {
        if (typeof InterpretarPlanta === "undefined" || !A().desenho) return;
        // 0.29: o desenho do ambiente aberto; os objetos ficam nele
        InterpretarPlanta.abrir(Planta.vistaAmbiente(p(), amb()), (novos, escolhas) => {
            registrarDesfazer();
            const planta = p();
            const antes = planta.layout.filter(o => o.origemDxf && doAmbiente(o)).length;
            planta.layout = planta.layout.filter(o => !(o.origemDxf && doAmbiente(o)));
            novos.forEach(o => { o.id = Planta.proximoId(planta.layout, "L"); marcarAmbiente(o); planta.layout.push(o); });
            if (escolhas) InterpretarPlanta.guardarPerfil(planta, escolhas);
            alterado();
            ui.aviso(`${novos.length} objetos criados a partir do desenho${antes ? ` (os ${antes} gerados antes foram trocados)` : ""}. Abra o 3D para ver.`, "sucesso");
        });
    }

    function importarImagem(arquivo) {
        const leitor = new FileReader();
        leitor.onload = () => {
            const img = new Image();
            img.onload = () => {
                const maximo = 2000;
                const f = Math.min(1, maximo / Math.max(img.width, img.height));
                const canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * f);
                canvas.height = Math.round(img.height * f);
                const ctx = canvas.getContext("2d");
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                const dados = canvas.toDataURL("image/jpeg", 0.78);
                registrarDesfazer();
                const planta = p();
                const largura = A().dimensoes.largura;
                const altura = Planta.arred(largura * canvas.height / canvas.width);
                A().fundo = { imagem: dados, x: 0, y: 0, largura, altura, opacidade: 0.55 };
                if (!planta.nos.some(doAmbiente) && !planta.layout.some(doAmbiente)) A().dimensoes.altura = Math.max(1, Planta.arred(altura, 2));
                estado.mapa.ajustar();
                alterado();
                selecionarFerramenta("ESCALA");
                const dica = document.getElementById("editorDica");
                if (dica) dica.textContent = "Imagem importada. Agora clique em dois pontos de distância conhecida para acertar a escala.";
            };
            img.onerror = () => ui.aviso("Não foi possível abrir a imagem.", "erro");
            img.src = leitor.result;
        };
        leitor.readAsDataURL(arquivo);
    }


    /* ========================================================
       INTERACAO COM O MAPA
       ======================================================== */

    function alvoDoEvento(evento) {
        const elemento = evento.target.closest("[data-tipo]");
        if (!elemento) return null;
        return { tipo: elemento.dataset.tipo, id: elemento.dataset.id, indice: elemento.dataset.indice };
    }

    function pontoAjustado(evento) {
        const m = estado.mapa.paraMundo(evento);
        if (evento.altKey) return { x: Planta.arred(m.x), y: Planta.arred(m.y) };
        const o = pontoDeObjeto(m);   // 0.25: pega ponto da planta / canto do DXF
        if (o) return o;
        return { x: arredondarGrade(m.x), y: arredondarGrade(m.y) };
    }

    // 0.25: snap de objeto — o ponto da planta ou o canto do DXF mais perto (até ~10 px)
    function pontoDeObjeto(m) {
        if (!estado.snap.objetos || !estado.mapa) return null;
        const raio = 10 / estado.mapa.pixelsPorMetro();
        const planta = p();
        let melhor = null, dist = raio;
        planta.nos.forEach(n => { const d = Math.hypot(n.x - m.x, n.y - m.y); if (d < dist) { dist = d; melhor = { x: n.x, y: n.y, de: "ponto " + n.id }; } });
        if (melhor) return melhor;
        if (A().desenho && typeof Dxf !== "undefined") {
            const v = Dxf.verticeMaisPerto(A().desenho, m.x, m.y, raio);
            if (v) { const w = Dxf.paraPlanta(A().desenho, v.x, v.y); return { x: Planta.arred(w.x, 3), y: Planta.arred(w.y, 3), de: "canto do DXF" }; }
        }
        return null;
    }

    function aoPressionar(evento) {
        if (evento.button !== 0) return;
        const alvo = alvoDoEvento(evento);
        const ferramenta = somenteLeitura() ? "SELECIONAR" : estado.ferramenta;
        const planta = p();
        const mundo = estado.mapa.paraMundo(evento);

        if (ferramenta === "SELECIONAR") {
            if (!alvo) return;   // o mapa cuida do arraste da vista
            if (alvo.tipo === "no" || alvo.tipo === "layout") {
                const objeto = alvo.tipo === "no" ? Planta.noPorId(planta, alvo.id) : planta.layout.find(o => o.id === alvo.id);
                estado.selecao = { tipo: alvo.tipo, id: alvo.id };
                if (!somenteLeitura()) {
                    estado.arrasto = { objeto, dx: objeto.x - mundo.x, dy: objeto.y - mundo.y, registrado: false, x0: evento.clientX, y0: evento.clientY };
                    estado.mapa.svg.setPointerCapture(evento.pointerId);
                }
            } else if (alvo.tipo === "segmento") {
                estado.selecao = { tipo: "segmento", id: alvo.id };
            } else if (alvo.tipo === "tag") {
                estado.selecao = { tipo: "segmento", id: alvo.id, tag: Number(alvo.indice) };
            } else if (alvo.tipo === "mancha") {
                estado.selecao = { tipo: "mancha", id: alvo.id };
            }
            desenharMapa();
            renderizarPropriedades();
            return;
        }

        if (ferramenta === "ESTACAO" || ferramenta === "REFERENCIA" || ferramenta === "ESPERA" || ferramenta === "BERCO" || ferramenta === "ELEVADOR") {
            const acessoDe = ferramenta === "ESTACAO" ? estado.novoAcessoDe : null;
            if (alvo?.tipo === "no") {
                const existente = Planta.noPorId(planta, alvo.id);
                if (acessoDe && existente && existente.tipo !== "ESTACAO") {
                    // transforma o ponto clicado em acesso da estação
                    registrarDesfazer();
                    existente.tipo = "ESTACAO";
                    existente.estacao = acessoDe;
                    existente.orientacaoChegada = Planta.acessosDaEstacao(planta, acessoDe)[0]?.orientacaoChegada ?? 90;
                    estado.novoAcessoDe = null;
                    selecionarFerramenta("SELECIONAR");
                }
                estado.selecao = { tipo: "no", id: alvo.id };
            } else {
                registrarDesfazer();
                let no = null;
                if (alvo?.tipo === "segmento") no = dividirSegmento(Planta.segmentoPorId(planta, alvo.id), mundo, ferramenta, acessoDe || undefined);
                if (!no) {
                    const pt = pontoAjustado(evento);
                    no = criarNo(ferramenta, pt.x, pt.y, acessoDe || undefined);
                }
                if (acessoDe) {
                    estado.novoAcessoDe = null;
                    selecionarFerramenta("SELECIONAR");
                    ui.aviso(`Acesso ${no.id} criado para a estação ${acessoDe}. Ajuste a orientação de chegada dele.`, "sucesso");
                }
                estado.selecao = { tipo: "no", id: no.id };
            }
            alterado();
            return;
        }

        if (ferramenta === "LATERAL") {
            if (alvo?.tipo !== "no") {
                ui.aviso("Clique num ponto que já existe (de preferência um cruzamento da faixa).", "aviso");
                return;
            }
            if (!estado.inicioLateral || estado.inicioLateral === alvo.id) {
                estado.inicioLateral = alvo.id;
                desenharMapa();
                return;
            }
            const a = Planta.noPorId(planta, estado.inicioLateral), b = Planta.noPorId(planta, alvo.id);
            const distancia = Math.hypot(b.x - a.x, b.y - a.y);
            if (distancia < Planta.LIMITES.lateralMinima || distancia > Planta.LIMITES.lateralMaxima) {
                ui.aviso(`A troca lateral precisa de ${Planta.LIMITES.lateralMinima} a ${Planta.LIMITES.lateralMaxima} m entre os pontos (aqui são ${Planta.arred(distancia, 2)} m). Para faixas mais afastadas, use um retorno com fita.`, "aviso");
                estado.inicioLateral = null;
                desenharMapa();
                return;
            }
            registrarDesfazer();
            const r = Planta.ligarFaixas(planta, a.id, b.id, "LATERAL");
            estado.inicioLateral = null;
            if (r.sucesso) {
                estado.selecao = { tipo: "segmento", id: r.segmento.id };
                const sugestao = Planta.sugestaoTrocaFaixa(distancia);
                if (sugestao && sugestao.tipo === "LINHA") ui.aviso(sugestao.texto, "aviso");
            }
            alterado();
            return;
        }

        if (ferramenta === "MEDIR") {
            const pt = pontoAjustado(evento);
            if (estado.medida.length >= 2) estado.medida = [];
            estado.medida.push(Object.assign({}, pt));
            desenharMapa();
            renderizarPropriedades();
            if (estado.medida.length === 2) setTimeout(() => document.getElementById("editorMedidaReal")?.select(), 30);
            return;
        }

        if (ferramenta === "SEGMENTO") {
            let no = null;
            let mudou = false;
            registrarDesfazer();
            if (alvo?.tipo === "no") {
                no = Planta.noPorId(planta, alvo.id);
            } else {
                if (alvo?.tipo === "segmento") no = dividirSegmento(Planta.segmentoPorId(planta, alvo.id), mundo, "REFERENCIA");
                if (!no) {
                    const pt = pontoAjustado(evento);
                    no = criarNo("REFERENCIA", pt.x, pt.y);
                }
                mudou = true;
            }
            if (estado.inicioSegmento && estado.inicioSegmento !== no.id) {
                const s = criarSegmento(estado.inicioSegmento, no.id);
                if (s) {
                    estado.selecao = { tipo: "segmento", id: s.id };
                    mudou = true;
                }
            }
            if (!mudou) estado.desfazer.pop();
            estado.inicioSegmento = no.id;
            alterado();
            return;
        }

        if (ferramenta === "TAG") {
            if (alvo?.tipo !== "segmento" && alvo?.tipo !== "tag") return;
            const s = Planta.segmentoPorId(planta, alvo.id);
            if ((s.tags || []).length >= Planta.LIMITES.checkpointsPorTrecho) {
                ui.aviso(`O segmento ${s.id} já tem ${Planta.LIMITES.checkpointsPorTrecho} tags intermediárias.`, "aviso");
                return;
            }
            registrarDesfazer();
            const proj = projetar(s, mundo);
            s.tags.push({ rfid: "", distancia: Planta.arred(Math.round(proj.distancia * 100) / 100, 2) });
            s.tags.sort((x, y) => x.distancia - y.distancia);
            estado.selecao = { tipo: "segmento", id: s.id, tag: s.tags.findIndex(t => t.rfid === "") };
            alterado();
            setTimeout(() => document.querySelector(`#editorPropriedades [data-campo="tagRfid"][data-indice="${estado.selecao.tag}"]`)?.focus(), 30);
            return;
        }

        if (ferramenta === "OBJETO") {
            const pt = pontoAjustado(evento);
            estado.retangulo = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
            estado.mapa.svg.setPointerCapture(evento.pointerId);
            return;
        }

        if (ferramenta === "ALINHAR") {
            const d = A().desenho;
            if (!d) return;
            const a = estado.alinhar || (estado.alinhar = { pontos: [], escala: false });
            const pegar = a.pontos.length % 2 === 0;
            if (pegar) {
                // um canto do desenho (coordenada dele), o mais perto do clique
                const v = Dxf.verticeMaisPerto(d, mundo.x, mundo.y, 20 / estado.mapa.pixelsPorMetro());
                if (!v) { ui.aviso("Clique em cima de uma linha do desenho (perto de um canto).", "aviso"); return; }
                a.pontos.push(v);
            } else {
                a.pontos.push(pontoAjustado(evento));
            }
            if (a.pontos.length === 4) {
                const [a1, b1, a2, b2] = a.pontos;
                try {
                    registrarDesfazer();
                    Object.assign(A().desenho, Dxf.alinharDoisPontos(A().desenho, a1, b1, a2, b2, a.escala));
                    ui.aviso(`Desenho alinhado (girou ${Planta.arred(A().desenho.rotacao, 1)}°${a.escala ? `, escala ${A().desenho.escala}` : ""}).`, "sucesso");
                    alterado();
                } catch (e) { ui.aviso(e.message, "aviso"); }
                estado.alinhar = null;
                selecionarFerramenta("SELECIONAR");
                return;
            }
            desenharMapa();
            renderizarPropriedades();
            return;
        }

        if (ferramenta === "ESCALA") {
            // 0.32: pega os cantos do desenho, como o Medir
            const pt = Object.assign({}, pontoAjustado(evento));
            if (estado.escala.length >= 2) { estado.escala = []; estado.escalaResultado = null; }
            estado.escala.push(pt);
            desenharMapa();
            renderizarPropriedades();
            if (estado.escala.length === 2) setTimeout(() => { const i = document.getElementById("editorEscalaReal"); if (i) { i.focus(); i.select(); } }, 30);
        }
    }

    function aoMover(evento) {
        if (estado.mapa.pincando) return;
        const mundo = estado.mapa.paraMundo(evento);
        estado.ponteiro = mundo;
        const coord = document.getElementById("editorCoord");
        if (coord) coord.textContent = `x ${Planta.arred(mundo.x, 2).toFixed(2)} m · y ${Planta.arred(mundo.y, 2).toFixed(2)} m`;

        if (estado.arrasto) {
            const a = estado.arrasto;
            if (!a.registrado) {
                if (Math.abs(evento.clientX - a.x0) + Math.abs(evento.clientY - a.y0) < 4) return;
                registrarDesfazer();
                a.registrado = true;
            }
            const x = mundo.x + a.dx, y = mundo.y + a.dy;
            a.objeto.x = evento.altKey ? Planta.arred(x) : arredondarGrade(x);
            a.objeto.y = evento.altKey ? Planta.arred(y) : arredondarGrade(y);
            desenharMapa();
            return;
        }
        if (estado.retangulo) {
            const pt = pontoAjustado(evento);
            estado.retangulo.x1 = pt.x;
            estado.retangulo.y1 = pt.y;
            desenharMapa();
            return;
        }
        if (estado.ferramenta === "SEGMENTO" && estado.inicioSegmento) desenharMapa();
        if (estado.ferramenta === "LATERAL" && estado.inicioLateral) desenharMapa();
        if (estado.ferramenta === "ESCALA" && estado.escala.length === 1) desenharMapa();
        if (estado.ferramenta === "MEDIR" && estado.medida.length === 1) desenharMapa();
        Ambiente.status();
    }

    function aoSoltar(evento) {
        if (estado.arrasto) {
            const moveu = estado.arrasto.registrado;
            estado.arrasto = null;
            try { estado.mapa.svg.releasePointerCapture(evento.pointerId); } catch (e) { /* ignora */ }
            if (moveu) alterado();
            return;
        }
        if (estado.retangulo) {
            const r = estado.retangulo;
            estado.retangulo = null;
            try { estado.mapa.svg.releasePointerCapture(evento.pointerId); } catch (e) { /* ignora */ }
            const tipo = estado.tipoObjeto;
            const padrao = Planta.TIPOS_LAYOUT[tipo];
            let largura = Math.abs(r.x1 - r.x0), profundidade = Math.abs(r.y1 - r.y0);
            let cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
            if (largura < 0.1 || profundidade < 0.1) {
                largura = padrao.largura;
                profundidade = padrao.profundidade;
                cx = r.x0;
                cy = r.y0;
            }
            registrarDesfazer();
            const o = {
                id: Planta.proximoId(p().layout, "L"), tipo, nome: "",
                x: Planta.arred(cx), y: Planta.arred(cy), largura: Planta.arred(largura), profundidade: Planta.arred(profundidade), rotacao: 0
            };
            if (tipo === "ZONA_LENTA") o.velocidadeMaxima = 0.8;   // 0.20: corredor com pessoas (o protótipo já anda abaixo disso)
            marcarAmbiente(o);
            p().layout.push(o);
            estado.selecao = { tipo: "layout", id: o.id };
            alterado();
            return;
        }
        // clique no vazio com a selecao: limpa a selecao (se nao foi arraste da vista)
        if (estado.ferramenta === "SELECIONAR" && !alvoDoEvento(evento) && !estado.mapa.ultimoArrasteMoveu && estado.selecao) {
            estado.selecao = null;
            desenharMapa();
            renderizarPropriedades();
        }
        estado.mapa.ultimoArrasteMoveu = false;
    }

    // Desenhos temporarios: linha em construcao, retangulo, medida de escala
    function sobreposicao(mapa, grupo, { Y, px, tema }) {
        const el = MapaSVG.el;
        // 0.30: prévia das paredes achadas pela geometria
        const pv = estado.previaParedes;
        if (pv && pv.amb === amb() && (pv.lista.length || (pv.portas || []).length || (pv.demarcacoes || []).length)) {
            const g = el("g", { "pointer-events": "none" }, grupo);
            (pv.demarcacoes || []).forEach(w => el("rect", { x: -w.largura / 2, y: -w.profundidade / 2, width: w.largura, height: w.profundidade, transform: `translate(${w.x},${Y(w.y)}) rotate(${-w.rotacao})`,
                fill: tema ? tema.amber : "#E08A00", stroke: tema ? tema.amber : "#E08A00", "stroke-width": 2, "vector-effect": "non-scaling-stroke", opacity: 0.95, "data-previa": "demarcacao" }, g));
            pv.lista.forEach(w => el("rect", { x: -w.largura / 2, y: -w.profundidade / 2, width: w.largura, height: w.profundidade, transform: `translate(${w.x},${Y(w.y)}) rotate(${-w.rotacao})`,
                fill: tema ? tema.texto : "#111", stroke: tema ? tema.accent : "#1E63C7", "stroke-width": 1, "vector-effect": "non-scaling-stroke", opacity: 0.9 }, g));
            (pv.portas || []).forEach(w => el("rect", { x: -w.largura / 2, y: -Math.max(w.profundidade, 0.25) / 2, width: w.largura, height: Math.max(w.profundidade, 0.25), transform: `translate(${w.x},${Y(w.y)}) rotate(${-w.rotacao})`,
                fill: tema ? tema.accent : "#1E63C7", "fill-opacity": 0.75, stroke: "none", "data-previa": "porta" }, g));
        }
        // 0.31: diferenças com a fábrica (parada por obstáculo sem objeto perto)
        if (estado.cobertura.ativa && (estado.diferencas || []).length) {
            const g = el("g", { "pointer-events": "none" }, grupo);
            estado.diferencas.forEach(x => {
                el("circle", { cx: x.x, cy: Y(x.y), r: px(11), fill: tema ? tema.red : "#D92D20", "fill-opacity": 0.85, stroke: "#fff", "stroke-width": px(2), "data-diferenca": x.chave }, g);
                const t = el("text", { x: x.x, y: Y(x.y) + px(4), "text-anchor": "middle", "font-size": px(12), "font-weight": 800, fill: "#fff" }, g);
                t.textContent = "!";
            });
        }
        // 0.30: pendências da cobertura (tracejado; clique para abrir)
        const res = estado.cobertura.ativa ? estado.cobertura.res : null;
        if (res && res.manchas.length) {
            const g = el("g", {}, grupo);
            const corM = tema ? tema.amber : "#E08A00";
            const sel = estado.selecao?.tipo === "mancha" ? estado.selecao.id : null;
            // de longe (planta inteira) o tracejado vira ruído: só o traço laranja e a escolhida
            const perto = mapa.pixelsPorMetro() >= 9;
            res.manchas.slice(0, 3000).forEach(m => {
                const atrs = { x: -m.w / 2 - 0.1, y: -m.h / 2 - 0.1, width: m.w + 0.2, height: m.h + 0.2, transform: `translate(${m.cx},${Y(m.cy)}) rotate(${-m.rotacao})` };
                const escolhida = m.chave === sel;
                if (perto || escolhida) el("rect", Object.assign({}, atrs, { fill: escolhida ? corM : "none", "fill-opacity": escolhida ? 0.18 : 0, stroke: corM, "stroke-width": escolhida ? 2.5 : 1.2, "stroke-dasharray": escolhida ? "none" : "5 4", "vector-effect": "non-scaling-stroke", "pointer-events": "none" }), g);
                // faixa invisível para o clique (só a borda: não tampa os objetos de dentro)
                el("rect", Object.assign({}, atrs, { fill: "none", stroke: "transparent", "stroke-width": 12, "vector-effect": "non-scaling-stroke", "pointer-events": "stroke", "data-tipo": "mancha", "data-id": m.chave, style: "cursor:pointer" }), g);
            });
        }
        // 0.29: diferenças da revisão do desenho (verde = entrou, vermelho tracejado = saiu)
        if (estado.revisao && estado.revisao.amb === amb()) {
            const caminho = lista => lista.slice(0, 8000).map(t => `M${t[0]},${Y(t[1])}L${t[2]},${Y(t[3])}`).join("");
            if (estado.revisao.removidos.length) el("path", { d: caminho(estado.revisao.removidos), fill: "none", stroke: tema ? tema.red : "#BE2B2B", "stroke-width": 2.5, "stroke-dasharray": "5 4", "vector-effect": "non-scaling-stroke", "pointer-events": "none", opacity: 0.85 }, grupo);
            if (estado.revisao.novos.length) el("path", { d: caminho(estado.revisao.novos), fill: "none", stroke: tema ? tema.green : "#11764F", "stroke-width": 3, "vector-effect": "non-scaling-stroke", "pointer-events": "none", opacity: 0.9 }, grupo);
        }
        const pt = estado.ponteiro;
        const cor = tema ? tema.accent : "#1E63C7";
        const corEscala = tema ? tema.tag : "#E09A1A";
        if (estado.ferramenta === "LATERAL" && estado.inicioLateral && pt) {
            const a = Planta.noPorId(p(), estado.inicioLateral);
            if (a) {
                el("line", { x1: a.x, y1: Y(a.y), x2: pt.x, y2: Y(pt.y), stroke: cor, "stroke-width": 2.5, "stroke-dasharray": "2 6", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, grupo);
                const L = Math.hypot(pt.x - a.x, pt.y - a.y);
                MapaSVG.pilula(grupo, (a.x + pt.x) / 2, Y((a.y + pt.y) / 2) - px(14), `lateral ${Planta.arred(L, 2)} m`, px, { fundo: tema?.accentSoft || "#E5EEFB", cor, tamanho: 10.5, altura: 18 });
            }
        }
        if (estado.ferramenta === "MEDIR" && estado.medida.length) {
            const [a, b] = estado.medida;
            const fim = b || pt;
            [a, b].filter(Boolean).forEach(q => el("circle", { cx: q.x, cy: Y(q.y), r: px(4.5), fill: "none", stroke: corEscala, "stroke-width": 2, "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, grupo));
            if (fim) {
                el("line", { x1: a.x, y1: Y(a.y), x2: fim.x, y2: Y(fim.y), stroke: corEscala, "stroke-width": 2, "stroke-dasharray": "8 4", "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, grupo);
                MapaSVG.pilula(grupo, (a.x + fim.x) / 2, Y((a.y + fim.y) / 2) - px(14), `${Planta.arred(Math.hypot(fim.x - a.x, fim.y - a.y), 3)} m`, px, { fundo: tema?.card || "#fff", cor: corEscala, tamanho: 11, altura: 20 });
            }
        }
        if (estado.ferramenta === "SEGMENTO" && estado.inicioSegmento && pt) {
            const a = Planta.noPorId(p(), estado.inicioSegmento);
            if (a && estado.comprimento) {   // 0.25: comprimento digitado: mostra onde o ponto vai cair
                const alvo = pontoPorComprimento(a, pt, Number(estado.comprimento.replace(",", ".")));
                if (alvo) {
                    el("circle", { cx: alvo.x, cy: Y(alvo.y), r: px(5), fill: cor, "pointer-events": "none" }, grupo);
                    MapaSVG.pilula(grupo, alvo.x, Y(alvo.y) - px(16), `${estado.comprimento} m ↵`, px, { fundo: tema?.accentSoft || "#E5EEFB", cor, tamanho: 11, altura: 20 });
                }
            }
            if (a) {
                el("line", { x1: a.x, y1: Y(a.y), x2: pt.x, y2: Y(pt.y), stroke: cor, "stroke-width": 2, "stroke-dasharray": "6 5", "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, grupo);
                const L = Math.hypot(pt.x - a.x, pt.y - a.y);
                const t = el("text", { x: (a.x + pt.x) / 2, y: Y((a.y + pt.y) / 2) - px(10), "font-size": px(11), fill: cor, "text-anchor": "middle", "pointer-events": "none", "font-family": "IBM Plex Mono, monospace" }, grupo);
                t.textContent = `${Planta.arred(L, 2)} m · ${Planta.anguloEntre(a, pt)}°`;
            }
        }
        if (estado.retangulo) {
            const r = estado.retangulo;
            el("rect", { x: Math.min(r.x0, r.x1), y: Y(Math.max(r.y0, r.y1)), width: Math.abs(r.x1 - r.x0), height: Math.abs(r.y1 - r.y0), fill: tema ? tema.accentSoft : "rgba(30,99,199,.12)", "fill-opacity": 0.6, stroke: cor, "stroke-width": 1, "stroke-dasharray": "4 3", "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, grupo);
        }
        if (estado.ferramenta === "ALINHAR" && estado.alinhar?.pontos?.length && A().desenho) {
            const d = A().desenho;
            estado.alinhar.pontos.forEach((q, i) => {
                const w = i % 2 === 0 ? Dxf.paraPlanta(d, q.x, q.y) : q;
                el("circle", { cx: w.x, cy: Y(w.y), r: px(6), fill: i % 2 === 0 ? corEscala : "none", stroke: corEscala, "stroke-width": 2, "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, grupo);
                if (i % 2 === 1) { const o = Dxf.paraPlanta(d, estado.alinhar.pontos[i - 1].x, estado.alinhar.pontos[i - 1].y); el("line", { x1: o.x, y1: Y(o.y), x2: w.x, y2: Y(w.y), stroke: corEscala, "stroke-width": 1.5, "stroke-dasharray": "5 4", "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, grupo); }
            });
        }
        if (estado.ferramenta === "ESCALA" && estado.escala.length) {
            const [a, b] = estado.escala;
            const fim = b || pt;
            [a, b].filter(Boolean).forEach(q => el("circle", { cx: q.x, cy: Y(q.y), r: px(5), fill: corEscala, "pointer-events": "none" }, grupo));
            if (fim) el("line", { x1: a.x, y1: Y(a.y), x2: fim.x, y2: Y(fim.y), stroke: corEscala, "stroke-width": 2, "vector-effect": "non-scaling-stroke", "pointer-events": "none" }, grupo);
        }
    }

    // 0.25: o ponto a L metros do início, na direção do mouse (ajustada a 15°; Shift = livre)
    function pontoPorComprimento(a, alvo, L, livre) {
        if (!(L > 0)) return null;
        let ang = Math.atan2((alvo?.y ?? a.y) - a.y, (alvo?.x ?? a.x + 1) - a.x);
        if (!livre) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
        return { x: Planta.arred(a.x + L * Math.cos(ang), 3), y: Planta.arred(a.y + L * Math.sin(ang), 3) };
    }
    function linhaPorComprimento(livre) {
        const planta = p();
        const a = Planta.noPorId(planta, estado.inicioSegmento);
        const L = Number(estado.comprimento.replace(",", "."));
        const pt = a && pontoPorComprimento(a, estado.ponteiro, L, livre);
        estado.comprimento = "";
        if (!pt) { desenharMapa(); return; }
        registrarDesfazer();
        const no = criarNo("REFERENCIA", pt.x, pt.y);
        const s = criarSegmento(a.id, no.id);
        if (s) estado.selecao = { tipo: "segmento", id: s.id };
        estado.inicioSegmento = no.id;
        alterado();
    }

    function aoTeclar(evento) {
        const tela = document.getElementById("controlePlanta");
        if (!tela || !tela.classList.contains("ativa")) return;
        if (somenteLeitura()) return;
        const emCampo = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "");
        if ((evento.ctrlKey || evento.metaKey) && evento.key.toLowerCase() === "z" && !emCampo) {
            evento.preventDefault();
            if (evento.shiftKey) refazerAcao(); else desfazer();
            return;
        }
        if ((evento.ctrlKey || evento.metaKey) && evento.key.toLowerCase() === "y" && !emCampo) {
            evento.preventDefault();
            refazerAcao();
            return;
        }
        if (emCampo || evento.ctrlKey || evento.metaKey || evento.altKey) return;
        // 0.25: F3 = snap de objeto (como no CAD), G = grade, F = ver tudo
        if (evento.key === "F3") { evento.preventDefault(); estado.snap.objetos = !estado.snap.objetos; ui.aviso(`Snap de objeto ${estado.snap.objetos ? "ligado" : "desligado"}.`, "info"); Ambiente.status(); return; }
        // 0.25: comprimento digitado enquanto desenha a linha (número + Enter)
        if (estado.ferramenta === "SEGMENTO" && estado.inicioSegmento) {
            if (/^[0-9]$/.test(evento.key) || ((evento.key === "," || evento.key === ".") && !/[.,]/.test(estado.comprimento))) {
                evento.preventDefault();
                estado.comprimento += evento.key;
                desenharMapa(); Ambiente.status();
                return;
            }
            if (estado.comprimento && evento.key === "Backspace") { evento.preventDefault(); estado.comprimento = estado.comprimento.slice(0, -1); desenharMapa(); Ambiente.status(); return; }
            if (estado.comprimento && evento.key === "Enter") { evento.preventDefault(); linhaPorComprimento(evento.shiftKey); return; }
            if (estado.comprimento && evento.key === "Escape") { estado.comprimento = ""; desenharMapa(); Ambiente.status(); return; }
        }
        if (evento.key.toLowerCase() === "g" && !evento.shiftKey) {
            estado.usarGrade = !estado.usarGrade;
            const c = document.getElementById("editorGrade"); if (c) c.checked = estado.usarGrade;
            Ambiente.status();
            return;
        }
        if (evento.key.toLowerCase() === "f" && !evento.shiftKey) { estado.mapa.ajustar(); return; }
        if (evento.key === "Escape") {
            if (estado.inicioSegmento || estado.inicioLateral || estado.escala.length || estado.medida.length || estado.novoAcessoDe) {
                estado.inicioSegmento = null;
                estado.inicioLateral = null;
                estado.novoAcessoDe = null;
                estado.escala = [];
                estado.medida = [];
                estado.escalaResultado = null;
                desenharMapa();
                renderizarPropriedades();
            } else if (estado.ferramenta === "SELECIONAR") {
                if (estado.selecao) voltarParaPlanta();   // 0.32: Esc também sai de uma pendência/objeto
            } else {
                selecionarFerramenta("SELECIONAR");
            }
            return;
        }
        if (evento.key === "Delete" || evento.key === "Backspace") {
            evento.preventDefault();
            excluirSelecao();
            return;
        }
        const ferramenta = Object.entries(FERRAMENTAS).find(([, f]) => f.tecla === evento.key.toLowerCase());
        if (ferramenta) selecionarFerramenta(ferramenta[0]);
    }


    /* ========================================================
       INICIO
       ======================================================== */

    function iniciar(ganchos = {}) {
        Object.assign(estado.ganchos, ganchos);
        carregar();
        Ambiente.abrirPeloEndereco();   // 0.25: aberto em outra aba (#planta-ambiente)
        estado.validacao = Planta.validar(estado.rascunho, { perfis: perfisDaFrota(), larguraAtta: larguraFrota() });
    }

    // Monta o mapa quando a tela aparece pela primeira vez
    function abrir() {
        const container = document.getElementById("editorMapa");
        if (!container) return;
        if (!estado.iniciado) {
            estado.iniciado = true;
            estado.mapa = MapaSVG.criar(container, { grade: true, editor: true, rastro: false, nome: "editor", notaEscala: true });
            estado.mapa.ferramentaAtiva = () => estado.ferramenta;
            estado.mapa.sobreposicao = sobreposicao;
            estado.mapa.aoMudarVista = () => Ambiente.atualizar();   // 0.25: réguas, minimapa e status
            // 0.29: abas dos andares no mapa = ambiente aberto no editor
            estado.mapa.aoTrocarAmbiente = id => { estado.ambiente = id; estado.selecao = null; estado.inicioSegmento = null; renderizarPropriedades(); desenharMapa(); };
            estado.mapa.ambiente = estado.ambiente;
            estado.mapa.definirPlanta(p());
            const svg = estado.mapa.svg;
            // 0.37: o segundo dedo encostou (pinça): o que o primeiro começou não vale
            estado.mapa.aoComecarPinca = () => {
                if (estado.arrasto && estado.arrasto.registrado) desfazer();
                estado.arrasto = null;
                estado.retangulo = null;
                desenharMapa();
            };
            svg.addEventListener("pointerdown", aoPressionar);
            svg.addEventListener("pointermove", aoMover);
            svg.addEventListener("pointerup", aoSoltar);
            svg.addEventListener("contextmenu", evento => {
                if (estado.inicioSegmento) {
                    evento.preventDefault();
                    estado.inicioSegmento = null;
                    desenharMapa();
                }
            });
            svg.addEventListener("dblclick", evento => {
                if (estado.ferramenta === "SEGMENTO") {
                    estado.inicioSegmento = null;
                    desenharMapa();
                }
                evento.preventDefault();
            });

            document.querySelectorAll("[data-ferramenta]").forEach(b => b.addEventListener("click", () => selecionarFerramenta(b.dataset.ferramenta)));
            const seletorObjeto = document.getElementById("editorTipoObjeto");
            if (seletorObjeto) seletorObjeto.innerHTML = opcoesBiblioteca(estado.tipoObjeto);
            document.getElementById("editorTipoObjeto")?.addEventListener("change", e => {
                estado.tipoObjeto = e.target.value;
                selecionarFerramenta("OBJETO");
            });
            document.getElementById("editorDesfazer")?.addEventListener("click", desfazer);
            document.getElementById("editorRefazer")?.addEventListener("click", refazerAcao);
            document.getElementById("editorAjustar")?.addEventListener("click", () => estado.mapa.ajustar());
            document.getElementById("editorZoomMais")?.addEventListener("click", () => estado.mapa.zoom(1 / 1.3));
            document.getElementById("editorZoomMenos")?.addEventListener("click", () => estado.mapa.zoom(1.3));
            document.getElementById("editorGrade")?.addEventListener("change", e => { estado.usarGrade = e.target.checked; });
            document.getElementById("editorPublicar")?.addEventListener("click", publicar);
            document.getElementById("editorAmbiente")?.addEventListener("click", () => Ambiente.alternar());
            document.getElementById("editorNovaAba")?.addEventListener("click", () => Ambiente.novaAba());
            document.getElementById("editorExportar")?.addEventListener("click", exportar);
            document.getElementById("editorFuncoes")?.addEventListener("click", () => raiz.EditorPlanta.sugerirFuncoes());
            document.getElementById("editorImportar")?.addEventListener("click", () => document.getElementById("editorArquivoJson")?.click());
            document.getElementById("editorImagem")?.addEventListener("click", () => document.getElementById("editorArquivoImagem")?.click());
            document.getElementById("editorArquivoJson")?.addEventListener("change", e => {
                const arquivo = e.target.files[0];
                if (arquivo) arquivo.text().then(importarTexto);
                e.target.value = "";
            });
            document.getElementById("editorArquivoImagem")?.addEventListener("change", e => {
                const arquivo = e.target.files[0];
                if (arquivo) importarImagem(arquivo);
                e.target.value = "";
            });
            document.getElementById("editorArquivoGlb")?.addEventListener("change", e => {
                const arquivo = e.target.files[0];
                if (arquivo) importarGlb(arquivo);
                e.target.value = "";
            });
            document.getElementById("editorArquivoDxf")?.addEventListener("change", e => {
                const arquivo = e.target.files[0];
                const revisao = estado.dxfRevisao && A().desenho;
                estado.dxfRevisao = false;
                if (arquivo) (revisao ? atualizarDesenho : importarDxf)(arquivo);
                e.target.value = "";
            });
            const painel = document.getElementById("editorPropriedades");
            painel?.addEventListener("change", aoMudarCampo);
            // 0.31: o bloco "Padrão de camadas" lembra se a pessoa abriu
            painel?.addEventListener("toggle", e => { if (e.target?.dataset?.detalhe === "padrao") estado.padraoAberto = e.target.open; }, true);
            painel?.addEventListener("click", aoClicarPainel);
            painel?.addEventListener("keydown", evento => {
                if (evento.key === "Enter" && evento.target.matches("input")) evento.target.blur();
            });
            document.getElementById("editorValidacao")?.addEventListener("click", evento => {
                const um = evento.target.closest("[data-alinhar]");
                if (um) { alinharSegmentos([um.dataset.alinhar]); return; }
                if (evento.target.closest("[data-alinhar-todos]")) {
                    alinharSegmentos(estado.validacao.avisos.filter(a => a.alinhar).map(a => a.alvo));
                    return;
                }
                const item = evento.target.closest("[data-alvo]");
                if (item) focarAlvo(item.dataset.alvo);
            });
            document.getElementById("editorValidacao")?.addEventListener("keydown", evento => {
                if (evento.key !== "Enter") return;
                const item = evento.target.closest("[data-alvo]");
                if (item) focarAlvo(item.dataset.alvo);
            });
            document.addEventListener("keydown", aoTeclar);
            selecionarFerramenta("SELECIONAR");
        } else {
            estado.mapa.definirPlanta(p());
        }
        Trava.aoAbrir();
        renderizarPropriedades();
        renderizarValidacao();
        atualizarStatus();
        requestAnimationFrame(() => estado.mapa.ajustado ? desenharMapa() : estado.mapa.ajustar());
    }

    /* ========================================================
       MODO ESTUDO (0.22): editar a planta de um prospect
       ========================================================
       O editor de sempre, com a planta do estudo no lugar da da empresa.
       A da empresa fica guardada: o resto do site (publicada(), o despacho,
       o Atta virtual) continua usando ela. "Publicar" vira "usar no estudo". */
    function modoEstudo(planta, opcoes = {}) {
        if (!estado.estudo) estado.estudo = { guardado: { rascunho: estado.rascunho, publicada: estado.publicada, desfazer: estado.desfazer, refazer: estado.refazer } };
        Object.assign(estado.estudo, { aoSalvar: opcoes.aoSalvar || (() => {}), aoSair: opcoes.aoSair || null, titulo: opcoes.titulo || "Planta do estudo" });
        estado.rascunho = Planta.normalizar(Planta.clonar(planta));
        estado.publicada = Planta.clonar(estado.rascunho);
        estado.desfazer = []; estado.refazer = []; estado.selecao = null; estado.inicioSegmento = null;
        estado.validacao = Planta.validar(estado.rascunho, { perfis: perfisDaFrota(), larguraAtta: larguraFrota() });
        faixaEstudo();
        if (estado.mapa) { estado.mapa.definirPlanta(p()); estado.mapa.ajustar(); renderizarPropriedades(); renderizarValidacao(); atualizarStatus(); }
    }
    function sairModoEstudo() {
        if (!estado.estudo) return;
        // o que ainda não foi para o estudo vai agora
        clearTimeout(estado.timerSalvar); clearTimeout(estado.estudo.timer);
        try { estado.estudo.aoSalvar(Planta.clonar(estado.rascunho), false); } catch (e) { console.error(e); }
        const g = estado.estudo.guardado, depois = estado.estudo.aoSair;
        estado.estudo = null;
        estado.rascunho = g.rascunho; estado.publicada = g.publicada; estado.desfazer = g.desfazer; estado.refazer = g.refazer; estado.selecao = null;
        estado.validacao = Planta.validar(estado.rascunho, { perfis: perfisDaFrota(), larguraAtta: larguraFrota() });
        faixaEstudo();
        if (estado.mapa) { estado.mapa.definirPlanta(p()); estado.mapa.ajustar(); renderizarPropriedades(); renderizarValidacao(); atualizarStatus(); }
        if (depois) depois();
    }
    function usarNoEstudo() {
        estado.validacao = Planta.validar(p(), { perfis: perfisDaFrota(), larguraAtta: larguraFrota() });
        renderizarValidacao();
        desenharMapa();
        const copia = Planta.clonar(p());
        estado.publicada = Planta.clonar(copia);
        try { estado.estudo.aoSalvar(copia, true); } catch (e) { console.error(e); }
        atualizarStatus();
        ui.aviso(estado.validacao.erros.length ? `Planta do estudo salva, com ${estado.validacao.erros.length} erro(s) de validação (a simulação roda; a implantação revisa).` : "Planta do estudo salva.", estado.validacao.erros.length ? "aviso" : "sucesso");
    }
    function faixaEstudo() {
        const tela = typeof document !== "undefined" ? document.getElementById("controlePlanta") : null;
        if (!tela) return;
        let f = document.getElementById("editorFaixaEstudo");
        if (!estado.estudo) { if (f) f.remove(); return; }
        if (!f) { f = document.createElement("div"); f.id = "editorFaixaEstudo"; f.className = "missao-dica ambar editor-faixa-estudo"; tela.prepend(f); }
        f.innerHTML = `<span><b>${String(estado.estudo.titulo).replace(/[&<>"']/g, "")}</b>: você está editando a planta do estudo, não a da empresa. "Publicar" guarda no estudo.</span> <button type="button" class="btn btn-mini" id="editorSairEstudo">Voltar ao estudo</button>`;
        document.getElementById("editorSairEstudo").onclick = () => sairModoEstudo();
    }

    /* ========================================================
       0.25: DUAS ABAS (sincronia e trava) e AMBIENTE DA PLANTA
       ========================================================
       Trava: só uma aba edita a planta por vez (localStorage + BroadcastChannel,
       mesmo navegador). A outra fica em leitura e vê as mudanças ao vivo; o
       botão "Editar aqui" passa a edição para ela.
       Ambiente: o editor em tela cheia, com paleta de ferramentas à esquerda,
       propriedades recolhíveis, réguas, minimapa e barra de status. Construir
       fica no ambiente; configurar (dispositivos, horários, 3D, I/O) na tela normal. */
    const ABA_ID = Math.random().toString(36).slice(2, 10);
    const Trava = (function () {
        const CHAVE = "plantaEdicaoTrava", VIVA_MS = 7000;
        let canal = null, minha = false, timer = null;
        try { canal = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("eciton-planta") : null; } catch (e) { canal = null; }
        const ler = () => { try { return JSON.parse(localStorage.getItem(CHAVE) || "null"); } catch (e) { return null; } };
        const viva = t => Boolean(t && Date.now() - Number(t.ts || 0) < VIVA_MS);
        const enviar = m => { try { if (canal) canal.postMessage(m); } catch (e) { /* ignora */ } };
        const escrever = () => { try { localStorage.setItem(CHAVE, JSON.stringify({ aba: ABA_ID, ts: Date.now() })); } catch (e) { /* ignora */ } };
        function outraAba() {
            if (estado.estudo) return false;
            const t = ler();
            return viva(t) && t.aba !== ABA_ID;
        }
        function pegar() {
            minha = true;
            escrever();
            enviar({ tipo: "trava", aba: ABA_ID });
            if (!timer) timer = setInterval(bater, 2500);
            aplicar();
        }
        function bater() {
            if (!minha) return;
            const t = ler();
            if (viva(t) && t.aba !== ABA_ID) { minha = false; aplicar(); return; }
            escrever();
        }
        function soltar() {
            const t = ler();
            if (t && t.aba === ABA_ID) { try { localStorage.removeItem(CHAVE); } catch (e) { /* ignora */ } }
            if (minha) enviar({ tipo: "solta", aba: ABA_ID });
            minha = false;
        }
        // antes de mudar a planta: se ninguém edita, esta aba pega a trava
        function garantir() { if (!minha && !outraAba()) pegar(); }
        function podeEditar() { return typeof Nuvem === "undefined" || Nuvem.pode("administrar"); }
        function aoAbrir() { if (!outraAba() && podeEditar()) pegar(); else aplicar(); }
        function salvou() { enviar({ tipo: "salvou", aba: ABA_ID }); }
        function recarregar() {
            if (minha || estado.estudo) return;
            const r = lerJSON(CHAVE_RASCUNHO), pub = lerJSON(CHAVE_PUBLICADA);
            const revAntes = estado.publicada?.revisao || 0;
            if (r) estado.rascunho = Planta.normalizar(r);
            if (pub) estado.publicada = Planta.normalizar(pub);
            if (estado.mapa) { estado.mapa.definirPlanta(p()); desenharMapa(); }
            renderizarPropriedades();
            atualizarStatus();
            if ((estado.publicada?.revisao || 0) !== revAntes && estado.ganchos.aoPublicar) { try { estado.ganchos.aoPublicar(estado.publicada); } catch (e) { console.error(e); } }
        }
        // a faixa "editando em outra aba" e a leitura (esconde as ferramentas)
        function aplicar() {
            const tela = document.getElementById("controlePlanta");
            if (!tela) return;
            const travada = outraAba();
            tela.classList.toggle("planta-travada", travada);
            let f = document.getElementById("editorFaixaTrava");
            if (!travada) { if (f) f.remove(); return; }
            if (!f) { f = document.createElement("div"); f.id = "editorFaixaTrava"; f.className = "missao-dica ambar editor-faixa-trava"; tela.prepend(f); }
            f.innerHTML = `<span><b>A planta está sendo editada em outra aba.</b> Aqui ela fica só para ver, e as mudanças aparecem sozinhas.</span> <button type="button" class="btn btn-mini" id="editorEditarAqui">Editar aqui</button>`;
            document.getElementById("editorEditarAqui").onclick = () => { pegar(); recarregar(); selecionarFerramenta("SELECIONAR"); };
        }
        if (canal) canal.onmessage = e => {
            const m = e.data;
            if (!m || m.aba === ABA_ID) return;
            if (m.tipo === "salvou") recarregar();
            if (m.tipo === "trava") { minha = false; aplicar(); if (estado.ferramenta !== "SELECIONAR" && estado.iniciado) selecionarFerramenta("SELECIONAR"); }
            if (m.tipo === "solta") aplicar();
        };
        if (typeof window !== "undefined") {
            window.addEventListener("storage", e => {
                if (e.key === CHAVE) aplicar();
                if (!canal && e.key === CHAVE_RASCUNHO) recarregar();
            });
            window.addEventListener("pagehide", soltar);
        }
        return { outraAba, pegar, soltar, garantir, aoAbrir, salvou, recarregar, aplicar, minha: () => minha };
    })();

    const Ambiente = (function () {
        let ativo = false, montado = false;
        const $ = id => document.getElementById(id);
        function montar() {
            if (montado) return;
            montado = true;
            const mapaEl = $("editorMapa");
            mapaEl.insertAdjacentHTML("beforeend", `<canvas class="amb-regua amb-regua-h" id="ambReguaH" aria-hidden="true"></canvas><canvas class="amb-regua amb-regua-v" id="ambReguaV" aria-hidden="true"></canvas><canvas class="amb-minimapa" id="ambMinimapa" title="Minimapa: clique para ir até lá"></canvas>`);
            $("ambMinimapa").addEventListener("click", irPeloMinimapa);
            const lateral = document.querySelector("#controlePlanta .editor-lateral");
            if (lateral) lateral.insertAdjacentHTML("afterbegin", `<button type="button" class="btn btn-mini amb-recolher" id="ambRecolher" title="Recolher o painel">⟩ Painel</button><p class="amb-nota suave">Configuração (dispositivos, I/O, horários, 3D) fica na tela normal.</p>`);
            $("ambRecolher")?.addEventListener("click", () => {
                document.body.classList.toggle("amb-painel-recolhido");
                $("ambRecolher").textContent = document.body.classList.contains("amb-painel-recolhido") ? "⟨ Painel" : "⟩ Painel";
                setTimeout(() => desenharMapa(), 30);
            });
        }
        function entrar(cheia = true) {
            if (!estado.iniciado) abrir();
            montar();
            ativo = true;
            document.body.classList.add("ambiente-planta");
            if (estado.mapa) estado.mapa.opcoes.margemEscala = 30;
            if (cheia && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
            const b = $("editorAmbiente"); if (b) b.textContent = "Sair do ambiente";
            setTimeout(() => { desenharMapa(); atualizar(); }, 60);
        }
        function sair() {
            ativo = false;
            document.body.classList.remove("ambiente-planta", "amb-painel-recolhido");
            if (estado.mapa) estado.mapa.opcoes.margemEscala = 18;
            if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
            const b = $("editorAmbiente"); if (b) b.textContent = "⛶ Ambiente";
            setTimeout(() => desenharMapa(), 60);
        }
        function alternar() { if (ativo) sair(); else entrar(); }
        function novaAba() {
            const url = location.href.split("#")[0] + "#planta-ambiente";
            const w = window.open(url, "_blank");
            if (!w) ui.aviso("O navegador bloqueou a nova aba. Libere pop-ups para este site.", "aviso");
            else ui.aviso("Planta aberta em outra aba. Só uma aba edita por vez; a outra acompanha ao vivo.", "info");
        }
        function passoRegua(ppm) {
            const passos = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
            return passos.find(x => x * ppm >= 60) || 1000;
        }
        function prepararCanvas(c) {
            const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
            if (!(r.width > 0 && r.height > 0)) return null;
            if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
            const ctx = c.getContext("2d");
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            return { ctx, w: r.width, h: r.height };
        }
        function cores() {
            const css = getComputedStyle(document.documentElement);
            return { fundo: css.getPropertyValue("--card").trim() || "#fff", texto: css.getPropertyValue("--muted").trim() || "#667", linha: css.getPropertyValue("--border").trim() || "#ccd", accent: css.getPropertyValue("--accent").trim() || "#1E63C7" };
        }
        function desenharReguas() {
            const m = estado.mapa, hC = $("ambReguaH"), vC = $("ambReguaV");
            if (!ativo || !m || !hC || !vC || !m.planta) return;
            const ppm = m.pixelsPorMetro(), v = m.vista, H = m.vistaPlanta().dimensoes.altura, cor = cores();
            const passo = passoRegua(ppm);
            const fmt = x => (Math.abs(x) < 1e-9 ? 0 : Math.round(x * 100) / 100).toLocaleString("pt-BR");
            const h = prepararCanvas(hC);
            if (h) {
                const { ctx, w } = h;
                ctx.fillStyle = cor.fundo; ctx.fillRect(0, 0, w, 20);
                ctx.strokeStyle = cor.linha; ctx.fillStyle = cor.texto; ctx.font = "10px IBM Plex Mono, monospace"; ctx.beginPath();
                for (let x = Math.ceil(v.x / passo) * passo; x <= v.x + v.largura; x += passo) {
                    const sx = (x - v.x) * ppm;
                    ctx.moveTo(sx + 0.5, 20); ctx.lineTo(sx + 0.5, 8);
                    ctx.fillText(fmt(x), sx + 3, 10);
                    const sub = passo / 5 * ppm;
                    for (let i = 1; i < 5; i++) { ctx.moveTo(sx + i * sub + 0.5, 20); ctx.lineTo(sx + i * sub + 0.5, 15); }
                }
                ctx.stroke();
                if (estado.ponteiro) { ctx.fillStyle = cor.accent; ctx.fillRect((estado.ponteiro.x - v.x) * ppm - 0.5, 0, 1.5, 20); }
            }
            const vv = prepararCanvas(vC);
            if (vv) {
                const { ctx, h: alt } = vv;
                ctx.fillStyle = cor.fundo; ctx.fillRect(0, 0, 20, alt);
                ctx.strokeStyle = cor.linha; ctx.fillStyle = cor.texto; ctx.font = "10px IBM Plex Mono, monospace"; ctx.beginPath();
                const yTopo = H - v.y, yBase = H - (v.y + v.altura);
                for (let y = Math.ceil(yBase / passo) * passo; y <= yTopo; y += passo) {
                    const sy = (yTopo - y) * ppm;
                    ctx.moveTo(20, sy + 0.5); ctx.lineTo(8, sy + 0.5);
                    ctx.save(); ctx.translate(10, sy - 3); ctx.rotate(-Math.PI / 2); ctx.fillText(fmt(y), 0, 0); ctx.restore();
                }
                ctx.stroke();
                if (estado.ponteiro) { ctx.fillStyle = cor.accent; ctx.fillRect(0, (yTopo - estado.ponteiro.y) * ppm - 0.5, 20, 1.5); }
            }
        }
        function geometriaMinimapa(c, planta) {
            const d = planta.dimensoes, w = c.w, h = c.h, mg = 6;
            const k = Math.min((w - 2 * mg) / d.largura, (h - 2 * mg) / d.altura);
            const ox = (w - d.largura * k) / 2, oy = (h - d.altura * k) / 2;
            return { k, ox, oy, X: x => ox + x * k, Y: y => oy + (d.altura - y) * k };
        }
        function desenharMinimapa() {
            const c = $("ambMinimapa"), m = estado.mapa;
            if (!ativo || !c || !m || !m.planta) return;
            const cv = prepararCanvas(c);
            if (!cv) return;
            const { ctx } = cv, planta = m.vistaPlanta(), cor = cores();
            const g = geometriaMinimapa(cv, planta);
            ctx.fillStyle = cor.fundo; ctx.fillRect(0, 0, cv.w, cv.h);
            ctx.strokeStyle = cor.linha; ctx.lineWidth = 1;
            ctx.strokeRect(g.X(0), g.Y(planta.dimensoes.altura), planta.dimensoes.largura * g.k, planta.dimensoes.altura * g.k);
            ctx.fillStyle = cor.linha;
            planta.layout.forEach(o => { const lw = (o.largura || 1) * g.k, lh = (o.profundidade || 1) * g.k; ctx.fillRect(g.X(o.x) - lw / 2, g.Y(o.y) - lh / 2, Math.max(1, lw), Math.max(1, lh)); });
            ctx.strokeStyle = cor.texto; ctx.lineWidth = 1.2; ctx.beginPath();
            planta.segmentos.forEach(sg => { const a = Planta.noPorId(planta, sg.a), b = Planta.noPorId(planta, sg.b); if (a && b) { ctx.moveTo(g.X(a.x), g.Y(a.y)); ctx.lineTo(g.X(b.x), g.Y(b.y)); } });
            ctx.stroke();
            const v = m.vista, H = planta.dimensoes.altura;
            ctx.strokeStyle = cor.accent; ctx.lineWidth = 1.5;
            ctx.strokeRect(g.X(v.x), g.Y(H - v.y), v.largura * g.k, v.altura * g.k);
        }
        function irPeloMinimapa(e) {
            const c = $("ambMinimapa"), m = estado.mapa;
            if (!c || !m || !m.planta) return;
            const r = c.getBoundingClientRect();
            const g = geometriaMinimapa({ w: r.width, h: r.height }, m.vistaPlanta());
            const x = (e.clientX - r.left - g.ox) / g.k, y = m.vistaPlanta().dimensoes.altura - (e.clientY - r.top - g.oy) / g.k;
            m.usuarioMexeu = true;
            m.vista.x = x - m.vista.largura / 2;
            m.vista.y = (m.vistaPlanta().dimensoes.altura - y) - m.vista.altura / 2;
            desenharMapa();
        }
        function status() {
            const el = $("editorStatusBarra");
            if (!el || !estado.mapa) return;
            const ppm = estado.mapa.pixelsPorMetro();
            const planta = p();
            let linha = "";
            if (estado.ferramenta === "SEGMENTO" && estado.inicioSegmento) {
                const a = Planta.noPorId(planta, estado.inicioSegmento), pt = estado.ponteiro;
                linha = estado.comprimento ? `comprimento: ${estado.comprimento} m ↵` : a && pt ? `linha: ${Planta.arred(Math.hypot(pt.x - a.x, pt.y - a.y), 2)} m (digite o comprimento)` : "";
            } else if (estado.ferramenta === "MEDIR" && estado.medida.length) {
                const [a, b] = estado.medida, fim = b || estado.ponteiro;
                if (fim) linha = `medida: ${Planta.arred(Math.hypot(fim.x - a.x, fim.y - a.y), 3)} m`;
            }
            const v = estado.validacao || { erros: [], avisos: [] };
            const conf = typeof Escala !== "undefined" && Escala.confirmada(planta);
            const partes = [
                `<span title="Zoom">🔍 ${ppm >= 10 ? Math.round(ppm) : ppm.toFixed(1)} px/m</span>`,
                `<button type="button" class="amb-chip ${estado.usarGrade ? "ligado" : ""}" data-amb="grade" title="Grade (G)">grade ${planta.grade || 0.5} m</button>`,
                `<button type="button" class="amb-chip ${estado.snap.objetos ? "ligado" : ""}" data-amb="snap" title="Pegar pontos e cantos do DXF (F3)">snap objetos</button>`,
                `<span class="${conf ? "" : "texto-alerta"}" title="Escala">${typeof Escala !== "undefined" ? Escala.texto(planta) : ""}</span>`,
                linha ? `<span class="mono">${linha}</span>` : "",
                `<button type="button" class="amb-chip" data-amb="validacao" title="Ver a validação">${v.erros.length} erro(s) · ${v.avisos.length} aviso(s)</button>`
            ];
            el.innerHTML = partes.filter(Boolean).join("");
            desenharReguas();
        }
        function atualizar() { desenharReguas(); desenharMinimapa(); status(); }
        document.addEventListener("click", e => {
            const b = e.target.closest("[data-amb]");
            if (!b) return;
            if (b.dataset.amb === "grade") { estado.usarGrade = !estado.usarGrade; const c = $("editorGrade"); if (c) c.checked = estado.usarGrade; }
            if (b.dataset.amb === "snap") estado.snap.objetos = !estado.snap.objetos;
            if (b.dataset.amb === "validacao") { document.body.classList.remove("amb-painel-recolhido"); $("editorValidacao")?.scrollIntoView({ behavior: "smooth" }); }
            status();
        });
        document.addEventListener("fullscreenchange", () => { if (ativo) setTimeout(() => { desenharMapa(); atualizar(); }, 80); });
        // aberto pela outra aba (#planta-ambiente): vai direto para o ambiente, sem tela cheia do navegador
        function abrirPeloEndereco() {
            if (typeof location === "undefined" || location.hash !== "#planta-ambiente") return;
            let n = 0;
            const t = setInterval(() => {
                if (++n > 200) { clearInterval(t); return; }
                if (typeof mudarTela !== "function" || !document.getElementById("controlePlanta") || !estado.rascunho) return;
                clearInterval(t);
                mudarTela("controlePlanta");
                setTimeout(() => entrar(false), 150);
            }, 100);
        }
        return { entrar, sair, alternar, novaAba, atualizar, status, ativo: () => ativo, abrirPeloEndereco };
    })();

    /* 0.34: a planta mudou em outra tela (outro aparelho, outra pessoa): troca sem
       recarregar a página. publicada e/ou rascunho (null = não mexe). */
    function receberDaNuvem(rascunho, publicada) {
        const alvo = estado.estudo ? estado.estudo.guardado : estado;
        const revAntes = (estado.estudo ? alvo.publicada : estado.publicada)?.revisao || 0;
        if (publicada) alvo.publicada = Planta.normalizar(publicada);
        if (rascunho) {
            alvo.rascunho = Planta.normalizar(rascunho);
            if (!estado.estudo) {
                // o desfazer desta tela voltaria a planta de antes por cima da nova
                estado.desfazer = []; estado.refazer = [];
                estado.selecao = null;
                estado.previaParedes = null;
            }
        }
        if (!estado.estudo) {
            if (estado.mapa) { estado.mapa.definirPlanta(p()); desenharMapa(); }
            renderizarPropriedades();
            atualizarStatus();
            salvarAgora(true);
        }
        const revNova = (estado.estudo ? alvo.publicada : estado.publicada)?.revisao || 0;
        if (revNova !== revAntes && estado.ganchos.aoPublicar) { try { estado.ganchos.aoPublicar(estado.estudo ? alvo.publicada : estado.publicada); } catch (e) { console.error(e); } }
        return revNova;
    }

    raiz.EditorPlanta = {
        iniciar,
        abrir,
        receberDaNuvem,
        // no modo estudo, o resto do site continua vendo a planta da empresa
        publicada: () => (estado.estudo ? estado.estudo.guardado.publicada : estado.publicada),
        rascunho: () => (estado.estudo ? estado.estudo.guardado.rascunho : estado.rascunho),
        modoEstudo, sairModoEstudo, emModoEstudo: () => Boolean(estado.estudo),
        importarTexto,
        publicar,
        // seleciona um ponto, segmento ou objeto (como o clique no mapa)
        selecionar: (tipo, id) => { estado.selecao = tipo ? { tipo, id } : null; desenharMapa(); renderizarPropriedades(); },
        // 0.20: a corrida das tags muda o rascunho com desfazer
        alterarComDesfazer: fn => { registrarDesfazer(); fn(estado.rascunho); alterado(); },
        // 0.41: a tela das funções das estações (todas)
        sugerirFuncoes: async () => {
            if (typeof AssistenteFuncoes === "undefined") return;
            if (typeof Nuvem !== "undefined" && !Nuvem.exigir("administrar", "mudar a planta")) return;
            const r = await AssistenteFuncoes.revisar(p(), { todas: true, antes: registrarDesfazer });
            if (!r.aplicou) return;
            alterado(); renderizarPropriedades(); desenharMapa();
            ui.aviso(r.mudou ? `${r.mudou} estaç${r.mudou === 1 ? "ão mudou" : "ões mudaram"} de função. Publique a planta para valer.` : "Nenhuma função mudou.", r.mudou ? "sucesso" : "info");
        },
        renderizarPropriedades: () => renderizarPropriedades(),
        redesenhar: () => { if (estado.mapa) desenharMapa(); },
        ambiente: Ambiente, trava: Trava,
        _estado: estado
    };
})(typeof window !== "undefined" ? window : globalThis);
