-- A bot is one chat with one agent. A conversation that had several keeps its steward
-- when that steward is still a member, otherwise the earliest member. The rest leave.
-- What they already said stays on the timeline. The one who stays is who a message
-- that names nobody goes to.
--
-- All times are epoch milliseconds.

CREATE TEMP TABLE bot_agent (
  conversation_id TEXT NOT NULL PRIMARY KEY,
  agent_id TEXT NOT NULL
);

-- The steward, where they are still in the conversation.
INSERT INTO bot_agent (conversation_id, agent_id)
SELECT p.conversation_id, p.agent_id
  FROM participant p
  JOIN conversation c ON c.id = p.conversation_id
 WHERE p.agent_id = c.steward_id;

-- No steward in the room: the earliest member, and the first written when two joined together.
INSERT INTO bot_agent (conversation_id, agent_id)
SELECT p.conversation_id, p.agent_id
  FROM participant p
 WHERE p.conversation_id NOT IN (SELECT conversation_id FROM bot_agent)
   AND p.rowid = (
     SELECT p2.rowid
       FROM participant p2
      WHERE p2.conversation_id = p.conversation_id
      ORDER BY p2.invited_at, p2.rowid
      LIMIT 1
   );

DELETE FROM participant
 WHERE NOT EXISTS (
   SELECT 1
     FROM bot_agent b
    WHERE b.conversation_id = participant.conversation_id
      AND b.agent_id = participant.agent_id
 );

UPDATE conversation
   SET steward_id = (
     SELECT agent_id FROM participant WHERE participant.conversation_id = conversation.id
   )
 WHERE EXISTS (
   SELECT 1 FROM participant WHERE participant.conversation_id = conversation.id
 );

DROP TABLE bot_agent;
