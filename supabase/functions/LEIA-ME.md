# Funções do Supabase do Portal do Afiliado

Duas funções novas. O código de cada uma está no `index.ts` da pasta dela. Nenhuma tem senha ou chave escrita no código: as chaves já estão nos segredos do projeto (as mesmas do "lembrete-fatura").

| Função | Para que serve | Verify JWT |
|---|---|---|
| `afiliado-criar-login` | No primeiro acesso pelo convite, confere o convite e cria o login pelo e-mail (ou reaproveita o que já existe). Não liga o login ao afiliado: isso só acontece depois que a pessoa entra no `/acesso/` com senha e código. | Desligado |
| `avisos-afiliado` | Manda para o celular do afiliado os avisos do portal (comissão prevista, liberada, paga, meta batida). Quem chama é o banco, a cada 5 minutos, com a chave interna de `avisos_config`. | Desligado |

## Como publicar (no painel do Supabase, sem instalar nada)

Faça uma vez para cada função:

1. No Supabase, abra **Edge Functions** e clique em **Deploy a new function** e depois em **Via Editor**.
2. Em nome, escreva exatamente `afiliado-criar-login` (na segunda vez, `avisos-afiliado`).
3. Apague o exemplo que aparece no editor e cole todo o conteúdo do `index.ts` da pasta da função.
4. Clique em **Deploy function**.
5. Depois de publicada, abra a função, vá em **Details** (ou **Settings**) e **desligue "Verify JWT"**. Salve.

Os segredos `VAPID_PUBLIC`, `VAPID_PRIVATE` e `SUPABASE_SERVICE_ROLE_KEY` já existem no projeto, porque as funções "avisos" e "lembrete-fatura" usam os mesmos. Não precisa criar nada.

## Como conferir

- `avisos-afiliado`: em **Edge Functions > avisos-afiliado > Logs**, a cada 5 minutos só aparece chamada quando há aviso pendente para alguém com celular inscrito. Enquanto ninguém tiver ligado os avisos no portal, é normal não aparecer nada.
- `afiliado-criar-login`: gere um convite na ficha de um afiliado no app (Mais > Afiliados > ficha > Gerar convite), abra o link num navegador anônimo e informe um e-mail. Deve chegar o e-mail para criar a senha.

# Função da mensagem de follow-up (Comercial)

| Função | Para que serve | Verify JWT |
|---|---|---|
| `followup-mensagem` | Escreve, com a IA, a mensagem de WhatsApp do próximo retorno de um card do Comercial (retorno da cotação, follow-up ou lembrete). Usa só o que está no card, não grava nada e a pessoa revisa antes de enviar. | Ligado (o padrão) |

Usa o segredo `ANTHROPIC_API_KEY`, que já existe no projeto (o mesmo das funções `ler-print` e `resposta-avaliacao`). Não precisa criar nada.

## Como publicar

1. No Supabase, abra **Edge Functions**, clique em **Deploy a new function** e depois em **Via Editor**.
2. Em nome, escreva exatamente `followup-mensagem`.
3. Apague o exemplo do editor e cole todo o conteúdo de `followup-mensagem/index.ts`.
4. Clique em **Deploy function**. Deixe o "Verify JWT" **ligado**, que é o padrão.

## Como conferir

Depois que o botão "Mensagem pronta" entrar no app, abra um card em "Cotação enviada", toque no botão e veja a mensagem aparecer. Erros aparecem em **Edge Functions > followup-mensagem > Logs**.

# Função que lê os comprovantes (Vendas a conferir)

| Função | Para que serve | Verify JWT |
|---|---|---|
| `ler-comprovante` | Lê, com a IA, os comprovantes de pagamento de uma venda (um ou vários) e compara com a venda: valor somando todos os pagamentos, recebedor, data e situação (Pix agendado não é pagamento). Não grava nada e não marca "Conferido": quem marca é a pessoa, depois de olhar o extrato. | Ligado (o padrão) |

Usa o segredo `ANTHROPIC_API_KEY`, que já existe no projeto. Não precisa criar nada.

## Como publicar

1. No Supabase, abra **Edge Functions**, clique em **Deploy a new function** e depois em **Via Editor**.
2. Em nome, escreva exatamente `ler-comprovante`.
3. Apague o exemplo do editor e cole todo o conteúdo de `ler-comprovante/index.ts`.
4. Clique em **Deploy function**. Deixe o "Verify JWT" **ligado**, que é o padrão.

## Como conferir

Depois que a leitura entrar no app, abra uma venda em "Vendas a conferir": o resultado aparece no bloco do comprovante. Erros aparecem em **Edge Functions > ler-comprovante > Logs**.

# Função da nota fiscal (com a nota automática)

| Função | Para que serve | Verify JWT |
|---|---|---|
| `nota-fiscal` | Emite a NFS-e pela Notaas. Pelo app: prévia, emitir, atualizar e cancelar, com o login da equipe. Pelo banco, a cada 5 minutos (agendamento `nota-automatica`): atualiza as notas em andamento e emite sozinha a nota das vendas pagas desde a data em `nota_config.auto_desde`, com os mesmos dados que a folha do app sugere. Se falta algo, a nota não sai e o motivo aparece no cartão da venda como "Nota parada". Venda com fornecedor ainda não pago só espera. | **Desligado** (o código confere o login da equipe ou a chave interna do banco) |

