# Eciton 0.37: a planta da fábrica, por dentro, ferramentas e visual

Tudo o que ficou combinado depois da 0.36, menos WhatsApp e idiomas (ficam para depois).

---

## 1. Planta

- **Áreas de trabalho com nome.** O tipo novo é **Área de trabalho**, um posto com nome no
  chão (Prensa 1, Extrusão 2). O nome aparece grande no mapa e no 3D, para ler de longe.
  - **"Achar as áreas pelas demarcações"** fica no painel da demarcação e no bloco das
    paredes. Ele acha os retângulos fechados pelas faixas pintadas e aceita a entrada
    aberta do posto (até 3,5 m).
  - O nome vem do texto do DXF que estiver dentro da área. Sem texto, vira "Área N" para
    você dar o nome.
  - Ponto ou estação sem nome dentro de uma área aparece como **"Prensa 1 (E04)"** no
    despacho, no tablet e nos relatórios.
  - Área de trabalho **não é obstáculo**.
- **Pendências parecidas.** As manchas do DXF com a mesma forma (ex.: 12 bancadas
  iguais) vêm agrupadas. "Todas viram" muda o grupo inteiro de uma vez; "Ver" passa por
  uma a uma; "Só desenho" ignora o grupo.
- **Escala pelos Atta.** Quando as medidas que os Atta fizeram andando mostram a planta
  fora de escala, aparece **"Corrigir pela medida dos Atta (× k)"**. Ele estica ou encolhe
  tudo de uma vez, com desfazer.
- **Folga lateral.** É o espaço livre de cada lado do Atta, 20 cm por padrão (muda no
  painel da planta).
  - A validação avisa onde a fita passa perto demais de parede, máquina ou bancada.
  - A conta usa a largura do maior modelo da frota, carregado.
  - **"Ver o próximo"** mostra cada lugar apertado.
  - Estação e berço não contam: ali o Atta encosta de propósito.
- **Planta em PDF (A3 ou A4).** Sai o andar aberto com o carimbo (empresa, planta,
  revisão, data, versão, escala), a barra de escala e a lista das áreas.

## 2. Por dentro

- **O desenho do DXF saiu da planta.** A geometria vai para o Storage (bucket novo
  `desenhos`, compactado), e a planta no banco guarda só a referência.
  - A planta de 2,1 MB de agora fica do tamanho dela sem o desenho; o desenho vai
    compactado (gzip) para o Storage.
  - Os outros aparelhos baixam o desenho uma vez e guardam.
  - Plantas antigas continuam abrindo. Na próxima gravação, o desenho delas vai para o
    Storage sozinho.
- **Missões e frota sincronizam sozinhas** entre aparelhos abertos, como a planta já
  fazia: na hora, em até 45 s, e ao voltar da tela apagada. Quem está editando uma missão
  recebe um aviso e não perde o que digitou.
- **O teste do desvio** não travava: era lento e era cortado de fora. Agora roda em ~5
  min e tem limite próprio.
- **Arquivos grandes divididos.**
  - `script.js` virou 4 arquivos: `script`, `script-frota`, `script-painel` e
    `script-controle`.
  - `style.css` virou 4: `style`, `style-operacao`, `style-estudos` e `style-e4m`.
- **Sem internet no servidor da fábrica.** Fontes, Three.js (3D), Draco, MQTT e a
  biblioteca do Supabase vêm da pasta `site/vendor/`. Lá estão as versões e as licenças,
  no `LEIAME.txt`.
  - Nenhum CDN no Eciton da fábrica.
  - A única exceção é a planilha da E4M (Estudos), que nunca vai para cliente.

## 3. Ferramentas

- **Replay do turno** (Operação › Replay do turno).
  - Mostra o que a frota fez, de novo no mapa: última hora, turno atual, turno anterior
    ou dia e horário.
  - Tem play (×10 a ×600), uma linha do tempo para arrastar e a lista de alarmes, falhas
    e pedidos. Clicar num item pula para 5 s antes dele.
  - O caminho é gravado pela aba que despacha, a partir desta versão: tabela nova
    `trajetos_frota`, que guarda 30 dias.
