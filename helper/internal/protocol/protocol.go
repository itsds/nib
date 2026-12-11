// Package protocol is the desktop helper's side of the messages it exchanges
// with Nib's background (docs/PLAN.md, Phase 6b). The extension's side is
// src/shared/desktop.ts (zod). Both test suites read testdata/examples.json,
// so the two can't drift apart (DSK-33). Every message is checked strictly:
// unknown fields, missing fields, wrong types and values out of range are
// refused, as zod's strict objects do.
package protocol

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"time"
	"unicode/utf16"
)

// Version is raised when a message changes in a way the other side can't
// read. The extension's DESKTOP_PROTOCOL must be the same (DSK-32).
const Version = 1

// HostName is the native-messaging host's name in the manifests Set up writes.
const HostName = "com.itsds.nib"

// MaxMessageBytes is the largest message either side sends: Chrome and
// Firefox refuse bigger ones from a host.
const MaxMessageBytes = 1024 * 1024

// Keepalive is how often the tray and the bridge each send an empty frame on
// the tray's socket. Neither passes one on: the browser never sees them.
// Each side takes three missed ones (Keepalive x 3 of silence) as the other
// side gone, so a tray or bridge that ends without a clean close is noticed
// on every system, not only where the OS reports the close (DSK-26, DSK-29).
const Keepalive = 5 * time.Second

// FirefoxID is Nib's add-on ID in Firefox, fixed once signed.
const FirefoxID = "nib@itsds"

// MaxRewriteChars is the extension's MAX_REWRITE_CHARS (RWR-10). The
// extension also says it in `welcome`; this is the fallback.
const MaxRewriteChars = 20000

// MaxInstructionChars is the longest Custom instruction (src/shared/desktop.ts).
const MaxInstructionChars = 1000

// Modes are the rewrite modes, in the panel's order.
var Modes = []string{"fix", "polish", "professional", "friendly", "concise", "simplify", "custom"}

// OptionsSections are the Options page's sections (OPTIONS_SECTIONS).
var OptionsSections = []string{
	"key", "sites", "dictionary", "writing", "checking", "engine", "budget",
	"usage", "models", "shortcuts", "desktop", "transfer", "diagnostics",
}

// ErrorCodes are Nib's error codes (src/shared/errors.ts).
var ErrorCodes = []string{
	"NO_KEY", "BAD_KEY", "BAD_MODEL", "FORBIDDEN", "RATE_LIMITED", "OVERLOADED",
	"OFFLINE", "NETWORK", "TIMEOUT", "ABORTED", "BUDGET_EXCEEDED", "REFUSED",
	"TRUNCATED", "BAD_RESPONSE", "BAD_REQUEST", "TOO_LARGE", "BILLING",
	"UNSUPPORTED_PAGE", "LT_UNREACHABLE", "LT_BAD_URL", "LT_TIMEOUT",
	"LT_BAD_RESPONSE", "LT_SERVER_ERROR", "LT_NO_ACCESS", "UNKNOWN",
}

var (
	versionRe = regexp.MustCompile(`^\d{1,4}\.\d{1,4}\.\d{1,4}$`)
	idRe      = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)
	hotkeyRe  = regexp.MustCompile(`^[A-Za-z0-9+ ]{1,48}$`)
)

// ----------------------------------------------------------------------------
// From the helper to Nib
// ----------------------------------------------------------------------------

// Bridge is sent by the bridge itself: is the tray there? (DSK-26)
type Bridge struct {
	Type     string `json:"type"`
	State    string `json:"state"`
	Version  string `json:"version"`
	Protocol int    `json:"protocol"`
}

// Hello is the tray's answer to Welcome.
type Hello struct {
	Type          string `json:"type"`
	Version       string `json:"version"`
	Protocol      int    `json:"protocol"`
	OS            string `json:"os"`
	Hotkey        string `json:"hotkey"`
	HotkeyState   string `json:"hotkeyState"`
	Accessibility string `json:"accessibility"`
}

// RewriteStart asks Nib to rewrite your selection.
type RewriteStart struct {
	Type              string `json:"type"`
	ID                string `json:"id"`
	Mode              string `json:"mode"`
	Text              string `json:"text"`
	Instruction       string `json:"instruction,omitempty"`
	ConfirmOverBudget bool   `json:"confirmOverBudget,omitempty"`
}

// RewriteCancel stops a rewrite (DSK-04).
type RewriteCancel struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

// OptionsOpen opens Options at a section ("Open settings", DSK-19).
type OptionsOpen struct {
	Type    string `json:"type"`
	Section string `json:"section"`
}

// ----------------------------------------------------------------------------
// From Nib to the helper
// ----------------------------------------------------------------------------

// Mode is a rewrite mode and its label in the panel.
type Mode struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// Welcome is Nib's first message once the tray is there.
type Welcome struct {
	Type     string `json:"type"`
	Version  string `json:"version"`
	Protocol int    `json:"protocol"`
	Browser  string `json:"browser"`
	MaxChars int    `json:"maxChars"`
	Modes    []Mode `json:"modes"`
}

