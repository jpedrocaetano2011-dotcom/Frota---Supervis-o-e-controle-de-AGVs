# Eciton 0.32: escala guiada e "Voltar" em todo painel

Só o site muda (nenhum firmware, nenhuma tabela nova).

## Conferir a escala (antes: "Corrigir escala" e "Confirmar escala")

**Qual é a referência?** É você. O Eciton só sabe o que o arquivo diz (a unidade do
DXF, o tamanho da imagem); ele não tem como saber se o desenho está certo. A
referência é uma distância que você **sabe** no local: o comprimento de uma parede do
galpão, o vão entre dois pilares, a largura de um corredor. Quanto maior, menor o erro.

No painel da planta, bloco **Escala**:

- **Conferir com uma medida**: abre uma faixa em cima do mapa, em 3 passos:
  1. clique no começo da medida (o clique pega os cantos do desenho, como o Medir;
     Alt = sem ajuste);
  2. clique no fim;
  3. a faixa mostra quanto a medida dá no desenho; escreva quanto ela tem no local
     e **Conferir** (ou Enter).
  - Bateu (até 1 %): a escala fica confirmada, com a medida anotada.
  - Não bateu: a faixa mostra a diferença (ex.: "a planta está menor que o real,
    −4,8 %") e oferece **Corrigir para X m**: muda o tamanho de tudo no andar aberto
    (desenho, imagem, pontos, linhas, tags, objetos) e confirma. Ctrl+Z desfaz.
    "Medi errado, recomeçar" mede de novo.
- **Já conferi, só confirmar**: para quando você conferiu de outro jeito (o
  projetista garante a escala, você mediu a planta impressa). Pede uma nota.

A faixa tem **Voltar** (sai sem mudar nada; Esc também) e **▲ Levar para cima / ▼
Levar para baixo**, para quando ela está em cima do ponto que você quer clicar.
Enquanto mede, o botão "Mapa de calor" sai do canto do mapa (era clicado sem querer).
Antes, as instruções e o campo da medida ficavam só no painel da direita, muitas vezes
fora da tela: parecia que o clique não fazia nada. E o clique não pegava os cantos do
DXF; agora pega.

No passo da escala da importação do DXF, a caixa virou **"Eu sei que bate com o
real"**: marque só se você sabe; na dúvida, deixe desmarcada e confira depois. Nada
quebra até lá: o Eciton só avisa antes de publicar.

Depois de publicada, os Atta também conferem: a distância que eles andam entre duas
tags é comparada com a planta (bloco Escala › "Atta: …").

## "Ajustar a área ao desenho" (antes: "Área = desenho")

A planta tem um retângulo de trabalho (Largura × Altura, no topo do painel da planta):
é a área da grade e do "Ajustar" do mapa. O botão faz esse retângulo cobrir o desenho
inteiro do DXF (e, se parte do desenho ficou antes do canto 0,0, empurra o desenho
para dentro). **Não muda a escala** e não mexe em nada que você desenhou. Use quando o
desenho passa da grade ou quando sobra área vazia demais. "Ajustar a área à imagem" faz
o mesmo com a imagem de fundo.

## Voltar para a planta

Qualquer painel que não é o da planta (uma pendência, um objeto, um ponto, uma linha,
o Medir, a escala) tem **← Voltar para a planta** no topo, que fica grudado enquanto
você rola o painel; a pendência também tem o botão no fim, junto de "Próxima
pendência". **Esc** faz o mesmo. A Cobertura 3D continua ligada ao voltar.

No computador (tela de 1100 px ou mais), o mapa fica parado enquanto o painel da direita
rola: ao descer até "Próxima pendência", o mapa não some mais da tela.

## Testes

`testes/teste_site_032.js` (23 verificações): escala bate e confirma, não bate e
corrige (e Ctrl+Z), snap nos cantos do DXF, faixa visível e mudando de lado, Voltar e
Esc na escala, no Medir e na pendência.
