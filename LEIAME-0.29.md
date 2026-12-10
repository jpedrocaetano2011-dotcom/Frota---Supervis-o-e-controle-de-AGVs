# Eciton 0.29 — revisão do desenho, andares em abas e elevador

O banco **não muda** (nenhum `.sql` novo) e o `config.js` não foi tocado. Para o elevador
entram dois firmwares novos: **Atta 0.26.0** (`AGV_FROTA.ino`) e **Eciton I/O 0.20.0**
(`ECITON_IO.ino`). Quem não usa elevador pode ficar com os firmwares de antes.

## Para ligar a 0.29

1. **Site:** suba a pasta **sem o `config.js`** (o seu continua valendo). Na versão
   Mosquitto, troque a pasta `eciton-supervisao` inteira **menos o `config.js`**.
2. **Só se for usar elevador:** grave o **firmware 0.26.0** nos Atta que vão andar entre
   andares e o **Eciton I/O 0.20.0** no módulo que comanda o elevador. O `segredos.h` de
   cada um continua o mesmo. Um Atta com firmware antigo recebe a mensagem “a rota passa
   pelo elevador… atualize para o 0.26” e a missão não sai; um I/O antigo aparece com aviso
   em Dispositivos.
3. **Mira (opcional):** o manual dela ganhou os andares, o elevador e a revisão do desenho.
   Para ela saber, publique de novo o `banco/mira/index.ts` (o mesmo jeito da 0.27).

---

## 1. O layout mudou no CAD: atualizar o desenho sem perder nada

Painel do desenho (DXF) › **Atualizar (nova revisão)** e escolha o arquivo novo.

- **O Eciton acha sozinho onde a revisão encaixa.** Compara as linhas compridas dos dois
  desenhos; funciona mesmo se o projetista mudou a origem do arquivo ou acrescentou coisas
  fora do galpão. No DXF de teste (170 MB) o encaixe deu 100%.
- Mostra um resumo antes: **quantos trechos entraram, quantos saíram e quantos ficaram
  iguais**. Cancelar não muda nada.
- **Não muda:** pontos, fitas, tags, estações, zonas, os objetos que você desenhou, a
  posição do desenho na planta (alinhamento, rotação e escala) e a escolha de cada camada
  (Paredes, Só fundo, Oculta), pelo nome.
- **Objetos gerados do DXF** (Interpretar em 3D): os que continuam no mesmo lugar ficam,
  com as suas correções. Dá para **gerar os novos** e **tirar os que sumiram**.
- Se o desenho foi recortado na importação, a revisão usa a mesma área. Se a obra cresceu,
  marque “**A obra cresceu: escolher a área de novo**”.
- **No mapa:** verde = entrou, vermelho tracejado = saiu. Confira as fitas perto das
  mudanças (a validação já acusa fita atravessando parede nova). “Ocultar diferenças”
  limpa o mapa. Tudo pode ser desfeito (Ctrl+Z) até publicar.
- Se a revisão não encaixar (outro arquivo, outra escala, desenho girado), o Eciton
  pergunta se quer importar como desenho novo; depois use **Alinhar por 2 pontos**.

## 2. Andares e áreas em abas

A planta pode ter vários **ambientes**: Térreo, Mezanino, 1º andar, Prédio 2… Cada um tem
**o seu desenho (DXF ou imagem), os seus pontos, tags, objetos e galpão 3D**.

- **Planta › painel da planta › Ambientes:** “**+ Andar**” (fica em cima, com a cota em
  metros) ou “**+ Área**” (fica ao lado, com X e Y). Nome, tipo, cota e posição se mudam
  ali. Remover um ambiente avisa quantos pontos e objetos saem junto (dá para desfazer).
- **Abas em cima do mapa** (editor, Visão geral, AGV virtual): cada aba mostra só aquele
  ambiente; o número é quantos Atta estão nele. Na Visão geral, o mapa **vai junto com o
  Atta escolhido** quando ele troca de andar.
- **Já tenho o térreo e quero acrescentar o mezanino:** “+ Andar”, abra a aba dele e
  importe o DXF do mezanino ali. O térreo não muda.
- **3D:** os andares ficam empilhados na cota de cada um. Olhando um andar, os de cima
  somem para não tapar; o de baixo continua aparecendo.
- **Regras:** uma fita não passa de um ambiente para outro (a validação acusa). Entre
  andares, o caminho é o **elevador**. Duas áreas no mesmo nível ligadas por corredor:
  desenhe tudo no mesmo ambiente.
- Planta de um ambiente só (todas as de hoje) funciona igual a antes, sem abas.

## 3. Elevador

### O que precisa no elevador

A empresa do elevador fornece uma **interface para robô/AGV** (ou “chamada externa”):
**um contato seco por andar** que chama a cabine para aquele andar (e, com o Atta dentro,
manda para lá) e **um sinal de “porta aberta”**. O Eciton I/O liga nisso:

