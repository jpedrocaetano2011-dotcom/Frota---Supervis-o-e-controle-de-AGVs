# Eciton 0.40

O foco desta versão é **montar a operação pelos postos**. Antes, cada coisa era uma missão
feita à mão. Agora:

- a **planta** diz a função de cada estação;
- os **postos nascem sozinhos** quando você publica a planta;
- cada posto tem **fluxos** (o caminho do material), e os fluxos **geram as missões** sozinhos.

Entraram também:

- a prioridade **Linha parada**, acima de Urgente, e o limite de urgentes por turno;
- o **Despacho como torre de controle**, com a faixa de urgentes;
- o **Almoxarifado para todos os modos** (a fila de preparo única);
- a tela **Regras**, com os números da operação num lugar só;
- o **sensor de encosto** no Atta (firmware 0.28);
- os **ciclos e falhas** de cada Atta e carrinho, os **indicadores de linha parada** e as
  **ordens de frota**.

Versões: site **0.40.1**, firmware do Atta **0.28.0**. O Eciton I/O **não muda** (0.21.0).

Nenhum cliente usa ainda as missões antigas, então **não há migração**. Postos antigos
abrem como postos sem fluxos, com os botões que tinham como botões extras.

---

## 0.40.1: revisão das telas

Correções de tela, sem mudança no banco nem no firmware:

- **Postos › Tablet**: as linhas de cada cartão ("Outros botões", "Esconder do tablet",
  "Sempre grande") se sobrepunham com o painel estreito. Agora o nome fica em cima e as
  opções quebram para baixo quando falta espaço.
- **Cabeçalho das telas**: era translúcido; o conteúdo rolando por baixo aparecia como
  manchas atrás do título. Agora é sólido.
- **Sinalização**: em telas até ~1200 px de largura (com o menu aberto), a tabela rolava de
  lado e cortava as opções. Agora quebra em duas linhas.
- **Modo TV no celular**: os números passavam da direita. Agora vão para baixo do nome, 2
  por linha.
- **Botões de período** (Indicadores e outros): no celular, "Datas…" sumia. Agora a faixa rola
  de lado.
- **Integrações**: o título "Como o MES/ERP usa" ficava embaixo da seta.
- **Clientes e licenças** sem nuvem: mostrava um erro do JavaScript; agora explica que a
  central fica na nuvem da E4M.
- **Prévia do fluxo**: "vai até…", "pega o carrinho" e "deixa o carrinho" na troca (antes:
  "vai a…", "pega a carga").
- **Faixa do rodapé e Histórico da frota**: o pedido mostra o nome da missão e do posto
  ("Posto SOLDA pediu Box de solda → Expedição"), não o código (F4-R).
- **Teste novo** `testes/revisao_visual.js`: passa por todas as telas em 1007 × 600, 1366 × 768 e
  no celular, no tema escuro, e procura texto em cima de texto, peça que passa da borda e
  erros de JavaScript.

