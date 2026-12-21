CREATE TABLE IF NOT EXISTS trade_fee_config (
  id SMALLINT PRIMARY KEY,
  fee_rate NUMERIC(5,4) NOT NULL CHECK (fee_rate BETWEEN 0.05 AND 0.10),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO trade_fee_config (id, fee_rate) VALUES (1, 0.05)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS trades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  maker_id UUID NOT NULL REFERENCES players(id),
  taker_id UUID REFERENCES players(id),
  offered_pet_id UUID REFERENCES pets(pet_id),
  requested_pet_id UUID REFERENCES pets(pet_id),
  offered_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  requested_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  offered_gold BIGINT NOT NULL DEFAULT 0 CHECK (offered_gold >= 0),
  requested_gold BIGINT NOT NULL DEFAULT 0 CHECK (requested_gold >= 0),
  fee_rate NUMERIC(5,4) NOT NULL CHECK (fee_rate BETWEEN 0.05 AND 0.10),
  fee_amount BIGINT NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
  create_idempotency_key TEXT,
  accept_idempotency_key TEXT,
  cancel_idempotency_key TEXT,
  create_payload_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  version INT NOT NULL DEFAULT 1,
  CONSTRAINT chk_trade_participants CHECK (maker_id <> taker_id),
  CONSTRAINT chk_trade_assets CHECK (
    offered_pet_id IS NOT NULL OR requested_pet_id IS NOT NULL
    OR jsonb_array_length(offered_items) > 0 OR jsonb_array_length(requested_items) > 0
    OR offered_gold > 0 OR requested_gold > 0
  )
);

CREATE INDEX IF NOT EXISTS idx_trades_active_listings ON trades(maker_id, created_at) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status, created_at);
CREATE INDEX IF NOT EXISTS idx_trades_taker ON trades(taker_id) WHERE taker_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_trades_create_idempotency ON trades(maker_id, create_idempotency_key) WHERE create_idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_trades_accept_idempotency ON trades(accept_idempotency_key) WHERE accept_idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_trades_cancel_idempotency ON trades(cancel_idempotency_key) WHERE cancel_idempotency_key IS NOT NULL;

ALTER TABLE pets ADD COLUMN IF NOT EXISTS locked_in_trade_id UUID;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS locked_in_trade_id UUID;
ALTER TABLE economy_ledger ADD COLUMN IF NOT EXISTS trade_id UUID;
ALTER TABLE economy_ledger ADD COLUMN IF NOT EXISTS balance_after BIGINT;
ALTER TABLE economy_ledger ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_pets_trade_lock ON pets(locked_in_trade_id) WHERE locked_in_trade_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_trade_lock ON inventory_items(locked_in_trade_id) WHERE locked_in_trade_id IS NOT NULL;

ALTER TABLE pet_species ADD COLUMN IF NOT EXISTS base_price BIGINT NOT NULL DEFAULT 0 CHECK (base_price >= 0);
CREATE TABLE IF NOT EXISTS item_prices (
  item_id TEXT PRIMARY KEY,
  unit_price BIGINT NOT NULL CHECK (unit_price >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
