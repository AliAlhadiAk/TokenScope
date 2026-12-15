-- no-transaction
-- Continuous aggregates cannot be created inside a transaction block.
-- Every part is idempotent so a half-applied file can run again.
-- statement
CREATE MATERIALIZED VIEW IF NOT EXISTS spend_1m
WITH (timescaledb.continuous) AS
SELECT
  time_bucket(INTERVAL '1 minute', event_time) AS bucket,
  source,
  model,
  count(*)::bigint AS request_count,
  sum(input_tokens)::bigint AS input_tokens,
  sum(output_tokens)::bigint AS output_tokens,
  sum(cache_read_tokens)::bigint AS cache_read_tokens,
  sum(cache_write_tokens)::bigint AS cache_write_tokens,
  sum(cache_write_5m_tokens)::bigint AS cache_write_5m_tokens,
  sum(cache_write_1h_tokens)::bigint AS cache_write_1h_tokens,
  sum(cost_microdollars)::bigint AS priced_cost_microdollars,
  count(cost_microdollars)::bigint AS priced_count,
  sum(CASE WHEN cost_microdollars IS NULL THEN 1 ELSE 0 END)::bigint AS unpriced_count
FROM api_requests
GROUP BY 1, source, model
WITH NO DATA;

-- statement
ALTER MATERIALIZED VIEW spend_1m SET (timescaledb.materialized_only = false);

-- statement
SELECT add_continuous_aggregate_policy('spend_1m',
  start_offset => INTERVAL '2 hours',
  end_offset => INTERVAL '1 minute',
  schedule_interval => INTERVAL '1 minute',
  if_not_exists => true);

-- statement
CREATE MATERIALIZED VIEW IF NOT EXISTS spend_1h
WITH (timescaledb.continuous) AS
SELECT
  time_bucket(INTERVAL '1 hour', event_time) AS bucket,
  source,
  model,
  count(*)::bigint AS request_count,
  sum(input_tokens)::bigint AS input_tokens,
  sum(output_tokens)::bigint AS output_tokens,
  sum(cache_read_tokens)::bigint AS cache_read_tokens,
  sum(cache_write_tokens)::bigint AS cache_write_tokens,
  sum(cache_write_5m_tokens)::bigint AS cache_write_5m_tokens,
  sum(cache_write_1h_tokens)::bigint AS cache_write_1h_tokens,
  sum(cost_microdollars)::bigint AS priced_cost_microdollars,
  count(cost_microdollars)::bigint AS priced_count,
  sum(CASE WHEN cost_microdollars IS NULL THEN 1 ELSE 0 END)::bigint AS unpriced_count
FROM api_requests
GROUP BY 1, source, model
WITH NO DATA;

-- statement
ALTER MATERIALIZED VIEW spend_1h SET (timescaledb.materialized_only = false);

-- statement
SELECT add_continuous_aggregate_policy('spend_1h',
  start_offset => INTERVAL '3 days',
  end_offset => INTERVAL '1 hour',
  schedule_interval => INTERVAL '15 minutes',
  if_not_exists => true);

-- statement
CREATE MATERIALIZED VIEW IF NOT EXISTS spend_1d
WITH (timescaledb.continuous) AS
SELECT
  time_bucket(INTERVAL '1 day', bucket) AS bucket,
  source,
  model,
  sum(request_count)::bigint AS request_count,
  sum(input_tokens)::bigint AS input_tokens,
  sum(output_tokens)::bigint AS output_tokens,
  sum(cache_read_tokens)::bigint AS cache_read_tokens,
  sum(cache_write_tokens)::bigint AS cache_write_tokens,
  sum(cache_write_5m_tokens)::bigint AS cache_write_5m_tokens,
  sum(cache_write_1h_tokens)::bigint AS cache_write_1h_tokens,
  sum(priced_cost_microdollars)::bigint AS priced_cost_microdollars,
  sum(priced_count)::bigint AS priced_count,
  sum(unpriced_count)::bigint AS unpriced_count
FROM spend_1h
GROUP BY 1, source, model
WITH NO DATA;

-- statement
ALTER MATERIALIZED VIEW spend_1d SET (timescaledb.materialized_only = false);

-- statement
SELECT add_continuous_aggregate_policy('spend_1d',
  start_offset => INTERVAL '30 days',
  end_offset => INTERVAL '1 day',
  schedule_interval => INTERVAL '1 hour',
  if_not_exists => true);
