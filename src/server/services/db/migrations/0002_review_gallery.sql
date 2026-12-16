-- December 15 follow-up to 0001. Match the reviewed placement so a later
-- correction wins. Keep uncertain posts recoverable through the block list.
WITH audit(id, model_name, category, destination) AS (
  VALUES
    -- The screenshot shows the user's prompt.
    ('3n4lohqqzf22u', 'GPT-6.3 Astra', 'chat', NULL),

    -- Finished projects, with no visible agent run.
    ('2131545110831911318', 'GPT-6.3 Astra', 'agents', 'coding'),
    ('3n4gmyuqxbk27', 'GPT-6.3 Astra', 'agents', 'coding'),
    ('2119917226769985785', 'Claude Fable 5.2', 'agents', 'coding'),
    ('2121896696108200213', 'Claude Fable 5.2', 'agents', 'coding'),
    ('2118310642440356283', 'Claude Opus 5.5', 'agents', 'coding'),
    ('2115963759906709829', 'Claude Opus 5.5', 'agents', 'coding'),
    ('hn:50633531', 'Gemini 4 Neon', 'agents', 'coding'),
    ('2124582261374742710', 'Gemini 4 Neon', 'agents', 'coding'),
    ('2128912111648776509', 'MiniMax-M4', 'agents', 'coding'),
    ('2128866371618714106', 'Qwen4 35B-A3B', 'agents', 'coding'),
    ('2124308264456233400', 'GPT-6.2 Sol', 'agents', 'speed'),

    -- Edits, workflow advice, promotions and ambiguous attribution.
    ('2131838661339529245', 'GPT-6.3 Astra', 'agents', NULL),
    ('2131578534569152544', 'GPT-6.3 Astra', 'agents', NULL),
    ('2119899459761131615', 'Claude Fable 5.2', 'agents', NULL),
    ('2120188343870964113', 'Claude Fable 5.2', 'agents', NULL),
    ('2104885267056284104', 'Claude Sonnet 5.5', 'agents', NULL),
    ('2107939634705559974', 'Claude Opus 5.5', 'agents', NULL),
    ('2103475507471806929', 'Claude Opus 5.5', 'agents', NULL),
    ('2103261956375466225', 'GPT-6 Sol', 'agents', NULL),
    ('2102475539827269981', 'GPT-6 Sol', 'agents', NULL),
    ('2126025125996740847', 'Gemini 4 Neon', 'agents', NULL),

    -- The author identifies the footage as GTA VI. The other clips are
    -- a concept reel and an availability announcement.
    ('2130963240272179233', 'GPT-6.3 Astra', 'coding', NULL),
    ('2131482130106773628', 'GPT-6.3 Astra', 'coding', NULL),
    ('2122795495496331291', 'GPT-6.2 Astra', 'coding', NULL)
), moved AS (
  UPDATE posts p SET category = a.destination
  FROM audit a
  WHERE (p.id, p.model_name, p.category) = (a.id, a.model_name, a.category)
    AND a.destination IS NOT NULL
  RETURNING p.id
), hidden AS (
  INSERT INTO blocks (kind, key)
  SELECT 'post', p.id FROM posts p JOIN audit a USING (id, model_name, category)
  WHERE a.destination IS NULL
  ON CONFLICT DO NOTHING
  RETURNING key
)
UPDATE revisions SET revision = revision + 1
WHERE record = 'examples' AND (EXISTS (SELECT FROM moved) OR EXISTS (SELECT FROM hidden));
