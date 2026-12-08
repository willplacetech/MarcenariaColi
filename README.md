# Sistema de Gestão para Marcenaria

MVP em React + TypeScript + Vite, com API Express + TypeScript e MongoDB/Mongoose.

## Desenvolvimento

1. Instale Node.js 20+ e MongoDB.
2. Copie `.env.example` para `.env` e ajuste os valores.
3. Execute `npm install` na raiz.
4. Execute `npm run dev`.
5. Acesse `http://localhost:5173` e crie o primeiro usuário.

Em **Configurações > Integração com IA**, selecione OpenAI ou Google Gemini e informe a chave correspondente. As chaves são armazenadas criptografadas no backend. Como alternativa, configure `OPENAI_API_KEY` ou `GEMINI_API_KEY` somente no ambiente do backend. A leitura de boletos aceita imagens e PDFs de até 10 MB; ao tirar a foto ou escolher um arquivo, a interpretação começa automaticamente. O arquivo é enviado como multipart, sem conversão para Base64 no navegador, para reduzir o uso de memória no celular. Confira os dados extraídos antes de salvar o lançamento.

Clientes, agendamentos, orçamentos não aprovados, lançamentos financeiros em aberto, planos de contas e centros de custo podem ser gerenciados no sistema. Registros com histórico vinculado são protegidos: por exemplo, lançamentos pagos ou gerados por vendas e clientes usados em vendas não podem ser excluídos.

## Deploy no Render

Crie os serviços pelo Blueprint deste repositório (`render.yaml`). No serviço da API, configure `MONGODB_URI` como variável secreta no painel do Render usando a URI do MongoDB Atlas; `MONGODB_DB` já é definido pelo Blueprint como `MarcenariaColi`. Não coloque credenciais no YAML ou no repositório. A API falha ao iniciar em produção se `MONGODB_URI` estiver ausente.

No serviço web, configure `VITE_API_URL` com a URL pública da API seguida de `/api` (por exemplo, `https://coli-marcenaria-api.onrender.com/api`).

Os comandos de build usam `npm install --include=dev` porque compilação TypeScript e tipos de desenvolvimento são necessários mesmo com `NODE_ENV=production`.

## Etapas

1. Estrutura, identidade visual, autenticação, navegação e dashboard com calendário financeiro de três meses.
2. Clientes e configurações gerais.
3. Orçamentos, cálculos e PDF.
4. Aprovação, vendas e faturamento com entrada obrigatória de 50% e saldo programado como conta a receber.
5. Contas a pagar/receber.
6. Cheques.
7. Leitura de boletos por IA com conferência humana.
8. Relatórios, testes e deploy.
