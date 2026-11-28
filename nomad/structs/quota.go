// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

package structs

import (
	"fmt"
	"strings"

	"github.com/mitchellh/hashstructure"
)

// QuotaSpec specifies the allowed resource usage within a namespace. Quotas
// are a community addition to this fork: upstream Nomad only supports them in
// Enterprise. Limits are evaluated per region and optionally per node pool.
type QuotaSpec struct {
	// Name is the name for the quota object
	Name string

	// Description is an optional description for the quota object
	Description string

	// Limits is the set of quota limits encapsulated by this quota object.
	Limits []*QuotaLimit

	// Raft indexes to track creation and modification
	CreateIndex uint64
	ModifyIndex uint64
}

// QuotaLimit describes the resource limit in a particular region.
type QuotaLimit struct {
	// Region is the region in which this limit has effect. In this fork only
	// a single region exists, so any non-empty value is treated as matching.
	Region string

	// RegionLimit is the quota limit that applies to any allocation within a
	// referencing namespace. A value of zero is treated as unlimited and a
	// negative value is treated as fully disallowed.
	RegionLimit *QuotaResources

	// VariablesLimit is deprecated in favor of RegionLimit.Storage.VariablesMB
	// and is ignored.
	VariablesLimit *int

	// Hash is the hash of the object and is used to make replication efficient.
	Hash []byte
}

// QuotaResources describes a set of resource quotas. Pointer fields that are
// nil are treated as unlimited.
type QuotaResources struct {
	CPU         *int64 `json:",omitempty"`
	Cores       *int64 `json:",omitempty"`
	MemoryMB    *int64 `json:",omitempty"`
	MemoryMaxMB *int64 `json:",omitempty"`
	Devices     []*RequestedDevice
	NUMA        *NUMA                  `json:",omitempty"`
	SecretsMB   *int64                 `json:",omitempty"`
	Storage     *QuotaStorageResources `json:",omitempty"`
	NodePools   []*NodePoolLimit
}

// NodePoolLimit is used to set quota limits on a per-node-pool basis.
type NodePoolLimit struct {
	NodePool    string
	CPU         *int64 `json:",omitempty"`
	Cores       *int64 `json:",omitempty"`
	MemoryMB    *int64 `json:",omitempty"`
	MemoryMaxMB *int64 `json:",omitempty"`
	Devices     []*RequestedDevice
	NUMA        *NUMA                  `json:",omitempty"`
	SecretsMB   *int64                 `json:",omitempty"`
	Storage     *QuotaStorageResources `json:",omitempty"`
}

// QuotaStorageResources describes storage related quotas. Currently only
// recorded, not enforced.
type QuotaStorageResources struct {
	VariablesMB   int64
	HostVolumesMB int64
}

// QuotaUsage is the resource usage of a Quota, keyed by region. Each entry's
// RegionLimit and NodePools carry the *used* amounts rather than limits.
type QuotaUsage struct {
	Name        string
	Used        map[string]*QuotaLimit
	CreateIndex uint64
	ModifyIndex uint64
}

// QuotaUpsertRequest is used to upsert a set of quota specs.
type QuotaUpsertRequest struct {
	Quotas []*QuotaSpec
	WriteRequest
}

// QuotaDeleteRequest is used to delete a set of quota specs.
type QuotaDeleteRequest struct {
	Names []string
	WriteRequest
}

// QuotaListRequest is used to list quota specs.
type QuotaListRequest struct {
	QueryOptions
}

// QuotaGetRequest is used to retrieve a single quota spec or usage by name.
type QuotaGetRequest struct {
	Name string
	QueryOptions
}

// QuotaListResponse is the result of a quota list query.
type QuotaListResponse struct {
	Quotas []*QuotaSpec
	QueryMeta
}

// QuotaSpecResponse is the result of a single quota spec query.
type QuotaSpecResponse struct {
	Quota *QuotaSpec
	QueryMeta
}

// QuotaUsageListResponse is the result of a quota usage list query.
type QuotaUsageListResponse struct {
	Usages []*QuotaUsage
	QueryMeta
}

// QuotaUsageResponse is the result of a single quota usage query.
type QuotaUsageResponse struct {
	Usage *QuotaUsage
	QueryMeta
}

// Validate checks the quota spec for obvious errors.
func (q *QuotaSpec) Validate() error {
	if q == nil {
		return fmt.Errorf("quota spec is nil")
	}
	if strings.TrimSpace(q.Name) == "" {
		return fmt.Errorf("quota spec missing name")
	}
	for _, l := range q.Limits {
		if l == nil {
			return fmt.Errorf("quota %q has nil limit", q.Name)
		}
	}
	return nil
}

// SetHash computes the hash of the quota spec for efficient comparison.
func (q *QuotaSpec) SetHash() {
	for _, l := range q.Limits {
		l.Hash = nil
	}
	hash, err := hashstructure.Hash(q.Limits, nil)
	if err == nil {
		var b [16]byte
		for i := range b {
			b[i] = byte(hash >> (8 * i))
		}
		for _, l := range q.Limits {
			l.Hash = append([]byte(nil), b[:]...)
		}
	}
}
