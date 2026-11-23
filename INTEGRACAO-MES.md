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

## Pedir uma entrega — `mes_criar_pedido`

```
curl -X POST 'https://<projeto>.supabase.co/rest/v1/rpc/mes_criar_pedido' \
  -H 'apikey: <chave pública>' -H 'X-Eciton-Chave: ecn_…' -H 'Content-Type: application/json' \
  -d '{"p_missao": "M010", "p_posto": "P1", "p_referencia": "OP-4471", "p_carga": "Kit chicote 45", "p_externo_id": "OP-4471/1", "p_prioridade": 2}'
```

| Campo | Obrigatório | O que é |
|---|---|---|
| `p_missao` | sim | a missão cadastrada no Eciton (veja `mes_cadastro`) |
| `p_posto` | não | o posto de destino (aparece no tablet do posto) |
| `p_agv` | não | fixa um Atta (senão o Eciton escolhe o melhor livre) |
| `p_referencia` | não | OP, lote, nota (até 60) — usado para achar depois |
| `p_carga` | não | o que vai no Atta (até 120) — aparece no Atta, no tablet e no histórico |
| `p_externo_id` | não, mas recomendado | o número do pedido no MES (até 64: letras, números, `_ . / : # -`). **Mesmo número = mesmo pedido**: chamar de novo devolve o que já existe, com `"ja_existia": true`. Pode repetir a chamada sem medo (queda de rede, reenvio). |
| `p_prioridade` | não | 0 baixa, 1 normal, 2 alta, 3 urgente (padrão: a da missão) |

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
    "postos": [{"id": "P1", "nome": "Prensa 1", "ponto": "E01"}, …],
    "atta": [{"id": "V2", "nome": "Atta 2"}, …] }
```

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
- Uma integração (chave) por sistema. Trocou de servidor ou vazou: gere chave nova.
- Prefira os avisos a consultar em laço; se consultar, no máximo a cada 10–30 s.
