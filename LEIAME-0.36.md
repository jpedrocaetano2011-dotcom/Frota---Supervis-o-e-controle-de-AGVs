# Eciton 0.36: planos Silver, Gold e Platinum, o servidor da fábrica e a Mira pela central

Três blocos:

1. **Os planos são Silver, Gold e Platinum** em tudo: licença, Tabela da E4M, estudos,
   propostas e site de vendas.
2. **O banco separou o que é só da E4M.** O novo `06_e4m.sql` tem estudos de prospects,
   Tabela da E4M e propostas, que nunca vão para o servidor de um cliente.
3. **Servidor da fábrica:** o pacote novo `servidor-fabrica` põe o Supabase oficial, o
   Eciton, o Mosquitto e o agente de licença num Linux dentro da fábrica. A **Mira**
   funciona lá pela central da E4M; a chave da Anthropic não sai da E4M.

---

## 1. Planos

| | Silver | Gold | Platinum |
|---|---|---|---|
| Despacho, fila, turnos, tráfego, planta 2D/3D, manutenção, histórico, simulação, indicadores | ✓ | ✓ | ✓ |
| Pedidos programados, relatório em PDF, alertas por e-mail, planta do DXF e GLB | — | ✓ | ✓ |
| Despachante 24 h no servidor, integração MES/ERP | — | — | ✓ |
| Mira | — | ✓ | ✓ |
| Mira Pro | — | à parte | ✓ |
| Atta / usuários / histórico | 5 / 10 / 30 dias | 20 / 40 / 180 dias | 200 / 300 / 2 anos |

- **Quem já estava num plano:** Base e Pro foram para o **Gold** (mantêm a Mira); Fábrica
  foi para o **Platinum**. Isso vale para as empresas e para os contratos.
- **Empresa nova** começa no **Gold**. Prospect convertido entra no plano escolhido no
  estudo.
- **Um preço só.** Estudos › **Tabela da E4M** edita os três planos do banco: nome, o que
  inclui, fixo por mês, por Atta, a Mira e a **Mira Pro à parte** (no Gold).
  - O mesmo preço vale no estudo, na proposta, na receita do painel **Clientes e
    licenças** e no site de vendas.
  - Na nuvem não dá mais para criar ou tirar plano ali: os três são os da licença.
  - Mudar a Mira de um plano na tabela muda o que o plano libera.
- **Site de vendas:** cada plano tem **"Mostrar o preço no site de vendas"**. Sem a marca,
  o site mostra "Preço sob consulta".
  - Os preços de exemplo que a tabela já tinha foram copiados para os planos uma vez, mas
    **não** aparecem no site até você marcar.
- **Cliente na nuvem:** salvar o contrato no painel aplica o plano (e a Mira Pro à parte)
  na empresa.
- A planilha `comercial/Eciton_pacotes_precos_limites.xlsx` também usa Silver, Gold e
  Platinum.

## 2. O banco: o que é só da E4M

- `06_e4m.sql` (novo) tem os estudos de prospects, os links do cliente, o diário de
  viagens, a Tabela da E4M e as propostas. Até a 0.35 isso ficava no `01_esquema.sql`.
- **Na nuvem da E4M:** rode `01_esquema.sql`, depois `06_e4m.sql` e depois
  `05_licencas.sql`. Os dados que já existem ficam: as tabelas não são recriadas.
- **No servidor do cliente:** só `01`, `03` e `04`. O `05` e o `06` nunca vão (o pacote
  confere).

## 3. Servidor da fábrica

O pacote `servidor-fabrica.zip` traz o passo a passo no `LEIAME.md` dele. Em resumo:

- Ubuntu 22.04/24.04, 8 GB de RAM, IP fixo. Na pasta do pacote, `sudo bash instalar.sh`.
- O instalador faz tudo:
  - o Supabase oficial, com a versão fixada;
  - o Eciton na porta 80, com o Supabase no mesmo endereço;
  - o Mosquitto com senha e ACL;
  - o banco, a empresa e o primeiro administrador;
  - a Mira, o agente de licença e a cópia diária do banco.
- O painel do Supabase e o Postgres ficam só no próprio servidor. Da rede, só o site
  (80) e o broker (1883 e 9001).
- Sem servidor de e-mail na fábrica:
  - a conta nova vale na hora (só entra quem o administrador liberou);
  - "Esqueci a senha" explica que é com o TI, que usa `senha.sh`.
- **Aberto por http:// na rede da fábrica** (sem "contexto seguro"), o navegador não dá
  o WebCrypto. A conferência da licença agora tem o SHA-512 em JavaScript e funciona
  igual. O envio de modelo 3D também deixou de depender disso.
