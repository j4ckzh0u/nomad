# Traefik ingress — runs on any docker-capable Nomad client node.
# Deploy:  nomad job run deploy/traefik/traefik.nomad.hcl -var nomad_endpoint=http://192.168.8.101:4646
# The node needs ports 80/443/8080/9000/9001 free on the host network path.

variable "nomad_endpoint" {
  description = "Nomad HTTP API endpoint Traefik uses for service discovery"
  type        = string
  default     = "http://192.168.8.101:4646"
}

job "traefik-ingress" {
  datacenters = ["dc1"]
  type        = "service"

  group "traefik" {
    count = 1

    network {
      port "web"       { static = 80 }
      port "websecure" { static = 443 }
      port "dashboard" { static = 8080 }
      port "tcp"       { static = 9000 }
      port "udp"       { static = 9001 }
    }

    # Advertise the dashboard itself through Traefik (optional convenience).
    service {
      name = "traefik-dashboard"
      port = "dashboard"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.traefik.rule=Host(`traefik.localhost`)",
        "traefik.http.routers.traefik.entrypoints=web",
        "traefik.http.services.traefik.loadbalancer.server.port=8080",
      ]
    }

    task "traefik" {
      driver = "docker"

      config {
        image = "traefik:v3.7.19"
        ports = ["web", "websecure", "dashboard", "tcp", "udp"]
        args = [
          "--configfile=/etc/traefik/traefik.yml",
          "--providers.nomad=true",
          "--providers.nomad.endpoint.address={{ var \"nomad_endpoint\" }}",
        ]
      }

      template {
        data = file("./traefik.yml")
        destination = "local/traefik.yml"
      }

      resources {
        cpu    = 200
        memory = 256
      }

      constraint {
        attribute = "${attr.driver.docker}"
        operator  = "="
        value     = "1"
      }
    }
  }
}
