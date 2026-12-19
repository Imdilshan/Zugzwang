-- Serialize with ladderEvent, including for account changes outside the API.
CREATE FUNCTION invalidate_ladder() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  room text;
  rooms text[];
BEGIN
  IF TG_TABLE_NAME = 'Rating' THEN
    rooms := ARRAY['ladder:' || OLD.category];
  ELSE
    rooms := ARRAY(SELECT 'ladder:' || category FROM "Rating" WHERE "userId" = OLD.id ORDER BY category);
  END IF;
  FOREACH room IN ARRAY rooms LOOP
    PERFORM pg_advisory_xact_lock(hashtext(room));
    INSERT INTO "Outbox" (id, aggregate, version, kind, payload)
    SELECT gen_random_uuid(), room, COALESCE(max(version), 0) + 1, 'ladder.changed', '{}'
    FROM "Outbox" WHERE aggregate = room;
  END LOOP;
  RETURN NULL;
END $$;

CREATE TRIGGER rating_removed AFTER DELETE ON "Rating"
FOR EACH ROW EXECUTE FUNCTION invalidate_ladder();

CREATE TRIGGER player_visibility AFTER UPDATE OF "disabledAt", handle ON "User"
FOR EACH ROW WHEN (OLD."disabledAt" IS DISTINCT FROM NEW."disabledAt" OR OLD.handle IS DISTINCT FROM NEW.handle)
EXECUTE FUNCTION invalidate_ladder();
