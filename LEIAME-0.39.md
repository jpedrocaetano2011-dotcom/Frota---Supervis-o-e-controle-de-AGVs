# Eciton 0.39

O foco desta versão é o **abastecimento por bandejas**. É o terceiro jeito de abastecer
com o Atta E, feito para estantes com muitos part numbers (flow rack).

- O almoxarifado monta um **carrinho de rota** com bandejas, na ordem de entrega.
- Um Atta leva a viagem inteira por vários postos.
- **Cada encosto no posto solta a bandeja da frente.** No mesmo encosto, as vazias voltam.

Entraram:

- o papel e a tela **Almoxarifado**;
- o tipo de posto **Reposição**, com os part numbers e a cor do cartão;
- os **circuitos** (milk run);
- a **viagem de vários postos** no despacho;
- a aba **Abastecimento** nos Indicadores;
- o **aviso de estudo respondido**.

Versões: site **0.39.1**. Os firmwares **não mudam**: Atta **0.27.0**, Eciton I/O **0.21.0**.

---

## Como funciona (o sistema)

- **Carrinho do posto.** Pequeno, igual em todos os postos e sem motor. Tem uma rampa fixa.
- **Carrinho de rota.** Leva as bandejas 600×400 (módulo KLT) em 2 níveis de 2 bandejas.
  - As cheias ficam embaixo e as vazias em cima.
  - O nível 1 sai primeiro. Com o carrinho afastado, o seletor passa para o nível 2
    (cascata): na prática, é uma fila só de 4 bandejas.
  - O escape de dois batentes solta uma bandeja por encosto.
- **O Atta continua padrão.** Ele pega o carrinho, leva e encosta. Nenhuma peça do carrinho
  vai no Atta.
- **Carregar por trás, na ordem de entrega.** A primeira bandeja empurrada é a primeira a
  sair. A tela mostra a ordem e onde cada bandeja fica.
- **Uma viagem é indivisível.** Ela sai da vaga, passa pelos postos e volta à mesma vaga com
  as vazias.

## Almoxarifado (tela nova, menu Operação › Almoxarifado)

- **Hoje**, a faixa no alto, mostra:
  - saídas no horário;
  - bandejas entregues;
  - pedidos esperando;
  - tempo do pedido à entrega;
  - ocupação do carrinho.

  "Ver o período" abre Indicadores › Abastecimento.
- **Próximas saídas (3 horas).** Uma linha por circuito, com cada saída e os postos que vão
  nela. As cores:
  - verde: pronto ou já saiu;
  - azul: montando;
  - cinza: sem carrinho;
  - vermelho: faltam menos de 10 min e não está pronto.
- **Vagas em cards.** Com 2 ou com 10 vagas, a tela é a mesma. Cada card mostra:
  - o estado: livre, montando, pronto, na rua ou chegou com vazias;
  - o carrinho, com as bandejas em miniatura;
  - quanto falta para sair.
- **Tocar na vaga abre o carrinho grande**, desenhado de lado e animado. Nele:
  - a **ordem de carga**, por exemplo "1º Montagem B · nível 1, frente";
  - o carrinho de rota, o circuito e a saída;
  - **"Montar pelos pedidos"**, que põe os pedidos abertos na ordem do circuito;
  - **"Carrinho pronto"**, que libera a viagem. "Reabrir para mexer" desfaz isso enquanto
    nenhum Atta foi pedido;
  - quando o carrinho chega com as vazias: **"Esvaziei: montar a próxima"**.
- **Na rua.** Cada viagem aparece com a rota (almoxarifado, postos, almoxarifado), o Atta
  andando, o próximo encosto e o carrinho com as bandejas que restam.
- **Pedidos dos postos.** Os part numbers aparecem nas cores dos cartões, com a origem
  (tablet, programação ou almoxarifado) e há quanto tempo.
  - "Pôr na Vaga N" põe o pedido na vaga aberta.
  - "+ Pedido" é para quem pediu por telefone.
- **Modo TV.** Tela cheia, sem menu, com letras maiores. **"Sair do modo TV" e "Sair da
  conta" ficam sempre à vista.**
- **Configurar** (operador e administrador):
  - **Circuitos:** os postos na ordem da rota, de quanto em quanto tempo sai, a primeira e a
    última saída, e os postos que recebem 1 bandeja em toda saída mesmo sem pedir.
  - **Carrinhos de rota:** o código, a **tag RFID** (o Atta confere ao pegar), os níveis e
    as bandejas por nível.
  - **Vagas:** o ponto da planta onde o Atta pega e devolve.
