CREATE EXTENSION IF NOT EXISTS timescaledb;

-- Replay protection lives outside the hypertable: a hypertable unique index must
-- include the time column, and an event's timestamp can change.
CREATE TABLE request_keys (
  source      text        NOT NULL,
  event_key   text        NOT NULL,
  event_time  timestamptz NOT NULL,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, event_key)
);

CREATE TABLE api_requests (
  source                text        NOT NULL,
  event_key             text        NOT NULL,
  event_time            timestamptz NOT NULL,
  session_hash          text,
  model                 text,
  input_tokens          bigint,
  output_tokens         bigint,
  cache_read_tokens     bigint,
  cache_write_tokens    bigint,
  cache_write_5m_tokens bigint,
  cache_write_1h_tokens bigint,
  cost_microdollars     bigint,
  cost_origin           text,
  price_version         text
);

SELECT create_hypertable('api_requests', 'event_time', chunk_time_interval => INTERVAL '1 day');

CREATE INDEX api_requests_source_event_key_idx ON api_requests (source, event_key, event_time DESC);

CREATE TABLE collector_checkpoints (
  file_hash   text        PRIMARY KEY,
  byte_offset bigint      NOT NULL,
  size_bytes  bigint      NOT NULL,
  head_hash   text,
  head_length bigint,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pending_refreshes (
  id        bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_time timestamptz NOT NULL,
  to_time   timestamptz NOT NULL
);
