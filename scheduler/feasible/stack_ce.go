// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

//go:build !ent

package feasible

import (
	"github.com/hashicorp/go-memdb"
	"github.com/hashicorp/nomad/nomad/structs"
)

// quotaStateStore is the subset of state required by the quota iterator. It is
// implemented by *state.StateStore (and StateSnapshot which embeds it); mock
// states in tests simply won't satisfy it and quotas are skipped.
type quotaStateStore interface {
	NamespaceByName(ws memdb.WatchSet, name string) (*structs.Namespace, error)
	QuotaSpecByName(ws memdb.WatchSet, name string) (*structs.QuotaSpec, error)
	QuotaUsageByName(ws memdb.WatchSet, name string) (*structs.QuotaUsage, error)
	NodeByID(ws memdb.WatchSet, nodeID string) (*structs.Node, error)
}

// quotaIterator filters out nodes whose placement would exceed the resource
// quota attached to the job's namespace. It is the CE implementation of the
// iterator hook upstream reserves for Enterprise.
type quotaIterator struct {
	ctx    Context
	source FeasibleIterator

	job *structs.Job
	tg  *structs.TaskGroup

	resolved bool
	quota    string
	spec     *structs.QuotaSpec
	usage    *structs.QuotaUsage
}

// NewQuotaIterator wraps source with namespace quota enforcement.
func NewQuotaIterator(ctx Context, source FeasibleIterator) FeasibleIterator {
	return &quotaIterator{ctx: ctx, source: source}
}

func (q *quotaIterator) SetJob(job *structs.Job) {
	q.job = job
	q.resolved = false
}

func (q *quotaIterator) SetTaskGroup(tg *structs.TaskGroup) {
	q.tg = tg
}

func (q *quotaIterator) Reset() {
	q.source.Reset()
}

// resolve lazily loads the namespace's quota spec and current usage.
func (q *quotaIterator) resolve() {
	if q.resolved {
		return
	}
	q.resolved = true
	if q.job == nil {
		return
	}
	qs, ok := q.ctx.State().(quotaStateStore)
	if !ok {
		return
	}
	nsName := q.job.Namespace
	if nsName == "" {
		nsName = structs.DefaultNamespace
	}
	ns, err := qs.NamespaceByName(nil, nsName)
	if err != nil || ns == nil || ns.Quota == "" {
		return
	}
	q.quota = ns.Quota
	spec, err := qs.QuotaSpecByName(nil, q.quota)
	if err != nil || spec == nil {
		return
	}
	q.spec = spec
	usage, err := qs.QuotaUsageByName(nil, q.quota)
	if err == nil {
		q.usage = usage
	}
}

// taskGroupUsage returns the total requested CPU (MHz) and memory (MB) of a
// task group.
func taskGroupUsage(tg *structs.TaskGroup) (cpuMHz, memMB int64) {
	if tg == nil {
		return 0, 0
	}
	for _, task := range tg.Tasks {
		if task == nil || task.Resources == nil {
			continue
		}
		cpuMHz += int64(task.Resources.CPU)
		memMB += int64(task.Resources.MemoryMB)
	}
	return cpuMHz, memMB
}

// planUsage returns resources already proposed by this plan for the job's
// namespace, so multiple placements within one eval don't overshoot the quota.
// If nodePool is non-empty, only allocations planned onto that pool count.
func (q *quotaIterator) planUsage(nodePool string) (cpuMHz, memMB int64) {
	plan := q.ctx.Plan()
	if plan == nil || len(plan.NodeAllocation) == 0 {
		return 0, 0
	}
	ns := q.job.GetNamespace()
	qs, _ := q.ctx.State().(quotaStateStore)
	for nodeID, allocs := range plan.NodeAllocation {
		if nodePool != "" {
			pool := ""
			if qs != nil {
				if n, err := qs.NodeByID(nil, nodeID); err == nil && n != nil {
					pool = n.NodePool
				}
			}
			if pool != nodePool {
				continue
			}
		}
		for _, alloc := range allocs {
			if alloc == nil || alloc.Job == nil {
				continue
			}
			if alloc.Namespace != "" && alloc.Namespace != ns {
				continue
			}
			if alloc.Job.GetNamespace() != ns {
				continue
			}
			tg := alloc.Job.LookupTaskGroup(alloc.TaskGroup)
			c, m := taskGroupUsage(tg)
			cpuMHz += c
			memMB += m
		}
	}
	return cpuMHz, memMB
}

func quotaValueExceeded(limit *int64, used int64) bool {
	if limit == nil {
		return false
	}
	if *limit < 0 {
		return true
	}
	if *limit == 0 {
		return false
	}
	return used > *limit
}

// exceeded reports whether placing cpuMHz/memMB on nodePool would exceed the
// limit described by res (RegionLimit or a NodePoolLimit).
func exceeded(res *structs.QuotaResources, cpuUsed, memUsed, cpuAdd, memAdd int64) bool {
	if res == nil {
		return false
	}
	if quotaValueExceeded(res.CPU, cpuUsed+cpuAdd) {
		return true
	}
	return quotaValueExceeded(res.MemoryMB, memUsed+memAdd)
}

// feasibleForNode reports whether the pending task group may be placed on the
// node without violating the namespace quota.
func (q *quotaIterator) feasibleForNode(node *structs.Node) bool {
	if q.spec == nil {
		return true
	}
	cpuAdd, memAdd := taskGroupUsage(q.tg)
	if cpuAdd == 0 && memAdd == 0 {
		return true
	}
	nodePool := ""
	if node != nil {
		nodePool = node.NodePool
	}
	planCPU, planMem := q.planUsage("")
	planPoolCPU, planPoolMem := q.planUsage(nodePool)

	for _, limit := range q.spec.Limits {
		if limit == nil {
			continue
		}
		region := limit.Region
		if region == "" {
			region = "default"
		}
		var usedCPU, usedMem int64
		var usedPoolCPU, usedPoolMem int64
		if q.usage != nil {
			if used, ok := q.usage.Used[region]; ok && used != nil {
				if used.RegionLimit != nil {
					if used.RegionLimit.CPU != nil {
						usedCPU = *used.RegionLimit.CPU
					}
					if used.RegionLimit.MemoryMB != nil {
						usedMem = *used.RegionLimit.MemoryMB
					}
				}
				if used.RegionLimit != nil {
					for _, np := range used.RegionLimit.NodePools {
						if np != nil && np.NodePool == nodePool {
							if np.CPU != nil {
								usedPoolCPU = *np.CPU
							}
							if np.MemoryMB != nil {
								usedPoolMem = *np.MemoryMB
							}
						}
					}
				}
			}
		}

		// Region-wide limit.
		if exceeded(limit.RegionLimit, usedCPU+planCPU, usedMem+planMem, cpuAdd, memAdd) {
			return false
		}

		// Node-pool scoped limits.
		if limit.RegionLimit != nil {
			for _, np := range limit.RegionLimit.NodePools {
				if np == nil || np.NodePool != nodePool {
					continue
				}
				poolRes := &structs.QuotaResources{
					CPU:      np.CPU,
					MemoryMB: np.MemoryMB,
				}
				if exceeded(poolRes, usedPoolCPU+planPoolCPU, usedPoolMem+planPoolMem, cpuAdd, memAdd) {
					return false
				}
			}
		}
	}
	return true
}

func (q *quotaIterator) Next() *structs.Node {
	q.resolve()
	for {
		node := q.source.Next()
		if node == nil {
			return nil
		}
		if q.spec == nil || q.feasibleForNode(node) {
			return node
		}
		q.ctx.Eligibility().SetQuotaLimitReached(q.quota)
	}
}
