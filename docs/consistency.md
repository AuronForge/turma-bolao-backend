# Consistência transacional — TB-EN-001

Revisão do runtime MariaDB 11.4.14, com InnoDB, duas migrações e 23 tabelas da aplicação. O contrato de transporte continua sendo os dois OpenAPI congelados em `test/contracts/sources.json` (31 operações e 47 schemas). Não há mudança de regra de negócio ou migração nesta correção.

## Leitura após autorização

Uma transação autenticada primeiro descobre a conta pela sessão e depois bloqueia conta, sessão e bolão. No isolamento padrão REPEATABLE READ, a descoberta pode estabelecer um snapshot anterior a um envio público concorrente. O SELECT FOR UPDATE do bolão encontra a revisão atual, mas as consultas comuns de comprovantes/histórico continuam vendo o snapshot anterior. Assim, o cabeçalho de revisão pode estar atualizado enquanto os dados estão antigos; uma finalização também pode deixar de enxergar um comprovante pendente.

`MysqlActivationRepository.transaction` executa `SET TRANSACTION ISOLATION LEVEL READ COMMITTED` antes de começar cada unidade. O comando vale somente para a próxima transação, sem alterar o padrão global ou da sessão emprestada pelo pool. Cada SELECT comum passa a enxergar os commits anteriores à própria consulta.

READ COMMITTED sozinho não protege invariantes. Os caminhos de escrita mantêm a serialização explícita:

| Caminho | Ordem e proteção |
| --- | --- |
| Solicitação de e-mail/login | Subject do endereço/finalidade, depois conta; eventos e decisão de limite são gravados sob o subject |
| Ativação/redefinição | Descoberta por digest; conta e link relidos com FOR UPDATE; consumo, estado e auditoria juntos |
| Sessão e gestão | Descoberta por digest; conta, sessão e então bolão; revalidar credenciais/revogação antes de operar |
| Envio público | Bolão, grupo e filhos; não adquirir a conta do organizador depois do bolão |
| Conferência/apuração | Sob o mesmo bloqueio do bolão: revisar pré-condições, copiar/ler composição, gravar versões/ponteiros/revisão/histórico |

Todos os escritores da aplicação para comprovantes, jogos, reservas, composição e apuração adquirem o bloqueio do bolão. Após esse bloqueio, os SELECTs dos filhos enxergam o estado confirmado e nenhum outro escritor do mesmo agregado pode alterá-lo até commit/rollback. FKs e unicidades continuam como barreira adicional. Escrita SQL externa sem esse protocolo não é suportada.

Listar bolões não constitui um snapshot global de todos os bolões entre páginas. Listagens usam cursores com escopo e desempate, e cada agregado acessado é validado com seu proprietário. O comprovante original é imutável; recuperar/renderizar não depende do estado de pagamento atual.

## Relógio depois dos bloqueios

O relógio do repositório é consultado após adquirir os bloqueios usados para decidir validade: subject, conta, link e sessão. Esperar por outra transação não permite consumir um link já vencido, renovar uma sessão vencida nem criar uma sessão com início anterior à decisão de login. O repositório de domínio compartilha esse relógio e mantém a checagem de prazo após bloquear o bolão.

Em runtime, o relógio padrão é o do servidor; testes injetam o mesmo relógio controlado no HTTP e nos repositórios. A validade continua estrita (`agora < limite`): ativação 24 horas, redefinição 30 minutos, sessão 30 minutos de inatividade ou uma hora absoluta. O login cria um novo início; atividade nunca estende o vencimento absoluto.

## Atomicidade e efeitos externos

- Exceções desfazem alteração, filhos e histórico; commit ocorre antes de responder sucesso.
- Encerramento automático é uma ação de sistema: o retorno explícito de conflito pelo repositório permite confirmar apenas o encerramento e recusar a ação original. Uma exceção inesperada, inclusive ao persistir histórico, continua causando rollback.
- Replay exige a mesma chave, segredo e corpo canônico. Unicidade e o bloqueio do bolão impedem dois envios/reservas para a mesma operação.
- Cancelar libera somente as reservas daquele comprovante. Jogos e recibo original permanecem; composição e apuração usam cópias versionadas.
- PNG e SMTP ficam fora da transação de negócio. Falha do PNG permite regenerar; aceitação SMTP não certifica entrega final. Nenhuma repetição automática de transação repete efeitos externos.
- Falhas de banco/deadlock voltam como erro sanitizado e provocam rollback; uma repetição explícita revalida revisão e idempotência. Não há sucesso otimista nem repetição cega de ações.

## Regressões reproduzíveis

`test/consistency.integration.test.ts` usa MariaDB real e rotas HTTP com validação OpenAPI. Uma barreira de agendamento após as leituras reais de sessão permite um envio público confirmar antes do bloqueio privado do bolão. Ela não substitui SQL, autorização ou transações. Os casos verificam lista, histórico e recusa de finalização com pendente, preservando revisão/estado e ausência de snapshot/histórico parcial.

Os casos de expiração mantêm a conta bloqueada por outra conexão e aguardam a transação correspondente em LOCK WAIT no INNODB_TRX antes de avançar o relógio. Validam os limites de inatividade e absoluto e os dois tipos de link, sem depender de um sleep para ordenar transações. Essa introspecção pertence exclusivamente ao teste com banco descartável e usuário de CI; a aplicação não precisa de permissão para consultar essas tabelas de diagnóstico.

As suítes existentes continuam cobrindo isolamento, conflitos ETag/revisão, idempotência concorrente, falhas por trigger, versões imutáveis e cálculo em inteiros. O workflow API exige schema e verificação aprovados antes da imagem.

## Limites operacionais

Não alterar migrações já aplicadas. DDL pode produzir commit implícito; backups, serialização de migrações, compatibilidade de retorno e restauração medida continuam no TB-EN-006. Se houver binlog, READ COMMITTED exige configuração compatível (ROW ou MIXED; não STATEMENT). Esta revisão não provisiona ou certifica homologação/produção.

Referências: [MariaDB — SET TRANSACTION](https://mariadb.com/docs/server/reference/sql-statements/administrative-sql-statements/set-commands/set-transaction), [migrações](migrations.md), [gate OpenAPI](openapi-conformance.md).
