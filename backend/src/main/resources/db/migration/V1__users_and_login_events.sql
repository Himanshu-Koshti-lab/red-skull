-- Red Skull users. Passwords are stored only as bcrypt hashes ({bcrypt}$2a$12$...).
CREATE TABLE rs_user (
    username            varchar(64)  PRIMARY KEY,
    password_hash       varchar(100) NOT NULL,
    role                varchar(16)  NOT NULL CHECK (role IN ('ADMIN', 'VIEWER')),
    -- Wrong passwords in a row; reset by a successful sign-in. Reaching the limit sets locked_until.
    failed_attempts     integer      NOT NULL DEFAULT 0,
    locked_until        timestamptz,
    password_changed_at timestamptz  NOT NULL DEFAULT now(),
    created_at          timestamptz  NOT NULL DEFAULT now()
);

-- Sign-ins, failures, lockouts and password changes. Usernames are not a foreign key on purpose:
-- attempts on unknown accounts are recorded too.
CREATE TABLE rs_login_event (
    id         bigserial    PRIMARY KEY,
    username   varchar(64)  NOT NULL,
    at         timestamptz  NOT NULL DEFAULT now(),
    outcome    varchar(24)  NOT NULL,
    ip         varchar(64),
    user_agent varchar(512)
);
CREATE INDEX rs_login_event_user_at ON rs_login_event (username, at DESC);
