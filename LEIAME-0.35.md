# Eciton 0.35: licença mensal, central de clientes da E4M e agente de licença

O Eciton passa a ter licença: **mensal, por plano + quantidade de Atta**, conferida por um
"crachá" assinado pela E4M. Funciona igual na nuvem e no servidor dentro da fábrica, **sem
VPN**: o servidor do cliente só faz conexões de saída comuns até a central da E4M.

Muda: o site, o banco (tabelas novas no `01_esquema.sql` e o `05_licencas.sql`, novo, só para
a nuvem da E4M), uma Edge Function nova (`licenca`) e um programa novo para o servidor do
cliente (`licenca-agente/`). Nenhum firmware muda.

---

## 1. Onde fica o painel da E4M

Dentro do próprio **Eciton online da E4M** (o mesmo endereço, o mesmo Supabase onde você
já entra como fornecedor). No menu da esquerda, no grupo da E4M, aparece
**Clientes e licenças**. Só o fornecedor vê; nenhum cliente enxerga o menu, a tela ou os dados
(as tabelas `lic_*` só abrem para o fornecedor, conferido no banco).

O que tem na tela:

- **Números no topo:** contratos ativos, receita por mês (soma dos contratos ativos),
  quantos vencem em 15 dias, quantos estão em carência, quantos restritos ou suspensos e
  quantas instalações estão falando com a E4M (sem contato há mais de 26 h conta como sumida).
- **Tabela de contratos:** cliente, plano, Atta, pago até, situação (em dia, vence em N dias,
  carência, restrito, suspenso, cancelado), último contato do servidor e valor por mês.
  Filtros por situação e busca por nome.
- **+ Cliente / + Contrato.**
- **Abrir um contrato:** os dados, e os botões **Registrar pagamento**, **Editar** (plano,
  Atta, adicionais, valor), **Suspender / Tirar suspensão**, **Cancelar**.
  - **Instalações** (os servidores do cliente): versão do Eciton, último contato, Atta
    cadastrados e online, alarmes abertos, disco, e os botões **Reativar / conferir agora**, **Pedir
    diagnóstico**, **Código de ativação** (para fábrica sem internet), **Desligar / Religar**
    e **+ Nova instalação** (mostra a chave da instalação uma única vez, já no formato do
    `.env` do agente).
  - **Histórico:** tudo o que foi feito no contrato, por quem e quando.

## 2. As regras

| Situação | Quando | O que acontece |
|---|---|---|
| **Em dia** | até 15 dias antes do vencimento | nada |
| **Aviso** | nos 15 dias antes | faixa amarela no topo para o administrador |
| **Carência** | até **5 dias** depois do vencimento | faixa laranja; tudo funciona |
| **Restrito** | depois da carência, ou contrato suspenso | ver abaixo |

- **30 dias presos ao calendário do contrato.** Pagar atrasado não empurra o vencimento: o
  contrato que começou dia 10 vence sempre dia 9 do mês seguinte. "Registrar pagamento" de
  N meses soma N meses a partir do início do contrato.
- **Modo restrito:** os Atta **terminam o que estão fazendo e param**. Não dá para criar ou
  começar missões, despachar, pedir pelos postos, usar a Mira, publicar planta nem cadastrar
  Atta. Continuam liberados: **ver a frota, a emergência e o controle manual**. O bloqueio é
  no site **e no banco** (gatilhos), então não dá para contornar pelo navegador.
- **Limite de Atta:** o contrato diz quantos Atta. O cadastro do próximo é recusado (no site e
  no banco) com "A licença cobre N Atta e todos já estão cadastrados". Atta virtuais
  (simulação) não contam.
- **Sem contrato** (sua empresa, demonstração, teste): modo **livre**, nada bloqueado.

## 3. Como o servidor do cliente renova (sem VPN)

- O **agente de licença** roda no servidor da fábrica e chama a central da E4M (a função
  `licenca`) com a chave da instalação. A central responde com o crachá novo, assinado.
  O agente confere a assinatura e grava no banco local; o site confere de novo.
- Renova a cada **6 h** em dia, **1 h** no aviso e **2 min** em carência/restrito.
- **Canal aberto:** o agente fica escutando o tempo real da nuvem da E4M (conexão de
  saída, como um navegador). Quando você registra o pagamento ou aperta **Reativar / conferir agora**,
  o cliente volta **em segundos**, sem ninguém mexer lá.
