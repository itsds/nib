//go:build !windows && !(darwin && cgo)

package platform

// New: no tray here.
func New() (Platform, error) { return nil, ErrUnsupported }