| Eciton I/O | Liga em |
|---|---|
| Relé 1, 2, 3… (um por andar) | Contato “chamar/mandar a cabine ao andar N” (pulso de 0,6 s) |
| Uma entrada | “Porta aberta” (contato fechado = porta aberta) |

Um I/O comanda **até 2 elevadores** e cada elevador **até 4 paradas**, dentro dos 4 relés e
4 entradas do módulo (ex.: um elevador de 3 andares usa 3 relés e 1 entrada).

### No editor

1. Crie o módulo (painel da planta › **+ Módulo Eciton I/O**).
2. Ferramenta **Elevador (Y)**: clique dentro da cabine, **um ponto em cada andar** (a
   segunda parada já entra no mesmo elevador). Ligue cada parada ao corredor com uma
   **Linha**. As paradas não precisam de tag.
3. No painel da parada: **para onde o Atta olha ao entrar** (porta), o **Eciton I/O**, o
   **relé** daquele andar, a **entrada “porta aberta”**, a **espera** da cabine e a
   **viagem por andar**. A validação pede o que faltar.

### Como funciona

- A rota escolhe o elevador sozinha quando o destino está em outro andar (ex.: Recepção →
  Quarto 101). A missão no Atta vira: andar até a cabine › **ELEVADOR** › sair no destino.
- Cada parada é uma **zona de tráfego** que o I/O segura: o Atta **só entra com a cabine
  ali e a porta aberta**. Dentro, ele pede o andar de destino; o I/O manda a cabine e só
  libera a saída com a **porta aberta lá**. A cabine é de **um Atta por vez**.
- Dentro da cabine ele não gira para entrar; para sair pela mesma porta, gira no meio.
- O Atta espera a cabine por um tempo com folga (4× espera + viagem, no mínimo 60 s) e, se ela não chegar, dá
  erro na missão (“Elevador não levou a cabine para L11”). O I/O tenta de novo sozinho
  quando a cabine não vem (FALHA no cartão).
- **Alarme de incêndio:** o I/O não chama mais a cabine; os Atta esperam fora.
- Atta T com comboio não usa elevador (a rota procura outro caminho ou dá erro).
- **Dispositivos** mostra cada elevador: livre, chamando, porta aberta, andando ou falha;
  em que andar está a cabine, com qual Atta e quantas viagens.

### Ver funcionando sem hardware

Planta › **Exemplo com andares (hotel)** › Publicar. Em **Dispositivos**, ligue
**Simular (I/O virtual)** no IO1. No **AGV virtual**, crie um Atta, ponha na Recepção
(REC, Térreo) e mande a **M201** (Recepção → Quarto 101 → Recepção). O elevador virtual
fecha a porta, viaja e abre; o Atta sobe com a cabine no 3D, a aba do 1º andar acende e o
mapa vai junto.

## 4. Testes

- Firmware do Atta no PC: **199/199** (elevador: pede a zona, espera, chega, tempo
  esgotado, etapa sem zona recusada).
- Eciton I/O no PC: **70/70** (chamar, porta aberta, viagem, dono da cabine, falha e nova
  tentativa, alarme).
- Planta: `teste_ambientes.js` **24/24** (vistas por andar, rota pelo elevador, etapas,
  zonas, configuração do I/O, erros de validação); `teste_dxf.js` **54/54** (encaixe da
  revisão com origem diferente, o que entrou e o que saiu).
- No navegador, com os firmwares de verdade em WebAssembly:
  `teste_site_andares.js` **16/16** (o hotel de ponta a ponta: abas, I/O virtual,
  elevador virtual, Atta subindo e descendo, 3D, Dispositivos) e
  `teste_site_revisao.js` **17/17** (revisão do DXF no editor, “+ Andar”, paradas do
  elevador com a ferramenta).
- Os testes de antes continuam passando (planta, I/O, tráfego, despacho, 3D, DXF, área).

## 5. Arquivos

| Arquivo | O que mudou |
|---|---|
| `site/planta.js` | Ambientes, elevadores, rota pelo elevador, etapa ELEVADOR, zonas e configuração do I/O |
| `site/editor-planta.js` | Atualizar desenho, abas e “+ Andar/+ Área”, ferramenta Elevador, painel da parada |
| `site/importar-dxf.js` | `registrar` (encaixe da revisão) e `diferencas` |
| `site/mapa-svg.js`, `planta-3d.js` | Abas, um ambiente por vez no 2D, andares empilhados e a cabine no 3D |
| `site/io-virtual.js`, `agv-virtual.js` | Elevador virtual; Atta virtual em um andar por vez |
| `site/dispositivos.js` | Elevadores no cartão do módulo |
| `AGV_FROTA/AGV_FROTA.ino` | 0.26.0: etapa ELEVADOR |
| `ECITON_IO/ECITON_IO.ino` | 0.20.0: comando do elevador |
| `testes/teste_ambientes.js`, `teste_site_andares.js`, `teste_site_revisao.js` | Novos |
