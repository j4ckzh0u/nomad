// Copyright IBM Corp. 2015, 2026
// SPDX-License-Identifier: BUSL-1.1

package agent

import (
	"net/http"
	"strings"

	"github.com/hashicorp/nomad/nomad/structs"
)

// quotasList returns all quota specs: GET /v1/quotas
func (s *HTTPServer) quotasList(resp http.ResponseWriter, req *http.Request) (any, error) {
	if req.Method != http.MethodGet {
		return nil, CodedError(405, ErrInvalidMethod)
	}

	args := structs.QuotaListRequest{}
	if s.parse(resp, req, &args.Region, &args.QueryOptions) {
		return nil, nil
	}

	var out structs.QuotaListResponse
	if err := s.agent.RPC("Quota.List", &args, &out); err != nil {
		return nil, err
	}

	setMeta(resp, &out.QueryMeta)
	if out.Quotas == nil {
		out.Quotas = []*structs.QuotaSpec{}
	}
	return out.Quotas, nil
}

// quotaUsageList returns usage for all quotas: GET /v1/quota-usages
func (s *HTTPServer) quotaUsageList(resp http.ResponseWriter, req *http.Request) (any, error) {
	if req.Method != http.MethodGet {
		return nil, CodedError(405, ErrInvalidMethod)
	}

	args := structs.QuotaListRequest{}
	if s.parse(resp, req, &args.Region, &args.QueryOptions) {
		return nil, nil
	}

	var out structs.QuotaUsageListResponse
	if err := s.agent.RPC("Quota.UsageList", &args, &out); err != nil {
		return nil, err
	}

	setMeta(resp, &out.QueryMeta)
	if out.Usages == nil {
		out.Usages = []*structs.QuotaUsage{}
	}
	return out.Usages, nil
}

// quotaUpsert creates or updates a quota spec: PUT|POST /v1/quota
func (s *HTTPServer) quotaUpsert(resp http.ResponseWriter, req *http.Request) (any, error) {
	if req.Method != http.MethodPut && req.Method != http.MethodPost {
		return nil, CodedError(405, ErrInvalidMethod)
	}

	var spec structs.QuotaSpec
	if err := decodeBody(req, &spec); err != nil {
		return nil, CodedError(http.StatusBadRequest, err.Error())
	}
	if spec.Name == "" {
		return nil, CodedError(http.StatusBadRequest, "Missing quota name")
	}

	args := structs.QuotaUpsertRequest{
		Quotas: []*structs.QuotaSpec{&spec},
	}
	s.parseWriteRequest(req, &args.WriteRequest)

	var out structs.GenericResponse
	if err := s.agent.RPC("Quota.Upsert", &args, &out); err != nil {
		return nil, err
	}
	setIndex(resp, out.Index)
	return nil, nil
}

// quotaSpecific handles /v1/quota/{name} and /v1/quota/usage/{name}.
func (s *HTTPServer) quotaSpecific(resp http.ResponseWriter, req *http.Request) (any, error) {
	path := strings.TrimPrefix(req.URL.Path, "/v1/quota/")
	if path == "" {
		return nil, CodedError(400, "Missing quota name")
	}

	// /v1/quota/usage/{name}
	if strings.HasPrefix(path, "usage/") {
		name := strings.TrimPrefix(path, "usage/")
		if name == "" || strings.Contains(name, "/") {
			return nil, CodedError(400, "Missing quota name")
		}
		if req.Method != http.MethodGet {
			return nil, CodedError(405, ErrInvalidMethod)
		}
		return s.quotaUsageQuery(resp, req, name)
	}

	name := path
	if strings.Contains(name, "/") {
		return nil, CodedError(400, "Invalid quota path")
	}

	switch req.Method {
	case http.MethodGet:
		return s.quotaQuery(resp, req, name)
	case http.MethodPut, http.MethodPost:
		return s.quotaUpdate(resp, req, name)
	case http.MethodDelete:
		return s.quotaDelete(resp, req, name)
	default:
		return nil, CodedError(405, ErrInvalidMethod)
	}
}

func (s *HTTPServer) quotaQuery(resp http.ResponseWriter, req *http.Request, name string) (any, error) {
	args := structs.QuotaGetRequest{Name: name}
	if s.parse(resp, req, &args.Region, &args.QueryOptions) {
		return nil, nil
	}

	var out structs.QuotaSpecResponse
	if err := s.agent.RPC("Quota.Get", &args, &out); err != nil {
		return nil, err
	}

	setMeta(resp, &out.QueryMeta)
	if out.Quota == nil {
		return nil, CodedError(404, "Quota not found")
	}
	return out.Quota, nil
}

func (s *HTTPServer) quotaUsageQuery(resp http.ResponseWriter, req *http.Request, name string) (any, error) {
	args := structs.QuotaGetRequest{Name: name}
	if s.parse(resp, req, &args.Region, &args.QueryOptions) {
		return nil, nil
	}

	var out structs.QuotaUsageResponse
	if err := s.agent.RPC("Quota.UsageGet", &args, &out); err != nil {
		return nil, err
	}

	setMeta(resp, &out.QueryMeta)
	if out.Usage == nil {
		return nil, CodedError(404, "Quota usage not found")
	}
	return out.Usage, nil
}

func (s *HTTPServer) quotaUpdate(resp http.ResponseWriter, req *http.Request, name string) (any, error) {
	var spec structs.QuotaSpec
	if err := decodeBody(req, &spec); err != nil {
		return nil, CodedError(http.StatusBadRequest, err.Error())
	}
	if spec.Name == "" {
		spec.Name = name
	}
	if spec.Name != name {
		return nil, CodedError(400, "Quota name does not match request path")
	}

	args := structs.QuotaUpsertRequest{
		Quotas: []*structs.QuotaSpec{&spec},
	}
	s.parseWriteRequest(req, &args.WriteRequest)

	var out structs.GenericResponse
	if err := s.agent.RPC("Quota.Upsert", &args, &out); err != nil {
		return nil, err
	}
	setIndex(resp, out.Index)
	return nil, nil
}

func (s *HTTPServer) quotaDelete(resp http.ResponseWriter, req *http.Request, name string) (any, error) {
	args := structs.QuotaDeleteRequest{
		Names: []string{name},
	}
	s.parseWriteRequest(req, &args.WriteRequest)

	var out structs.GenericResponse
	if err := s.agent.RPC("Quota.Delete", &args, &out); err != nil {
		return nil, err
	}
	setIndex(resp, out.Index)
	return nil, nil
}
