package route

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPipelineURL(t *testing.T) {
	t.Setenv("TURSO_DATABASE_URL", "libsql://simondev-{environment}.turso.io/")
	t.Setenv("RAILWAY_ENVIRONMENT_NAME", "PR #12")
	if got, want := pipelineURL(), "https://simondev-pr12.turso.io/v2/pipeline"; got != want {
		t.Errorf("pipelineURL() = %q, want %q", got, want)
	}
}

// The last request Turso got, and how many.
type tursoRequest struct {
	auth  string
	body  []byte
	count int
}

func serveTurso(t *testing.T, status int, body string) *tursoRequest {
	request := &tursoRequest{}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		request.auth = r.Header.Get("Authorization")
		request.body, _ = io.ReadAll(r.Body)
		request.count++
		w.WriteHeader(status)
		io.WriteString(w, body)
	}))
	t.Cleanup(server.Close)
	t.Setenv("TURSO_DATABASE_URL", strings.Replace(server.URL, "https:", "libsql:", 1))
	t.Setenv("TURSO_AUTH_TOKEN", "token")
	previous := client
	client = server.Client()
	t.Cleanup(func() { client = previous })
	return request
}

func rows(values ...string) string {
	return `{"results":[{"type":"ok","response":{"type":"execute","result":{"rows":[[` + strings.Join(values, ",") + `]]}}},{"type":"ok","response":{"type":"close"}}]}`
}

func TestLatestPlay(t *testing.T) {
	artist, track, album := `{"type":"text","value":"Burial"}`, `{"type":"text","value":"Archangel"}`, `{"type":"text","value":"Untrue"}`

	t.Run("playing", func(t *testing.T) {
		request := serveTurso(t, http.StatusOK, rows(`{"type":"null"}`, artist, track, album))
		got, err := latestPlay(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		if want := (play{Artist: "Burial", Track: "Archangel", Album: "Untrue"}); *got != want {
			t.Errorf("latestPlay() = %+v, want %+v", got, want)
		}
		var sent struct {
			Requests []struct {
				Stmt struct{ Args []value }
			}
		}
		if err := json.Unmarshal(request.body, &sent); err != nil {
			t.Fatal(err)
		}
		if request.auth != "Bearer token" || sent.Requests[0].Stmt.Args[0].Type != "integer" {
			t.Errorf("unexpected request %q %s", request.auth, request.body)
		}
	})

	t.Run("played", func(t *testing.T) {
		serveTurso(t, http.StatusOK, rows(`{"type":"integer","value":"1796493536626"}`, artist, track, album))
		got, err := latestPlay(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		if want := time.UnixMilli(1796493536626); !got.PlayedAt.Equal(want) {
			t.Errorf("PlayedAt = %v, want %v", got.PlayedAt, want)
		}
	})

	t.Run("statement error", func(t *testing.T) {
		serveTurso(t, http.StatusOK, `{"results":[{"type":"error","error":{"message":"no such table"}}]}`)
		if _, err := latestPlay(context.Background()); err == nil || err.Error() != "no such table" {
			t.Errorf("err = %v, want no such table", err)
		}
	})

	t.Run("missing columns", func(t *testing.T) {
		serveTurso(t, http.StatusOK, rows(artist))
		if _, err := latestPlay(context.Background()); err == nil || !strings.Contains(err.Error(), "4 columns") {
			t.Errorf("err = %v, want a column count error", err)
		}
	})

	t.Run("http error", func(t *testing.T) {
		serveTurso(t, http.StatusUnauthorized, "")
		if _, err := latestPlay(context.Background()); err == nil || !strings.Contains(err.Error(), "401") {
			t.Errorf("err = %v, want a 401", err)
		}
	})
}
