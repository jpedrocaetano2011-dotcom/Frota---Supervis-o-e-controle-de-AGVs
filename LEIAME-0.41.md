# Eciton 0.41

O foco desta versão é **operar pela torre de controle** e fechar o que a 0.40 abriu:

- o **Despacho** vira a torre de controle (a frota agora, o mapa parado ao lado da fila,
  o Atta agora, as portas e elevadores, segurar e trocar o Atta de um pedido) e ganha o
  **Modo TV do Despacho**;
- a **Mira conhece os fluxos** dos postos e faz mais coisas (sempre com a sua confirmação);
- o **MES/ERP pede pelo posto e pelo fluxo**, sem saber o código F3-L1;
- o **limite de urgentes por turno** passa a ser conferido no banco, em todos os caminhos;
- o **tablet sem internet** guarda também a linha parada, o urgente e a reposição;
- o **assistente de funções** sugere a função das estações pelo nome;
- o **Almoxarifado** mostra a próxima posição a carregar no carrinho de rota;
- o **estudo de frota** conta as viagens do carrinho de rota (bandejas);
- a **especificação para o PLC em CODESYS** (`AGV_FROTA/PLC-CODESYS.md`).

## 0.41.1 (ajuste de tela)

- **Despacho em tela estreita** (janela até 1100 px de largura, por exemplo notebook com zoom
  ou meia tela): o mapa fica em cima e os **pedidos logo abaixo dele**. O "Atta agora" e as
  portas e elevadores passaram para um cartão **depois dos pedidos**, porque empurravam a fila
  para fora da tela. Em tela larga nada mudou: mapa e fila lado a lado.
- Para atualizar: só subir a pasta do site de novo (sem trocar o `config.js`). Banco e Mira
  não mudaram.

Versões: site **0.41.0**, firmware do Atta **0.28.0** (não muda), Eciton I/O **0.21.0**
(não muda), Mira **0.41.0**.

## O que fazer para atualizar

1. **Banco (Supabase):** rode o `01_esquema.sql` inteiro de novo (SQL Editor › colar › Run).
   Ele atualiza sem apagar dados. No servidor da fábrica, o `atualizar.sh` faz isso.
2. **Mira:** publique a função `mira` de novo (o `index.ts` novo; ou
   `supabase functions deploy mira`). Sem isso, a Mira continua na 0.40, sem as ações novas.
3. **Site:** suba a pasta do site (sem trocar o seu `config.js`). O navegador troca a versão
   sozinho (o cache passou para 0.41.0).
4. **MES/ERP (se usar):** nada quebra. Para pedir pelo posto e pelo fluxo, veja
   `INTEGRACAO-MES.md` (`mes_pedir`).

---

## Despacho: a torre de controle

- **Em cima, a frota agora:** quantos Atta estão livres (ligados e no automático), em missão,
  carregando, parados (manual ou desligados), com problema, em manutenção e sem conexão;
  quantos trechos estão fechados e quantos alarmes estão sem reconhecer. Botões: **Pausar a
  frota**, **Modo devagar**, **Fechar um trecho** e **TV do Despacho**.
- **O mapa fica parado ao lado da fila** enquanto ela rola (telas a partir de ~1100 px).
- **Atta agora**, embaixo do mapa: um por linha, com o estado, o pedido que ele faz e quando
  termina, a bateria (avisa quando ela **não fecha a próxima viagem**), por que ele não aparece
  no mapa, e os botões **Berço** e **Ir para…** (ocupado, vira ordem de frota). Tocar num
  Atta mostra o pedido dele no mapa.
- **Portas, elevadores e cruzamentos** do Eciton I/O, com o que está em falha primeiro.
- **No pedido:**
  - a hora prevista ("termina em ~3 min (10:42)");
  - "**O V2 espera a confirmação no posto há 2 min**";
  - **Segurar** (15 min a 4 h, com o motivo): o pedido fica na fila, mas nenhum Atta sai antes
    da hora; **Soltar agora** devolve;
  - **Trocar o Atta / Escolher o Atta**: para um Atta escolhido ou de volta ao automático, com
    o motivo (fica no histórico). Prometido a um Atta que ainda não começou: sai da fila dele.
  - Linha parada não se segura e não perde a prioridade à mão.
