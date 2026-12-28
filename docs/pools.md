# Configuração de bolões — TB-US-003

GET/POST /api/v1/pools, GET/PATCH /api/v1/pools/{poolId} e GET /api/v1/pools/{poolId}/history.

Rascunhos podem ser incompletos; proprietário e estado são obtidos pelo servidor. Configuração, revisão e histórico pertencem à mesma transação. Sessão/versão/CSRF são revalidados sob o lock da conta/sessão antes da escrita, serializando com logout e redefinição de senha. Listagem, detalhe, histórico e escrita filtram pelo proprietário; recurso alheio usa o mesmo 404 do inexistente.

Valores monetários são strings de centavos de até 18 dígitos, sem ponto flutuante. Instantes RFC 3339 com offset são convertidos para UTC. Datas presentes devem respeitar envios <= pagamento < sorteio, inclusive no rascunho. WhatsApp preserva a apresentação e compara os dígitos sem máscara, exigindo DDD. Há limite de 1 a 10 jogos por envio e validação estrita das modalidades/campos.

GET/PATCH retornam ETag forte da representação e X-Pool-Revision. PATCH exige If-Match exato: ausente 428, divergente/fraco/lista/wildcard 412. Não há repetição automática. PATCH vazio é recusado; valores já iguais após normalização preservam revisão/histórico.

Após abertura, campos fixos são recusados mesmo quando enviados com o mesmo valor. Descrição/instruções continuam editáveis; sorteio/WhatsApp e prorrogação válida geram histórico e aviso na mesma transação. Prorrogação exige OPEN, prazo atual ainda não vencido e novo prazo posterior, sem alterar pagamento ou reabrir CLOSED. Abertura, página pública e materialização do encerramento automático são TB-US-004; os estados publicados são exercitados por fixtures MariaDB nesta história.

Paginação por cursor, limitada a 100 itens (padrão 20). Cursores são validados e vinculados ao proprietário/recurso, sem conferir autorização por si. Histórico é privado e ordenado por revisão. Configuração aceita até 64 KiB de JSON; acesso permanece em 16 KiB. O limite técnico adicional do domínio é 60 requisições/minuto/IP/rota, em memória.

Validação: npm ci, npm run lint, npm run typecheck, RUN_DB_TESTS=1 com TEST_DB_URL em banco MariaDB descartável, npm run test:coverage e npm run build. O CI mantém o gate de 85% em cada métrica e publica a imagem privada após aprovação. Não há nova migração nem implantação de ambiente neste recorte.
