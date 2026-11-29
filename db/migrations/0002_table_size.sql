-- Tables can be resized on the floor plan. NULL = the shape's standard size (square 92×92, round 96×96, long 150×92).
-- Sizes are stored unrotated, in canvas pixels; rotation 90/270 swaps them when drawn.
ALTER TABLE dining_tables
  ADD COLUMN width  smallint CHECK (width  BETWEEN 48 AND 480),
  ADD COLUMN height smallint CHECK (height BETWEEN 48 AND 480);
