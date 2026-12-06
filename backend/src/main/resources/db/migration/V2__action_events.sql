-- Write actions done through Red Skull (restart, delete pod, scale): who, when, what, on which object, outcome.
CREATE TABLE rs_action_event (
    id        bigserial     PRIMARY KEY,
    at        timestamptz   NOT NULL DEFAULT now(),
    username  varchar(64)   NOT NULL,
    action    varchar(24)   NOT NULL,
    namespace varchar(253)  NOT NULL,
    kind      varchar(32)   NOT NULL,
    name      varchar(253)  NOT NULL,
    detail    varchar(512),
    outcome   varchar(8)    NOT NULL CHECK (outcome IN ('OK', 'FAILED')),
    error     varchar(1024)
);
CREATE INDEX rs_action_event_at ON rs_action_event (at DESC);
