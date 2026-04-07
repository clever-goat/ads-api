-- Add topic and angle columns to posts for Calendar Intelligence
-- topic: pre-planned content topic (e.g. "Iparági trendek")
-- angle: specific hook/approach (e.g. "3 tipp a remote kultúra építéséhez")
-- Both set by Calendar Intelligence AI (Pro+), null for algorithmic mode (Free/Starter)

ALTER TABLE posts ADD COLUMN topic VARCHAR(255);
ALTER TABLE posts ADD COLUMN angle TEXT;
