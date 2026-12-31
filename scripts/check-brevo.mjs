import process from 'node:process';
import console from 'node:console';

// Real credentials are checked only from an operator-controlled, authorized origin.
if (process.env.GITHUB_ACTIONS === 'true') {
  console.error('Execute esta consulta na máquina ou no servidor autorizado na Brevo; o CI utiliza somente testes simulados.');
  process.exit(1);
}
const key = process.env.BREVO_API_KEY;
if (!key) {
  console.error('BREVO_API_KEY ausente no processo. Use o comando com entrada oculta ou injete a variável no ambiente da máquina autorizada.');
  process.exit(1);
}
if (/[^\x21-\x7e]/.test(key)) {
  console.error('Secret BREVO_API_KEY com formato inválido. Copie somente a chave de API, sem espaços, quebras de linha ou cabeçalho api-key.');
  process.exit(1);
}
try {
  const response = await globalThis.fetch('https://api.brevo.com/v3/account', {
    method: 'GET',
    headers: { 'api-key': key, accept: 'application/json' },
    signal: globalThis.AbortSignal.timeout(10000),
    redirect: 'error'
  });
  const status = response.status;
  // Never read or log the account body, even for errors.
  try { await response.body?.cancel(); } catch { /* The HTTP status is already known. */ }
  if (!Number.isInteger(status) || status < 100 || status > 599) throw new Error();
  if (status === 200) {
    console.log('Autenticação aprovada (HTTP 200). Nenhum e-mail enviado; dados da conta não foram exibidos.');
  } else {
    const hints = new Map([
      [401, 'Autenticação recusada. Confira se o Secret contém uma chave de API ativa, não uma chave SMTP; verifique também restrições de acesso na Brevo.'],
      [403, 'Acesso negado. Confira permissões da chave, estado da conta e restrições de IP na Brevo.'],
      [429, 'Limite de requisições atingido. Aguarde antes de repetir a execução.']
    ]);
    const hint = hints.get(status) ?? (status >= 500
      ? 'Erro no serviço da Brevo. Tente novamente mais tarde.'
      : 'Resposta inesperada. Consulte a documentação ou o suporte da Brevo com este status.');
    console.error('Falha na validação Brevo — HTTP ' + status + '. ' + hint);
    process.exitCode = 1;
  }
} catch (error) {
  const hints = new Map([
    ['ENOTFOUND', 'Falha de DNS ao resolver o endereço da Brevo.'],
    ['EAI_AGAIN', 'Falha temporária de DNS ao resolver o endereço da Brevo.'],
    ['ECONNREFUSED', 'Conexão com a Brevo recusada.'],
    ['ECONNRESET', 'Conexão com a Brevo interrompida.'],
    ['ETIMEDOUT', 'Tempo limite da conexão com a Brevo.'],
    ['UND_ERR_CONNECT_TIMEOUT', 'Tempo limite da conexão com a Brevo.'],
    ['CERT_HAS_EXPIRED', 'Falha de validação do certificado TLS.'],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'Falha de validação do certificado TLS.']
  ]);
  const hint = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    ? 'Tempo limite de 10 segundos ao consultar a Brevo.'
    : hints.get(error?.cause?.code ?? error?.code) ?? 'Falha de rede ou execução; nenhuma resposta HTTP válida foi obtida.';
  console.error('Falha na validação Brevo — ' + hint + ' Credencial e detalhes brutos foram omitidos.');
  process.exitCode = 1;
}