- **Papel Almoxarifado** (novo, em Usuários). Vê só esta tela e Indicadores ›
  Abastecimento. O login abre direto no Almoxarifado.

## Posto Reposição

- **O quarto tipo de posto, sem botões.** O painel tem:
  - os **part numbers da estante**, até 120. Cada um tem part number, descrição e **a cor do
    cartão** (amarelo, rosa, azul, laranja, vermelho, branco, verde, roxo ou cinza);
  - **"Colar uma lista"**, direto de uma planilha. Uma linha por item: `part number;
    descrição; cor`;
  - o ponto da planta onde o Atta encosta.
- **O tablet do posto:**
  - **"O que acabou?"**: os itens com a cor do cartão. Tocar marca. Com mais de 16 itens,
    aparece uma busca;
  - **Bandejas**, de 1 a 4. Cada bandeja é um encosto;
  - **"Pedir reposição"**. Se já existe um pedido aberto, os itens se juntam a ele;
  - **o andamento**: Pedido, No carrinho (com a hora da saída), A caminho (quantos postos
    antes), Entregue. "Cancelar o pedido" vale até o carrinho sair.
- **"Sair da conta" agora fica à vista no tablet** (em todos os tipos de posto), e não mais
  escondido no "⋯".

## Viagem no despacho

- "Carrinho pronto" vira as missões da viagem:
  - **VG‹viagem›-0**: pega o carrinho na vaga e confere a tag;
  - **uma por posto**: encosta **uma vez por bandeja** daquele posto;
  - **a última**: devolve o carrinho na mesma vaga.
- **As missões vão juntas para a fila de um Atta livre.** O despachante escolhe esse Atta
  (mais perto, modelo, bateria). Os outros pedidos não usam esse Atta no mesmo ciclo.
- **Com saída marcada** (circuito), a viagem sai até 2 min antes da hora. **Sem circuito**
  (avulsa), sai assim que fica pronta.
- **O andamento volta sozinho:**
  - o carrinho saiu: a viagem fica "na rua";
  - cada posto atendido: os pedidos dele ficam "entregue";
  - o carrinho voltou: a vaga fica "chegou com vazias";
  - se uma missão falha, o motivo aparece em Na rua.
- **Funciona com o servidor de despacho 24 h** (pacote Fábrica), sem mudança nele.
- O encosto repetido é feito pelo site, com etapas a mais na missão. **O firmware não
  muda.** Em cada encosto, o Atta fica 6 s parado (veja a 0.39.1).

## 0.39.1: o Atta espera encostado

Na 0.39.0, o Atta encostava e já afastava. Uma bandeja ainda rolando poderia ficar
pendurada entre os dois carrinhos.

- Agora ele **fica 6 s encostado em cada encosto**. É o tempo para a bandeja passar inteira
  pelo rolete freio e as vazias entrarem.
- O valor fica em `ESPERA_ENCOSTO_S`, no `almox.js`. Ajuste no piloto, medindo.
- Cada bandeja usa 3 etapas no Atta (encostar, esperar e afastar). Com o protótipo (12
  etapas), um posto aceita até 3 bandejas por viagem. O controlador de produção não tem esse
  limite.

## Indicadores › Abastecimento

A aba aparece quando há um posto Reposição ou uma vaga. Ela mostra:

- saídas no horário (o carrinho ficou pronto até a hora do circuito);
- bandejas entregues;
- tempo do pedido à entrega, na média e "9 em 10";
- ocupação do carrinho;
- tempo para montar;
- viagens economizadas (postos atendidos na mesma viagem);
- bandejas por hora do dia;
- pedidos: do tablet, do almoxarifado, cancelados e esperando;
- por posto, com o que mais acaba;
- as viagens com problema.

## E4M: aviso de estudo respondido

- Quando o cliente envia o questionário pelo link, o menu **Estudos de frota mostra um
  número**. Na lista, o prospect fica marcado com "Nova resposta" até alguém abri-lo.
- **"Avisos por e-mail"**, na lista, guarda os e-mails que recebem o aviso.
  - O e-mail sai pelo Supabase da E4M, a cada minuto, pelo Resend. Isso precisa do
    pg_cron, do pg_net e da chave `resend_api_key` no Vault.
  - Sem isso, o aviso fica só no número do menu.

## Mira

