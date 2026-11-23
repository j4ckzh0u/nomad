# Example: expose a Nomad service through Traefik automatically.
# This fork registers job services into Consul; Traefik's Consul Catalog
# provider discovers them and builds routers from the service tags.
#
# HTTP (L7, entrypoint :80):
#   traefik.enable=true
#   traefik.http.routers.<name>.rule=Host(`app.example.com`)
# Consul already registers the alloc's reachable address:port, so do NOT
# set loadbalancer.server.port — Traefik uses the registered port.
#
# TCP (L4, entrypoint :9000):
#   traefik.tcp.routers.<name>.rule=HostSNI(`*`)        # or HostSNI(`db.example.com`)
#   traefik.tcp.routers.<name>.entrypoints=tcp
#   traefik.tcp.services.<name>.loadbalancer.server.port=<port>
#
# UDP (entrypoint :9001):
#   traefik.udp.routers.<name>.entrypoints=udp
#   traefik.udp.services.<name>.loadbalancer.server.port=<port>
#
# Opt out entirely:  traefik.enable=false
# TLS: traefik.http.routers.<name>.tls=true + certs via file provider.

job "example-web" {
  datacenters = ["dc1"]
  type        = "service"

  group "web" {
    network {
      port "http" {
        static = 8080
        to     = 80
      }
    }

    service {
      name = "example-web"
      port = "http"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.example-web.rule=Host(`example.localhost`)",
      ]
    }

    task "app" {
      driver = "docker"
      config {
        image = "hashicorp/http-echo:latest"
        ports = ["http"]
        args  = ["-listen", ":80", "-text", "hello via traefik"]
      }
      resources {
        cpu    = 100
        memory = 64
      }
    }
  }
}
