# Brevo transacional com chave de API — TB-EN-003

O backend envia ativação e recuperação por `POST https://api.brevo.com/v3/smtp/email`, autenticado pelo cabeçalho `api-key`. A API de campanhas (`/v3/emailCampaigns`) não participa desses fluxos. Os textos, links HTTPS com token no fragmento e prazos existentes são preservados.

## Inserir a chave no GitHub

No repositório **AuronForge/turma-bolao-backend**:

1. Abra **Settings → Secrets and variables → Actions**.
2. Escolha **New repository secret**.
3. Nome: **BREVO_API_KEY**. Valor: sua chave de API da Brevo. Salve diretamente nessa tela.

Use a chave de API que acompanha o cabeçalho `api-key`; chaves SMTP são diferentes. O segredo não deve ser cadastrado como uma variável comum. A futura automação autorizada de implantação deverá usá-lo somente na etapa que injeta a credencial no backend em execução.

## Validar a chave de uma origem autorizada

A validação real saiu do GitHub Actions. O workflow `.github/workflows/brevo.yml` foi removido: executores hospedados têm origem de rede variável e autorizar IPs a cada execução não resolve a integração. Os testes simulados de diagnóstico continuam no CI obrigatório da API, sem chave real e sem chamadas à Brevo.

O Secret `BREVO_API_KEY` já cadastrado no GitHub permanece reservado à futura automação autorizada de implantação. Não é preciso removê-lo nem compartilhar seu valor. A validação administrativa abaixo não o extrai do GitHub: o responsável informa a chave diretamente no terminal de sua máquina.

Use Node.js 24 e o código revisado deste repositório. No PowerShell, abra a pasta do backend e execute:

```powershell
.\scripts\check-brevo.ps1
```

A chave será solicitada com entrada oculta. O comando não a grava em arquivo, no histórico ou nos argumentos do processo. O wrapper a disponibiliza ao processo Node somente durante a consulta e restaura a variável anterior ao terminar, liberando também o buffer temporário. Não coloque a chave no comando, em screenshot ou no chat.

Em outro sistema ou no futuro servidor, com `BREVO_API_KEY` já injetada no ambiente do processo por um mecanismo seguro, execute `node scripts/check-brevo.mjs`. O script recusa execução dentro do GitHub Actions. Ele consulta somente `GET https://api.brevo.com/v3/account`, não envia e-mail e descarta o corpo da resposta. Apenas `Autenticação aprovada (HTTP 200)` confirma a consulta; falhas retornam código 1.

Antes da consulta, autorize na Brevo o **IP público de saída da máquina que executará o teste**. Não use o IP privado da rede nem o IP do seu navegador quando a execução ocorre em outra máquina. Confira a origem e os eventos/notificações em **Security → Authorized IPs**. Mantenha o bloqueio de IPs desconhecidos.

Uma conexão residencial também pode mudar de IP; a autorização vale para a origem atual e precisará ser revisada se ela mudar. Para a integração operacional, a origem de saída do servidor deve ser conhecida e gerenciada. Cloudflare Tunnel publica o acesso de entrada ao backend e não fixa o IP das chamadas de saída à Brevo.

Não autorize todas as faixas do GitHub nem desative a proteção para passar no teste. Os IPs temporários do GitHub cadastrados somente para essa validação podem ser retirados após conferir que nenhuma outra integração depende deles. A infraestrutura de CI continua hospedada; não foi criado runner local ou ambiente de produção.

A consulta administrativa não altera as restrições da aplicação: desenvolvimento, CI e homologação continuam com captura SMTP/Mailpit. Autenticação e entrega real ainda estão pendentes no TB-EN-003, e injeção operacional pertence ao TB-EN-006.

Referências de rede: [IPs dos executores do GitHub](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#ip-addresses) e [segurança por IP da Brevo](https://developers.brevo.com/docs/ip-security).

## Quando a validação falhar

O script mostra somente o status HTTP e uma orientação fixa, ou uma categoria de erro de rede. Não exibe chave, cabeçalhos, corpo da resposta, dados da conta ou mensagens brutas de exceção. A resposta de `GET /v3/account` nunca é lida. Somente HTTP 200 aprova a consulta; nenhuma falha vira aprovação ou dispara repetição automática.

| Diagnóstico | Próxima ação |
| --- | --- |
| Variável ausente no processo | Usar o comando com entrada oculta ou injetar `BREVO_API_KEY` no ambiente local; o Secret do GitHub não é carregado automaticamente. |
| Formato inválido | Salvar somente o valor da chave, sem espaços, quebras de linha, aspas de comando ou cabeçalho. |
| HTTP 401 | Conferir se é uma chave de **API** ativa, não SMTP, e verificar restrições de acesso na Brevo. O status sozinho não comprova a causa. |
| HTTP 403 | Verificar permissões, estado da conta e segurança por IP na Brevo. |
| HTTP 429 | Aguardar e repetir a execução; não indica necessariamente credencial inválida. |
| HTTP 5xx | Repetir mais tarde; resposta de erro do serviço. |
| DNS, conexão, TLS ou tempo limite | Verificar rede e disponibilidade antes de trocar uma credencial. |

Para conferir a origem da chave, abra **Brevo → SMTP & API → API keys**. Se precisar substituí-la, atualize o Secret do GitHub diretamente nas configurações e informe a nova chave na próxima execução local. Não envie a chave no chat.

A Brevo pode bloquear uma chamada de um IP desconhecido mesmo com chave válida. Consulte **Security → Authorized IPs** e os eventos/notificações da conta. Preserve as restrições de segurança; não libere indiscriminadamente faixas de IP para passar no teste. A autorização precisa corresponder ao executor efetivamente usado, e uma nova execução pode usar outra origem de rede.

Execuções antigas do workflow mantêm o código antigo ao serem repetidas. Não repita esses runs para validar a chave; use o comando local acima.

Referências de diagnóstico: [chave de API](https://developers.brevo.com/docs/api-key-authentication) e [segurança por IP](https://developers.brevo.com/docs/ip-security).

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

TB-EN-003 permanece em andamento até a validação real e a injeção operacional. A consulta autenticada isolada não conclui a entrega.

Referências: [API transacional](https://developers.brevo.com/reference/send-transac-email), [primeira chamada e autenticação](https://developers.brevo.com/docs/getting-started), [Secrets do GitHub Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).
