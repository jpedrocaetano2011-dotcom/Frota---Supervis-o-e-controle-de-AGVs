# Eciton 0.27 + firmware AGV_FROTA 0.25

Alarme que diz a causa e a porta, monitor de I/O, os quatro módulos de carga com os
mesmos comandos, a escala da planta conferida, o ambiente da planta e o DXF virando 3D.
O banco **não muda** (nenhum `.sql` novo) e o `config.js` não foi tocado.

## Para ligar a 0.27

1. **Firmware 0.25 em todos os Atta.** O `.ino` agora é um só (online e Mosquitto). O que é
   de cada instalação e as senhas vão no **`segredos.h`**, ao lado do `.ino` (copie o
   `segredos.exemplo.h`; em Usuários › MQTT o site já monta o `segredos.h` de cada Atta).
   **Não** use “Erase All Flash”.
2. **Site:** suba a pasta **sem o `config.js`** (o seu continua valendo). Na versão
   Mosquitto, troque a pasta `eciton-supervisao` inteira **menos o `config.js`**.
3. Na primeira vez que publicar a planta, o Eciton pede para **confirmar a escala**
   (veja o item 4). A planta de exemplo já vem confirmada.
4. (Opcional) Publique de novo a função da **Mira** (`banco/mira/index.ts`): só o manual
   mudou, para ela saber explicar o que entrou na 0.27.

---

## 1. Alarme com causa, lugar e porta

O Atta passa a mandar **`status/alarme`** com o motivo e **onde ligar o multímetro**:

| Alarme | O que aparece | Porta |
|---|---|---|
| Emergência | “Emergência acionada no Atta” · solte e aperte REARME | MCP GPA2 (canal 1) e GPA4 (canal 2) |
| Canais da emergência discordam | fio solto ou contato colado | MCP GPA2 × GPA4 |
| STOP / falta START / falta REARME | o botão que falta | MCP GPA4 / GPA0 / GPA1 |
| Sensor de distância sem leitura | qual dos dois | VL53 1 ou 2 · TCA9548A 0x70 canal 0/1 |
| Obstáculo | a quantos mm e em qual sensor | VL53 1 ou 2 |
| Painel sem resposta | MCP23017 parou | I2C 0x20 (SDA 21, SCL 22) |
| Erro de missão | a mensagem do Atta | QTR (linha perdida), RFID (tag não lida), motores (tempo do trecho), M5 (módulo) |
| Seletora em MANUAL no meio da missão | | MCP GPA3 |
| Falha do módulo de carga | ex.: “fim de curso ALTO não acionou” | GPIO35 / GPIO36 / M5 |

- Na **central de Alarmes**, o título traz o Atta e **o lugar com o nome da planta**
  (“V2: Tag 0A00…D2 não lida (em Prensa 2)”), e o texto traz **porta: …** e **→ o que fazer**.
  Botão **Ver no I/O** abre o monitor já na linha certa.
- Os relés por botão de emergência ainda não existem: o alarme já sai ligado à porta do
  controlador; quando houver um contato por botão, basta uma linha a mais no mapa.

## 2. Monitor de I/O (Diagnóstico › Entradas e saídas)

Como o monitor de um CLP: **cada porta com o LED, o valor (0/1), o pino, o nome, o que o
“1” quer dizer e onde está o fio**. Entradas, saídas e sinais do Atta (STEP pulsando de cada
motor, RFID lendo, QTR vendo a fita, VL53 lendo, barreira livre). Ao vivo (~6 vezes por
segundo quando muda), com **Congelar** e filtros. A linha da porta do alarme fica vermelha.
Os nomes das entradas do módulo mudam com o módulo (fim de curso ALTO, sensor de peça…).
O mapa das portas vem do próprio firmware (`status/io/mapa`).

## 3. Garra/fuso ao contrário: INVERTER_M5

- **Configurações › Módulo de carga › Inverter M5**: o motor do módulo ao contrário **por
  software** (o fio fica como está).
- **Controle manual › Módulo de carga › Testar sentido do M5**: anda ~1 s para o lado de
  carregar e volta; o Eciton pergunta se foi para o lado certo e, se não foi, liga o
  INVERTER_M5 na hora.
- **Conferência automática** (com fins de curso): mandou subir e o fim de curso BAIXO acionou
  (ou o contrário)? O Atta para na hora e o alarme diz “M5 invertido? … Ative INVERTER_M5”.

