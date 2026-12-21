CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nickname VARCHAR(32) NOT NULL,
  gold BIGINT NOT NULL DEFAULT 0 CHECK (gold >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pet_species (
  species_id TEXT PRIMARY KEY,
  hunger_decay_hr NUMERIC(5,2) NOT NULL DEFAULT 4.50,
  energy_decay_hr NUMERIC(5,2) NOT NULL DEFAULT 3.50,
  mood_decay_hr NUMERIC(5,2) NOT NULL DEFAULT 3.00,
  clean_decay_hr NUMERIC(5,2) NOT NULL DEFAULT 2.50,
  base_price BIGINT NOT NULL DEFAULT 0 CHECK (base_price >= 0)
);

CREATE TABLE IF NOT EXISTS pets (
  pet_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES players(id),
  species_id TEXT NOT NULL REFERENCES pet_species(species_id),
  nickname VARCHAR(32) NOT NULL,
  evolution_stage SMALLINT NOT NULL DEFAULT 1 CHECK (evolution_stage BETWEEN 1 AND 4),
  xp BIGINT NOT NULL DEFAULT 0,
  level INT NOT NULL DEFAULT 1,
  hunger SMALLINT NOT NULL DEFAULT 100 CHECK (hunger BETWEEN 0 AND 100),
  energy SMALLINT NOT NULL DEFAULT 100 CHECK (energy BETWEEN 0 AND 100),
  mood SMALLINT NOT NULL DEFAULT 100 CHECK (mood BETWEEN 0 AND 100),
  cleanliness SMALLINT NOT NULL DEFAULT 100 CHECK (cleanliness BETWEEN 0 AND 100),
  health SMALLINT NOT NULL DEFAULT 100 CHECK (health BETWEEN 0 AND 100),
  bond SMALLINT NOT NULL DEFAULT 10 CHECK (bond BETWEEN 0 AND 100),
  is_sleeping BOOLEAN NOT NULL DEFAULT FALSE,
  sleep_started_at TIMESTAMPTZ,
  last_fed_at TIMESTAMPTZ,
  last_played_at TIMESTAMPTZ,
  last_cleaned_at TIMESTAMPTZ,
  last_care_sync_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sick_since TIMESTAMPTZ,
  locked_in_trade_id UUID,
  version INT NOT NULL DEFAULT 1,
  CONSTRAINT chk_sleep_state CHECK (
    (is_sleeping = FALSE AND sleep_started_at IS NULL)
    OR (is_sleeping = TRUE AND sleep_started_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_pets_owner ON pets(owner_id);
CREATE INDEX IF NOT EXISTS idx_pets_trade_lock ON pets(locked_in_trade_id) WHERE locked_in_trade_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS inventory_items (
  player_id UUID NOT NULL REFERENCES players(id),
  item_id TEXT NOT NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  locked_in_trade_id UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (player_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_trade_lock ON inventory_items(locked_in_trade_id) WHERE locked_in_trade_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS item_prices (
  item_id TEXT PRIMARY KEY,
  unit_price BIGINT NOT NULL CHECK (unit_price >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS economy_ledger (
  entry_id BIGSERIAL PRIMARY KEY,
  player_id UUID REFERENCES players(id),
  trade_id UUID,
  entry_type TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  balance_after BIGINT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_economy_ledger_player ON economy_ledger(player_id, created_at);
CREATE INDEX IF NOT EXISTS idx_economy_ledger_trade ON economy_ledger(trade_id, created_at);

CREATE TABLE IF NOT EXISTS pet_care_logs (
  care_id BIGSERIAL PRIMARY KEY,
  pet_id UUID NOT NULL REFERENCES pets(pet_id),
  player_id UUID NOT NULL REFERENCES players(id),
  action_type TEXT NOT NULL CHECK (action_type IN ('FEED', 'PLAY', 'SLEEP_TOGGLE', 'CLEAN', 'HEAL', 'EVOLVE')),
  item_id TEXT,
  item_qty INT NOT NULL DEFAULT 0,
  gold_spent BIGINT NOT NULL DEFAULT 0,
  delta_snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION apply_pet_decay(p_pet_id UUID, p_now TIMESTAMPTZ DEFAULT NOW())
RETURNS pets LANGUAGE plpgsql AS $$
DECLARE
  v_pet pets%ROWTYPE;
  v_sp pet_species%ROWTYPE;
  v_hrs NUMERIC;
  v_eff_hrs NUMERIC;
  v_health_loss INT := 0;
BEGIN
  SELECT * INTO v_pet FROM pets WHERE pet_id = p_pet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PET_NOT_FOUND'; END IF;
  IF v_pet.locked_in_trade_id IS NOT NULL OR p_now <= v_pet.last_care_sync_at THEN
    RETURN v_pet;
  END IF;

  SELECT * INTO v_sp FROM pet_species WHERE species_id = v_pet.species_id;
  v_hrs := EXTRACT(EPOCH FROM (p_now - v_pet.last_care_sync_at)) / 3600.0;
  v_pet.hunger := GREATEST(0, v_pet.hunger - ROUND(v_hrs * v_sp.hunger_decay_hr)::INT);
  IF v_pet.is_sleeping THEN
    v_pet.cleanliness := GREATEST(0, v_pet.cleanliness - ROUND(v_hrs * v_sp.clean_decay_hr * 0.5)::INT);
    v_pet.energy := LEAST(100, v_pet.energy + ROUND(v_hrs * 18.0)::INT);
  ELSE
    v_pet.cleanliness := GREATEST(0, v_pet.cleanliness - ROUND(v_hrs * v_sp.clean_decay_hr)::INT);
    v_pet.energy := GREATEST(0, v_pet.energy - ROUND(v_hrs * v_sp.energy_decay_hr)::INT);
  END IF;

  v_eff_hrs := v_hrs * (CASE WHEN v_pet.hunger < 25 OR v_pet.cleanliness < 25 THEN 1.5 ELSE 1.0 END);
  v_pet.mood := GREATEST(0, v_pet.mood - ROUND(v_eff_hrs * v_sp.mood_decay_hr)::INT);
  IF v_pet.hunger = 0 THEN v_health_loss := v_health_loss + ROUND(v_hrs * 4.0)::INT; END IF;
  IF v_pet.cleanliness = 0 THEN v_health_loss := v_health_loss + ROUND(v_hrs * 3.0)::INT; END IF;
  IF v_health_loss > 0 THEN
    v_pet.health := GREATEST(10, v_pet.health - v_health_loss);
    v_pet.sick_since := COALESCE(v_pet.sick_since, p_now);
  ELSIF v_pet.health >= 60 THEN
    v_pet.sick_since := NULL;
  END IF;

  v_pet.last_care_sync_at := p_now;
  v_pet.version := v_pet.version + 1;
  UPDATE pets SET
    hunger = v_pet.hunger,
    energy = v_pet.energy,
    mood = v_pet.mood,
    cleanliness = v_pet.cleanliness,
    health = v_pet.health,
    sick_since = v_pet.sick_since,
    last_care_sync_at = v_pet.last_care_sync_at,
    version = v_pet.version
  WHERE pet_id = p_pet_id;
  RETURN v_pet;
END;
$$;
