# Arquitetura do MVP

## Estrutura

```text
.
├── frontend/              # React + TypeScript + Vite + Tailwind
│   └── src/
│       ├── api.ts         # cliente HTTP e contratos da API
│       ├── App.tsx        # autenticação, shell e dashboard da Etapa 1
│       ├── main.tsx
│       └── styles.css
├── backend/               # Express + TypeScript
│   └── src/
│       ├── middleware/auth.ts
│       ├── models/User.ts
│       └── server.ts
├── .env.example
├── render.yaml
└── README.md
```

## Modelo de dados planejado

Todos os valores monetários serão inteiros em centavos (`amountCents`) e todas as entidades terão `createdAt`/`updatedAt`.

| Entidade | Relacionamentos e regras principais |
| --- | --- |
| User | `role`: admin/operator; senha apenas como hash; e-mail único |
| CompanySettings | configuração única por empresa, textos versionados para novos orçamentos |
| Customer | pessoa física/jurídica; histórico por referências a Quote, Sale e recebimentos |
| Quote / QuoteItem | itens embutidos ou relacionados; número sequencial único; status e snapshot dos textos |
| Sale | uma única venda por quote aprovado; itens, cliente e condições copiados |
| AccountsReceivable | pode ser avulsa ou vinculada a Sale; parcelas e saldo calculado |
| AccountsPayable | beneficiário, categoria, boleto/anexo e recorrência simples |
| Payment | baixa parcial/total de receber ou pagar, com data efetiva e origem |
| Check / CheckAllocation | recebido/emitido; alocações parciais; compensação só baixa após confirmação |
| FinancialCategory | categorias padrão e personalizadas |
| Attachment | metadados, tipo/tamanho e referência segura ao arquivo |
| AuditLog | usuário, ação, entidade, identificador e antes/depois das alterações relevantes |

Índices únicos planejados: `User.email`, `Quote.number`, `Sale.quoteId`, identificadores de boleto e chave composta de alocações. Aprovação e faturamento serão transações MongoDB idempotentes.

## Ordem de implementação

1. Estrutura, identidade visual, autenticação, navegação e dashboard — iniciada.
2. Clientes e configurações gerais.
3. Orçamentos, cálculos, textos e PDF.
4. Aprovação atômica, vendas e faturamento idempotente.
5. Contas a pagar/receber, parcelas e baixas.
6. Cheques e compensação/devolução.
7. Leitura de boletos por IA no backend, com revisão humana e validação.
8. Relatórios, testes de regras, PWA e deploy final.

Cada etapa deve terminar com build, testes focados e validação manual responsiva antes da próxima.