// Thinking: the model is thinking.
type Thinking struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

// Progress is how many characters arrived: a count, never text.
type Progress struct {
	Type  string `json:"type"`
	ID    string `json:"id"`
	Chars int    `json:"chars"`
}

// Done carries the rewrite, after the panel's clean-up and review.
type Done struct {
	Type       string   `json:"type"`
	ID         string   `json:"id"`
	Text       string   `json:"text"`
	Changed    bool     `json:"changed"`
	Incomplete bool     `json:"incomplete"`
	Warnings   []string `json:"warnings"`
}

// Error is a rewrite that didn't happen, in the extension's words.
type Error struct {
	Type        string `json:"type"`
	ID          string `json:"id"`
	Code        string `json:"code"`
	Message     string `json:"message"`
	CanOverride *bool  `json:"canOverride,omitempty"`
	Section     string `json:"section,omitempty"`
}

// ----------------------------------------------------------------------------
// Checks
// ----------------------------------------------------------------------------

// ErrInvalid is wrapped by every decoding error.
var ErrInvalid = errors.New("protocol: invalid message")

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

// utf16Len counts as JavaScript's String.length does, as zod's limits do.
func utf16Len(s string) int {
	n := 0
	for _, r := range s {
		// Ranging over a string never yields a surrogate: invalid bytes are U+FFFD.
		n += utf16.RuneLen(r)
	}
	return n
}

func checkLen(field, value string, min, max int) error {
	n := utf16Len(value)
	if n < min || n > max {
		return invalid("%s has %d characters", field, n)
	}
	return nil
}

func oneOf(field, value string, allowed []string) error {
	if !slices.Contains(allowed, value) {
		return invalid("%s %q", field, value)
	}
	return nil
}

func matches(field, value string, re *regexp.Regexp) error {
	if !re.MatchString(value) {
		return invalid("%s %q", field, value)
	}
	return nil
}

func protocolOK(p int) error {
	if p < 1 || p > 1000 {
		return invalid("protocol %d", p)
	}
	return nil
}

// fields is the set of a message's fields: required, then optional.
type fields struct {
	required []string
	optional []string
}

var shapes = map[string]fields{
	"bridge":           {required: []string{"type", "state", "version", "protocol"}},
	"hello":            {required: []string{"type", "version", "protocol", "os", "hotkey", "hotkeyState", "accessibility"}},
	"rewrite.start":    {required: []string{"type", "id", "mode", "text"}, optional: []string{"instruction", "confirmOverBudget"}},
	"rewrite.cancel":   {required: []string{"type", "id"}},
	"options.open":     {required: []string{"type", "section"}},
	"welcome":          {required: []string{"type", "version", "protocol", "browser", "maxChars", "modes"}},
	"rewrite.thinking": {required: []string{"type", "id"}},
	"rewrite.progress": {required: []string{"type", "id", "chars"}},
	"rewrite.done":     {required: []string{"type", "id", "text", "changed", "incomplete", "warnings"}},
	"rewrite.error":    {required: []string{"type", "id", "code", "message"}, optional: []string{"canOverride", "section"}},
}

var fromHelperTypes = []string{"bridge", "hello", "rewrite.start", "rewrite.cancel", "options.open"}
var toHelperTypes = []string{"welcome", "rewrite.thinking", "rewrite.progress", "rewrite.done", "rewrite.error"}

// strict decodes a JSON object whose fields are exactly those of its type.
func strict(data []byte, types []string) (string, error) {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return "", invalid("not an object")
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &raw); err != nil {
		return "", invalid("%v", err)
	}
	var kind string
	if err := json.Unmarshal(raw["type"], &kind); err != nil {
		return "", invalid("no type")
	}
	if !slices.Contains(types, kind) {
		return "", invalid("type %q", kind)
	}
	shape := shapes[kind]
	for _, name := range shape.required {
		value, ok := raw[name]
		if !ok || string(value) == "null" {
			return "", invalid("%s without %s", kind, name)
		}
	}
	for name, value := range raw {
		if !slices.Contains(shape.required, name) && !slices.Contains(shape.optional, name) {
			return "", invalid("%s with %s", kind, name)
		}
		if string(value) == "null" {
			return "", invalid("%s with null %s", kind, name)
		}
	}
	return kind, nil
}

func unmarshal(data []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return invalid("%v", err)
	}
	return nil
}

