-- AB#1234 (story: Freeze and resume an offer with a reason), criterion 1.
-- Adds the freeze flag, reason and time to offers. Frozen is a flag on top of the status, so status is not changed.
-- Existing rows keep their values; the flag defaults to 0 (not frozen) and the reason and time to NULL.

ALTER TABLE offers ADD COLUMN frozen INTEGER NOT NULL DEFAULT 0 CHECK (frozen IN (0, 1));
ALTER TABLE offers ADD COLUMN frozen_reason TEXT;
ALTER TABLE offers ADD COLUMN frozen_at TEXT;
