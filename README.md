# Turma Bolão — Backend

API e regras de negócio da plataforma. Produto da AuronForge para gestão de bolões.

## Estado atual

Primeira base executável de persistência: duas migrações SQL para 23 tabelas, testes de integridade e workflow de schema. Stack aprovada: Node.js/Fastify e MariaDB. Cadastro e ativação do organizador estão implementados em Fastify, com limites, entrega SMTP e testes transacionais. Veja [Cadastro e ativação](docs/registration.md).

## Responsabilidades previstas

- Disponibilizar contratos de API para os consumidores da solução.
- Implementar autenticação, autorização e isolamento dos dados de cada organizador.
- Concentrar regras de bolões, participações e confirmação manual de pagamentos.
- Gerenciar persistência, migrações e testes do backend.

As responsabilidades orientam a separação dos projetos. A implementação desta entrega está delimitada abaixo; o [discovery consolidado](https://github.com/AuronForge/turma-bolao-discovery) orienta os contratos e as próximas histórias.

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

Consulte [Migrações e testes](docs/migrations.md) para aplicar a estrutura em banco local, executar os 18 casos SQL e entender a reversão. A conta da aplicação não executa DDL. O cadastro/ativação está disponível; login, sessão e recuperação também estão implementados na [TB-US-002](docs/access.md). A [configuração de bolões e seu histórico](docs/pools.md) também estão implementados. A [abertura e página pública](docs/public-pools.md) estão implementadas na TB-US-004, incluindo encerramento definitivo dos envios. A [participação pública e o comprovante PNG](docs/participation.md) estão implementados na TB-US-005. A [conferência de pagamentos](docs/payments.md) implementa consulta privada, revisão de divergências e confirmação/recusa de atrasos. A API de cancelamento foi antecipada para a recusa; sua interface geral, composição, rateio e preparação de produção continuam nas próximas entregas.

## Branches

- `main`: referência estável; branch padrão do repositório.
- `develop`: integração do desenvolvimento.
- `feature/<id-da-historia>-<descricao>`: trabalho associado a uma história, criado a partir de `develop`.
- `release/<versao>`: preparação de uma entrega, quando necessária.
- `hotfix/<id>-<descricao>`: correções urgentes, quando necessárias.

O fluxo usa merge commit em todos os PRs; trabalho novo parte de `develop` e atualiza o PR aberto da mesma história. Consulte [CONTRIBUTING.md](CONTRIBUTING.md) e [docs/README.md](docs/README.md).

## Conferência e composições (TB-US-008)

A API privada finaliza conferências somente com envios encerrados e todos os comprovantes resolvidos. Cada finalização cria um snapshot completo e numerado; cancelados explicam exclusões sem gerar elegibilidade/peso. Reabertura explícita preserva versões, invalida apuração vigente e não reabre envios. Consultas privadas leem as versões congeladas. Veja [Contrato e validação](docs/conference.md). Apuração financeira está implementada na TB-US-009.

## Apuração e rateio (TB-US-009)

[Resultado manual, demonstrativo e histórico](docs/apportionments.md) completam as três operações restantes do domínio. Cálculo exato sobre a composição vigente, correções preservadas e invalidação por reabertura; pagamentos e comunicação manuais.

## Publicação de imagens

O [gate de schema e API](docs/ci-gates.md) aguarda as duas validações no mesmo workflow antes de publicar a imagem privada. A revisão dos demais critérios do TB-EN-004 permanece no discovery.

## Revisão de contratos e dados (TB-EN-001)

O [protocolo de consistência](docs/consistency.md) registra a relação entre autorização, bloqueio do bolão, visibilidade dos dados confirmados, relógio após esperas e rollback. Os testes de regressão usam MariaDB real; a revisão cruzada das nove jornadas fica registrada no discovery. A preparação de homologação/produção permanece nos habilitadores operacionais.


## E-mail de produção — TB-EN-003

A [integração Brevo por API](docs/brevo-api.md) preserva a captura Mailpit nos testes e documenta o Secret BREVO_API_KEY nas Actions do GitHub, a validação manual de autenticação e a injeção ainda necessária no servidor.
