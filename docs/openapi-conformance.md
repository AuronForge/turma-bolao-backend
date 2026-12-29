# Conformidade OpenAPI — TB-EN-001/005

`npm run test:contract` executa a suíte completa com MariaDB descartável, mantém o gate de cobertura de 85% nas quatro métricas e gera `coverage/openapi.json`. O job `verify` exige esse comando antes do build. A publicação da imagem continua dependendo de `schema / schema` e `verify`.

## Contratos e escopo

Os dois documentos OpenAPI 3.1.2 ficam congelados em `test/contracts/`, com commit, caminho e SHA-256 em `sources.json`. São 31 operações e 47 schemas nomeados. As cópias são idênticas aos documentos nos commits indicados. Não há acesso de rede ao discovery durante os testes.

Ajv 2020-12 compila todos os componentes e os schemas de parâmetros, corpos e cabeçalhos. Formatos de e-mail, UUID e data/hora são verificados. Não há coerção de dados JSON, remoção de propriedades ou preenchimento de valores padrão. Somente os e-mails das requisições são normalizados conforme o contrato; respostas e senhas permanecem intactas. Inteiros em query/headers são desserializados a partir de sua representação HTTP.

Todas as suítes HTTP usam `test/support/contract-app.ts`, que acrescenta um hook à aplicação real. Ele valida as respostas efetivamente produzidas, inclusive erros, e as requisições aceitas. O relatório contém contagens por operação/status e falhas sem corpos, cookies, tokens ou valores dos participantes. Requisições inválidas continuam nos cenários negativos; não são tratadas como entradas conformes.

O gate exige ao menos uma resposta de sucesso e uma de erro validadas para cada operação. Cada resposta observada precisa ter status e media type declarados, JSON conforme o schema e cabeçalhos válidos. Exige no-store e identificação da requisição, confere correlação corpo/header e as garantias de ETag/revisão nos sucessos. Cabeçalhos condicionais de erro são validados quando presentes. Respostas 204 precisam estar vazias. PNG tem assinatura binária verificada; conteúdo rasterizado permanece na comparação OCR do E2E.

Os controles negativos rejeitam propriedades extras, campos ausentes, tipos, formatos, valores monetários inexatos, datas/UUID inválidos, números repetidos/faixas incompatíveis, media type/status desconhecidos, cabeçalhos ausentes e correlação divergente. As exigências de segurança alternativas do OpenAPI são avaliadas como alternativas, preservando o logout sem cookie com o cabeçalho CSRF exigido.

## Divergências corrigidas

- O contrato original exigia X-CSRF-Token inclusive na saída idempotente. A aplicação aceitava a ausência quando a sessão estava inativa. O transporte agora retorna 403/CSRF_REJECTED para cabeçalho ausente ou vazio antes de chamar o repositório. Com o cabeçalho informado, a saída continua devolvendo 204 e limpando o cookie. A correspondência com o token continua obrigatória para sessões ativas. O frontend já envia o cabeçalho.
- GET e DELETE de `/auth/session` já tinham limite adicional por IP. O OpenAPI passa a declarar suas respostas 429 e Retry-After. Há testes que atingem o limite nas duas operações.

- Para reduzir ambiguidades visuais entre letras minúsculas e dígitos, o PNG apresenta o UUID em maiúsculas, mantendo o identificador persistido/JSON em minúsculas. Parâmetros UUID são normalizados antes da consulta; um teste integrado cobre envio, consulta privada e página pública com caixa alta. Cookies, CSRF e segredos permanecem exatos. Uma amostra local de 128 PNGs com UUIDs distintos foi comparada sem falhas, sem substituir a qualificação da imagem publicada.

## Evidência e limites

O comando cria um diretório novo para cada execução e não aceita relatórios anteriores. Falha se a suíte falhar, se houver divergência ou se alguma das 31 operações não tiver sucesso e erro observados. O artefato inclui commit da combinação testada, run ID, hashes dos contratos e contagens. O resultado precisa ser avaliado junto aos testes e ao commit do PR.

Isso verifica a conformidade das trocas exercitadas e compila todos os schemas. Não é uma prova exaustiva de todas as entradas, combinações ou status documentados, nem substitui a revisão do modelo, semântica de negócios, autorização, transações ou homologação real. Health e o handler genérico de rota inexistente estão fora dos dois documentos. Seus testes próprios permanecem. O fechamento de TB-EN-001/005 depende dos critérios remanescentes.

Referências técnicas: [OpenAPI 3.1.2](https://spec.openapis.org/oas/v3.1.2.html) e [Ajv e JSON Schema 2020-12](https://ajv.js.org/json-schema.html#draft-2020-12-breaking).
