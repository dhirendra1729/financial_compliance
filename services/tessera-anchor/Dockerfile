FROM golang:1.27-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /out/tessera-anchor .

FROM alpine:3.21@sha256:bc21487101ae47172509130ee1092cc273a831968d64b617776d1f69c81e42ab
RUN apk add --no-cache ca-certificates \
    && addgroup -g 10001 -S appgroup \
    && adduser -u 10001 -S appuser -G appgroup \
    && mkdir -p /app /data/tessera \
    && chown -R 10001:10001 /app /data/tessera \
    && chmod 0750 /data/tessera

WORKDIR /app
COPY --chown=10001:10001 --from=build /out/tessera-anchor /usr/local/bin/tessera-anchor

ENV TESSERA_PORT=8090
ENV TESSERA_DATA_DIR=/data/tessera

USER 10001:10001
EXPOSE 8090

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8090/v1/health >/dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/tessera-anchor"]