- **Modo TV do Despacho** (botão no Despacho ou o endereço com `#tv-despacho`): tela cheia
  para a sala de controle, com o mapa, a faixa de urgentes e linha parada, a fila (posição,
  espera e o motivo), o que está em andamento (quando termina, quem espera a confirmação) e o
  que pede atenção. Sai com Esc.

## Limite de urgentes: no banco

O limite de pedidos urgentes por posto em cada turno (Regras › Operação, ou a exceção do
posto) agora é conferido pelo **banco**. Vale para o tablet, o Despacho, mudar a prioridade,
a Mira, o MES/ERP e o pedido guardado sem internet. Dois pedidos no mesmo segundo não passam
juntos.

- Conta os pedidos e as reposições urgentes do **turno de agora** (do calendário em Turnos e
  berços; sem calendário, desde a meia-noite).
- **Linha parada e pedido cancelado não contam.**
- Passou do limite: "Limite de N pedidos urgentes por turno neste posto. Fale com o líder
  (linha parada não conta)."

## Tablet sem internet

Antes só o pedido normal ficava guardado. Agora também:

- a **linha parada** (o tempo conta da hora do aperto, não da volta da internet);
- o **pedido urgente** com o PIN do líder;
- a **reposição** e a **transferência**, normais ou urgentes.

Como funciona:

- O tablet **não grava o PIN** (um PIN de 4 a 8 números gravado no aparelho seria fácil de
  descobrir). Ele fica só na memória da tela até sair, e a **nuvem confere** quando a
  conexão volta.
- Se o tablet for **reiniciado** antes de a conexão voltar, aparece "**Digitar o PIN**" (ou
  "Descartar") no posto.
- Se o PIN não conferir ou o limite já tiver passado, aparece "**não entrou**" com o motivo,
  até alguém tocar em "Entendi".
- Se o material **chegou depois do aperto**, a linha parada guardada não é marcada de novo.
  Se outro tablet ou o líder **já marcou**, não duplica.
- O guardado normal vale 1 h; a linha parada e o urgente, 4 h.
- Enquanto isso, o tablet lembra: **chame o almoxarifado por rádio**.

## Mira (0.41)

A Mira recebe os postos com os fluxos (e quantos urgentes cada um ainda pode pedir), a fila
com a posição e o motivo, o almoxarifado, as pendências da operação e, na Mira Pro, os pontos
e os trechos da planta. As pessoas falam do material ("a chapa da Prensa 1") e ela acha o
posto e o fluxo.

Na **Mira Pro**, ela sugere (você confirma; nada acontece sozinho):

- **pedir pelo fluxo** de um posto (inclusive urgente);
- **marcar linha parada** (só quando a linha parou por falta daquele material; a confirmação
  avisa que o tempo começa a contar em seu nome);
- **marcar pronto** um pedido do almoxarifado;
- **segurar** um pedido;
- **mandar um Atta** para um ponto (ordem de frota, se estiver ocupado);
- **fechar e reabrir** um trecho;
- **montar um fluxo novo** pela conversa: abre o posto com o fluxo preenchido e destacado;
  você confere e salva (nada muda antes de salvar).

Ela também explica por que um pedido está naquela posição, diz o que falta configurar e o que
o almoxarifado prepara primeiro. O resumo do turno traz linha parada, urgentes por posto e
falta de material.

## MES/ERP pelo posto e pelo fluxo

Nova chamada **`mes_pedir`**: o posto (id, estação ou nome) e o fluxo (o código ou o nome) ou o
modo. Na troca com mais de um carrinho, o carrinho (sem ele, vai o carrinho em uso).

- Troca, entre postos e retirada viram um pedido na fila.
- Reposição e transferência vão para o Almoxarifado (com as bandejas e os part numbers);
  consulte com `mes_consultar_reposicao`.

`mes_criar_pedido` aceita também a missão de um fluxo (menos o "trazer cheio", que nasce
sozinho). `mes_cadastro` mostra os fluxos de cada posto e quantos urgentes ainda cabem no
turno. Tudo em `INTEGRACAO-MES.md` e em Fábrica › Integrações › Como o MES/ERP usa.

