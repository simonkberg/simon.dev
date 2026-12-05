package route

import (
	"strings"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 5, 18, 0, 0, 0, time.UTC)

func TestBadgeFor(t *testing.T) {
	tests := []struct {
		name string
		play *play
		want badge
	}{
		{"nothing", nil, nothingYet},
		{"playing", &play{Artist: "Boards of Canada", Track: "Roygbiv", Album: "Music Has the Right to Children"},
			badge{heading: "now playing", title: "Roygbiv", subtitle: "Boards of Canada — Music Has the Right to Children", live: true}},
		{"played without album", &play{Artist: "Burial", Track: "Archangel", PlayedAt: now.Add(-3 * time.Hour)},
			badge{heading: "last played 3 hours ago", title: "Archangel", subtitle: "Burial"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := badgeFor(tt.play, now); got != tt.want {
				t.Errorf("badgeFor() = %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestAgo(t *testing.T) {
	for d, want := range map[time.Duration]string{
		30 * time.Second: "just now",
		5 * time.Minute:  "5 min ago",
		time.Hour:        "1 hour ago",
		50 * time.Hour:   "2 days ago",
	} {
		if got := ago(d); got != want {
			t.Errorf("ago(%v) = %q, want %q", d, got, want)
		}
	}
}

func TestSVGEscapesAndTruncates(t *testing.T) {
	title := strings.Repeat("a", columns) + "<b>"
	svg := string(badge{heading: "now playing", title: title, subtitle: "A & B"}.svg())
	if !strings.Contains(svg, strings.Repeat("a", columns-1)+"…") {
		t.Errorf("title not truncated to %d columns: %s", columns, svg)
	}
	if strings.Contains(svg, "<b>") || !strings.Contains(svg, "A &amp; B") {
		t.Errorf("text not escaped: %s", svg)
	}
}

func TestTruncate(t *testing.T) {
	tests := []struct{ in, want string }{
		{"abcd", "abcd"},
		{"abcdef", "abc…"},
		{"ab cdef", "ab…"},
		{"日本語の歌", "日…"},
		{"日本", "日本"},
	}
	for _, tt := range tests {
		if got := truncate(tt.in, 4); got != tt.want {
			t.Errorf("truncate(%q, 4) = %q, want %q", tt.in, got, tt.want)
		}
	}
}
