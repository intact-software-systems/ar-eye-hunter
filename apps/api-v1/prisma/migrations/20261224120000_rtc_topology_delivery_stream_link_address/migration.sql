-- The address other API processes dial for this process's replica link (D1250, D1267). Written by the registration
-- insert only; null for a process that starts no links.
ALTER TABLE "rtc_topology_delivery_stream" ADD COLUMN "link_address" TEXT;
