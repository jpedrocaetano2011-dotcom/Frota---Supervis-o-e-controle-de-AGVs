# Eciton 0.26 — supervisão da frota

A 0.25 (visual novo) com as ferramentas de supervisão que combinamos. Nada saiu;
o `config.js` não foi tocado.

## Para ligar a 0.26

1. **Supabase › SQL Editor:** rode o **`01_esquema.sql`** inteiro de novo. Ele cria
   as tabelas novas (ações, alarmes, integrações), põe as colunas de carga nos pedidos
   e atualiza as funções. Nada é apagado.
2. Se usa os **alertas por e-mail**: rode o **`03_alertas.sql`** de novo (a faxina
   diária passa a apagar também ações e alarmes com mais de 1 ano).
3. Se o **MES/ERP vai receber avisos** (webhook): rode o **`04_integracoes.sql`**
   (precisa do pg_cron e do pg_net ligados, os mesmos dos alertas por e-mail).
4. Suba a pasta do site **sem o `config.js`** (o seu continua valendo).

Sem o passo 1 o site abre, mas o que é novo e depende do banco não grava.

---

## 1. Quem fez o quê — no Histórico

- **Operação › Histórico da frota**: uma linha do tempo só, da frota inteira:
  o que as **pessoas** fizeram (com o nome), os **alarmes** (com quem reconheceu e em
  quanto tempo), os **pedidos** (quem pediu, com que Atta saiu, quando foi entregue)
  e os **eventos dos Atta**. Filtros: Pessoas, Alarmes, Pedidos, Eventos dos Atta,
  Eciton (automático); por Atta; busca; período Turno, 12 h, 24 h, 7 dias; CSV.
- **Faixa no rodapé de todas as telas**: a última ação de alguém
  (“14:32 · Ana Souza tirou o V2 da manutenção”) ou o último alarme. Clicando, abre o
  Histórico da frota. À esquerda, “2 alarmes sem reconhecer” (vermelho) abre a central.
  No tablet do posto a faixa não aparece.
- O **Histórico de cada Atta** continua igual, com o botão **Frota toda ›**.
- O nome vem do **login** (o banco grava quem chamou), não do navegador: ninguém
  registra em nome de outro. O que o Eciton faz sozinho (mandou carregar, desviou,
  fechou um trecho) aparece como **“Eciton”**, separado das pessoas.
- Fica **1 ano** no banco. Sem nuvem (bancada), fica no navegador.

## 2. Central de alarmes — Operação › Alarmes

| Severidade | Abre quando | Som |
|---|---|---|
| **Crítico** | emergência; alarme de incêndio (Eciton I/O) | a cada 3 s até alguém reconhecer |
| **Alto** | falha ou erro na missão; sem sinal no meio da missão (15 s); bateria crítica ou quente | a cada 8 s até reconhecer |
| **Médio** | aguardando rearme; obstáculo há mais de 30 s; bateria que não carrega; pedido esperando mais de 10 min | uma vez |
| **Baixo** | bateria para trocar (saúde) | não toca |

- Abre e **fecha sozinho** quando a condição some (Atta em manutenção não gera alarme).
- **Reconhecer** = “estou vendo”: para o som e grava **quem e quando** (com nota, se
  quiser), para todas as telas. Reconhecem: administrador, operador, líder e manutenção.
- Mostra **tempo até reconhecer** e **até resolver** (médias de 12 h) e os resolvidos
  com a duração. Menu com o número (vermelho = crítico/alto sem reconhecer).
- **Som**: Silenciar 5 min, Som ligado/desligado e Testar som. É de cada computador, e o
  navegador só toca depois do primeiro clique na página (regra dos navegadores).
- Quem grava no banco é a tela que despacha (a mesma que grava o histórico). Uma tela
  que não vê os Atta mostra o que está no banco.
- “Esta tela sem conexão com os Atta (broker)” aparece só na própria tela.
- Os alertas por **e-mail** continuam como antes.

## 3. Sem internet

- **Faixa fixa no topo** (supervisório e tablets): “Sem internet desde 14:32”.
- No **tablet**: o pedido fica **guardado no tablet** e sai sozinho quando a internet
  volta, com uma chave (o banco não duplica, mesmo que a primeira tentativa tenha
  chegado). O botão mostra “Guardado neste tablet”. O “na mesma viagem” vai junto.
  Urgente com PIN precisa de internet (o PIN é conferido na nuvem e não fica no
  tablet). Guardado há mais de 1 h é descartado, com aviso.
- Na **versão servidor (Mosquitto)**, o supervisório continua vendo e comandando os
  Atta pela rede local; só espera o que depende da nuvem (pedidos novos, histórico, login).

## 4. Carga e “Onde está?”

- Pedido com **carga** e **referência** (OP, lote): no Despacho (dois campos novos), no
  botão do posto (**Postos › O que leva**) e pelo MES.
- Aparece no pedido do Despacho, no **cartão do Atta** (“Leva: Kit 45 · OP-4471”), no
  tablet, no histórico e no relatório.
- **Despacho › Onde está?**: busca pela carga, referência ou número do pedido; diz em que
  Atta está, onde, e quanto falta — ou quando foi entregue, onde e por quem (7 dias).

## 5. Integração com MES/ERP — Fábrica › Integrações

Só o administrador, só na nuvem, e só no **pacote Fábrica** (como está na tabela de
pacotes: `api_mes`). Em outro pacote a tela explica e a API recusa; para ligar num
piloto, o fornecedor muda o pacote da empresa (`definir_plano`).
- **Criar integração** → a **chave** aparece uma vez (guarde no MES). Ligar/desligar,
  gerar chave nova (a antiga para na hora), apagar.
