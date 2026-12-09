-- Undo cursors which were promoted solely by a dry-run. Preserve real successful
-- verification and suite freeze state; raw verdict documents remain auditable.
UPDATE verification_suites s
SET last_verified_commit = COALESCE((
    SELECT r.commit_to FROM verification_runs r
    WHERE r.suite_id = s.id AND NOT r.dry_run AND r.status = 'passed'
      AND r.advance_cursor AND r.commit_to <> ''
    ORDER BY r.created_at DESC LIMIT 1
), ''), updated_at = NOW()
WHERE s.last_verified_commit <> ''
  AND EXISTS (SELECT 1 FROM verification_runs d
              WHERE d.suite_id = s.id AND d.dry_run AND d.status = 'passed'
                AND d.commit_to = s.last_verified_commit)
  AND NOT EXISTS (SELECT 1 FROM verification_runs r
                  WHERE r.suite_id = s.id AND NOT r.dry_run AND r.status = 'passed'
                    AND r.advance_cursor AND r.commit_to = s.last_verified_commit);

UPDATE verification_runs
SET advance_cursor = FALSE, freeze_required = FALSE
WHERE dry_run AND (advance_cursor OR freeze_required);
