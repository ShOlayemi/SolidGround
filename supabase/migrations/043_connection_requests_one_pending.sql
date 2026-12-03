-- 043: One pending connection request per pair of people.
--
-- Migration 027 made (from_user_id, to_user_id, status) unique. That also
-- allowed only one 'declined' and one 'accepted' row per direction, so after a
-- request was declined, or accepted and the match later removed, the same
-- person's next request could never be declined or accepted (the status
-- update violated the constraint). Only pending requests need to be unique,
-- and in either direction.
-- Re-runnable.

ALTER TABLE connection_requests DROP CONSTRAINT IF EXISTS connection_requests_unique_pending;

CREATE UNIQUE INDEX IF NOT EXISTS connection_requests_one_pending_per_pair
  ON connection_requests (LEAST(from_user_id, to_user_id), GREATEST(from_user_id, to_user_id))
  WHERE status = 'pending';
