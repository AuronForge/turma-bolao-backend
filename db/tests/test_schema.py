#!/usr/bin/env python3
"""SQL integrity tests in a new disposable database; no application endpoints are exercised."""
import json
import os
from pathlib import Path
import subprocess
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[2]
CLIENT = json.loads(os.environ.get("MARIADB_TEST_COMMAND_JSON", '["mariadb","--batch","--skip-column-names"]'))
if not isinstance(CLIENT, list) or not CLIENT or not all(isinstance(x, str) for x in CLIENT):
    raise ValueError("MARIADB_TEST_COMMAND_JSON must contain an argv array.")
DATABASE = "tb_schema_test_" + uuid.uuid4().hex
P1 = "00000000-0000-4000-8000-000000000010"
P2 = "00000000-0000-4000-8000-000000000011"
Q1 = "00000000-0000-4000-8000-000000000020"
Q2 = "00000000-0000-4000-8000-000000000021"
A1 = "00000000-0000-4000-8000-000000000050"


def execute(sql):
    return subprocess.run(CLIENT, input=sql, text=True, capture_output=True)


def migration_sections():
    files = sorted((ROOT / "db/migrations").glob("*.sql"))
    up, down = [], []
    for path in files:
        a, b = path.read_text().split("-- migrate:down transaction:false", 1)
        up.append(a.split("-- migrate:up transaction:false", 1)[1])
        down.insert(0, b)
    return "\n".join(up), "\n".join(down)


