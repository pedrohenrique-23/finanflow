-- ====================================================================
-- FinanFlow - Tabelas de Investimentos e Movimentações
-- ====================================================================

CREATE TABLE IF NOT EXISTS public.investments (
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  ticker TEXT,
  category TEXT NOT NULL DEFAULT 'renda_fixa',
  institution TEXT,
  quantity NUMERIC,
  invested_amount_cents BIGINT NOT NULL DEFAULT 0,
  current_value_cents BIGINT NOT NULL DEFAULT 0,
  yield_rate_label TEXT,
  maturity_date DATE,
  liquidity TEXT DEFAULT 'diaria',
  notes TEXT,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS public.investment_movements (
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  investment_id TEXT NOT NULL,
  type TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  date DATE NOT NULL,
  quantity_delta NUMERIC,
  reinvested BOOLEAN DEFAULT TRUE,
  notes TEXT,
  linked_transaction_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_investments_user_category ON public.investments(user_id, category);
CREATE INDEX IF NOT EXISTS idx_inv_movements_user_date ON public.investment_movements(user_id, date);
CREATE INDEX IF NOT EXISTS idx_inv_movements_user_inv ON public.investment_movements(user_id, investment_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['investments','investment_movements'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = t AND policyname = 'own_rows'
    ) THEN
      EXECUTE format(
        'CREATE POLICY "own_rows" ON public.%I FOR ALL TO authenticated
           USING ((select auth.uid()) = user_id)
           WITH CHECK ((select auth.uid()) = user_id)', t);
    END IF;
  END LOOP;
END $$;
