-- Shifts that may be held at the same time as other shifts (e.g. on-call), so the signup
-- overlap check skips them.
ALTER TABLE "shift"
ADD COLUMN "allowOverlap" boolean not null default false;
