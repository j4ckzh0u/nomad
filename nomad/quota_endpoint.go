// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

package nomad

import (
	"fmt"
	"time"

	"github.com/hashicorp/go-memdb"
	metrics "github.com/hashicorp/go-metrics"
	"github.com/hashicorp/nomad/nomad/state"
	"github.com/hashicorp/nomad/nomad/structs"
)

// Quota endpoint provides RPCs for managing community resource quotas.
type Quota struct {
	srv *Server
	ctx *RPCContext
}

// NewQuotaEndpoint returns a new quota endpoint.
func NewQuotaEndpoint(srv *Server, ctx *RPCContext) *Quota {
	return &Quota{srv: srv, ctx: ctx}
}

// List returns all quota specs.
func (q *Quota) List(args *structs.QuotaListRequest, reply *structs.QuotaListResponse) error {
	authErr := q.srv.Authenticate(q.ctx, args)
	if done, err := q.srv.forward("Quota.List", args, args, reply); done {
		return err
	}
	q.srv.MeasureRPCRate("quota", structs.RateMetricList, args)
	if authErr != nil {
		return structs.ErrPermissionDenied
	}
	defer metrics.MeasureSince([]string{"nomad", "quota", "list"}, time.Now())

	opts := blockingOptions{
		queryOpts: &args.QueryOptions,
		queryMeta: &reply.QueryMeta,
		run: func(ws memdb.WatchSet, s *state.StateStore) error {
			iter, err := s.QuotaSpecs(ws)
			if err != nil {
				return err
			}
			reply.Quotas = nil
			for {
				raw := iter.Next()
				if raw == nil {
					break
				}
				reply.Quotas = append(reply.Quotas, raw.(*structs.QuotaSpec))
			}
			return nil
		},
	}
	return q.srv.blockingRPC(&opts)
}

// Get returns a single quota spec by name.
func (q *Quota) Get(args *structs.QuotaGetRequest, reply *structs.QuotaSpecResponse) error {
	authErr := q.srv.Authenticate(q.ctx, args)
	if done, err := q.srv.forward("Quota.Get", args, args, reply); done {
		return err
	}
	q.srv.MeasureRPCRate("quota", structs.RateMetricRead, args)
	if authErr != nil {
		return structs.ErrPermissionDenied
	}
	defer metrics.MeasureSince([]string{"nomad", "quota", "get"}, time.Now())

	if args.Name == "" {
		return fmt.Errorf("missing quota name")
	}

	opts := blockingOptions{
		queryOpts: &args.QueryOptions,
		queryMeta: &reply.QueryMeta,
		run: func(ws memdb.WatchSet, s *state.StateStore) error {
			spec, err := s.QuotaSpecByName(ws, args.Name)
			if err != nil {
				return err
			}
			reply.Quota = spec
			if spec != nil {
				reply.Index = spec.ModifyIndex
			}
			return nil
		},
	}
	return q.srv.blockingRPC(&opts)
}

// UsageList returns usage for all quotas.
func (q *Quota) UsageList(args *structs.QuotaListRequest, reply *structs.QuotaUsageListResponse) error {
	authErr := q.srv.Authenticate(q.ctx, args)
	if done, err := q.srv.forward("Quota.UsageList", args, args, reply); done {
		return err
	}
	q.srv.MeasureRPCRate("quota", structs.RateMetricList, args)
	if authErr != nil {
		return structs.ErrPermissionDenied
	}
	defer metrics.MeasureSince([]string{"nomad", "quota", "usage_list"}, time.Now())

	opts := blockingOptions{
		queryOpts: &args.QueryOptions,
		queryMeta: &reply.QueryMeta,
		run: func(ws memdb.WatchSet, s *state.StateStore) error {
			iter, err := s.QuotaUsages(ws)
			if err != nil {
				return err
			}
			reply.Usages = nil
			for {
				raw := iter.Next()
				if raw == nil {
					break
				}
				reply.Usages = append(reply.Usages, raw.(*structs.QuotaUsage))
			}
			return nil
		},
	}
	return q.srv.blockingRPC(&opts)
}

