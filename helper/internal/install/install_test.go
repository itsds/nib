package install

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const id = "abcdefghijklmnopabcdefghijklmnop"

func tempOptions(t *testing.T, goos string) Options {
	t.Helper()
	root := t.TempDir()
	exe := filepath.Join(root, "Nib Helper.app", "Contents", "MacOS", "nib-helper")
	if goos == "windows" {
		exe = filepath.Join(root, "Programs", "nib-helper.exe")
	}
	return Options{GOOS: goos, Exe: exe, Home: filepath.Join(root, "home"), Dir: filepath.Join(root, "nib"), Registry: &FakeRegistry{}}
}

func read(t *testing.T, path string) Manifest {
	t.Helper()
	m, err := readManifest(path)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestInstall(t *testing.T) {
	t.Run("DSK-43: Windows: manifests in the helper's folder, HKCU keys for every browser, the Run value", func(t *testing.T) {
		o := tempOptions(t, "windows")
		done, err := Install(o, []string{id})
		if err != nil {
			t.Fatal(err)
		}
		if strings.Join(done, ",") != "Google Chrome,Microsoft Edge,Chromium,Firefox" {
			t.Fatalf("set up %v", done)
		}
		reg := o.Registry.(*FakeRegistry)
		for key, want := range map[string]string{
			`Software\Google\Chrome\NativeMessagingHosts\com.itsds.nib`:  "com.itsds.nib.chrome.json",
			`Software\Microsoft\Edge\NativeMessagingHosts\com.itsds.nib`: "com.itsds.nib.chrome.json",
			`Software\Chromium\NativeMessagingHosts\com.itsds.nib`:       "com.itsds.nib.chrome.json",
			`Software\Mozilla\NativeMessagingHosts\com.itsds.nib`:        "com.itsds.nib.firefox.json",
		} {
			path, ok, _ := reg.String(key, "")
			if !ok || path != filepath.Join(o.Dir, want) {
				t.Fatalf("%s = %q", key, path)
			}
		}
		chrome := read(t, filepath.Join(o.Dir, "com.itsds.nib.chrome.json"))
		if chrome.Name != "com.itsds.nib" || chrome.Type != "stdio" || chrome.Path != o.Exe ||
			!slices.Equal(chrome.AllowedOrigins, []string{"chrome-extension://" + id + "/"}) || chrome.AllowedExtensions != nil {
			t.Fatalf("chrome manifest %+v", chrome)
		}
		firefox := read(t, filepath.Join(o.Dir, "com.itsds.nib.firefox.json"))
		if !slices.Equal(firefox.AllowedExtensions, []string{"nib@itsds"}) || firefox.AllowedOrigins != nil {
			t.Fatalf("firefox manifest %+v", firefox)
		}
		if run, _, _ := reg.String(RunKey, LoginName); run != `"`+o.Exe+`"` {
			t.Fatalf("Run = %q", run)
		}
		report, err := Status(o)
		if err != nil || report.SetUpAgain || !report.Login || len(report.Browsers) != 4 || !slices.Equal(report.IDs, []string{id}) {
			t.Fatalf("status %+v %v", report, err)
		}

		if err := Uninstall(o); err != nil {
			t.Fatal(err)
		}
		if len(reg.Values) != 0 {
			t.Fatalf("left in the registry: %v", reg.Values)
		}
		if entries, _ := os.ReadDir(o.Dir); len(entries) != 0 {
			t.Fatalf("left in the folder: %v", entries)
		}
	})

	t.Run("DSK-46: a helper that runs from a temporary place is refused, with where to put it; nothing is written", func(t *testing.T) {
		for _, c := range []struct {
			goos, exe, tmp, says string
		}{
			{"darwin", "/private/var/folders/x/T/AppTranslocation/ABC-123/d/Nib Helper.app/Contents/MacOS/nib-helper", "", "Applications folder"},
			{"windows", `C:\Users\me\AppData\Local\Temp\Temp1_nib-helper-1.4.0-windows.zip\nib-helper.exe`, `C:\Users\me\AppData\Local\temp`, `%LOCALAPPDATA%\Programs\Nib`},
			{"linux", "/tmp/nib/nib-helper", "/tmp", "a folder that stays"},
		} {
			o := tempOptions(t, c.goos)
			o.Exe, o.TempDir = c.exe, c.tmp
			if !strings.Contains(Temporary(o), c.says) {
				t.Fatalf("%s: %q", c.goos, Temporary(o))
			}
			if _, err := Install(o, []string{id}); !errors.Is(err, ErrTemporary) {
				t.Fatalf("%s: %v", c.goos, err)
			}
			if entries, _ := os.ReadDir(o.Dir); len(entries) != 0 {
				t.Fatalf("%s: wrote %v", c.goos, entries)
			}
		}
		// Anywhere else is fine, and the E2E's --manifest-dir isn't checked.
		for _, o := range []Options{
			{GOOS: "darwin", Exe: "/Applications/Nib Helper.app/Contents/MacOS/nib-helper", TempDir: "/private/var/folders/x/T"},
			{GOOS: "windows", Exe: `C:\Users\me\AppData\Local\Programs\Nib\nib-helper.exe`, TempDir: `C:\Users\me\AppData\Local\Temp`},
			{GOOS: "linux", Exe: "/tmpfiles/nib-helper", TempDir: "/tmp"},
		} {
			if why := Temporary(o); why != "" {
				t.Fatalf("%s: %q", o.Exe, why)
			}
		}
		o := tempOptions(t, "linux")
		o.TempDir = filepath.Dir(o.Exe)
		o.ManifestDir = filepath.Join(o.Home, "profile", "NativeMessagingHosts")
		if _, err := Install(o, []string{id}); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("DSK-43: macOS: JSON files for the browsers found, and a LaunchAgent", func(t *testing.T) {
		o := tempOptions(t, "darwin")
		support := filepath.Join(o.Home, "Library", "Application Support")
		for _, dir := range []string{"Google/Chrome", "Mozilla", "BraveSoftware/Brave-Browser"} {
			if err := os.MkdirAll(filepath.Join(support, dir), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		done, err := Install(o, []string{id})
		if err != nil {
			t.Fatal(err)
		}
		if strings.Join(done, ",") != "Google Chrome,Brave,Firefox" {
			t.Fatalf("set up %v", done)
		}
		chrome := read(t, filepath.Join(support, "Google", "Chrome", "NativeMessagingHosts", "com.itsds.nib.json"))
		if chrome.Path != o.Exe || chrome.AllowedOrigins[0] != "chrome-extension://"+id+"/" {
			t.Fatalf("chrome %+v", chrome)
		}
		if _, err := os.Stat(filepath.Join(support, "Microsoft Edge")); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("made a folder for a browser that isn't there")
		}
		firefox := read(t, filepath.Join(support, "Mozilla", "NativeMessagingHosts", "com.itsds.nib.json"))
		if firefox.AllowedExtensions[0] != "nib@itsds" {
			t.Fatalf("firefox %+v", firefox)
		}
		agent, err := os.ReadFile(AgentPath(o.Home))
		if err != nil || !strings.Contains(string(agent), "<string>"+o.Exe+"</string>") || !strings.Contains(string(agent), "<key>RunAtLoad</key>") {
			t.Fatalf("agent %s %v", agent, err)
		}
		report, _ := Status(o)
		if report.SetUpAgain || !report.Login || len(report.Browsers) != 3 {
			t.Fatalf("status %+v", report)
		}

		if err := Uninstall(o); err != nil {
			t.Fatal(err)
		}
		for _, path := range []string{
			filepath.Join(support, "Google", "Chrome", "NativeMessagingHosts", "com.itsds.nib.json"),
			filepath.Join(support, "Mozilla", "NativeMessagingHosts", "com.itsds.nib.json"),
			AgentPath(o.Home),
		} {
			if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("%s is still there", path)
			}
		}
	})

	t.Run("DSK-43: no browser found, or a bad ID: nothing written", func(t *testing.T) {
		o := tempOptions(t, "darwin")
		if _, err := Install(o, []string{id}); !errors.Is(err, ErrNoBrowser) {
			t.Fatalf("err %v", err)
		}
		w := tempOptions(t, "windows")
		if _, err := Install(w, []string{"not-an-id"}); err == nil {
			t.Fatal("accepted a bad ID")
		}
		if len(w.Registry.(*FakeRegistry).Values) != 0 {
			t.Fatal("wrote")
		}
	})

	t.Run("DSK-43: Firefox needs no ID; Chrome's manifest waits for one", func(t *testing.T) {
		o := tempOptions(t, "windows")
		done, err := Install(o, nil)
		if err != nil || strings.Join(done, ",") != "Firefox" {
			t.Fatalf("%v %v", done, err)
		}
	})

	t.Run("DSK-44: the helper moved: status says to set up again", func(t *testing.T) {
		o := tempOptions(t, "windows")
		if _, err := Install(o, []string{id}); err != nil {
			t.Fatal(err)
		}
		o.Exe = filepath.Join(filepath.Dir(o.Exe), "Downloads", "nib-helper.exe")
		report, err := Status(o)
		if err != nil || !report.SetUpAgain || report.Login || !strings.Contains(report.Browsers[0].Problem, "Set up again") {
			t.Fatalf("status %+v %v", report, err)
		}
	})

	t.Run("a test profile's own folder (the desktop E2E)", func(t *testing.T) {
		o := tempOptions(t, "linux")
		o.ManifestDir = filepath.Join(t.TempDir(), "NativeMessagingHosts")
		if _, err := Install(o, []string{id}); err != nil {
			t.Fatal(err)
		}
		data, _ := os.ReadFile(filepath.Join(o.ManifestDir, "com.itsds.nib.json"))
		var m Manifest
		if err := json.Unmarshal(data, &m); err != nil || m.Path != o.Exe {
			t.Fatalf("%s %v", data, err)
		}
		if _, err := os.Stat(AgentPath(o.Home)); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("login item written")
		}
		if err := Uninstall(o); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("a path with spaces and ampersands stays one argument", func(t *testing.T) {
		agent := string(Agent("/Applications/Nib & Co/Nib Helper.app/Contents/MacOS/nib-helper"))
		if !strings.Contains(agent, "Nib &amp; Co/Nib Helper.app") {
			t.Fatal(agent)
		}
	})
}