## 4. Escala obrigatória e conferível

Todos os tempos (rotas, estudo, fila, bateria) saem dos metros da planta.

- **DXF:** antes de entrar na planta, um passo mostra a **unidade** e o **tamanho total em
  metros** (“120 m × 80 m”), com aviso se parecer grande ou pequeno demais. Troque a unidade
  ali e marque “confere com o real”.
- **Barra de escala** no editor com a nota **“escala confirmada por Fulano em 05/12/2026”**
  (ou “não confirmada”, em âmbar). No painel da planta, o bloco **Escala** diz quem, quando e
  como (DXF conferido, distância medida no local, à mão).
- **Publicar** sem escala confirmada pergunta antes: confirmar agora (com o que você mediu)
  ou publicar assim mesmo.
- **Os Atta conferem:** a cada trecho de tag a tag o Atta manda a distância medida pelas
  rodas (`status/medicao`). O Eciton faz a conta (medido = k · planta + antecipação da
  leitura) e diz se a planta está **X % maior/menor que o real**. Aparece no bloco Escala e
  segura a publicação se discordar.
- **Corrigir escala** agora escala também o DXF (antes ficava para trás) e já confirma.

## 5. Ambiente da planta

- **⛶ Ambiente**: o editor em **tela cheia na mesma aba**, com a paleta de ferramentas à
  esquerda, as propriedades à direita (**recolhíveis**), **réguas** em metros, **minimapa**
  (clique para ir) e a **barra de status**: zoom, grade, snap, escala, comprimento da linha,
  erros e avisos.
- **Abrir em nova aba**: o ambiente numa aba só para ele. As duas abas ficam **em sincronia**
  e só **uma edita por vez**: a outra mostra “a planta está sendo editada em outra aba” e
  acompanha ao vivo; **Editar aqui** passa a edição. (Vale para abas do mesmo navegador.)
- **Medir (M)**: dois cliques, distância, Δx, Δy e ângulo; **Conferir** com a medida do local
  confirma a escala ou corrige a planta inteira.
- **Snap de objeto (F3)**: pega os pontos da planta e os **cantos do DXF**; **G** liga a grade;
  **Alt** desliga o ajuste; **F** mostra tudo.
- **Comprimento digitado**: com a Linha começada, digite `2,5` e **Enter** (direção do mouse,
  a cada 15°; Shift+Enter = livre).
- **Construir no ambiente, configurar na tela normal**: no ambiente o painel esconde
  dispositivos, I/O, horários e modelos 3D.
- **DXF grande**: acima de 25 mil pontos o fundo é desenhado num canvas (rápido) e o limite
  subiu de **40 para 80 mil pontos**. Mais que isso pede tirar o desenho de dentro da planta
  (o espaço do navegador é o limite que sobra).

## 6. A planta 2D vira 3D (Interpretar em 3D)

- O DXF agora guarda os **blocos** (com nome, tamanho, posição e giro) e os **retângulos e
  círculos soltos**.
- **Interpretar em 3D** (no painel do desenho, ou no aviso logo depois de importar): uma
  tabela por grupo — cada bloco pelo nome, cada camada pela forma — com a quantidade, o
  tamanho típico e o tipo sugerido, e a **prévia em 3D** ao lado.
- A sugestão vem, nesta ordem, do **perfil do cliente** (o que ele já escolheu antes), do
  **nome** do bloco/camada (pilar, cnc, rack, esteira, bancada…) e da **forma** (círculo
  pequeno = pilar, comprido e fino = parede, ~1 m de fundo e comprido = prateleira…).
- **Gerar objetos** cria os objetos do layout: aparecem no 3D e os sólidos **viram obstáculo
  para a fita** (a validação acusa fita atravessando máquina). Rodar de novo troca os gerados
  antes; Ctrl+Z desfaz.
- **Perfil do cliente**: as escolhas ficam guardadas (no navegador e dentro da planta) e o
  próximo DXF do mesmo cliente já vem classificado.

## 7. Módulos de carga E, G, R e T

Os quatro com **os mesmos comandos** (`comando/modulo`: CARREGAR, DESCARREGAR, PARAR,
MANUAL+, MANUAL−, LIBERAR, TESTE_M5) e os mesmos passos de missão (Pegar/Entregar carga).
Qual módulo: **Configurações › Módulo de carga › Módulo** (ou o do modelo; os modelos de
fábrica já mandam o deles).