- O MES **pede, consulta, lista e cancela** pedidos pela API do Supabase, com a chave no
  cabeçalho `X-Eciton-Chave`. Mesmo número do MES = mesmo pedido (pode repetir a chamada).
  O pedido aparece no Despacho como **MES** e no histórico como “MES · nome”.
- **Avisos (webhook)**: a cada mudança de estado, o Eciton faz um POST no endereço do
  MES, assinado (HMAC-SHA256), com novas tentativas. Precisa do `04_integracoes.sql`.
- Para o TI do cliente: **`INTEGRACAO-MES.md`** (a mesma explicação está na tela).

## 6. Relatório de turno — Indicadores

- Períodos novos **Turno** e **Turno anterior** (do calendário em Turnos e berços; sem
  calendário, as últimas 8 h).
- Aba nova **Alarmes e ações**: alarmes por tipo, quem agiu, lista de alarmes (quem
  reconheceu, em quanto tempo, quanto durou) e quem fez o quê.
- **Relatório do turno (PDF)**: o relatório do piloto com o turno no título e a seção
  de alarmes e ações. **CSV**: resumo, por Atta, paradas, alarmes, ações e pedidos
  (com carga e referência) — abre no Excel.

## 7. Mira

- O **manual da Mira** ganhou as telas novas (Alarmes, Histórico da frota, Integrações),
  a faixa do rodapé, o sem internet, a carga e o relatório de turno, e três problemas
  comuns (alarme tocando, sem internet, MES que não consegue pedir).
- O que a Mira vê da tela agora inclui os **alarmes abertos** (quem reconheceu),
  os resolvidos nas últimas 12 h, as **últimas ações** (quem fez o quê), a **carga e o
  "onde está"** de cada pedido, os pedidos guardados sem internet e se a tela está sem
  internet. A **Mira Pro** recebe também os alarmes e as ações das últimas 24 h do banco.
- **"A Mira notou"**: alarme crítico ou alto aberto há 3 min sem ninguém reconhecer.
- Sugestões novas nas telas Alarmes, Histórico da frota e Integrações.
- **Para publicar:** a função `mira` do Supabase precisa ser publicada de novo
  (`banco/mira/index.ts`, já montado: cole no painel em Edge Functions › mira, ou use
  `supabase functions deploy mira`). A chave da Claude continua só nos segredos do Supabase.

---

## 0.26.1 — correções (nov/2026)

- **Obstáculo à frente**: o Atta com algo dentro da barreira aparece como **OBSTÁCULO À FRENTE**
  em qualquer modo. Antes, no automático sem missão, aparecia PRONTO (mas o START MISSÃO não
  valia).
- **Dicas da missão parada**: depois de uma emergência, a tela diz o que falta (soltar o botão,
  REARME, START, START MISSÃO) conforme o estado do Atta. Evento novo **Rearme recusado**.
- **Atta virtual** recompilado com o firmware 0.24.7 (o mesmo REARME do Atta de verdade). O
  arquivo do virtual não leva mais a senha do broker do firmware.
- **Celular**: o painel do Mapa de calor abre como uma folha embaixo da tela (antes saía da tela, por
  cima do mapa); no mapa pequeno, estações, Atta, rótulos e manchas encolhem junto com a planta;
  o botão "Mapa de calor" ligado não fica mais em branco. As janelas flutuantes dentro das telas
  (como o PIN do tablet) voltaram a ficar presas à tela do aparelho.
- **Firmware 0.24.7**: REARME vale assim que a emergência é solta (LED pisca); calibração do
  QTR-8A descartada no QTR-8RC; autoteste do QTR-8RC.

## Arquivos

Novos: `supervisao.js`, `supervisao.css`. Mudaram: `index.html`, `script.js`,
`configuracoes.js`, `despacho.js`, `postos.js`, `indicadores.js`, `mira.js`.
Mira (Edge Function): `manual.md`, `servidor.ts` e o `index.ts` montado.
Banco: `01_esquema.sql` (seção 0.26 no fim; `criar_pedido` com carga e a chave do
tablet), `03_alertas.sql` (faxina), `04_integracoes.sql` (novo).

## Testado

- **Banco** (Supabase local, instalado do zero com o `01_esquema.sql` novo): os 13
  conjuntos passam — os 11 de antes e os dois novos: supervisão (50 verificações:
  o que cada papel pode, outra empresa não vê nada, a chave do MES fica só em resumo, só no pacote Fábrica,
  mesmo número do MES = mesmo pedido, limite de chamadas) e avisos ao MES (10:
  assinatura HMAC conferida, nova tentativa depois de erro, desligada não manda).
- **Site**: os 21 testes de antes, mais a supervisão no modo local (34 verificações,
  com Atta virtuais — a emergência de verdade abre e fecha o alarme) e no modo nuvem
  (25: duas pessoas logadas, a faixa de uma mostra o que a outra fez, tablet sem
  internet guarda e manda depois, MES pedindo pela API).
- **Versão servidor**: o Mosquitto 2.0.18 de verdade com a configuração do instalador
  (13 verificações: sem senha não entra, ACL por empresa, o de leitura não comanda, o
  site gerado acha o broker pelo endereço da página); o `servidor.ps1` rodando no
  PowerShell 7 (serve o site, esconde scripts e senhas, bloqueia `../`); todos os
  `.ps1` sem erro de sintaxe. Os passos que só existem no Windows (serviço, firewall,
  tarefa agendada) não deu para rodar aqui: na primeira instalação, acompanhe a tela.
- **Mira**: os testes dela passam (núcleo 40, banco 41, site 29).
- **Firmware** AGV_FROTA 0.24.5-local compila (70% da flash).
