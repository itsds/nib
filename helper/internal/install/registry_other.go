//go:build !windows

package install

// DefaultRegistry is HKCU on Windows; elsewhere there is none.
func DefaultRegistry() Registry { return nil }
