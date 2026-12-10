# Eciton 0.28 — planta leve no 3D e DXF de projeto sem espaço vazio

Só o site muda. O banco **não muda** (nenhum `.sql` novo), o firmware continua o 0.25 e o
`config.js` não foi tocado.

## Para ligar a 0.28

1. **Site:** suba a pasta **sem o `config.js`** (o seu continua valendo). Na versão
   Mosquitto, troque a pasta `eciton-supervisao` inteira **menos o `config.js`**.
2. **Planta que já tem um DXF grande** (como o layout de teste): o jeito melhor é
   **importar o DXF de novo**. A área já vem escolhida, o desenho fica com o dobro de
   detalhe e os objetos gerados do desenho antigo saem sozinhos (se a planta só tinha eles).
   Depois, **Interpretar em 3D** de novo. Quem não quiser reimportar usa **Recortar área**
   no painel do desenho.

---

## 1. Por que o 3D travava, e o que mudou

Cada objeto da biblioteca (prateleira, máquina, pilar…) é feito de várias caixas, e cada
caixa era desenhada separada: um pedido à placa de vídeo por caixa, e outro para a sombra.
O layout de teste gerou ~2.000 objetos = **~16.000 pedidos por quadro**. A placa de vídeo
dava 2 a 3 quadros por segundo; era o “lag” do vídeo.

- **As peças paradas viram poucas malhas** (uma por material): objetos, fitas, pontos e
  piso. O mesmo layout agora pede **~40** por quadro, sombra incluída. A cena fica igual.
- **O clique continua achando o objeto** dentro da malha (o cartão mostra qual é).
- **Câmera parada e nenhum Atta na planta:** o 3D não redesenha. A placa de vídeo descansa
  e o resto da página fica mais leve.
- **Computador fraco:** se os quadros passarem de 45 ms por uns 3 segundos seguidos, o 3D
  tira a sombra e a resolução extra sozinho (modo leve).
- **Duplo clique no chão:** a câmera voa até ali e aproxima. Ajuda em planta grande.
- Câmera, névoa e zoom acompanham o tamanho da planta (uma planta de 300 m não some mais
  na névoa).

## 2. DXF de projeto: escolher a área da planta

Um DXF de projeto traz, além do layout, cortes, vistas, tabela, legenda, carimbo e detalhes
soltos a centenas de metros. O arquivo de teste tem 939 × 1.442 m, e o galpão ocupa
107 × 78 m. Antes, a planta inteira virava 939 × 1.442 m (0,3 px/m, quase tudo vazio).

- **No import**, o passo da escala mostra o **arquivo inteiro** com as áreas de desenho
  marcadas e, ao lado, **o que vai para a planta**. A área principal já vem escolhida.
  - Clique numa área para pôr ou tirar (ex.: o segundo prédio).
  - **Arraste** para marcar um retângulo à mão.
  - **Só a principal** / **Desenho inteiro** voltam às opções prontas.
  - A escolha só aparece quando sobra mesmo coisa solta longe (planta comum importa igual).
- **O recorte acontece antes de simplificar:** o limite de pontos vai todo para a planta.
  No arquivo de teste, a tolerância caiu de 8 para 4 cm (o dobro de detalhe).
- **Recortar área** (painel do desenho): o mesmo para um desenho já importado. A planta
  fica do tamanho da área, tudo vai para o canto (0, 0) e os objetos gerados do DXF fora
  da área saem. Pontos, fitas e objetos seus ficam onde estão (o aviso diz se algum ficou
  fora). Dá para desfazer.
- **Importar de novo** numa planta que só tem objetos gerados do DXF anterior: eles saem
  (eram daquele desenho) e a planta fica do tamanho do desenho novo.
- Até **6.000 objetos** por desenho (eram 3.000, cortados sem critério); passando disso,
  ficam os blocos e as formas maiores.

## 3. Interpretar em 3D mais esperto

No arquivo de teste, “pela forma” fazia ~1.000 pilares de válvula, mangueira, vaso e
operador. Agora:

- **Pilar pela forma só numa malha:** num grupo grande (6 ou mais), só vira pilar o que tem
  outro igual na mesma coluna **e** na mesma fila, a 3 m ou mais. Peças de bancada se
  alinham também, mas bem juntinhas, e ficam de fora. Círculos com menos de 25 cm, nunca.
- **Desenho de apoio é ignorado:** camadas de demarcação, legenda, cota, texto, tracejado,
  calçada, cadeira, DEFPOINTS, as camadas internas do AutoCAD Mechanical (AM_…) etc.
  A tabela mostra “desenho de apoio” e dá para mudar.
- **Operador** (bloco OPERADOR, operator, funcionário) vira **Pessoa** em escala.

Resultado no arquivo de teste: 1.148 objetos (583 prateleiras, 266 máquinas, 124 pilares,
66 pessoas, portas, portões e paredes), em vez de 1.969 com 995 pilares.

## 4. Testes

- `testes/teste_dxf.js`: ilhas, recorte no import e depois, pilar só na malha,
  operador e demarcação (48 verificações).
- `testes/teste_site_area.js arquivo.dxf`: no navegador, com um DXF de verdade: escolha da
  área, interpretação, chamadas de desenho do 3D, clique no objeto e Recortar área.
- `teste_site_importar.js`, `teste_site_ambiente.js` e `teste_site_3d.js` seguem passando
  (o `teste_site_3d.js` já falhava de vez em quando no clique do Atta em movimento,
  como na 0.27).
