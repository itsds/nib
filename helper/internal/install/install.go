// Package install is Set up and Remove (docs/PLAN.md, Phase 6b, design point
// 7; DSK-43, DSK-44): the native messaging host manifests for the browsers,
// how each browser finds them (registry keys under HKCU on Windows, files on
// macOS and Linux), and starting the helper at login. All of it is for your
// user only: nothing needs an administrator.
package install

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/itsds/nib/helper/internal/config"
	"github.com/itsds/nib/helper/internal/protocol"
)

// Description is the manifests' description.
const Description = "Nib Helper: rewrite text in any desktop app with Nib"

// LoginName is the login item's name (Windows Run value; macOS LaunchAgent).
const (
	LoginName  = "Nib Helper"
	AgentLabel = "com.itsds.nib.helper"
)

// Registry is HKEY_CURRENT_USER on Windows. Tests use a fake.
type Registry interface {
	// SetString sets a value; name "" is the key's default value.
	SetString(key, name, value string) error
	// String reads a value; ok is false when the key or value is missing.
	String(key, name string) (value string, ok bool, err error)
	// DeleteKey removes a key; a missing key is not an error.
	DeleteKey(key string) error
	// DeleteValue removes a value; a missing one is not an error.
	DeleteValue(key, name string) error
}

// Options say where to install.
type Options struct {
	// GOOS: "windows", "darwin" or "linux".
	GOOS string
	// Exe is the helper's absolute path (on macOS, the program inside
	// Nib Helper.app).
	Exe string
	// Home is your home folder (macOS, Linux).
	Home string
	// Dir is the helper's own folder (config.Dir).
	Dir string
	// Registry is HKCU (Windows).
	Registry Registry
	// ManifestDir, when set, writes only Chrome's manifest into this folder
	// (a browser profile's NativeMessagingHosts), with no login item: for the
	// desktop E2E and for a browser the helper doesn't know.
	ManifestDir string
	// NoLogin skips the login item.
	NoLogin bool
	// TempDir is the system's temporary folder (os.TempDir): Set up refuses
	// a helper that runs from there (DSK-46).
	TempDir string
}

// Browser is one place a browser looks for host manifests.
type Browser struct {
	Name string
	// Firefox: the manifest allows the add-on ID, not origins.
	Firefox bool
	// RegistryKey (Windows) points at the manifest.
	RegistryKey string
	// Folder (macOS, Linux) holds the manifest; Parent must exist, which
	// means the browser is there.
	Folder, Parent string
}