**Postos que vieram de antes da 0.40** (na nuvem de vocês): a planta publicada antes não tinha
a função das estações, então toda estação virou posto (inclusive Expedição, Supermercado e
Inspeção). Na Planta, escolha a função dessas estações (Supermercado, Expedição, Vaga) e
publique de novo: os postos delas ficam desativados. Os botões antigos (por exemplo "CNC 3 ·
M133") continuam como botões extras até você trocar por um fluxo.

## Planta: a função da estação

- Toda estação tem uma **função**, no painel da estação:
  - **Posto de linha** (o padrão): onde o material é usado. Vira um posto;
  - **Supermercado**: de onde o material sai (almoxarifado, centro de distribuição);
  - **Expedição**: para onde o material vai (produto acabado, descarte, caçamba);
  - **Vaga**: onde um carrinho espera, no supermercado ou ao lado de um posto.
- O berço continua sendo um tipo de ponto, como antes.
- O editor só desenha. **O que falta configurar aparece como pendência** em Operação ›
  Postos (posto sem fluxo, fluxo incompleto, estação que saiu da planta, supermercado sem
  vaga de carrinho de rota).

## Postos: nascem da planta e têm fluxos

- **Ao publicar a planta**, toda estação de função Posto de linha sem posto ganha um. O
  resumo diz "N postos novos" e oferece **"Configurar agora"**.
  - Estação apagada: o posto fica **desativado** e o histórico continua.
  - Estação que volta: o posto é **reativado**.
  - Estação renomeada: o nome do posto acompanha.
- **A lista** mostra a situação de cada posto: Todos, Sem fluxos, Falta configurar e
  Desativados. As pendências ficam no alto, com o botão que leva até elas.
- **Um fluxo** é o caminho do material. Ele tem:
  - o **sentido**: o material chega ao posto (Receber) ou sai dele (Enviar);
  - o **modo** (veja a tabela abaixo);
  - **de onde** ou **para onde**;
  - os **parâmetros do modo** (carrinhos, part numbers, destino).
- **"+ Adicionar fluxo"** faz 3 perguntas:
  1. chega ou sai;
  2. o modo, só os que a estação e a frota fazem (os outros aparecem apagados, com o
     motivo);
  3. de onde (só supermercados) ou para onde (só postos ou expedições).
- **Cada fluxo mostra a prévia do que o Atta faz** (vai à vaga, pega, leva ao supermercado…),
  o tempo estimado e o que ainda falta configurar.
- **"Pedir sozinho" e "Programar"** ficam na linha do fluxo e abrem a programação dele.
- **Um fluxo de cada modo** (troca, reposição, transferência) por posto.
- **Botões extras** chamam uma missão livre (manutenção, uma entrega especial).
- **Tablet**: a ordem dos cartões, os nomes, "Esconder" e "Sempre grande", com a **prévia da
  tela do tablet** ao lado.
- **Opções**: pedido urgente permitido, exceção do limite de urgentes por turno e as pessoas
  do posto.
- Desativar, reativar e excluir ficam no fim do painel.

### Os modos (o "contrato" de cada um)

| Modo | Sentido | O almoxarifado prepara? | O que libera o Atta | Missões | Atta |
|---|---|---|---|---|---|
| Troca de carrinho | chega | sim, o carrinho cheio | "Pronto" no almoxarifado | levar o vazio (F‹n›-L‹k›) e trazer o cheio (F‹n›-T‹k›) | E |
| Transferência | chega | sim, o carrinho de rota | a viagem | a viagem do circuito | E |
| Reposição por bandejas | chega | sim, as bandejas | a viagem | a viagem do circuito | E |
| Entre postos | sai | não | o pedido | F‹n›-E | os que servem às duas estações |
| Retirada | sai | não | o pedido | F‹n›-R | os que servem às duas estações |

- **Na troca**, quando o Atta termina de levar o vazio, nasce o "trazer cheio" no
  almoxarifado, como **"sendo preparado"**. Ele só sai quando alguém marca "Pronto".
- **Na transferência**, cada parada encosta, avisa o posto e espera a confirmação no tablet
  ("Caixas passadas") ou um tempo fixo.
- Milk run (Atta T) e entrega endereçada (Atta G) ficam previstos para depois.

## Missões

- **A tela Missões é a biblioteca das missões livres.** As missões geradas pelos fluxos
  aparecem só para consulta.
  - Filtros: Todas, Livres, Dos fluxos, Em uso e Com problema.
  - As geradas ficam no grupo "Dos fluxos · ‹posto›" e **não se editam**. "Abrir o posto"
    leva ao fluxo; **"Copiar como missão livre"** faz uma cópia editável.
- **Saíram os assistentes Transferência e Troca.** "+ Nova" abre uma missão livre em branco.
- **Missão livre termina sempre sem carga.** Se ela termina com o Atta carregado, o site não
  salva até ganhar um "Entregar" no fim.
- As missões geradas não ficam guardadas: o site monta na hora, sempre iguais, pelo código
  do fluxo. Também aparecem no envio direto a um Atta (Visão geral) e no Estudo de frota.

## Tablet do posto

- **Um cartão por fluxo**, em Receber, Enviar e Outros botões, com o desenho de cada modo:
  - a troca com 1 a 4 carrinhos e o estado de cada um (em uso, sendo preparado, falta
    material, voltando cheio);
  - a transferência com o carrinho de rota;
  - a reposição com o resumo, que **abre em tela cheia**.
- **O cartão com pedido em andamento cresce e sobe.**
- **"Linha parada"**, no alto: o líder digita o PIN e escolhe o fluxo. O pedido aberto daquele
  fluxo passa na frente de todos e o tablet mostra "Linha parada há N min" até o material
  chegar. Na troca, ele promove o "trazer cheio" (nunca tira o carrinho em uso).
- **Reposição**: "Pedir como urgente" (com o PIN) e a hora prevista, em minutos ("chega em
  cerca de 12 min").
- **Falta material** marcada no almoxarifado aparece no cartão.
- **O Atta não confirmou o encosto**: aviso em tela cheia, para conferir o carrinho do posto.

## Prioridade e disponibilidade

- **A escala**: Baixa, Normal, Alta, **Urgente** e **Linha parada**.
- **O prazo da programação sobe a prioridade** (até Alta) quando o material está para acabar.
- **Nenhum Atta fica reservado.** Um pedido urgente ou de linha parada sem Atta livre fica
  com o Atta prometido a um pedido menos importante que **ainda não saiu**. Esse pedido volta
  para a fila. Nunca tira o Atta de uma viagem, de um pedido fixo num Atta ou de uma ordem
  de frota.
- **Missão e viagem nunca são interrompidas.** A prioridade escolhe o pedido; a distância
  escolhe o Atta.
- **Limite de pedidos urgentes por posto em cada turno** (padrão 4, em Regras; 0 = sem limite;
  cada posto pode ter a sua exceção). Passou do limite, o pedido urgente é recusado com o
  aviso "Fale com o líder". Linha parada não conta.
- **Ordens de frota** (berço, estacionar, ir para um ponto): ficam fora da fila de material
  e esperam o Atta terminar a missão ou a viagem inteira. "Ir para…" no cartão de um Atta
  ocupado vira uma ordem de frota; livre, ele vai na hora, como antes.

## Despacho: torre de controle

- **A faixa de urgentes e linha parada** fica no alto do Despacho, da Visão geral e do modo TV.
- **Blocos:**
  - **Atenção**: falta material, espera longa, missão que falhou, preparo atrasado;
  - **Na fila**: cada pedido com a posição e o motivo ("Nesta posição: linha parada", "o
    material acaba logo");
  - **Ordens de frota**;
  - **No almoxarifado**: o que está sendo preparado, com "Marcar pronto";
  - **Em andamento**.

## Almoxarifado: a fila de preparo

- **Uma fila só para todos os modos que preparam**: os carrinhos da troca e as reposições e
  transferências. A ordem é linha parada, urgente e hora de saída, com **um som** quando entra
  pedido.
- Em cada item:
  - **Pronto**: libera o Atta;
  - **Falta material**: o pedido para, o posto vê e fica registrado;
  - **Adiar**.
- **Reposição urgente**: **"Expressa"** (uma viagem só para ela, já) ou **"Primeira da
  próxima"** (entra na frente da próxima saída).
- **Filtro por supermercado**, lembrado por usuário.
- Fábrica sem transferência nem reposição: a tela esconde saídas, vagas e "na rua".
- **Programação**: uma linha por fluxo ("Chapa · troca alternada") e, embaixo, as saídas dos
  circuitos, na mesma tela.

## Regras (menu Operação › Regras)

Os números da operação num lugar só. Cada um mostra **o padrão, de onde vem o valor e quem
mudou**. Só operador e administrador mudam.

- **Operação** (vale para todos): pedido esperando sobe um nível de prioridade a cada X min;
  a programação sobe de prioridade quando o material acaba em menos de X min; alerta de
  pedido esperando; aproveitar a viagem; bateria mínima para receber pedido; urgentes por
  posto em cada turno; urgente pode ficar com um Atta prometido.
- **Modos de entrega** (só os modos em uso): alerta de carrinho no almoxarifado, tempo
  encostado em cada bandeja, tempo fixo da transferência, distância e velocidade do encosto.
- **Exceções dos postos**: um posto com o seu limite de urgentes ou o seu tempo encostado.
- Os outros dois lugares de configuração continuam onde estavam: **Frota › Modelos** (a
  ficha de cada modelo) e **Manutenção** (os limites de revisão).

## Sensor de encosto (firmware 0.28)

- **Um sensor indutivo M18 no para-choque do Atta** vê a **lingueta-alvo** de aço do carrinho
  do posto. O Atta para a ~5 mm dela, com 5 mm entre os carrinhos, e a borracha não encosta.
- **Chegou ao fim do encosto sem ver a lingueta**: avança mais um pouco ("Avanço extra sem
  ver o alvo", padrão 10 mm). Sem ver de novo, **para e pede para conferir** (etapa nova
  CONFERIR_ENCOSTO): o tablet mostra o aviso e o evento fica na Linha do tempo (filtro
  Falhas).
- **Liga-se pelo modelo**: Frota › Modelos › "Sensor indutivo no para-choque (confirma o
  encosto)" = sim. **Só depois de gravar o firmware 0.28.** "Confirma também pelo pico de
  corrente / encoder" fica para o controlador de produção; no protótipo (motores de passo)
  vale o mesmo que só o indutivo.
- **Ligação no protótipo**: sensor NPN NA, fio preto no **GPA7 do MCP23017** (pull-up
  interno), azul no 0 V (o mesmo terra do ESP32) e marrom no + da alimentação (12 ou 24 V).
  Nas Configurações do Atta: "Sensor indutivo do encosto ativo em" (LOW para NPN) e
  "Avanço extra sem ver o alvo".
- **O Atta virtual simula o sensor** (a lingueta 5 mm antes do fim do encosto).

## Manutenção e indicadores

- **Manutenção › Ciclos e falhas (experimental)**: quantos ciclos cada Atta, carrinho de rota
  e carrinho de troca já fez, "Zerar" depois da revisão, as falhas de cada Atta (abre a
  Linha do tempo filtrada) e os limites de revisão.
- **Linha do tempo**: o filtro novo **Falhas**.
- **Indicadores › Entregas**, em cima: pedidos de linha parada, **minutos de linha parada**,
  pedidos urgentes e uma tabela por posto, com o limite.

## Mira

O manual ganhou a função da estação, os postos com fluxos, os modos, a tela Missões nova, o
tablet em cartões, a linha parada, a torre de controle, a fila de preparo, as Regras, as
ordens de frota, o sensor de encosto e os ciclos.

## Páginas 3D e STEP (entregues junto)

- **Atta E em 3D** e **Atta E + Giro em 3D**: o sensor M18 no para-choque (peça 525, com o
  furo na borracha) e o botão **"Lista de compras"**, com tudo o que se compra pronto e o
  sensor em destaque.
- **Carrinho de rota e carrinho do posto em 3D**: os dois carrinhos inteiros com o Atta
  embaixo, em 5 momentos (no corredor, chegando, encostado, posto cheio, descarga manual), as
  peças novas marcadas e a lista de compras do que é novo:
  - a **lingueta-alvo** do sensor;
  - a **rampa que abaixa com o posto cheio** (rampa num carro de guia, travada por um joelho;
    os apalpadores da 2ª posição dobram o joelho pela cunha);
  - o **punho manual** da barra de comando, para a descarga à mão no almoxarifado.
- **Carrinho_de_rota_E4M_STEP.zip**: cada peça do carrinho de rota e do carrinho do posto em
  STEP e o conjunto encostado com o Atta.

---

## O que você precisa fazer (nesta ordem)

**Supabase da E4M (a nuvem):**

1. SQL Editor › rode o **`banco/01_esquema.sql`** inteiro. Ele cria as colunas novas dos postos
   (estação, fluxos, tablet, ativo, exceções) e dos pedidos (preparando, falta, linha parada,
   ordem de frota), as tabelas `faltas_material` e `config_operacao` e as funções novas. É
   seguro rodar de novo, também num banco 0.39 com dados.
2. **Mira:** publique de novo a função `mira`. Use o `banco/mira/index.ts` (cole no painel) ou
   rode `supabase functions deploy mira`.

**Site (Vercel):**

3. Suba a pasta do site **sem o `config.js`**. O seu fica como está.
4. Rode o SQL **antes** de subir o site. Sem as colunas novas, o site avisa quais faltam.

**Firmware do Atta:**

5. Grave o **firmware 0.28.0** (`AGV_FROTA.ino`). O `segredos.h` continua o seu; ele não vai no
   pacote.
6. Ligue o sensor M18 no **GPA7 do MCP** (veja "Sensor de encosto"). **Só depois**, em Frota ›
   Modelos, marque "Sensor indutivo no para-choque (confirma o encosto)" = sim.

**Para usar:**

7. **Planta:** escolha a função de cada estação (posto, supermercado, expedição, vaga) e
   **publique**. Os postos nascem nessa hora.
8. **Postos:** em cada posto, "+ Adicionar fluxo". Confira as pendências no alto da lista.
9. **Regras:** confira os padrões (urgentes por turno, alertas, encosto).
10. **Carrinhos do posto:** ponha a lingueta-alvo (página do carrinho em 3D) antes de ligar o
    sensor no modelo.

**Servidor da fábrica (cliente com servidor próprio):** o TI roda `sudo bash atualizar.sh` na
pasta do pacote novo `servidor-fabrica`. Ele faz a cópia do banco, aplica o `01` e troca o
site.

**Mosquitto (versão sem nuvem):** troque a pasta `eciton-supervisao` pela nova. No modo local,
tudo fica no navegador.

## Atenção

- **O limite de urgentes é conferido no site** (no tablet, no Despacho e no Almoxarifado), não
  no banco.
- **A rampa que abaixa, a lingueta e o punho manual são projeto**: valide no protótipo as
  molas, a regulagem da rampa com os 5 mm de folga e a força do joelho.

## Testes

- **`testes/teste_site_040.js` (42)**: publicar a planta e os postos nascendo; "+ Adicionar
  fluxo" de troca com a prévia e o tablet; Missões (livres e dos fluxos, só leitura, missão
  livre que termina carregada não salva); Regras; a troca inteira com o Atta virtual (levar
  vazio, preparar, falta material, linha parada com PIN, faixa no Despacho, pronto, trazer
  cheio, ciclos); ordem de frota; Indicadores e Programação; celular sem rolar de lado; sem
  erros de JavaScript.
- **`testes/teste_banco_040.js` (67)**: as colunas e as funções novas no banco, quem pode o
  quê, preparo, pronto, falta, adiar, linha parada, reposição urgente, viagem expressa,
  ordens de frota, regras e ciclos, exportar e importar a empresa.
- **`testes/teste_fluxos.js` (31)**: as missões geradas, os botões, as pendências, os postos ao
  publicar e o despachante (prioridades, motivo da posição, o urgente com o Atta prometido).
- **Firmware** (`simulador/sim07.cpp`, 210): encosto confirmado e sem alvo.
- **A bateria anterior passou**, adaptada ao modelo novo (0.38 e 0.39 sem os assistentes).
