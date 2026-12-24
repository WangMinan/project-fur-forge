CREATE TABLE commission_key_state (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  verifier TEXT NOT NULL,
  cleanup_pending INTEGER NOT NULL CHECK(cleanup_pending IN (0, 1))
);--> statement-breakpoint
INSERT INTO commission_key_state VALUES (1, pii_verifier(), 1);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
PRAGMA legacy_alter_table=ON;--> statement-breakpoint
DROP TRIGGER commission_manual_no_email;--> statement-breakpoint
DROP TRIGGER commission_upload_sessions_consumed_submission;--> statement-breakpoint
CREATE TABLE `__new_commission_submissions` (
  `id` text PRIMARY KEY NOT NULL,
  `receipt_code` text NOT NULL,
  `nickname` text NOT NULL,
  `phone_country_code` text DEFAULT '+86' NOT NULL,
  phone_cipher TEXT CHECK(phone_cipher IS NULL OR (phone_cipher GLOB 'v[1-9]*:*' AND length(phone_cipher) >= 43)),
  qq_cipher TEXT CHECK(qq_cipher IS NULL OR (qq_cipher GLOB 'v[1-9]*:*' AND length(qq_cipher) >= 43)),
  height_cipher TEXT CHECK(height_cipher IS NULL OR (height_cipher GLOB 'v[1-9]*:*' AND length(height_cipher) >= 43)),
  weight_cipher TEXT CHECK(weight_cipher IS NULL OR (weight_cipher GLOB 'v[1-9]*:*' AND length(weight_cipher) >= 43)),
  `design_asset_id` text,
  `status` text DEFAULT 'pending' NOT NULL,
  note_cipher TEXT CHECK(note_cipher IS NULL OR (note_cipher GLOB 'v[1-9]*:*' AND length(note_cipher) >= 43)),
  `handled_at` integer,
  `handled_by` text,
  `version` integer DEFAULT 1 NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  phone_index TEXT CHECK(phone_index IS NULL OR (length(phone_index) = 64 AND phone_index NOT GLOB '*[^0-9a-f]*')),
  qq_index TEXT CHECK(qq_index IS NULL OR (length(qq_index) = 64 AND qq_index NOT GLOB '*[^0-9a-f]*')),
  species TEXT CHECK(species IS NULL OR (species = trim(species) AND length(species) BETWEEN 1 AND 50 AND species NOT GLOB '*[<>]*')),
  email_notification_policy TEXT NOT NULL DEFAULT 'legacy' CHECK(email_notification_policy IN ('legacy','enabled','disabled','unconfigured')),
  email_deletion_pending INTEGER NOT NULL DEFAULT 0 CHECK(email_deletion_pending IN (0,1)),
  deletion_lease_expires_at INTEGER CHECK(deletion_lease_expires_at IS NULL OR (email_deletion_pending = 1 AND deletion_lease_expires_at > 0)),
  origin TEXT NOT NULL DEFAULT 'website' CHECK(origin IN ('website','manual')),
  channel TEXT CHECK(channel IN ('qq','wechat','other')),
  channel_label TEXT CHECK(channel_label IS NULL OR length(trim(channel_label)) BETWEEN 1 AND 50),
  contact_cipher TEXT CHECK(contact_cipher IS NULL OR (contact_cipher GLOB 'v[1-9]*:*' AND length(contact_cipher) >= 43)),
  original_applied_on TEXT,
  historical_handled_on TEXT,
  offline_adult_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(offline_adult_confirmed IN (0,1)),
  offline_privacy_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(offline_privacy_confirmed IN (0,1)),
  created_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT commission_origin_fields CHECK(
    (origin = 'website' AND qq_cipher IS NOT NULL AND height_cipher IS NOT NULL AND weight_cipher IS NOT NULL AND design_asset_id IS NOT NULL AND channel IS NULL)
    OR (origin = 'manual' AND channel IS NOT NULL AND created_by IS NOT NULL AND (phone_cipher IS NOT NULL OR qq_cipher IS NOT NULL OR contact_cipher IS NOT NULL)
      AND (channel != 'other' OR channel_label IS NOT NULL) AND (status != 'accepted' OR (offline_adult_confirmed = 1 AND offline_privacy_confirmed = 1)))) ,
  CHECK((phone_cipher IS NULL) = (phone_index IS NULL)),
  CHECK((qq_cipher IS NULL) = (qq_index IS NULL)),
  FOREIGN KEY (`design_asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`handled_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
  CONSTRAINT "commission_submissions_receipt" CHECK(`receipt_code` = upper(`receipt_code`) AND length(`receipt_code`) BETWEEN 8 AND 24 AND `receipt_code` NOT GLOB '*[^A-Z0-9-]*'),
  CONSTRAINT "commission_submissions_nickname" CHECK(`nickname` = trim(`nickname`) AND length(`nickname`) BETWEEN 1 AND 50),
  CONSTRAINT "commission_submissions_country" CHECK(`phone_country_code` = '+86'),
  CONSTRAINT "commission_submissions_status" CHECK(`status` IN ('pending', 'accepted', 'rejected')),
  CONSTRAINT "commission_submissions_handled" CHECK((`status` = 'pending' AND `handled_at` IS NULL AND `handled_by` IS NULL) OR (`status` IN ('accepted', 'rejected') AND `handled_at` IS NOT NULL AND `handled_by` IS NOT NULL)),
  CONSTRAINT "commission_submissions_version_positive" CHECK(`version` > 0)
);--> statement-breakpoint
INSERT INTO __new_commission_submissions (
  id, receipt_code, nickname, phone_country_code, phone_cipher, qq_cipher, height_cipher, weight_cipher,
  design_asset_id, status, note_cipher, handled_at, handled_by, version, created_at, updated_at,
  species, email_notification_policy, email_deletion_pending, deletion_lease_expires_at,
  origin, channel, channel_label, contact_cipher, original_applied_on, historical_handled_on,
  offline_adult_confirmed, offline_privacy_confirmed, created_by, phone_index, qq_index
) SELECT
  id, receipt_code, nickname, phone_country_code,
  pii_seal(id, 'phoneNumber', phone_number), pii_seal(id, 'qq', qq),
  pii_seal(id, 'heightCm', height_cm), pii_seal(id, 'weightKgTenths', weight_kg_tenths),
  design_asset_id, status, pii_seal(id, 'internalNote', internal_note),
  handled_at, handled_by, version, created_at, updated_at,
  species, email_notification_policy, email_deletion_pending, deletion_lease_expires_at,
  origin, channel, channel_label, pii_seal(id, 'otherContact', other_contact), original_applied_on, historical_handled_on,
  offline_adult_confirmed, offline_privacy_confirmed, created_by, pii_index('phone', phone_number), pii_index('qq', qq)
FROM commission_submissions;--> statement-breakpoint
CREATE TEMP TABLE pii_verify (ok INTEGER NOT NULL CHECK(ok = 1));--> statement-breakpoint
INSERT INTO pii_verify SELECT
  (SELECT count(*) FROM commission_submissions) = (SELECT count(*) FROM __new_commission_submissions)
  AND NOT EXISTS (
    SELECT 1 FROM commission_submissions a LEFT JOIN __new_commission_submissions b ON a.id = b.id
    WHERE b.id IS NULL
       OR pii_open(a.id, 'phoneNumber', b.phone_cipher) IS NOT a.phone_number
       OR pii_open(a.id, 'qq', b.qq_cipher) IS NOT a.qq
       OR pii_open(a.id, 'heightCm', b.height_cipher) IS NOT a.height_cm
       OR pii_open(a.id, 'weightKgTenths', b.weight_cipher) IS NOT a.weight_kg_tenths
       OR pii_open(a.id, 'internalNote', b.note_cipher) IS NOT a.internal_note
       OR pii_open(a.id, 'otherContact', b.contact_cipher) IS NOT a.other_contact
       OR pii_index('phone', a.phone_number) IS NOT b.phone_index
       OR pii_index('qq', a.qq) IS NOT b.qq_index
  );--> statement-breakpoint
UPDATE commission_create_requests SET payload_hash = pii_index('request', payload_hash)
WHERE payload_hash IS NOT NULL;--> statement-breakpoint
DROP TABLE commission_submissions;--> statement-breakpoint
ALTER TABLE __new_commission_submissions RENAME TO commission_submissions;--> statement-breakpoint
CREATE UNIQUE INDEX `commission_submissions_receipt_unique` ON `commission_submissions` (`receipt_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `commission_submissions_design_asset_unique` ON `commission_submissions` (`design_asset_id`);--> statement-breakpoint
CREATE INDEX `commission_submissions_status_created_idx` ON `commission_submissions` (`status`, `created_at`);--> statement-breakpoint
CREATE TRIGGER `commission_submissions_design_asset_insert`
BEFORE INSERT ON `commission_submissions`
WHEN NEW.`design_asset_id` IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM `assets`
  WHERE `id` = NEW.`design_asset_id`
    AND `role` = 'commission_design_reference'
    AND `status` = 'READY'
)
BEGIN
  SELECT RAISE(ABORT, 'commission submission requires a ready design reference');
END;--> statement-breakpoint
CREATE TRIGGER `commission_submissions_design_asset_update`
BEFORE UPDATE OF `design_asset_id` ON `commission_submissions`
WHEN NEW.`design_asset_id` IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM `assets`
  WHERE `id` = NEW.`design_asset_id`
    AND `role` = 'commission_design_reference'
    AND `status` = 'READY'
)
BEGIN
  SELECT RAISE(ABORT, 'commission submission requires a ready design reference');
END;--> statement-breakpoint
CREATE TRIGGER `commission_upload_sessions_consumed_submission`
BEFORE UPDATE OF `status`, `asset_id` ON `commission_upload_sessions`
WHEN NEW.`status` = 'CONSUMED' AND NOT EXISTS (
  SELECT 1 FROM `commission_submissions`
  WHERE `design_asset_id` = NEW.`asset_id`
)
BEGIN
  SELECT RAISE(ABORT, 'consumed commission upload requires a submission');
END;--> statement-breakpoint
CREATE UNIQUE INDEX commission_submissions_pending_qq_unique ON commission_submissions(qq_index) WHERE status='pending' AND origin='website';--> statement-breakpoint
CREATE INDEX commission_submissions_phone_idx ON commission_submissions(phone_index);--> statement-breakpoint
CREATE INDEX commission_submissions_qq_idx ON commission_submissions(qq_index);--> statement-breakpoint
CREATE TRIGGER commission_create_request_delete BEFORE DELETE ON commission_submissions
BEGIN UPDATE commission_create_requests SET payload_hash = NULL WHERE submission_id = OLD.id; END;--> statement-breakpoint
CREATE TRIGGER commission_origin_immutable BEFORE UPDATE OF origin ON commission_submissions
WHEN NEW.origin != OLD.origin BEGIN SELECT RAISE(ABORT,'commission origin is immutable'); END;--> statement-breakpoint
CREATE TRIGGER commission_manual_no_email BEFORE INSERT ON commission_email_notifications
WHEN EXISTS(SELECT 1 FROM commission_submissions WHERE id=NEW.submission_id AND origin='manual')
BEGIN SELECT RAISE(ABORT,'manual commission does not use email'); END;--> statement-breakpoint
INSERT INTO pii_verify SELECT NOT EXISTS (SELECT 1 FROM pragma_foreign_key_check);--> statement-breakpoint
DROP TABLE pii_verify;--> statement-breakpoint
PRAGMA legacy_alter_table=OFF;--> statement-breakpoint
PRAGMA foreign_keys=ON;