- No cliente, o administrador tem **Conferir licença agora** (em Usuários › Licença do
  Eciton).
- **Fábrica sem internet:** no painel, **Código de ativação** gera um texto `E4M1....`; o
  administrador cola em Usuários › Licença do Eciton › **Colar código de ativação**. O código vale até
  a data paga (mais a carência) e só para aquela instalação.
- **Diagnóstico remoto:** **Pedir diagnóstico** faz o agente mandar versão, Atta, alarmes,
  disco, tempo ligado e o fim do log. Pelo mesmo canal, sem VPN.
- Crachá adulterado (no banco ou no código colado) é recusado e o Eciton vai para restrito.

## 4. Para colocar no ar (uma vez)

**Na nuvem da E4M (o Supabase onde você é fornecedor):**

1. Rode `banco/01_esquema.sql` (como sempre, por cima) e depois `banco/05_licencas.sql`.
   O `05` é **só da E4M**: nunca rode no Supabase de cliente.
2. Gere o par de chaves, **uma vez**, no seu computador: `node banco/licenca/gerar-chaves.mjs`.
   - `LICENCA_CHAVE_PRIVADA` → Supabase da E4M › Edge Functions › **Secrets**. Só ali.
     Nunca no site, no cliente, no Git ou em conversa.
   - `LICENCA_CHAVE_PUBLICA` → em `site/licenca-chave.js` (troque o `""` pela chave) e no
     `.env` de cada agente. Ela é pública: só confere, não assina.
3. Publique a função **licenca**: `banco/licenca/index.ts` (já montado; cole em Edge
   Functions › New function › `licenca`, ou `supabase functions deploy licenca --no-verify-jwt`).
   **Desligue "Verify JWT"** nessa função: o agente chama com a chave publicável e a função
   confere a chave da instalação ela mesma; o código de ativação confere o login do fornecedor.
4. Preencha os preços na tabela `planos` (`preco_mensal`, `preco_por_agv`, `preco_mira_pro`).
   Enquanto estiver vazio, o painel mostra a receita "a definir" e o site de vendas mostra
   "Preço sob consulta".

**Para cada cliente:**

1. No painel: **+ Cliente**, **+ Contrato** (plano, Atta, início, valor se for diferente da
   tabela). Cliente na nuvem: escolha a empresa dele no Eciton e pronto.
2. Cliente com servidor próprio: **+ Nova instalação** e copie a chave (aparece uma vez).
3. No servidor do cliente (pasta `licenca-agente/` do pacote do servidor):
   - rode `licenca-obrigatoria.sql` no Supabase da fábrica (sem isto o Eciton roda livre);
   - `bash instalar.sh`, preencha o `.env` (Supabase local, empresa, endereço e chave
     publicável da E4M, instalação, chave da instalação, chave pública) e rode de novo.
     Fica como serviço `e4m-licenca` (`journalctl -u e4m-licenca -f` para ver).

## 5. Site de vendas

Página nova **Planos do Eciton** (`agv/planos.html`, no `E4M-site-v5.1.zip`): os três
planos, a comparação e como funciona a licença. Os preços vêm da tabela `planos` da nuvem
da E4M; sem preço, "sob consulta".

## 6. Limites conhecidos

- O canal aberto (tempo real) não roda no Supabase local de teste; a renovação periódica e o
  "Conferir agora" foram testados, o empurrão instantâneo só se confirma na nuvem.
- O servidor do cliente usa o Supabase self-hosted (Docker). O pacote do servidor ainda é o
  do Mosquitto + Eciton; o passo a passo do Supabase self-hosted e a separação do que é dado
  só da E4M (estudos, propostas, prospects) ficam para o próximo bloco.
- Dois catálogos de planos: a tabela `planos` do Eciton (Base, Pro, Fábrica) é a que vale para a
  licença e o site; a planilha comercial antiga usa outros nomes. Vale unificar.

## Testes

`testes/teste_nuvem_licenca.js` (32, Supabase local): livre, painel, carência, limite de
Atta no banco, bloqueios no banco e no site, pagamento preso ao calendário, chave da
instalação, não ativada, renovação pelo agente com a assinatura conferida no navegador,
plano aplicado, diagnóstico, bloco em Usuários, suspensão + Conferir agora, código de
ativação pelo painel e colado, código e crachá adulterados recusados, histórico, fornecedor
só. `teste_nuvem.js` e a bateria do site continuam passando.
