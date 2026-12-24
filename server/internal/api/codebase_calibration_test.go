package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/KDF5000/steer/server/internal/store"
)

func TestNormalizeCodebaseCalibrationScope(t *testing.T) {
	if got := store.NormalizeCodebaseCalibrationScope(""); got != store.CodebaseCalibrationScopeMR {
		t.Fatalf("empty scope = %q, want %q", got, store.CodebaseCalibrationScopeMR)
	}
	if got := store.NormalizeCodebaseCalibrationScope("mr"); got != store.CodebaseCalibrationScopeMR {
		t.Fatalf("mr scope = %q, want %q", got, store.CodebaseCalibrationScopeMR)
	}
	if got := store.NormalizeCodebaseCalibrationScope("run"); got != store.CodebaseCalibrationScopeRun {
		t.Fatalf("run scope = %q, want %q", got, store.CodebaseCalibrationScopeRun)
	}
	if got := store.NormalizeCodebaseCalibrationScope("unknown"); got != store.CodebaseCalibrationScopeMR {
		t.Fatalf("unknown scope = %q, want %q", got, store.CodebaseCalibrationScopeMR)
	}
}

func TestCodebaseCalibrationRejectsInvalidScope(t *testing.T) {
	s := &Server{}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/codebase/calibration?scope=invalid", nil)
	rec := httptest.NewRecorder()
	s.codebaseCalibration(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d; body = %s", rec.Code, http.StatusBadRequest, rec.Body.String())
	}
}

func TestCodebaseCalibrationRejectsInvalidDays(t *testing.T) {
	s := &Server{}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/codebase/calibration?days=999", nil)
	rec := httptest.NewRecorder()
	s.codebaseCalibration(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d; body = %s", rec.Code, http.StatusBadRequest, rec.Body.String())
	}
}
