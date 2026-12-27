-- migrate:up transaction:false

CREATE TABLE pools (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    organizer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    public_code CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    modality VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
    contest_number BIGINT UNSIGNED NULL,
    draw_at DATETIME(6) NULL,
    nickname VARCHAR(120) NULL,
    description VARCHAR(2000) NULL,
    instructions VARCHAR(4000) NULL,
    price_per_game_cents BIGINT UNSIGNED NULL,
    sharing_rule VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    max_games_per_submission TINYINT UNSIGNED NULL,
    submission_deadline DATETIME(6) NULL,
    payment_deadline DATETIME(6) NULL,
    pix_key VARCHAR(254) NULL,
    pix_beneficiary VARCHAR(120) NULL,
    organizer_whatsapp_original VARCHAR(32) NULL,
    organizer_whatsapp_digits VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    entry_status VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'DRAFT',
    conference_status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'CHECKING',
    revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
    opened_at DATETIME(6) NULL,
    submissions_closed_at DATETIME(6) NULL,
    closure_recorded_at DATETIME(6) NULL,
    composition_counter BIGINT UNSIGNED NOT NULL DEFAULT 0,
    current_composition_version BIGINT UNSIGNED NULL,
    current_apportionment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    CONSTRAINT fk_pools_account FOREIGN KEY (organizer_id) REFERENCES organizer_accounts(id),
    CONSTRAINT uq_pools_public UNIQUE (public_code),
    CONSTRAINT ck_pools_modality CHECK (modality IN ('MEGA_SENA','LOTOFACIL','QUINA')),
    CONSTRAINT ck_pools_sharing CHECK (sharing_rule IN ('EQUAL_PER_PERSON','PROPORTIONAL_TO_PAID_GAMES')),
    CONSTRAINT ck_pools_contest CHECK (contest_number IS NULL OR contest_number >= 1),
    CONSTRAINT ck_pools_price CHECK (price_per_game_cents IS NULL OR price_per_game_cents BETWEEN 1 AND 999999999999999999),
    CONSTRAINT ck_pools_game_limit CHECK (max_games_per_submission IS NULL OR max_games_per_submission BETWEEN 1 AND 10),
    CONSTRAINT ck_pools_entry CHECK (entry_status IN ('DRAFT','OPEN','CLOSED')),
    CONSTRAINT ck_pools_conference CHECK (conference_status IN ('CHECKING','FINALIZED')),
    CONSTRAINT ck_pools_revision CHECK (revision >= 1),
    CONSTRAINT ck_pools_published CHECK (entry_status='DRAFT' OR
      (modality IS NOT NULL AND contest_number IS NOT NULL AND draw_at IS NOT NULL
       AND price_per_game_cents IS NOT NULL AND sharing_rule IS NOT NULL
       AND max_games_per_submission IS NOT NULL AND submission_deadline IS NOT NULL
       AND payment_deadline IS NOT NULL AND pix_key IS NOT NULL AND pix_beneficiary IS NOT NULL
       AND organizer_whatsapp_original IS NOT NULL AND organizer_whatsapp_digits IS NOT NULL
       AND opened_at IS NOT NULL)),
    CONSTRAINT ck_pools_deadlines CHECK (entry_status='DRAFT' OR
      (submission_deadline <= payment_deadline AND payment_deadline < draw_at)),
    CONSTRAINT ck_pools_current_composition CHECK (
      (conference_status='CHECKING' AND current_composition_version IS NULL AND current_apportionment_id IS NULL) OR
      (conference_status='FINALIZED' AND entry_status='CLOSED' AND current_composition_version IS NOT NULL
       AND current_composition_version BETWEEN 1 AND composition_counter)),
    INDEX ix_pools_owner (organizer_id,created_at,id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE pool_participants (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    email_normalized VARCHAR(254) NOT NULL,
    reference_name VARCHAR(120) NOT NULL,
    reference_whatsapp_digits VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    first_participation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    CONSTRAINT fk_participant_pool FOREIGN KEY (pool_id) REFERENCES pools(id),
    CONSTRAINT uq_participant_email UNIQUE (pool_id,email_normalized),
    CONSTRAINT uq_participant_scope UNIQUE (pool_id,id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE participations (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name_original VARCHAR(120) NOT NULL,
    whatsapp_original VARCHAR(32) NOT NULL,
    email_original TEXT NOT NULL,
    issued_at DATETIME(6) NOT NULL,
    immutable_pool_snapshot JSON NOT NULL,
    total_cents BIGINT UNSIGNED NOT NULL,
    issued_payment_status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'PENDING',
    payment_status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'PENDING',
    contact_divergence BOOLEAN NOT NULL DEFAULT FALSE,
    paid_at DATETIME(6) NULL,
    confirmed_at DATETIME(6) NULL,
    confirmed_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    cancelled_at DATETIME(6) NULL,
    cancelled_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    cancellation_reason VARCHAR(2000) NULL,
    late_payment_decision VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NULL,
    CONSTRAINT fk_receipt_participant FOREIGN KEY (pool_id,participant_id) REFERENCES pool_participants(pool_id,id),
    CONSTRAINT fk_receipt_confirmer FOREIGN KEY (confirmed_by) REFERENCES organizer_accounts(id),
    CONSTRAINT fk_receipt_canceller FOREIGN KEY (cancelled_by) REFERENCES organizer_accounts(id),
    CONSTRAINT uq_receipt_scope UNIQUE (pool_id,id),
    CONSTRAINT uq_receipt_participant UNIQUE (pool_id,id,participant_id),
    CONSTRAINT ck_receipt_total CHECK (total_cents BETWEEN 1 AND 999999999999999999),
    CONSTRAINT ck_receipt_issued CHECK (issued_payment_status='PENDING'),
    CONSTRAINT ck_receipt_status CHECK (payment_status IN ('PENDING','CONFIRMED','CANCELLED')),
    CONSTRAINT ck_receipt_late CHECK (late_payment_decision IN ('ACCEPT','REJECT')),
    CONSTRAINT ck_receipt_confirmed CHECK (payment_status <> 'CONFIRMED' OR
      (paid_at IS NOT NULL AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL)),
    CONSTRAINT ck_receipt_cancelled CHECK (payment_status <> 'CANCELLED' OR
      (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND cancellation_reason IS NOT NULL AND CHAR_LENGTH(TRIM(cancellation_reason)) > 0)),
    INDEX ix_receipts_status (pool_id,payment_status,issued_at,id),
    INDEX ix_receipts_participant (pool_id,participant_id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

ALTER TABLE pool_participants ADD CONSTRAINT fk_participant_first_receipt FOREIGN KEY (pool_id,first_participation_id,id) REFERENCES participations(pool_id,id,participant_id);

CREATE TABLE participation_games (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    position TINYINT UNSIGNED NOT NULL,
    numbers_json JSON NOT NULL,
    canonical_combination VARCHAR(44) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    CONSTRAINT fk_game_receipt FOREIGN KEY (pool_id,participation_id,participant_id) REFERENCES participations(pool_id,id,participant_id),
    CONSTRAINT uq_game_position UNIQUE (participation_id,position),
    CONSTRAINT uq_game_scope UNIQUE (pool_id,id),
    CONSTRAINT uq_game_reservation_ref UNIQUE (pool_id,id,participant_id,canonical_combination),
    CONSTRAINT uq_game_receipt_ref UNIQUE (pool_id,id,participation_id,participant_id),
    CONSTRAINT ck_game_position CHECK (position BETWEEN 1 AND 10),
    CONSTRAINT ck_game_array CHECK (JSON_TYPE(numbers_json)='ARRAY' AND JSON_LENGTH(numbers_json) BETWEEN 5 AND 15)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE active_game_reservations (
pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    canonical_combination VARCHAR(44) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    game_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (pool_id,participant_id,canonical_combination),
    CONSTRAINT uq_reservation_game UNIQUE (game_id),
    CONSTRAINT fk_reservation_game FOREIGN KEY (pool_id,game_id,participant_id,canonical_combination)
      REFERENCES participation_games(pool_id,id,participant_id,canonical_combination)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE participation_requests (
pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    idempotency_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    receipt_secret_digest BINARY(32) NOT NULL,
    canonical_payload_digest BINARY(32) NOT NULL,
    canonicalization_version SMALLINT UNSIGNED NOT NULL,
    participation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (pool_id,idempotency_key),
    CONSTRAINT uq_request_receipt UNIQUE (participation_id),
    CONSTRAINT fk_request_receipt FOREIGN KEY (pool_id,participation_id) REFERENCES participations(pool_id,id),
    CONSTRAINT ck_request_canonical_version CHECK (canonicalization_version >= 1)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE contact_reviews (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    organizer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    observation VARCHAR(2000) NOT NULL,
    reviewed_at DATETIME(6) NOT NULL,
    request_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    CONSTRAINT fk_review_receipt FOREIGN KEY (pool_id,participation_id) REFERENCES participations(pool_id,id),
    CONSTRAINT fk_review_organizer FOREIGN KEY (organizer_id) REFERENCES organizer_accounts(id),
    CONSTRAINT ck_review_observation CHECK (CHAR_LENGTH(TRIM(observation)) > 0),
    INDEX ix_review_receipt (participation_id,reviewed_at)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE pool_history (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    revision BIGINT UNSIGNED NOT NULL,
    occurred_at DATETIME(6) NOT NULL,
    request_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    actor_type VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    actor_organizer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    action VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    details JSON NOT NULL,
    CONSTRAINT fk_history_pool FOREIGN KEY (pool_id) REFERENCES pools(id),
    CONSTRAINT fk_history_actor FOREIGN KEY (actor_organizer_id) REFERENCES organizer_accounts(id),
    CONSTRAINT uq_history_revision UNIQUE (pool_id,revision),
    CONSTRAINT uq_history_scope UNIQUE (pool_id,id),
    CONSTRAINT ck_history_actor CHECK (actor_type IN ('ORGANIZER','PARTICIPANT','SYSTEM')),
    CONSTRAINT ck_history_revision CHECK (revision >= 1),
    INDEX ix_history_time (pool_id,occurred_at,id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE pool_notices (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    history_event_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    field VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    changed_at DATETIME(6) NOT NULL,
    public_message VARCHAR(2000) NOT NULL,
    CONSTRAINT fk_notice_history FOREIGN KEY (pool_id,history_event_id) REFERENCES pool_history(pool_id,id),
    CONSTRAINT ck_notice_field CHECK (field IN ('submissionDeadline','drawAt','organizerWhatsApp'))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE composition_versions (
pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version BIGINT UNSIGNED NOT NULL,
    finalized_at DATETIME(6) NOT NULL,
    finalized_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    sharing_rule_snapshot VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    eligible_participants BIGINT UNSIGNED NOT NULL,
    confirmed_receipts BIGINT UNSIGNED NOT NULL,
    confirmed_games BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (pool_id,version),
    CONSTRAINT fk_composition_pool FOREIGN KEY (pool_id) REFERENCES pools(id),
    CONSTRAINT fk_composition_finalizer FOREIGN KEY (finalized_by) REFERENCES organizer_accounts(id),
    CONSTRAINT ck_composition_version CHECK (version >= 1),
    CONSTRAINT ck_composition_sharing CHECK (sharing_rule_snapshot IN ('EQUAL_PER_PERSON','PROPORTIONAL_TO_PAID_GAMES'))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE composition_members (
pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version BIGINT UNSIGNED NOT NULL,
    participant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    email_normalized_snapshot VARCHAR(254) NOT NULL,
    weight_in_games BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (pool_id,version,participant_id),
    CONSTRAINT fk_member_composition FOREIGN KEY (pool_id,version) REFERENCES composition_versions(pool_id,version),
    CONSTRAINT fk_member_participant FOREIGN KEY (pool_id,participant_id) REFERENCES pool_participants(pool_id,id),
    CONSTRAINT ck_member_weight CHECK (weight_in_games >= 1)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE composition_receipts (
pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version BIGINT UNSIGNED NOT NULL,
    participation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payment_status_snapshot VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    original_receipt_snapshot JSON NOT NULL,
    included_in_apportionment BOOLEAN NOT NULL,
    PRIMARY KEY (pool_id,version,participation_id),
    CONSTRAINT uq_snapshot_receipt_participant UNIQUE (pool_id,version,participation_id,participant_id),
    CONSTRAINT fk_snapshot_receipt_composition FOREIGN KEY (pool_id,version) REFERENCES composition_versions(pool_id,version),
    CONSTRAINT fk_snapshot_receipt_origin FOREIGN KEY (pool_id,participation_id,participant_id) REFERENCES participations(pool_id,id,participant_id),
    CONSTRAINT ck_snapshot_receipt_status CHECK (
      (payment_status_snapshot='CONFIRMED' AND included_in_apportionment=TRUE) OR
      (payment_status_snapshot='CANCELLED' AND included_in_apportionment=FALSE))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE composition_games (
pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version BIGINT UNSIGNED NOT NULL,
    game_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    numbers_snapshot JSON NOT NULL,
    included_in_apportionment BOOLEAN NOT NULL,
    PRIMARY KEY (pool_id,version,game_id),
    CONSTRAINT uq_snapshot_game_included UNIQUE (pool_id,version,game_id,included_in_apportionment),
    CONSTRAINT fk_snapshot_game_receipt FOREIGN KEY (pool_id,version,participation_id,participant_id)
      REFERENCES composition_receipts(pool_id,version,participation_id,participant_id),
    CONSTRAINT fk_snapshot_game_origin FOREIGN KEY (pool_id,game_id,participation_id,participant_id)
      REFERENCES participation_games(pool_id,id,participation_id,participant_id),
    CONSTRAINT ck_snapshot_game_array CHECK (JSON_TYPE(numbers_snapshot)='ARRAY' AND JSON_LENGTH(numbers_snapshot) BETWEEN 5 AND 15)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE apportionments (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    composition_version BIGINT UNSIGNED NOT NULL,
    result_snapshot JSON NOT NULL,
    total_prize_cents BIGINT UNSIGNED NOT NULL,
    sharing_rule_snapshot VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    outcome VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    organizer_remainder_cents BIGINT UNSIGNED NOT NULL,
    algorithm_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(6) NOT NULL,
    created_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    validity VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    current_slot TINYINT GENERATED ALWAYS AS (IF(validity='CURRENT',1,NULL)) PERSISTENT,
    superseded_at DATETIME(6) NULL,
    superseded_by_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    invalidated_at DATETIME(6) NULL,
    invalidation_history_event_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    CONSTRAINT fk_apportion_composition FOREIGN KEY (pool_id,composition_version) REFERENCES composition_versions(pool_id,version),
    CONSTRAINT fk_apportion_creator FOREIGN KEY (created_by) REFERENCES organizer_accounts(id),
    CONSTRAINT uq_apportion_scope UNIQUE (pool_id,id),
    CONSTRAINT uq_apportion_composition UNIQUE (pool_id,id,composition_version),
    CONSTRAINT uq_apportion_current UNIQUE (pool_id,current_slot),
    CONSTRAINT fk_apportion_superseded FOREIGN KEY (pool_id,superseded_by_id) REFERENCES apportionments(pool_id,id),
    CONSTRAINT fk_apportion_invalidation FOREIGN KEY (pool_id,invalidation_history_event_id) REFERENCES pool_history(pool_id,id),
    CONSTRAINT ck_apportion_outcome CHECK (outcome IN ('PRIZE','NO_PRIZE')),
    CONSTRAINT ck_apportion_validity CHECK (validity IN ('CURRENT','SUPERSEDED','INVALIDATED')),
    CONSTRAINT ck_apportion_sharing CHECK (sharing_rule_snapshot IN ('EQUAL_PER_PERSON','PROPORTIONAL_TO_PAID_GAMES')),
    CONSTRAINT ck_apportion_money CHECK (total_prize_cents <= 999999999999999999 AND organizer_remainder_cents <= total_prize_cents),
    CONSTRAINT ck_apportion_no_prize CHECK ((outcome='NO_PRIZE' AND total_prize_cents=0 AND organizer_remainder_cents=0) OR (outcome='PRIZE' AND total_prize_cents>0)),
    INDEX ix_apportion_time (pool_id,created_at,id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE apportionment_shares (
apportionment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    participant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    composition_version BIGINT UNSIGNED NOT NULL,
    email_normalized_snapshot VARCHAR(254) NOT NULL,
    weight BIGINT UNSIGNED NOT NULL,
    amount_cents BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (apportionment_id,participant_id),
    CONSTRAINT fk_share_apportion FOREIGN KEY (pool_id,apportionment_id,composition_version) REFERENCES apportionments(pool_id,id,composition_version),
    CONSTRAINT fk_share_member FOREIGN KEY (pool_id,composition_version,participant_id) REFERENCES composition_members(pool_id,version,participant_id),
    CONSTRAINT ck_share_weight CHECK (weight >= 1),
    CONSTRAINT ck_share_amount CHECK (amount_cents <= 999999999999999999)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE apportionment_game_classifications (
apportionment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    game_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    pool_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    composition_version BIGINT UNSIGNED NOT NULL,
    included_in_apportionment BOOLEAN NOT NULL DEFAULT TRUE,
    hits TINYINT UNSIGNED NOT NULL,
    prize_tier VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
    PRIMARY KEY (apportionment_id,game_id),
    CONSTRAINT fk_classification_apportion FOREIGN KEY (pool_id,apportionment_id,composition_version) REFERENCES apportionments(pool_id,id,composition_version),
    CONSTRAINT fk_classification_game FOREIGN KEY (pool_id,composition_version,game_id,included_in_apportionment)
      REFERENCES composition_games(pool_id,version,game_id,included_in_apportionment),
    CONSTRAINT ck_classification_included CHECK (included_in_apportionment=TRUE),
    CONSTRAINT ck_classification_hits CHECK (hits <= 15),
    CONSTRAINT ck_classification_tier CHECK (prize_tier IN ('MEGA_SENA_4','MEGA_SENA_5','MEGA_SENA_6','LOTOFACIL_11','LOTOFACIL_12','LOTOFACIL_13','LOTOFACIL_14','LOTOFACIL_15','QUINA_2','QUINA_3','QUINA_4','QUINA_5'))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

ALTER TABLE pools ADD CONSTRAINT fk_pool_current_composition FOREIGN KEY (id,current_composition_version) REFERENCES composition_versions(pool_id,version);

ALTER TABLE pools ADD CONSTRAINT fk_pool_current_apportion FOREIGN KEY (id,current_apportionment_id,current_composition_version) REFERENCES apportionments(pool_id,id,composition_version);

-- migrate:down transaction:false

ALTER TABLE pools DROP FOREIGN KEY fk_pool_current_apportion;
ALTER TABLE pools DROP FOREIGN KEY fk_pool_current_composition;
ALTER TABLE pool_participants DROP FOREIGN KEY fk_participant_first_receipt;
DROP TABLE apportionment_game_classifications;
DROP TABLE apportionment_shares;
DROP TABLE apportionments;
DROP TABLE composition_games;
DROP TABLE composition_receipts;
DROP TABLE composition_members;
DROP TABLE composition_versions;
DROP TABLE pool_notices;
DROP TABLE pool_history;
DROP TABLE contact_reviews;
DROP TABLE participation_requests;
DROP TABLE active_game_reservations;
DROP TABLE participation_games;
DROP TABLE participations;
DROP TABLE pool_participants;
DROP TABLE pools;
