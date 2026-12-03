-- 042: Blueprint version 2 and match priorities.
--
-- 1. match_priorities: topics each person marks as most important for their
--    Alignment Matches, up to three category ids. Owner-only RLS: a partner
--    must never learn which topics the other picked. Matches read both rows
--    with the service role (src/lib/pairings/match.ts) and combine them.
-- 2. ai_insights: owner UPDATE policy. Cached insights written from version 1
--    scores, and cached fallbacks, are regenerated in place. Users had no
--    DELETE or UPDATE policy, so the old delete-then-insert never replaced a
--    cached fallback and every view called the AI again.
-- Re-runnable.

CREATE TABLE IF NOT EXISTS match_priorities (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  categories TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT match_priorities_at_most_three CHECK (coalesce(array_length(categories, 1), 0) <= 3),
  CONSTRAINT match_priorities_known_categories CHECK (
    categories <@ ARRAY[
      'core_values', 'communication', 'lifestyle', 'money', 'career', 'family',
      'children', 'conflict_resolution', 'health_wellness', 'personal_growth',
      'social_life', 'long_term_vision'
    ]::TEXT[]
  )
);

ALTER TABLE match_priorities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own match priorities" ON match_priorities;
CREATE POLICY "Users read own match priorities" ON match_priorities
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own match priorities" ON match_priorities;
CREATE POLICY "Users insert own match priorities" ON match_priorities
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own match priorities" ON match_priorities;
CREATE POLICY "Users update own match priorities" ON match_priorities
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own match priorities" ON match_priorities;
CREATE POLICY "Users delete own match priorities" ON match_priorities
  FOR DELETE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own ai insights" ON ai_insights;
CREATE POLICY "Users update own ai insights" ON ai_insights
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
