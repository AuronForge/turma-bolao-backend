# Documentação do Turma Bolão

Solução iniciada do zero, com repositórios separados de backend, frontend, infraestrutura e E2E. O [discovery](https://github.com/AuronForge/turma-bolao-discovery) concentra as decisões e o backlog. O fluxo de implementação usa `feature/* → develop → release/* → main`, com merge commit.

- [Cadastro e ativação — TB-US-001](registration.md): endpoints, limites, configuração e verificações HTTP/transacionais.
- [Migrações e testes de SQL](migrations.md): duas versões de schema, 23 tabelas e 18 cenários de integridade.

Login/sessão/recuperação pertencem a TB-US-002. Os modelos de domínio presentes no schema ainda não representam as respectivas jornadas em runtime.
