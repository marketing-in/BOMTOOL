-- Phase 78: what a placement file says of a part when it names no footprint — its pin count and SMD / THT.
ALTER TABLE "Placement" ADD COLUMN "pins" INTEGER;
ALTER TABLE "Placement" ADD COLUMN "mount" TEXT;
