// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

package state

import (
	"testing"

	"github.com/hashicorp/go-memdb"
	"github.com/hashicorp/nomad/ci"
	"github.com/hashicorp/nomad/nomad/mock"
	"github.com/hashicorp/nomad/nomad/structs"
	"github.com/shoenig/test"
	"github.com/shoenig/test/must"
)

func quotaInt64(v int64) *int64 { return &v }

func TestStateStore_QuotaSpecCRUD(t *testing.T) {
	ci.Parallel(t)

	state := testStateStore(t)

	spec := &structs.QuotaSpec{
		Name:        "team-a",
		Description: "team a quota",
		Limits: []*structs.QuotaLimit{
			{
				Region: "global",
				RegionLimit: &structs.QuotaResources{
					CPU:      quotaInt64(1000),
					MemoryMB: quotaInt64(512),
				},
			},
		},
	}

	must.NoError(t, state.UpsertQuotaSpecs(100, []*structs.QuotaSpec{spec}))

	var ws memdb.WatchSet
	out, err := state.QuotaSpecByName(ws, "team-a")
	must.NoError(t, err)
	must.NotNil(t, out)
	test.Eq(t, "team-a", out.Name)
	test.Eq(t, uint64(100), out.CreateIndex)
	test.Eq(t, uint64(100), out.ModifyIndex)

	// Usage record is created alongside the spec.
	usage, err := state.QuotaUsageByName(ws, "team-a")
	must.NoError(t, err)
	must.NotNil(t, usage)

	// Update preserves CreateIndex.
	spec.Description = "updated"
	must.NoError(t, state.UpsertQuotaSpecs(200, []*structs.QuotaSpec{spec}))
	out, err = state.QuotaSpecByName(ws, "team-a")
	must.NoError(t, err)
	test.Eq(t, uint64(100), out.CreateIndex)
	test.Eq(t, uint64(200), out.ModifyIndex)
	test.Eq(t, "updated", out.Description)

	// List returns the spec.
	iter, err := state.QuotaSpecs(ws)
	must.NoError(t, err)
	count := 0
	for {
		raw := iter.Next()
		if raw == nil {
			break
		}
		count++
	}
	test.Eq(t, 1, count)

	must.NoError(t, state.DeleteQuotaSpecs(300, []string{"team-a"}))
	out, err = state.QuotaSpecByName(ws, "team-a")
	must.NoError(t, err)
	must.Nil(t, out)
	usage, err = state.QuotaUsageByName(ws, "team-a")
	must.NoError(t, err)
	must.Nil(t, usage)
}

func TestStateStore_QuotaUsageAccounting(t *testing.T) {
	ci.Parallel(t)

	state := testStateStore(t)

	spec := &structs.QuotaSpec{
		Name: "team-quota",
		Limits: []*structs.QuotaLimit{
			{
				Region: "global",
				RegionLimit: &structs.QuotaResources{
					CPU:      quotaInt64(10000),
					MemoryMB: quotaInt64(8192),
					NodePools: []*structs.NodePoolLimit{
						{NodePool: "pool-a", CPU: quotaInt64(5000), MemoryMB: quotaInt64(4096)},
					},
				},
			},
		},
	}
	must.NoError(t, state.UpsertQuotaSpecs(11, []*structs.QuotaSpec{spec}))

	// Namespace bound to the quota (validation requires the spec first).
	ns := &structs.Namespace{Name: "dev", Quota: "team-quota"}
	must.NoError(t, state.UpsertNamespaces(12, []*structs.Namespace{ns}))

	// Node in pool-a matching the alloc's NodeID.
	node := mock.Node()
	node.NodePool = "pool-a"
	alloc := mock.Alloc()
	node.ID = alloc.NodeID
	must.NoError(t, state.UpsertNode(structs.MsgTypeTestSetup, 12, node))

	// Job + alloc in the dev namespace.
	job := alloc.Job
	job.Namespace = "dev"
	alloc.Namespace = "dev"
	alloc.Job = job
	alloc.JobID = job.ID
	must.NoError(t, state.UpsertJob(structs.MsgTypeTestSetup, 13, nil, job))
	must.NoError(t, state.UpsertAllocs(structs.MsgTypeTestSetup, 14, []*structs.Allocation{alloc}))

	// mock job task web: CPU=500, MemoryMB=256.
	usage, err := state.QuotaUsageByName(nil, "team-quota")
	must.NoError(t, err)
	must.NotNil(t, usage)
	used := usage.Used["global"]
	must.NotNil(t, used)
	must.NotNil(t, used.RegionLimit)
	must.NotNil(t, used.RegionLimit.CPU)
	must.Eq(t, int64(500), *used.RegionLimit.CPU)
	must.NotNil(t, used.RegionLimit.MemoryMB)
	must.Eq(t, int64(256), *used.RegionLimit.MemoryMB)

	// Node pool usage tracked.
	var poolUsed *structs.NodePoolLimit
	for _, p := range used.RegionLimit.NodePools {
		if p.NodePool == "pool-a" {
			poolUsed = p
		}
	}
	must.NotNil(t, poolUsed)
	must.Eq(t, int64(500), *poolUsed.CPU)
	must.Eq(t, int64(256), *poolUsed.MemoryMB)

	// Unrelated alloc update (no terminal change) must not churn usage.
	idxBefore, err := state.Index(TableQuotaUsages)
	must.NoError(t, err)
	alloc2 := alloc.Copy()
	must.NoError(t, state.UpsertAllocs(structs.MsgTypeTestSetup, 15, []*structs.Allocation{alloc2}))
	idxAfter, err := state.Index(TableQuotaUsages)
	must.NoError(t, err)
	test.Eq(t, idxBefore, idxAfter)

	// Terminal transition via the client update path releases the usage.
	// (UpsertAllocs preserves the existing client status, so terminal
	// transitions only arrive through UpdateAllocsFromClient.)
	must.NoError(t, state.UpdateAllocsFromClient(structs.MsgTypeTestSetup, 16,
		structs.AllocUpdateRequest{Alloc: []*structs.Allocation{
			{ID: alloc.ID, NodeID: alloc.NodeID, ClientStatus: structs.AllocClientStatusComplete},
		}}))
	usage, err = state.QuotaUsageByName(nil, "team-quota")
	must.NoError(t, err)
	used = usage.Used["global"]
	must.NotNil(t, used)
	must.NotNil(t, used.RegionLimit)
	must.NotNil(t, used.RegionLimit.CPU)
	must.Eq(t, int64(0), *used.RegionLimit.CPU)
	must.Eq(t, int64(0), *used.RegionLimit.MemoryMB)
}

