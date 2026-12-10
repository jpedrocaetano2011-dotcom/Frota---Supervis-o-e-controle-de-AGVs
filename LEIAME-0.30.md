# Eciton 0.30 — cobertura 3D do desenho: ver o que falta e fechar o gêmeo digital

Só o site muda. O banco **não muda**, os firmwares **não mudam** (Atta 0.26.0 e Eciton I/O
0.20.0, os da 0.29) e o `config.js` não foi tocado.

## Para ligar a 0.30

1. **Site:** suba a pasta **sem o `config.js`**. Na versão Mosquitto, troque a pasta
   `eciton-supervisao` inteira **menos o `config.js`**.
2. **Mira (opcional):** o manual dela ganhou a cobertura 3D. Publique de novo o
   `banco/mira/index.ts` se quiser que ela explique.

---

## O problema

O Interpretar em 3D transforma blocos e formas do DXF em objetos. Mas no 2D o objeto fica
desenhado em cima das linhas que deram origem a ele, e não dava para saber o que já era 3D
e o que ainda faltava desenhar. No seu DXF, só **35% do traço** tinha objeto em cima.

## 1. Cobertura 3D (painel do DXF › **Cobertura 3D**)

- **No mapa:** o que já é 3D fica **preenchido de verde**, o desenho fica mais apagado e o
  **traço que ainda não tem objeto sai em laranja**. Chegando perto, cada pendência ganha um
  **tracejado**; clique na borda dele para abrir.
- **No painel:** a barra e os números: quanto já é 3D, quanto é só desenho (marcação, texto,
  cota) e quanto falta, em quantas pendências.
- **A meta:** não sobrar nada laranja. Aí a planta está fiel ao desenho.

## 2. Pendências

O traço que sobra é juntado por camada em **manchas** (o que está a menos de 40 cm é da
mesma mancha). Cada uma tem tamanho, giro e um tipo sugerido (pelo nome do bloco ou da
camada, senão pela forma).

- **Virar objeto:** escolha o tipo; tamanho, posição e giro vêm do desenho. Depois dá para
  ajustar como qualquer objeto.
- **Converter as N iguais:** mesma camada e mesmo tamanho (±10%) viram de uma vez.
- **É só desenho:** aquela mancha sai da lista (fica guardada na planta e vale também para
  a próxima revisão do DXF).
- **Camada inteira é só desenho:** para marcação de piso, mobília, tubulação, viga...
- **Pendências por camada** (painel do DXF): a lista das camadas com mais coisa faltando,
  com **Todas viram [tipo]** e **Só desenho** para a camada inteira.
- **Próxima pendência** abre a maior que sobrou e leva a vista até ela.
- Camadas com nome de marcação, legenda, cota, texto, tracejado, calçada, piso... já
  contam como **só desenho pelo nome**. Se alguma tiver coisa de verdade, "Não: tem objeto"
  traz as pendências dela de volta.
- Traço menor que 80 cm (ruído) não vira pendência.

## 3. Paredes pela geometria (**Achar paredes no desenho**)

Seu DXF não tem camada de parede: as paredes estão na camada 0, junto com o resto. Agora o
Eciton acha parede pelo jeito que ela é desenhada: **duas linhas retas paralelas, na mesma
camada, de 8 a 40 cm uma da outra**.

- Mostra uma **prévia** (em branco no mapa) com quantas paredes e quantos metros; dá para
  mudar a espessura e o comprimento mínimo antes de gerar.
- Não conta linha dupla de **camadas de marcação** (faixa de piso) nem dentro de objetos
  que já existem (rack, esteira).
- Os **cantos ficam fechados**; ponta solta (vão de porta) não cresce.
- Viram objetos **Parede** de verdade: obstáculo para a fita e paredes no 3D. Interpretar
  de novo **não apaga** essas paredes; achar de novo troca as de antes.

## 4. Interpretar em 3D: o que mudou

- **Blocos grandes (6 m ou mais) podem ser abertos.** O seu "Estoque" (camada MEZANINO,
  30 × 10 m) era ignorado inteiro, e os racks de dentro nunca viravam objeto. Agora ele vem
  como **"abrir: o que tem dentro"**: o que está dentro do bloco é interpretado, e o
  contorno dele fica como pendência (você decide se é área, mezanino ou só desenho).
- **AM_0 e "Visible (ISO)"** (contorno do AutoCAD Mechanical e projeção de sólidos 3D)
  deixaram de ser tratados como desenho de apoio. AM_5, AM_7 e "Hidden" continuam apoio.
- "TRIDIMENSIONAL" não é mais confundido com cota.

## No seu DXF (111 × 82 m)

| | Antes | 0.30 |
|---|---|---|
| Objetos do Interpretar | 1.220 | 1.439 (racks do Estoque e equipamentos de AM_0/Visible) |
| Paredes | 37 | 41 + **587 pela geometria (2,1 km)** |
| Traço que já é 3D | 35% | **67%** |
| Conferido (3D + só desenho) | — | 73% |
| Pendências | — | 865 (180 delas em 33 formatos que se repetem) |

As camadas com mais pendência são `_clayer`, `0`, `AM_0`, `MONT_VALVULAS`,
`MONTAGEM_VALVULAS` e `MANGUEIRAS`: com "Todas viram" e "Só desenho" por camada dá para
fechar a maior parte em poucos cliques. Os 333 sólidos 3D soltos do arquivo continuam de
fora (formato fechado do AutoCAD); o contorno deles aparece em "Visible (ISO)".

## 5. Testes

- `teste_cobertura.js` **29/29**: paredes (contorno + interna, 20 cm, cantos fechados,
  ponta solta, demarcação não é parede), bloco grande aberto sem duplicar, pendências
  (giro, tamanho, iguais, só desenho, camada inteira, o que a planta guarda).
- `teste_site_cobertura.js` **20/20** no navegador: importa, interpreta, liga a
  cobertura, acha e gera as paredes, clica numa pendência, vira objeto, converte as iguais,
  camada só desenho, 100% conferido, Ctrl+Z.
- `teste_site_area.js` **16/16** com o seu DXF: cobertura em ~0,2 s, paredes em ~0,2 s,
  38% → 67%, 3D com 2.026 objetos em 42 chamadas de desenho.
- Os testes de antes continuam passando.

## Arquivos

| Arquivo | O que mudou |
|---|---|
| `site/cobertura.js` | Novo: paredes pela geometria, cobertura e pendências |
| `site/editor-planta.js` | Painel Cobertura 3D, pendências, prévia de paredes |
| `site/mapa-svg.js` | Traço laranja, objetos preenchidos, `focar` |
| `site/importar-dxf.js` | Guarda o que está dentro dos blocos grandes |
| `site/interpretar-planta.js` | "Abrir" bloco grande; AM_0 e Visible |
| `site/planta.js` | Guarda as escolhas (camadas, pendências conferidas, paredes achadas) |
| `testes/teste_cobertura.js`, `teste_site_cobertura.js`, `dxf-galpao-030.js` | Novos |
