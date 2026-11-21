// Package nomad provides Nomad API client construction and health checks.
package nomad

import (
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"net/http"
	"time"

	"github.com/hashicorp/nomad/api"

	"github.com/hashicorp/nomad/webadmin/internal/store"
)

const httpTimeout = 30 * time.Second

func transport(c *store.Cluster) (*http.Transport, error) {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.TLSClientConfig = &tls.Config{}
	if !c.VerifyTLS {
		tr.TLSClientConfig.InsecureSkipVerify = true //nolint:gosec — user opt-out
	} else if c.CaCert != "" {
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM([]byte(c.CaCert)) {
			return nil, fmt.Errorf("invalid CA certificate")
		}
		tr.TLSClientConfig.RootCAs = pool
	}
	return tr, nil
}

// HTTPClient returns a bare http.Client honoring the cluster's TLS settings.
// timeout <= 0 means no overall deadline (used for streaming proxy requests).
func HTTPClient(c *store.Cluster, timeout time.Duration) (*http.Client, error) {
	tr, err := transport(c)
	if err != nil {
		return nil, err
	}
	return &http.Client{Transport: tr, Timeout: timeout}, nil
}

// ClientFor builds an api.Client for a registered cluster.
func ClientFor(c *store.Cluster) (*api.Client, error) {
	hc, err := HTTPClient(c, httpTimeout)
	if err != nil {
		return nil, err
	}
	cfg := api.DefaultConfig()
	cfg.Address = c.NomadAddr
	cfg.Region = c.Region
	cfg.HttpClient = hc
	if c.Token != "" {
		cfg.SecretID = c.Token
	}
	return api.NewClient(cfg)
}

// Health probes a cluster and returns a summary.
func Health(c *store.Cluster) (map[string]any, error) {
	client, err := ClientFor(c)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"addr": c.NomadAddr}

	leader, err := client.Status().Leader()
	if err != nil {
		return out, fmt.Errorf("leader: %w", err)
	}
	out["leader"] = leader
	out["reachable"] = true

	if peers, err := client.Status().Peers(); err == nil && len(peers) > 0 {
		out["raft_peers"] = peers
	}

	nodes, _, err := client.Nodes().List(nil)
	if err == nil {
		out["nodes"] = len(nodes)
	}
	jobs, _, err := client.Jobs().List(nil)
	if err == nil {
		out["jobs"] = len(jobs)
	}
	return out, nil
}
