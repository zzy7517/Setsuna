-- Mark whether a usage row's cost was computed from a known model price (0 = unpriced / legacy row).
ALTER TABLE usage ADD COLUMN price_known INTEGER NOT NULL DEFAULT 0;

CREATE INDEX usage_conversation ON usage (conversation_id);
CREATE INDEX usage_agent ON usage (agent_id);
