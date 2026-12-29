# Documentação do Turma Bolão

Solução iniciada do zero, com repositórios separados de backend, frontend, infraestrutura e E2E. O [discovery](https://github.com/AuronForge/turma-bolao-discovery) concentra as decisões e o backlog. O fluxo de implementação usa `feature/* → develop → release/* → main`, com merge commit.

- [Cadastro e ativação — TB-US-001](registration.md): endpoints, limites, configuração e verificações HTTP/transacionais.
- [Migrações e testes de SQL](migrations.md): duas versões de schema, 23 tabelas e 18 cenários de integridade.

[Login, sessão e recuperação — TB-US-002](access.md) implementam as seis operações restantes de acesso. Os modelos de domínio presentes no schema ainda não representam as respectivas jornadas em runtime.

- [Configuração dos bolões — TB-US-003](pools.md): rascunhos, validações, isolamento, histórico e concorrência.

## Apuração e rateio (TB-US-009)

[Resultado manual, demonstrativo e histórico](apportionments.md) completam as três operações restantes do domínio. Cálculo exato sobre a composição vigente, correções preservadas e invalidação por reabertura; pagamentos e comunicação manuais.

- [Gates de schema/API — TB-EN-004](ci-gates.md): dependências de publicação, prova negativa/positiva e checks emitidos.
# Validação do contrato

[Conformidade OpenAPI](openapi-conformance.md) registra o gate das 31 operações, os 47 schemas, as evidências e seus limites.

