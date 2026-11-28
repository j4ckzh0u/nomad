// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

package state

import (
	"fmt"

	"github.com/hashicorp/go-memdb"
	"github.com/hashicorp/nomad/nomad/structs"
)

// quotaSpecByNameImpl looks up a quota spec by name inside an existing txn.
func (s *StateStore) quotaSpecByNameImpl(ws memdb.WatchSet, txn *txn, name string) (*structs.QuotaSpec, error) {
	watchCh, raw, err := txn.FirstWatch(TableQuotas, indexID, name)
	if err != nil {
		return nil, fmt.Errorf("quota lookup failed: %v", err)
	}
	ws.Add(watchCh)
	if raw == nil {
		return nil, nil
	}
	return raw.(*structs.QuotaSpec), nil
}

// QuotaSpecByName returns the quota spec with the given name.
func (s *StateStore) QuotaSpecByName(ws memdb.WatchSet, name string) (*structs.QuotaSpec, error) {
	txn := s.db.ReadTxn()
	return s.quotaSpecByNameImpl(ws, txn, name)
}

// QuotaSpecs returns an iterator over all quota specs.
func (s *StateStore) QuotaSpecs(ws memdb.WatchSet) (memdb.ResultIterator, error) {
	txn := s.db.ReadTxn()
	iter, err := txn.Get(TableQuotas, indexID)
	if err != nil {
		return nil, err
	}
	ws.Add(iter.WatchCh())
	return iter, nil
}

// QuotaUsageByName returns the usage record for the named quota.
func (s *StateStore) QuotaUsageByName(ws memdb.WatchSet, name string) (*structs.QuotaUsage, error) {
	txn := s.db.ReadTxn()
	return s.quotaUsageByNameImpl(ws, txn, name)
}

func (s *StateStore) quotaUsageByNameImpl(ws memdb.WatchSet, txn *txn, name string) (*structs.QuotaUsage, error) {
	watchCh, raw, err := txn.FirstWatch(TableQuotaUsages, indexID, name)
	if err != nil {
		return nil, fmt.Errorf("quota usage lookup failed: %v", err)
	}
	ws.Add(watchCh)
	if raw == nil {
		return nil, nil
	}
	return raw.(*structs.QuotaUsage), nil
}

// QuotaUsages returns an iterator over all quota usage records.
func (s *StateStore) QuotaUsages(ws memdb.WatchSet) (memdb.ResultIterator, error) {
	txn := s.db.ReadTxn()
	iter, err := txn.Get(TableQuotaUsages, indexID)
	if err != nil {
		return nil, err
	}
	ws.Add(iter.WatchCh())
	return iter, nil
}

// UpsertQuotaSpecs inserts or updates quota specs.
func (s *StateStore) UpsertQuotaSpecs(index uint64, specs []*structs.QuotaSpec) error {
	txn := s.db.WriteTxn(index)
	defer txn.Abort()

	for _, spec := range specs {
		if err := spec.Validate(); err != nil {
			return err
		}
		spec.SetHash()
		if existing, err := s.quotaSpecByNameImpl(nil, txn, spec.Name); err != nil {
			return err
		} else if existing != nil {
			spec.CreateIndex = existing.CreateIndex
		} else {
			spec.CreateIndex = index
		}
		spec.ModifyIndex = index
		if err := txn.Insert(TableQuotas, spec); err != nil {
			return fmt.Errorf("quota insert failed: %v", err)
		}
		// Ensure a usage record exists so reads are consistent.
		usage, err := s.quotaUsageByNameImpl(nil, txn, spec.Name)
		if err != nil {
			return err
		}
		if usage == nil {
			if err := txn.Insert(TableQuotaUsages, &structs.QuotaUsage{
				Name:        spec.Name,
				Used:        map[string]*structs.QuotaLimit{},
				CreateIndex: index,
				ModifyIndex: index,
			}); err != nil {
				return fmt.Errorf("quota usage insert failed: %v", err)
			}
		}
	}

	if err := txn.Insert("index", &IndexEntry{TableQuotas, index}); err != nil {
		return fmt.Errorf("index update failed: %v", err)
	}
	return txn.Commit()
}

