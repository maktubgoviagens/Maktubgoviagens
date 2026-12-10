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
