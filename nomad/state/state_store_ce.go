// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

//go:build !ent

package state

import (
	"github.com/hashicorp/nomad/nomad/structs"
)

// quotaSpecExists returns whether a quota spec with the given name exists.
func (s *StateStore) quotaSpecExists(txn *txn, name string) (bool, error) {
	raw, err := txn.First(TableQuotas, indexID, name)
	if err != nil {
		return false, err
	}
	return raw != nil, nil
}

// quotaReconcile moves usage accounting for a namespace's allocations when
// the quota attached to the namespace changes.
func (s *StateStore) quotaReconcile(index uint64, txn *txn, namespace, newQuota, oldQuota string) error {
	if newQuota == oldQuota {
		return nil
	}
	iter, err := s.allocsByNamespaceImpl(nil, txn, namespace)
	if err != nil {
		return err
	}
	for {
		raw := iter.Next()
		if raw == nil {
			break
		}
		alloc, ok := raw.(*structs.Allocation)
		if !ok || alloc.ClientTerminalStatus() {
			continue
		}
		if oldQuota != "" {
			if err := s.adjustQuotaUsageFor(index, txn, alloc, oldQuota, -1); err != nil {
				return err
			}
		}
		if newQuota != "" {
			if err := s.adjustQuotaUsageFor(index, txn, alloc, newQuota, 1); err != nil {
				return err
			}
		}
	}
	return nil
}

// updateEntWithAlloc is used to update Nomad Enterprise objects when an allocation is
// added/modified/deleted. In this fork it maintains community quota usage.
func (s *StateStore) updateEntWithAlloc(index uint64, new, existing *structs.Allocation, txn *txn) error {
	// Quota accounting only changes when the alloc's contribution tuple
	// (quota, cpu, memory, node pool) changes, e.g. creation, deletion or a
	// terminal status transition. Skipping no-op updates avoids churning the
	// quota_usages table index on every alloc write.
	oldTuple, oldOK := allocQuotaTuple(s, txn, existing)
	newTuple, newOK := allocQuotaTuple(s, txn, new)
	if oldOK == newOK && oldTuple == newTuple {
		return nil
	}
	if oldOK {
		if err := s.adjustQuotaUsage(index, txn, existing, -1); err != nil {
			return err
		}
	}
	if newOK {
		if err := s.adjustQuotaUsage(index, txn, new, 1); err != nil {
			return err
		}
	}
	return nil
}

// quotaTuple identifies an allocation's contribution to quota usage.
type quotaTuple struct {
	quota    string
	cpuMHz   int64
	memMB    int64
	nodePool string
}

// allocQuotaTuple returns the quota contribution of an allocation, or
// ok=false when the alloc is nil or already in a terminal client status.
func allocQuotaTuple(s *StateStore, txn *txn, alloc *structs.Allocation) (quotaTuple, bool) {
	var t quotaTuple
	if alloc == nil || alloc.ClientTerminalStatus() {
		return t, false
	}
	var err error
	t.quota, err = s.quotaForAlloc(txn, alloc)
	if err != nil {
		return t, false
	}
	if t.quota == "" {
		return t, false
	}
	t.cpuMHz, t.memMB, t.nodePool, err = allocQuotaUsage(txn, alloc)
	if err != nil {
		return t, false
	}
	return t, true
}

// deleteRecommendationsByJob deletes all recommendations for the specified job
func (s *StateStore) deleteRecommendationsByJob(index uint64, txn Txn, job *structs.Job) error {
	return nil
}

// updateJobRecommendations updates/deletes job recommendations as necessary for a job update
func (s *StateStore) updateJobRecommendations(index uint64, txn Txn, prevJob, newJob *structs.Job) error {
	return nil
}
