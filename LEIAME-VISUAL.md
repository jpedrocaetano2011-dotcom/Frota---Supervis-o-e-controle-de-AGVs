# Eciton 0.25 — visual novo (o protótipo aprovado, no app de verdade)

Esta versão é a 0.24 com o layout do protótipo aprovado aplicado nas telas reais.
**Nenhuma função nem informação saiu**: mudou a aparência e o layout, e entraram
algumas coisas novas (abaixo). O `config.js` não foi tocado.

## Para ligar a 0.25

1. Suba a pasta do site **sem o `config.js`** (o seu continua valendo).
2. No Supabase, rode de novo o **`01_esquema.sql`** inteiro no SQL Editor (cria a
   tabela do ambiente do cliente; o resto não muda). Sem isso o site funciona, só
   não salva o "Personalizar" na nuvem.
3. Firmware, Mira e despacho-servidor não mudam.

## O que mudou, tela por tela

- **Casca (todas as telas):** marca com a sigla da empresa e "empresa · planta";
  cabeçalho fixo no topo com a trilha, a contagem de Atta online e o **AO VIVO**;
  menu com a barra do item ativo; cards, botões e KPIs no padrão do protótipo.
- **Frota:** card com o **retrato do Atta** (render 3D do E ou do T; foto própria do
  modelo, se tiver), estado em pílula, barra da missão, sinal em barras e uma linha
  nova de **bateria**. Todas as linhas de antes continuam (posição, luzes, sinal,
  turno, berço, manutenção).
- **Visão geral:** o Atta no palco dentro do card de estado (com o nome no título),
  cantos de mira no mapa (sem animação), etapas da missão com os marcadores novos.
- **Indicadores:** KPIs grandes em mono e os dois gráficos lado a lado.
- **Baterias:** cada Atta virou uma **célula** (bateria desenhada na vertical, com as
  marcas de crítico, limite e alvo); online primeiro. Linha do tempo, fila,
  oportunidade, ponta, regras e alertas continuam iguais.
- **Despacho:** pedido compacto (etiquetas pequenas, dados em mono, ações numa linha).
- **Modelos:** showroom — o Atta no palco ao lado da ficha, miniaturas no catálogo e o
  botão **Abrir em 3D** (Atta E e Atta T).
- **Manutenção:** no topo, o **Atta explodido** no palco e **Uso e desgaste** do Atta
  escolhido, só com dados gravados no Atta (revisão das rodas, saúde da bateria,
  rodado, horas, missões, emergências, última manutenção). **Abrir em 3D** abre o
  explodido interativo (peça por peça, com a montagem passo a passo).
- **Sensores:** card novo **Campos de visão**: vista de cima ao vivo com os sensores
  que o Atta tem de verdade — os dois VL53L1X (o cone do tamanho da leitura), a linha
  da barreira, o QTR-8RC com a posição da linha e o RFID com a última tag.
- **Controle manual:** igual (só a casca nova), como combinado.

## A marca

No topo do menu: o **logo da E4M** (como na 0.24), embaixo a marca do produto
**eciton** — em minúsculas, discreta, com o "o" desenhado como um circuito e um
ponto na cor de destaque passando por ele (um Atta na rota). É vetor (curvas da
IBM Plex Sans), então fica nítida em qualquer tela e acompanha o tema e a cor.
Embaixo, a empresa · planta. Se o cliente puser uma sigla ou um logo no
"Personalizar", aparece um selinho pequeno ao lado do nome da empresa.

## Ambiente do cliente ("Personalizar", no rodapé do menu ou clicando na marca)

Nome da empresa, nome da planta, sigla ou logo, tema padrão e cor de destaque.
Com nuvem vale para **todos da empresa** (só o administrador muda); sem nuvem, vale
no navegador. A cor de destaque é só entre tons frios: verde, âmbar, vermelho e roxo
ficam para os estados dos Atta, para um alarme nunca se confundir com a marca.

## O 3D

`img/modelos/3d/atta-e.html` e `atta-t.html` são os seus visualizadores, com um
script de 10 linhas no fim que abre no modo pedido (`#explodido`, `#passos`). Eles
carregam o three.js da internet (cdnjs/jsdelivr) só quando alguém abre o 3D.

## Arquivos

Mudaram: `index.html`, `script.js`, `modelos.js`, `bateria-tela.js`, `manutencao.js`,
`indicadores.js`. Novos: `eciton-visual.css`, `eciton-visual.js`, `img/modelos/*.webp`,
`img/modelos/3d/`. Banco: `01_esquema.sql` (seção 0.25 no fim).
