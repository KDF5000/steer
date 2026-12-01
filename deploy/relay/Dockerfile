# syntax=docker/dockerfile:1

FROM golang:1.26-alpine AS build
WORKDIR /src

ARG RELAY_VERSION=v0.8.5
ARG GOPROXY=https://goproxy.cn,https://proxy.golang.org
ENV GOPROXY=${GOPROXY}
# Use the release checksums already pinned by Steer. go install package@version
# runs outside this module and cannot use its go.sum when resolving Relay.
COPY server/go.mod server/go.sum ./
RUN go mod edit -require=github.com/KDF5000/relay@${RELAY_VERSION} \
    && CGO_ENABLED=0 go build -mod=mod -trimpath \
    -ldflags="-s -w -X github.com/KDF5000/relay.Version=${RELAY_VERSION}" \
    -o /out/relay-server github.com/KDF5000/relay/cmd/relay-server

FROM alpine:3.22

RUN addgroup -S -g 10001 relay \
    && adduser -S -D -H -u 10001 -G relay relay \
    && install -d -o relay -g relay /var/lib/relay/artifacts

COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /out/relay-server /usr/local/bin/relay-server

USER relay
EXPOSE 8787

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
    CMD wget -q -O /dev/null http://127.0.0.1:8787/health || exit 1

ENTRYPOINT ["/usr/local/bin/relay-server"]
