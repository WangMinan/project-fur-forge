ALTER TABLE works ADD COLUMN home_adoption_order integer
  CHECK (home_adoption_order IS NULL OR (purpose = 'adoption' AND home_adoption_order >= 0));
--> statement-breakpoint
ALTER TABLE works ADD COLUMN show_in_home_adoptions integer NOT NULL DEFAULT 1
  CHECK (show_in_home_adoptions IN (0, 1));
--> statement-breakpoint
WITH candidates AS MATERIALIZED (
  SELECT id, row_number() OVER (
    ORDER BY (publication_status = 'published' AND
        (adoption_status = 'available' OR (adoption_status = 'adopted' AND show_in_adoptions = 1))) IS TRUE DESC,
        (adoption_status = 'available') DESC, updated_at DESC, id
  ) - 1 AS position
  FROM works
  WHERE purpose = 'adoption'
    AND EXISTS (
      SELECT 1 FROM work_assets r JOIN assets a ON a.id = r.asset_id
      WHERE r.work_id = works.id AND r.role IN ('design_sheet', 'adoption_cover')
        AND a.role = r.role AND a.status = 'READY'
    )
)
UPDATE works SET home_adoption_order = c.position
FROM candidates c WHERE works.id = c.id;
