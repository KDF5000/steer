package store

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Exercise the SQL against PostgreSQL, including databases which have already
// recorded 000062. Compilation alone cannot detect missing query columns.
func TestVerificationTriageJSONMigration(t *testing.T) {
	db := os.Getenv("STEER_TEST_DATABASE_URL")
	if db == "" {
		t.Skip("set STEER_TEST_DATABASE_URL")
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	entries, err := migrationFiles.ReadDir("migrations")
	if err != nil {
		t.Fatal(err)
	}
	const repair = "000063_verification_triage_json.sql"
	for _, upgrade := range []bool{false, true} {
		name := "fresh"
		if upgrade {
			name = "upgrade_from_000062"
		}
		t.Run(name, func(t *testing.T) {
			tx, err := conn.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(ctx)
			schema := "verification_migration_" + strings.ReplaceAll(uuid.NewString(), "-", "")
			if _, err := tx.Exec(ctx, "CREATE SCHEMA "+schema+"; SET LOCAL search_path TO "+schema); err != nil {
				t.Fatal(err)
			}
			apply := func(file string) {
				t.Helper()
				sql, err := migrationFiles.ReadFile("migrations/" + file)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := tx.Exec(ctx, string(sql)); err != nil {
					t.Fatalf("%s: %v", file, err)
				}
			}
			for _, entry := range entries {
				if entry.Name() >= repair || !strings.HasSuffix(entry.Name(), ".sql") {
					continue
				}
				apply(entry.Name())
			}
			seed := func() {
				t.Helper()
				_, err := tx.Exec(ctx, `
					INSERT INTO workspaces(id, name) VALUES ('verify-test', 'Verification test');
					INSERT INTO verification_suites(id, workspace_id, name) VALUES ('suite-test', 'verify-test', 'Suite');
					INSERT INTO verification_runs(id, suite_id, workspace_id, status, log_tail)
					VALUES ('run-test', 'suite-test', 'verify-test', 'failed', 'original evidence');`)
				if err != nil {
					t.Fatal(err)
				}
			}
			if upgrade {
				seed()
			}
			apply(repair)
			if !upgrade {
				seed()
			}
			read := func() VerificationRun {
				t.Helper()
				run, err := scanVerificationRun(tx.QueryRow(ctx, "SELECT "+verificationRunColumns+" FROM verification_runs WHERE id='run-test'"))
				if err != nil {
					t.Fatal(err)
				}
				if run.LogTail != "original evidence" || run.Status != "failed" {
					t.Fatal("existing run changed during migration")
				}
				return run
			}
			if string(read().TriageJSON) != "{}" {
				t.Fatal("triage JSON should default to an empty object")
			}
			if _, err := tx.Exec(ctx, `UPDATE verification_runs SET triage_json='{"category":"test_issue"}'::jsonb WHERE id='run-test'`); err != nil {
				t.Fatal(err)
			}
			apply(repair) // Reapplying must preserve existing reports.
			var triage map[string]string
			if err := json.Unmarshal(read().TriageJSON, &triage); err != nil || triage["category"] != "test_issue" {
				t.Fatalf("triage report was not preserved: %v %v", triage, err)
			}
		})
	}
}

func TestVerificationDryRunCursorMigration(t *testing.T) {
	db := os.Getenv("STEER_TEST_DATABASE_URL")
	if db == "" {
		t.Skip("set STEER_TEST_DATABASE_URL")
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	schema := "verification_cursor_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := tx.Exec(ctx, "CREATE SCHEMA "+schema+"; SET LOCAL search_path TO "+schema); err != nil {
		t.Fatal(err)
	}
	entries, err := migrationFiles.ReadDir("migrations")
	if err != nil {
		t.Fatal(err)
	}
	const repair = "000064_verification_dry_run_cursor.sql"
	for _, entry := range entries {
		if entry.Name() >= repair || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		sql, err := migrationFiles.ReadFile("migrations/" + entry.Name())
		if err != nil {
			t.Fatal(err)
		}
		if _, err = tx.Exec(ctx, string(sql)); err != nil {
			t.Fatalf("%s: %v", entry.Name(), err)
		}
	}
	_, err = tx.Exec(ctx, `INSERT INTO workspaces(id,name) VALUES ('verify-test','Test');
 INSERT INTO verification_suites(id,workspace_id,name,status,last_verified_commit) VALUES
 ('bad','verify-test','Bad','frozen','dry'),('good','verify-test','Good','idle','real'),('fallback','verify-test','Fallback','idle','dry');
 INSERT INTO verification_runs(id,suite_id,workspace_id,status,dry_run,advance_cursor,freeze_required,commit_to,verdict_json) VALUES
 ('bad-dry','bad','verify-test','passed',true,true,true,'dry','{"advance_cursor":true}'),
 ('good-real','good','verify-test','passed',false,true,false,'real','{}'),
 ('good-dry','good','verify-test','passed',true,true,false,'real','{}'),
 ('fallback-real','fallback','verify-test','passed',false,true,false,'real','{}'),
 ('fallback-dry','fallback','verify-test','passed',true,true,false,'dry','{}');`)
	if err != nil {
		t.Fatal(err)
	}
	sql, err := migrationFiles.ReadFile("migrations/" + repair)
	if err != nil {
		t.Fatal(err)
	}
	for repeat := 0; repeat < 2; repeat++ {
		if _, err = tx.Exec(ctx, string(sql)); err != nil {
			t.Fatal(err)
		}
		for id, want := range map[string]string{"bad": "", "good": "real", "fallback": "real"} {
			var cursor string
			if err = tx.QueryRow(ctx, "SELECT last_verified_commit FROM verification_suites WHERE id=$1", id).Scan(&cursor); err != nil || cursor != want {
				t.Fatalf("%s cursor=%s want=%s err=%v", id, cursor, want, err)
			}
		}
	}
	var unsafe int
	if err = tx.QueryRow(ctx, "SELECT count(*) FROM verification_runs WHERE dry_run AND (advance_cursor OR freeze_required)").Scan(&unsafe); err != nil || unsafe != 0 {
		t.Fatalf("unsafe dry runs: %d %v", unsafe, err)
	}
	var state string
	if err = tx.QueryRow(ctx, "SELECT status FROM verification_suites WHERE id='bad'").Scan(&state); err != nil || state != "frozen" {
		t.Fatal("migration changed suite freeze state")
	}
	var raw string
	if err = tx.QueryRow(ctx, "SELECT verdict_json->>'advance_cursor' FROM verification_runs WHERE id='bad-dry'").Scan(&raw); err != nil || raw != "true" {
		t.Fatal("migration modified raw verdict evidence")
	}
}
