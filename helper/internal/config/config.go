// Package config is the helper's own folder and settings file. The file holds
// the hotkey and the extension IDs Set up was given: never text (DSK-39).
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
)

// HomeEnv overrides the helper's folder. Tests set it; the browser passes it
// on to the bridge, so both find the same socket.
const HomeEnv = "NIB_HELPER_HOME"

// FileName is the settings file in the helper's folder.
const FileName = "config.json"

// Config is everything the helper keeps between runs.
type Config struct {
	// Hotkey is the hotkey's name, as Parse reads it ("Ctrl+Alt+Space").
	// Empty: the system's default.
	Hotkey string `json:"hotkey,omitempty"`
	// ExtensionIDs are the Chrome extension IDs Set up allowed (DSK-45).
	ExtensionIDs []string `json:"extensionIds,omitempty"`
}

var extensionIDRe = regexp.MustCompile(`^[a-p]{32}$`)

// ValidExtensionID: Chrome's IDs are 32 letters from a to p.
func ValidExtensionID(id string) bool { return extensionIDRe.MatchString(id) }

// Dir is the helper's folder, for your user only: %LOCALAPPDATA%\Nib on
// Windows, ~/Library/Application Support/Nib on macOS.
func Dir() (string, error) {
	if dir := os.Getenv(HomeEnv); dir != "" {
		return filepath.Abs(dir)
	}
	switch runtime.GOOS {
	case "windows":
		base := os.Getenv("LOCALAPPDATA")
		if base == "" {
			return "", errors.New("config: LOCALAPPDATA is not set")
		}
		return filepath.Join(base, "Nib"), nil
	case "darwin":
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(home, "Library", "Application Support", "Nib"), nil
	default:
		base, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(base, "nib"), nil
	}
}

// EnsureDir creates the folder for your user only (0700) and returns it.
func EnsureDir() (string, error) {
	dir, err := Dir()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	if runtime.GOOS != "windows" {
		// MkdirAll keeps an existing folder's mode: make sure it is ours alone.
		if err := os.Chmod(dir, 0o700); err != nil {
			return "", err
		}
	}
	return dir, nil
}

// Load reads the settings; a missing file is the defaults. A file that isn't
// valid is ignored rather than trusted.
func Load() (Config, error) {
	dir, err := Dir()
	if err != nil {
		return Config{}, err
	}
	data, err := os.ReadFile(filepath.Join(dir, FileName))
	if errors.Is(err, os.ErrNotExist) {
		return Config{}, nil
	}
	if err != nil {
		return Config{}, err
	}
	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		return Config{}, fmt.Errorf("config: %s is not valid: %w", FileName, err)
	}
	ids := cfg.ExtensionIDs[:0]
	for _, id := range cfg.ExtensionIDs {
		if ValidExtensionID(id) {
			ids = append(ids, id)
		}
	}
	cfg.ExtensionIDs = ids
	return cfg, nil
}

// Save writes the settings (0600), replacing the file in one step.
func Save(cfg Config) error {
	dir, err := EnsureDir()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".config-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(append(data, '\n')); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp.Name(), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), filepath.Join(dir, FileName))
}