// DeleteQuotaSpecs removes quota specs and their usage records.
func (s *StateStore) DeleteQuotaSpecs(index uint64, names []string) error {
	txn := s.db.WriteTxn(index)
	defer txn.Abort()

	for _, name := range names {
		raw, err := txn.First(TableQuotas, indexID, name)
		if err != nil {
			return fmt.Errorf("quota lookup failed: %v", err)
		}
		if raw == nil {
			continue
		}
		if err := txn.Delete(TableQuotas, raw); err != nil {
			return fmt.Errorf("quota delete failed: %v", err)
		}
		if rawUsage, err := txn.First(TableQuotaUsages, indexID, name); err != nil {
			return fmt.Errorf("quota usage lookup failed: %v", err)
		} else if rawUsage != nil {
			if err := txn.Delete(TableQuotaUsages, rawUsage); err != nil {
				return fmt.Errorf("quota usage delete failed: %v", err)
			}
		}
	}

	if err := txn.Insert("index", &IndexEntry{TableQuotas, index}); err != nil {
		return fmt.Errorf("index update failed: %v", err)
	}
	return txn.Commit()
}

// quotaForAlloc returns the quota spec name associated with the allocation's
// namespace, or "" if the namespace has no quota.
func (s *StateStore) quotaForAlloc(txn *txn, alloc *structs.Allocation) (string, error) {
	if alloc == nil {
		return "", nil
	}
	nsName := alloc.Namespace
	if nsName == "" {
		nsName = structs.DefaultNamespace
	}
	raw, err := txn.First(TableNamespaces, indexID, nsName)
	if err != nil {
		return "", fmt.Errorf("namespace lookup failed: %v", err)
	}
	if raw == nil {
		return "", nil
	}
	return raw.(*structs.Namespace).Quota, nil
}

// allocQuotaUsage computes the CPU (MHz) and memory (MB) requested by an
// allocation's task group, along with the node pool it is placed on.
func allocQuotaUsage(txn *txn, alloc *structs.Allocation) (cpuMHz, memMB int64, nodePool string, err error) {
	if alloc == nil || alloc.Job == nil {
		return 0, 0, "", nil
	}
	tg := alloc.Job.LookupTaskGroup(alloc.TaskGroup)
	if tg == nil {
		return 0, 0, "", nil
	}
	for _, task := range tg.Tasks {
		if task == nil || task.Resources == nil {
			continue
		}
		cpuMHz += int64(task.Resources.CPU)
		memMB += int64(task.Resources.MemoryMB)
	}
	if alloc.NodeID != "" {
		raw, err := txn.First(TableNodes, indexID, alloc.NodeID)
		if err != nil {
			return 0, 0, "", fmt.Errorf("node lookup failed: %v", err)
		}
		if raw != nil {
			nodePool = raw.(*structs.Node).NodePool
		}
	}
	return cpuMHz, memMB, nodePool, nil
}

// adjustQuotaUsage applies a signed delta for a single allocation to the
// usage record of the quota attached to its namespace. Non-positive deltas
// remove usage; the allocation must have a live (non-terminal) client status
// to contribute.
func (s *StateStore) adjustQuotaUsage(index uint64, txn *txn, alloc *structs.Allocation, delta int64) error {
	if alloc == nil || alloc.ClientTerminalStatus() {
		return nil
	}
	quotaName, err := s.quotaForAlloc(txn, alloc)
	if err != nil {
		return err
	}
	if quotaName == "" {
		return nil
	}
	return s.adjustQuotaUsageFor(index, txn, alloc, quotaName, delta)
}

