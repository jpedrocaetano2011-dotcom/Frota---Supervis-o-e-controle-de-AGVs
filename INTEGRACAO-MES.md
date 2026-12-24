# Eciton — integração com MES/ERP

Para o time de TI que liga o MES (ou o ERP) da fábrica ao Eciton, a supervisão
da frota de AGVs Atta da E4M. O MES **pede entregas**, **acompanha** e **cancela**;
o Eciton **avisa** cada mudança de estado.

## Acesso

- Endereço: o do Supabase da empresa, `https://<projeto>.supabase.co` (a E4M informa).
- Cada chamada leva dois cabeçalhos:
  - `apikey: <chave pública do projeto>` (a E4M informa; é pública);
  - `X-Eciton-Chave: ecn_…` — a chave **desta integração**, criada pelo administrador
    da fábrica no Eciton (Fábrica › Integrações). Ela aparece uma vez; guarde como
    segredo. Pode ser trocada ou desligada a qualquer hora.
- Tudo por `POST` em `/rest/v1/rpc/<função>`, corpo JSON, resposta JSON.
- Limite: 120 chamadas por minuto por chave.
- Erro: HTTP 4xx com `{"message": "…"}` em português (ex.: `A missão M999 não existe.`).
  Chave errada ou desligada: `Chave da integração ausente ou inválida.`

## Pedir pelo posto e pelo fluxo — `mes_pedir` (0.41, o jeito recomendado)

Desde a 0.40 cada posto tem **fluxos** (o caminho do material: troca de carrinho,
transferência, reposição por bandejas, entre postos, retirada). O MES pede como o
tablet pede: diz o posto e o fluxo, e o Eciton monta a missão certa.

```
curl -X POST 'https://<projeto>.supabase.co/rest/v1/rpc/mes_pedir' \
  -H 'apikey: <chave pública>' -H 'X-Eciton-Chave: ecn_…' -H 'Content-Type: application/json' \
  -d '{"p_posto": "P1", "p_modo": "troca", "p_referencia": "OP-4471", "p_externo_id": "OP-4471/1"}'
```

| Campo | Obrigatório | O que é |
|---|---|---|
| `p_posto` | sim | o posto: o id (`P1`), a estação da planta ou o nome (`Prensa 1`) |
| `p_fluxo` | não | o fluxo: o código (`F3`) ou o nome (`Chapa`). Sem ele, use `p_modo` |
| `p_modo` | não | `troca`, `transferencia`, `reposicao`, `entre_postos` ou `retirada`. Basta quando o posto tem um só fluxo daquele modo; se tiver mais, a resposta diz quais e pede `p_fluxo` |
| `p_carrinho` | só na troca com mais de um carrinho | `C1` a `C4`, o número ou o nome do carrinho que acabou. Sem ele, vai o carrinho em uso (o da vez na troca alternada) |
| `p_bandejas` | não | reposição e transferência: bandejas, de 1 a 4 (padrão 1) |
| `p_itens` | não | reposição e transferência: os part numbers que acabaram, `[{"pn": "3922907"}, …]` (até 40) |
| `p_referencia`, `p_carga`, `p_prioridade`, `p_externo_id` | não | como em `mes_criar_pedido` (abaixo) |

O que volta depende do modo:

- **Troca, entre postos e retirada** viram um pedido (`"tipo": "pedido"`), no mesmo formato
  de `mes_criar_pedido`, com `"fluxo"` e `"modo"`. Na troca, o pedido é **levar o carrinho
  vazio** ao supermercado; o "trazer cheio" nasce sozinho no Almoxarifado e sai quando o
  almoxarifado marca "pronto".
- **Reposição e transferência** vão na viagem do carrinho de rota, montada no Almoxarifado:
  volta uma reposição (`"tipo": "reposicao"`): `id`, `externo_id`, `posto`, `fluxo`, `modo`,
  `estado` (`aberto` → `no_carrinho` → `na_rua` → `entregue` | `cancelado`), `bandejas`, `itens`,
  `urgente`, `linha_parada`, `viagem`, `falta` (o aviso de falta de material do almoxarifado),
  `criado_em`, `entregue_em`. Se o posto já tinha um pedido aberto daquele fluxo, os itens
  entram nele e a resposta traz `"juntou": true` (o `id` é o do pedido aberto; consulte por ele).
  Consulte com `mes_consultar_reposicao` (`{"p_externo_id": "…"}` ou `{"p_id": …}`).

