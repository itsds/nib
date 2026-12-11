package nm

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"testing"
)

func TestFrames(t *testing.T) {
	t.Run("DSK-33: a frame round-trips in the machine's byte order", func(t *testing.T) {
		var buf bytes.Buffer
		if err := Write(&buf, []byte(`{"type":"ping"}`), 1024); err != nil {
			t.Fatal(err)
		}
		if got := binary.NativeEndian.Uint32(buf.Bytes()[:4]); got != 15 {
			t.Fatalf("length %d", got)
		}
		got, err := Read(&buf, 1024)
		if err != nil || string(got) != `{"type":"ping"}` {
			t.Fatalf("got %q, %v", got, err)
		}
		if _, err := Read(&buf, 1024); !errors.Is(err, io.EOF) {
			t.Fatalf("want EOF between frames, got %v", err)
		}
	})

	t.Run("DSK-33: an oversized frame is dropped and the next one still reads", func(t *testing.T) {
		var buf bytes.Buffer
		big := bytes.Repeat([]byte("a"), 100)
		header := make([]byte, 4)
		binary.NativeEndian.PutUint32(header, uint32(len(big)))
		buf.Write(header)
		buf.Write(big)
		_ = Write(&buf, []byte(`{}`), 1024)
		if _, err := Read(&buf, 10); !errors.Is(err, ErrTooLarge) {
			t.Fatalf("want ErrTooLarge, got %v", err)
		}
		got, err := Read(&buf, 10)
		if err != nil || string(got) != `{}` {
			t.Fatalf("got %q, %v", got, err)
		}
	})

	t.Run("DSK-33: writing over the limit writes nothing", func(t *testing.T) {
		var buf bytes.Buffer
		if err := Write(&buf, make([]byte, 11), 10); !errors.Is(err, ErrTooLarge) {
			t.Fatalf("want ErrTooLarge, got %v", err)
		}
		if buf.Len() != 0 {
			t.Fatal("wrote something")
		}
	})

	t.Run("DSK-33: a frame cut short is an error, not a message", func(t *testing.T) {
		var buf bytes.Buffer
		header := make([]byte, 4)
		binary.NativeEndian.PutUint32(header, 10)
		buf.Write(header)
		buf.WriteString("abc")
		if _, err := Read(&buf, 100); !errors.Is(err, io.ErrUnexpectedEOF) {
			t.Fatalf("want ErrUnexpectedEOF, got %v", err)
		}
		if _, err := Read(bytes.NewReader([]byte{1, 0}), 100); !errors.Is(err, io.ErrUnexpectedEOF) {
			t.Fatalf("half a header: want ErrUnexpectedEOF, got %v", err)
		}
	})
}
