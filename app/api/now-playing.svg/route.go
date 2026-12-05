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
	play, err := cachedPlay(r.Context())
	if err != nil {
		log.Error("Now playing badge failed to read the mirror", "err", err)
		// Camo shows a broken image for any other status.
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
	at   time.Time
}

// cachedPlay holds its lock while it reads, so concurrent requests share one query.
func cachedPlay(ctx context.Context) (*play, error) {
	cache.Lock()
	defer cache.Unlock()
	if !cache.at.IsZero() && time.Since(cache.at) < cacheFor {
		return cache.play, nil
	}
	p, err := latestPlay(ctx)
	if err != nil {
		return nil, err
	}
	cache.play, cache.at = p, time.Now()
	return p, nil
}
