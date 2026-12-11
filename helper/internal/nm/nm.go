// Package nm reads and writes native-messaging frames: a 32-bit length in the
// machine's byte order, then that many bytes of UTF-8 JSON (Chrome's and
// MDN's native messaging docs). The tray's socket uses the same frames.
package nm

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
)

// ErrTooLarge is returned for a frame longer than the limit. The frame's
// bytes have been read and dropped, so the stream can go on (DSK-33).
var ErrTooLarge = errors.New("nm: frame too large")

// Read reads one frame of at most max bytes. io.EOF means the other end
// closed between frames.
func Read(r io.Reader, max int) ([]byte, error) {
	var header [4]byte
	if _, err := io.ReadFull(r, header[:]); err != nil {
		if errors.Is(err, io.ErrUnexpectedEOF) {
			return nil, io.ErrUnexpectedEOF
		}
		return nil, err
	}
	size := binary.NativeEndian.Uint32(header[:])
	if uint64(size) > uint64(max) {
		if _, err := io.CopyN(io.Discard, r, int64(size)); err != nil {
			return nil, fmt.Errorf("nm: dropping an oversized frame: %w", err)
		}
		return nil, ErrTooLarge
	}
	payload := make([]byte, size)
	if _, err := io.ReadFull(r, payload); err != nil {
		if errors.Is(err, io.EOF) {
			return nil, io.ErrUnexpectedEOF
		}
		return nil, err
	}
	return payload, nil
}

// Write writes one frame. A payload over max is refused before anything is
// written, so the stream stays in step.
func Write(w io.Writer, payload []byte, max int) error {
	if len(payload) > max {
		return ErrTooLarge
	}
	frame := make([]byte, 4+len(payload))
	binary.NativeEndian.PutUint32(frame[:4], uint32(len(payload)))
	copy(frame[4:], payload)
	_, err := w.Write(frame)
	return err
}
