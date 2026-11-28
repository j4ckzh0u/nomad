// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

//go:build !ent

package nomad

// allocQuota returns the quota object associated with the allocation's
// namespace. Returns "" when the namespace has no quota attached.
func (n *nomadFSM) allocQuota(allocID string) (string, error) {
	if allocID == "" {
		return "", nil
	}
	alloc, err := n.state.AllocByID(nil, allocID)
	if err != nil {
		return "", err
	}
	if alloc == nil {
		return "", nil
	}
	nsName := alloc.Namespace
	if nsName == "" {
		nsName = "default"
	}
	ns, err := n.state.NamespaceByName(nil, nsName)
	if err != nil {
		return "", err
	}
	if ns == nil {
		return "", nil
	}
	return ns.Quota, nil
}

// enterpriseSnapshotType is a no-op for community edition.
func enterpriseSnapshotType(s SnapshotType) (string, bool) {
	return "", false
}
