# Traefik Ingress for Nomad

Traefik v3 terminates cluster ingress and turns Nomad services into
HTTP/TCP/UDP routes automatically — no per-service Traefik config, only
tags on the Nomad `service` stanza.

> **Important (this fork):** job `service` blocks are registered into
> **Consul**, not Nomad's native catalog. Traefik therefore discovers
> them via the **Consul Catalog provider** (enabled below). The Nomad
> provider is kept for clusters that use native service discovery.
> Consul must be running and reachable (`consul agent -dev` is enough
> for dev; jobs with `service` stanzas require `attr.consul.version`).

## Files

| File | Purpose |
|---|---|
| `traefik.yml` | Static config: entrypoints + providers |
| `traefik.nomad.hcl` | Nomad job running Traefik on a docker-capable node |
| `example-service.nomad.hcl` | Tagged HTTP service example |
| `dynamic/` | Optional file-provider overrides (TLS certs, middleware) |

## Entrypoints

| Port | Protocol | Use |
|---|---|---|
| 80 | HTTP | L7 routers (`traefik.http.*` tags) |
| 443 | HTTPS | TLS routers (`tls=true` + certs) |
| 8080 | HTTP | Traefik dashboard + API (insecure, LAN only) |
| 9000 | TCP | L4 TCP routers (`traefik.tcp.*` tags) |
| 9001 | UDP | UDP routers (`traefik.udp.*` tags) |

## Deploy on a Nomad node

```bash
cd deploy/traefik
nomad job run traefik.nomad.hcl -var nomad_endpoint=http://<nomad-server>:4646
```

The Consul endpoint defaults to `http://192.168.8.101:8500` in
`traefik.yml` — edit it (or override via env
`TRAEFIK_PROVIDERS_CONSULCATALOG_ENDPOINT_ADDRESS`) to match your Consul.
Requires a client node with the docker driver and free ports
80/443/8080/9000/9001. Dashboard: `http://<node-ip>:8080`.

## Run standalone (e.g. Mac dev)

```bash
# render endpoints for docker-desktop first:
sed -e 's|http://192.168.8.101:4646|http://host.docker.internal:4646|' \
    -e 's|http://192.168.8.101:8500|http://host.docker.internal:8500|' \
    traefik.yml > /tmp/traefik.local.yml

docker run -d --name traefik-ingress \
  --add-host=host.docker.internal:host-gateway \
  -p 8088:80 -p 8443:443 -p 8089:8080 -p 9000:9000 -p 9001:9001/udp \
  -v /tmp/traefik.local.yml:/etc/traefik/traefik.yml:ro \
  -v "$PWD/dynamic:/etc/traefik/dynamic" \
  traefik:v3.7.19
```

(Host ports 80/443/8080 may be taken by other apps — remap as shown.)

## Exposing a service (HTTP) — verified end-to-end

```hcl
service {
  name = "myapp"
  port = "http"
  tags = [
    "traefik.enable=true",
    "traefik.http.routers.myapp.rule=Host(`myapp.example.com`)",
  ]
}
```

Consul registers the alloc's reachable `IP:port`, so Traefik load-balances
across allocs automatically. Do **not** set
`loadbalancer.server.port` for HTTP — the registered port is already
correct (setting it to the container-internal port breaks routing).

Verified: `curl -H 'Host: echo.test' http://<traefik>:8088/` → service
response, router auto-created within seconds of alloc start.

## TCP / UDP

```hcl
tags = [
  "traefik.enable=true",
  "traefik.tcp.routers.mydb.rule=HostSNI(`*`)",
  "traefik.tcp.routers.mydb.entrypoints=tcp",
  "traefik.tcp.services.mydb.loadbalancer.server.port=5432",
]
```

TCP verified (`curl http://<traefik>:9000/` proxies raw TCP to the alloc).
UDP: `traefik.udp.routers.<name>.entrypoints=udp` +
`traefik.udp.services.<name>.loadbalancer.server.port=<port>` — router
wiring is in place; verify against a real UDP backend before relying on it.

## TLS

`traefik.http.routers.<name>.tls=true` plus certificates via the file
provider (`dynamic/tls.yml`) or a `certificatesresolvers` entry
(HTTP/TLS challenge on `web`/`websecure`).

## Security notes

- Dashboard/API on :8080 is **insecure** — LAN only, or front it with
  auth.
- Consul/Nomad APIs used for discovery should be firewalled to the
  Traefik host.
- Cluster traffic is plaintext trusted-LAN; enable Nomad ACLs/mTLS and
  Traefik TLS for untrusted networks.
