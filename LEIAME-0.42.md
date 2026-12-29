# Eciton 0.42

O foco desta versão é **o abastecimento por bandejas com a retirada das vazias** e uma
**fábrica de demonstração grande** para mostrar tudo funcionando:

- a reposição passa a ter **três camadas**: o que está **programado**, o que o posto **pede
  no tablet** e a **retirada periódica das vazias** (a rede de segurança);
- o **editor do carrinho** no Almoxarifado: a lista "Entregas, em ordem" e um toque para pôr
  cada bandeja no carrinho;
- o **urgente** vai como **expressa** no outro carrinho, sem interromper viagem nenhuma;
- a **Programação** mostra as retiradas e conta na capacidade;
- a **demonstração**: a Metalúrgica Orion (120 × 80 m, 24 postos, 6 Atta virtuais), com um
  roteiro que gera pedidos, urgentes e linha parada sozinho;
- **firmware do Atta 0.29.0**: na mesma linha, quem está na frente recebe a passagem antes.

## 0.42.1 (telas menores, mapa liso e o link de demonstração)

- **Telas menores (notebook):** revisão de todas as telas em 1004 × 590 (Chrome num monitor
  de 1024 × 768), 1280 × 680 e 1366 × 720. Corrigido:
  - Almoxarifado › **Na rua**: os nomes das paradas da viagem ficavam um em cima do outro.
    Agora cada nome cabe no espaço até a próxima parada (quebra em duas linhas) e, com a coluna
    estreita, o desenho do carrinho vai para baixo da rota. O "viagem · carrinho · vaga" não
    quebra mais no meio.
  - **Configurações** do Atta: o nome técnico do parâmetro (CORRECAO_ANGULAR_MAX…) passava por
    cima do valor. Com a coluna estreita, o nome fica em cima e o valor embaixo.
  - **Planta**: o botão "Demonstração do abastecimento (fábrica grande)" saía do painel.
  - **Tablet** (painel da demonstração): ao trocar de posto, a faixa verde "Atta chegou" do
    posto anterior não fica mais na tela.
  - **Demonstração**: o botão "Demonstração" ficou menor e ao lado da Mira, sem cobrir a tela.
  - A revisão fica em `testes/revisao_telas_pequenas.js` (roda a demonstração e passa por
    todas as telas nos três tamanhos).
- **Mapa liso no Despacho e na TV:** os Atta andam no mapa a cada quadro (umas 25 vezes por
  segundo), num desenho só deles por cima da planta. A planta, a rota e os postos continuam
  sendo redesenhados uma vez por segundo (a rota do pedido escolhido, a cada 0,3 s). O
  navegador gasta o mesmo que antes.
  - Na demonstração em 4× e 8×, o mapa adianta o Atta na velocidade escolhida (antes ele
    andava em 1× entre uma mensagem e outra e dava um tranco).
  - Corrigido também com Atta de verdade: ao ler a tag do destino, por um instante o Atta
    aparecia de volta no começo do trecho (pulava para trás e voltava).
- **Link de demonstração × conta da empresa no mesmo navegador:** as abas do mesmo navegador
  dividem a cópia local dos dados. Agora:
  - o link de demonstração aberto num navegador com a conta de uma empresa **não abre a
    demonstração** (nem conta o uso do link): mostra "Abra a demonstração em outra janela",
    com o link para copiar e "Continuar na conta da empresa";
  - com uma demonstração aberta em outra aba, a conta da empresa pede para fechar essa aba
    antes de entrar;
  - se uma demonstração já rodou neste navegador, a conta da empresa baixa os dados de novo
    da nuvem ao entrar.
- **Para atualizar:** só subir a pasta do site de novo (sem trocar o `config.js`). Banco,
  Mira e firmware não mudaram.

Versões: site **0.42.1**, firmware do Atta **0.29.0**, Eciton I/O **0.21.0** (não muda),
Mira **0.42.0**.

## O que fazer para atualizar

**Nuvem (Supabase):**

1. **Banco:** rode o `01_esquema.sql` inteiro de novo (SQL Editor › colar › Run). Ele atualiza
   sem apagar dados (seção "0.42: retirada periódica das vazias e o editor do carrinho"). No
   servidor da fábrica, o `atualizar.sh` faz isso.
2. **Mira:** publique a função `mira` de novo (o `index.ts` novo; ou
   `supabase functions deploy mira`). Sem isso, a Mira continua na 0.41 e não conhece a
   retirada das vazias nem o editor do carrinho.

**Site (Vercel):**

3. Rode o SQL **antes** de subir o site. Depois suba a pasta do site **sem trocar o seu
   `config.js`**. O navegador troca a versão sozinho (o cache passou para 0.42.0).

**Firmware do Atta:**

4. Grave o **firmware 0.29.0** (`AGV_FROTA.ino`) em cada Atta. O `segredos.h` continua o seu;
   ele não vai no pacote. Atta com 0.28 e 0.29 rodam juntos sem problema: o 0.28 só não ganha a
   regra nova (veja "Tráfego: quem está na frente vai primeiro").