## Assistente de funções

A função de cada estação (Posto de linha, Supermercado, Expedição, Vaga) decide o que nasce
dela. Planta que veio de um DXF, do estudo, de outra empresa ou de antes da 0.40 chega com
tudo "Posto de linha".

- **Ao publicar:** as estações que pelo nome não parecem posto de linha ("Almoxarifado",
  "Supermercado", "Doca", "Caçamba", "Expedição", "Vaga", "Buffer"…) aparecem numa tela só, já
  com a sugestão. **Aplicar e publicar** grava as funções e publica; Voltar não publica.
- Estação conferida (ou com a função escolhida à mão) **não é perguntada de novo**.
- No editor da planta, o botão **Funções** mostra todas as estações para mudar de uma vez.
- Em Postos, se a planta publicada ainda não tem função nenhuma, aparece **Ver as funções**.

## Almoxarifado: a próxima posição

Ao montar o carrinho de rota, a vaga aberta mostra **a próxima bandeja**:

- "**2ª de 4 · Bandeja da Prensa 2 · vai no nível 1, trás**" (e os part numbers);
- no desenho, essa posição pisca e as que faltam ficam apagadas;
- **Carreguei** passa para a próxima; **Voltar uma** desfaz;
- no fim: "**Todas as 4 bandejas carregadas.** Confira e marque Carrinho pronto."

A ordem é a da entrega (a primeira empurrada é a primeira a sair). A contagem fica no
navegador do almoxarifado e recomeça se a ordem das bandejas mudar.

## Estudo de frota: as bandejas

**Importar da planta** traz também a reposição por bandejas e a transferência, como viagens
do carrinho de rota:

- com os **circuitos** do Almoxarifado, uma viagem por circuito: os postos na ordem, de tempo
  em tempo;
- sem circuito, uma viagem por posto (1 por hora, para você ajustar).

O Atta leva a viagem inteira e fica encostado em cada posto o tempo das bandejas (o das
Regras ou o do fluxo). No fluxo do estudo dá para mudar o tempo encostado, as bandejas por
posto e a demanda ("de tempo em tempo").

## PLC em CODESYS

`AGV_FROTA/PLC-CODESYS.md` deixa pronto o que não depende do PLC escolhido:

- a divisão entre o que fica no PLC, na segurança e no Eciton (e as duas arquiteturas:
  MQTT direto no PLC ou um gateway);
- a lista de entradas e saídas (do protótipo e o que muda no Atta de série);
- as sequências em Grafcet (modos, missão, movimento, encosto, módulo de carga, esperas,
  tráfego);
- as estruturas para o CODESYS;
- o contrato MQTT/JSON com o Eciton;
- o plano do port.

Nada muda no firmware do protótipo.

---

## Banco (01_esquema.sql, seção 0.41)

- Funções novas:
  - `inicio_do_turno`, `limite_urgentes`, `urgentes_no_turno`, `conferir_limite_urgente`
    (com trava) e `urgentes_do_turno` (para as telas);
  - `segurar_pedido` e `trocar_atta_pedido`;
  - `mes_pedir`, `mes_consultar_reposicao`.
- Mudaram:
  - `criar_pedido`, `pedir_reposicao`, `marcar_linha_parada` e `reposicao_linha_parada`
    (chave e hora do aperto, para o tablet sem internet);
  - `tornar_urgente`, `alterar_prioridade`, `mes_criar_pedido` e `mes_cadastro`.
- Tabela nova `acoes_idem` (o mesmo guardado mandado duas vezes não repete).
- Colunas novas em `pedidos`: `segurado_motivo`, `segurado_por_nome`.
- Em `reposicoes.origem`: `integracao` (pedido do MES).

## Testes

- Novos:
  - `teste_banco_041.js`: limite no banco, guardado sem internet, MES por posto e fluxo;
  - `teste_site_041.js`: torre, TV do Despacho, tablet sem internet, assistente,
    almoxarifado, Mira.
- Ampliados:
  - `teste_mira.js`: as ações novas e as validações;
  - `teste_estudo.js`: o carrinho de rota.
