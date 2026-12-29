/* ============================================================
   NUVEM — login, empresa e dados no Supabase
   ============================================================
   Três modos:
     local  config.js vazio: tudo fica neste navegador, sem login
            (como antes; usado também nos testes).
     nuvem  config.js com o projeto Supabase: login, empresa, papéis;
            AGVs, planta e missões ficam no banco.
     demo   "Ver demonstração" na tela de entrada: igual ao local,
            com a planta e as missões de exemplo, sem conta.

   O resto do site continua lendo os dados do localStorage (que vira
   uma cópia local do banco) e avisa a Nuvem quando grava:
     Nuvem.salvarMissoes(lista), Nuvem.salvarPlanta(rascunho, publicada),
     Nuvem.salvarAgv(id, nome, idAntigo), Nuvem.removerAgv(id)
   Permissões: Nuvem.pode("ver" | "operar" | "administrar" | "pedir" |
   "despachar" | "urgente"). Postos (0.13): Nuvem.postos(), salvarPosto,
   removerPosto; pedidos ficam no despacho.js (usa Nuvem.cliente()).
*/
(function (raiz) {
    "use strict";

    const cfg = Object.assign({}, raiz.CONFIG_NUVEM || {});
    // Aceita os enganos comuns no config.js: link do painel do Supabase,
    // barra ou /rest/v1 no fim, espaços.
    cfg.url = String(cfg.url || "").trim()
        .replace(/^https?:\/\/(?:app\.)?supabase\.com\/dashboard\/project\/([a-z0-9]+).*$/i, "https://$1.supabase.co")
        .replace(/\/(rest|auth)\/v1.*$/i, "")
        .replace(/\/+$/, "");
    cfg.chave = String(cfg.chave || "").trim();
    const CONFIGURADA = Boolean(cfg.url && cfg.chave);
    const URL_BIBLIOTECA = cfg.biblioteca || "vendor/supabase.js";   // 0.37: cópia local (abre sem internet)
    const CHAVES_DADOS = ["plantaAGV2", "plantaAGV2Publicada", "missoesAGV", "agvsFrota", "agvSelecionado", "telaAtual", "postosFrota", "pedidosFrota",
                          "manutencoesFrota", "copiasConfig", "historicoFrota"];
    const PAPEIS = { fornecedor: "Fornecedor", admin: "Administrador", operador: "Operador", lider: "Líder", posto: "Posto", manutencao: "Manutenção", visualizador: "Visualizador", almoxarifado: "Almoxarifado" };
    const NIVEIS = {
        ver: ["fornecedor", "admin", "operador", "lider", "posto", "manutencao", "visualizador", "almoxarifado"],
        operar: ["fornecedor", "admin", "operador"],
        administrar: ["fornecedor", "admin"],
        pedir: ["fornecedor", "admin", "operador", "posto"],
        despachar: ["fornecedor", "admin", "operador", "posto"],
        urgente: ["fornecedor", "admin", "operador", "lider"],
        // 0.14
        manutencao: ["fornecedor", "admin", "operador", "manutencao"],
        documentacao: ["fornecedor", "admin", "manutencao"],
        copiar_config: ["fornecedor", "admin", "operador", "posto", "manutencao"],
        // 0.19: fechar e reabrir corredores
        trafego: ["fornecedor", "admin", "operador", "lider"],
        // 0.20: calendário da fábrica (turnos, intervalos, paradas)
        calendario: ["fornecedor", "admin", "lider"],
        // 0.21: estudo de frota
        // 0.22: só a E4M (o cliente vê o relatório pelo link)
        estudo: ["fornecedor"],
        // 0.23: baterias (carregar agora, liberar o carregador, pular a fila)
        bateria: ["fornecedor", "admin", "operador", "lider"],
        // 0.39: montar os carrinhos de rota e mexer nos pedidos de reposição
        almoxarifado: ["fornecedor", "admin", "operador", "almoxarifado"]
    };
    // Comandos que o despachante manda (o tablet do posto também despacha)
    // 0.23: a aba que despacha também manda a bateria (perfil, carregar) e o desvio automático
    const TOPICOS_DESPACHO = /^comando\/(fila|fila\/adicionar|saidas|bateria|desvio|confirmar_etapa)$/;   // 0.38: o tablet do posto confirma a etapa
    // Comandos que mudam o AGV em si (parâmetros, firmware, calibração): só admin.
    const TOPICOS_ADMIN = /^comando\/(broker|configuracao|ota|calibracao_qtr|calibracao_mecanica|trafego)$/;
    // Papel Manutenção (0.14): mexe no AGV (manual, calibração, configuração, autoteste), não roda missão
    const TOPICOS_MANUTENCAO = /^comando\/(manutencao|manual|garra\/movimento|garra\/parar|definir_posicao|calibracao_qtr|calibracao_mecanica|configuracao|autoteste|trafego)$/;

    let modo = "local";
    let cliente = null, usuario = null, perfil = null, empresa = null;
    let dados = null;
    let conexaoMqttEmpresa = null;
    let fotoMissoes = new Map();
    let revisaoNuvem = 0, publicando = 0, rascunhoNuvem = "null", timerRascunho = null, rascunhoPendente = null;
    // 0.33: o carimbo (atualizado_em) da planta que esta tela conhece. Se outro aparelho
    // (ou outra aba, mesmo com o mesmo usuário) gravar depois, o rascunho daqui não
    // passa por cima: avisa e pede para atualizar.
    let plantaCarimbo = null, conflitoPlanta = false, ultimaGravacao = 0, escondidaDesde = 0;
    let fila = Promise.resolve();
    let pendentes = 0;
    let carregado = false;
    let avisoRemoto = null, ultimoAvisoBloqueio = 0;
    let resolverPronto;
    const pronto = new Promise(r => { resolverPronto = r; });

    const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const ler = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
    const gravar = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sem espaço */ } };
    const apagar = k => { try { localStorage.removeItem(k); } catch (e) { /* ignora */ } };

    function limparCopiaLocal() {
        CHAVES_DADOS.forEach(apagar);
        apagar("cacheNuvem");
    }

    /* ========================================================
       INÍCIO
       ======================================================== */

    // Demonstração (0.15): só por link com prazo (?demo=código), conferido no banco
    // toda vez que o site abre. Sem botão público na entrada.
    let demoExpira = null, avisoDemo = "", demoBloqueada = null;
    // 0.42.1: a demonstração e a conta da empresa não dividem o navegador. As abas do mesmo
    // navegador dividem a cópia local dos dados: a demonstração escreveria a fábrica fictícia
    // em cima da cópia da empresa (e uma aba logada poderia subir isso para a nuvem).
    function contaNesteNavegador() {
        try {
            if (ler("cacheNuvem")) return true;
            for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (/^sb-.+-auth-token$/.test(k || "") && ler(k)) return true; }
        } catch (e) { /* ignora */ }
        return false;
    }
    const DEMO_VIVA = "demoAbertaEm";
    function demoAbertaAgora() { const t = Number(ler(DEMO_VIVA)) || 0; return t > 0 && Date.now() - t < 20000; }
    async function conferirDemo() {
        const daUrl = new URLSearchParams(location.search).get("demo");
        if (daUrl) {
            try { sessionStorage.setItem("codigoDemo", daUrl); } catch (e) { /* ignora */ }
            const q = new URLSearchParams(location.search);
            q.delete("demo");
            history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash);
        }
        sessionStorage.removeItem("modoDemo");          // o botão antigo
        let codigo = null;
        try { codigo = sessionStorage.getItem("codigoDemo"); } catch (e) { /* ignora */ }
        if (!codigo) return false;
        if (contaNesteNavegador()) {
            // nem confere (nem conta o uso do link): avisa e segue para a conta
            demoBloqueada = location.origin + location.pathname + "?demo=" + encodeURIComponent(codigo);
            try { sessionStorage.removeItem("codigoDemo"); } catch (e) { /* ignora */ }
            return false;
        }
        try {
            if (!raiz.supabase) await carregarScript(URL_BIBLIOTECA);
            const anonimo = raiz.supabase.createClient(cfg.url, cfg.chave, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
            const { data, error } = await anonimo.rpc("entrar_demo", { p_codigo: codigo, p_contar: Boolean(daUrl) });
            if (error) throw error;
            if (data?.ok) { demoExpira = Date.parse(data.expira_em); return true; }
            avisoDemo = data?.motivo === "expirado" ? "Este link de demonstração expirou. Peça um novo para a E4M."
                : data?.motivo === "cancelado" ? "Este link de demonstração foi cancelado." : "Link de demonstração inválido.";
        } catch (e) {
            avisoDemo = "Não deu para conferir o link de demonstração agora. Tente de novo em instantes.";
        }
        try { sessionStorage.removeItem("codigoDemo"); } catch (e) { /* ignora */ }
        return false;
    }

    async function iniciar(scripts) {
        try {
            if (!CONFIGURADA) {
                modo = "local";
            } else if (await conferirDemo()) {
                modo = "demo";
                // o fornecedor pode cancelar a qualquer hora: confere de novo de tempos em tempos
                setInterval(async () => { if (!(await conferirDemo())) { limparCopiaLocal(); location.reload(); } }, 5 * 60000);
                // avisa as outras abas deste navegador que há uma demonstração aberta
                gravar(DEMO_VIVA, String(Date.now()));
                try { sessionStorage.setItem("demoNestaAba", "1"); } catch (e) { /* ignora */ }
                setInterval(() => gravar(DEMO_VIVA, String(Date.now())), 5000);
                addEventListener("pagehide", () => apagar(DEMO_VIVA));
            } else {
                modo = "nuvem";
                montarEntrada();
                if (demoBloqueada) await esperarPainel("demoBloqueada", { link: demoBloqueada });
                // (a própria aba que era a demonstração e voltou para a entrada não conta)
                let minha = false;
                try { minha = sessionStorage.getItem("demoNestaAba") === "1"; sessionStorage.removeItem("demoNestaAba"); } catch (e) { /* ignora */ }
                if (minha) apagar(DEMO_VIVA);
                while (demoAbertaAgora()) await esperarPainel("demoAberta");
                // uma demonstração já rodou neste navegador: a cópia local é dela, baixa tudo de novo
                if (ler("demoOrion")) { limparCopiaLocal(); ["demoOrion", "demoOrionEstado", "demoOrionFrota"].forEach(apagar); }
                await entrarNaNuvem();
            }
            aplicarPapel();
            await carregarScripts(scripts);
            carregado = true;
            desenharConta();
            esconderEntrada();
            if (modo === "nuvem") { iniciarTempoReal(); iniciarSincronia(); }
            document.body.dataset.pronto = modo;
            resolverPronto(modo);
        } catch (erro) {
            console.error(erro);
            mostrarPainel("erro", { mensagem: traduzirErro(erro) });
        }
    }

    function carregarScript(src) {
        return new Promise((resolver, rejeitar) => {
            const s = document.createElement("script");
            s.src = src;
            s.async = false;
            s.onload = () => resolver();
            s.onerror = () => rejeitar(new Error(`Não foi possível carregar ${src}.`));
            document.body.appendChild(s);
        });
    }

    function carregarScripts(lista) {
        // todos de uma vez, executados na ordem (async = false)
        return Promise.all(lista.map(carregarScript));
    }

    async function entrarNaNuvem() {
        mostrarPainel("carregando", { texto: "Conectando…" });
        if (!raiz.supabase) await carregarScript(URL_BIBLIOTECA);
        cliente = raiz.supabase.createClient(cfg.url, cfg.chave, {
            auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
        });
        let recuperacao = /type=recovery/.test(location.hash);
        cliente.auth.onAuthStateChange(evento => {
            if (evento === "PASSWORD_RECOVERY") recuperacao = true;
            if (evento === "SIGNED_OUT" && carregado) {
                limparCopiaLocal();
                location.reload();
            }
        });
        let { data: { session } } = await cliente.auth.getSession();
        if (session && recuperacao) {
            await pedirNovaSenha();
            history.replaceState(null, "", location.pathname + location.search);
        }
        for (;;) {
            if (!session) session = await pedirLogin();
            usuario = session.user;
            const resultado = await carregarPerfilEEmpresa();
            if (resultado === "ok") break;
            if (resultado === "sair") {
                await cliente.auth.signOut();
                session = null;
            }
            // "tentar": carrega de novo com a mesma sessão
        }
        const dono = `${usuario.id}:${empresa.id}`;
        if (ler("cacheNuvem") !== dono) {
            limparCopiaLocal();
            gravar("cacheNuvem", dono);
        }
        mostrarPainel("carregando", { texto: `Carregando ${empresa.nome}…` });
        await baixarDados();
    }

    async function carregarPerfilEEmpresa() {
        mostrarPainel("carregando", { texto: "Carregando o seu acesso…" });
        const { data: p, error } = await cliente.from("perfis").select("*").eq("usuario_id", usuario.id).maybeSingle();
        if (error) throw error;
        perfil = p;
        if (!p) return esperarPainel("semEmpresa");
        if (p.papel === "fornecedor") {
            const { data: lista, error: e2 } = await cliente.from("empresas").select("*").order("nome");
            if (e2) throw e2;
            empresa = lista.find(e => e.id === ler("empresaAtual")) || null;
            if (!empresa) {
                const escolha = await esperarPainel("escolherEmpresa", { lista });
                if (escolha === "sair" || escolha === "tentar") return escolha;
                empresa = escolha;
            }
        } else {
            if (!p.empresa_id) return esperarPainel("semEmpresa");
            const { data: e, error: e3 } = await cliente.from("empresas").select("*").eq("id", p.empresa_id).maybeSingle();
            if (e3) throw e3;
            if (!e) return esperarPainel("suspensa");
            empresa = e;
        }
        gravar("empresaAtual", empresa.id);
        return "ok";
    }

    async function baixarDados() {
        const id = empresa.id;
        const [a, p, m, po] = await Promise.all([
            cliente.from("agvs").select("id, nome, rotina, modelo, serie").eq("empresa_id", id).order("id")
                .then(r => r.error ? cliente.from("agvs").select("id, nome, rotina").eq("empresa_id", id).order("id") : r),
            cliente.from("plantas").select("rascunho, publicada, revisao, atualizado_em").eq("empresa_id", id).maybeSingle(),
            cliente.from("missoes").select("id, nome, etapas, prioridade, grupo, modelo, atualizado_em").eq("empresa_id", id).order("id"),
            lerPostos(id)
        ]);
        [a, p, m].forEach(r => { if (r.error) throw r.error; });
        dados = {
            postos: po.error ? [] : po.data.map(postoDoBanco),
            agvs: a.data,
            planta: p.data || { rascunho: null, publicada: null, revisao: 0 },
            missoes: m.data.map(x => Object.assign({ id: x.id, nome: x.nome, etapas: x.etapas }, x.prioridade !== 1 && x.prioridade != null ? { prioridade: x.prioridade } : {}, x.grupo ? { grupo: x.grupo } : {}, x.modelo ? { modelo: x.modelo } : {}))
        };
        // 0.37: a geometria do DXF volta para dentro antes de qualquer tela usar
        await hidratarPlanta(dados.planta.rascunho);
        await hidratarPlanta(dados.planta.publicada);
        revisaoNuvem = dados.planta.revisao || 0;
        plantaCarimbo = dados.planta.atualizado_em || null;
        rascunhoNuvem = JSON.stringify(dados.planta.rascunho);
        fotoMissoes = new Map(dados.missoes.map(x => [x.id, fotoDaMissao(x)]));
        impMissoes = impressao(m.data);
        cliente.from("agvs").select("id, atualizado_em").eq("empresa_id", id).order("id").then(r => { if (!r.error) impFrota = impressao(r.data); }, () => {});
        gravar("missoesAGV", JSON.stringify(dados.missoes));
        gravar("postosFrota", JSON.stringify(dados.postos));
        // Credencial MQTT da empresa (só chega depois do login; nunca fica no código).
        try {
            const r = await cliente.rpc("conexao_mqtt", { p_empresa: id });
            if (r.error) throw r.error;
            conexaoMqttEmpresa = r.data || null;
        } catch (erro) {
            console.warn("MQTT da empresa indisponível:", erro?.message || erro);
            conexaoMqttEmpresa = null;
        }
    }

    // Conexão MQTT para o script.js: { url, usuario, senha, empresa, nivel } ou null.
    // config.js › mqttLocal (opcional): broker LOCAL (Mosquitto na fábrica ou no PC da
    // bancada). Com nuvem, mantém o login e os dados da nuvem e só troca o broker; sem
    // nuvem, é o único broker. 0.25: o mesmo código serve a versão online e a Mosquitto.
    function conexaoMqtt() {
        const m = cfg.mqttLocal;
        // "localhost" vira o endereço que o navegador usou para abrir o site: assim o
        // tablet e os outros PCs da fábrica acham o broker sozinhos.
        const host = (typeof location !== "undefined" && location.hostname) || "localhost";
        const local = m && m.url ? String(m.url).replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/i, "//" + (host.includes(":") ? `[${host}]` : host)) : "";
        if (modo === "nuvem") {
            if (local) {
                const base = conexaoMqttEmpresa || (m.empresa ? { empresa: m.empresa, nivel: "operacao" } : null);
                // usuário e senha: os do config.js, se tiver; senão os da empresa (chegam da nuvem depois do login)
                if (base) return Object.assign({}, base, m.usuario ? { url: local, usuario: m.usuario, senha: m.senha || "" } : { url: local });
            }
            return conexaoMqttEmpresa;
        }
        if (local && m.empresa) return { url: local, usuario: m.usuario || "", senha: m.senha || "", empresa: m.empresa, nivel: "operacao" };
        return null;
    }


    /* ========================================================
       PAPEL / PERMISSÕES
       ======================================================== */

    function papel() {
        return modo === "nuvem" ? (perfil?.papel || "visualizador") : "admin";
    }

    function pode(nivel) {
        return (NIVEIS[nivel] || []).includes(papel());
    }

    function exigir(nivel, acao) {
        if (pode(nivel)) return true;
        if (raiz.ui) ui.aviso(`Seu perfil (${PAPEIS[papel()]}) não permite ${acao || "esta ação"}.`, "aviso");
        return false;
    }

    // Chamado pelo publicar() do script.js antes de mandar um comando ao AGV.
    function podePublicar(caminho) {
        if (modo !== "nuvem") return true;
        if (caminho === "comando/stop") return true;   // parar é sempre permitido
        if (TOPICOS_DESPACHO.test(caminho) && pode("despachar")) return true;
        if (caminho === "comando/manutencao" && pode("manutencao")) return true;
        if (papel() === "manutencao" && TOPICOS_MANUTENCAO.test(caminho)) return true;
        const nivel = TOPICOS_ADMIN.test(caminho) ? "administrar" : "operar";
        if (pode(nivel)) return true;
        if (Date.now() - ultimoAvisoBloqueio > 3000) {
            ultimoAvisoBloqueio = Date.now();
            ui.aviso(`Seu perfil (${PAPEIS[papel()]}) não permite ${nivel === "administrar" ? "alterar a configuração do AGV" : "comandar o AGV"}.`, "aviso");
        }
        return false;
    }

    function aplicarPapel() {
        const b = document.body.classList;
        b.toggle("modo-nuvem", modo === "nuvem");
        b.toggle("modo-demo", modo === "demo");
        b.toggle("sem-operar", !pode("operar"));
        b.toggle("sem-administrar", !pode("administrar"));
        b.toggle("sem-pedir", !pode("pedir"));
        b.toggle("sem-manutencao", !pode("manutencao"));
        Object.keys(PAPEIS).forEach(p => b.toggle("papel-" + p, papel() === p));
    }


    /* ========================================================
       LEITURA PELO RESTO DO SITE
       ======================================================== */

    // script.js, logo depois de ler a frota: deixa só os AGVs da empresa
    // (os virtuais são deste navegador e ficam).
    function ajustarFrota(agvs, criarAGV) {
        if (modo !== "nuvem" || !dados) return;
        const naNuvem = new Map(dados.agvs.map(a => [a.id, a]));
        Object.keys(agvs).forEach(id => {
            if (!agvs[id].virtual && !naNuvem.has(id)) delete agvs[id];
        });
        naNuvem.forEach((a, id) => {
            if (!agvs[id] || agvs[id].virtual) agvs[id] = criarAGV(id, a.nome);
            else agvs[id].nome = a.nome;
            agvs[id].rotina = a.rotina && Object.keys(a.rotina).length ? a.rotina : (agvs[id].rotina || null);
            agvs[id].modelo = a.modelo || null;
            agvs[id].serie = a.serie || "";
        });
    }

    // editor-planta.js: a planta vem do banco, não do navegador.
    function plantaDaNuvem() {
        if (modo !== "nuvem" || !dados) return null;
        return { rascunho: dados.planta.rascunho, publicada: dados.planta.publicada };
    }


    /* ========================================================
       GRAVAÇÃO
       ======================================================== */

    function enfileirar(tarefa, oQue) {
        pendentes++;
        desenharEstadoSalvamento();
        fila = fila.then(tarefa).then(() => {
            ultimaGravacao = Date.now();
            pendentes--;
            desenharEstadoSalvamento();
        }, erro => {
            pendentes--;
            desenharEstadoSalvamento(true);
            console.error(erro);
            ui.aviso(`Não foi possível salvar ${oQue} na nuvem: ${traduzirErro(erro)}`, "erro");
        });
        return fila;
    }

    const fotoDaMissao = m => JSON.stringify({ nome: m.nome || "", etapas: Array.isArray(m.etapas) ? m.etapas : [], prioridade: Number.isInteger(m.prioridade) ? m.prioridade : 1,
        grupo: String(m.grupo || "").slice(0, 40), modelo: ["transferencia", "troca"].includes(m.modelo) ? m.modelo : "" });   // 0.38: grupo e modelo

    function salvarMissoes(lista) {
        if (modo !== "nuvem" || !pode("operar")) return;
        const atuais = new Map(lista.map(m => [m.id, fotoDaMissao(m)]));
        enfileirar(async () => {
            const mudadas = [...atuais].filter(([id, f]) => fotoMissoes.get(id) !== f)
                .map(([id, f]) => Object.assign({ empresa_id: empresa.id, id }, JSON.parse(f)));
            const removidas = [...fotoMissoes.keys()].filter(id => !atuais.has(id));
            if (mudadas.length) {
                const { error } = await cliente.from("missoes").upsert(mudadas);
                if (error) throw error;
                mudadas.forEach(m => fotoMissoes.set(m.id, atuais.get(m.id)));
            }
            if (removidas.length) {
                const { error } = await cliente.from("missoes").delete().eq("empresa_id", empresa.id).in("id", removidas);
                if (error) throw error;
                removidas.forEach(id => fotoMissoes.delete(id));
            }
        }, "as missões");
    }

    /* ========================================================
       0.37: O DESENHO DO DXF FORA DA PLANTA
       ========================================================
       A geometria (linhas, blocos, textos, arcos: os MB do DXF) vai para o
       Storage, no bucket "desenhos", pelo resumo do conteúdo; a planta que
       sobe leva só desenho.geo com o caminho. Ao baixar, a geometria volta
       para dentro antes de qualquer tela usar. Sem Storage, fica tudo dentro
       (como antes). */
    const GEO = ["linhas", "objetos", "textos", "arcos"];
    const textoGeo = new Map();   // caminho -> texto (JSON) já enviado ou baixado nesta sessão
    function resumo20(texto) {
        const h = (semente) => {
            let a = 0xdeadbeef ^ semente, b = 0x41c6ce57 ^ semente;
            for (let i = 0; i < texto.length; i++) { const c = texto.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
            a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
            b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
            return (b >>> 0).toString(16).padStart(8, "0") + (a >>> 0).toString(16).padStart(8, "0");
        };
        return (h(1) + h(7)).slice(0, 20);
    }
    const comGzip = () => typeof CompressionStream === "function" && typeof DecompressionStream === "function";
    async function subirGeo(d) {
        const geo = {};
        GEO.forEach(k => { if (d[k] !== undefined) geo[k] = d[k]; });
        const texto = JSON.stringify(geo);
        const gz = comGzip();
        const caminho = `${empresa.id}/${resumo20(texto)}.json${gz ? ".gz" : ""}`;
        if (!textoGeo.has(caminho)) {
            // ArrayBuffer (não Blob): o supabase-js manda o corpo cru com o tipo certo, em vez de multipart
            const corpo = gz ? await new Response(new Blob([texto]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer() : new TextEncoder().encode(texto).buffer;
            const { error } = await cliente.storage.from("desenhos").upload(caminho, corpo, { contentType: gz ? "application/gzip" : "application/json", upsert: true });
            if (error) throw error;
            textoGeo.set(caminho, texto);
        }
        return caminho;
    }
    // uma CÓPIA da planta (é mexida): troca a geometria pela referência
    async function enxugarPlanta(pl) {
        if (!pl || !empresa) return pl;
        for (const lugar of [pl].concat(Array.isArray(pl.ambientes) ? pl.ambientes : [])) {
            const d = lugar && lugar.desenho;
            if (!d || typeof d !== "object" || !Array.isArray(d.linhas)) continue;
            if (!d.linhas.length && d.geo) { GEO.forEach(k => { delete d[k]; }); continue; }   // ainda não chegou: mantém a referência
            try { d.geo = await subirGeo(d); GEO.forEach(k => { delete d[k]; }); }
            catch (erro) { console.warn("O desenho fica dentro da planta (Storage indisponível):", erro?.message || erro); delete d.geo; }
        }
        return pl;
    }
    async function baixarGeo(caminho) {
        if (textoGeo.has(caminho)) return JSON.parse(textoGeo.get(caminho));
        const { data, error } = await cliente.storage.from("desenhos").download(caminho);
        if (error) throw error;
        const texto = /\.gz$/.test(caminho) ? await new Response(data.stream().pipeThrough(new DecompressionStream("gzip"))).text() : await data.text();
        textoGeo.set(caminho, texto);
        return JSON.parse(texto);
    }
    // a geometria volta para dentro da planta (na própria planta recebida)
    async function hidratarPlanta(pl) {
        if (!pl) return pl;
        for (const lugar of [pl].concat(Array.isArray(pl.ambientes) ? pl.ambientes : [])) {
            const d = lugar && lugar.desenho;
            if (!d || typeof d.geo !== "string" || (Array.isArray(d.linhas) && d.linhas.length)) continue;
            try { Object.assign(d, await baixarGeo(d.geo)); }
            catch (erro) {
                console.warn("Desenho da planta indisponível:", erro?.message || erro);
                if (raiz.ui) ui.aviso("Não deu para baixar o desenho (DXF) da planta agora. A planta abre sem ele; recarregue a página para tentar de novo.", "aviso");
            }
        }
        return pl;
    }

    function salvarPlanta(rascunho, publicada) {
        if (modo !== "nuvem" || !pode("administrar")) return;
        const revisao = Number(publicada?.revisao) || 0;
        if (revisao > revisaoNuvem && revisao > publicando) {
            publicando = revisao;
            const copia = JSON.parse(JSON.stringify(publicada));
            enfileirar(async () => {
                try {
                    await enxugarPlanta(copia);
                    const { data, error } = await cliente.rpc("publicar_planta", { p_empresa: empresa.id, p_planta: copia });
                    if (error) throw error;
                    revisaoNuvem = data;
                    const c = await carimboDaPlanta();
                    if (c) plantaCarimbo = c.atualizado_em;
                } finally {
                    publicando = 0;
                }
            }, "a planta publicada");
        }
        const texto = JSON.stringify(rascunho);
        if (texto === rascunhoNuvem && !timerRascunho) return;
        rascunhoPendente = texto;
        clearTimeout(timerRascunho);
        timerRascunho = setTimeout(enviarRascunho, 1500);
    }

    function enviarRascunho() {
        clearTimeout(timerRascunho);
        timerRascunho = null;
        const texto = rascunhoPendente;
        rascunhoPendente = null;
        if (texto === null || texto === rascunhoNuvem) return;
        enfileirar(async () => {
            if (conflitoPlanta) return;
            // 0.33: alguém gravou a planta depois que esta tela abriu? Não passa por cima.
            const atual = await carimboDaPlanta();
            if (atual && atual.atualizado_em !== plantaCarimbo) { avisarConflitoPlanta(); return; }
            const leve = await enxugarPlanta(JSON.parse(texto));
            const { data, error } = await cliente.from("plantas").upsert({ empresa_id: empresa.id, rascunho: leve }).select("atualizado_em").maybeSingle();
            if (error) throw error;
            rascunhoNuvem = texto;
            if (data && data.atualizado_em) plantaCarimbo = data.atualizado_em;
        }, "o rascunho da planta");
    }

    async function carimboDaPlanta() {
        const { data, error } = await cliente.from("plantas").select("revisao, atualizado_em").eq("empresa_id", empresa.id).maybeSingle();
        if (error) throw error;
        return data;
    }

    function avisarConflitoPlanta() {
        conflitoPlanta = true;
        if (avisoRemoto && document.body.contains(avisoRemoto)) avisoRemoto.remove();
        avisoRemoto = avisoComAcao("A planta foi alterada em outro aparelho ou aba depois que esta tela abriu. Para não apagar aquela versão, as alterações feitas aqui não foram para a nuvem. Atualize para ver a planta atual.", "Atualizar", () => location.reload());
        avisoRemoto.classList.add("erro");
    }

    // 0.33: celular que ficou dias com a aba aberta (o tempo real cai quando a tela dorme)
    function conferirAoVoltar() {
        if (document.visibilityState === "hidden") { escondidaDesde = Date.now(); return; }
        if (modo !== "nuvem" || !empresa || !escondidaDesde || Date.now() - escondidaDesde < 20000) return;
        escondidaDesde = 0;
        sincronizarPlanta("voltou");
        sincronizarMissoesFrota("voltou");
    }

    /* 0.34: a planta de todos os usuários se atualiza sozinha. Quando ela muda em outra
       tela (tempo real, a aba voltando de dormir ou a conferência de 45 em 45 s), esta
       tela baixa a versão nova e troca no lugar, sem recarregar a página:
       - a publicada (a que a operação usa) sempre;
       - o rascunho só se esta tela não tem alteração dela esperando para subir (senão
         fica o aviso de conflito, e quem decide é a pessoa). Quem não edita a planta só
         baixa o rascunho junto com a publicação ou com a tela Planta aberta. */
    let sincronizando = false, timerSincronia = null, ultimaSincronia = 0;
    const SINCRONIA_MS = 45000;
    function agendarSincronia(ms = 1500) {
        clearTimeout(timerSincronia);
        timerSincronia = setTimeout(() => sincronizarPlanta("tempo real"), ms);
    }
    async function sincronizarPlanta(motivo) {
        if (modo !== "nuvem" || !empresa || sincronizando) return;
        if (publicando || pendentes > 0 || timerRascunho) { agendarSincronia(3000); return; }
        sincronizando = true;
        ultimaSincronia = Date.now();
        try {
            const c = await carimboDaPlanta();
            if (!c) return;
            const pubMudou = (c.revisao || 0) > revisaoNuvem;
            const rascMudou = c.atualizado_em !== plantaCarimbo;
            if (!pubMudou && !rascMudou) return;
            const editorAberto = document.getElementById("controlePlanta")?.classList.contains("ativa");
            const levarRascunho = rascMudou && !conflitoPlanta && (pubMudou || pode("administrar") || editorAberto);
            const colunas = ["revisao", "atualizado_em"].concat(pubMudou ? ["publicada"] : [], levarRascunho ? ["rascunho"] : []);
            if (colunas.length === 2) return;
            const { data, error } = await cliente.from("plantas").select(colunas.join(", ")).eq("empresa_id", empresa.id).maybeSingle();
            if (error || !data) return;
            // gravou alguma coisa enquanto baixava? deixa para a próxima volta
            if (pendentes > 0 || timerRascunho || publicando) { agendarSincronia(3000); return; }
            if (typeof EditorPlanta === "undefined" || !EditorPlanta.receberDaNuvem) return;
            if (pubMudou) await hidratarPlanta(data.publicada);
            if (levarRascunho) await hidratarPlanta(data.rascunho);
            EditorPlanta.receberDaNuvem(levarRascunho ? data.rascunho : null, pubMudou ? data.publicada : null);
            if (pubMudou) revisaoNuvem = data.revisao || revisaoNuvem;
            if (levarRascunho) {
                plantaCarimbo = data.atualizado_em;
                rascunhoNuvem = JSON.stringify(EditorPlanta.rascunho());
            }
            if (dados) dados.planta = Object.assign({}, dados.planta, pubMudou ? { publicada: data.publicada, revisao: data.revisao } : {}, levarRascunho ? { rascunho: data.rascunho, atualizado_em: data.atualizado_em } : {});
            if (pubMudou) ui.aviso(`Planta atualizada: revisão ${data.revisao}, publicada em outra tela.`, "info");
            else if (levarRascunho && editorAberto) ui.aviso("Rascunho da planta atualizado: ele mudou em outra tela.", "info");
        } catch (erro) {
            console.warn("Conferir a planta:", erro);
        } finally {
            sincronizando = false;
        }
    }
    function iniciarSincronia() {
        document.addEventListener("visibilitychange", conferirAoVoltar);
        setInterval(() => {
            if (document.visibilityState === "hidden") return;
            if (Date.now() - ultimaSincMF >= SINCRONIA_MS - 1000) sincronizarMissoesFrota("conferência");
            if (Date.now() - ultimaSincronia < SINCRONIA_MS - 1000) return;
            sincronizarPlanta("conferência");
        }, SINCRONIA_MS);
    }

    /* 0.37: missões e frota de todos os usuários se atualizam sozinhas. Uma consulta
       pequena (id e hora da última mudança de cada uma) diz se algo mudou; só então
       baixa a lista e troca no lugar. A missão aberta no editor nesta tela não é
       trocada (fica o aviso); as outras sim. */
    let sincMF = false, timerMF = null, ultimaSincMF = 0, impMissoes = "", impFrota = "";
    const impressao = linhas => (linhas || []).map(l => l.id + "@" + l.atualizado_em).join("|");
    function agendarSincMF(ms = 1500) { clearTimeout(timerMF); timerMF = setTimeout(() => sincronizarMissoesFrota("tempo real"), ms); }
    async function sincronizarMissoesFrota() {
        if (modo !== "nuvem" || !empresa || sincMF) return;
        if (pendentes > 0) { agendarSincMF(3000); return; }
        sincMF = true;
        ultimaSincMF = Date.now();
        try {
            const [m, a] = await Promise.all([
                cliente.from("missoes").select("id, atualizado_em").eq("empresa_id", empresa.id).order("id"),
                cliente.from("agvs").select("id, atualizado_em").eq("empresa_id", empresa.id).order("id")
            ]);
            if (pendentes > 0) { agendarSincMF(3000); return; }
            if (!m.error && impressao(m.data) !== impMissoes) {
                const r = await cliente.from("missoes").select("id, nome, etapas, prioridade, grupo, modelo, atualizado_em").eq("empresa_id", empresa.id).order("id");
                if (!r.error && pendentes === 0) {
                    impMissoes = impressao(r.data);
                    const lista = r.data.map(x => Object.assign({ id: x.id, nome: x.nome, etapas: x.etapas }, x.prioridade !== 1 && x.prioridade != null ? { prioridade: x.prioridade } : {}, x.grupo ? { grupo: x.grupo } : {}, x.modelo ? { modelo: x.modelo } : {}));
                    const novas = new Map(lista.map(x => [x.id, fotoDaMissao(x)]));
                    const mudou = novas.size !== fotoMissoes.size || [...novas].some(([id, f]) => fotoMissoes.get(id) !== f);
                    if (mudou) {
                        fotoMissoes = novas;
                        if (dados) dados.missoes = lista;
                        gravar("missoesAGV", JSON.stringify(lista));
                        if (typeof raiz.aoMudarMissoes === "function") raiz.aoMudarMissoes(lista);
                    }
                }
            }
            if (!a.error && impressao(a.data) !== impFrota) {
                const r = await cliente.from("agvs").select("id, nome, rotina, modelo, serie, atualizado_em").eq("empresa_id", empresa.id).order("id")
                    .then(x => x.error ? cliente.from("agvs").select("id, nome, rotina, atualizado_em").eq("empresa_id", empresa.id).order("id") : x);
                if (!r.error && pendentes === 0) {
                    impFrota = impressao(r.data);
                    const antes = JSON.stringify((dados?.agvs || []).map(x => [x.id, x.nome, x.modelo || null, x.serie || "", x.rotina || null]));
                    const lista = r.data.map(x => ({ id: x.id, nome: x.nome, rotina: x.rotina, modelo: x.modelo, serie: x.serie }));
                    if (JSON.stringify(lista.map(x => [x.id, x.nome, x.modelo || null, x.serie || "", x.rotina || null])) !== antes) {
                        if (dados) dados.agvs = lista;
                        if (typeof raiz.aoMudarFrota === "function") raiz.aoMudarFrota(lista);
                    }
                }
            }
        } catch (erro) {
            console.warn("Conferir missões e frota:", erro);
        } finally {
            sincMF = false;
        }
    }

    function salvarAgv(id, nome, idAntigo, extra) {
        if (modo !== "nuvem" || !pode("administrar")) return;
        enfileirar(async () => {
            if (idAntigo && idAntigo !== id) {
                const { error } = await cliente.from("agvs").delete().eq("empresa_id", empresa.id).eq("id", idAntigo);
                if (error) throw error;
            }
            const linha = { empresa_id: empresa.id, id, nome };
            if (extra) { linha.modelo = extra.modelo || null; linha.serie = extra.serie || null; }
            const { error } = await cliente.from("agvs").upsert(linha);
            if (error) throw error;
        }, `o AGV ${id}`);
    }

    // Rotina (berço e turno) de um AGV: operador também pode
    function salvarRotina(id, rotina) {
        if (modo !== "nuvem" || !pode("operar")) return;
        enfileirar(async () => {
            const { error } = await cliente.rpc("salvar_rotina", { p_empresa: empresa.id, p_agv: id, p_rotina: rotina });
            if (error) throw error;
        }, `a rotina do AGV ${id}`);
    }

    /* ---------- postos (0.13) ---------- */
    // 0.40: o posto tem a estação, os fluxos e o jeito do tablet; "botoes" guarda só os extras
    // (missão livre). Os botões dos fluxos são gerados na hora (Fluxos.botoes).
    function lerPostos(id) {
        const base = "id, nome, ponto, botoes, permite_urgente, usuarios, pin_pessoal";
        return cliente.from("postos").select(base + ", estacao, fluxos, tablet, ativo, excecoes").eq("empresa_id", id).order("id")
            .then(r => r.error ? cliente.from("postos").select(base).eq("empresa_id", id).order("id") : r);
    }
    function postoDoBanco(x) {
        return { id: x.id, nome: x.nome, ponto: x.ponto || "", estacao: x.estacao || x.ponto || "", ativo: x.ativo !== false,
                 botoes: Array.isArray(x.botoes) ? x.botoes : [], fluxos: Array.isArray(x.fluxos) ? x.fluxos : [],
                 tablet: x.tablet && typeof x.tablet === "object" ? x.tablet : {},
                 excecoes: x.excecoes && typeof x.excecoes === "object" ? x.excecoes : {},
                 permiteUrgente: Boolean(x.permite_urgente), usuarios: Array.isArray(x.usuarios) ? x.usuarios : [], pinPessoal: Boolean(x.pin_pessoal) };
    }
    // Os postos como as telas usam: normalizados, com os botões gerados pelos fluxos
    // + os extras. A lista crua (o que se grava) fica em postosCrus().
    let cacheVivos = { chave: null, planta: null, lista: [] };
    function postosCrus() {
        if (modo === "nuvem" && dados) return dados.postos;
        try { return JSON.parse(ler("postosFrota") || "[]"); } catch (e) { return []; }
    }
    function postos() {
        const cru = modo === "nuvem" && dados ? dados.postos : (ler("postosFrota") || "[]");
        // a planta publicada entra na conta: os botões dos fluxos dependem das estações dela
        const planta = typeof plantaPublicada === "function" ? (() => { try { return plantaPublicada(); } catch (e) { return null; } })() : null;
        if (cacheVivos.chave === cru && cacheVivos.planta === planta) return cacheVivos.lista;
        let lista = typeof cru === "string" ? (() => { try { return JSON.parse(cru); } catch (e) { return []; } })() : cru;
        if (!Array.isArray(lista)) lista = [];
        if (typeof Fluxos !== "undefined") {
            const norm = lista.map(p => Fluxos.normalizarPosto(p));
            lista = norm.map(p => Fluxos.vivo(p, { postos: norm, planta }));
        }
        cacheVivos = { chave: cru, planta, lista };
        return lista;
    }
    function gravarPostosLocal(lista) {
        if (modo === "nuvem" && dados) dados.postos = lista;
        gravar("postosFrota", JSON.stringify(lista));
        cacheVivos = { chave: null, planta: null, lista: [] };
    }
    // O que vai para o banco: só os extras em "botoes" (os gerados nascem dos fluxos)
    function postoParaGravar(posto) {
        const p = typeof Fluxos !== "undefined" ? Fluxos.normalizarPosto(posto) : posto;
        const extras = (p.extras || (p.botoes || []).filter(b => b && !b.gerado)).map(b => {
            const c = Object.assign({}, b); delete c.gerado; delete c.fluxo; delete c.interno; delete c.variante; return c;
        });
        return { id: p.id, nome: p.nome, ponto: p.estacao || p.ponto || "", estacao: p.estacao || p.ponto || "", ativo: p.ativo !== false,
                 botoes: extras, fluxos: p.fluxos || [], tablet: p.tablet || {}, excecoes: p.excecoes || {}, permiteUrgente: Boolean(p.permiteUrgente),
                 usuarios: p.usuarios || [], pinPessoal: Boolean(p.pinPessoal) };
    }
    async function salvarPosto(posto, idAntigo) {
        const g = postoParaGravar(posto);
        const lista = postosCrus().filter(p => p.id !== g.id && p.id !== idAntigo).concat([g]).sort((a, b) => a.id.localeCompare(b.id));
        if (modo === "nuvem") {
            if (!exigir("administrar", "configurar postos")) return false;
            if (idAntigo && idAntigo !== g.id) {
                const { error } = await cliente.from("postos").delete().eq("empresa_id", empresa.id).eq("id", idAntigo);
                if (error) throw error;
            }
            const linha = {
                empresa_id: empresa.id, id: g.id, nome: g.nome, ponto: g.ponto, estacao: g.estacao, ativo: g.ativo,
                botoes: g.botoes, fluxos: g.fluxos, tablet: g.tablet, excecoes: g.excecoes, permite_urgente: g.permiteUrgente, usuarios: g.usuarios,
                pin_pessoal: g.pinPessoal
            };
            const { error } = await cliente.from("postos").upsert(linha);
            if (error) throw /fluxos|estacao|tablet|ativo|excecoes/.test(error.message || "") ? new Error("O banco ainda não tem os campos da 0.40: rode o 01_esquema.sql no Supabase.") : error;
        }
        gravarPostosLocal(lista);
        return true;
    }
    // 0.40: vários postos de uma vez (os que nascem ao publicar a planta)
    async function salvarPostos(novos) {
        if (!novos.length) return true;
        const gs = novos.map(postoParaGravar);
        if (modo === "nuvem") {
            if (!exigir("administrar", "configurar postos")) return false;
            const { error } = await cliente.from("postos").upsert(gs.map(g => ({
                empresa_id: empresa.id, id: g.id, nome: g.nome, ponto: g.ponto, estacao: g.estacao, ativo: g.ativo,
                botoes: g.botoes, fluxos: g.fluxos, tablet: g.tablet, excecoes: g.excecoes, permite_urgente: g.permiteUrgente, usuarios: g.usuarios, pin_pessoal: g.pinPessoal })));
            if (error) throw /fluxos|estacao|tablet|ativo|excecoes/.test(error.message || "") ? new Error("O banco ainda não tem os campos da 0.40: rode o 01_esquema.sql no Supabase.") : error;
        }
        const ids = new Set(gs.map(g => g.id));
        gravarPostosLocal(postosCrus().filter(p => !ids.has(p.id)).concat(gs).sort((a, b) => a.id.localeCompare(b.id)));
        if (typeof window !== "undefined" && typeof window.aoMudarPostos === "function") { try { window.aoMudarPostos(); } catch (e) { /* ignora */ } }
        return true;
    }
    async function removerPosto(id) {
        if (modo === "nuvem") {
            if (!exigir("administrar", "configurar postos")) return false;
            const { error } = await cliente.from("postos").delete().eq("empresa_id", empresa.id).eq("id", id);
            if (error) throw error;
        }
        gravarPostosLocal(postosCrus().filter(p => p.id !== id));
        return true;
    }
    async function recarregarPostos() {
        if (modo !== "nuvem") return postos();
        const r = await lerPostos(empresa.id);
        if (!r.error) gravarPostosLocal(r.data.map(postoDoBanco));
        return postos();
    }

    function removerAgv(id) {
        if (modo !== "nuvem" || !pode("administrar")) return;
        enfileirar(async () => {
            const { error } = await cliente.from("agvs").delete().eq("empresa_id", empresa.id).eq("id", id);
            if (error) throw error;
        }, `a exclusão do AGV ${id}`);
    }

    // Termina o que está pendente (usado antes de sair ou recarregar).
    function terminarGravacoes() {
        if (timerRascunho) enviarRascunho();
        return fila;
    }

    addEventListener("beforeunload", evento => {
        if (modo !== "nuvem") return;
        if (timerRascunho) enviarRascunho();
        if (pendentes > 0) {
            evento.preventDefault();
            evento.returnValue = "";
        }
    });


    /* ========================================================
       TEMPO REAL: mudanças feitas por outra pessoa
       ======================================================== */

    function iniciarTempoReal() {
        if (cfg.tempoReal === false) return;
        try {
            const filtro = `empresa_id=eq.${empresa.id}`;
            cliente.channel(`empresa-${empresa.id}`)
                // 0.37: missões e frota também se atualizam sozinhas (como a planta)
                .on("postgres_changes", { event: "*", schema: "public", table: "missoes", filter: filtro }, () => agendarSincMF())
                .on("postgres_changes", { event: "*", schema: "public", table: "agvs", filter: filtro }, () => agendarSincMF())
                // 0.34: a planta mudou: esta tela baixa e troca sozinha (sincronizarPlanta)
                .on("postgres_changes", { event: "*", schema: "public", table: "plantas", filter: filtro }, () => agendarSincronia())
                .on("postgres_changes", { event: "*", schema: "public", table: "postos", filter: filtro }, () => {
                    recarregarPostos().then(() => { if (typeof raiz.aoMudarPostos === "function") raiz.aoMudarPostos(); });
                })
                .subscribe();
        } catch (erro) {
            console.warn("Tempo real indisponível:", erro);
        }
    }

    function mudancaRemota(oQue, ev) {
        const autor = ev.new?.atualizado_por;
        // 0.33: o mesmo usuário em outro aparelho também é "outra tela"; só a gravação
        // desta (que acabou de acontecer ou está na fila) não avisa
        if (ev.eventType !== "DELETE" && autor === usuario.id && (pendentes > 0 || timerRascunho || Date.now() - ultimaGravacao < 6000)) return;
        if (ev.eventType === "DELETE" && pendentes > 0) return;
        if (avisoRemoto && document.body.contains(avisoRemoto)) return;
        avisoRemoto = avisoComAcao(`Mudança em outra tela (outro aparelho, outra aba ou outra pessoa): ${oQue}. Atualize para ver a versão nova.`, "Atualizar", async () => {
            await terminarGravacoes();
            location.reload();
        });
    }

    function avisoComAcao(texto, rotulo, aoClicar) {
        const el = ui.aviso(texto, "info");
        const botao = document.createElement("button");
        botao.type = "button";
        botao.className = "btn btn-mini toast-acao";
        botao.textContent = rotulo;
        botao.addEventListener("click", aoClicar);
        el.querySelector("p").after(botao);
        el.classList.add("fixo");
        return el;
    }


    /* ========================================================
       CONTA (canto do menu) E SAIR
       ======================================================== */

    // Nome do cliente no topo do menu, embaixo da marca E4M (ex.: Scania)
    function desenharCliente() {
        const el = document.getElementById("marcaCliente");
        if (!el) return;
        const nome = modo === "nuvem" ? empresa?.nome : modo === "demo" ? "Demonstração" : "";
        el.textContent = nome || "";
        el.hidden = !nome;
        el.title = nome ? `Aplicação ${nome}` : "";
    }

    function desenharConta() {
        desenharCliente();
        const rodape = document.querySelector(".rodape-pop") || document.querySelector(".sidebar-footer");   // 0.38: no menu da conta
        if (!rodape || modo === "local") return;
        let caixa = document.getElementById("nuvemConta");
        if (!caixa) {
            caixa = document.createElement("div");
            caixa.id = "nuvemConta";
            caixa.className = "conta";
            rodape.prepend(caixa);
        }
        if (modo === "demo") {
            caixa.innerHTML = `
                <div class="conta-nome">Demonstração</div>
                <div class="conta-detalhe">Nada é salvo na nuvem${demoExpira ? ` · link vale até ${new Date(demoExpira).toLocaleDateString("pt-BR")}` : ""}</div>
                <div class="conta-acoes"><button type="button" class="btn btn-mini" data-conta="sairDemo">Entrar com uma conta</button></div>`;
        } else {
            const fornecedor = perfil.papel === "fornecedor";
            caixa.innerHTML = `
                <div class="conta-nome" title="${esc(perfil.email)}">${esc(perfil.nome || perfil.email)}</div>
                <div class="conta-detalhe"><span class="conta-papel">${esc(PAPEIS[perfil.papel])}</span> · ${esc(empresa.nome)}</div>
                <div class="conta-salvo" id="nuvemSalvo">Salvo na nuvem</div>
                <div class="conta-acoes">
                    ${fornecedor ? `<button type="button" class="btn btn-mini" data-conta="trocar">Trocar empresa</button>` : ""}
                    <button type="button" class="btn btn-mini" data-conta="sair">Sair</button>
                </div>`;
        }
        caixa.onclick = evento => {
            const acao = evento.target.closest("[data-conta]")?.dataset.conta;
            if (acao === "sair") sair();
            if (acao === "trocar") trocarEmpresa(null);
            if (acao === "sairDemo") sairDaDemonstracao();
        };
        document.querySelectorAll(".so-nuvem").forEach(el => { el.hidden = modo !== "nuvem" || !pode("administrar"); });
    }

    function desenharEstadoSalvamento(falhou) {
        const el = document.getElementById("nuvemSalvo");
        if (!el) return;
        el.classList.toggle("salvando", pendentes > 0);
        el.classList.toggle("falhou", Boolean(falhou));
        el.textContent = pendentes > 0 ? "Salvando…" : falhou ? "Erro ao salvar" : "Salvo na nuvem";
    }

    async function sair() {
        await terminarGravacoes();
        carregado = false;
        await cliente.auth.signOut();
        limparCopiaLocal();
        location.reload();
    }

    async function trocarEmpresa(id) {
        await terminarGravacoes();
        if (id) gravar("empresaAtual", id);
        else apagar("empresaAtual");
        limparCopiaLocal();
        location.reload();
    }

    function sairDaDemonstracao() {
        sessionStorage.removeItem("modoDemo");
        sessionStorage.removeItem("codigoDemo");
        limparCopiaLocal();
        location.reload();
    }


    /* ========================================================
       TELA DE ENTRADA
       ======================================================== */

    let fundo = null, resolverPainel = null;

    function montarEntrada() {
        if (fundo) return;
        fundo = document.createElement("div");
        fundo.className = "tela-entrada";  // não "entrada": é a classe das entradas do painel (Sensores)
        fundo.id = "telaEntrada";
        fundo.innerHTML = `
            <div class="entrada-cartao" role="dialog" aria-modal="true" aria-labelledby="entradaTitulo">
                <div class="entrada-marca">
                    <img class="entrada-logo so-claro" src="img/e4m-entrada-claro.webp" alt="E4M · Engineering for Motion" width="240" height="102">
                    <img class="entrada-logo so-escuro" src="img/e4m-entrada-escuro.webp" alt="E4M · Engineering for Motion" width="240" height="104">
                    <div class="marca-sub">Supervisão de frota</div>
                </div>
                <div id="entradaConteudo"></div>
            </div>`;
        document.body.appendChild(fundo);
        document.body.classList.add("entrando");
        fundo.addEventListener("submit", evento => {
            evento.preventDefault();
            aoEnviar(evento.target);
        });
        fundo.addEventListener("click", evento => {
            const botao = evento.target.closest("[data-entrada]");
            if (botao) aoClicar(botao.dataset.entrada, botao);
        });
    }

    function esconderEntrada() {
        document.body.classList.remove("entrando");
        fundo?.remove();
        fundo = null;
    }

    const campo = (rotulo, nome, tipo, extra = "") =>
        `<label class="campo"><span>${rotulo}</span><input name="${nome}" type="${tipo}" ${extra}></label>`;

    function mostrarPainel(tipo, opcoes = {}) {
        if (!fundo) montarEntrada();
        const conteudo = fundo.querySelector("#entradaConteudo");
        const erro = opcoes.erro ? `<p class="entrada-erro" role="alert">${esc(opcoes.erro)}</p>` : "";
        const info = opcoes.info ? `<p class="entrada-info" role="status">${esc(opcoes.info)}</p>` : "";
        const demo = "";   // 0.15: a demonstração é só por link com prazo (Usuários › Links de demonstração)
        let html = "";
        switch (tipo) {
            case "carregando":
                html = `<div class="entrada-carregando"><span class="entrada-roda" aria-hidden="true"></span><p>${esc(opcoes.texto || "Carregando…")}</p></div>`;
                break;
            case "entrar":
                html = `<h1 id="entradaTitulo">Entrar</h1>${erro}${info}${avisoDemo ? `<p class="entrada-erro" role="alert">${esc(avisoDemo)}</p>` : ""}
                    <form data-form="entrar" class="entrada-form">
                        ${campo("E-mail", "email", "email", `autocomplete="username" required value="${esc(opcoes.email || "")}"`)}
                        ${campo("Senha", "senha", "password", 'autocomplete="current-password" required')}
                        <button type="submit" class="btn btn-primario">Entrar</button>
                    </form>
                    <div class="entrada-links">
                        <button type="button" class="btn-link" data-entrada="criar">Criar conta</button>
                        <button type="button" class="btn-link" data-entrada="esqueci">Esqueci a senha</button>
                    </div>${demo}`;
                break;
            case "criar":
                html = `<h1 id="entradaTitulo">Criar conta</h1>
                    <p class="entrada-texto">Use o e-mail que o administrador da sua empresa liberou. Assim você entra direto na empresa.</p>${erro}
                    <form data-form="criar" class="entrada-form">
                        ${campo("Nome", "nome", "text", 'autocomplete="name" required maxlength="80"')}
                        ${campo("E-mail", "email", "email", 'autocomplete="username" required')}
                        ${campo("Senha (mínimo 8 caracteres)", "senha", "password", 'autocomplete="new-password" required minlength="8"')}
                        <button type="submit" class="btn btn-primario">Criar conta</button>
                    </form>
                    <div class="entrada-links"><button type="button" class="btn-link" data-entrada="entrar">Já tenho conta</button></div>`;
                break;
            case "esqueci":
                // 0.36: no servidor da fábrica não há servidor de e-mail (o link não chegaria)
                if (cfg.servidorFabrica) {
                    html = `<h1 id="entradaTitulo">Esqueci a senha</h1>
                        <p class="entrada-texto">Este Eciton roda no servidor da sua fábrica, sem envio de e-mail. Peça uma senha nova ao administrador do Eciton ou ao TI (no servidor: <code>sudo bash /opt/eciton/senha.sh seu@email</code>).</p>
                        <div class="entrada-links"><button type="button" class="btn-link" data-entrada="entrar">Voltar</button></div>`;
                    break;
                }
                html = `<h1 id="entradaTitulo">Esqueci a senha</h1>
                    <p class="entrada-texto">Enviamos um link para você criar uma senha nova.</p>${erro}${info}
                    <form data-form="esqueci" class="entrada-form">
                        ${campo("E-mail", "email", "email", 'autocomplete="username" required')}
                        <button type="submit" class="btn btn-primario">Enviar link</button>
                    </form>
                    <div class="entrada-links"><button type="button" class="btn-link" data-entrada="entrar">Voltar</button></div>`;
                break;
            case "novaSenha":
                html = `<h1 id="entradaTitulo">Nova senha</h1>${erro}
                    <form data-form="novaSenha" class="entrada-form">
                        ${campo("Nova senha (mínimo 8 caracteres)", "senha", "password", 'autocomplete="new-password" required minlength="8"')}
                        <button type="submit" class="btn btn-primario">Salvar senha</button>
                    </form>`;
                break;
            case "semEmpresa":
                html = `<h1 id="entradaTitulo">Aguardando liberação</h1>
                    <p class="entrada-texto">A conta <strong>${esc(usuario?.email)}</strong> ainda não está ligada a nenhuma empresa. Peça ao administrador da sua empresa para liberar este e-mail em <em>Usuários</em>.</p>
                    <div class="entrada-acoes">
                        <button type="button" class="btn" data-entrada="sair">Sair</button>
                        <button type="button" class="btn btn-primario" data-entrada="tentar">Já fui liberado</button>
                    </div>`;
                break;
            case "suspensa":
                html = `<h1 id="entradaTitulo">Acesso suspenso</h1>
                    <p class="entrada-texto">O acesso da sua empresa ao sistema está suspenso. Fale com o fornecedor.</p>
                    <div class="entrada-acoes">
                        <button type="button" class="btn" data-entrada="sair">Sair</button>
                        <button type="button" class="btn btn-primario" data-entrada="tentar">Tentar de novo</button>
                    </div>`;
                break;
            case "escolherEmpresa": {
                const lista = opcoes.lista || [];
                html = `<h1 id="entradaTitulo">Escolha a empresa</h1>${erro}
                    ${lista.length ? `<div class="entrada-lista">${lista.map(e => `
                        <button type="button" class="entrada-empresa" data-entrada="empresa" data-id="${esc(e.id)}">
                            <strong>${esc(e.nome)}</strong><span class="mono">${esc(e.codigo)}</span>${e.ativa ? "" : `<span class="pilula">suspensa</span>`}
                        </button>`).join("")}</div>` : `<p class="entrada-texto">Nenhuma empresa ainda. Crie a primeira (pode ser a sua, para testes e demonstração).</p>`}
                    <details class="entrada-nova" ${lista.length ? "" : "open"}>
                        <summary>Nova empresa</summary>
                        <form data-form="novaEmpresa" class="entrada-form">
                            ${campo("Nome", "nome", "text", 'required maxlength="80" placeholder="Metalúrgica Alfa"')}
                            ${campo("Código (vai nos tópicos MQTT)", "codigo", "text", 'required pattern="[a-z0-9][a-z0-9\\-]{1,23}" placeholder="alfa" maxlength="24"')}
                            ${campo("E-mail do administrador (opcional)", "email", "email", 'placeholder="ti@cliente.com"')}
                            <button type="submit" class="btn btn-primario">Criar empresa</button>
                        </form>
                    </details>
                    <div class="entrada-acoes"><button type="button" class="btn" data-entrada="sair">Sair</button></div>`;
                break;
            }
            case "demoBloqueada":
                html = `<h1 id="entradaTitulo">Abra a demonstração em outra janela</h1>
                    <p class="entrada-texto">Este navegador está com a conta de uma empresa. Para a demonstração não se misturar com os dados da empresa, abra o link numa <b>janela anônima</b> (Ctrl+Shift+N no Chrome) ou em outro navegador.</p>
                    <label class="campo"><span>Link da demonstração</span><input type="text" readonly value="${esc(opcoes.link)}" data-entrada-link></label>
                    <div class="entrada-acoes"><button type="button" class="btn" data-entrada="copiarLink">Copiar o link</button><button type="button" class="btn btn-primario" data-entrada="tentar">Continuar na conta da empresa</button></div>`;
                break;
            case "demoAberta":
                html = `<h1 id="entradaTitulo">Há uma demonstração aberta</h1>
                    <p class="entrada-texto">Outra aba deste navegador está com a demonstração (a fábrica fictícia). Feche essa aba para entrar na conta da empresa: as duas não podem dividir o mesmo navegador.</p>
                    <div class="entrada-acoes"><button type="button" class="btn btn-primario" data-entrada="tentar">Já fechei</button></div>`;
                break;
            case "erro":
                html = `<h1 id="entradaTitulo">Não foi possível abrir</h1>
                    <p class="entrada-erro" role="alert">${esc(opcoes.mensagem)}</p>
                    <p class="entrada-texto">Confira a internet e tente de novo.</p>
                    <div class="entrada-acoes"><button type="button" class="btn btn-primario" data-entrada="recarregar">Tentar de novo</button></div>${CONFIGURADA ? demo : ""}`;
                break;
        }
        conteudo.innerHTML = html;
        conteudo.dataset.painel = tipo;
        const primeiro = conteudo.querySelector("input:not([value]), input[value=''], input");
        if (primeiro && tipo !== "carregando") primeiro.focus();
    }

    function esperarPainel(tipo, opcoes) {
        mostrarPainel(tipo, opcoes);
        return new Promise(r => { resolverPainel = { tipo, r, opcoes }; });
    }

    function responder(valor) {
        const p = resolverPainel;
        resolverPainel = null;
        if (p) p.r(valor);
    }

    // Login: resolve com a sessão.
    function pedirLogin(opcoes) {
        return esperarPainel("entrar", opcoes);
    }

    function pedirNovaSenha() {
        return esperarPainel("novaSenha");
    }

    function ocupado(form, sim) {
        form.querySelectorAll("button, input").forEach(el => { el.disabled = sim; });
    }

    async function aoEnviar(form) {
        const v = Object.fromEntries(new FormData(form));
        const tipo = form.dataset.form;
        ocupado(form, true);
        try {
            if (tipo === "entrar") {
                const { data, error } = await cliente.auth.signInWithPassword({ email: v.email.trim(), password: v.senha });
                if (error) throw error;
                responder(data.session);
            } else if (tipo === "criar") {
                const { data, error } = await cliente.auth.signUp({
                    email: v.email.trim(), password: v.senha,
                    options: { data: { nome: v.nome.trim() }, emailRedirectTo: location.origin + location.pathname }
                });
                if (error) throw error;
                if (data.session) responder(data.session);
                else {
                    resolverPainel.tipo = "entrar";
                    mostrarPainel("entrar", { email: v.email.trim(), info: `Enviamos um e-mail para ${v.email.trim()}. Abra o link para confirmar a conta e depois entre aqui.` });
                }
            } else if (tipo === "esqueci") {
                const { error } = await cliente.auth.resetPasswordForEmail(v.email.trim(), { redirectTo: location.origin + location.pathname });
                if (error) throw error;
                mostrarPainel("esqueci", { info: `Se ${v.email.trim()} tiver conta, o link chega em alguns minutos.` });
            } else if (tipo === "novaSenha") {
                const { error } = await cliente.auth.updateUser({ password: v.senha });
                if (error) throw error;
                responder(true);
            } else if (tipo === "novaEmpresa") {
                const { data, error } = await cliente.rpc("criar_empresa", { p_nome: v.nome, p_codigo: v.codigo, p_email_admin: v.email || "" });
                if (error) throw error;
                const { data: e, error: e2 } = await cliente.from("empresas").select("*").eq("id", data).single();
                if (e2) throw e2;
                responder(e);
            }
        } catch (erro) {
            const painel = fundo.querySelector("#entradaConteudo").dataset.painel;
            mostrarPainel(painel, Object.assign({}, resolverPainel?.opcoes, { erro: traduzirErro(erro), email: v.email }));
        } finally {
            if (form.isConnected) ocupado(form, false);
        }
    }

    function aoClicar(acao, botao) {
        if (acao === "criar" || acao === "esqueci" || acao === "entrar") {
            if (resolverPainel) resolverPainel.tipo = acao;
            mostrarPainel(acao);
        } else if (acao === "sair" || acao === "tentar") {
            responder(acao);
        } else if (acao === "empresa") {
            const e = (resolverPainel?.opcoes?.lista || []).find(x => x.id === botao.dataset.id);
            if (e) responder(e);
        } else if (acao === "recarregar") {
            location.reload();
        } else if (acao === "copiarLink") {
            const campo = fundo?.querySelector("[data-entrada-link]");
            const ok = () => { botao.textContent = "Copiado"; };
            try { navigator.clipboard.writeText(campo.value).then(ok, () => { campo.select(); document.execCommand("copy"); ok(); }); }
            catch (e) { campo.select(); }
        }
    }

    function traduzirErro(erro) {
        const m = String(erro?.message || erro || "");
        if (/Invalid login credentials/i.test(m)) return "E-mail ou senha incorretos.";
        if (/Email not confirmed/i.test(m)) return "Confirme o e-mail pelo link que enviamos antes de entrar.";
        if (/already registered|already been registered/i.test(m)) return "Este e-mail já tem conta. Use Entrar.";
        if (/Password should be at least|weak/i.test(m)) return "Senha fraca: use pelo menos 8 caracteres, misturando letras e números.";
        if (/rate limit|too many/i.test(m)) return "Muitas tentativas agora. Espere alguns minutos e tente de novo.";
        if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Sem conexão com o servidor.";
        if (/not valid JSON|Unexpected token/i.test(m)) return "O endereço do Supabase no config.js parece errado. Use a Project URL (https://xxxx.supabase.co).";
        if (/Invalid API key|No API key/i.test(m)) return "A chave no config.js não é deste projeto. Use a Publishable key (ou a anon key).";
        if (/row-level security|permission denied/i.test(m)) return "Sem permissão para isso.";
        if (/JWT expired/i.test(m)) return "Sua sessão expirou. Entre de novo.";
        return m || "Erro desconhecido.";
    }


    raiz.Nuvem = {
        iniciar, pronto,
        modo: () => modo,
        emNuvem: () => modo === "nuvem",
        pode, exigir, podePublicar, papel,
        nomePapel: p => PAPEIS[p] || p,
        PAPEIS,
        ajustarFrota, plantaDaNuvem, conexaoMqtt, sincronizarMissoesFrota, enxugarPlanta, hidratarPlanta,
        salvarMissoes, salvarPlanta, salvarAgv, salvarRotina, removerAgv, terminarGravacoes, sincronizarPlanta,
        postos, postosCrus, salvarPosto, salvarPostos, removerPosto, recarregarPostos,
        cliente: () => cliente,
        usuario: () => usuario,
        perfil: () => perfil,
        empresa: () => empresa,
        trocarEmpresa, sair,
        traduzirErro, avisoComAcao
    };
})(window);
