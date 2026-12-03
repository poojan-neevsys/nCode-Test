-- AB#1234 (story: Revert an offer to draft for correction), criterion 1.
-- Adds the reverted marker to offers: the reason and time of the last revert. The marker is shown on the draft until the
-- next submit clears it. Existing rows keep NULL, meaning not reverted.

ALTER TABLE offers ADD COLUMN reverted_reason TEXT;
ALTER TABLE offers ADD COLUMN reverted_at TEXT;
