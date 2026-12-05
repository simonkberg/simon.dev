package route

import (
	"net/http"
	"testing"
	"time"
)

func TestCachedPlay(t *testing.T) {
	t.Cleanup(func() { cache.play, cache.err, cache.at = nil, nil, time.Time{} })
	request := serveTurso(t, http.StatusOK, rows(`{"type":"null"}`, `{"type":"text","value":"Burial"}`, `{"type":"text","value":"Archangel"}`, `{"type":"text","value":"Untrue"}`))

	for range 2 {
		if _, err := cachedPlay(); err != nil {
			t.Fatal(err)
		}
	}
	if request.count != 1 {
		t.Errorf("queried Turso %d times, want 1", request.count)
	}

	cache.at = time.Now().Add(-cacheFor)
	if _, err := cachedPlay(); err != nil {
		t.Fatal(err)
	}
	if request.count != 2 {
		t.Errorf("queried Turso %d times after the cache ran out, want 2", request.count)
	}
}

func TestCachedPlayKeepsFailures(t *testing.T) {
	t.Cleanup(func() { cache.play, cache.err, cache.at = nil, nil, time.Time{} })
	request := serveTurso(t, http.StatusServiceUnavailable, "")

	for range 2 {
		if _, err := cachedPlay(); err == nil {
			t.Fatal("want an error")
		}
	}
	if request.count != 1 {
		t.Errorf("queried Turso %d times, want 1", request.count)
	}
}
