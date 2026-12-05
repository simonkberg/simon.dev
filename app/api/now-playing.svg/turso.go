package route

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type play struct {
	Artist, Track, Album string
	// Zero while it plays.
	PlayedAt time.Time
}

func (p play) nowPlaying() bool { return p.PlayedAt.IsZero() }

// What the sync last saw playing while it could still renew it, else the latest scrobble, as recentPlays reads them.
const latestSQL = `SELECT played_at, artist, track, album FROM (
  SELECT NULL AS played_at, artist, track, album FROM now_playing WHERE until > ?
  UNION ALL
  SELECT * FROM (SELECT played_at, artist, track, album FROM scrobbles ORDER BY played_at DESC LIMIT 1)
)
ORDER BY played_at IS NULL DESC
LIMIT 1`

var client = &http.Client{Timeout: 5 * time.Second}

type value struct {
	Type  string `json:"type"`
	Value any    `json:"value,omitempty"`
}

type pipelineResponse struct {
	Results []struct {
		Type     string                    `json:"type"`
		Error    *struct{ Message string } `json:"error"`
		Response struct {
			Result struct {
				Rows [][]value `json:"rows"`
			} `json:"result"`
		} `json:"response"`
	} `json:"results"`
}

// latestPlay returns nil when the mirror holds no scrobble yet.
func latestPlay(ctx context.Context) (*play, error) {
	rows, err := query(ctx, latestSQL, time.Now().UnixMilli())
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	row := rows[0]
	if len(row) < 4 {
		return nil, fmt.Errorf("expected 4 columns, got %d", len(row))
	}
	p := &play{Artist: text(row[1]), Track: text(row[2]), Album: text(row[3])}
	if row[0].Type == "integer" {
		ms, err := strconv.ParseInt(text(row[0]), 10, 64)
		if err != nil {
			return nil, err
		}
		p.PlayedAt = time.UnixMilli(ms)
	}
	return p, nil
}

func text(v value) string {
	s, _ := v.Value.(string)
	return s
}

// query runs one statement over Turso's HTTP pipeline, as app/lib/turso.ts does.
func query(ctx context.Context, sql string, args ...int64) ([][]value, error) {
	encoded := make([]value, len(args))
	for i, arg := range args {
		encoded[i] = value{Type: "integer", Value: strconv.FormatInt(arg, 10)}
	}
	body, err := json.Marshal(map[string]any{
		"requests": []any{
			map[string]any{"type": "execute", "stmt": map[string]any{"sql": sql, "args": encoded}},
			map[string]any{"type": "close"},
		},
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, pipelineURL(), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+os.Getenv("TURSO_AUTH_TOKEN"))
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("turso answered %s", res.Status)
	}
	var parsed pipelineResponse
	if err := json.NewDecoder(res.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	if len(parsed.Results) == 0 {
		return nil, errors.New("turso answered no results")
	}
	result := parsed.Results[0]
	if result.Type != "ok" {
		if result.Error != nil {
			return nil, errors.New(result.Error.Message)
		}
		return nil, fmt.Errorf("turso answered %q", result.Type)
	}
	return result.Response.Result.Rows, nil
}

var (
	unsafeDatabaseChars = regexp.MustCompile(`[^a-z0-9-]`)
	libsqlScheme        = regexp.MustCompile(`^(libsql|turso):`)
)

// pipelineURL fills {environment} as env.ts does, so a preview reads its own fork.
func pipelineURL() string {
	url := os.Getenv("TURSO_DATABASE_URL")
	if environment := os.Getenv("RAILWAY_ENVIRONMENT_NAME"); environment != "" {
		database := unsafeDatabaseChars.ReplaceAllString(strings.ToLower(environment), "")
		url = strings.Replace(url, "{environment}", database, 1)
	}
	return strings.TrimSuffix(libsqlScheme.ReplaceAllString(url, "https:"), "/") + "/v2/pipeline"
}
