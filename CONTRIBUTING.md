# Como contribuir

## Fluxo de trabalho

1. Atualize `develop` antes de iniciar uma história.
2. Crie uma branch `feature/<id-da-historia>-<descricao>`, usando o identificador e o nome da história correspondente.
3. Faça commits pequenos e claros; utilize prefixos como `feat:`, `fix:`, `docs:`, `test:` e `chore:`.
4. Abra um pull request para `develop`, relacionando a história e descrevendo a mudança e sua validação.
5. Use `release/<versao>` para preparar entregas e promover para `main`. Hotfix parte de `main`, com PR para `main` e PR para `develop`.
6. Integre todos os PRs por merge commit. Atualize PR existente do mesmo trabalho antes de abrir outro.

`main` é a branch padrão. A base inicial existe em `main` e `develop`. Proteções, revisões obrigatórias e checks ainda não foram configurados; o fluxo descrito é uma orientação de trabalho.

## Validação

Documente comandos e resultados. Para schema, siga [docs/migrations.md](docs/migrations.md) e execute `python db/tests/test_schema.py` com cliente/banco descartável configurado, ou `python scripts/local.py test-db` no infra. O workflow Schema valida a imagem de banco selecionada. O workflow API executa lint, tipos, build, testes unitários e integração MariaDB com cobertura mínima de 85% em cada métrica. Veja [docs/registration.md](docs/registration.md) para os comandos e as variáveis do banco descartável.

Mudanças funcionais devem incluir validação compatível com seus riscos. Testes e cenários E2E devem utilizar dados sintéticos e ambientes de desenvolvimento ou teste.

## Configuração

Mantenha segredos e dados reais de participantes fora do Git. Exemplos de configuração devem conter apenas valores fictícios. Atualize a documentação quando uma mudança afetar contratos, configuração ou operação.