Usa o segredo `NOTAAS_API_KEY`, que já existe no projeto. Não precisa criar nada nem rodar SQL.

## Como publicar (a função já existe: é só trocar o código)

1. No Supabase, abra **Edge Functions** e clique em `nota-fiscal`.
2. Abra a aba **Code**, apague o código que está lá e cole todo o conteúdo de `nota-fiscal/index.ts`.
3. Clique em **Deploy**.
4. Vá em **Details** (ou **Settings**), **desligue "Verify JWT"** e salve. Sem isso, o agendamento continua recebendo 401.

## Como conferir

Em **Edge Functions > nota-fiscal > Logs**, as chamadas de 5 em 5 minutos passam a voltar 200 (antes voltavam 401).

# Função do link da InfinitePay (vendas de viagem)

| Função | Para que serve | Verify JWT |
|---|---|---|
| `infinitepay` | Gera, pelo botão "Gerar link da InfinitePay" do card, o link de pagamento (Checkout Integrado) com o valor que entra na conta e repasse de taxas. Recebe o aviso de pagamento da InfinitePay, confirma o pagamento direto com ela e dá a baixa sozinha: o recibo entra como comprovante, o Cartão fica "Conferido pela InfinitePay" quando o valor confere, o que entrou é lançado em Contas a receber e quem vendeu recebe o aviso. | **Desligado** (a InfinitePay não manda login; o código confere o login da equipe ao gerar o link e confirma cada pagamento com a InfinitePay) |

Também gera, em **Contas a receber**, a cobrança tipo Venda (do card, que dá baixa no card como o botão dele) e a do que não é venda (serviço avulso ou outro): quem tem o Financeiro cria e cancela, e o pagamento fica registrado sozinho. O que for marcado como receita entra no DRE como "Outras receitas". A cobrança pode ser ligada a um card (opcional, `sql/008-cobranca-avulsa-card.sql`): o link e o pagamento viram anotações no card e o aviso leva até ele, sem mexer no valor da venda. A venda pode ser dividida em 2 a 5 cartões, no card ou em Contas a receber: sai um link por cartão, do mesmo grupo. Serviço avulso e Outro também: cada cartão vira uma cobrança, que dá baixa sozinha e cada pagamento dá baixa sozinho (precisa do `sql/009-venda-dois-cartoes.sql`).

Precisa do `sql/006-link-infinitepay-vendas.sql` rodado e do agendamento `venda-link-lembretes` (os avisos de link não pago com 12 e 22 horas). A cobrança de Contas a receber precisa também do `sql/007-cobrancas-avulsas.sql`.

Segredos (Edge Functions > Secrets):
- `INFINITEPAY_API_KEY`: opcional. É a chave do Checkout Integrado (começa com `inchk_`), da conta da Maktub. Com ela, o link sai só com cartão, vale para um pagamento e repassa a taxa em todas as parcelas. Sem ela, vale a configuração geral do Checkout da conta. A chave nunca vai no chat.
- `INFINITEPAY_HANDLE`: opcional. A InfiniteTag sem o $. Se não existir, a função usa `maktub-go-viagens`.

## Como publicar

Função já publicada: abra **Edge Functions**, clique em `infinitepay`, na aba **Code** apague o código, cole todo o conteúdo de `infinitepay/index.ts` e clique em **Deploy**. Confira em **Details** que o "Verify JWT" continua desligado.

Primeira vez:

1. No Supabase, abra **Edge Functions**, clique em **Deploy a new function** e depois em **Via Editor**.
2. Em nome, escreva exatamente `infinitepay`.
3. Apague o exemplo do editor e cole todo o conteúdo de `infinitepay/index.ts`.
4. Clique em **Deploy function**.
5. Vá em **Details** (ou **Settings**), **desligue "Verify JWT"** e salve. Sem isso, os avisos da InfinitePay voltam 401 e o pagamento não entra sozinho.

O endereço do aviso vai junto em cada link (`/functions/v1/infinitepay`). Não precisa cadastrar nada na InfinitePay. Não troque o nome da função: links antigos continuam avisando o mesmo endereço.

## Como conferir

Gere um link de R$ 1,00 num card de teste e pague. Em **Edge Functions > infinitepay > Logs**, o aviso volta 200. No card aparecem o comprovante e "Pago pela InfinitePay". Cada aviso fica guardado na tabela `infinitepay_avisos`, com o resultado. Depois, estorne o R$ 1,00 pela InfinitePay.

# Função do link de pagamento (InfinitePay): atualização de 28/12

| Função | O que mudou | Verify JWT |
|---|---|---|
| `infinitepay` | Quem tem o Comercial também gera link avulso (remarcação, serviço, outro) pelo botão "Gerar link de pagamento" do Hoje. Cancelar uma cobrança continua só com o Financeiro. | **desligado** (como já está) |

## Como publicar

1. No Supabase, abra **Edge Functions** e clique em **infinitepay**.
2. Abra o **Code** (editor), apague o que está lá e cole todo o conteúdo de `infinitepay/index.ts`.
3. Clique em **Deploy**. Não mexa no "Verify JWT": ele continua desligado.

Nenhum segredo novo e nenhum SQL.
