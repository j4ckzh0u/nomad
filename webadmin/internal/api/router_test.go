package api

import "testing"

func TestPermForPath(t *testing.T) {
	cases := []struct {
		method, path, query string
		wantRes, wantAct    string
	}{
		{"GET", "/v1/jobs", "", "job", "read"},
		{"POST", "/v1/jobs", "", "job", "write"},
		{"DELETE", "/v1/job/nc-7890", "", "job", "write"},
		{"DELETE", "/v1/job/nc-7890", "purge=true", "job", "purge"},
		{"DELETE", "/v1/job/nc-7890", "purge=1", "job", "purge"},
		{"DELETE", "/v1/job/nc-7890", "purge=T", "job", "purge"},
		{"DELETE", "/v1/job/nc-7890", "purge=false&x=1", "job", "write"},
		{"DELETE", "/v1/job/nc-7890", "x=purge=true", "job", "write"},
		{"POST", "/v1/job/nc-7890/scale", "", "job", "scale"},
		{"POST", "/v1/job/nc-7890/stop", "", "job", "stop"},
		{"POST", "/v1/job/nc-7890/dispatch", "", "job", "dispatch"},
		{"POST", "/v1/job/nc-7890/periodic/force", "", "job", "dispatch"},
		{"GET", "/v1/allocations", "", "alloc", "read"},
		{"GET", "/v1/allocation/abc", "", "alloc", "read"},
		{"POST", "/v1/allocation/abc/stop", "", "alloc", "stop"},
		{"PUT", "/v1/client/allocation/abc/restart", "", "alloc", "restart"},
		{"PUT", "/v1/client/allocation/abc/signal", "", "alloc", "write"},
		{"GET", "/v1/client/fs/logs/abc", "", "alloc", "logs"},
		{"GET", "/v1/client/fs/ls/abc", "", "alloc", "read"},
		{"GET", "/v1/client/allocation/abc/exec", "task=web&command=%5B%22sh%22%5D", "alloc", "exec"},
		{"GET", "/v1/nodes", "", "node", "read"},
		{"POST", "/v1/node/abc/drain", "", "node", "drain"},
		{"POST", "/v1/node/abc/eligibility", "", "node", "write"},
		{"GET", "/v1/namespaces", "", "ns", "read"},
		{"GET", "/v1/quotas", "", "quota", "read"},
		{"GET", "/v1/vars", "prefix=x", "var", "read"},
		{"GET", "/v1/operator/autopilot", "", "cluster", "read"},
		{"GET", "/v1/csi/volumes", "", "storage", "read"},
		{"GET", "/v1/host-volumes", "", "storage", "read"},
		{"GET", "/v1/csi/volume-claims", "", "storage", "read"},
		{"GET", "/v1/services", "", "cluster", "read"},
		{"GET", "/v1/agent/health", "", "cluster", "read"},
		{"GET", "/v1/unknown-thing", "", "cluster", "read"},
	}
	for _, c := range cases {
		res, act := permForPath(c.method, c.path, c.query)
		if res != c.wantRes || act != c.wantAct {
			t.Errorf("permForPath(%s %s?%s) = %s:%s, want %s:%s",
				c.method, c.path, c.query, res, act, c.wantRes, c.wantAct)
		}
	}
}
