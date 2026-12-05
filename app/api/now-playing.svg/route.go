package route

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// Camo, which serves README images on GitHub, keeps a response only as long as it may.
const cacheControl = "max-age=0, no-cache, no-store, must-revalidate"

// JSON lines shaped like pino's in app/lib/log.ts, since Railway only indexes JSON.
var log = slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
	ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
		switch a.Key {
		case slog.LevelKey:
			return slog.String(a.Key, strings.ToLower(a.Value.String()))
		case slog.TimeKey:
			return slog.Int64(a.Key, a.Value.Time().UnixMilli())
		}
		return a
	},
}))

func GET(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
	w.Header().Set("Cache-Control", cacheControl)
	play, err := cachedPlay()
	if err != nil {
		// Still a 200: Camo shows a broken image for any other status.
		w.Write(offline.svg())
		return
	}
	w.Write(badgeFor(play, time.Now()).svg())
}

// The sync renews the mirror each minute, so a public endpoint needn't read Turso per request.
const cacheFor = 15 * time.Second

var cache struct {
	sync.Mutex
	play *play
	err  error
	at   time.Time
}

// cachedPlay holds its lock while it reads, so concurrent requests share one query. It keeps
// a failure as long, so while Turso hangs, requests wait for one timeout rather than queue up.
func cachedPlay() (*play, error) {
	cache.Lock()
	defer cache.Unlock()
	if cache.at.IsZero() || time.Since(cache.at) >= cacheFor {
		// Detached from any one request, whose client leaving would fail the others' read.
		cache.play, cache.err = latestPlay(context.Background())
		cache.at = time.Now()
		if cache.err != nil {
			log.Error("Now playing badge failed to read the mirror", "err", cache.err)
		}
	}
	return cache.play, cache.err
}
