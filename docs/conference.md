# TB-US-008 — Conferência e composições versionadas

Quatro operações privadas usam o contrato existente: POST /pools/{poolId}/conference/finalizations, POST /conference/reopening, GET /compositions e GET /compositions/{version}, sob /api/v1. Mantêm sessão, propriedade, Origin/CSRF nas escritas, revisão observada, JSON de 64 KiB e limite técnico de 60/minuto/IP/rota. Ações aceitam corpo ausente ou objeto vazio. Nenhuma migração/dependência nova.

Finalizar exige CLOSED, CHECKING e ausência de PENDING. ENTRIES_NOT_CLOSED orienta encerrar os envios; PENDING_PARTICIPATIONS orienta resolver a lista privada. Sob lock do agregado, grava próxima versão, membros elegíveis, todos os comprovantes confirmados/cancelados, jogos, revisão e CONFERENCE_FINALIZED na mesma transação. Cancelados ficam no snapshot para explicar exclusão, sem elegibilidade ou peso. weightInGames soma jogos confirmados de cada e-mail; a regra de rateio também é congelada. Ausência de confirmados é permitida, sem cálculo financeiro.

Snapshots são consultados exclusivamente nas tabelas de composição, sem reconstrução pelas situações atuais. Resumo e jogos originais são preservados. Listagem ordena versão decrescente, com cursor vinculado ao proprietário/bolão, padrão 20 e máximo 100. Cabeçalhos X-Pool-Revision e os dados de cada resposta vêm da mesma transação. Versão inexistente retorna 404, inclusive de outro bolão.

Reabrir exige FINALIZED e revisão atual. Grava CONFERENCE_REOPENED e invalida a apuração CURRENT, preservando valor, resultado, parcelas e composições anteriores. Limpa ponteiros vigentes, mantém contador e CLOSED. Nova finalização incrementa a versão. Apuração ainda não é criada nesta história: a invalidação é testada com fixture representativa para o fluxo seguinte.

As alterações compartilham locks e revisão com participação/pagamento/cancelamento. A primeira gravação prevalece. Prazo é reavaliado depois da espera pelo lock: se fechamento automático for materializado pela ação, somente o evento do sistema é confirmado e a ação exige recarga/revisão. Erros lançados na alteração, snapshot ou histórico desfazem toda a operação, incluindo invalidação. GETs também materializam o encerramento quando necessário.

Testes MariaDB cobrem snapshots com cancelados, pesos por e-mail, duas regras, versão vazia, reabertura, preservação histórica, apuração invalidada, paginação/isolamento, sessão/CSRF/Origin, prazo/espera por lock, concorrência e falhas em cada tabela da finalização e reabertura.
