-- Build the replacement first. Existing website conflicts must be reviewed, never merged automatically.
CREATE UNIQUE INDEX commission_submissions_pending_qq_unique
  ON commission_submissions(qq)
  WHERE status = 'pending' AND origin = 'website';
--> statement-breakpoint
DROP INDEX commission_submissions_pending_phone_unique;