| Módulo | Carregar / Descarregar | Sensores (E1 = GPIO35, E2 = GPIO36) |
|---|---|---|
| **E** elevação (fuso) | sobe / desce | com fins de curso: para no ALTO (E1) e no BAIXO (E2), que viram a referência; confere o sentido do motor |
| **G** garra | fecha / abre | sensor de peça (E1): fechou sem peça ou abriu com peça = falha |
| **R** rolos | gira para dentro / para fora | carga no módulo (E1); sem sensor, gira ROLOS_TEMPO_S. **Handshake opcional** com a esteira (MOD_HANDSHAKE): espera o LIBERAR |
| **T** reboque | liga / solta a trava (relé S1 = MCP GPA6) | engatado (E1); sem sensor, espera TRAVA_TEMPO_S. A emergência **não** solta a trava |

- **Controle manual › Módulo de carga**: o card muda com o módulo (Subir/Descer,
  Fechar/Abrir, Para dentro/Para fora, Travar/Soltar), mostra os sensores com a porta, a
  falha com **Reconhecer** e **Ver no I/O**, e os botões Carregar / Descarregar / Parar /
  Liberar esteira / Testar sentido do M5 (só no MANUAL, sem missão andando). Avisa se o Atta
  está com um módulo e o modelo cadastrado é outro.
- **Ligação:** 35 e 36 são só de entrada e **sem pull-up interno**: resistor de 10 k para
  3V3 e o contato (ou sensor NPN) para o GND. Sensor PNP/3,3 V: **Sensores ativos em HIGH**.
- **Handshake da esteira (R):** ficou pronto do lado do Atta e do Eciton (alarme “esperando a
  esteira liberar” com o botão **Liberar esteira**). Falta decidir com o cliente se a esteira
  manda o LIBERAR por um Eciton I/O dela; desligado, os rolos são autônomos.
- Tempo máximo de cada operação: **MOD_TEMPO_MAX_S** (falha com a porta no alarme).

## 8. Um código só para online e Mosquitto

- `site/` é a fonte única. A diferença da versão Mosquitto (instalador, `config.js` da
  bancada, Docker) fica em `pacotes/mosquitto/`.
- **`pacotes/gerar-pacotes.ps1`** (Windows) ou **`gerar-pacotes.sh`** gera
  `dist/Eciton-online.zip` e `dist/mosquitto-e4m.zip`, confere que nenhuma chave secreta
  foi parar no site e que o `config.js` do pacote online está vazio.
- O `nuvem.js` é o mesmo nas duas: com `mqttLocal` no `config.js`, o site usa o broker local
  (e troca `localhost` pelo endereço que o navegador usou, para os tablets acharem o broker).

## 9. Correção: rota com mais de 10 trechos

O firmware aceita **10 trechos por etapa** desde a 0.24.4 (era 16), mas o site ainda montava
até 16: o Atta recusava a missão (“rota com 12 trechos (max 10)”). O site agora divide as
rotas longas em etapas de até 10. (O protótipo aceita 12 etapas por missão; uma missão que
passe disso o Atta recusa com o motivo no histórico.)

## Conferido

- Simulador do firmware: **195/195** (12 novos: alarme com porta, I/O, INVERTER_M5, E com fins
  de curso, T, R com handshake, escala tag a tag).
- Testes do site no navegador com o firmware de verdade (WebAssembly), incluindo os novos
  `teste_site_modulo.js` (alarme, I/O, módulo T, teste do M5) e `teste_site_ambiente.js`
  (ambiente, Medir, comprimento digitado, duas abas, interpretar em 3D), e `teste_dxf.js`
  (blocos e formas, sugestões, obstáculo, perfil).
- Os 27 testes do site no navegador passam, menos dois do relatório do estudo
  (`teste_site_estudos`: a seção “Atta × pessoa” e o rascunho da proposta), que já falhavam
  igual na 0.26 que você mandou — não mexi neles. Os testes que precisam do Supabase local
  (`teste_nuvem`, `teste_site_mira`, `teste_banco_*`) não rodam aqui.
- **Não conferido aqui:** compilar para o ESP32 de verdade (a Arduino IDE não roda neste
  ambiente). O código novo usa só o que o firmware já usava; compile e me mande o erro, se
  aparecer algum.
