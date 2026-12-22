# Eciton 0.38

O foco desta versão: **abastecer linha com o Atta E** (os dois jeitos) e **telas mais
visuais**. Missões são montadas em cima do mapa. Postos, a tela do posto, a Programação e
Turnos e berços foram redesenhados. As ferramentas que já existiam continuam todas lá.

Versões: site **0.38.0**, firmware do Atta **0.27.0**, firmware do Eciton I/O **0.21.0**.

---

## Missões: o editor em cima da planta

- **Lista numa gaveta à esquerda**, com:
  - busca;
  - filtros: Todas, Em uso, Com problema, Transferência, Troca;
  - **grupos** (campo novo "Grupo" da missão). Um grupo dá para fechar.

  Cem missões deixam de ser uma parede.
- **O mapa é o editor:**
  - clicar numa estação manda o Atta até ela;
  - cada parada aparece numerada;
  - passar o mouse numa etapa acende o pedaço da rota dela no mapa e na faixa do tempo.
- **Pontos de atenção do caminho** em cada etapa e no mapa: zona lenta, faixa de pedestre,
  cruzamento com empilhadeira, porta automática e elevador.
- **Faixa do tempo da viagem**, com cada etapa no seu pedaço. O listrado é uma espera que
  varia: conta ~15 s ou o tempo máximo.
- **"Ver o Atta fazer"** anda com ele pela rota (×4, ×10 ou ×30).
- **Paleta de etapas** embaixo da lista:
  - **Mover** · Ir para. Em "Ao chegar":
    - parar na tag;
    - **encostar de frente**;
    - **encostar de ré**.

    Para encostar, o Atta chega na tag e anda devagar (0,05 m/s, barreira curta) só a
    distância escolhida: 50 a 600 mm, padrão 200. Antes de sair dali, afasta o mesmo tanto.
  - **Carga** · Pegar e Entregar.
    - Pegar agora **sempre confere a tag do carrinho** ao subir a mesa.
    - Sem tag: "Não pegou o carrinho".
    - Com a tag escolhida e outra lida: "Carrinho errado".
  - **Esperar** · uma etapa só, com três jeitos:
    - um tempo fixo;
    - a **confirmação**, pelo tablet do posto ou pelo START MISSÃO;
    - um **sinal do Eciton I/O**.

    Pode ter tempo máximo. Quando passa: avisa e continua esperando, ou segue a missão.
  - **Sinais:**
    - **Acionar saída**: um relé do Eciton I/O (batente, luz, sirene);
    - **Avisar o posto**: mensagem em tela cheia no tablet. O Atta não espera.
- **Nova missão começa por um modelo:**
  - **Transferência:** o carrinho de rota sai do supermercado, encosta em cada posto, avisa,
    espera a transferência e volta. Uma missão.
  - **Troca:** dois carrinhos por posto. O modelo cria de uma vez:
    - as 4 missões: levar o Carrinho 1 vazio, trazer o Carrinho 1 cheio, e as duas do
      Carrinho 2;
    - o posto de troca;
    - os botões "Carrinho N do posto pronto" no posto do supermercado.
  - **Em branco:** etapa por etapa, no mapa.
- Duplicar e Excluir foram para o "⋯". Ctrl+S salva.
- **"Repetir" não existe, de propósito.** Repetição é a Programação, para nenhum Atta ficar
  preso numa missão.

## Os dois jeitos de abastecer com o Atta E

1. **Transferência.** O carrinho de rota fica engatado no Atta. Ele passa pelos postos e
   transfere as caixas para o carrinho de cada posto. O que importa é encostar na tag com
   precisão.
2. **Troca.** O posto tem dois carrinhos, cada um com a sua vaga e a sua tag. Enquanto um é
   consumido, o outro vai vazio ao supermercado e volta cheio à mesma vaga.

**Sem fotocélula:** o fim da transferência é por tempo, pela confirmação no tablet ou pelo
START MISSÃO. O carrinho do posto é o mesmo nos dois jeitos.

## Postos

- **Lista à esquerda** (busca e filtro por tipo) e o **posto escolhido no painel à
  direita**. Um posto não ocupa mais a tela inteira.
- **Tipo do posto**, com o desenho de cada um:
  - **Chamada:** botões que chamam missões;
  - **Transferência:** o painel lista as rotas que encostam ali;
  - **Troca:** os dois carrinhos, cada um com nome, tag, vaga, a missão de levar vazio e
    a de trazer cheio. Os botões "Trocar o Carrinho N" saem sozinhos.
- **"Quem atende" é automático:** os modelos que servem para a missão, pelas estações. O
  "mudar" abre os modelos, os preferidos e o "só estes".
- O supermercado também é um posto (com os botões "pronto").
- "Adicionar os exemplos" foi para o "⋯" da lista.
- O PIN do líder do modo local foi para **Configurações**.

## Tela do posto (tablet)