// adjustQuotaUsageFor applies a signed delta for a single allocation to the
// usage record of the named quota. The caller is responsible for terminal
// status checks when bypassing adjustQuotaUsage.
func (s *StateStore) adjustQuotaUsageFor(index uint64, txn *txn, alloc *structs.Allocation, quotaName string, delta int64) error {
	if alloc == nil {
		return nil
	}
	usage, err := s.quotaUsageByNameImpl(nil, txn, quotaName)
	if err != nil {
		return err
	}
	if usage == nil {
		// A negative delta with no usage record means nothing was ever
		// counted for this quota; don't fabricate a negative record.
		if delta < 0 {
			return nil
		}
		usage = &structs.QuotaUsage{
			Name:        quotaName,
			Used:        map[string]*structs.QuotaLimit{},
			CreateIndex: index,
			ModifyIndex: index,
		}
	}

	cpuMHz, memMB, nodePool, err := allocQuotaUsage(txn, alloc)
	if err != nil {
		return err
	}
	cpuDelta, memDelta := cpuMHz*delta, memMB*delta
	if cpuDelta == 0 && memDelta == 0 {
		return nil
	}

	// CE has a single region; attribute usage to every region declared on the
	// spec so enforcement is consistent regardless of the Region label.
	spec, err := s.quotaSpecByNameImpl(nil, txn, quotaName)
	if err != nil {
		return err
	}
	if spec == nil {
		return nil
	}

	usage.Used = quotaUsageCopy(usage.Used)
	for _, limit := range spec.Limits {
		if limit == nil {
			continue
		}
		region := limit.Region
		if region == "" {
			region = "default"
		}
		used := usage.Used[region]
		if used == nil {
			used = &structs.QuotaLimit{Region: region}
			usage.Used[region] = used
		}
		used.RegionLimit = quotaResourcesAdd(used.RegionLimit, cpuDelta, memDelta)
		if nodePool != "" {
			used.RegionLimit.NodePools = quotaNodePoolAdd(used.RegionLimit.NodePools, nodePool, cpuDelta, memDelta)
		}
	}

	usage.ModifyIndex = index
	return txn.Insert(TableQuotaUsages, usage)
}

// quotaUsageCopy deep-copies a usage map so mutations never alias objects
// already stored in memdb.
func quotaUsageCopy(in map[string]*structs.QuotaLimit) map[string]*structs.QuotaLimit {
	out := make(map[string]*structs.QuotaLimit, len(in))
	for region, l := range in {
		if l == nil {
			continue
		}
		cp := *l
		cp.RegionLimit = quotaResourcesCopy(l.RegionLimit)
		out[region] = &cp
	}
	return out
}

func quotaResourcesCopy(r *structs.QuotaResources) *structs.QuotaResources {
	if r == nil {
		return nil
	}
	cp := *r
	cp.CPU = int64PtrCopy(r.CPU)
	cp.Cores = int64PtrCopy(r.Cores)
	cp.MemoryMB = int64PtrCopy(r.MemoryMB)
	cp.MemoryMaxMB = int64PtrCopy(r.MemoryMaxMB)
	cp.SecretsMB = int64PtrCopy(r.SecretsMB)
	if len(r.NodePools) > 0 {
		pools := make([]*structs.NodePoolLimit, len(r.NodePools))
		for i, p := range r.NodePools {
			if p == nil {
				continue
			}
			pc := *p
			pc.CPU = int64PtrCopy(p.CPU)
			pc.Cores = int64PtrCopy(p.Cores)
			pc.MemoryMB = int64PtrCopy(p.MemoryMB)
			pc.MemoryMaxMB = int64PtrCopy(p.MemoryMaxMB)
			pc.SecretsMB = int64PtrCopy(p.SecretsMB)
			pools[i] = &pc
		}
		cp.NodePools = pools
	}
	return &cp
}

func int64PtrCopy(p *int64) *int64 {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func quotaResourcesAdd(r *structs.QuotaResources, cpuDelta, memDelta int64) *structs.QuotaResources {
	if r == nil {
		r = &structs.QuotaResources{}
	}
	if r.CPU == nil {
		r.CPU = new(int64)
	}
	if r.MemoryMB == nil {
		r.MemoryMB = new(int64)
	}
	*r.CPU += cpuDelta
	*r.MemoryMB += memDelta
	return r
}

func quotaNodePoolAdd(pools []*structs.NodePoolLimit, pool string, cpuDelta, memDelta int64) []*structs.NodePoolLimit {
	for _, p := range pools {
		if p != nil && p.NodePool == pool {
			if p.CPU == nil {
				p.CPU = new(int64)
			}
			if p.MemoryMB == nil {
				p.MemoryMB = new(int64)
			}
			*p.CPU += cpuDelta
			*p.MemoryMB += memDelta
			return pools
		}
	}
	cpu, mem := cpuDelta, memDelta
	return append(pools, &structs.NodePoolLimit{
		NodePool: pool,
		CPU:      &cpu,
		MemoryMB: &mem,
	})
}