O manual ganhou o abastecimento por bandejas, a tela Almoxarifado, o posto Reposição, a
viagem, a aba Abastecimento, o aviso de estudo e um problema comum: "a viagem não sai".

---

## O que você precisa fazer (nesta ordem)

**Supabase da E4M (a nuvem):**

1. SQL Editor › rode o **`banco/01_esquema.sql`** inteiro. Ele cria o papel Almoxarifado, o
   tipo Reposição, as tabelas `circuitos`, `carrinhos_rota`, `vagas`, `reposicoes` e
   `viagens`, e as funções. É seguro rodar de novo.
2. Rode o **`banco/06_e4m.sql`**, que traz o aviso de estudo respondido.
3. **Para o aviso também ir por e-mail** (opcional):
   - Database › Extensions: ligue **pg_cron** e **pg_net**;
   - se a chave do Resend ainda não está no Vault, rode
     `select vault.create_secret('re_SUA_CHAVE', 'resend_api_key');`. A chave fica só no
     Vault; nunca no site;
   - rode o `06_e4m.sql` de novo, para ele agendar o envio;
   - no Eciton, em Estudos de frota › **Avisos por e-mail**, ponha os e-mails.

   O remetente é o de teste do Resend (`onboarding@resend.dev`). Ele só entrega no e-mail
   da conta do Resend até vocês verificarem um domínio próprio.
4. **Mira:** publique de novo a função `mira`. Use o `banco/mira/index.ts` (cole no painel)
   ou rode `supabase functions deploy mira`.

**Site (Vercel):**

5. Suba a pasta do site **sem o `config.js`**. O seu fica como está.
6. Rode o SQL **antes** de subir o site. O site novo lê as tabelas novas. Até lá, a tela do
   Almoxarifado fica vazia, sem erro.

**Para usar:**

7. **Planta:** cada vaga do almoxarifado e cada posto de reposição precisam de uma estação
   (o ponto onde o Atta pega e encosta).
8. **Postos:** mude o tipo para **Reposição**, ponha o ponto e cole os part numbers.
9. **Almoxarifado › Configurar:** cadastre os carrinhos de rota (com a tag), as vagas e os
   circuitos.
10. **Usuários:** convide o pessoal do almoxarifado com o papel **Almoxarifado**.

**Firmware:** não muda.

**Servidor da fábrica (cliente com servidor próprio):** o TI roda `sudo bash atualizar.sh`
na pasta do pacote novo `servidor-fabrica`. Ele faz a cópia do banco, aplica o `01` e troca o
site.

**Mosquitto (versão sem nuvem):** troque a pasta `eciton-supervisao` pela nova. No modo
local, tudo fica no navegador.

## Prévias

Junto da versão, vão duas prévias para discutir com o cliente:

- `almoxarifado-v2.html`: a prévia da tela;
- `Carrinho_de_rota_cascata_em_3D.html`: o carrinho de rota em 3D, com a cascata.

O vídeo para a apresentação foi entregue à parte.

## Testes

- **`testes/teste_site_039.js` (34) confere:**
  - o posto Reposição e o "Colar uma lista";
  - o tablet: marcar, bandejas, pedir, juntar no aberto, o andamento, "Sair da conta" à
    vista;
  - os cards das vagas e as saídas;
  - "Montar pelos pedidos" na ordem do circuito (B, A, A) e o carrinho desenhado;
  - "Carrinho pronto";
  - a viagem virando 4 missões no mesmo Atta virtual, com 2 encostos no posto de 2
    bandejas;
  - o Atta pegando o carrinho, entregando e devolvendo: pedidos entregues e vaga "com
    vazias";
  - "Esvaziei", a aba Abastecimento e o modo TV com "Sair";
  - o celular sem rolar de lado, sem erros de JavaScript.
- **`testes/teste_banco_039.js` (54) confere no banco:**
  - o papel Almoxarifado e o posto Reposição;
  - quem cadastra e quem não cadastra;
  - o pedido pelo tablet: só no posto dele, sem duplicar com rede ruim, juntando no aberto;
  - a montagem: bandejas do mesmo posto seguidas, a capacidade, um carrinho numa vaga só;
  - os pedidos VG, criados só pela aba que despacha e uma vez só;
  - a viagem andando e a vaga com vazias;
  - desfazer e cancelar;
  - o aviso de estudo respondido e quem pode mexer nele.
- **A bateria anterior passou:** site, despacho, programação, estudos, interface e banco.
