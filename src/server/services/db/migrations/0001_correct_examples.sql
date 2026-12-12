-- December 12 gallery review. Only change the audited placements.
-- Hide uncertain replacements via the reversible post block list.
WITH audit(id, model_name, category, destination) AS (
  VALUES
    ('2131466959531442389', 'GPT-6.3 Astra', 'chat', NULL),
    ('2131522474248642570', 'GPT-6.3 Astra', 'chat', NULL),
    ('3n4gc2pesjp2s', 'GPT-6.3 Astra', 'chat', NULL),
    ('2127436401641722051', 'GLM-5.4', 'chat', NULL),
    ('2119330159211773954', 'Claude Sonnet 5.5', 'chat', NULL),
    ('2118350891526897877', 'Claude Sonnet 5.5', 'chat', 'coding'),
    ('2105356684986118611', 'Claude Sonnet 5.5', 'chat', NULL),
    ('2119425541526704567', 'GPT-6.1 Sol', 'chat', NULL),
    ('2129199117028978855', 'Qwen4 35B-A3B', 'chat', NULL),
    ('3n4c6bnasnk2w', 'Qwen4 35B-A3B', 'chat', NULL),
    ('2125584762710466881', 'Claude Opus 5.5', 'coding', NULL),
    ('2120655843154948347', 'Claude Opus 5.5', 'coding', NULL),
    ('2122788215090298969', 'GPT-6.2 Astra', 'coding', NULL),
    ('2122974870250356881', 'Claude Sonnet 5.5', 'coding', NULL),
    ('2122770348974150021', 'Claude Sonnet 5.5', 'coding', NULL),
    ('2104668017258872907', 'Claude Sonnet 5.5', 'agents', 'coding'),
    ('2121997099445231731', 'Claude Sonnet 5.5', 'agents', NULL),
    ('2126184852148138338', 'GPT-6.2 Sol', 'coding', NULL),
    ('2122412344735375576', 'Seedance 2.5', 'video', NULL),
    ('2117259686747705830', 'GPT-6.1 Sol', 'coding', NULL),
    ('2124135141555720653', 'Inkling 2 Mini', 'coding', 'speed'),
    ('2125976852414239014', 'LingSante-3.1-flash', 'reasoning', NULL),
    ('2128103831489953937', 'Grok Imagine Image', 'image', NULL),
    ('2001830523711426644', 'Gemini 2.5 Flash Native Audio Preview Dec 2025', 'speech-to-speech', NULL),
    ('3n3curb7ejf22', 'GLM-5.3-Flash', 'reasoning', NULL),
    ('2131512217782919305', 'GPT-6.3 Astra', 'reasoning', NULL),
    ('2128403657976905948', 'Step 5', 'coding', NULL),
    ('2123031986620997763', 'GPT-6.2 Astra', 'agents', 'coding'),
    ('2119417296112284063', 'GPT-6.1 Sol', 'agents', NULL)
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