**Para usar:**

5. **Regras › Modos de entrega:** confira "Retirar as vazias de cada posto a cada" (padrão
   **30 min**; 0 = desligada) e "Pedido do tablet: tempo prometido ao posto" (padrão
   **30 min**).
6. **Postos:** no cartão do fluxo de reposição de cada posto, "Retirar as vazias" já vem
   **ligado** com o padrão da fábrica. Mude por posto (10 a 120 min) ou desligue onde não
   faz sentido.

**Servidor da fábrica (cliente com servidor próprio):** o TI roda `sudo bash atualizar.sh` na
pasta do pacote novo `servidor-fabrica`. Ele faz a cópia do banco, aplica o `01` e troca o
site.

---

## Retirada periódica das vazias

O Atta passa em cada posto de reposição de tempo em tempo para **recolher as caixas vazias**.
Cada caixa é de um part number, então as vazias que chegam dizem ao supermercado o que montar.

- **Relógio por posto.** Cada encosto no posto (entrega, expressa ou retirada) zera o relógio.
  O posto entra na viagem quando já venceu ou **vence em até 10 min**.
- **Conta do pior caso.** No máximo 1 bandeja vazia por encosto e o carrinho leva 4 vazias.
  Lugares livres = **4 − encostos de entrega**. Os postos mais atrasados vão primeiro.
- **A retirada nunca espera.** Se nenhum carrinho fica pronto a tempo, sai um carrinho vazio
  só para recolher.
- **Onde liga e desliga:** por posto, no cartão do fluxo de reposição ("Retirar as vazias":
  Padrão da fábrica, 10 a 120 min ou Desligada). O padrão da fábrica fica em Regras ›
  Modos de entrega ("Retirar as vazias de cada posto a cada"). Desligada, o posto mostra a pendência "Sem retirada periódica: só recebe
  o que for pedido no tablet ou programado".
- **Calendário:** a retirada pausa nos intervalos e segue os turnos.
- **Ao voltar:** as vazias de cada posto viram um cartão **"Vazias"** na lista do supermercado
  (ou se juntam ao pedido aberto daquele posto). Se o Atta encostou e o posto não tinha vazia,
  "Nenhuma vazia veio" tira o cartão.

## A viagem é decidida no "Carrinho pronto"

Ao tocar em **Carrinho pronto**, o Eciton monta a viagem: primeiro **as entregas** (linha
parada e urgente na primeira parada), depois **as paradas só para recolher** (↺ em "Na rua").
O Atta faz a viagem inteira e só volta ao almoxarifado no fim.

## Editor do carrinho (Almoxarifado › Montar carrinho)

- À esquerda, **"Entregas, em ordem"**: um cartão por posto, na ordem **linha parada →
  urgente → prazo**. O prazo é: pedido do tablet = a hora do pedido + o prazo do pedido
  ("Pedido do tablet: tempo prometido ao posto", em Regras; padrão 30 min); programado = a hora de saída; vazias = a última retirada + o
  intervalo do posto. No empate, o pedido vai antes das vazias.
- **Tocar no cartão** põe a bandeja no carrinho e abre a bandeja:
  - o pedido do tablet vem preenchido;
  - nas vazias aparece a **grade de part numbers** do posto: um toque por caixa; "já nesta
    bandeja", "já reposto" (o que já foi em outra viagem) e "−" para tirar.
- **Ver ordem de carga** mostra onde vai cada bandeja (nível 1 frente, nível 1 trás…);
  "Voltar à montagem" volta à lista.
- **Durante a montagem:**
  - chegou pedido novo de um posto que já está no carrinho: "novo: PN. Adicionar?";
  - urgente de um posto que já está no carrinho: **Juntar** ou **Expressa**, com o tempo de
    cada um;
  - urgente com o carrinho cheio: **Expressa no outro carrinho**; sem outro carrinho,
    **Trocar** a bandeja de menor prioridade (ela volta para o alto da lista).
- "Encher pela lista", "Limpar", "Carrinho pronto" e "Tirar o carrinho da vaga" ficam
  embaixo. O que é montado fica salvo sozinho.

## Urgente

- O tablet avisa se o PN **já está a caminho** antes de pedir.
- No supermercado, o urgente aparece **no alto, com som**.
- Vai como **expressa no outro carrinho**. Sem carrinho livre, vai no carrinho que está sendo
  montado, que sai na hora.
- **Viagem em andamento nunca é interrompida.**
- A expressa também zera o relógio da retirada do posto. O limite de urgentes por turno
  continua valendo.

## Tablet do posto

- **"Chegando para você"**: o que está a caminho do posto.
- **"Retirada das vazias por volta das HH:MM"**.
- "As suas vazias chegaram ao almoxarifado" (sem botão de cancelar: não é pedido do posto).

## Programação

- Uma seção **Retiradas das vazias**, uma linha por posto com o intervalo; "Mudar" abre o
  posto.
- A capacidade conta as retiradas: "com ~X só de retirada/h no pior caso".

