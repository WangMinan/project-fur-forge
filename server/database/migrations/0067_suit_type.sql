ALTER TABLE works ADD COLUMN suit_type TEXT CONSTRAINT works_suit_type CHECK (suit_type IN ('fullsuit','partial'));
--> statement-breakpoint
ALTER TABLE commission_submissions ADD COLUMN suit_type TEXT CONSTRAINT commission_submissions_suit_type CHECK (suit_type IN ('fullsuit','partial'));