Erros que valem tratar (em português, para mostrar ao operador do MES):
`O posto P1 tem mais de um fluxo assim: diga qual em p_fluxo (F3 (retirada, Sucata); F6 (retirada, Cavaco)).`,
`O posto P1 não tem esse fluxo. Fluxos dele: …`, `O posto P1 tem 2 carrinhos: diga qual vai ser trocado em p_carrinho (C1 a C2).`,
`O fluxo F1 do posto P1 ainda não está completo (veja Operação › Postos).`

### Urgentes: o limite por turno

Cada posto tem um limite de pedidos **urgentes** por turno (Operação › Regras, ou a exceção
do posto). Ele vale para todos os caminhos: tablet, Despacho, Mira e MES. Passou do limite,
o pedido com `p_prioridade: 3` volta com o erro
`Limite de 4 pedidos urgentes por turno neste posto. Fale com o líder (linha parada não conta).`
(peça de novo sem a prioridade 3, ou fale com o líder). `mes_cadastro` mostra, por posto,
`limite_urgentes_turno` e `urgentes_no_turno`.

## Pedir uma missão — `mes_criar_pedido`

Para as **missões livres** (os botões extras e as missões da biblioteca) ou quando o MES já
sabe o código da missão do fluxo (`F3-L1`, `F5-E`, `F6-R`: aparecem em `mes_cadastro`).
Com a missão de um fluxo, o posto vem dela. O "trazer cheio" da troca (`F<n>-T<k>`) não se
pede: nasce sozinho.

```
curl -X POST 'https://<projeto>.supabase.co/rest/v1/rpc/mes_criar_pedido' \
  -H 'apikey: <chave pública>' -H 'X-Eciton-Chave: ecn_…' -H 'Content-Type: application/json' \
  -d '{"p_missao": "M010", "p_posto": "P1", "p_referencia": "OP-4471", "p_carga": "Kit chicote 45", "p_externo_id": "OP-4471/1", "p_prioridade": 2}'
```

| Campo | Obrigatório | O que é |
|---|---|---|
| `p_missao` | sim | a missão livre cadastrada no Eciton ou a de um fluxo (veja `mes_cadastro`) |
| `p_posto` | não | o posto de destino (aparece no tablet do posto) |
| `p_agv` | não | fixa um Atta (senão o Eciton escolhe o melhor livre) |
| `p_referencia` | não | OP, lote, nota (até 60) — usado para achar depois |
| `p_carga` | não | o que vai no Atta (até 120) — aparece no Atta, no tablet e no histórico |
| `p_externo_id` | não, mas recomendado | o número do pedido no MES (até 64: letras, números, `_ . / : # -`). **Mesmo número = mesmo pedido**: chamar de novo devolve o que já existe, com `"ja_existia": true`. Pode repetir a chamada sem medo (queda de rede, reenvio). |
| `p_prioridade` | não | 0 baixa, 1 normal, 2 alta, 3 urgente (padrão: a da missão). Urgente conta no limite do posto por turno |

Resposta (o pedido):

```json
{ "id": 1532, "externo_id": "OP-4471/1", "missao": "M010", "posto": "P1", "agv": null,
  "estado": "pendente", "prioridade": 2, "urgente": false, "referencia": "OP-4471",
  "carga": "Kit chicote 45", "motivo": "", "eta_s": null, "origem": "integracao",
  "criado_em": "2026-11-23T14:02:11.53+00:00", "atribuido_em": null, "iniciado_em": null, "concluido_em": null }
```

Estados: `pendente` (na fila) → `atribuido` (um Atta pegou; `agv` e `eta_s` preenchidos)
→ `em_execucao` → `concluido` | `falhou` | `cancelado`. Um pedido `atribuido` pode
voltar a `pendente` se o Atta não conseguir (outro pega).

## Consultar — `mes_consultar_pedido` e `mes_listar_pedidos`

```
-d '{"p_externo_id": "OP-4471/1"}'        (ou {"p_id": 1532})
```

```
-d '{"p_referencia": "OP-4471"}'           ("onde está o kit da OP-4471?")
-d '{"p_estado": "pendente"}'              (o que está na fila)
-d '{"p_desde": "2026-11-23T06:00:00-03:00", "p_limite": 200}'
```