// Check validates a message before it is sent.
func Check(message any) error {
	switch m := message.(type) {
	case *Bridge:
		return firstErr(eq("type", m.Type, "bridge"), oneOf("state", m.State, []string{"waiting", "connected"}),
			matches("version", m.Version, versionRe), protocolOK(m.Protocol))
	case *Hello:
		return firstErr(eq("type", m.Type, "hello"), matches("version", m.Version, versionRe), protocolOK(m.Protocol),
			oneOf("os", m.OS, []string{"windows", "macos", "linux"}), matches("hotkey", m.Hotkey, hotkeyRe),
			oneOf("hotkeyState", m.HotkeyState, []string{"ok", "taken", "invalid"}),
			oneOf("accessibility", m.Accessibility, []string{"ok", "missing", "not-needed"}))
	case *RewriteStart:
		errs := []error{eq("type", m.Type, "rewrite.start"), matches("id", m.ID, idRe), oneOf("mode", m.Mode, Modes),
			checkLen("text", m.Text, 1, MaxRewriteChars*4)}
		if m.Instruction != "" {
			errs = append(errs, checkLen("instruction", m.Instruction, 1, MaxInstructionChars))
		}
		return firstErr(errs...)
	case *RewriteCancel:
		return firstErr(eq("type", m.Type, "rewrite.cancel"), matches("id", m.ID, idRe))
	case *OptionsOpen:
		return firstErr(eq("type", m.Type, "options.open"), oneOf("section", m.Section, OptionsSections))
	case *Welcome:
		errs := []error{eq("type", m.Type, "welcome"), matches("version", m.Version, versionRe), protocolOK(m.Protocol),
			oneOf("browser", m.Browser, []string{"chrome", "firefox"})}
		if m.MaxChars < 1 {
			errs = append(errs, invalid("maxChars %d", m.MaxChars))
		}
		if len(m.Modes) == 0 {
			errs = append(errs, invalid("no modes"))
		}
		for _, mode := range m.Modes {
			errs = append(errs, oneOf("mode", mode.ID, Modes), checkLen("label", mode.Label, 1, 40))
		}
		return firstErr(errs...)
	case *Thinking:
		return firstErr(eq("type", m.Type, "rewrite.thinking"), matches("id", m.ID, idRe))
	case *Progress:
		errs := []error{eq("type", m.Type, "rewrite.progress"), matches("id", m.ID, idRe)}
		if m.Chars < 0 {
			errs = append(errs, invalid("chars %d", m.Chars))
		}
		return firstErr(errs...)
	case *Done:
		errs := []error{eq("type", m.Type, "rewrite.done"), matches("id", m.ID, idRe)}
		if m.Warnings == nil || len(m.Warnings) > 8 {
			errs = append(errs, invalid("warnings"))
		}
		for _, w := range m.Warnings {
			errs = append(errs, checkLen("warning", w, 1, 300))
		}
		return firstErr(errs...)
	case *Error:
		errs := []error{eq("type", m.Type, "rewrite.error"), matches("id", m.ID, idRe), oneOf("code", m.Code, ErrorCodes),
			checkLen("message", m.Message, 1, 300)}
		if m.Section != "" {
			errs = append(errs, oneOf("section", m.Section, OptionsSections))
		}
		return firstErr(errs...)
	}
	return invalid("%T is not a message", message)
}

func eq(field, value, want string) error {
	if value != want {
		return invalid("%s %q", field, value)
	}
	return nil
}

func firstErr(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

func decodeAs(kind string, data []byte) (any, error) {
	var message any
	switch kind {
	case "bridge":
		message = &Bridge{}
	case "hello":
		message = &Hello{}
	case "rewrite.start":
		message = &RewriteStart{}
	case "rewrite.cancel":
		message = &RewriteCancel{}
	case "options.open":
		message = &OptionsOpen{}
	case "welcome":
		message = &Welcome{}
	case "rewrite.thinking":
		message = &Thinking{}
	case "rewrite.progress":
		message = &Progress{}
	case "rewrite.done":
		message = &Done{}
	case "rewrite.error":
		message = &Error{}
	default:
		return nil, invalid("type %q", kind)
	}
	if err := unmarshal(data, message); err != nil {
		return nil, err
	}
	if kind == "welcome" {
		// Each mode is a strict object too.
		var raw struct {
			Modes []map[string]json.RawMessage `json:"modes"`
		}
		_ = json.Unmarshal(data, &raw)
		for _, mode := range raw.Modes {
			if len(mode) != 2 || mode["id"] == nil || mode["label"] == nil {
				return nil, invalid("a mode's fields")
			}
		}
	}
	if err := Check(message); err != nil {
		return nil, err
	}
	return message, nil
}

// DecodeToHelper reads a message from Nib: *Welcome, *Thinking, *Progress,
// *Done or *Error. Anything else is ErrInvalid.
func DecodeToHelper(data []byte) (any, error) {
	kind, err := strict(data, toHelperTypes)
	if err != nil {
		return nil, err
	}
	return decodeAs(kind, data)
}

// DecodeFromHelper reads a message the helper sends: the tests and the
// scripted tray check what goes out with it.
func DecodeFromHelper(data []byte) (any, error) {
	kind, err := strict(data, fromHelperTypes)
	if err != nil {
		return nil, err
	}
	return decodeAs(kind, data)
}

// Encode checks a message and returns its JSON, at most MaxMessageBytes.
func Encode(message any) ([]byte, error) {
	if err := Check(message); err != nil {
		return nil, err
	}
	data, err := json.Marshal(message)
	if err != nil {
		return nil, err
	}
	if len(data) > MaxMessageBytes {
		return nil, invalid("%d bytes", len(data))
	}
	return data, nil
}
