# Eciton 0.31 — o DXF de qualquer projetista: nomes, portas, paredes pintadas e o padrão de cada um

Só o site muda. O banco **não muda**, os firmwares **não mudam** (Atta 0.26.0 e Eciton I/O
0.20.0) e o `config.js` não foi tocado.

## Para ligar a 0.31

1. **Site:** suba a pasta **sem o `config.js`**. Na versão Mosquitto, troque a pasta
   `eciton-supervisao` inteira **menos o `config.js`**.
2. **Importe o DXF de novo** para aproveitar os textos, os arcos de porta e as hachuras:
   o desenho importado antes da 0.31 não guardou essas coisas. Use **Atualizar (nova
   revisão)**: pontos, fitas e objetos ficam.
3. **Mira (opcional):** publique de novo o `banco/mira/index.ts`.

---

## 1. Nomes pelo texto do desenho

O Eciton agora lê o **texto** do DXF (TEXT, MTEXT com formatação e atributos de bloco).

- **Interpretar em 3D:** objeto com um texto **dentro** dele ganha esse nome
  ("PRENSA 200T", "COMPRESSOR"). Se o tipo tinha vindo só da forma, o texto também dá o
  tipo (um bloco qualquer escrito "PRENSA" vira Prensa). Parede, pilar e porta não pegam
  nome de texto vizinho.
- **Pendências:** a pendência mostra "Escrito no desenho: ..." e já vem com o tipo
  sugerido pelo texto; o objeto criado leva o nome.
- No seu DXF: **283 objetos** ganharam o nome escrito no desenho, e 494 pendências vêm
  com o nome.

## 2. Portas pelo arco de abertura

**Achar paredes e portas** (antes "Achar paredes no desenho") também acha as portas: o
**arco de 60 a 120°** (raio de 40 cm a 1,6 m) com a **dobradiça na ponta de uma parede**. O
raio que segue a parede é o vão.

- A porta fica no **eixo da parede, no meio do vão**; **folha dupla** que se encontra vira
  uma porta só (acima de 2,6 m, portão).
- Na prévia, portas em azul. Elas viram objetos **Porta**: passagem, não obstáculo.
- O arco e a folha da porta passam a contar como cobertos.
- Porta que já veio de bloco (Interpretar) não é duplicada.
- No seu DXF: **11 portas** novas pelo arco, além das 65 portas e portões que já vinham de
  bloco. A maioria dos arcos do seu arquivo é de válvula e equipamento, não de porta.

## 3. Paredes pintadas e de uma linha só

- **Hachura fina (parede pintada):** hachura com largura média até 60 cm vira contorno
  numa camada **"Pintado · <camada>"**, e o "Achar paredes e portas" acha as paredes
  nela. Hachura de área (piso, zona) continua de fora.
- **Parede de uma linha só:** numa pendência, **Virar parede** com a espessura que você
  escolher (os traços retos de 1 m ou mais viram paredes). Se a camada inteira for de
  parede, **É parede** na lista de pendências por camada.

## 4. Padrão de camadas (o jeito de cada projetista)

Painel do DXF › **Padrão de camadas**.

- Depois de acertar um desenho (uso das camadas, o que é só desenho, as escolhas do
  Interpretar, a espessura das paredes), **Salvar padrão** com o nome de quem desenhou.
- No próximo DXF com as mesmas camadas (metade ou mais), o Eciton avisa: **"O padrão X
  combina com N de M camadas"** › **Aplicar**. Depois é só Interpretar e Achar paredes.
- **Exportar/Importar:** um arquivo `.json` para levar os padrões a outro computador.
- Os padrões ficam neste navegador.

## 5. Contorno exato

Pendência com forma de **L, T ou U** (contorno fechado que não é retângulo) vira **2 a 4
peças** que seguem o contorno, e não mais a caixa em volta. O botão mostra quantas
("Virar objeto (2 peças)"). Traço aberto continua virando um retângulo. No seu DXF, 94
pendências têm essa forma.

## 6. Diferenças com a fábrica

Com a **Cobertura 3D** ligada, o painel mostra onde os Atta **pararam por obstáculo nos
últimos 7 dias** (1 minuto ou mais) e a planta **não tem nada a menos de 2 m**: uma
máquina nova, um palete fixo, uma parede que a planta não conhece. No mapa, um marcador
vermelho.

- **Ir** leva a vista até lá; **Criar objeto** põe uma máquina de 1 × 1 m ali para você
  ajustar; **Não é fixo** (era gente, empilhadeira) tira da lista.
- Usa os mesmos dados da camada **Obstáculos** do mapa de calor (coletados pela aba que
  despacha). Em planta com andares, cada andar tem os seus (o mapa de calor também passou a
  separar por andar).

## Correções

- A camada **TRIDIMENSIONAL** (ou qualquer nome com "dim" no meio) não fica mais oculta na
  importação.
- A escolha **"abrir"** de bloco grande (0.30) agora fica guardada no perfil do cliente.
- O mapa de calor separa as células por andar.

## Testes

- **Bateria de DXF** (`teste_bateria_dxf.js`, **17/17**): quatro jeitos de desenhar a mesma
  fábrica (`testes/dxf-estilos.js`) e o seu DXF:

| DXF | Já é 3D sozinho | O que falta |
|---|---|---|
| Arquiteto organizado (A-WALL, blocos, texto) | 100% | nada |
| Explodido (Revit/ArchiCAD, tudo em linha) | 88% | 3 pendências, com nome e tipo do texto |
| Paredes pintadas (hachura) | 100% | nada |
| Esquemático (parede de uma linha) | 21%; 100% depois de um "Virar parede" | — |
| O seu (111 × 82 m) | 67% | 900 pendências (`_clayer`, `0`, válvulas, cilindros) |

- `teste_cobertura.js` **31/31**, `teste_site_031.js` **18/18** no navegador (nomes,
  portas, padrão salvo e sugerido, parede de uma linha, contorno em L, diferenças),
  `teste_site_area.js` com o seu DXF, e os testes de antes.

## Arquivos

| Arquivo | O que mudou |
|---|---|
| `site/importar-dxf.js` | Lê texto, arco de porta e hachura; correção do "dim" |
| `site/interpretar-planta.js` | Nome e tipo pelo texto |
| `site/cobertura.js` | Portas, contorno exato, parede de uma linha, diferenças com a fábrica |
| `site/editor-planta.js` | Prévia de portas, Virar parede, É parede, padrões, diferenças |
| `site/camadas.js` | Mapa de calor por andar |
| `site/planta.js` | Guarda textos, arcos, padrão aplicado, diferenças conferidas |
| `testes/dxf-estilos.js`, `teste_bateria_dxf.js`, `teste_site_031.js` | Novos |
