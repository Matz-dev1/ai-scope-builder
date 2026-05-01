-- Region (rectangle) variant of preview pins.
--
-- A pin already has (x_pct, y_pct) for a single point. When width_pct
-- and height_pct are NOT NULL, the pin represents a rectangle whose
-- top-left corner is (x_pct, y_pct) and dimensions are
-- (width_pct, height_pct) — both in percentages of the iframe
-- viewport. NULL on either dimension means "point pin", same shape
-- as before, no migration of existing rows needed.
--
-- The UI uses regions to highlight an area-of-concern instead of a
-- single spot — same comment thread plumbing as point pins
-- (parent_type='pin'), just rendered as an outlined box.

ALTER TABLE public.preview_pins
  ADD COLUMN width_pct numeric(6, 3)
    CHECK (width_pct IS NULL OR (width_pct > 0 AND width_pct <= 100)),
  ADD COLUMN height_pct numeric(6, 3)
    CHECK (height_pct IS NULL OR (height_pct > 0 AND height_pct <= 100));

-- Force consistency: either both dims set, or both null.
ALTER TABLE public.preview_pins
  ADD CONSTRAINT preview_pins_region_dims_pair
  CHECK (
    (width_pct IS NULL AND height_pct IS NULL)
    OR (width_pct IS NOT NULL AND height_pct IS NOT NULL)
  );
