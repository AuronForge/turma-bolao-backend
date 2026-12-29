# Acesso e recuperação — TB-US-002

Implementa as seis operações restantes do contrato de acesso: login, consulta da sessão, atividade, logout, pedido de recuperação e consumo da recuperação.

- Cookie __Host-tb_session: Secure, HttpOnly, SameSite=Lax, Path=/, sem Domain. Segredo aleatório de 32 bytes, persistido somente em digest; validade absoluta de uma hora e inatividade de 30 minutos, sem renovação do limite absoluto.
- Consulta não registra atividade. Atividade exige origem e X-CSRF-Token da sessão, revalidada sob locks de conta/sessão. Logout revoga e registra histórico atomicamente. Origin e um X-CSRF-Token não vazio são obrigatórios inclusive com sessão já inválida; nesse caso o cabeçalho não precisa corresponder à sessão inexistente e a limpeza do cookie continua idempotente.
- A quinta falha em 15 minutos pausa o endereço por 15 minutos. Falhas contam inclusive sem conta ativa; bloqueios não se prolongam por tentativas recusadas. Sucesso/fim da pausa reiniciam a contagem. Hash/verificação Argon2id ficam fora do lock, com hash/versão/estado relidos ao confirmar o login.
- Recuperação mantém resposta genérica, limites de 60 segundos/cinco por hora independentes da ativação e captura SMTP em testes. Link de 30 minutos, uso único e geração por finalidade.
- Redefinição atualiza senha/versão, consome link, revoga todas as sessões e grava histórico na mesma transação. Não inicia sessão.

Node 24 e comandos de validação em CONTRIBUTING.md. RUN_DB_TESTS=1 e TEST_DB_URL habilitam a integração MariaDB e a cobertura mínima de 85% em cada métrica. Os testes usam contas sintéticas e banco descartável. As migrações existentes já atendem à história; nenhuma migração é alterada.

A interface e os testes ponta a ponta são entregues nos repositórios correspondentes. Gestão de bolões é TB-US-003; não há publicação de ambiente nesta entrega.
