-- migrate:up transaction:false

CREATE TABLE organizer_accounts (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email_display VARCHAR(254) NOT NULL,
    email_normalized VARCHAR(254) NOT NULL,
    password_hash VARCHAR(512) NOT NULL,
    status VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'PENDING_ACTIVATION',
    credentials_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
    activation_generation BIGINT UNSIGNED NOT NULL DEFAULT 0,
    reset_generation BIGINT UNSIGNED NOT NULL DEFAULT 0,
    activated_at DATETIME(6) NULL,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    CONSTRAINT uq_accounts_email UNIQUE (email_normalized),
    CONSTRAINT ck_accounts_status CHECK (status IN ('PENDING_ACTIVATION','ACTIVE')),
    CONSTRAINT ck_accounts_version CHECK (credentials_version >= 1),
    CONSTRAINT ck_accounts_activation CHECK (
        (status='PENDING_ACTIVATION' AND activated_at IS NULL) OR
        (status='ACTIVE' AND activated_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE organizer_sessions (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    organizer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    token_digest BINARY(32) NOT NULL,
    csrf_token CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    credentials_version BIGINT UNSIGNED NOT NULL,
    created_at DATETIME(6) NOT NULL,
    last_activity_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    revoked_at DATETIME(6) NULL,
    CONSTRAINT uq_sessions_token UNIQUE (token_digest),
    CONSTRAINT fk_sessions_account FOREIGN KEY (organizer_id) REFERENCES organizer_accounts(id),
    CONSTRAINT ck_sessions_version CHECK (credentials_version >= 1),
    CONSTRAINT ck_sessions_expiry CHECK (expires_at = created_at + INTERVAL 1 HOUR),
    CONSTRAINT ck_sessions_activity CHECK (last_activity_at >= created_at AND last_activity_at <= expires_at),
    INDEX ix_sessions_account (organizer_id),
    INDEX ix_sessions_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE account_action_links (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    organizer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    purpose VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    generation BIGINT UNSIGNED NOT NULL,
    token_digest BINARY(32) NOT NULL,
    issued_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    consumed_at DATETIME(6) NULL,
    CONSTRAINT uq_links_token UNIQUE (token_digest),
    CONSTRAINT uq_links_generation UNIQUE (organizer_id,purpose,generation),
    CONSTRAINT fk_links_account FOREIGN KEY (organizer_id) REFERENCES organizer_accounts(id),
    CONSTRAINT ck_links_purpose CHECK (purpose IN ('ACTIVATION','PASSWORD_RESET')),
    CONSTRAINT ck_links_generation CHECK (generation >= 1),
    CONSTRAINT ck_links_expiry CHECK (
        (purpose='ACTIVATION' AND expires_at=issued_at+INTERVAL 24 HOUR) OR
        (purpose='PASSWORD_RESET' AND expires_at=issued_at+INTERVAL 30 MINUTE))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE auth_rate_subjects (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    purpose VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    address_key BINARY(32) NOT NULL,
    last_accepted_at DATETIME(6) NULL,
    blocked_until DATETIME(6) NULL,
    reset_window_at DATETIME(6) NULL,
    updated_at DATETIME(6) NOT NULL,
    CONSTRAINT uq_rate_subject UNIQUE (purpose,address_key),
    CONSTRAINT ck_rate_purpose CHECK (purpose IN ('LOGIN','ACTIVATION_REQUEST','PASSWORD_RESET_REQUEST'))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE auth_rate_events (
id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    subject_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    occurred_at DATETIME(6) NOT NULL,
    kind VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    CONSTRAINT fk_rate_events_subject FOREIGN KEY (subject_id) REFERENCES auth_rate_subjects(id),
    CONSTRAINT ck_rate_event_kind CHECK (kind IN ('LOGIN_FAILURE','EMAIL_REQUEST_ACCEPTED')),
    INDEX ix_rate_events_window (subject_id,occurred_at)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE email_delivery_attempts (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    action_link_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    state VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    attempted_at DATETIME(6) NOT NULL,
    finished_at DATETIME(6) NULL,
    provider_reference VARCHAR(254) NULL,
    failure_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    CONSTRAINT fk_delivery_link FOREIGN KEY (action_link_id) REFERENCES account_action_links(id),
    CONSTRAINT ck_delivery_state CHECK (state IN ('ATTEMPTING','ACCEPTED_BY_PROVIDER','FAILED','UNKNOWN')),
    CONSTRAINT ck_delivery_time CHECK (finished_at IS NULL OR finished_at >= attempted_at)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE auth_audit_events (
id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    organizer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    action VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    occurred_at DATETIME(6) NOT NULL,
    request_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    metadata JSON NOT NULL,
    CONSTRAINT fk_auth_audit_account FOREIGN KEY (organizer_id) REFERENCES organizer_accounts(id),
    INDEX ix_auth_audit_account (organizer_id,occurred_at)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- migrate:down transaction:false

DROP TABLE auth_audit_events;
DROP TABLE email_delivery_attempts;
DROP TABLE auth_rate_events;
DROP TABLE auth_rate_subjects;
DROP TABLE account_action_links;
DROP TABLE organizer_sessions;
DROP TABLE organizer_accounts;
