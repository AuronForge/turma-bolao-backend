# Gates de publicação — TB-EN-004

O workflow API concentra as validações que autorizam publicar uma imagem privada no GHCR:

| Job | Verificações | Executor |
| --- | --- | --- |
| schema / schema | Integridade SQL, reversão e ciclo dbmate aplicar/repetir/reverter/reaplicar | GitHub ubuntu-24.04, MariaDB 11.4.14 descartável |
| verify | npm ci, lint, tipos, 300 testes, quatro métricas de cobertura com mínimo de 85% e build | GitHub ubuntu-24.04, MariaDB 11.4.14 descartável |
| image | Build/publicação privada e exportação do digest, somente após sucesso dos dois jobs acima | GitHub ubuntu-24.04 |

schema.yml é reutilizável por workflow_call e conserva workflow_dispatch para diagnóstico manual isolado. API chama o arquivo do mesmo commit com `uses: ./.github/workflows/schema.yml`. Não há outro gatilho de PR no schema, evitando validar o mesmo schema duas vezes. `image.needs: [schema, verify]` impede a publicação quando qualquer dependência falha, é cancelada ou ignorada. Uma execução manual de API mantém os mesmos gates; executar Schema sozinho não publica imagem.

As permissões gerais permanecem contents:read. Somente image recebe packages:write, e o bloqueio de publicação para PRs originados em forks é preservado. Jobs de PR não usam runner local de deploy. O registro de imagem e a retenção de evidências permanecem os existentes.

## Validação do encadeamento

A prova negativa foi executada em commit temporário da própria branch de trabalho. Uma migração de teste fazia `SELECT 1` na subida e recusava intencionalmente a reversão com SIGNAL SQLSTATE 45000. O resultado esperado é verify aprovado, schema reprovado e image ignorado. O arquivo é removido no commit final: o diff para develop não inclui migração de produto nem alteração de aplicação, banco ou regras de negócio.

A prova positiva usa somente as duas migrações reais e exige sucesso dos 18 testes SQL, dos 300 testes da API e do build. As datas dos jobs e o digest publicado permitem verificar que image começou depois do término bem-sucedido de schema e verify. IDs, commits e conclusões observadas estão no [registro da revisão](https://github.com/AuronForge/turma-bolao-discovery/blob/main/docs/entregas/revisao-habilitadores-2026-12-28.md).

## Limites e próximos controles

Este gate comprova elegibilidade para gerar a imagem do backend. A combinação de frontend/backend/infra ainda precisa ser selecionada e passar pelo E2E antes de promover ambientes. Não altera automaticamente a combinação fixada no E2E nem executa deploy.

Os nomes dos checks de schema mudam da execução independente para `schema / schema` dentro de API. Antes de configurar required checks, usar esses nomes efetivamente emitidos. A revisão identificou develop sem proteção nos quatro repositórios de implementação e squash/rebase ainda disponíveis. O TB-EN-004 permanece em andamento até definir/aplicar proteções compatíveis com o plano GitHub e o fluxo aprovado por merge commit. O conector usado nesta entrega não realizou alterações administrativas.

Referências primárias: [reutilização de workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows) e [dependências entre jobs](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds).