`mes_listar_pedidos` devolve uma lista (mais novo primeiro), dos últimos 7 dias por
padrão, até 200.

## Cancelar — `mes_cancelar_pedido`

```
-d '{"p_externo_id": "OP-4471/1", "p_motivo": "OP encerrada"}'
```

Só enquanto está `pendente`. Depois que saiu para um Atta, cancela-se pelo supervisório
(erro: `O pedido já saiu para o Atta V2: cancele pelo supervisório.`). Cancelar um
pedido já terminado devolve o pedido como está.

## O que dá para pedir — `mes_cadastro`

```
-d '{}'
→ { "missoes": [{"id": "M010", "nome": "Kit P1", "prioridade": 1}, …],
    "postos": [{"id": "P1", "nome": "Prensa 1", "ponto": "E01", "estacao": "E01", "urgente": true,
                "limite_urgentes_turno": 4, "urgentes_no_turno": 1,
                "fluxos": [
                  {"fluxo": "F1", "nome": "Chapa", "modo": "troca",
                   "carrinhos": [{"carrinho": "C1", "nome": "Carrinho 1", "missao": "F1-L1"}, {"carrinho": "C2", "nome": "Carrinho 2", "missao": "F1-L2"}]},
                  {"fluxo": "F2", "nome": "Peça", "modo": "entre_postos", "missao": "F2-E"},
                  {"fluxo": "F4", "nome": "", "modo": "reposicao", "part_numbers": ["3922907", "…"]}]}, …],
    "atta": [{"id": "V2", "nome": "Atta 2"}, …] }
```

Só os postos ativos. `missoes` são as missões livres; as dos fluxos estão em cada posto.

## Avisos do Eciton para o MES (webhook)

O administrador cadastra o endereço (https) na integração. A cada mudança de estado
de um pedido **criado por esta integração** (ou de todos, se marcado “Avisar de todos
os pedidos”), o Eciton faz:

```
POST <endereço do MES>
Content-Type: application/json
X-Eciton-Evento: pedido.atribuido
X-Eciton-Envio: 8812
X-Eciton-Assinatura: sha256=5b0c…

{"evento": "pedido.atribuido", "em": "2026-11-23T14:03:40.1+00:00", "pedido": { …o mesmo formato acima… }}
```

- **Responda 2xx** em até 8 s. Sem 2xx, o Eciton tenta de novo até 8 vezes, esperando
  10 s, 30 s, 1 min, 2 min, 5 min, 10 min, 30 min e 1 h.
- `X-Eciton-Envio` é o mesmo nas novas tentativas: guarde e descarte repetidos.
- Os avisos de um pedido podem chegar fora de ordem numa nova tentativa: use o
  `estado` e os horários do pedido (ou consulte com `mes_consultar_pedido`).
- **Confira a assinatura**: HMAC-SHA256 do **corpo exatamente como chegou** (os bytes,
  antes de interpretar o JSON), com o segredo da integração (`whs_…`, aparece para o
  administrador em Integrações).

Node.js:
```js
const crypto = require("crypto");
const esperado = "sha256=" + crypto.createHmac("sha256", SEGREDO).update(corpoBruto).digest("hex");
const ok = esperado.length === assinatura.length && crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(assinatura));
```

Python:
```python
import hmac, hashlib
esperado = "sha256=" + hmac.new(SEGREDO.encode(), corpo_bruto, hashlib.sha256).hexdigest()
ok = hmac.compare_digest(esperado, request.headers["X-Eciton-Assinatura"])
```

C#:
```csharp
using var h = new HMACSHA256(Encoding.UTF8.GetBytes(segredo));
var esperado = "sha256=" + Convert.ToHexString(h.ComputeHash(corpoBruto)).ToLowerInvariant();
var ok = CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(esperado), Encoding.UTF8.GetBytes(assinatura));
```

## Boas práticas

- Use sempre `p_externo_id`: torna o pedido idempotente.
- Peça pelo posto e pelo fluxo (`mes_pedir`): se o fluxo mudar no Eciton (outro supermercado,
  mais um carrinho), o MES não precisa mudar nada.
- Uma integração (chave) por sistema. Trocou de servidor ou vazou: gere chave nova.
- Prefira os avisos a consultar em laço; se consultar, no máximo a cada 10–30 s.
