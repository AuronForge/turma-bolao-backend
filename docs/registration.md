# Cadastro e ativação — TB-US-001

Implementa POST /api/v1/auth/registrations, /activation-requests e /activations. Login e recuperação são TB-US-002.

- Nome/e-mail/senha/confirmacão validados; senha de 8 a 64 pontos de código, maiúscula Unicode, número e pontuação ASCII.
- Argon2id por biblioteca estabelecida (64 MiB, três passagens, paralelismo 1). A senha nunca é normalizada ou persistida em claro.
- Conta pendente e link de 24 horas/uso único; reenvio troca a geração somente de ativação, sem modificar nome ou credenciais existentes.
- Contadores transacionais por e-mail normalizado/finalidade: 60 segundos e cinco solicitações aceitas por hora. Incluem endereços desconhecidos.
- Proteção adicional desta implementação: 30 solicitações por minuto/IP/rota, em memória por processo. É parâmetro técnico do MVP; a política por endereço permanece no banco.
- Limites por IP atrás do gateway usam um único hop confiável. O gateway sobrescreve X-Forwarded-For; backend não publica porta externa. Não expor a API diretamente com TRUST_PROXY_HOPS=1.
- Resposta 202 genérica é enviada antes da entrega SMTP, com piso de resposta de 200 ms; logs só contêm código, método, status e requestId. Falha SMTP preserva cadastro e permite reemissão explícita.
- Tokens são aleatórios, armazenados em digest e enviados no fragmento da URL. A ativação é POST explícito e não inicia sessão.
- Ativação e histórico são atômicos, inclusive sob consumo simultâneo.

## Configuração

Node 24; npm ci, npm run lint, npm run typecheck, npm test e npm run build. npm run test:coverage exige RUN_DB_TESTS=1 e TEST_DB_URL de um MariaDB descartável com permissão de criar bancos de teste. O workflow API fornece esse ambiente e exige 85% separadamente em linhas, instruções, funções e branches.

ADDRESS_KEY_SECRET deve ser um segredo estável de 32 bytes em hexadecimal, igual entre réplicas/reinicializações; não rotacioná-lo sem tratar os contadores. APP_ORIGIN deve ser origem HTTPS sem barra final. Ambientes local/CI/homologation aceitam apenas SMTP local de captura; produção exige credenciais e TLS.

GET /api/v1/health verifica tabela de contas. Nenhum endpoint de gestão/login é fornecido por esta história. O serviço executa com as permissões DML da conta tb_app; migrações continuam separadas.

A imagem inclui as migrações para testes da combinação exata. O workflow publica imagem privada por SHA e exporta a referência por digest; esse build não publica ambientes.
