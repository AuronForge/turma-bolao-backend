# Brevo transacional com chave de API — TB-EN-003

O backend envia ativação e recuperação por `POST https://api.brevo.com/v3/smtp/email`, autenticado pelo cabeçalho `api-key`. A API de campanhas (`/v3/emailCampaigns`) não participa desses fluxos. Os textos, links HTTPS com token no fragmento e prazos existentes são preservados.

## Inserir a chave no GitHub

No repositório **AuronForge/turma-bolao-backend**:

1. Abra **Settings → Secrets and variables → Actions**.
2. Escolha **New repository secret**.
3. Nome: **BREVO_API_KEY**. Valor: sua chave de API da Brevo. Salve diretamente nessa tela.

Use a chave de API que acompanha o cabeçalho `api-key`; chaves SMTP são diferentes. O segredo não deve ser cadastrado como uma variável comum. Ele é lido como variável de ambiente apenas na etapa autorizada do workflow.

O arquivo `.github/workflows/brevo.yml` tem permissão somente de leitura do repositório. A consulta administrativa executa após um merge na develop protegida que altere esse arquivo, sem gatilho de pull_request, checkout do código ou envio de e-mail. O acionamento manual permanece restrito à main, quando o workflow chegar à branch padrão. Ele faz somente `GET /v3/account`, descarta o conteúdo retornado e mostra sucesso/falha sem exibir chave ou dados da conta. Não envia mensagens nem testa entrega. Uma chave sem permissão de consultar a conta também pode reprovar essa verificação.

Para validar a chave agora, revise e integre o PR de configuração na **develop** por merge commit. A execução **Validate Brevo API credential** será iniciada automaticamente pelo push do merge; confira o job **authentication** em Actions. A mensagem de aprovação confirma apenas a consulta autenticada. Se precisar corrigir o Secret, salve o novo valor no GitHub e use **Re-run jobs** nessa execução.

Isso não exige promover o backend à main ou publicar ambientes. Mais adiante, seguindo feature → develop → release → main, o workflow também poderá ser acionado por **Actions → Validate Brevo API credential → Run workflow**, selecionando main. O GitHub exige o arquivo na branch padrão para disponibilizar workflow_dispatch. A credencial nunca é disponibilizada a código de PR; a chave fica somente no env da etapa administrativa de leitura.

Não são necessários login ou senha SMTP ao escolher a API. A autenticação real só poderá ser conferida depois de o responsável cadastrar a chave; nenhum valor foi recebido ou utilizado durante a implementação.

## Configuração do backend no servidor

O exemplo `.env.production.example` é uma referência, não uma instalação de produção. Os campos da integração são:

| Campo | Valor |
| --- | --- |
| APP_ENV | production |
| MAIL_PROVIDER | brevo-api |
| BREVO_API_KEY | Segredo injetado no processo do backend |
| SMTP_FROM | AuronForge <auron.forge@gmail.com> |
| APP_ORIGIN | Origem HTTPS pública, sem barra final |

SMTP_FROM é o campo de remetente compartilhado pelos dois transportes, no formato Nome <email>. Banco, ADDRESS_KEY_SECRET e proxy continuam com suas configurações próprias. O backend ainda aceita SMTP com MAIL_PROVIDER=smtp; é a opção padrão para compatibilidade.

**Um Secret do GitHub não chega automaticamente a um servidor externo.** A automação de implantação deverá obter o segredo autorizado e entregá-lo ao backend somente em tempo de execução. O provisionamento, o runner de deploy e essa injeção ainda pertencem ao TB-EN-006; não há deploy de produção nesta entrega. A chave não entra em build, imagem Docker, frontend, relatório ou artefato de CI.

Em desenvolvimento, CI e homologação o backend exige SMTP para uma caixa local de captura, como Mailpit. API externa e chave Brevo nesses ambientes reprovam a configuração. Nenhum segredo é usado nos testes de PR.

## Comportamento e validação

- A chamada é HTTPS para endereço fixo, sem seguir redirecionamentos, com prazo de 5 segundos incluindo o corpo da resposta.
- Apenas HTTP 201 com messageId não vazio registra ACCEPTED_BY_PROVIDER. Isso confirma aceitação, não recebimento na caixa de entrada.
- Rejeição, quota/429, resposta inválida, erro de rede e timeout registram FAILED pelo dispatcher existente. O texto bruto da resposta e exceções do provedor não são expostos.
- Não há repetição automática: após timeout o provedor pode já ter aceitado a mensagem. Validade dos tokens e regras de reenvio existentes continuam em vigor.
- Os testes usam fetch simulado e credenciais sintéticas. Os fluxos atuais continuam testados com captura local.

Após o ambiente real estar pronto, validar ativação e recuperação para um destinatário autorizado, conferir a mensagem na Brevo e na caixa de entrada/spam, uso único dos links, remetente efetivo, falhas e limite do plano. O Gmail informado foi verificado conforme o responsável; a verificação do endereço não autentica gmail.com como um domínio próprio. Uma mudança de remetente/domínio depende de decisão do responsável.

TB-EN-003 permanece em andamento até a validação real e a injeção operacional. A autenticação isolada pelo GitHub não conclui a entrega.

Referências: [API transacional](https://developers.brevo.com/reference/send-transac-email), [primeira chamada e autenticação](https://developers.brevo.com/docs/getting-started), [Secrets do GitHub Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).
