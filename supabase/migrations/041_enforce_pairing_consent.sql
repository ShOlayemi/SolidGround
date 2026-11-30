-- 041_enforce_pairing_consent.sql
-- CRITICAL: stop signed-in clients from creating a pairing with someone who
-- never agreed to it.
--
-- WHY
--   RLS decides WHICH rows a client may write, not which columns. The
--   "Users insert pairings" / "Users update own pairings" policies only
--   require the caller to be one participant, so a client could set
--   invitee_user_id (or inviter_user_id) to anyone and status = 'completed'.
--   The server then builds a comparison report for that pairing with the
--   service client, exposing the other person's Blueprint scores. Likewise a
--   request's receiver could rewrite connection_requests.from_user_id and
--   then "accept" it on behalf of someone who never sent it.
--
-- WHAT
--   Direct client writes (roles anon/authenticated) may only:
--     pairings             INSERT a pending pairing with no invitee;
--                          UPDATE anything except participants, pinned
--                          sessions, status and invite_code.
--     connection_requests  INSERT as pending; UPDATE status from pending to
--                          accepted/declined, nothing else.
--   Accept / connect / disconnect already run on the server with the service
--   role and are unaffected.
--
-- The guards are SECURITY INVOKER on purpose: current_user is then the role
-- PostgREST switched to. Foreign-key actions (ON DELETE SET NULL) run as the
-- table owner, so deleting an account or session keeps working.
--
-- Additive: no table, row or policy is changed. Existing rows are untouched.

CREATE OR REPLACE FUNCTION public.enforce_pairing_consent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'pending'
       OR NEW.invitee_user_id IS NOT NULL
       OR NEW.invitee_session_id IS NOT NULL THEN
      RAISE EXCEPTION 'a pairing must start pending with no invitee'
        USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.inviter_user_id IS DISTINCT FROM OLD.inviter_user_id
     OR NEW.invitee_user_id IS DISTINCT FROM OLD.invitee_user_id
     OR NEW.inviter_session_id IS DISTINCT FROM OLD.inviter_session_id
     OR NEW.invitee_session_id IS DISTINCT FROM OLD.invitee_session_id
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.invite_code IS DISTINCT FROM OLD.invite_code THEN
    RAISE EXCEPTION 'pairing participants and status can only be changed by the server'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_pairing_consent ON pairings;
CREATE TRIGGER enforce_pairing_consent
  BEFORE INSERT OR UPDATE ON pairings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_pairing_consent();

CREATE OR REPLACE FUNCTION public.enforce_connection_request_consent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'a connection request must start pending'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.from_user_id IS DISTINCT FROM OLD.from_user_id
       OR NEW.to_user_id IS DISTINCT FROM OLD.to_user_id
       OR NEW.relationship_type IS DISTINCT FROM OLD.relationship_type THEN
      RAISE EXCEPTION 'connection request participants and type cannot be changed'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'a handled connection request cannot be reopened'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_connection_request_consent ON connection_requests;
CREATE TRIGGER enforce_connection_request_consent
  BEFORE INSERT OR UPDATE ON connection_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_connection_request_consent();
