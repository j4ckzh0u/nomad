// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

//go:build !ent

package feasible

import (
	"testing"

	"github.com/hashicorp/nomad/ci"
	"github.com/hashicorp/nomad/nomad/mock"
	"github.com/hashicorp/nomad/nomad/structs"
	"github.com/shoenig/test/must"
)

func quotaTestInt64(v int64) *int64 { return &v }

func TestQuotaIterator_NoQuota(t *testing.T) {
	ci.Parallel(t)

	_, ctx := MockContext(t)
	job := mock.Job()
	tg := job.TaskGroups[0]

	it := NewQuotaIterator(ctx, NewStaticIterator(ctx, []*structs.Node{mock.Node()}))
	cit := it.(ContextualIterator)
	cit.SetJob(job)
	cit.SetTaskGroup(tg)

	must.NotNil(t, it.Next())
	must.Eq(t, "", ctx.Eligibility().QuotaLimitReached())
}

func TestQuotaIterator_WithinLimit(t *testing.T) {
	ci.Parallel(t)

	store, ctx := MockContext(t)

	must.NoError(t, store.UpsertQuotaSpecs(10, []*structs.QuotaSpec{{
		Name: "team-quota",
		Limits: []*structs.QuotaLimit{{
			Region:      "global",
			RegionLimit: &structs.QuotaResources{CPU: quotaTestInt64(10000), MemoryMB: quotaTestInt64(8192)},
		}},
	}}))
	must.NoError(t, store.UpsertNamespaces(11, []*structs.Namespace{{Name: "dev", Quota: "team-quota"}}))

	job := mock.Job()
	job.Namespace = "dev"
	tg := job.TaskGroups[0]

	it := NewQuotaIterator(ctx, NewStaticIterator(ctx, []*structs.Node{mock.Node()}))
	cit := it.(ContextualIterator)
	cit.SetJob(job)
	cit.SetTaskGroup(tg)

	must.NotNil(t, it.Next())
	must.Eq(t, "", ctx.Eligibility().QuotaLimitReached())
}

func TestQuotaIterator_ExceedsLimit(t *testing.T) {
	ci.Parallel(t)

	store, ctx := MockContext(t)

	// mock job task "web" requests CPU=500, MemoryMB=256; limit is below that.
	must.NoError(t, store.UpsertQuotaSpecs(10, []*structs.QuotaSpec{{
		Name: "team-quota",
		Limits: []*structs.QuotaLimit{{
			Region:      "global",
			RegionLimit: &structs.QuotaResources{CPU: quotaTestInt64(400), MemoryMB: quotaTestInt64(128)},
		}},
	}}))
	must.NoError(t, store.UpsertNamespaces(11, []*structs.Namespace{{Name: "dev", Quota: "team-quota"}}))

	job := mock.Job()
	job.Namespace = "dev"
	tg := job.TaskGroups[0]

	it := NewQuotaIterator(ctx, NewStaticIterator(ctx, []*structs.Node{mock.Node(), mock.Node()}))
	cit := it.(ContextualIterator)
	cit.SetJob(job)
	cit.SetTaskGroup(tg)

	must.Nil(t, it.Next())
	must.Eq(t, "team-quota", ctx.Eligibility().QuotaLimitReached())
}

func TestQuotaIterator_UsageBlocksSecondPlacement(t *testing.T) {
	ci.Parallel(t)

	store, ctx := MockContext(t)

	// Limit allows exactly one alloc (500 CPU).
	must.NoError(t, store.UpsertQuotaSpecs(10, []*structs.QuotaSpec{{
		Name: "team-quota",
		Limits: []*structs.QuotaLimit{{
			Region:      "global",
			RegionLimit: &structs.QuotaResources{CPU: quotaTestInt64(500), MemoryMB: quotaTestInt64(256)},
		}},
	}}))
	must.NoError(t, store.UpsertNamespaces(11, []*structs.Namespace{{Name: "dev", Quota: "team-quota"}}))

	// Existing running alloc already consumes the full quota.
	job := mock.Job()
	job.Namespace = "dev"
	existing := mock.Alloc()
	existing.Namespace = "dev"
	existing.Job = job
	existing.JobID = job.ID
	existing.ClientStatus = structs.AllocClientStatusRunning
	must.NoError(t, store.UpsertJob(structs.MsgTypeTestSetup, 12, nil, job))
	must.NoError(t, store.UpsertAllocs(structs.MsgTypeTestSetup, 13, []*structs.Allocation{existing}))

	// A new placement of the same task group must be rejected: usage(500)
	// + new(500) > limit(500).
	it := NewQuotaIterator(ctx, NewStaticIterator(ctx, []*structs.Node{mock.Node()}))
	cit := it.(ContextualIterator)
	cit.SetJob(job)
	cit.SetTaskGroup(job.TaskGroups[0])

	must.Nil(t, it.Next())
	must.Eq(t, "team-quota", ctx.Eligibility().QuotaLimitReached())
}
