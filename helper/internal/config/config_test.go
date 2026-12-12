package config

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestConfig(t *testing.T) {
	t.Run("DSK-39: the file holds the hotkey and IDs only, for your user only", func(t *testing.T) {
		home := t.TempDir()
		t.Setenv(HomeEnv, filepath.Join(home, "nib"))
		id := strings.Repeat("a", 32)
		if err := Save(Config{Hotkey: "Ctrl+Alt+Space", ExtensionIDs: []string{id}}); err != nil {
			t.Fatal(err)
		}
		cfg, err := Load()
		if err != nil || cfg.Hotkey != "Ctrl+Alt+Space" || len(cfg.ExtensionIDs) != 1 {
			t.Fatalf("got %+v, %v", cfg, err)
		}
		if runtime.GOOS != "windows" {
			info, _ := os.Stat(filepath.Join(home, "nib"))
			if info.Mode().Perm() != 0o700 {
				t.Fatalf("folder mode %v", info.Mode().Perm())
			}
			file, _ := os.Stat(filepath.Join(home, "nib", FileName))
			if file.Mode().Perm() != 0o600 {
				t.Fatalf("file mode %v", file.Mode().Perm())
			}
		}
		entries, _ := os.ReadDir(filepath.Join(home, "nib"))
		if len(entries) != 1 {
			t.Fatalf("left files behind: %v", entries)
		}
	})

	t.Run("missing file: defaults; IDs that aren't Chrome IDs are dropped", func(t *testing.T) {
		home := t.TempDir()
		t.Setenv(HomeEnv, home)
		cfg, err := Load()
		if err != nil || cfg.Hotkey != "" {
			t.Fatalf("got %+v, %v", cfg, err)
		}
		os.WriteFile(filepath.Join(home, FileName), []byte(`{"extensionIds":["nope","`+strings.Repeat("p", 32)+`"]}`), 0o600)
		cfg, err = Load()
		if err != nil || len(cfg.ExtensionIDs) != 1 {
			t.Fatalf("got %+v, %v", cfg, err)
		}
	})

	t.Run("DSK-45: a Chrome ID is 32 letters a to p", func(t *testing.T) {
		for id, ok := range map[string]bool{
			strings.Repeat("a", 32): true, strings.Repeat("q", 32): false,
			strings.Repeat("a", 31): false, "chrome-extension://x/": false,
		} {
			if ValidExtensionID(id) != ok {
				t.Errorf("%q: want %v", id, ok)
			}
		}
	})
}