- **Um desenho por tipo:**
  - **Chamada:** botões grandes com o desenho do módulo (carrinho, garra, rolos,
    rebocador). Com pedido, mostra o andamento: esperando, a caminho com o tempo, chegou.
  - **Troca:** os dois carrinhos, cada um no seu estado: em uso, cheio esperando,
    esperando o Atta, indo ao supermercado, no supermercado, voltando cheio. Cada um tem
    um botão grande **Trocar**.
    - "Estou usando este" corrige qual está em uso.
    - Pedir a troca do carrinho em uso com o outro fora pergunta antes.
  - **Transferência:** o carrinho de rota chegando, visto de lado, com o tempo, a última
    passagem e a próxima rota programada.
- **O que pede atenção sobe em tela cheia, com som:**
  - **"Esperar a confirmação"** mostra o botão **Confirmar**. Ele manda a confirmação para
    o Atta (o tablet do posto agora pode). "Ainda não" lembra em 1 min.
  - **"Avisar o posto"** mostra a mensagem da etapa.
- **Ações raras no "⋯":** pedir como urgente, pedir mais um, cancelar, pausar ou pular o
  automático, tela cheia, sair.

## Programação

- **O dia na tela:**
  - **em cima, as viagens programadas por hora** contra o que a frota faz. Barras verdes;
    âmbar acima de 75%; vermelhas acima de 100%. A linha tracejada é a capacidade;
  - **embaixo, uma linha por botão programado.** Mostra os traços de cada pedido do dia,
    a faixa do horário em que vale, os intervalos (listrado) e o agora.
- Os botões sem programação ficam juntos numa linha que abre.
- **Editar abre um painel à direita**, com a prévia do dia.
- Os 3 jeitos continuam: pelo consumo, a cada X min e em horários.
- O Registro fica fechado embaixo.
- **Troca alternada** (posto de troca): uma programação só para o posto. A cada vez, ela
  pede a troca do carrinho em uso e passa a vez ao outro (1, 2, 1, 2…).
  - Começa pelo carrinho que o tablet marcou em uso.
  - "Estou usando este" no tablet corrige a vez. Fica no registro.

## Turnos e berços

- **"Hoje" em cima:** uma faixa de 24 h com os turnos, os intervalos e as paradas da
  fábrica, e quando cada Atta trabalha.
- O calendário fica num bloco que abre ("mudar"). Ele abre sozinho se ainda não houver
  turnos.
- **Os Atta numa tabela:** trabalha, berço, agora, e Encerrar ou Iniciar turno. **Editar**
  abre o cartão no painel à direita.

## Eciton I/O nas missões

- No módulo (Planta, painel do Eciton I/O), dois botões novos:
  - **"+ Sinal":** uma entrada, como um botão no posto ou "máquina pronta". Marque NF se
    for contato fechado;
  - **"+ Saída":** um relé, com o pulso em segundos.
- **Esperar sinal** fica parado até a entrada acionar. **Acionar saída** liga o relé pelo
  pulso e segue.
- Usa o mesmo caminho das portas (zonas do tráfego). Se o módulo estiver fora do ar:
  - num sinal, o Atta espera;
  - numa saída, dá erro depois do tempo.

## Firmware

- **Atta 0.27.0:**
  - encostar e afastar (sem fase nova: um trecho curto que termina pela distância);
  - espera com tempo máximo (avisar ou seguir);
  - Esperar sinal, Acionar saída e Avisar o posto;
  - a conferência da tag do carrinho no Pegar.
- **Leitor da tag do carrinho:** um segundo RDM6300 na mesa, apontado para cima, com o TX
  no pino escolhido no parâmetro novo **`RFID_CARRINHO_PINO`**.
  - Com **0** (o padrão), não há leitor e a conferência não acontece. Tudo segue como
    antes.
  - No Atta virtual, a conferência é simulada.
- **Eciton I/O 0.21.0:** até 4 sinais e 4 saídas por módulo (contam nas 8 zonas do
  módulo).

---

## 0.38.1: menu lateral e tour

- **Menu lateral:**
  - O rodapé virou uma linha só: quem está logado e o MQTT num pontinho (verde = conectado).
  - Clicando nessa linha abre o menu da conta: salvo na nuvem, Trocar empresa, Sair, Tema, Rever o tour e Personalizar.
  - Em tela baixa, o rodapé rola junto com o menu e não esconde mais os itens.
  - A seta ao lado **recolhe o menu** e deixa só os ícones (o nome aparece ao passar o mouse). O site lembra a escolha.
- **Tour:** agora **abre cada tela**. A cada "Próximo", o Eciton:
  - abre a tela do assunto (frota, planta, missões, postos, programação, despacho, turnos, indicadores);
  - acende o item no menu e destaca a parte da tela de que o balão fala.

  No fim (ou ao pular), volta para a tela em que você estava. As telas que o seu papel não vê ficam de fora.