// UsageGet returns usage for a single quota.
func (q *Quota) UsageGet(args *structs.QuotaGetRequest, reply *structs.QuotaUsageResponse) error {
	authErr := q.srv.Authenticate(q.ctx, args)
	if done, err := q.srv.forward("Quota.UsageGet", args, args, reply); done {
		return err
	}
	q.srv.MeasureRPCRate("quota", structs.RateMetricRead, args)
	if authErr != nil {
		return structs.ErrPermissionDenied
	}
	defer metrics.MeasureSince([]string{"nomad", "quota", "usage_get"}, time.Now())

	if args.Name == "" {
		return fmt.Errorf("missing quota name")
	}

	opts := blockingOptions{
		queryOpts: &args.QueryOptions,
		queryMeta: &reply.QueryMeta,
		run: func(ws memdb.WatchSet, s *state.StateStore) error {
			usage, err := s.QuotaUsageByName(ws, args.Name)
			if err != nil {
				return err
			}
			reply.Usage = usage
			if usage != nil {
				reply.Index = usage.ModifyIndex
			}
			return nil
		},
	}
	return q.srv.blockingRPC(&opts)
}

// Upsert creates or updates quota specs. Requires management ACL.
func (q *Quota) Upsert(args *structs.QuotaUpsertRequest, reply *structs.GenericResponse) error {
	authErr := q.srv.Authenticate(q.ctx, args)
	if q.srv.config.ACLEnabled || args.Region == "" {
		args.Region = q.srv.config.AuthoritativeRegion
	}
	if done, err := q.srv.forward("Quota.Upsert", args, args, reply); done {
		return err
	}
	q.srv.MeasureRPCRate("quota", structs.RateMetricWrite, args)
	if authErr != nil {
		return structs.ErrPermissionDenied
	}
	defer metrics.MeasureSince([]string{"nomad", "quota", "upsert"}, time.Now())

	if aclObj, err := q.srv.ResolveACL(args); err != nil {
		return err
	} else if !aclObj.IsManagement() {
		return structs.ErrPermissionDenied
	}

	if len(args.Quotas) == 0 {
		return fmt.Errorf("must specify at least one quota")
	}
	for _, spec := range args.Quotas {
		if spec == nil {
			return fmt.Errorf("quota spec cannot be nil")
		}
		if err := spec.Validate(); err != nil {
			return fmt.Errorf("invalid quota %q: %v", spec.Name, err)
		}
	}

	_, index, err := q.srv.raftApply(structs.QuotaUpsertRequestType, args)
	if err != nil {
		return err
	}
	reply.Index = index
	return nil
}

// Delete removes quota specs. Requires management ACL.
func (q *Quota) Delete(args *structs.QuotaDeleteRequest, reply *structs.GenericResponse) error {
	authErr := q.srv.Authenticate(q.ctx, args)
	if q.srv.config.ACLEnabled || args.Region == "" {
		args.Region = q.srv.config.AuthoritativeRegion
	}
	if done, err := q.srv.forward("Quota.Delete", args, args, reply); done {
		return err
	}
	q.srv.MeasureRPCRate("quota", structs.RateMetricWrite, args)
	if authErr != nil {
		return structs.ErrPermissionDenied
	}
	defer metrics.MeasureSince([]string{"nomad", "quota", "delete"}, time.Now())

	if aclObj, err := q.srv.ResolveACL(args); err != nil {
		return err
	} else if !aclObj.IsManagement() {
		return structs.ErrPermissionDenied
	}

	if len(args.Names) == 0 {
		return fmt.Errorf("must specify at least one quota name")
	}

	_, index, err := q.srv.raftApply(structs.QuotaDeleteRequestType, args)
	if err != nil {
		return err
	}
	reply.Index = index
	return nil
}