const hostsKey = `\NativeMessagingHosts\` + protocol.HostName

// Browsers are where each browser looks, on a system (docs/PLAN.md, Phase 6b,
// "What the browsers allow").
func Browsers(goos, home string) []Browser {
	switch goos {
	case "windows":
		return []Browser{
			{Name: "Google Chrome", RegistryKey: `Software\Google\Chrome` + hostsKey},
			{Name: "Microsoft Edge", RegistryKey: `Software\Microsoft\Edge` + hostsKey},
			{Name: "Chromium", RegistryKey: `Software\Chromium` + hostsKey},
			{Name: "Firefox", Firefox: true, RegistryKey: `Software\Mozilla` + hostsKey},
		}
	case "darwin":
		support := filepath.Join(home, "Library", "Application Support")
		at := func(name string, firefox bool, parts ...string) Browser {
			parent := filepath.Join(append([]string{support}, parts...)...)
			return Browser{Name: name, Firefox: firefox, Parent: parent, Folder: filepath.Join(parent, "NativeMessagingHosts")}
		}
		return []Browser{
			at("Google Chrome", false, "Google", "Chrome"),
			at("Microsoft Edge", false, "Microsoft Edge"),
			at("Chromium", false, "Chromium"),
			at("Brave", false, "BraveSoftware", "Brave-Browser"),
			at("Firefox", true, "Mozilla"),
		}
	default:
		at := func(name string, firefox bool, parent, folder string) Browser {
			return Browser{Name: name, Firefox: firefox, Parent: filepath.Join(home, parent), Folder: filepath.Join(home, parent, folder)}
		}
		return []Browser{
			at("Google Chrome", false, filepath.Join(".config", "google-chrome"), "NativeMessagingHosts"),
			at("Microsoft Edge", false, filepath.Join(".config", "microsoft-edge"), "NativeMessagingHosts"),
			at("Chromium", false, filepath.Join(".config", "chromium"), "NativeMessagingHosts"),
			at("Brave", false, filepath.Join(".config", "BraveSoftware", "Brave-Browser"), "NativeMessagingHosts"),
			at("Firefox", true, ".mozilla", "native-messaging-hosts"),
		}
	}
}

// Manifest is a native messaging host manifest.
type Manifest struct {
	Name              string   `json:"name"`
	Description       string   `json:"description"`
	Path              string   `json:"path"`
	Type              string   `json:"type"`
	AllowedOrigins    []string `json:"allowed_origins,omitempty"`
	AllowedExtensions []string `json:"allowed_extensions,omitempty"`
}

// ChromeManifest allows these extension IDs.
func ChromeManifest(exe string, ids []string) Manifest {
	origins := make([]string, 0, len(ids))
	for _, id := range ids {
		origins = append(origins, "chrome-extension://"+id+"/")
	}
	return Manifest{Name: protocol.HostName, Description: Description, Path: exe, Type: "stdio", AllowedOrigins: origins}
}

// FirefoxManifest allows Nib's add-on ID.
func FirefoxManifest(exe string) Manifest {
	return Manifest{
		Name: protocol.HostName, Description: Description, Path: exe, Type: "stdio",
		AllowedExtensions: []string{protocol.FirefoxID},
	}
}

func encode(m Manifest) []byte {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	_ = enc.Encode(m)
	return buf.Bytes()
}

func writeFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// Windows keeps the manifests in the helper's folder, one per kind.
func windowsManifest(dir string, firefox bool) string {
	if firefox {
		return filepath.Join(dir, protocol.HostName+".firefox.json")
	}
	return filepath.Join(dir, protocol.HostName+".chrome.json")
}

const fileName = protocol.HostName + ".json"

// RunKey is where Windows starts programs at login, for your user.
const RunKey = `Software\Microsoft\Windows\CurrentVersion\Run`

// AgentPath is the macOS LaunchAgent.
func AgentPath(home string) string {
	return filepath.Join(home, "Library", "LaunchAgents", AgentLabel+".plist")
}

func xmlEscape(s string) string {
	var buf strings.Builder
	for _, r := range s {
		switch r {
		case '&':
			buf.WriteString("&amp;")
		case '<':
			buf.WriteString("&lt;")
		case '>':
			buf.WriteString("&gt;")
		default:
			buf.WriteRune(r)
		}
	}
	return buf.String()
}

// Agent is the LaunchAgent that starts the helper at login.
func Agent(exe string) []byte {
	return []byte(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>` + AgentLabel + `</string>
	<key>ProgramArguments</key>
	<array>
		<string>` + xmlEscape(exe) + `</string>
		<string>run</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>ProcessType</key>
	<string>Interactive</string>
	<key>LimitLoadToSessionType</key>
	<string>Aqua</string>
</dict>
</plist>
`)
}

// ErrNoBrowser: none of the browsers' folders is there (macOS, Linux).
var ErrNoBrowser = errors.New("install: no Chrome, Edge, Chromium, Brave or Firefox found for your user; open one once, then Set up again")

func quote(exe string) string { return `"` + exe + `"` }

// Install writes the manifests for the browsers found and the login item.
// ids are the Chrome IDs to allow (Firefox needs none). It returns the
// browsers set up.
// ErrTemporary: the helper runs from a place that goes away, so the browsers
// would be set up with a path that won't be there (DSK-46).
var ErrTemporary = errors.New("install: Nib Helper runs from a temporary place")

