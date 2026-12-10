-- NULL follows the existing status rule for records without an explicit preference.
ALTER TABLE works ADD COLUMN show_in_adoptions integer
  CONSTRAINT works_show_in_adoptions CHECK (show_in_adoptions IN (0, 1));
