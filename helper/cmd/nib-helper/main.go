// Command nib-helper is Nib's desktop helper (docs/PLAN.md, Phase 6b).
//
//	nib-helper                      the tray: hotkey, menu, the flow
//	nib-helper install --extension-id <id> [--extension-id <id>…] [--manifest-dir <dir>] [--no-login]
//	nib-helper uninstall [--manifest-dir <dir>]
//	nib-helper status
//	nib-helper version
//
// When a browser starts it as the native messaging host com.itsds.nib (the
// first argument is chrome-extension://<id>/, or Firefox's manifest path and
// add-on ID), it is the bridge: it relays between the browser and the tray.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/itsds/nib/helper/internal/bridge"
	"github.com/itsds/nib/helper/internal/config"
	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/install"
	"github.com/itsds/nib/helper/internal/ipc"
	"github.com/itsds/nib/helper/internal/platform"
	"github.com/itsds/nib/helper/internal/protocol"
	"github.com/itsds/nib/helper/internal/tray"
	"github.com/itsds/nib/helper/internal/version"
)

// isBridge: the browser started this program as its native messaging host.
func isBridge(args []string) bool {
	if len(args) == 0 {
		return false
	}
	if strings.HasPrefix(args[0], "chrome-extension://") {
		return true
	}
	// Firefox: the manifest's path, then the add-on ID.
	return strings.EqualFold(filepath.Ext(args[0]), ".json") && (len(args) < 2 || args[1] == protocol.FirefoxID)
}

func dialTray() (net.Conn, error) {
	path, err := ipc.SocketPath()
	if err != nil {
		return nil, err
	}
	return ipc.Dial(path, 2*time.Second)
}

func runBridge() int {
	// The bridge writes nothing but frames to stdout, and logs nothing.
	err := bridge.Run(bridge.Options{In: os.Stdin, Out: os.Stdout, Dial: dialTray, Retry: bridge.DefaultRetry})
	if err != nil && !errors.Is(err, io.EOF) {
		return 1
	}
	return 0
}

func options() (install.Options, error) {
	exe, err := os.Executable()
	if err != nil {
		return install.Options{}, err
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	home, _ := os.UserHomeDir()
	dir, err := config.Dir()
	if err != nil {
		return install.Options{}, err
	}
	return install.Options{GOOS: runtime.GOOS, Exe: exe, Home: home, Dir: dir, Registry: install.DefaultRegistry(), TempDir: os.TempDir()}, nil
}

type list []string

func (l *list) String() string     { return strings.Join(*l, ",") }
func (l *list) Set(v string) error { *l = append(*l, strings.Split(v, ",")...); return nil }

func runInstall(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("install", flag.ContinueOnError)
	fs.SetOutput(stderr)
	var ids list
	fs.Var(&ids, "extension-id", "Nib's ID from Options → Desktop helper (repeat for more than one)")
	manifestDir := fs.String("manifest-dir", "", "write only Chrome's manifest into this folder (a browser profile's NativeMessagingHosts)")
	noLogin := fs.Bool("no-login", false, "don't start the helper at login")
	if fs.Parse(args) != nil {
		return 2
	}
	o, err := options()
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	o.ManifestDir, o.NoLogin = *manifestDir, *noLogin
	clean := []string{}
	for _, id := range ids {
		if id = strings.ToLower(strings.TrimSpace(id)); id != "" {
			clean = append(clean, id)
		}
	}
	browsers, err := install.Install(o, clean)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	if o.ManifestDir == "" {
		cfg, _ := config.Load()
		cfg.ExtensionIDs = clean
		if err := config.Save(cfg); err != nil {
			fmt.Fprintln(stderr, err)
			return 1
		}
	}
	fmt.Fprintln(stdout, "Set up for "+strings.Join(browsers, ", ")+".")
	return 0
}

func runUninstall(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("uninstall", flag.ContinueOnError)
	fs.SetOutput(stderr)
	manifestDir := fs.String("manifest-dir", "", "remove only the manifest in this folder")
	if fs.Parse(args) != nil {
		return 2
	}
	o, err := options()
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	o.ManifestDir = *manifestDir
	if err := install.Uninstall(o); err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	fmt.Fprintln(stdout, "Removed. The program itself stays where it is.")
	return 0
}

func runStatus(stdout, stderr io.Writer) int {
	o, err := options()
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	report, err := install.Status(o)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	fmt.Fprintln(stdout, "Nib Helper "+version.Version+" at "+o.Exe)
	if len(report.Browsers) == 0 {
		fmt.Fprintln(stdout, "Not set up: run Set up for browsers… from its menu, or nib-helper install --extension-id <your Nib ID>.")
	}
	for _, e := range report.Browsers {
		line := "  " + e.Browser + ": set up"
		if e.Problem != "" {
			line = "  " + e.Browser + ": " + e.Problem
		}
		fmt.Fprintln(stdout, line)
	}
	if len(report.IDs) > 0 {
		fmt.Fprintln(stdout, "Nib IDs allowed: "+strings.Join(report.IDs, ", "))
	}
	if runtime.GOOS != "linux" {
		fmt.Fprintln(stdout, "Starts at login: "+map[bool]string{true: "yes", false: "no"}[report.Login])
	}
	if conn, err := dialTray(); err == nil {
		conn.Close()
		fmt.Fprintln(stdout, "The tray is running.")
	} else {
		fmt.Fprintln(stdout, "The tray isn't running.")
	}
	if report.SetUpAgain {
		return 1
	}
	return 0
}

func runTray() int {
	p, err := platform.New()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	o, err := options()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	app := &tray.App{
		P: p, GOOS: runtime.GOOS, Install: o, Timing: flow.DefaultTiming,
		Listen: func() (net.Listener, error) {
			if _, err := config.EnsureDir(); err != nil {
				return nil, err
			}
			path, err := ipc.SocketPath()
			if err != nil {
				return nil, err
			}
			return ipc.Listen(path)
		},
	}
	if err := app.Run(); err != nil {
		return 1
	}
	return 0
}

const usage = `Nib Helper rewrites the text you select in any app with Nib.

  nib-helper                                   start the helper (the tray)
  nib-helper install --extension-id <Nib ID>   set it up for your browsers
  nib-helper uninstall                         remove the set-up
  nib-helper status                            what is set up
  nib-helper version
`

func main() {
	args := os.Args[1:]
	if isBridge(args) {
		os.Exit(runBridge())
	}
	command := "run"
	if len(args) > 0 {
		command, args = args[0], args[1:]
	}
	if command != "run" {
		attachConsole()
	}
	switch command {
	case "run":
		os.Exit(runTray())
	case "install":
		os.Exit(runInstall(args, os.Stdout, os.Stderr))
	case "uninstall":
		os.Exit(runUninstall(args, os.Stdout, os.Stderr))
	case "status":
		os.Exit(runStatus(os.Stdout, os.Stderr))
	case "version", "--version":
		fmt.Println(version.Version)
	case "help", "-h", "--help":
		fmt.Print(usage)
	default:
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
}
