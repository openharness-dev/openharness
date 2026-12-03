package runtime

// Heartbeats tell the control plane a deployed agent is alive and how busy
// it is. Every interval the agent POSTs aggregate counters for the period
// since the last successful heartbeat. Nothing from a conversation is sent:
// no prompts, completions, tool arguments or user identifiers.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"sync"
	"time"
)

// latencyBounds are the upper bounds (ms) of the latency histogram buckets;
// the last bucket counts everything slower.
var latencyBounds = []int64{100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000}

// Counters are request statistics for one period.
type Counters struct {
	Requests  int64   `json:"requests"`
	Errors    int64   `json:"errors"`
	TokensIn  int64   `json:"tokensIn"`
	TokensOut int64   `json:"tokensOut"`
	LatencyMs []int64 `json:"latencyMs"` // counts per bucket, len(latencyBounds)+1
}

func (c *Counters) add(o Counters) {
	c.Requests += o.Requests
	c.Errors += o.Errors
	c.TokensIn += o.TokensIn
	c.TokensOut += o.TokensOut
	if c.LatencyMs == nil {
		c.LatencyMs = make([]int64, len(latencyBounds)+1)
	}
	for i, n := range o.LatencyMs {
		c.LatencyMs[i] += n
	}
}

// Metrics accumulates counters until a heartbeat takes them.
type Metrics struct {
	mu  sync.Mutex
	cur Counters
}

func NewMetrics() *Metrics {
	return &Metrics{cur: Counters{LatencyMs: make([]int64, len(latencyBounds)+1)}}
}

// Observe records one chat request.
func (m *Metrics) Observe(d time.Duration, failed bool, u Usage) {
	ms := d.Milliseconds()
	b := len(latencyBounds)
	for i, ub := range latencyBounds {
		if ms <= ub {
			b = i
			break
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.cur.Requests++
	if failed {
		m.cur.Errors++
	}
	m.cur.TokensIn += int64(u.PromptTokens)
	m.cur.TokensOut += int64(u.CompletionTokens)
	m.cur.LatencyMs[b]++
}

// take returns the counters so far and starts a new period.
func (m *Metrics) take() Counters {
	m.mu.Lock()
	defer m.mu.Unlock()
	c := m.cur
	m.cur = Counters{LatencyMs: make([]int64, len(latencyBounds)+1)}
	return c
}

// putBack returns counters from a failed heartbeat so they go with the next.
func (m *Metrics) putBack(c Counters) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.cur.add(c)
}

// Heartbeat is the JSON body sent to the control plane.
type Heartbeat struct {
	Version         string    `json:"version"`
	Agent           string    `json:"agent"`
	InstanceID      string    `json:"instanceId"`
	StartedAt       time.Time `json:"startedAt"`
	UptimeSeconds   int64     `json:"uptimeSeconds"`
	PeriodSeconds   int64     `json:"periodSeconds"`
	Ready           bool      `json:"ready"`
	LatencyBoundsMs []int64   `json:"latencyBoundsMs"`
	Counters
}

// Heartbeater posts heartbeats. URL and token are read through LookupEnv
// (OPENHARNESS_HEARTBEAT_URL, OPENHARNESS_DEPLOYMENT_TOKEN) on every beat,
// so both can come from the secret source and be rotated.
type Heartbeater struct {
	Version  string
	Agent    string
	Metrics  *Metrics
	Ready    func() bool
	Log      *Logger
	Client   *http.Client
	Interval time.Duration

	instance string
	started  time.Time
	last     time.Time
}

func (h *Heartbeater) Enabled() bool {
	return LookupEnv("OPENHARNESS_HEARTBEAT_URL") != "" && LookupEnv("OPENHARNESS_DEPLOYMENT_TOKEN") != ""
}

// Run sends a heartbeat at start and then every Interval until ctx ends.
func (h *Heartbeater) Run(ctx context.Context) {
	if h.Interval <= 0 {
		h.Interval = time.Minute
	}
	h.started, h.last = time.Now(), time.Now()
	h.instance = instanceID(ctx)
	failures := 0
	for {
		if err := h.Beat(ctx); err != nil {
			failures++
			// Log the first failure and then every tenth, not every minute.
			if h.Log != nil && (failures == 1 || failures%10 == 0) {
				h.Log.Error("heartbeat failed", "err", err.Error(), "failures", failures)
			}
		} else {
			failures = 0
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(h.Interval):
		}
	}
}

// Beat sends one heartbeat with the counters since the last successful one.
func (h *Heartbeater) Beat(ctx context.Context) error {
	url, token := LookupEnv("OPENHARNESS_HEARTBEAT_URL"), LookupEnv("OPENHARNESS_DEPLOYMENT_TOKEN")
	if url == "" || token == "" {
		return nil
	}
	if h.started.IsZero() {
		h.started, h.last = time.Now(), time.Now()
	}
	if h.Client == nil {
		h.Client = &http.Client{Timeout: 10 * time.Second}
	}
	now := time.Now()
	c := h.Metrics.take()
	hb := Heartbeat{
		Version: h.Version, Agent: h.Agent, InstanceID: h.instance, StartedAt: h.started.UTC(),
		UptimeSeconds: int64(now.Sub(h.started).Seconds()), PeriodSeconds: int64(now.Sub(h.last).Seconds()),
		Ready: h.Ready == nil || h.Ready(), LatencyBoundsMs: latencyBounds, Counters: c,
	}
	body, _ := json.Marshal(hb)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		h.Metrics.putBack(c)
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := h.Client.Do(req)
	if err != nil {
		h.Metrics.putBack(c)
		return err
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 4096))
	if res.StatusCode/100 != 2 {
		// 401/403/404: the deployment is gone or the token was rotated; the
		// counters would never be accepted, so drop them.
		if res.StatusCode >= 500 || res.StatusCode == 429 {
			h.Metrics.putBack(c)
		}
		return fmt.Errorf("heartbeat: HTTP %d", res.StatusCode)
	}
	h.last = now
	return nil
}

// instanceID is the EC2 instance id when running on EC2, else the hostname.
func instanceID(ctx context.Context) string {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if tok, err := imdsToken(ctx); err == nil {
		if id, err := imdsGet(ctx, tok, "/latest/meta-data/instance-id"); err == nil && id != "" {
			return id
		}
	}
	h, _ := os.Hostname()
	return h
}
