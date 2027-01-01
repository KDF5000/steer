package api

import (
	"strings"
	"testing"
)

func TestVerificationModelSelection(t *testing.T) {
	for _, tc := range []struct {
		name      string
		requested *string
		want      string
		invalid   bool
	}{
		{name: "omitted"},
		{name: "default", requested: optionalString("")},
		{name: "selected", requested: optionalString(" GPT-6.1-Sol "), want: "GPT-6.1-Sol"},
		{name: "newline", requested: optionalString("model\nother"), invalid: true},
		{name: "nul", requested: optionalString("model\x00"), invalid: true},
		{name: "too long", requested: optionalString(strings.Repeat("x", 257)), invalid: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := verificationModel(tc.requested)
			if (err != nil) != tc.invalid || got != tc.want {
				t.Fatalf("got %q, %v", got, err)
			}
		})
	}
}

func optionalString(s string) *string { return &s }
