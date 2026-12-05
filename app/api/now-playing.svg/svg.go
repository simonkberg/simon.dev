package route

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	fontSize    = 14
	headingSize = 12
	// Fallback monospace is wider than Iosevka, so text measured in it fits either.
	advance  = 0.6
	tracking = 0.12

	width        = 440
	charWidth    = fontSize * advance
	headingWidth = headingSize * (advance + tracking)
	// A heading's 1ch padding, in its own size.
	headingPad = headingSize * advance
	inset      = 2 * charWidth
	// The track's "›" and the space after it, as the site's track list indents.
	indent = 2.5 * charWidth
)

var columns = int(math.Floor((width - 2*inset - indent) / charWidth))

// Panes' palette from global.css in hex, both themes; badge.test.ts keeps it in step.
var style = fmt.Sprintf(`
:root { --ground: #fbfcfd; --rule: #d5d8db; --ink: #12161d; --muted: #5e646d; --accent: #ce0697; }
@media (prefers-color-scheme: dark) {
  :root { --ground: #080a0e; --rule: #2b2e33; --ink: #e9ebef; --muted: #9399a1; --accent: #ff87d0; }
}
text { font-family: "Iosevka SS08", Iosevka, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: %dpx; }
.ground { fill: var(--ground); }
.rule { stroke: var(--rule); }
.live { stroke: var(--accent); }
.ink { fill: var(--ink); }
.muted { fill: var(--muted); }
.accent { fill: var(--accent); }
.heading { font-size: %dpx; letter-spacing: %vem; }`, fontSize, headingSize, tracking)

const nowPlaying = "now playing"

type badge struct {
	heading, title, subtitle string
	live                     bool
}

var (
	nothingYet = badge{heading: nowPlaying, title: "nothing yet"}
	offline    = badge{heading: nowPlaying, title: "offline"}
)

// badgeFor describes a play: nil when the mirror holds none.
func badgeFor(p *play, now time.Time) badge {
	if p == nil {
		return nothingYet
	}
	b := badge{heading: nowPlaying, title: p.Track, subtitle: p.Artist, live: p.nowPlaying()}
	if p.Album != "" {
		b.subtitle += " — " + p.Album
	}
	if !b.live {
		b.heading = "last played " + ago(now.Sub(p.PlayedAt))
	}
	return b
}

func (b badge) svg() []byte {
	label := escape(strings.TrimSpace(b.heading + ": " + b.title + " " + b.subtitle))
	heading := "01 " + strings.ToUpper(b.heading)
	pane := "rule"
	if b.live {
		pane = "live"
	}

	var out bytes.Buffer
	fmt.Fprintf(&out, `<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="82" viewBox="0 0 %d 82" role="img" aria-label="%s">`, width, width, label)
	fmt.Fprintf(&out, `<title>%s</title><style>%s</style>`, label, style)
	fmt.Fprintf(&out, `<rect class="ground %s" x="0.5" y="8.5" width="%d" height="73"/>`, pane, width-1)
	// The heading sits in the border, which a strip of ground hides behind it, as on the site.
	fmt.Fprintf(&out, `<rect class="ground" x="%.1f" y="7" width="%.1f" height="3"/>`, inset-headingPad, float64(utf8.RuneCountInString(heading))*headingWidth+2*headingPad)
	fmt.Fprintf(&out, `<text class="heading muted" x="%.1f" y="13">%s</text>`, inset, escape(heading))
	fmt.Fprintf(&out, `<text x="%.1f" y="42"><tspan class="accent">›</tspan><tspan class="ink" x="%.1f">%s</tspan></text>`, inset, inset+indent, escape(truncate(b.title, columns)))
	if b.subtitle != "" {
		fmt.Fprintf(&out, `<text class="muted" x="%.1f" y="62">%s</text>`, inset+indent, escape(truncate(b.subtitle, columns)))
	}
	out.WriteString(`</svg>`)
	return out.Bytes()
}

// truncate fits s in columns of monospace, where CJK and emoji take two.
func truncate(s string, columns int) string {
	used, cut := 0, 0
	for i, r := range s {
		used += runeWidth(r)
		if used > columns {
			return strings.TrimSpace(s[:cut]) + "…"
		}
		// Where to cut, should the rest not fit: room is left for the ellipsis.
		if used <= columns-1 {
			cut = i + utf8.RuneLen(r)
		}
	}
	return s
}

func runeWidth(r rune) int {
	if unicode.In(r, unicode.Han, unicode.Hiragana, unicode.Katakana, unicode.Hangul) ||
		(r >= 0xFF01 && r <= 0xFF60) || (r >= 0x3000 && r <= 0x303F) || r >= 0x1F300 {
		return 2
	}
	return 1
}

func escape(s string) string {
	var b strings.Builder
	xml.EscapeText(&b, []byte(s))
	return b.String()
}

func ago(d time.Duration) string {
	switch {
	case d < time.Minute:
		return "just now"
	case d < time.Hour:
		return fmt.Sprintf("%d min ago", int(d/time.Minute))
	case d < 24*time.Hour:
		return plural(int(d/time.Hour), "hour") + " ago"
	default:
		return plural(int(d/(24*time.Hour)), "day") + " ago"
	}
}

func plural(n int, unit string) string {
	if n == 1 {
		return fmt.Sprintf("%d %s", n, unit)
	}
	return fmt.Sprintf("%d %ss", n, unit)
}
