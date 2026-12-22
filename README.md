# Turma Bolão — Backend

API e regras de negócio da plataforma. Produto da AuronForge para gestão de bolões.

## Estado atual

Repositório privado iniciado do zero. Esta entrega contém apenas a base documental e as configurações de versionamento. A aplicação, a stack, os comandos de execução e os pipelines serão definidos e implementados em etapas posteriores.

## Responsabilidades previstas

- Disponibilizar contratos de API para os consumidores da solução.
- Implementar autenticação, autorização e isolamento dos dados de cada organizador.
- Concentrar regras de bolões, participações e confirmação manual de pagamentos.
- Gerenciar persistência, migrações e testes do backend.

As responsabilidades acima orientam a separação dos projetos; não representam funcionalidades já implementadas nem uma baseline funcional aprovada.

## Repositórios da solução

| Repositório | Responsabilidade |
| --- | --- |
| [turma-bolao-backend](https://github.com/AuronForge/turma-bolao-backend) | API e regras de negócio da plataforma. |
| [turma-bolao-frontend](https://github.com/AuronForge/turma-bolao-frontend) | Interface web para participantes e organizadores. |
| [turma-bolao-infra](https://github.com/AuronForge/turma-bolao-infra) | Configuração de ambientes e operação da solução. |
| [turma-bolao-e2e](https://github.com/AuronForge/turma-bolao-e2e) | Testes ponta a ponta da solução integrada. |

## Desenvolvimento

```bash
git clone https://github.com/AuronForge/turma-bolao-backend.git
cd turma-bolao-backend
git switch develop
```

Ainda não há aplicação executável, dependências, testes automatizados ou deploy configurados. A escolha das tecnologias e da hospedagem faz parte da próxima etapa.

## Branches

- `main`: referência estável; branch padrão do repositório.
- `develop`: integração do desenvolvimento.
- `feature/<id-da-historia>-<descricao>`: trabalho associado a uma história, criado a partir de `develop`.
- `release/<versao>`: preparação de uma entrega, quando necessária.
- `hotfix/<id>-<descricao>`: correções urgentes, quando necessárias.

Nesta inicialização foram criadas apenas `main` e `develop`. Consulte [CONTRIBUTING.md](CONTRIBUTING.md) e [docs/README.md](docs/README.md).
