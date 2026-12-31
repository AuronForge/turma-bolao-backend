"""Exercise the operator credential check with synthetic credentials and no network."""
import json
import os
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/check-brevo.mjs"
KEY = "synthetic-private-value"
PRIVATE = "account-and-provider-private-data"


class BrevoDiagnostics(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.script = SCRIPT.read_text()

    def run_script(self, scenario, key=KEY, github_actions=False):
        # No child inherits a real credential; fetch is replaced before script execution.
        env = {name: os.environ[name] for name in ("PATH", "SYSTEMROOT") if name in os.environ}
        if github_actions:
            env["GITHUB_ACTIONS"] = "true"
        if key is not None:
            env["BREVO_API_KEY"] = key
        prelude = """
import assert from 'node:assert/strict';
const scenario = JSON.parse(process.argv[1]);
const calls = [];
let discarded = false;
globalThis.fetch = async (url, options) => {
  calls.push(url);
  assert.equal(url, 'https://api.brevo.com/v3/account');
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(options.headers, { 'api-key': process.env.BREVO_API_KEY, accept: 'application/json' });
  assert.ok(options.signal instanceof AbortSignal);
  if (scenario.network) {
    const error = new Error(process.env.BREVO_API_KEY + ' account-and-provider-private-data');
    error.name = scenario.name ?? 'TypeError';
    error.cause = { code: scenario.code, message: process.env.BREVO_API_KEY };
    throw error;
  }
  return {
    status: scenario.status,
    body: { cancel: async () => {
      discarded = true;
      if (scenario.cancelFails) throw new Error(process.env.BREVO_API_KEY);
    } },
    text: () => { throw new Error('body must not be read'); },
    json: () => { throw new Error('body must not be read'); }
  };
};
process.on('exit', () => {
  assert.equal(calls.length, scenario.noFetch ? 0 : 1);
  if (!scenario.noFetch && !scenario.network) assert.equal(discarded, true);
});
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", prelude + self.script, json.dumps(scenario)],
            env=env, capture_output=True, text=True, timeout=5, check=False,
        )
        output = result.stdout + result.stderr
        self.assertNotIn(KEY, output)
        self.assertNotIn(PRIVATE, output)
        self.assertNotIn("AssertionError", output)
        self.assertNotIn("body must not be read", output)
        return result.returncode, output

    def test_real_check_refuses_github_actions_before_reading_key_or_fetching(self):
        code, output = self.run_script({"noFetch": True}, github_actions=True)
        self.assertEqual(code, 1)
        self.assertIn("máquina ou no servidor autorizado", output)
        self.assertNotIn("HTTP", output)

    def test_only_200_approves_and_error_bodies_are_not_read(self):
        for status in (200, 201, 204, 301, 400, 401, 403, 429, 500, 503):
            with self.subTest(status=status):
                code, output = self.run_script({"status": status})
                self.assertEqual(code, 0 if status == 200 else 1)
                self.assertIn("HTTP " + str(status), output)
                self.assertEqual("Autenticação aprovada" in output, status == 200)
        for status, hint in ((401, "chave de API ativa"), (403, "restrições de IP"),
                             (429, "Limite de requisições"), (503, "Erro no serviço")):
            with self.subTest(status=status):
                self.assertIn(hint, self.run_script({"status": status})[1])

    def test_discard_error_does_not_hide_known_http_status(self):
        for status in (200, 401):
            code, output = self.run_script({"status": status, "cancelFails": True})
            self.assertEqual(code, 0 if status == 200 else 1)
            self.assertIn("HTTP " + str(status), output)

    def test_missing_or_malformed_secret_never_reaches_fetch(self):
        for key in (None, "", " " + KEY, KEY + "\n", KEY + "\t", KEY + "ç"):
            with self.subTest(key_kind="missing" if not key else "malformed"):
                code, output = self.run_script({"noFetch": True}, key=key)
                self.assertEqual(code, 1)
                self.assertIn("ausente" if not key else "formato inválido", output)

    def test_network_categories_do_not_echo_untrusted_details(self):
        for error, expected in (
            ({"name": "TimeoutError"}, "Tempo limite de 10 segundos"),
            ({"name": "AbortError"}, "Tempo limite de 10 segundos"),
            ({"code": "ENOTFOUND"}, "DNS"),
            ({"code": "EAI_AGAIN"}, "DNS"),
            ({"code": "ECONNREFUSED"}, "recusada"),
            ({"code": "ECONNRESET"}, "interrompida"),
            ({"code": "ETIMEDOUT"}, "Tempo limite da conexão"),
            ({"code": "UND_ERR_CONNECT_TIMEOUT"}, "Tempo limite da conexão"),
            ({"code": "CERT_HAS_EXPIRED"}, "certificado TLS"),
            ({"code": "UNABLE_TO_VERIFY_LEAF_SIGNATURE"}, "certificado TLS"),
            ({"code": KEY, "name": PRIVATE}, "Falha de rede ou execução"),
            ({"code": "__proto__"}, "Falha de rede ou execução"),
        ):
            with self.subTest(category=expected):
                code, output = self.run_script({"network": True, **error})
                self.assertEqual(code, 1)
                self.assertIn(expected, output)

    def test_invalid_status_is_never_printed_as_untrusted_content(self):
        code, output = self.run_script({"status": PRIVATE})
        self.assertEqual(code, 1)
        self.assertIn("nenhuma resposta HTTP válida", output)


if __name__ == "__main__":
    unittest.main()
