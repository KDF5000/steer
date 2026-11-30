ALTER TABLE integration_cards
  DROP CONSTRAINT IF EXISTS integration_cards_kind_check;

ALTER TABLE integration_cards
  ADD CONSTRAINT integration_cards_kind_check CHECK (kind IN ('task', 'model', 'project', 'challenge'));
