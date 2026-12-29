# Changelog

## Não lançado

### Adicionado

- TB-US-003: configuração de bolões próprios com histórico atômico, ETag e testes de isolamento/concorrência.

- TB-US-002: login, sessão com limite absoluto/inatividade, logout e recuperação de acesso com testes.

- TB-US-001: Cadastro público, reenvio e ativação transacional em Fastify/MariaDB, testes e imagem privada por digest.

- TB-EN-001: migrações iniciais de acesso/domínio, testes SQL e CI de schema.

- Inicialização do repositório Turma Bolão do zero.
- README com responsabilidades e referências aos quatro projetos.
- Configurações básicas de Git e editor.
- Orientações de contribuição e modelo de pull request.
- Branches `main` e `develop`.

## TB-US-009 — Apuração e rateio

- Resultado e classificação nas três modalidades; centavos exatos, pesos, parcelas e resíduo.
- Histórico preservado nas correções e invalidação por reabertura.
- Validações, isolamento, revisão observada e testes de regressão.

## TB-EN-004 — Gate de schema e API

- Publicação de imagem depende de schema e verify no mesmo workflow API.
- Schema reutilizável no mesmo commit, preservando a execução manual e os testes existentes.
- Prova controlada de falha antes da validação positiva; nenhuma migração adicional no diff final.
# Validação OpenAPI — TB-EN-005

- Gate das trocas HTTP contra os dois contratos congelados, com cobertura por operação e controles negativos.
- Cabeçalho CSRF obrigatório também na saída idempotente, conforme o contrato.


- Identificador do PNG em maiúsculas para leitura e parâmetros UUID normalizados, sem alterar a identidade persistida.
