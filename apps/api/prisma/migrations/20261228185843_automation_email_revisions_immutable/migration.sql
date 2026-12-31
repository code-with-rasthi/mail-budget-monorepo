-- A saved automation email never changes. Rows may still be deleted with their
-- automation or publication, and the author may be cleared.
CREATE FUNCTION refuse_automation_email_revision_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A saved automation email can''t be changed'
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER refuse_automation_email_revision_change
BEFORE UPDATE ON automation_email_revisions
FOR EACH ROW WHEN (
  (to_jsonb(NEW) - 'created_by_id') IS DISTINCT FROM (to_jsonb(OLD) - 'created_by_id')
  OR (NEW.created_by_id IS NOT NULL AND NEW.created_by_id IS DISTINCT FROM OLD.created_by_id)
)
EXECUTE FUNCTION refuse_automation_email_revision_change();
