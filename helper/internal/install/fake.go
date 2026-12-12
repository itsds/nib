package install

import (
	"strings"
	"sync"
)

// FakeRegistry is HKCU in memory, for tests on any system.
type FakeRegistry struct {
	mu     sync.Mutex
	Values map[string]string
}

func regPath(key, name string) string { return strings.ToLower(key) + "|" + name }

func (f *FakeRegistry) SetString(key, name, value string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.Values == nil {
		f.Values = map[string]string{}
	}
	f.Values[regPath(key, name)] = value
	return nil
}

func (f *FakeRegistry) String(key, name string) (string, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	value, ok := f.Values[regPath(key, name)]
	return value, ok, nil
}

func (f *FakeRegistry) DeleteKey(key string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	prefix := strings.ToLower(key) + "|"
	for k := range f.Values {
		if strings.HasPrefix(k, prefix) {
			delete(f.Values, k)
		}
	}
	return nil
}

func (f *FakeRegistry) DeleteValue(key, name string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.Values, regPath(key, name))
	return nil
}
