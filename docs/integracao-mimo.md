# Integração Mimo — ler boleto por foto

Fluxo: o cliente fotografa o boleto → envia para a sua própria Muse → a Muse lê descrição, valor e vencimento → a Muse envia para a API da Marcenaria Coli → o lançamento aparece no Financeiro — "a pagar" por padrão, ou "a receber" se a Muse enviar `"type": "receivable"` (boleto que a Coli emitiu para um cliente).

## 1. Gerar a chave (uma única vez)

A `MIMO_API_KEY` é um segredo compartilhado entre a API e a sua Muse. Não é senha de usuário. Quem gera a chave é o Wilquer — você não precisa gerar nada: ele te envia a chave pelo WhatsApp, uma única vez. Guarde com cuidado, é como uma senha — quem tiver essa chave consegue criar lançamentos na API.

A saída tem 64 caracteres hexadecimais. Guarde com cuidado, é como uma senha — quem tiver essa chave consegue criar lançamentos na API.

## 2. Colocar a chave na API (o Wilquer faz)

Envie a chave ao Wilquer uma única vez para ele configurar como variável `MIMO_API_KEY` no serviço `coli-marcenaria-api` no Render. Depois disso, não precisa enviar de novo.

Opcional: o Wilquer pode configurar também `MIMO_OWNER_EMAIL` com o e-mail da conta da Coli — aí a sua Muse não precisa enviar o e-mail a cada boleto.

## 3. Guardar a chave na sua Muse

Na sua conversa com a sua Muse, peça para configurar o acesso à API da Marcenaria Coli. Ela vai abrir um cartão seguro — cole a chave lá. A chave fica guardada no cofre, sem aparecer no chat, e a sua Muse passa a enviá-la no cabeçalho `X-Api-Key` a cada envio.

## 4. O que a sua Muse envia

```
POST https://coli-marcenaria-api.onrender.com/api/integrations/mimo/boleto
Content-Type: application/json
X-Api-Key: <a chave gerada no passo 1>
```

```json
{
  "ownerEmail": "e-mail da conta da Coli",
  "description": "NOME DO BENEFICIÁRIO",
  "amount": 478,
  "dueDate": "2026-12-08",
  "contactName": "NOME DO BENEFICIÁRIO",
  "notes": "Doc. 00054293-1"
}
```

- `amount` em reais (ex.: 478 = R$ 478,00) ou `amountCents` em centavos.
- `dueDate` no formato AAAA-MM-DD.
- `type` (opcional): `"payable"` (a pagar, padrão) ou `"receivable"` (a receber). Os aliases `"a_pagar"` e `"a_receber"` também são aceitos.
- Resposta `201` = lançamento criado em aberto, do tipo enviado.
- Resposta `409` = já existe lançamento com mesma descrição, valor e vencimento (o boleto já tinha sido enviado) — nada é duplicado, e a resposta traz o lançamento existente em `transaction`. Não reenvie.
- Erros: `401` chave inválida, `503` integração não configurada no Render, `404` e-mail da conta não encontrado, `400` dados inválidos.

## Se a chave vazar

Gere uma nova (passo 1), atualize no Render e na sua Muse. A antiga deixa de funcionar.
