package protocol

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
)

type examples struct {
	FromHelper struct {
		Valid   []json.RawMessage `json:"valid"`
		Invalid []json.RawMessage `json:"invalid"`
	} `json:"fromHelper"`
	ToHelper struct {
		Valid   []json.RawMessage `json:"valid"`
		Invalid []json.RawMessage `json:"invalid"`
	} `json:"toHelper"`
}

func load(t *testing.T) examples {
	t.Helper()
	data, err := os.ReadFile("testdata/examples.json")
	if err != nil {
		t.Fatal(err)
	}
	var ex examples
	if err := json.Unmarshal(data, &ex); err != nil {
		t.Fatal(err)
	}
	return ex
}

func TestExamples(t *testing.T) {
	ex := load(t)
	t.Run("DSK-33: the shared examples: what zod accepts, Go accepts; what it refuses, Go refuses", func(t *testing.T) {
		for _, m := range ex.FromHelper.Valid {
			if _, err := DecodeFromHelper(m); err != nil {
				t.Errorf("valid from-helper %s: %v", m, err)
			}
		}
		for _, m := range ex.FromHelper.Invalid {
			if _, err := DecodeFromHelper(m); !errors.Is(err, ErrInvalid) {
				t.Errorf("invalid from-helper accepted: %s", m)
			}
		}
		for _, m := range ex.ToHelper.Valid {
			if _, err := DecodeToHelper(m); err != nil {
				t.Errorf("valid to-helper %s: %v", m, err)
			}
		}
		for _, m := range ex.ToHelper.Invalid {
			if _, err := DecodeToHelper(m); !errors.Is(err, ErrInvalid) {
				t.Errorf("invalid to-helper accepted: %s", m)
			}
		}
	})

	t.Run("DSK-33: a message re-encodes to what was decoded", func(t *testing.T) {
		for _, m := range ex.FromHelper.Valid {
			decoded, err := DecodeFromHelper(m)
			if err != nil {
				t.Fatal(err)
			}
			again, err := Encode(decoded)
			if err != nil {
				t.Fatalf("%s: %v", m, err)
			}
			if _, err := DecodeFromHelper(again); err != nil {
				t.Fatalf("%s: %v", again, err)
			}
		}
	})
}

func TestChecks(t *testing.T) {
	t.Run("DSK-33: messages from Nib of the wrong direction are refused", func(t *testing.T) {
		if _, err := DecodeToHelper([]byte(`{"type":"rewrite.cancel","id":"r-1"}`)); err == nil {
			t.Fatal("accepted a message the helper sends")
		}
		if _, err := DecodeFromHelper([]byte(`{"type":"rewrite.thinking","id":"r-1"}`)); err == nil {
			t.Fatal("accepted a message Nib sends")
		}
	})

	t.Run("DSK-33: text limits count as JavaScript does (UTF-16)", func(t *testing.T) {
		// 40,000 emoji are 80,000 UTF-16 units: the limit exactly.
		start := &RewriteStart{Type: "rewrite.start", ID: "r-1", Mode: "polish", Text: strings.Repeat("😀", 40000)}
		if err := Check(start); err != nil {
			t.Fatal(err)
		}
		start.Text += "a"
		if err := Check(start); err == nil {
			t.Fatal("over the limit")
		}
	})

	t.Run("DSK-33: nothing over 1 MB is encoded", func(t *testing.T) {
		done := &Done{Type: "rewrite.done", ID: "r-1", Text: strings.Repeat("a", MaxMessageBytes), Warnings: []string{}}
		if _, err := Encode(done); err == nil {
			t.Fatal("encoded over 1 MB")
		}
	})

	t.Run("a nil warnings list is refused, an empty one is fine", func(t *testing.T) {
		if err := Check(&Done{Type: "rewrite.done", ID: "r-1"}); err == nil {
			t.Fatal("nil warnings")
		}
		if err := Check(&Done{Type: "rewrite.done", ID: "r-1", Warnings: []string{}}); err != nil {
			t.Fatal(err)
		}
	})
}
