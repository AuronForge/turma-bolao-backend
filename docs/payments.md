# TB-US-006 — Conferência privada de pagamentos

Cinco operações: GET /api/v1/pools/{poolId}/participations; GET /{receiptId}; POST /{receiptId}/contact-review, /payment-confirmation e /cancellation (todos sob o primeiro caminho). Consultas e ações são do proprietário autenticado; alterações exigem Origin, CSRF e X-Pool-Revision positivo/seguro. JSON até 64 KiB, limite técnico 60/minuto/IP/rota e respostas no-store.

A listagem usa paginação estável issued_at/id (20, máximo 100) e cursor vinculado ao organizador/bolão. Cada resposta usa um snapshot transacional do agregado; cabeçalho X-Pool-Revision e poolRevision da página coincidem. Detalhe/ações retornam somente PrivateParticipation e a revisão no cabeçalho. Dados originais e situação atual são separados; não retornam segredo/chave de recibo.

Sessão/propriedade são revalidadas sob lock de conta/sessão e agregado. Revisão desatualizada retorna 409 STALE_VERSION sem repetir a ação; fechamento de relógio pode ser materializado e persistir independentemente dessa recusa. CLOSED permite continuar conferindo. FINALIZED exige reabertura explícita futura antes de qualquer mudança.

Conferência de contato exige PENDING com divergência e observação não vazia até 2000 caracteres. Registra responsável/horário e CONTACT_REVIEWED, sem reescrever contatos nem confirmar pagamento. Revisões adicionais antes de confirmar preservam o histórico; a última observação é determinada pela revisão do agregado, inclusive com horários iguais.

Confirmação exige PENDING, declaração fullAmountReceived=true e paidAt RFC 3339 com offset. Não existe registro de pagamento parcial. Contato divergente exige revisão anterior. Pontual significa paidAt <= prazo fixado, mesmo quando conferido depois; atraso exige acceptLatePayment=true e decisão ACCEPT no histórico. Não muda prazos nem reabre envios.

Recusar atraso usa a API de cancelamento antecipada da TB-US-007: exige motivo até 2000 caracteres e latePaymentRejected=true. Cancela com responsável/horário, registra REJECT e libera somente reservas daquele comprovante; não devolve dinheiro automaticamente. A API também comporta cancelamento geral de pendente/confirmado com motivo, para a próxima história de interface. Não altera os jogos/originais ou os demais comprovantes. Cancelamento geral preserva eventual decisão anterior de atraso.

Alteração, revisão, histórico, revisão de contato e liberação de reservas são atômicos. Confirmação/cancelamento concorrentes aceitam apenas a primeira versão válida. Testes MariaDB verificam propriedade/filhos, esquema, datas/atrasos, revisão de divergência, concorrência, cursores, finalização por fixture, rollback e preservação do recibo original. Não há conciliação bancária nem upload de comprovante bancário.