class SchemaIntegrity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        up, cls.down = migration_sections()
        setup = f"CREATE DATABASE {DATABASE} CHARACTER SET utf8mb4 COLLATE utf8mb4_bin; USE {DATABASE};\n" + up
        setup += "\nCREATE TABLE validation_assertions (name VARCHAR(100), passed INT CHECK(passed=1));\n"
        setup += (ROOT / "db/tests/fixtures.sql").read_text()
        result = execute(setup)
        if result.returncode:
            execute(f"DROP DATABASE IF EXISTS {DATABASE};")
            raise RuntimeError(result.stderr[-4000:])

    @classmethod
    def tearDownClass(cls):
        try:
            result = execute(f"USE {DATABASE};\n" + cls.down + f"\nINSERT INTO validation_assertions SELECT 'down',COUNT(*)=1 FROM information_schema.tables WHERE table_schema='{DATABASE}';")
            if result.returncode:
                raise AssertionError("Reverse migration failed: " + result.stderr[-3000:])
        finally:
            result = execute(f"DROP DATABASE {DATABASE};")
            if result.returncode:
                raise AssertionError("Temporary database cleanup failed: " + result.stderr[-3000:])

    def success(self, sql):
        result = execute(f"USE {DATABASE}; START TRANSACTION;\n" + sql + "\nROLLBACK;")
        self.assertEqual(result.returncode, 0, result.stderr[-3000:])

    def failure(self, sql, expected):
        result = execute(f"USE {DATABASE}; START TRANSACTION;\n" + sql + "\nROLLBACK;")
        self.assertNotEqual(result.returncode, 0, "Statement unexpectedly succeeded")
        self.assertIn(expected, result.stderr)

    def test_application_table_count(self):
        self.success(f"INSERT INTO validation_assertions SELECT 'tables',COUNT(*)=23 FROM information_schema.tables WHERE table_schema='{DATABASE}' AND table_name <> 'validation_assertions';")

    def test_same_email_is_scoped_to_pool(self):
        self.success("INSERT INTO validation_assertions SELECT 'email',COUNT(*)=2 FROM pool_participants WHERE email_normalized='same@example.test';")

    def test_duplicate_participant_in_same_pool(self):
        self.failure(f"INSERT INTO pool_participants VALUES ('00000000-0000-4000-8000-000000000099','{P1}','same@example.test','Other','11999990004',NULL);", "uq_participant_email")

    def test_cross_pool_receipt_reference(self):
        self.failure(f"INSERT INTO participations (id,pool_id,participant_id,name_original,whatsapp_original,email_original,issued_at,immutable_pool_snapshot,total_cents) SELECT '00000000-0000-4000-8000-000000000098',pool_id,'{Q2}',name_original,whatsapp_original,email_original,issued_at,immutable_pool_snapshot,total_cents FROM participations WHERE id='00000000-0000-4000-8000-000000000030';", "fk_receipt_participant")

    def test_duplicate_active_combination(self):
        self.failure(f"INSERT INTO active_game_reservations VALUES ('{P1}','{Q1}','01,02,03,04,05,06','00000000-0000-4000-8000-000000000042');", "Duplicate entry")

    def test_release_reservation_preserves_old_game(self):
        self.success(f"DELETE FROM active_game_reservations WHERE pool_id='{P1}'; INSERT INTO active_game_reservations VALUES ('{P1}','{Q1}','01,02,03,04,05,06','00000000-0000-4000-8000-000000000042'); INSERT INTO validation_assertions SELECT 'games',COUNT(*)=2 FROM participation_games WHERE pool_id='{P1}';")

    def test_game_limit(self):
        self.failure(f"UPDATE pools SET max_games_per_submission=11 WHERE id='{P1}';", "ck_pools_game_limit")

    def test_deadline_order(self):
        self.failure(f"UPDATE pools SET payment_deadline=draw_at WHERE id='{P1}';", "ck_pools_deadlines")

    def test_cancel_without_reason(self):
        self.failure("UPDATE participations SET cancellation_reason=' ' WHERE id='00000000-0000-4000-8000-000000000032';", "ck_receipt_cancelled")

    def test_snapshot_does_not_accept_pending(self):
        self.failure(f"UPDATE composition_receipts SET payment_status_snapshot='PENDING' WHERE pool_id='{P1}';", "ck_snapshot_receipt_status")

    def test_cross_pool_apportionment_pointer(self):
        self.failure(f"UPDATE pools SET current_apportionment_id='{A1}' WHERE id='{P2}';", "fk_pool_current_apportion")

    def test_one_current_apportionment(self):
        self.failure(f"INSERT INTO apportionments (id,pool_id,composition_version,result_snapshot,total_prize_cents,sharing_rule_snapshot,outcome,organizer_remainder_cents,algorithm_version,created_at,created_by,validity) SELECT '00000000-0000-4000-8000-000000000051',pool_id,composition_version,result_snapshot,total_prize_cents,sharing_rule_snapshot,outcome,organizer_remainder_cents,algorithm_version,created_at,created_by,validity FROM apportionments WHERE id='{A1}';", "uq_apportion_current")

    def test_share_must_belong_to_snapshot(self):
        self.failure(f"INSERT INTO apportionment_shares VALUES ('{A1}','{Q2}','{P1}',1,'same@example.test',1,10000);", "fk_share_member")

    def test_excluded_game_cannot_be_classified(self):
        self.failure(f"INSERT INTO apportionment_game_classifications VALUES ('{A1}','00000000-0000-4000-8000-000000000042','{P1}',1,TRUE,6,'MEGA_SENA_6');", "fk_classification_game")

    def test_no_prize_requires_zero(self):
        self.failure(f"UPDATE apportionments SET outcome='NO_PRIZE' WHERE id='{A1}';", "ck_apportion_no_prize")

    def test_transaction_rollback(self):
        self.success(f"UPDATE pools SET revision=99 WHERE id='{P1}'; ROLLBACK; START TRANSACTION; INSERT INTO validation_assertions SELECT 'rollback',revision=1 FROM pools WHERE id='{P1}';")

    def test_link_expiration_policy(self):
        self.failure("INSERT INTO account_action_links VALUES ('00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000001','PASSWORD_RESET',1,UNHEX(REPEAT('ab',32)),'2026-12-27 12:00:00','2026-12-28 12:00:00',NULL);", "ck_links_expiry")

    def test_session_absolute_limit(self):
        self.failure("INSERT INTO organizer_sessions VALUES ('00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000001',UNHEX(REPEAT('ac',32)),REPEAT('x',43),1,'2026-12-27 12:00:00','2026-12-27 12:00:00','2026-12-27 14:00:00',NULL);", "ck_sessions_expiry")


if __name__ == "__main__":
    unittest.main(verbosity=2)
