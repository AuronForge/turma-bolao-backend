# Migrações iniciais — TB-EN-001

As duas migrações criam as sete tabelas de acesso e as 16 tabelas do domínio propostas no [discovery consolidado](https://github.com/AuronForge/turma-bolao-discovery). A entrega de schema estabelece a estrutura do banco. As nove histórias funcionais já têm runtime integrado; a revisão do protocolo transacional e de sua relação com as constraints está em [consistência](consistency.md).

## Ferramenta e aplicação local

Ferramenta fixada: dbmate 2.37.0, com migrações SQL versionadas em `db/migrations`. MariaDB local: imagem 11.4.14. O executor de migrações usa conta própria com DDL; a aplicação recebe somente SELECT, INSERT, UPDATE e DELETE.

Com os dois repositórios lado a lado e a infraestrutura configurada:

```bash
cd ../turma-bolao-infra
python scripts/local.py init
python scripts/local.py up
python scripts/local.py migrate
python scripts/local.py test-db
```

O banco persiste em volume local. O comando up sobe a base sem migrações; apps-up aplica as migrações sob lock antes de iniciar backend e frontend. Uma segunda aplicação com dbmate não reaplica versões já registradas. A ferramenta mantém sua tabela `schema_migrations` além das 23 tabelas da aplicação.

Sem Compose, também é possível executar o dbmate instalado apontando DATABASE_URL para um banco de teste preparado:

```bash
dbmate --migrations-dir db/migrations --no-dump-schema up --strict
```

Não incluir DATABASE_URL real no comando versionado ou em logs. Usar configuração local protegida ou o ambiente do processo.

## Restrições incluídas

- E-mail normalizado único para organizador e por bolão para participante.
- FKs compostas de mesmo bolão para comprovantes, jogos, snapshots e rateio.
- Reserva única de combinação por participante/bolão, independente da permanência dos jogos antigos.
- Chave idempotente única por bolão, ligada ao mesmo comprovante.
- Limite de jogos, sequência das datas publicadas e composição vigente coerente com a conferência.
- Prazos absolutos dos links/sessões, estados válidos e motivo obrigatório no cancelamento.
- Uma apuração CURRENT por bolão, parcelas vinculadas a membros da composição e classificação restrita a jogos incluídos.

O runtime valida modalidade/dezenas, normaliza contatos, aplica autenticação/propriedade, preserva snapshots e grava mudança/histórico atomicamente sob bloqueios explícitos. Essas garantias têm testes de integração; o DDL fornece FKs, unicidades e checks complementares, sem substituir os serviços ou calcular o rateio.

## Reversão e falhas

As seções down removem tabelas e dados. Usá-las somente em bancos descartáveis de desenvolvimento/teste. Em ambiente publicado, reversão exige o procedimento de migração/recuperação, backup e decisão manual já aprovados.

DDL do MariaDB tem commits implícitos: `transaction:false` está explícito e uma falha de migração pode deixar estrutura parcial. Não editar uma migração já aplicada. Corrigir com nova versão e procedimento revisado; em banco local descartável, o reset explícito dos volumes permite começar do zero. Não executar migradores simultâneos no mesmo banco. O comando local mantém um lock no checkout; publicações futuras precisam serialização no pipeline.

Não desabilitar foreign_key_checks para ocultar erros de ordem. Os ponteiros circulares são adicionados depois das tabelas e removidos antes da reversão.

## Testes de SQL

`db/tests/test_schema.py` usa Python padrão e um cliente MariaDB. Ele cria banco aleatório com prefixo `tb_schema_test_`, aplica as migrações, usa fixtures sintéticas, confere 18 casos e reverte/remove apenas esse banco.

Por padrão utiliza `mariadb --batch --skip-column-names`; conexão/credenciais podem ser configuradas pelo ambiente do cliente. Para outro executor, MARIADB_TEST_COMMAND_JSON recebe uma lista JSON de argumentos, sem shell. A infraestrutura monta essa lista automaticamente para o cliente dentro do contêiner.

Os casos exercitam integridade, escopo, reservas, versões, expiração, rollback e reversão do DDL. Não são testes HTTP, autenticação ou concorrência da aplicação. Fixtures não geram contas utilizáveis nem dados reais.

O workflow Schema executa os testes na imagem MariaDB 11.4.14 e verifica dbmate aplicar/repetir/reverter/reaplicar. O workflow API também exige lint, tipos, testes HTTP/SQL, cobertura, conformidade OpenAPI e build antes de publicar a imagem. Proteções de branches, promoção e validação dos ambientes continuam nos respectivos habilitadores.

## Referências

- [dbmate 2.37.0](https://github.com/amacneil/dbmate/tree/v2.37.0)
- [MariaDB — commits implícitos](https://mariadb.com/docs/server/reference/sql-statements/transactions/sql-statements-that-cause-an-implicit-commit)
