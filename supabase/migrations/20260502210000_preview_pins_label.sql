-- Optional human-readable name on a preview pin.
--
-- Pins were previously identified only by their per-snapshot index
-- (#1, #2, ...) which is fine for a 2-pin canvas but useless for
-- navigating a workspace with dozens. Letting the user name the pin
-- when they create it ("Hero CTA misalignment", "Footer copy typo")
-- gives the workspace pins panel something scannable to render.
--
-- Nullable + bounded length: existing pins keep working unchanged,
-- new pins from the UI always carry a label (the create-pin modal
-- enforces it client-side), and we cap at 80 chars so the panel
-- never has a runaway row that breaks layout.

ALTER TABLE public.preview_pins
  ADD COLUMN label text
    CHECK (label IS NULL OR (length(label) >= 1 AND length(label) <= 80));