## Indicadores › Abastecimento

- "Pedidos dos postos" não conta mais os cartões das vazias; eles aparecem numa linha própria,
  "Montados pelas vazias (retirada periódica)".

## Demonstração: a Metalúrgica Orion

Uma fábrica inventada de **120 × 80 m** (nome de fantasia, sem logo de empresa real):

- **4 linhas, 24 postos:** Chicotes (A1–A6, reposição), Painéis (B1–B6, reposição; B4–B6 sem
  retirada, para mostrar a pendência), Estamparia (C1–C4 troca de carrinho; C5 e C6 retirada
  para a expedição) e Solda/Pintura/Embalagem (D1–D3 entre postos até a pintura; D4 retirada;
  D5–D6 reposição de embalagem);
- **supermercado de kits** com 3 vagas do carrinho de rota, **supermercado de carrinhos**,
  **expedição** e **6 berços**;
- **6 Atta virtuais** (Atta E-O) que rodam o firmware de verdade;
- **roteiro**: um pedido a cada ~1 min, um urgente perto dos 3 min e depois a cada 8–12 min,
  uma linha parada perto dos 7 min e depois a cada 15–25 min;
- **supermercado automático**: esvazia o carrinho que volta e monta o próximo sozinho (dá para
  desligar e montar à mão).

**Como abrir:**

- **No modo local:** Planta › "Demonstração do abastecimento (fábrica grande)". Ela troca a
  planta, os postos e a frota **deste navegador** (pergunta antes).
- **Pelo link de demonstração:** Usuários › Links de demonstração. Quem abre o link já cai na
  Orion. **Nada é gravado na nuvem.**

**O painel da demonstração** (canto da tela; "Recolher o painel" esconde, a aba reabre):

- **Abrir:** Almoxarifado, Despacho, Programação, Postos, Planta e **Mapa ao vivo (TV)** (o
  mapa com os Atta andando, a fila e o que está em andamento, em tela cheia; Esc sai);
- **Tablet do posto:** escolha o posto e "Abrir";
- **Acontecer agora:** Pedido, Urgente, Linha parada;
- liga e desliga o **roteiro** e o **supermercado automático**;
- **velocidade:** 1×, 4× (padrão) e 8×;
- o registro do que aconteceu; "Recomeçar" volta ao começo.

Os Atta virtuais só andam na aba que abriu a demonstração: use o tablet pelo painel, na mesma
aba.

## Tráfego: quem está na frente vai primeiro (firmware 0.29.0)

Antes, quando dois Atta estavam na mesma linha pedindo a mesma passagem, o de trás podia
ganhar a vez (por exemplo, por ter menos caminho pela frente). Ele pegava a passagem, mas não
conseguia passar pelo da frente, e os dois ficavam parados, um esperando o outro. Na fábrica
grande isso aparecia em poucos minutos.

Agora cada Atta conta em que trecho está pedindo e quanto já andou nele. **No mesmo trecho,
quem está na frente recebe a passagem antes.** Em trechos diferentes, as regras de sempre
(prioridade, espera longa, quem sai do ramal cede, menos caminho). O motivo aparece no
Despacho: "ZR05: o AGV X1 esta na frente".

O Atta virtual já roda o firmware novo.

## Banco (01_esquema.sql, seção 0.42)

- `reposicoes.vazias_em` (quando as vazias chegaram) e a origem **"vazias"**.
- `viagens.recolher` (postos só para recolher, até 8), `viagens.retirada` (viagem só de
  retirada) e `viagens.encostos` (a hora de cada encosto).
- Tabela `retiradas_postos` (última retirada de cada posto); só leitura para quem vê.
- Funções novas: `retirada_min`, `posto_em_viagem`, `montar_retirada`,
  `reposicao_montagem`, `reposicao_sem_vazias`, `juntar_reposicao`. `montar_viagem` ganhou o
  parâmetro `p_recolher`. `avancar_viagem` grava os encostos e, no fim, cria (ou junta) o
  cartão das vazias de cada posto.

## Testes

- Novos: `teste_banco_042` 44, `teste_site_042` 42.
- `teste_trafego_regras` 17 (4 novas: o trecho publicado, empate no mesmo ponto, o da frente
  vai primeiro, outro trecho volta à regra de sempre); `simulador/testar.sh` 210.
- `teste_nuvem` 67: o link de demonstração abre a Orion com os 6 Atta virtuais.
- Também passaram de novo: todos os `teste_banco*` (teste_banco 62, 038 21, 039 54, 040 67,
  041 54…), todos os `teste_site*` (teste_site 53, 039 37, 040 42, 041 35, despacho 29,
  manutencao 47, programacao 32, 3d 34…), `teste_trafego` 11, `teste_mira` 62, `teste_fluxos`
  39, `teste_nuvem_037/041/licenca/planta`, `teste_site_cliente` 26, `teste_site_mira` 29,
  `teste_despacho_servidor` 14, `teste_mira_central` 22 e `teste_servidor_fabrica` 19.