// Temporary says why the helper's path won't stay, in your words, or "".
// macOS runs an app opened from Downloads before it was moved from a
// temporary copy (App Translocation); Windows runs a program opened inside
// a zip from the temporary folder.
func Temporary(o Options) string {
	// Compared with forward slashes, so either system's paths read the same.
	slashed := func(path string) string { return strings.ReplaceAll(filepath.Clean(path), `\`, "/") }
	exe := slashed(o.Exe)
	if o.GOOS == "darwin" && strings.Contains(exe, "/AppTranslocation/") {
		return "macOS runs this copy of Nib Helper from a temporary place. Move Nib Helper to your Applications folder, open it from there, then Set up again."
	}
	if o.TempDir == "" {
		return ""
	}
	tmp := strings.TrimSuffix(slashed(o.TempDir), "/") + "/"
	if o.GOOS == "windows" {
		// Windows paths ignore case.
		exe, tmp = strings.ToLower(exe), strings.ToLower(tmp)
	}
	if !strings.HasPrefix(exe, tmp) {
		return ""
	}
	if o.GOOS == "windows" {
		return `Nib Helper runs from a temporary folder (was it opened inside the zip?). Extract nib-helper.exe to a folder that stays, such as %LOCALAPPDATA%\Programs\Nib, open it from there, then Set up again.`
	}
	return "Nib Helper runs from a temporary folder. Move it to a folder that stays, open it from there, then Set up again."
}

func Install(o Options, ids []string) ([]string, error) {
	for _, id := range ids {
		if !config.ValidExtensionID(id) {
			return nil, fmt.Errorf("install: %q isn't a Nib ID: copy it from Nib's Options → Desktop helper", id)
		}
	}
	if why := Temporary(o); why != "" && o.ManifestDir == "" {
		return nil, fmt.Errorf("%w: %s", ErrTemporary, why)
	}
	if !filepath.IsAbs(o.Exe) {
		return nil, fmt.Errorf("install: the helper's path %q isn't absolute", o.Exe)
	}
	chrome := encode(ChromeManifest(o.Exe, ids))
	firefox := encode(FirefoxManifest(o.Exe))
	if o.ManifestDir != "" {
		if len(ids) == 0 {
			return nil, errors.New("install: give Nib's ID with --extension-id")
		}
		return []string{o.ManifestDir}, writeFile(filepath.Join(o.ManifestDir, fileName), chrome)
	}

	var done []string
	switch o.GOOS {
	case "windows":
		if o.Registry == nil {
			return nil, errors.New("install: no registry")
		}
		if err := writeFile(windowsManifest(o.Dir, true), firefox); err != nil {
			return nil, err
		}
		if len(ids) > 0 {
			if err := writeFile(windowsManifest(o.Dir, false), chrome); err != nil {
				return nil, err
			}
		}
		for _, b := range Browsers(o.GOOS, o.Home) {
			if !b.Firefox && len(ids) == 0 {
				continue
			}
			if err := o.Registry.SetString(b.RegistryKey, "", windowsManifest(o.Dir, b.Firefox)); err != nil {
				return done, err
			}
			done = append(done, b.Name)
		}
		if !o.NoLogin {
			if err := o.Registry.SetString(RunKey, LoginName, quote(o.Exe)); err != nil {
				return done, err
			}
		}
	default:
		for _, b := range Browsers(o.GOOS, o.Home) {
			if !exists(b.Parent) || (!b.Firefox && len(ids) == 0) {
				continue
			}
			data := chrome
			if b.Firefox {
				data = firefox
			}
			if err := writeFile(filepath.Join(b.Folder, fileName), data); err != nil {
				return done, err
			}
			done = append(done, b.Name)
		}
		if len(done) == 0 {
			return nil, ErrNoBrowser
		}
		if o.GOOS == "darwin" && !o.NoLogin {
			if err := writeFile(AgentPath(o.Home), Agent(o.Exe)); err != nil {
				return done, err
			}
		}
	}
	return done, nil
}

// Uninstall takes away everything Install wrote, for every browser.
func Uninstall(o Options) error {
	var errs []error
	if o.ManifestDir != "" {
		if err := os.Remove(filepath.Join(o.ManifestDir, fileName)); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = append(errs, err)
		}
		return errors.Join(errs...)
	}
	remove := func(path string) {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	switch o.GOOS {
	case "windows":
		for _, b := range Browsers(o.GOOS, o.Home) {
			if o.Registry != nil {
				errs = append(errs, o.Registry.DeleteKey(b.RegistryKey))
			}
		}
		if o.Registry != nil {
			errs = append(errs, o.Registry.DeleteValue(RunKey, LoginName))
		}
		remove(windowsManifest(o.Dir, true))
		remove(windowsManifest(o.Dir, false))
	default:
		for _, b := range Browsers(o.GOOS, o.Home) {
			remove(filepath.Join(b.Folder, fileName))
		}
		if o.GOOS == "darwin" {
			remove(AgentPath(o.Home))
		}
	}
	remove(filepath.Join(o.Dir, config.FileName))
	return errors.Join(errs...)
}

// Entry is one browser's state.
type Entry struct {
	Browser string
	// Manifest is the manifest's path, "" when not set up.
	Manifest string
	// Problem says what's wrong, "" when it's fine.
	Problem string
}

// Report is what `status` says.
type Report struct {
	Browsers []Entry
	// IDs are the Chrome IDs the manifests allow.
	IDs   []string
	Login bool
	// SetUpAgain: the helper moved or the manifests are from elsewhere
	// (DSK-44).
	SetUpAgain bool
}

func readManifest(path string) (Manifest, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Manifest{}, err
	}
	var m Manifest
	err = json.Unmarshal(data, &m)
	return m, err
}

func samePath(a, b string) bool {
	if a == b {
		return true
	}
	ea, errA := filepath.EvalSymlinks(a)
	eb, errB := filepath.EvalSymlinks(b)
	return errA == nil && errB == nil && ea == eb
}

// Status reads back what Install wrote.
func Status(o Options) (Report, error) {
	var r Report
	check := func(name, path string) {
		e := Entry{Browser: name, Manifest: path}
		m, err := readManifest(path)
		switch {
		case err != nil:
			e.Problem = "its manifest is missing: run Set up again"
			r.SetUpAgain = true
		case !samePath(m.Path, o.Exe):
			e.Problem = "it points at " + m.Path + ": run Set up again"
			r.SetUpAgain = true
		}
		for _, origin := range m.AllowedOrigins {
			id := strings.TrimSuffix(strings.TrimPrefix(origin, "chrome-extension://"), "/")
			if !slices.Contains(r.IDs, id) {
				r.IDs = append(r.IDs, id)
			}
		}
		r.Browsers = append(r.Browsers, e)
	}
	if o.ManifestDir != "" {
		check(o.ManifestDir, filepath.Join(o.ManifestDir, fileName))
		return r, nil
	}
	switch o.GOOS {
	case "windows":
		if o.Registry == nil {
			return r, errors.New("install: no registry")
		}
		for _, b := range Browsers(o.GOOS, o.Home) {
			path, ok, err := o.Registry.String(b.RegistryKey, "")
			if err != nil {
				return r, err
			}
			if ok {
				check(b.Name, path)
			}
		}
		value, ok, err := o.Registry.String(RunKey, LoginName)
		if err != nil {
			return r, err
		}
		r.Login = ok && value == quote(o.Exe)
	default:
		for _, b := range Browsers(o.GOOS, o.Home) {
			path := filepath.Join(b.Folder, fileName)
			if exists(path) {
				check(b.Name, path)
			}
		}
		if o.GOOS == "darwin" {
			data, err := os.ReadFile(AgentPath(o.Home))
			r.Login = err == nil && bytes.Equal(data, Agent(o.Exe))
		}
	}
	return r, nil
}
