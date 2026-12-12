//go:build windows

package install

import "testing"

// On the Windows runner: the real HKCU, under a key of the test's own.
func TestHKCU(t *testing.T) {
	const key = `Software\NibHelperTest\NativeMessagingHosts\com.itsds.nib`
	r := HKCU{}
	t.Cleanup(func() {
		_ = r.DeleteKey(key)
		_ = r.DeleteKey(`Software\NibHelperTest\NativeMessagingHosts`)
		_ = r.DeleteKey(`Software\NibHelperTest`)
	})
	if _, ok, err := r.String(key, ""); ok || err != nil {
		t.Fatalf("before: %v %v", ok, err)
	}
	if err := r.SetString(key, "", `C:\Users\me\AppData\Local\Nib\com.itsds.nib.chrome.json`); err != nil {
		t.Fatal(err)
	}
	if v, ok, err := r.String(key, ""); !ok || err != nil || v != `C:\Users\me\AppData\Local\Nib\com.itsds.nib.chrome.json` {
		t.Fatalf("read %q %v %v", v, ok, err)
	}
	if err := r.DeleteKey(key); err != nil {
		t.Fatal(err)
	}
	if err := r.DeleteKey(key); err != nil {
		t.Fatalf("a missing key: %v", err)
	}
	if err := r.DeleteValue(key, "x"); err != nil {
		t.Fatalf("a missing value: %v", err)
	}
}
