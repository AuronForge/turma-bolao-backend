# TB-US-005 — Participação pública e comprovante PNG

POST `/api/v1/public/pools/{publicCode}/participations` recebe somente participante (nome, WhatsApp com DDD, e-mail) e jogos. Não exige login. Origin exata, Idempotency-Key UUID v4 e X-Receipt-Secret de 43 caracteres base64url são obrigatórios; JSON até 64 KiB e limite técnico de 30 requisições/minuto/IP/rota.

Mega-Sena: seis dezenas de 1 a 60; Lotofácil: quinze de 1 a 25; Quina: cinco de 1 a 80. Números inteiros/distintos, jogos distintos por envio e limite configurado de um a dez. O servidor calcula o total em BigInt a partir do preço fixado; total acima do teto técnico de 18 dígitos é recusado antes da escrita.

A transação bloqueia o bolão e resolve replay antes de prazo/validação/combinações. Chave existente exige o segredo correto, depois compara SHA-256 da representação canônica v1 (chaves de objetos ordenadas; arrays/textos originais preservados). Mesmo corpo retorna o recibo original com 200, inclusive após fechamento/cancelamento/finalização; corpo diferente retorna 409 IDEMPOTENCY_CONFLICT. Segredo incorreto ou comprovante fora do escopo retorna 404 genérico. Credenciais ficam somente em digest no banco; nunca em URL, imagem ou logs.

Chave nova exige OPEN e relógio após obtenção do lock anterior ao prazo. Vencimento grava o fechamento de sistema mesmo quando o novo envio é recusado. Participante agrupado por trim/minúsculas do e-mail no bolão, sem remover pontos/sufixos +; originais preservados no comprovante. Primeiro nome após trim e dígitos do telefone são a referência; divergências posteriores são aceitas/sinalizadas e exigirão conferência na TB-US-006.

Jogos reservam a combinação canônica ordenada para o participante no bolão enquanto pendentes/confirmados. E-mails/bolões diferentes são independentes. Cancelamento futuro libera reservas; o recibo original permanece. Participante, recibo, jogos, reservas, chave/segredo em digest, revisão e evento PARTICIPATION_SUBMITTED são gravados atomicamente. Não há edição pública dos jogos nem busca por e-mail.

POST `/api/v1/public/pools/{publicCode}/receipts/{receiptId}/image` exige Origin e o segredo específico e usa somente o resumo imutável. Retorna PNG no-store e nome de arquivo com o ID. Falha de imagem retorna 503 IMAGE_GENERATION_FAILED, sem desfazer o envio. Outra tentativa renderiza o mesmo recibo, sem criar participação nem consultar situação financeira atual.

Renderização com sharp 0.35.6 e fontes DejaVu instaladas no contêiner. Texto Pango escapado, quebra por palavra/caractere sem hifenização automática (preservando e-mails/identificadores) e largura de 1080 px. PNG inclui dados/ID, concurso/modalidade, jogos, total, regra de rateio, Pix/favorecido, prazo e instruções. Horários usam explicitamente America/Sao_Paulo. A imagem não contém segredo; botão de contato na interface usa o WhatsApp público atualizado, separado do snapshot.

Verificação: testes reais MariaDB de replay/concorrência, duplicidade, isolamento, divergência, prazo e rollback; geração/legibilidade com um e dez jogos nas três modalidades. Pipeline mantém gate de 85% nas quatro métricas. Conferência/cancelamento/composição/rateio continuam nas histórias seguintes.

## Leitura do identificador

O UUID do comprovante é apresentado em maiúsculas no PNG para distinguir melhor letras e números. Seu valor persistido e o JSON permanecem canônicos em minúsculas. Parâmetros UUID de bolão, código público, comprovante e apuração são normalizados para minúsculas antes de consultar o banco. Cookies, CSRF e segredos não recebem essa transformação. O identificador impresso pode ser usado na API sem depender da caixa.
