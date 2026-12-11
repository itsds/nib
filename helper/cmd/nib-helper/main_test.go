package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/itsds/nib/helper/internal/config"
)

func TestIsBridge(t *testing.T) {
	yes := [][]string{
		{"chrome-extension://abcdefghijklmnopabcdefghijklmnop/"},
		{"chrome-extension://abcdefghijklmnopabcdefghijklmnop/", "--parent-window=1234"},
		{"/Users/me/Library/Application Support/Mozilla/NativeMessagingHosts/com.itsds.nib.json", "nib@itsds"},
		{`C:\Users\me\AppData\Local\Nib\com.itsds.nib.firefox.json`, "nib@itsds"},
	}
	no := [][]string{{}, {"install"}, {"status"}, {"run"}, {"x.json", "other@addon"}}
	for _, args := range yes {
		if !isBridge(args) {
			t.Errorf("%v: not the bridge", args)
		}
	}
	for _, args := range no {
		if isBridge(args) {
			t.Errorf("%v: the bridge", args)
		}
	}
}

func TestInstallCommand(t *testing.T) {
	t.Run("DSK-43: install into a profile's folder and uninstall, from the command line", func(t *testing.T) {
		t.Setenv(config.HomeEnv, t.TempDir())
		dir := filepath.Join(t.TempDir(), "NativeMessagingHosts")
		var out, errs bytes.Buffer
		if code := runInstall([]string{"--extension-id", "abcdefghijklmnopabcdefghijklmnop", "--manifest-dir", dir}, &out, &errs); code != 0 {
			t.Fatalf("%d %s", code, errs.String())
		}
		data, err := os.ReadFile(filepath.Join(dir, "com.itsds.nib.json"))
		if err != nil || !strings.Contains(string(data), "chrome-extension://abcdefghijklmnopabcdefghijklmnop/") {
			t.Fatalf("%s %v", data, err)
		}
		if code := runInstall([]string{"--extension-id", "nope", "--manifest-dir", dir}, &out, &errs); code == 0 {
			t.Fatal("accepted a bad ID")
		}
		if code := runUninstall([]string{"--manifest-dir", dir}, &out, &errs); code != 0 {
			t.Fatal(errs.String())
		}
		if _, err := os.Stat(filepath.Join(dir, "com.itsds.nib.json")); err == nil {
			t.Fatal("still there")
		}
	})
}
