FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /out/tessera-anchor .

FROM alpine:3.21
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=build /out/tessera-anchor /usr/local/bin/tessera-anchor
ENV TESSERA_PORT=8090
ENV TESSERA_DATA_DIR=/data/tessera
EXPOSE 8090
ENTRYPOINT ["/usr/local/bin/tessera-anchor"]