func TestStateStore_QuotaUsageAllocWithoutQuota(t *testing.T) {
	ci.Parallel(t)

	state := testStateStore(t)

	alloc := mock.Alloc() // default namespace, no quota
	job := alloc.Job
	must.NoError(t, state.UpsertJob(structs.MsgTypeTestSetup, 10, nil, job))
	must.NoError(t, state.UpsertAllocs(structs.MsgTypeTestSetup, 11, []*structs.Allocation{alloc}))

	// No quota specs exist; nothing should be recorded.
	iter, err := state.QuotaUsages(nil)
	must.NoError(t, err)
	must.Nil(t, iter.Next())

	// Deleting the alloc must not fail or create records.
	must.NoError(t, state.DeleteEval(12, nil, []string{alloc.ID}, false))
	iter, err = state.QuotaUsages(nil)
	must.NoError(t, err)
	must.Nil(t, iter.Next())
}

func TestStateStore_QuotaUsageQuotaCreatedAfterAlloc(t *testing.T) {
	ci.Parallel(t)

	state := testStateStore(t)

	// Alloc exists before the quota is attached to its namespace: existing
	// usage is not retroactively counted (documented limitation), and
	// deleting the alloc must not drive usage negative.
	ns := &structs.Namespace{Name: "late"}
	must.NoError(t, state.UpsertNamespaces(10, []*structs.Namespace{ns}))

	job := mock.Job()
	job.Namespace = "late"
	alloc := mock.Alloc()
	alloc.Namespace = "late"
	alloc.Job = job
	alloc.JobID = job.ID
	must.NoError(t, state.UpsertJob(structs.MsgTypeTestSetup, 11, nil, job))
	must.NoError(t, state.UpsertAllocs(structs.MsgTypeTestSetup, 12, []*structs.Allocation{alloc}))

	spec := &structs.QuotaSpec{
		Name: "late-quota",
		Limits: []*structs.QuotaLimit{
			{Region: "global", RegionLimit: &structs.QuotaResources{CPU: quotaInt64(1000)}},
		},
	}
	must.NoError(t, state.UpsertQuotaSpecs(13, []*structs.QuotaSpec{spec}))

	// Attach the quota to the namespace after the alloc exists. Use a fresh
	// object: the state store retains the originally inserted pointer.
	nsWithQuota := &structs.Namespace{Name: "late", Quota: "late-quota"}
	must.NoError(t, state.UpsertNamespaces(13, []*structs.Namespace{nsWithQuota}))

	// Delete the alloc: usage record exists (created by upsert) but was never
	// incremented; it must not go negative.
	must.NoError(t, state.DeleteEval(14, nil, []string{alloc.ID}, false))
	usage, err := state.QuotaUsageByName(nil, "late-quota")
	must.NoError(t, err)
	must.NotNil(t, usage)
	if used := usage.Used["global"]; used != nil && used.RegionLimit != nil && used.RegionLimit.CPU != nil {
		test.True(t, *used.RegionLimit.CPU >= 0)
	}
}
