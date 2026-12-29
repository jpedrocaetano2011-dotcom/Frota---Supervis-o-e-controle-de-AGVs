/* ============================================================
   PLANTA DE EXEMPLO
   ============================================================
   Carregada sozinha na primeira vez que o site abre (sem planta
   nenhuma no navegador), para apresentar o sistema e usar com o
   AGV virtual. Na fábrica, o operador apaga ou edita e desenha
   as próprias linhas, estações e tags.

   Galpão de 24 × 13 m com duas faixas paralelas (ida y = 5,5 m e
   volta y = 6,0 m), trocas laterais nas pontas e no meio, 4
   estações (uma com dois acessos), dois pontos de espera, dois berços e zona lenta.

   Tags no formato que o AGV lê: 10 caracteres hexadecimais
   (0A00000010, 0A00000011...). Ver LEIAME, "Tags RFID".

   Funciona no navegador (window.PlantaExemplo) e no Node
   (require), igual ao planta.js.
*/
(function (raiz, fabrica) {
    if (typeof module === "object" && module.exports) module.exports = fabrica(require("./planta.js"));
    else raiz.PlantaExemplo = fabrica(raiz.Planta);
})(typeof self !== "undefined" ? self : this, function (Planta) {
    "use strict";

    const NOME = "Metalúrgica de exemplo";
    const NOME_PEQUENA = "Galpão de exemplo";

    // A planta pequena da 0.15 (24 × 13 m): os testes usam
    function plantaPequena() {
        const p = Planta.criarVazia(NOME_PEQUENA);
        p.dimensoes = { largura: 24, altura: 13 };
        p.grade = 0.5;
        p.estacoes = [
            { id: "E01", nome: "Prensa 1" }, { id: "E02", nome: "Prensa 2" },
            { id: "E03", nome: "Almoxarifado", funcao: "supermercado" }, { id: "E04", nome: "Montagem" }
        ];
        let tag = 0x10;
        const rfid = () => "0A" + (tag++).toString(16).toUpperCase().padStart(8, "0");
        const no = (id, tipo, x, y, extra = {}) => p.nos.push(Object.assign(
            { id, tipo, nome: "", x, y, rfid: rfid(), orientacaoChegada: null, barreira: 0 }, extra));

        // faixa de ida (leste) y = 5,5 e faixa de volta (oeste) y = 6,0
        [[1.5, "01"], [5, "02"], [10, "03"], [15, "04"], [20, "05"], [22.5, "06"]].forEach(([x, n]) => {
            no("R" + n, "REFERENCIA", x, 5.5);
            no("R1" + n.slice(1), "REFERENCIA", x, 6.0);
        });
        no("E01", "ESTACAO", 5, 9.4, { estacao: "E01", orientacaoChegada: 90, barreira: 300 });
        no("E02", "ESTACAO", 10, 9.4, { estacao: "E02", orientacaoChegada: 90, barreira: 300 });
        no("E03", "ESTACAO", 5, 2.3, { estacao: "E03", orientacaoChegada: 270, barreira: 300 });
        no("E04", "ESTACAO", 15, 2.3, { estacao: "E04", orientacaoChegada: 270, barreira: 300 });
        no("E04-2", "ESTACAO", 17.5, 9.4, { estacao: "E04", orientacaoChegada: 90, nome: "Kits" });
        no("R17", "REFERENCIA", 17.5, 6.0);
        no("W01", "ESPERA", 20, 2.3, { nome: "Espera" });
        no("W02", "ESPERA", 10, 2.3, { nome: "Espera 2" });
        // berços (casa e carregador dos AGVs), em ramal, fora do caminho
        no("B01", "BERCO", 1.5, 2.3, { nome: "Berço 1", orientacaoChegada: 270, barreira: 300 });
        no("B02", "BERCO", 22.5, 2.3, { nome: "Berço 2", orientacaoChegada: 270, barreira: 300 });

        const seg = (id, a, b, sentido = "DUPLO", tipo = "LINHA", extra = {}) =>
            p.segmentos.push(Object.assign({ id, tipo, a, b, sentido, velocidadeMaxima: 0, barreira: 0, tags: [] }, extra));
        seg("S01", "R01", "R02", "A_PARA_B"); seg("S02", "R02", "R03", "A_PARA_B");
        seg("S03", "R03", "R04", "A_PARA_B", "LINHA", { tags: [{ rfid: "0A000000C1", distancia: 2.5 }] });
        seg("S04", "R04", "R05", "A_PARA_B"); seg("S05", "R05", "R06", "A_PARA_B");
        seg("S11", "R16", "R15", "A_PARA_B"); seg("S12", "R15", "R17", "A_PARA_B"); seg("S13", "R17", "R14", "A_PARA_B");
        seg("S14", "R14", "R13", "A_PARA_B"); seg("S15", "R13", "R12", "A_PARA_B"); seg("S16", "R12", "R11", "A_PARA_B");
        seg("S21", "R06", "R16", "DUPLO", "LATERAL"); seg("S22", "R11", "R01", "DUPLO", "LATERAL");
        seg("S23", "R13", "R03", "DUPLO", "LATERAL");
        seg("S31", "R12", "E01"); seg("S32", "R13", "E02"); seg("S33", "R02", "E03");
        seg("S34", "R04", "E04"); seg("S35", "R17", "E04-2"); seg("S36", "R05", "W01");
        seg("S37", "R03", "W02");
        seg("S38", "R01", "B01"); seg("S39", "R06", "B02");

        p.layout = [
            { id: "L01", tipo: "MAQUINA", nome: "Prensa 1", x: 5, y: 11.3, largura: 3.4, profundidade: 1.8, rotacao: 0 },
            { id: "L02", tipo: "MAQUINA", nome: "Prensa 2", x: 10, y: 11.3, largura: 3.4, profundidade: 1.8, rotacao: 0 },
            { id: "L03", tipo: "PRATELEIRA", nome: "Prateleira de kits", x: 18.5, y: 11.6, largura: 6, profundidade: 1, rotacao: 0 },
            { id: "L04", tipo: "BANCADA", nome: "Almoxarifado", x: 5, y: 0.9, largura: 4, profundidade: 1.2, rotacao: 0 },
            { id: "L05", tipo: "MAQUINA", nome: "Montagem", x: 15, y: 0.9, largura: 4, profundidade: 1.2, rotacao: 0 },
            { id: "L06", tipo: "CORREDOR", nome: "", x: 12, y: 5.75, largura: 23, profundidade: 2.2, rotacao: 0 },
            { id: "L07", tipo: "ZONA_LENTA", nome: "Zona lenta", x: 12.5, y: 5.75, largura: 2.2, profundidade: 2.6, rotacao: 0, velocidadeMaxima: 0.04 },
            { id: "L08", tipo: "PILAR", nome: "", x: 12.5, y: 8.6, largura: 0.35, profundidade: 0.35, rotacao: 0 },
            { id: "L09", tipo: "PILAR", nome: "", x: 12.5, y: 2.9, largura: 0.35, profundidade: 0.35, rotacao: 0 }
        ];
        // 0.25: a planta de exemplo é desenhada em metros: a escala vem confirmada
        p.escala = { confirmada: true, por: "planta de exemplo", em: "2026-01-01T00:00:00Z", metodo: "manual", nota: "medidas de projeto" };
        const pronta = Planta.normalizar(p);
        pronta.revisao = 1;
        return pronta;
    }

    function missoesPequenas() {
        return [
            { id: "M001", nome: "Abastecer montagem", etapas: [
                { tipo: "IR_PARA", destino: "E01" }, { tipo: "CARREGAR" }, { tipo: "IR_PARA", destino: "E04" },
                { tipo: "AGUARDAR_CONFIRMACAO", mensagem: "Kit conferido?" }, { tipo: "DESCARREGAR" }] },
            { id: "M002", nome: "Voltar para a espera", etapas: [{ tipo: "IR_PARA", destino: "W01" }] },
            { id: "M003", nome: "Ronda de inspeção", etapas: [
                { tipo: "IR_PARA", destino: "E01" }, { tipo: "IR_PARA", destino: "E02" }, { tipo: "AGUARDAR", tempo: 5 },
                { tipo: "IR_PARA", destino: "E04" }, { tipo: "IR_PARA", destino: "W01" }] },
            // Kit e vazio de cada prensa (pedidos pelos postos P1 e P2):
            // o vazio começa onde o kit termina, então o despachante faz os dois na mesma viagem.
            { id: "M010", nome: "Kit para a Prensa 1", prioridade: 2, etapas: [
                { tipo: "IR_PARA", destino: "E03" }, { tipo: "CARREGAR" }, { tipo: "IR_PARA", destino: "E01" }, { tipo: "DESCARREGAR" }] },
            { id: "M011", nome: "Vazio da Prensa 1", prioridade: 1, etapas: [
                { tipo: "IR_PARA", destino: "E01" }, { tipo: "CARREGAR" }, { tipo: "IR_PARA", destino: "E03" }, { tipo: "DESCARREGAR" }] },
            { id: "M020", nome: "Kit para a Prensa 2", prioridade: 2, etapas: [
                { tipo: "IR_PARA", destino: "E03" }, { tipo: "CARREGAR" }, { tipo: "IR_PARA", destino: "E02" }, { tipo: "DESCARREGAR" }] },
            { id: "M021", nome: "Vazio da Prensa 2", prioridade: 1, etapas: [
                { tipo: "IR_PARA", destino: "E02" }, { tipo: "CARREGAR" }, { tipo: "IR_PARA", destino: "E03" }, { tipo: "DESCARREGAR" }] }
        ];
    }

    // Postos da planta pequena (Operação › Postos): botões extras (missões livres)
    function postosPequenos() {
        return [
            { id: "P1", nome: "Prensa 1", estacao: "E01", permiteUrgente: true, usuarios: [], ativo: true,
              botoes: [{ rotulo: "Pedir kit", missao: "M010" }, { rotulo: "Levar vazio", missao: "M011" }] },
            { id: "P2", nome: "Prensa 2", estacao: "E02", permiteUrgente: true, usuarios: [], ativo: true,
              botoes: [{ rotulo: "Pedir kit", missao: "M020" }, { rotulo: "Levar vazio", missao: "M021" }] },
            { id: "P3", nome: "Montagem", estacao: "E04", permiteUrgente: false, usuarios: [], ativo: true,
              botoes: [{ rotulo: "Abastecer", missao: "M001" }] }
        ];
    }

    /* ========================================================
       METALÚRGICA DE EXEMPLO (0.16): 60 × 40 m
       ========================================================
       Anel de mão única (anti-horário): sul (y = 8, para leste), leste
       (x = 52, para o norte), norte (y = 34, para oeste) e oeste (x = 10,
       para o sul), com curva de concordância de 2 m em cada canto (o
       rebocador carregado não gira no ponto). Ramais com 2,5 m de
       afastamento no oeste (supermercado do comboio) e no leste
       (abastecimento da montagem). Ramos curtos de mão dupla até as
       estações: estamparia e expedição ao sul, submontagem logo ao norte
       do anel sul, usinagem e inspeção ao sul do anel norte, kits, berços
       e espera ao norte. Frota: 2 Atta G (kits), 2 Atta E (carrinhos),
       1 Atta R (CNC → inspeção pelas esteiras) e 1 Atta T (milk-run). */
    function planta() {
        const p = Planta.criarVazia(NOME);
        p.dimensoes = { largura: 60, altura: 40 };
        p.grade = 1;
        let tag = 0x100;
        const rfid = () => "0B" + (tag++).toString(16).toUpperCase().padStart(8, "0");
        const no = (id, x, y, tipo = "REFERENCIA", extra = {}) => {
            const n = Object.assign({ id, tipo, nome: "", x, y, rfid: rfid(), orientacaoChegada: null, barreira: 0 }, extra);
            p.nos.push(n);
            return n;
        };
        let ns = 0;
        const seg = (a, b, sentido = "A_PARA_B", extra = {}) => {
            const s = Object.assign({ id: "S" + String(++ns).padStart(2, "0"), tipo: "LINHA", a, b, sentido, velocidadeMaxima: 0, barreira: 0, tags: [] }, extra);
            p.segmentos.push(s);
            return s;
        };
        const estacao = (id, nome, carga, x, y, ori, ligarEm, barreira = 0) => {
            p.estacoes.push({ id, nome, carga });
            no(id, x, y, "ESTACAO", { estacao: id, orientacaoChegada: ori, barreira });
            seg(ligarEm, id, "DUPLO");
        };
        const parada = (id, nome, tipo, x, y, ligarEm, ori = null) => {
            no(id, x, y, tipo, { nome, orientacaoChegada: ori });
            seg(ligarEm, id, "DUPLO");
        };

        // ---------- anel ----------
        no("CSO", 10, 8); ["SUL18", "SUL26", "SUL34", "SUL42", "SUL48"].forEach(id => no(id, Number(id.slice(3)), 8, "REFERENCIA", { nome: `Corredor sul ${id.slice(3)}` })); no("CSE", 52, 8);
        no("CNE", 52, 34); ["NOR44", "NOR36", "NOR28", "NOR20", "NOR14"].forEach(id => no(id, Number(id.slice(3)), 34, "REFERENCIA", { nome: `Corredor norte ${id.slice(3)}` })); no("CNO", 10, 34);
        const sul = ["CSO", "SUL18", "SUL26", "SUL34", "SUL42", "SUL48", "CSE"];
        for (let i = 1; i < sul.length; i++) seg(sul[i - 1], sul[i]);
        seg("CSE", "CNE");
        const norte = ["CNE", "NOR44", "NOR36", "NOR28", "NOR20", "NOR14", "CNO"];
        for (let i = 1; i < norte.length; i++) seg(norte[i - 1], norte[i]);
        seg("CNO", "CSO");

        // ---------- estações e paradas (ramos de mão dupla) ----------
        estacao("PR1", "Prensa 1", "CARRINHO", 18, 5.2, 270, "SUL18");
        estacao("PR2", "Prensa 2", "CARRINHO", 26, 5.2, 270, "SUL26");
        estacao("PR3", "Prensa 3", "CARRINHO", 34, 5.2, 270, "SUL34");
        estacao("SOLDA", "Box de solda", "CARRINHO", 42, 5.2, 270, "SUL42");
        estacao("EXPED", "Expedição", "CARRINHO", 48, 5.2, 270, "SUL48");
        estacao("SUB1", "Submontagem 1", "KIT", 18, 11.4, 90, "SUL18");
        estacao("SUB2", "Submontagem 2", "KIT", 26, 11.4, 90, "SUL26");
        estacao("SUB3", "Submontagem 3", "KIT", 34, 11.4, 90, "SUL34");
        estacao("SUB4", "Submontagem 4", "KIT", 42, 11.4, 90, "SUL42");
        parada("W02", "Espera sul", "ESPERA", 48, 11.4, "SUL48");
        estacao("CNC1", "CNC 1", "ESTEIRA", 44, 31.2, 270, "NOR44", 250);
        estacao("CNC2", "CNC 2", "ESTEIRA", 36, 31.2, 270, "NOR36", 250);
        estacao("CNC3", "CNC 3", "ESTEIRA", 28, 31.2, 270, "NOR28", 250);
        estacao("INSP", "Inspeção", "ESTEIRA", 20, 31.2, 270, "NOR20", 250);
        estacao("KITS", "Supermercado de kits", "KIT", 14, 37, 90, "NOR14", 400);   // 0.24.3: o flow rack fica a 0,95 m do sensor (a barreira padrão, 1 m, parava o Atta 2 cm antes da tag)
        parada("W01", "Espera norte", "ESPERA", 20, 37, "NOR20");
        parada("B01", "Berço 1", "BERCO", 28, 37, "NOR28", 90);
        parada("B02", "Berço 2", "BERCO", 36, 37, "NOR36", 90);
        parada("B03", "Berço 3", "BERCO", 44, 37, "NOR44", 90);

        // ---------- curvas nos cantos e ramais ----------
        ["CSO", "CSE", "CNE", "CNO"].forEach(c => Planta.criarCurvaConcordancia(p, c, 2));
        const reta = (x1, y1, x2, y2) => p.segmentos.find(s => {
            const a = Planta.noPorId(p, s.a), b = Planta.noPorId(p, s.b);
            return s.tipo === "LINHA" && Math.abs(a.x - x1) < 0.01 && Math.abs(a.y - y1) < 0.01 && Math.abs(b.x - x2) < 0.01 && Math.abs(b.y - y2) < 0.01;
        });
        const leste = Planta.criarRamal(p, reta(52, 10, 52, 32).id, { de: 2, ate: 20, afastamento: 2.5, raio: 2, lado: "DIR" });
        const oeste = Planta.criarRamal(p, reta(10, 32, 10, 10).id, { de: 2, ate: 20, afastamento: 2.5, raio: 2, lado: "DIR" });
        // paradas do comboio nos ramais (o trem inteiro cabe fora da linha principal)
        const pararNoRamal = (ramal, id, nome, y, ori) => {
            const [p1, p2] = ramal.paralelo;
            const s = p.segmentos.find(x => x.a === p1.id && x.b === p2.id);
            const r = Planta.dividirSegmento(p, s.id, Math.abs(y - p1.y));
            const n = r.ponto;
            p.estacoes.push({ id, nome, carga: "COMBOIO" });
            const antigo = n.id;
            n.id = id; n.tipo = "ESTACAO"; n.estacao = id; n.orientacaoChegada = ori;
            p.segmentos.forEach(x => { if (x.a === antigo) x.a = id; if (x.b === antigo) x.b = id; });
        };
        pararNoRamal(leste, "MONT", "Abastecimento da montagem", 25.0, 90);
        pararNoRamal(oeste, "SUPER", "Supermercado do comboio", 17.5, 270);
        // todo ponto com tag (as bifurcações precisam dela)
        p.nos.forEach(n => { if (!n.rfid) n.rfid = rfid(); });

        // ---------- layout ----------
        let nl = 0;
        const obj = (tipo, x, y, largura, profundidade, nome = "", extra = {}) =>
            p.layout.push(Object.assign({ id: "L" + String(++nl).padStart(2, "0"), tipo, nome, x, y, largura, profundidade, rotacao: 0 }, extra));
        // corredores pintados sob o anel
        obj("CORREDOR", 31, 8, 45, 3); obj("CORREDOR", 31, 34, 45, 3);
        obj("CORREDOR", 10, 21, 3, 29); obj("CORREDOR", 52, 21, 3, 29);
        // segurança
        obj("FAIXA_PEDESTRE", 30, 8, 1.2, 3.4, "Faixa da estamparia");
        obj("FAIXA_PEDESTRE", 32, 34, 1.2, 3.4, "Faixa da usinagem");
        obj("CRUZAMENTO_EMPILHADEIRA", 10, 22, 3.4, 3.4, "Cruzamento das empilhadeiras");
        obj("ZONA_LENTA", 55.5, 21, 4, 15, "Montagem", { velocidadeMaxima: 0.05 });
        obj("AREA_LIVRE", 1.4, 5, 2.2, 2.4, "Saída de emergência");
        obj("PORTA", 0.12, 5, 1.2, 0.15, "Saída de emergência", { rotacao: 90 });
        obj("AREA_LIVRE", 58.6, 36, 2.4, 3, "Quadro elétrico");
        obj("MAQUINA", 59.6, 36, 0.5, 1.6, "Quadro elétrico", { altura: 2.0 });
        // estrutura
        [22, 34, 46].forEach(x => [18, 24].forEach(y => obj("PILAR", x, y, 0.4, 0.4)));
        obj("ESCRITORIO", 5, 38, 9, 3.4, "Escritório");
        obj("PORTAO", 4, 0.15, 4.5, 0.25, "Recebimento");
        // estamparia e solda (sul)
        [18, 26, 34].forEach((x, i) => obj("PRENSA", x, 2.6, 2.2, 2.0, `Prensa ${i + 1}`));
        obj("SOLDA", 42, 2.6, 2.5, 2.5, "Box de solda");
        [[15.4, 3], [23.4, 3], [31.4, 3]].forEach(([x, y]) => obj("PALETE", x, y, 1.2, 1.0, "", { altura: 0.9 }));
        // expedição
        [47.5, 52, 56.5].forEach((x, i) => obj("DOCA", x, 0.25, 3.5, 0.4, `Doca ${i + 1}`));
        obj("PALETE", 51, 3.2, 1.2, 1.0); obj("PALETE", 53, 3.2, 1.2, 1.0); obj("CAIXAS", 55, 3.2, 0.8, 0.6);
        obj("EMPILHADEIRA", 57.5, 4.2, 2.3, 1.1, "Empilhadeira", { rotacao: 180 });
        // submontagem
        [18, 26, 34, 42].forEach((x, i) => {
            obj("BANCADA", x, 13.3, 1.6, 0.7, `Submontagem ${i + 1}`);
            obj("POSTO", x + 1.4, 13.2, 0.8, 0.6, "");
            obj("PESSOA", x + 0.2, 14.3, 0.5, 0.4, "");
        });
        // centro: célula de robô, injetora e WIP
        obj("CELULA_ROBO", 28, 21, 3.6, 3.6, "Célula de robô");
        obj("INJETORA", 40, 21, 5, 1.8, "Injetora");
        obj("CAIXAS", 15.5, 20, 0.8, 0.6); obj("CAIXAS", 16.6, 20, 0.8, 0.6); obj("PALETE", 16, 22.5, 1.2, 1.0, "WIP");
        // usinagem (norte)
        [[44, "CNC 1"], [36, "CNC 2"], [28, "CNC 3"]].forEach(([x, nome]) => {
            obj("CNC", x, 27.2, 2.6, 2.0, nome);
            obj("ESTEIRA", x, 30.0, 0.6, 1.6, "", { altura: 0.9 });
        });
        obj("TORNO", 24, 27.4, 3, 1.2, "Torno");
        obj("INSPECAO", 20, 28.2, 1.8, 0.9, "Inspeção");
        obj("ESTEIRA", 20, 30.0, 0.6, 1.6, "", { altura: 0.9 });
        obj("PESSOA", 21.4, 28.4, 0.5, 0.4, "");
        // kits, berços e carregadores (norte)
        obj("FLOW_RACK", 14, 38.6, 3, 1.0, "Kits");
        [28, 36, 44].forEach(x => obj("CARREGADOR", x, 38.5, 0.6, 0.3));
        // supermercado do comboio (oeste)
        [13.5, 17, 20.5, 24, 27.5].forEach(y => obj("PORTA_PALETE", 2.2, y, 2.7, 1.1, "", { rotacao: 90 }));
        obj("FLOW_RACK", 5.2, 17.5, 1.0, 4, "Abastecimento do comboio");
        obj("PESSOA", 5.4, 20.2, 0.5, 0.4, "");
        // montagem final (leste)
        obj("ESTEIRA", 57.6, 21, 0.8, 14, "Linha de montagem");
        [17, 20.5, 24, 27.5].forEach((y, i) => {
            obj("POSTO", 56.5, y, 0.6, 0.8, `Montagem ${i + 1}`);
            obj("PESSOA", 56.6, y + 0.9, 0.5, 0.4, "");
        });
        p.escala = { confirmada: true, por: "planta de exemplo", em: "2026-01-01T00:00:00Z", metodo: "manual", nota: "medidas de projeto" };
        // 0.40: a função de cada estação (as outras são postos de linha)
        const funcao = { KITS: "supermercado", SUPER: "supermercado", EXPED: "expedicao", INSP: "expedicao" };
        p.estacoes.forEach(e => { if (funcao[e.id]) e.funcao = funcao[e.id]; });
        return Planta.normalizar(p);
    }

    function missoes() {
        const ir = (destino, exato) => exato ? { tipo: "IR_PARA", destino, exato: true } : { tipo: "IR_PARA", destino };
        const levar = (id, nome, de, para, prioridade = 1) => ({ id, nome, prioridade, etapas: [ir(de), { tipo: "CARREGAR" }, ir(para), { tipo: "DESCARREGAR" }] });
        return [
            levar("M101", "Kit para a submontagem 1", "KITS", "SUB1", 2),
            levar("M102", "Kit para a submontagem 2", "KITS", "SUB2", 2),
            levar("M103", "Kit para a submontagem 3", "KITS", "SUB3", 2),
            levar("M104", "Kit para a submontagem 4", "KITS", "SUB4", 2),
            // 0.40: prensas → solda, solda → expedição e CNC → inspeção são fluxos dos postos (F1…F7)
            // milk-run: engata no supermercado, abastece a montagem pelo ramal e volta
            { id: "M140", nome: "Milk-run da montagem", prioridade: 1, etapas: [
                ir("SUPER"), { tipo: "CARREGAR" }, ir("SUL34", true), ir("MONT"),
                { tipo: "AGUARDAR_CONFIRMACAO", mensagem: "Carrinhos trocados?" }, ir("NOR28", true), ir("SUPER"), { tipo: "DESCARREGAR" }] },
            { id: "M150", nome: "Ir para a espera norte", prioridade: 0, etapas: [ir("W01")] },
            { id: "M151", nome: "Ir para a espera sul", prioridade: 0, etapas: [ir("W02")] }
        ];
    }

    // 0.40: postos pelos fluxos. Os kits das submontagens e o milk-run da montagem são
    // botões extras (missão livre); peças das prensas e das CNCs e a solda são fluxos.
    // O número do fluxo (F1…F7) é único na empresa: é ele que dá nome às missões geradas.
    function postos() {
        const botao = (rotulo, missao, modelos, extra = {}) => Object.assign({ rotulo, missao, modelos }, extra);
        const base = (id, nome, estacao, fluxos, botoes = [], permiteUrgente = false) => ({ id, nome, estacao, permiteUrgente, usuarios: [], ativo: true, fluxos, botoes });
        return [
            ...[1, 2, 3, 4].map(n => base("S" + n, `Submontagem ${n}`, "SUB" + n, [], [botao("Pedir kit", "M10" + n, ["atta-g-o"])], true)),
            ...[1, 2, 3].map(n => base("PR" + n, `Prensa ${n}`, "PR" + n,
                [{ id: "F" + n, modo: "entre_postos", nome: "Peças para a solda", paraPosto: "SOLDA", modelos: ["atta-e-o"] }])),
            base("SOLDA", "Box de solda", "SOLDA", [{ id: "F4", modo: "retirada", nome: "Para a expedição", para: "EXPED", modelos: ["atta-e-o"], preferidos: ["E2"] }]),
            ...[1, 2, 3].map(n => base("CNC" + n, `CNC ${n}`, "CNC" + n,
                [{ id: "F" + (4 + n), modo: "retirada", nome: "Para a inspeção", para: "INSP", modelos: ["atta-r-o"] }])),
            base("MONT", "Montagem", "MONT", [], [botao("Chamar o milk-run", "M140", ["atta-t-o"], { preferidos: ["T1"], soEstes: true })])
        ];
    }

    // Os kits das submontagens chegam pelo consumo (um kit dura 6 min)
    function programacoes() {
        return [1, 2, 3, 4].map(n => ({ posto: "S" + n, missao: "M10" + n, ativo: true, modo: "consumo", dura_min: 6, folga_min: 1,
            inicio: "06:00", fim: "22:00", dias: [1, 2, 3, 4, 5, 6], primeiro: "janela" }))
            .concat([{ posto: "MONT", missao: "M140", ativo: true, modo: "intervalo", intervalo_min: 20, inicio: "06:00", fim: "22:00", dias: [1, 2, 3, 4, 5, 6], primeiro: "janela" }]);
    }

    // AGVs virtuais da apresentação: id, modelo e onde começam
    function frotaVirtual() {
        return [
            { id: "G1", nome: "Garra 1", modelo: "atta-g-o", ponto: "B01" },
            { id: "G2", nome: "Garra 2", modelo: "atta-g-o", ponto: "B02" },
            { id: "E1", nome: "Elevação 1", modelo: "atta-e-o", ponto: "B03" },
            { id: "E2", nome: "Elevação 2", modelo: "atta-e-o", ponto: "W02" },
            { id: "R1", nome: "Roletes 1", modelo: "atta-r-o", ponto: "W01" },
            { id: "T1", nome: "Rebocador 1", modelo: "atta-t-o", ponto: "SUPER" }
        ];
    }

    // 0.29: hotel de dois andares com um elevador (ambientes + Eciton I/O do elevador).
    // Térreo: recepção, berço e espera no corredor; 1º andar (3,5 m acima): dois quartos.
    // A cabine fica ao norte do corredor, porta para o sul: o Atta entra virado para 90°.
    function hotel() {
        const p = Planta.criarVazia("Hotel de exemplo");
        p.dimensoes = { largura: 30, altura: 12 };
        p.grade = 0.5;
        p.ambientes = [
            { id: "T", nome: "Térreo", tipo: "andar", cota: 0, x: 0, y: 0 },
            { id: "A1", nome: "1º andar", tipo: "andar", cota: 3.5, x: 0, y: 0, dimensoes: { largura: 30, altura: 12 }, desenho: null, fundo: null, galpao3d: null }
        ];
        p.dispositivos = [{ id: "IO1", nome: "Elevador social" }];
        p.elevadores = [{ id: "EL1", nome: "Elevador social", dispositivo: "IO1", entPorta: 1, esperaS: 12, viagemS: 6, pulsoMs: 600 }];
        p.estacoes = [{ id: "REC", nome: "Recepção" }, { id: "Q101", nome: "Quarto 101" }, { id: "Q102", nome: "Quarto 102" }];
        let tag = 0x90;
        const rfid = () => "0B" + (tag++).toString(16).toUpperCase().padStart(8, "0");
        const no = (id, tipo, x, y, extra = {}) => p.nos.push(Object.assign({ id, tipo, nome: "", x, y, rfid: tipo === "ELEVADOR" ? "" : rfid(), orientacaoChegada: null, barreira: 0 }, extra));
        const seg = (id, a, b) => p.segmentos.push({ id, tipo: "LINHA", a, b, sentido: "DUPLO", velocidadeMaxima: 0, barreira: 0, tags: [] });
        // Térreo (corredor y = 4)
        no("R01", "REFERENCIA", 3, 4); no("R02", "REFERENCIA", 10, 4); no("R03", "REFERENCIA", 18, 4); no("R04", "REFERENCIA", 24, 4);
        no("B01", "BERCO", 3, 1.5, { nome: "Berço", orientacaoChegada: 270, barreira: 300 });
        no("REC", "ESTACAO", 10, 1.5, { estacao: "REC", orientacaoChegada: 270, barreira: 300 });
        no("W01", "ESPERA", 18, 1.5, { nome: "Espera" });
        no("L01", "ELEVADOR", 24, 7.5, { elevador: "EL1", porta: 90, rele: 1, nome: "Elevador (térreo)" });
        seg("S01", "R01", "R02"); seg("S02", "R02", "R03"); seg("S03", "R03", "R04"); seg("S04", "R04", "L01");
        seg("S05", "R01", "B01"); seg("S06", "R02", "REC"); seg("S07", "R03", "W01");
        // 1º andar
        const a1 = { amb: "A1" };
        no("R11", "REFERENCIA", 24, 4, a1); no("R12", "REFERENCIA", 18, 4, a1); no("R13", "REFERENCIA", 10, 4, a1); no("R14", "REFERENCIA", 3, 4, a1);
        no("Q101", "ESTACAO", 18, 7.5, Object.assign({ estacao: "Q101", orientacaoChegada: 90, barreira: 300 }, a1));
        no("Q102", "ESTACAO", 10, 7.5, Object.assign({ estacao: "Q102", orientacaoChegada: 90, barreira: 300 }, a1));
        no("W11", "ESPERA", 3, 1.5, Object.assign({ nome: "Espera 1º" }, a1));
        no("L11", "ELEVADOR", 24, 7.5, Object.assign({ elevador: "EL1", porta: 90, rele: 2, nome: "Elevador (1º)" }, a1));
        seg("S11", "R11", "R12"); seg("S12", "R12", "R13"); seg("S13", "R13", "R14"); seg("S14", "R11", "L11");
        seg("S15", "R12", "Q101"); seg("S16", "R13", "Q102"); seg("S17", "R14", "W11");
        // paredes e portas (objetos) dos dois andares
        p.layout.push({ id: "L01", tipo: "PAREDE", nome: "", x: 15, y: 9.6, largura: 30, profundidade: 0.2, rotacao: 0 });
        p.layout.push({ id: "L02", tipo: "BANCADA", nome: "Balcão", x: 10, y: 0.4, largura: 3, profundidade: 0.6, rotacao: 0 });
        p.layout.push({ id: "L03", tipo: "PAREDE", nome: "", x: 15, y: 9.6, largura: 30, profundidade: 0.2, rotacao: 0, amb: "A1" });
        p.layout.push({ id: "L04", tipo: "PAREDE", nome: "", x: 14, y: 9, largura: 0.2, profundidade: 4, rotacao: 0, amb: "A1" });
        return Planta.normalizar(p);
    }
    function missoesHotel() {
        return [
            { id: "M201", nome: "Recepção → Quarto 101", etapas: [{ tipo: "IR_PARA", destino: "REC" }, { tipo: "IR_PARA", destino: "Q101" }, { tipo: "AGUARDAR", tempo: 3 }, { tipo: "IR_PARA", destino: "REC" }] },
            { id: "M202", nome: "Recepção → Quarto 102", etapas: [{ tipo: "IR_PARA", destino: "Q102" }, { tipo: "AGUARDAR", tempo: 3 }, { tipo: "IR_PARA", destino: "B01" }] }
        ];
    }


    /* ========================================================
       METALÚRGICA ORION (0.42): a demonstração do abastecimento
       ========================================================
       Fábrica fictícia de 120 × 80 m (a escala de um galpão real grande) com 24 postos em
       4 linhas, para apresentar o Eciton inteiro: reposição por bandejas (com e sem a
       retirada periódica das vazias), troca de carrinho, entre postos e retirada para a
       expedição. Anel de mão única (anti-horário) com um corredor central (oeste → leste);
       supermercado de kits e de carrinhos a oeste, expedição e berços a leste.
         Linha 1 · Chicotes (A1–A6): reposição, retirada a cada 15 min (A1 a cada 10)
         Linha 2 · Painéis  (B1–B6): reposição; B1–B3 com retirada, B4–B6 só pelo tablet
         Linha 3 · Estamparia (C1–C6): troca de carrinho (C1–C4) e retirada (C5, C6)
         Linha 4 · Solda, pintura e embalagem (D1–D6): entre postos, retirada e reposição
       Frota: 6 Atta E-O (E1–E6). Tudo inventado: nomes, part numbers e números. */
    const NOME_ORION = "Metalúrgica Orion (demonstração)";
    const XS = [25, 35, 45, 55, 65, 75];
    const CORES_PN = ["amarelo", "azul", "verde", "rosa", "laranja", "roxo", "vermelho", "branco", "cinza"];
    const ITENS = {
        chicote: ["Terminal fêmea 2,8 mm", "Terminal macho 6,3 mm", "Conector 4 vias", "Conector 8 vias", "Abraçadeira 150 mm", "Fita isolante preta", "Tubo corrugado 10 mm",
                  "Capa de terminal", "Ilhós de borracha", "Fusível 10 A", "Porta-fusível", "Selo de vedação", "Etiqueta do chicote", "Trava secundária"],
        painel:  ["Parafuso M6 × 16", "Porca M6", "Arruela lisa 6", "Trilho DIN 35", "Borne 2,5 mm²", "Borne terra", "Canaleta 40 × 40", "Disjuntor 16 A", "Contator 9 A",
                  "Prensa-cabo PG9", "Etiqueta de borne", "Tampa de canaleta"],
        embalagem: ["Caixa 30 × 20", "Caixa 40 × 30", "Fita adesiva", "Plástico bolha", "Etiqueta de expedição", "Calço de papelão", "Saco plástico", "Cantoneira"]
    };
    function pnsDe(tipo, base, n, deslocar = 0) {
        return ITENS[tipo].slice(0, n).map((nome, i) => ({ pn: `${base}-${String(101 + i * 7 + deslocar * 3).padStart(4, "0")}`, nome, cor: CORES_PN[(i + deslocar) % CORES_PN.length] }));
    }

    function orion() {
        const p = Planta.criarVazia(NOME_ORION);
        p.dimensoes = { largura: 120, altura: 80 };
        p.grade = 1;
        let tag = 0x400;
        const rfid = () => "0D" + (tag++).toString(16).toUpperCase().padStart(8, "0");
        const no = (id, x, y, tipo = "REFERENCIA", extra = {}) => { const n = Object.assign({ id, tipo, nome: "", x, y, rfid: rfid(), orientacaoChegada: null, barreira: 0 }, extra); p.nos.push(n); return n.id; };
        let ns = 0;
        const seg = (a, b, sentido = "A_PARA_B", extra = {}) => { const s = Object.assign({ id: "S" + String(++ns).padStart(3, "0"), tipo: "LINHA", a, b, sentido, velocidadeMaxima: 0, barreira: 0, tags: [] }, extra); p.segmentos.push(s); return s; };
        const cadeia = (ids, sentido = "A_PARA_B") => { for (let i = 1; i < ids.length; i++) seg(ids[i - 1], ids[i], sentido); };
        const estacao = (id, nome, x, y, ori, ligarEm, funcao) => {
            p.estacoes.push(Object.assign({ id, nome, carga: "CARRINHO" }, funcao ? { funcao } : {}));
            no(id, x, y, "ESTACAO", { estacao: id, orientacaoChegada: ori });
            seg(ligarEm, id, "DUPLO");
        };
        const parada = (id, nome, tipo, x, y, ori, ligarEm) => { no(id, x, y, tipo, { nome, orientacaoChegada: ori }); seg(ligarEm, id, "DUPLO"); };
        // um ramal de mão dupla (só um Atta dentro por vez): a entrada no anel e um tronco com as estações
        const ramal = (entrada, tronco) => { cadeia(tronco, "DUPLO"); };

        // ---------- o anel (anti-horário), só com as entradas dos ramais ----------
        no("CSO", 10, 12); no("S30", 30, 12, "REFERENCIA", { nome: "Linha 1 · entrada" }); no("S60", 60, 12, "REFERENCIA", { nome: "Linha 1 · entrada 2" }); no("S88", 88, 12); no("CSE", 110, 12);
        no("E30", 110, 30); no("E40", 110, 40, "REFERENCIA", { nome: "Corredor leste" }); no("E54", 110, 54); no("CNE", 110, 68);
        no("N100", 100, 68); no("N86", 86, 68); no("N78", 78, 68); no("N62", 62, 68); no("N48", 48, 68); no("N34", 34, 68); no("N20", 20, 68); no("CNO", 10, 68);
        no("O60", 10, 60); no("O40", 10, 40, "REFERENCIA", { nome: "Corredor oeste" }); no("O30", 10, 30);
        cadeia(["CSO", "S30", "S60", "S88", "CSE", "E30", "E40", "E54", "CNE", "N100", "N86", "N78", "N62", "N48", "N34", "N20", "CNO", "O60", "O40", "O30", "CSO"]);

        // ---------- linha 1 (sul): dois ramais de 3 postos ----------
        [[30, [25, 30, 35]], [60, [55, 60, 65]]].forEach(([xe, xs]) => {
            const t = xs.map(x => no(`TA${x}`, x, 8));
            seg(`S${xe}`, `TA${xe}`, "DUPLO");
            cadeia(t, "DUPLO");
        });
        [25, 30, 35, 55, 60, 65].forEach((x, i) => estacao(`A${i + 1}`, `Chicote ${i + 1}`, x, 4.6, 270, `TA${x}`));

        // ---------- linhas 2 e 4 (meio): um ramal do oeste e um do leste ----------
        const oeste = [20, 30, 40], leste = [100, 90, 80];
        cadeia(["O40"].concat(oeste.map(x => no(`M${x}`, x, 40, "REFERENCIA", { nome: `Corredor central ${x}` }))), "DUPLO");
        cadeia(["E40"].concat(leste.map(x => no(`M${x}`, x, 40, "REFERENCIA", { nome: `Corredor central ${x}` }))), "DUPLO");
        const xsBD = [20, 30, 40, 80, 90, 100];
        xsBD.forEach((x, i) => estacao(`B${i + 1}`, `Painel ${i + 1}`, x, 43.4, 90, `M${x}`));
        xsBD.forEach((x, i) => estacao(`D${i + 1}`, ["Solda 1", "Solda 2", "Solda 3", "Pintura", "Embalagem 1", "Embalagem 2"][i], x, 36.6, 270, `M${x}`));

        // ---------- linha 3 (norte): cada prensa num ramal (a prensa e as vagas dos dois carrinhos) ----------
        [20, 34, 48, 62].forEach((x, i) => {
            const k = no(`K${x}`, x, 72), ka = no(`K${x}a`, x - 3, 72), kb = no(`K${x}b`, x + 3, 72);
            seg(`N${x}`, k, "DUPLO"); seg(ka, k, "DUPLO"); seg(k, kb, "DUPLO");
            estacao(`C${i + 1}`, `Prensa ${i + 1}`, x, 75.4, 90, k);
            estacao(`C${i + 1}V1`, `Prensa ${i + 1} · vaga 1`, x - 3, 75.4, 90, ka, "vaga");
            estacao(`C${i + 1}V2`, `Prensa ${i + 1} · vaga 2`, x + 3, 75.4, 90, kb, "vaga");
        });
        estacao("C5", "Prensa 5", 78, 71.4, 90, "N78");
        estacao("C6", "Dobradeira", 86, 71.4, 90, "N86");

        // ---------- supermercado de kits (oeste): o ramal com as 3 vagas do carrinho de rota ----------
        seg("O60", no("TK60", 6, 60), "DUPLO");
        cadeia([no("TK64", 6, 64), "TK60", no("TK56", 6, 56), no("TK52", 6, 52)], "DUPLO");
        estacao("SUPK", "Supermercado de kits", 2.6, 64, 180, "TK64", "supermercado");
        [60, 56, 52].forEach((y, i) => estacao(`VR${i + 1}`, `Vaga do carrinho de rota ${i + 1}`, 2.6, y, 180, `TK${y}`, "vaga"));
        estacao("SUPC", "Supermercado de carrinhos", 6.6, 30, 180, "O30", "supermercado");

        // ---------- expedição, esperas e garagem dos berços (leste) ----------
        estacao("EXP", "Expedição", 113.4, 30, 0, "E30", "expedicao");
        parada("W01", "Espera sul", "ESPERA", 88, 15.4, 90, "S88");
        parada("W02", "Espera norte", "ESPERA", 100, 64.6, 270, "N100");
        seg("E54", no("G54", 114, 54), "DUPLO");
        cadeia([no("G46", 114, 46), no("G50", 114, 50), "G54", no("G58", 114, 58), no("G62", 114, 62), no("G66", 114, 66)], "DUPLO");
        [46, 50, 54, 58, 62, 66].forEach((y, i) => parada(`B0${i + 1}`, `Berço ${i + 1}`, "BERCO", 116.6, y, 0, `G${y}`));

        // sem curvas de concordância: o Atta é omnidirecional e vira no próprio canto
        // (a curva ao lado do canto criaria um encontro de dois caminhos colados)
        p.nos.forEach(n => { if (!n.rfid) n.rfid = rfid(); });

        // ---------- o layout ----------
        let nl = 0;
        const obj = (tipo, x, y, largura, profundidade, nome = "", extra = {}) =>
            p.layout.push(Object.assign({ id: "L" + String(++nl).padStart(3, "0"), tipo, nome, x, y, largura, profundidade, rotacao: 0 }, extra));
        obj("CORREDOR", 60, 12, 101, 3); obj("CORREDOR", 60, 68, 101, 3);
        obj("CORREDOR", 10, 40, 3, 57); obj("CORREDOR", 110, 40, 3, 57);
        obj("CORREDOR", 25, 40, 30, 2.4); obj("CORREDOR", 95, 40, 30, 2.4);
        // linha 1 (sul)
        [25, 30, 35, 55, 60, 65].forEach((x, i) => { obj("FLOW_RACK", x - 1, 2.4, 1.8, 1, `Chicote ${i + 1}`); obj("PESSOA", x + 1.6, 2.2, 0.5, 0.4, ""); });
        obj("BANCADA", 30, 0.7, 14, 0.9, "Linha 1 · Chicotes"); obj("BANCADA", 60, 0.7, 14, 0.9, "");
        // linhas 2 e 4 (meio)
        xsBD.forEach((x, i) => { obj("FLOW_RACK", x - 1, 45.6, 1.8, 1, `Painel ${i + 1}`); obj("PESSOA", x + 1.6, 45.8, 0.5, 0.4, ""); });
        obj("BANCADA", 30, 47.6, 24, 0.9, "Linha 2 · Painéis"); obj("BANCADA", 90, 47.6, 24, 0.9, "");
        [20, 30, 40].forEach((x, i) => obj("SOLDA", x, 33, 2.6, 2.6, `Solda ${i + 1}`));
        obj("MAQUINA", 80, 33.2, 5, 3, "Cabine de pintura");
        [90, 100].forEach((x, i) => { obj("BANCADA", x + 1.4, 34.2, 2.2, 1, `Embalagem ${i + 1}`); obj("PESSOA", x + 1.4, 33, 0.5, 0.4, ""); obj("FLOW_RACK", x - 1.4, 34.2, 1.4, 1, ""); });
        obj("ESTEIRA", 60, 30, 16, 0.8, "Linha 4 · da solda para a pintura");
        // linha 3 (norte)
        [20, 34, 48, 62].forEach((x, i) => obj("PRENSA", x, 78.2, 3, 2.2, `Prensa ${i + 1}`));
        obj("PRENSA", 78, 74.6, 3, 2.2, "Prensa 5"); obj("MAQUINA", 86, 74.6, 4, 2, "Dobradeira");
        // supermercados (oeste)
        [60, 56, 52].forEach(y => obj("PALETE", 0.8, y, 1, 1.2, ""));
        obj("FLOW_RACK", 0.7, 64, 1.2, 3, "Supermercado de kits"); obj("BANCADA", 0.8, 47.5, 1.2, 4, "Bancada de montagem"); obj("PESSOA", 2.4, 47.5, 0.5, 0.4, "");
        [22, 26, 34, 38].forEach(y => obj("PORTA_PALETE", 1.4, y, 2.4, 3, "", { rotacao: 90 }));
        obj("PALETE", 3.6, 30, 1.2, 1, "Carrinhos de chapa");
        // centro do anel: estoque intermediário e estrutura
        obj("PORTA_PALETE", 60, 22, 30, 2.6, "Estoque intermediário"); obj("PORTA_PALETE", 60, 56, 30, 2.6, "Estoque intermediário");
        obj("CELULA_ROBO", 60, 40, 5, 5, "Célula de robô");
        // expedição e garagem (leste)
        [20, 26, 34].forEach((y, i) => obj("DOCA", 119.7, y, 0.4, 4, `Doca ${i + 1}`, { rotacao: 90 }));
        obj("PALETE", 116.5, 24, 1.2, 1); obj("PALETE", 116.5, 36, 1.2, 1); obj("EMPILHADEIRA", 117, 17, 2.3, 1.1, "Empilhadeira");
        [46, 50, 54, 58, 62, 66].forEach(y => obj("CARREGADOR", 118.4, y, 0.6, 0.3));
        [30, 90].forEach(x => [24, 56].forEach(y => obj("PILAR", x, y, 0.5, 0.5)));
        obj("ESCRITORIO", 106, 75.5, 12, 8, "Escritório"); obj("ESCRITORIO", 100, 4.5, 14, 7, "Qualidade");
        obj("PORTAO", 45, 0.15, 6, 0.25, "Recebimento");
        obj("FAIXA_PEDESTRE", 45, 12, 1.2, 3.4, "Faixa da linha 1"); obj("FAIXA_PEDESTRE", 70, 68, 1.2, 3.4, "Faixa da estamparia");
        obj("CRUZAMENTO_EMPILHADEIRA", 110, 21, 3.4, 3.4, "Cruzamento da expedição");
        obj("ZONA_LENTA", 6, 58, 3, 14, "Supermercado", { velocidadeMaxima: 0.8 });
        obj("AREA_LIVRE", 1.4, 16, 2.2, 2.4, "Saída de emergência"); obj("PORTA", 0.12, 16, 1.2, 0.15, "Saída de emergência", { rotacao: 90 });
        p.escala = { confirmada: true, por: "planta de demonstração", em: "2026-12-29T00:00:00Z", metodo: "manual", nota: "medidas de projeto" };
        const pronta = Planta.normalizar(p);
        pronta.revisao = 1;
        return pronta;
    }

    function orionPostos() {
        let nf = 0;
        const F = (modo, extra) => Object.assign({ id: "F" + (++nf), modo, prioridade: 1, modelos: ["atta-e-o-serie"] }, extra);
        const posto = (id, nome, fluxos, extra = {}) => Object.assign({ id, nome, estacao: id, ponto: id, permiteUrgente: true, usuarios: [], ativo: true, fluxos, botoes: [] }, extra);
        const r = [];
        [1, 2, 3, 4, 5, 6].forEach(n => r.push(posto(`A${n}`, `Chicote ${n}`, [F("reposicao", { nome: "Estante de componentes", de: "SUPK", partNumbers: pnsDe("chicote", `47${n}`, 10 + (n % 3) * 2, n), retiradaMin: n === 1 ? 10 : undefined })])));
        [1, 2, 3, 4, 5, 6].forEach(n => r.push(posto(`B${n}`, `Painel ${n}`, [F("reposicao", { nome: "Estante de fixadores", de: "SUPK", partNumbers: pnsDe("painel", `58${n}`, 9 + (n % 3), n), retiradaMin: n >= 4 ? 0 : undefined })])));
        [1, 2, 3, 4].forEach(n => r.push(posto(`C${n}`, `Prensa ${n}`, [F("troca", { nome: "Chapa", de: "SUPC", carrinhos: [{ id: "C1", nome: "Carrinho 1", vaga: `C${n}V1`, tag: "" }, { id: "C2", nome: "Carrinho 2", vaga: `C${n}V2`, tag: "" }] })])));
        r.push(posto("C5", "Prensa 5", [F("retirada", { nome: "Peças prontas", para: "EXP" })]));
        r.push(posto("C6", "Dobradeira", [F("retirada", { nome: "Peças dobradas", para: "EXP" })]));
        [1, 2, 3].forEach(n => r.push(posto(`D${n}`, `Solda ${n}`, [F("entre_postos", { nome: "Para a pintura", paraPosto: "D4" })])));
        r.push(posto("D4", "Pintura", [F("retirada", { nome: "Para a expedição", para: "EXP" })]));
        [5, 6].forEach(n => r.push(posto(`D${n}`, `Embalagem ${n - 4}`, [F("reposicao", { nome: "Material de embalagem", de: "SUPK", partNumbers: pnsDe("embalagem", `69${n}`, 8, n), retiradaMin: 0 })])));
        r.forEach(p => p.fluxos.forEach(f => { if (f.retiradaMin === undefined) delete f.retiradaMin; }));
        return r;
    }
    // a programação: a troca alternada das prensas pelo consumo, as retiradas e as soldas a cada X min
    function orionProgramacoes(postos) {
        const ps = postos || orionPostos();
        const dia = { inicio: "00:00", fim: "23:59", dias: [0, 1, 2, 3, 4, 5, 6], primeiro: "janela", ativo: true };
        const fl = id => ps.find(p => p.id === id).fluxos[0].id;
        return [1, 2, 3, 4].map(n => Object.assign({ posto: `C${n}`, missao: "TROCA", modo: "consumo", dura_min: 14 + n * 2, folga_min: 2 }, dia))
            .concat(["C5", "C6", "D4"].map((id, i) => Object.assign({ posto: id, missao: `${fl(id)}-R`, modo: "intervalo", intervalo_min: 18 + i * 4 }, dia)))
            .concat(["D1", "D2", "D3"].map((id, i) => Object.assign({ posto: id, missao: `${fl(id)}-E`, modo: "intervalo", intervalo_min: 15 + i * 3 }, dia)));
    }
    // o almoxarifado: 3 carrinhos de rota, 3 vagas no supermercado de kits, sem circuito (cada carrinho sai quando fica pronto)
    function orionAlmox() {
        return {
            circuitos: [],
            carrinhos: [1, 2, 3].map(n => ({ id: `R${n}`, nome: `Rota ${n}`, tag: "", niveis: 2, porNivel: 2, ativo: true })),
            vagas: [1, 2, 3].map(n => ({ id: `VG${n}`, nome: `Vaga ${n}`, ponto: `VR${n}`, ordem: n, supermercado: "SUPK", carrinho: `R${n}`, estado: "montando", viagem: null, vazias: 0 })),
            reposicoes: [], viagens: [], retiradas: {}, seqR: 0, seqV: 0
        };
    }
    function orionFrota() {
        return [1, 2, 3, 4, 5, 6].map(n => ({ id: `E${n}`, nome: `Atta E${n}`, modelo: "atta-e-o-serie", ponto: `B0${n}` }));
    }
    function orionMissoes() {
        return [
            { id: "M901", nome: "Ir para a espera sul", prioridade: 0, etapas: [{ tipo: "IR_PARA", destino: "W01" }] },
            { id: "M902", nome: "Ir para a espera norte", prioridade: 0, etapas: [{ tipo: "IR_PARA", destino: "W02" }] },
            { id: "M903", nome: "Ir para o berço 1", prioridade: 0, etapas: [{ tipo: "IR_PARA", destino: "B01" }] }
        ];
    }

    return { NOME, NOME_PEQUENA, planta, missoes, postos, programacoes, frotaVirtual, plantaPequena, missoesPequenas, postosPequenos, hotel, missoesHotel,
             NOME_ORION, orion, orionPostos, orionProgramacoes, orionAlmox, orionFrota, orionMissoes };
});