- **Modo TV** (Operação › Modo TV, ou o endereço com **#tv** no fim).
  - Sem menu e só leitura, com letras grandes.
  - Mostra o mapa ao vivo, um cartão por Atta, a fila, as entregas do dia, o tempo do
    pedido à entrega, os Atta em missão e os alarmes abertos.
  - Sai com Esc.
- **Instalar como aplicativo (PWA).** No Chrome ou Edge aparece "Instalar Eciton", que
  abre em janela própria, com ícone.
  - Só funciona em **https** (a nuvem) ou localhost.
  - No servidor da fábrica por http://IP, o site funciona igual, só sem o "Instalar".
- **Relatórios.**
  - Os Indicadores ganharam **"Mês passado"** e **"Datas…"**, e o PDF diz "Relatório do
    turno / do mês / do período".
  - **Ficha do Atta (PDF)** no Diagnóstico: identificação, uso, revisões, manutenções e o
    último diagnóstico.
- **Cópia dos dados** (Usuários, embaixo; administrador).
  - **"Baixar cópia"** gera um .json com planta (o desenho vai dentro), Atta, missões,
    postos, programação, calendário, sinalização, bateria, tráfego e alarmes. O histórico
    de 90 dias é opcional.
  - **"Restaurar"** escolhe as partes. A planta entra como rascunho.
  - Serve para levar a configuração da nuvem para o servidor da fábrica e de volta.

## 4. Visual

- **Rótulos pelo zoom.**
  - De longe, só o escolhido, os com erro e os destinos; no meio, o código; de perto, o
    nome inteiro.
  - Um rótulo não cobre outro: ele tenta o outro lado, em cima e embaixo.
- **Tour do primeiro acesso.** São 6 passos curtos, e dá para pular. **"Rever o tour"**
  fica no rodapé do menu.
- **Planta no celular.**
  - As ferramentas ficam numa faixa que rola.
  - **Dois dedos** aproximam e arrastam o mapa.
  - Os alvos de toque são maiores.
  - O painel virou uma **folha que sobe de baixo**; a alça alterna metade, inteira e
    recolhida.
  - Escolher algo sobe a folha e deixa o escolhido à vista.
- **Telas padronizadas.** O estado vazio é o mesmo em todas as telas (caixa tracejada, o
  que fazer e um botão). Na tela de toque, o botão tem no mínimo 40 px e o item do menu
  44 px.

---

## O que você precisa fazer (nesta ordem)

**Na nuvem da E4M (Supabase › SQL Editor):**

1. Rode `banco/01_esquema.sql` inteiro. Ele cria:
   - o bucket `desenhos`, com as regras por empresa;
   - a tabela `trajetos_frota`;
   - as funções `exportar_empresa` e `importar_empresa`.

   O `registrar_frota` passa a gravar o caminho. Nada é apagado.
2. Rode `banco/03_alertas.sql` de novo: a limpeza diária também tira os trajetos com
   mais de 30 dias. Se você não usa os alertas por e-mail, pule.
3. Rode `banco/06_e4m.sql` e `banco/05_licencas.sql` de novo, como na 0.36. Nada mudou
   neles nesta versão, mas a ordem 01 → 06 → 05 garante tudo no lugar.

**Funções (Supabase › Edge Functions):**

4. **mira:** publique `banco/mira/index.ts` de novo. O manual ganhou as telas e as funções
   da 0.37.
5. **licenca:** não mudou.

**Site:**

6. Suba a pasta do site (`Eciton-online`) **sem o `config.js`**, como sempre. Ela tem
   agora a pasta `vendor/`, o `manifest.webmanifest` e o `sw.js`: suba tudo.
7. Depois de subir, abra o Eciton uma vez como administrador e salve a planta (qualquer
   ajuste). O desenho do DXF vai para o Storage e a planta fica leve para todos.

**Servidor da fábrica (cliente com servidor próprio):**

8. O TI roda `sudo bash atualizar.sh` na pasta do pacote novo `servidor-fabrica`. Ele faz
   a cópia do banco, aplica o `01`, o `03` e o `04` e troca o site.

**Mosquitto (versão sem nuvem):** troque a pasta `eciton-supervisao` pela nova.

## Testes

- `testes/teste_site_037.js` (45) confere:
  - as áreas pelo DXF dos postos, com o nome "MONTAGEM VALVULAS" vindo do texto, e o nome
    do ponto pela área;
  - a folga lateral, a planta em PDF, os rótulos pelo zoom (nenhum cobre outro) e a
    ficha do Atta;
  - os períodos dos Indicadores;
  - o replay (posição no meio do trecho, pular para a falha, play), o modo TV, o tour,
    o manifesto e o service worker;
  - o estado vazio padronizado;
  - nenhum pedido para fora do servidor (tudo de `vendor/`);
  - o editor num celular (folha, pinça, alvo de toque e faixa das ferramentas).
- `testes/teste_nuvem_037.js` (19) confere:
  - o desenho no Storage, com só a referência no banco, voltando inteiro no outro
    aparelho;
  - missões e frota sincronizando entre dois aparelhos;
  - a exportação e a importação, que devolve uma missão apagada;
  - o arquivo baixado com o desenho dentro;
  - o caminho gravado e o replay lendo da nuvem.
- O teste achou e corrigiu um problema real: o envio do desenho ia como multipart e o
  Storage recusava o tipo. Agora vai o arquivo cru, com o tipo certo.
- O teste do desvio (17) roda em ~5 min.
- **A bateria inteira passou de novo:**
  - os 28 testes do site, mais o do cliente e o da Mira;
  - os 14 unitários;
  - os 13 do banco;
  - nuvem, planta na nuvem e licença;
  - a Mira pela central;
  - o servidor da fábrica (`ONPREM=1`).
- O `teste_site_ambiente` pegou um problema da divisão do `script.js`: às vezes uma
  troca de tela chegava antes do último dos 4 arquivos carregar. Agora a troca espera
  ele.
- Dois testes tinham checagens velhas e foram acertados: a versão "0.36.0" fixa no
  `teste_nuvem_licenca` (agora lê do `versao.js`) e a captura de um cartão que redesenha
  ao vivo no `teste_site_andares`.
