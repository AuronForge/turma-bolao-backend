# Apuração e rateio — TB-US-009

Três operações privadas completam as 22 operações de domínio do contrato. São 31 operações ao incluir as nove de acesso. Reutilizam MariaDB, as duas migrações e os limites existentes; nenhuma dependência ou tabela foi acrescentada.

| Método | Caminho sob /api/v1/pools/{id} | Resultado |
| --- | --- | --- |
| POST | /apportionments | 201, apuração completa e X-Pool-Revision incrementado |
| GET | /apportionments | Página de resumos e X-Pool-Revision do mesmo snapshot |
| GET | /apportionments/{apportionmentId} | Dados e referências originais; validade atual |

POST exige sessão, propriedade, Origin exata, CSRF e revisão observada. Corpo estrito: compositionVersion inteiro positivo seguro, result com modalidade/dezenas e totalPrizeCents opcional. Mega-Sena aceita seis dezenas únicas de 1 a 60; Lotofácil quinze de 1 a 25; Quina cinco de 1 a 80. A modalidade deve coincidir com a do bolão. JSON até 64 KiB; 60 chamadas/minuto/IP/rota. Erros não revelam dados de outro proprietário.

O cálculo exige conferência FINALIZED e composição vigente correspondente. Bloqueia ausência de participantes elegíveis. Usa exclusivamente membros, jogos incluídos e regra congelados na composição; cancelados não são classificados nem geram peso. Faixas: Mega-Sena 4/5/6, Lotofácil 11–15, Quina 2–5. Todo jogo confirmado recebe acertos e prizeTier, inclusive null abaixo da faixa.

Valores são strings inteiras de centavos entre 0 e 999999999999999999, sem sinal, separador ou zeros à esquerda. Havendo premiados, exigir valor positivo; sem premiados, aceitar zero/omissão e registrar NO_PRIZE com parcelas e resíduo zero. Valor positivo sem premiados retorna 422 NO_PRIZE_VALUE_CONFLICT. Não consulta fonte externa nem estima automaticamente prêmios.

BigInt calcula floor(total × peso / soma dos pesos). Peso igual é um por participante/e-mail elegível; proporcional é weight_in_games congelado. Todos os elegíveis recebem parcela, inclusive sem jogo premiado. Total menos parcelas é o resíduo do organizador. Sua eventual participação regular já está na composição e não gera cota extra. O identificador de algoritmo persistido é integer-floor-v1.

A operação compartilha lock/revisão com conferência e pagamentos, revalida sessão/tempo após espera e grava apuração, parcelas, classificações, ponteiro e APPORTIONMENT_CREATED na mesma transação. Correção marca a anterior CURRENT como SUPERSEDED, guarda sucessor/horário e preserva entradas e saídas. Reabertura marca somente CURRENT como INVALIDATED; nova finalização exige a nova versão. Falha em qualquer gravação desfaz tudo, incluindo a validade anterior.

Consulta detalhada lê snapshots persistidos, sem recalcular. Lista por created_at/id decrescentes com cursor opaco vinculado a proprietário e bolão; padrão 20, máximo 100. Empates de horário mantêm paginação estável por ID. CURRENT é identificado pela validade/ponteiro, não inferido da posição. Correção e reabertura mudam a validade, preservando resultado, composição, valores, pesos, parcelas e classificações originais.

## Validação

37 casos MariaDB adicionais cobrem todas as faixas, exclusão de cancelados, agrupamento por e-mail, ambos os modelos, organizador participante sem duplicação, participante sem jogo premiado, resíduo zero/positivo, teto exato, Sem premiação, bloqueios, entrada inválida, histórico, paginação com horários iguais, isolamento/sessão/CSRF/revisão, cálculo concorrente, disputa com reabertura e rollback em cinco pontos de gravação. CI executa as aplicações sobre MariaDB 11.4.14.

Pagamentos dos prêmios, comprovação do resultado e comunicação seguem manuais.