- **Telas em janela média (~1000 px com o menu aberto):**
  - No painel do posto, os tipos (Chamada, Transferência e Troca) ficavam espremidos, uma palavra por linha. Agora passam a um por linha quando o painel é estreito.
  - Em "Nova missão", os desenhos dos modelos não crescem mais a ponto de caber um só na tela.
- **Para atualizar:**
  - suba o site de novo (**sem o `config.js`**);
  - republique a **mira** (o manual fala do menu novo e do tour).

  O banco não muda.

## O que você precisa fazer (nesta ordem)

**Na nuvem da E4M (Supabase › SQL Editor):**

1. Rode `banco/01_esquema.sql` inteiro. Ele acrescenta:
   - nos postos: `tipo` e `carrinhos`;
   - nas missões: `grupo` e `modelo`;
   - na programação: `carrinho_atual`;
   - o evento "carrinho" no registro;
   - a função nova `definir_carrinho_em_uso`;
   - a `criar_pedido_programado` com a troca alternada.

   Nada é apagado.
2. Rode `banco/06_e4m.sql` e depois `banco/05_licencas.sql`, como sempre. Eles não
   mudaram, mas o `01` reescreve as funções de licença do jeito do servidor da fábrica.
   A ordem 01 → 06 → 05 deixa a licença da E4M no lugar.

**Funções (Supabase › Edge Functions):**

3. **mira:** publique `banco/mira/index.ts` de novo. O manual ganhou as telas e as etapas
   da 0.38.
4. **licenca:** não mudou.

**Site:**

5. Suba a pasta do site (`Eciton-online`) **sem o `config.js`**, como sempre. Há dois
   arquivos novos: `missoes-tela.js` e `telas-038.css`.
6. Rode o SQL **antes** de subir o site: o site novo lê e grava as colunas novas.

**Firmware:**

7. **Atta:** grave o **0.27.0** (`AGV_FROTA`), por cabo ou pela atualização Wi-Fi.
   - Uma missão com encostar, Esperar sinal, Acionar saída ou Avisar o posto não vai para
     um Atta com firmware mais velho: nem pelo despacho, nem pelo "Enviar". A lista
     mostra o motivo. Missões antigas seguem iguais.
   - Para conferir a tag do carrinho: instale o segundo RDM6300 na mesa e ponha o pino em
     `RFID_CARRINHO_PINO` (Configurações).
8. **Eciton I/O:** grave o **0.21.0** (`ECITON_IO`) só nos módulos que vão ter sinais ou
   saídas de missão.

**Servidor da fábrica (cliente com servidor próprio):**

9. O TI roda `sudo bash atualizar.sh` na pasta do pacote novo `servidor-fabrica`. Ele faz
   a cópia do banco, aplica o `01` e troca o site.

**Mosquitto (versão sem nuvem):** troque a pasta `eciton-supervisao` pela nova.

## Testes

- **`testes/teste_site_038.js` (51) confere:**
  - os modelos Transferência e Troca: as etapas, as 4 missões, o posto e os botões do
    supermercado;
  - as paradas no mapa, a etapa acesa, a faixa do tempo e "Ver o Atta fazer";
  - o encosto compilado: encostar e afastar em cada posto;
  - clicar numa estação do mapa;
  - grupos e filtros;
  - Postos em lista e painel;
  - no tablet:
    - os carrinhos da troca e o "em uso";
    - a confirmação em tela cheia, que manda CONFIRMAR_ETAPA;
    - o aviso;
  - a troca alternada (C2, depois C1) e "Estou usando este";
  - a faixa de Turnos e o painel;
  - o celular sem rolar de lado.
- **`testes/teste_banco_038.js` (22) confere no banco:**
  - os tipos e os carrinhos;
  - o grupo e o modelo;
  - a programação TROCA (só em posto de troca);
  - o pedido do carrinho da vez e a passagem da vez;
  - uma troca em aberto por posto;
  - `definir_carrinho_em_uso`, com as permissões;
  - a cópia da empresa.
- **Firmware:**
  - simulador do Atta: 208/208, com o bloco novo de encostar, esperas, sinal, saída e tag
    do carrinho;
  - Eciton I/O: 81/81;
  - missão completa no Atta virtual (WASM) com o I/O: 11/11.
- **A bateria inteira passou:**
  - os testes do site, o do cliente e a nuvem (Supabase local);
  - os unitários;
  - os do banco.
- Os testes que clicavam nas telas antigas foram acertados para as novas: postos,
  programação, turnos, calendário, tablet, "quem atende" automático.
- **Dois problemas que os testes acharam e foram corrigidos:**
  - mudar um número numa etapa e clicar logo noutra perdia o clique, porque a lista
    redesenhava no meio. Agora o redesenho espera o botão soltar;
  - trocar o jeito de esperar apagava a mensagem já escrita.