- `atualizar.sh` faz uma versão nova com cópia do banco antes. `backup.sh` roda todo dia.

## 4. A Mira no servidor da fábrica

- Lá não há chave da Anthropic. A função `mira` do servidor monta a pergunta como sempre
  (manual, tela, papel, limites por pessoa no banco local) e pede a resposta à **central
  da E4M** (função `licenca`, ação `mira`) com a chave da instalação.
- A central confere:
  - se a instalação está ativa;
  - se a licença não está vencida;
  - se a Mira ou a Mira Pro está no contrato;
  - o **limite do mês** da instalação (o da empresa no plano).
- A central aceita só os modelos da Mira e limita o tamanho da resposta.
- No painel **Clientes e licenças**, cada servidor mostra **"Mira no mês"**: as perguntas
  que passaram pela central. A tabela `lic_mira_uso` guarda também os tokens, para ver o
  custo por cliente.
- Sem internet, a Mira avisa que precisa dela; o resto segue.

---

## O que você precisa fazer (nesta ordem)

**Na nuvem da E4M (Supabase › SQL Editor):**

1. Rode `banco/01_esquema.sql` inteiro. Ele troca os planos e passa Base/Pro → Gold e
   Fábrica → Platinum.
2. Rode `banco/06_e4m.sql` (novo; só na nuvem da E4M).
3. Rode `banco/05_licencas.sql` de novo (a Mira pela central, o preço só quando
   liberado, o plano do contrato na empresa).

**Funções (Supabase › Edge Functions):**

4. **mira:** publique `banco/mira/index.ts` de novo. O manual e o modo "pela central"
   mudaram; na nuvem continua usando a `ANTHROPIC_API_KEY`.
5. **licenca:** publique `banco/licenca/index.ts` de novo (ganhou a ação `mira`), com o
   "Verify JWT" desligado como antes. Ela usa a mesma `ANTHROPIC_API_KEY` dos Secrets,
   que já existe por causa da Mira.

**Site:**

6. Suba a pasta do site (`Eciton-online`) **sem o `config.js`**, como sempre.
7. Site de vendas: suba o `E4M-site-v5.1.zip` (página Planos com Silver, Gold e
   Platinum).

**Na Tabela da E4M (Estudos › Tabela da E4M):**

8. Confira os preços de Silver, Gold e Platinum e o valor da Mira Pro à parte do Gold.
   Marque "Mostrar o preço no site de vendas" só quando quiser o preço público. Salve.

**Cliente com servidor próprio:** no painel, **+ Nova instalação** no contrato dele.
Passe ao TI o ID, a chave da instalação e a chave pública; ele roda o
`servidor-fabrica/instalar.sh`.

## Testes

- `testes/teste_servidor_fabrica.js` (19), com o banco subido como no cliente
  (`ONPREM=1`). Confere:
  - que não há nada da E4M no banco;
  - a empresa, o administrador e o broker, feitos como o instalador faz;
  - o `config.js` do pacote e o "Esqueci a senha" do TI;
  - o navegador **sem crypto.subtle**: a licença confere em JavaScript, e o crachá mexido
    é recusado.
- `testes/teste_mira_central.js` (22) confere:
  - a Mira pela central: plano, Mira Pro, licença vencida, limite do mês, chave errada,
    modelo fora da lista, instalação desligada e sem internet;
  - a Tabela da E4M gravando nos planos, e o site só com o preço liberado.
- `testes/teste_sha512.js` (3), e `teste_banco_mira.js` (43) com os planos novos.
- `teste_nuvem_licenca.js` (34) agora confere também a Tabela da E4M no navegador.
- **Toda a bateria antiga passou de novo:** os testes do site, os unitários, os da nuvem
  e os do banco.
- Três testes tinham checagens velhas (desde a 0.24.6 o "Atta × pessoa" virou o anexo "O
  tempo de cada entrega", e o relatório tem 6 partes). Elas foram acertadas:
  `teste_site_estudos` (41), `teste_estudo_negocio` (70) e `teste_site_cliente` (26).
- Este último confirma de novo que o relatório do cliente não mostra nada da conta
  interna da E4M.

**Limite deste teste:** o Docker daqui não baixa imagens. O `instalar.sh` foi conferido
assim:
- os passos dele (o SQL, a conta pela API do Auth, o `config.js` e o site) rodaram contra
  o Supabase local;
- o `docker-compose.eciton.yml` foi validado com `docker compose config` sobre o compose
  oficial.

A primeira instalação num Ubuntu de verdade é o teste final. Faça num servidor de teste
antes do cliente.
