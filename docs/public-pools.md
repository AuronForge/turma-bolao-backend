# TB-US-004 — Abertura e condições públicas

POST `/api/v1/pools/{poolId}/opening` exige sessão, Origin, CSRF e `X-Pool-Revision` positivo/seguro. Configuração obrigatória completa; envios <= pagamento < sorteio. Não há antecedência mínima. Abrir com prazo atingido grava abertura e encerramento automático atomicamente, sem janela adicional.

POST `/api/v1/pools/{poolId}/submission-closure` antecipa o encerramento definitivo. DRAFT e CLOSED recusam nova abertura/encerramento com conflito. Não finaliza a conferência. Esse pré-requisito da TB-US-008 é entregue aqui para validar a manutenção da página após fechamento.

GET `/api/v1/public/pools/{publicCode}` não exige sessão e retorna somente condições, estado, aceitação e avisos. Rascunho/desconhecido retornam o mesmo 404; nenhum proprietário, histórico privado ou participação é exposto. Respostas são no-store; limite técnico 60/minuto/IP/rota.

A API materializa o prazo sob lock do bolão em consultas públicas/privadas (detalhe, lista e histórico) e antes de alterações/ações. O evento SYSTEM SUBMISSIONS_EXPIRED é único, com instante efetivo igual ao prazo e instante de gravação separado. Não depende de job. O relógio e a sessão são revalidados após obter o lock do bolão, incluindo espera que atravesse o prazo. Falha técnica reverte estado/histórico juntos. Uma ação com versão anterior ao fechamento é recusada com STALE_VERSION (PATCH 412, ações 409), informa X-Pool-Revision e preserva o fechamento de sistema já gravado; não grava a ação solicitada.

Abertura e encerramento manual também usam revisão/histórico atômicos. Configurações fixadas seguem a TB-US-003. Alterações permitidas de sorteio, contato e prorrogação publicam avisos; prorrogação só antes do prazo e com recebimento aberto. Nenhuma alteração reabre CLOSED.

Testes MariaDB cobrem configuração incompleta, igualdade/instante exato, expiração observada pelas diferentes leituras, ações concorrentes, isolamento/CSRF, avisos, conflito durável e rollback de histórico. Executar `RUN_DB_TESTS=1 TEST_DB_URL=mysql://... npm run test:coverage`; CI usa MariaDB 11.4.14 e mantém cobertura mínima de 85% em cada dimensão.
