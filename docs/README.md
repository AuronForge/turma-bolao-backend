# Documentação do Turma Bolão

## Decisões desta inicialização

- Solução iniciada do zero, sem importação do código do BolaoSena.
- Quatro repositórios na organização AuronForge: backend, frontend, infraestrutura e e2e.
- Visibilidade privada para os quatro repositórios.
- `main` como branch padrão e `develop` para integração.

## Persistência inicial

- [Migrações e testes de SQL](migrations.md).
- Duas versões de schema, 23 tabelas da aplicação e testes sintéticos de integridade.
- Contratos e modelos: [discovery em revisão](https://github.com/AuronForge/turma-bolao-discovery/pull/13).

A estrutura do banco não representa endpoints ou regras de negócio em runtime implementados.
