# syntax=docker/dockerfile:1.7
# Multi-stage builder for gogomio - Motion In Ocean Go implementation
# Builds for both arm64 (Raspberry Pi) and amd64 (development/testing)

# Build arguments
ARG VERSION=0.1.0-dev
ARG PORT=8000
ARG INSTALL_FFMPEG=false
ARG RUN_DOCKER_GO_TESTS=true
# Stage 1: Build
FROM golang:1.27.5-alpine3.24 AS builder

# Build arguments are available in this stage
ARG VERSION
ARG INSTALL_FFMPEG
ARG TARGETARCH
ARG RUN_DOCKER_GO_TESTS

WORKDIR /build

# Install C toolchain required for -race (CGO) test builds.
RUN apk add --no-cache gcc musl-dev

# Keep module downloads in a separately cacheable layer. The remote BuildKit
# cache can reuse this layer when application source changes.
COPY go.mod ./
RUN go mod download

# Copy remaining source code
COPY . .

# PR CI runs the AMD64 race/coverage suite separately and keeps this test for
# native ARM64 builds. Other builds keep the architecture-specific image tests.
RUN --mount=type=cache,target=/root/.cache/go-build,sharing=locked \
    if [ "$RUN_DOCKER_GO_TESTS" = "true" ]; then \
      TARGETARCH="$TARGETARCH" sh scripts/run-docker-go-tests.sh; \
    else \
      echo "Skipping duplicate AMD64 image-stage tests; CI runs them separately."; \
    fi

# Build the binary with version information
# Use go build with optimization flags
RUN --mount=type=cache,target=/root/.cache/go-build,sharing=locked \
    CGO_ENABLED=0 /usr/local/go/bin/go build \
    -ldflags="-s -w -X main.Version=${VERSION}" \
    -o /build/gogomio \
    ./cmd/gogomio

# Stage 2: Runtime
# Raspberry Pi OS base for native CSI camera support
# Note: This image is optimized for arm64 Raspberry Pi deployment
# - Includes libcamera-apps with libcamera-vid for native CSI camera access
# - Includes Raspberry Pi-specific camera middleware
# - For multi-architecture builds, use a separate generic Dockerfile
FROM debian:bookworm

# Build arguments for runtime stage
ARG VERSION
ARG INSTALL_FFMPEG
ARG PORT
ARG TARGETARCH

# Image metadata labels
LABEL org.opencontainers.image.title="Motion In Ocean" \
      org.opencontainers.image.description="Motion detection and MJPEG streaming service for cameras" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.authors="CyanAutomation" \
      org.opencontainers.image.source="https://github.com/CyanAutomation/gogomio" \
      org.opencontainers.image.arch="${TARGETARCH}"

# Install generic runtime dependencies on every image. Native Raspberry Pi
# camera tooling only exists in the arm64 package repository, so do not add it
# to the amd64 variant used for development and Cloud Run.
RUN set -eu; \
    apt-get update --quiet; \
    apt-get install -y --quiet --no-install-recommends ca-certificates curl ffmpeg tzdata; \
    if [ "$TARGETARCH" = "arm64" ]; then \
      apt-get install -y --quiet --no-install-recommends gnupg; \
      mkdir -p /etc/apt/keyrings; \
      curl -fsSL https://archive.raspberrypi.org/debian/raspberrypi.gpg.key | \
        gpg --dearmor -o /etc/apt/keyrings/raspberrypi-archive-keyring.gpg; \
      printf "Types: deb\nURIs: https://archive.raspberrypi.org/debian\nSuites: bookworm\nComponents: main\nSigned-By: /etc/apt/keyrings/raspberrypi-archive-keyring.gpg\n" > /etc/apt/sources.list.d/raspi.sources; \
      apt-get update --quiet; \
      apt-get install -y --quiet --no-install-recommends libcamera-apps 2>/dev/null || \
        apt-get install -y --quiet --no-install-recommends rpicam-apps 2>/dev/null || \
        (echo "ERROR: arm64 image requires libcamera-apps or rpicam-apps" >&2; exit 1); \
      apt-get purge -y --quiet gnupg; \
    fi; \
    apt-get upgrade -y --quiet --no-install-recommends; \
    rm -rf /var/lib/apt/lists/* /etc/apt/sources.list.d/raspi.sources

# Create non-root user with explicit umask
RUN useradd -m -u 1001 -s /bin/bash gogomio && \
    usermod -a -G video gogomio && \
    mkdir -p /etc/profile.d && \
    echo "umask 0077" >> /etc/profile.d/gogomio.sh && \
    chmod 755 /etc/profile.d/gogomio.sh

WORKDIR /app

# Copy binary from builder
COPY --from=builder /build/gogomio /app/gogomio
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

# Copy static assets (when available)
# COPY static/ /app/static/

# Set ownership
RUN chown -R gogomio:gogomio /app

# Set environment variables
ENV PORT=${PORT}

# Expose configured port
EXPOSE ${PORT}

# Configure graceful shutdown signal
STOPSIGNAL SIGTERM

# Health check endpoint
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS http://localhost:${PORT}/ready || exit 1

# Switch to non-root user
USER gogomio

# Two-Mode Execution:
# - Default (server mode): /app/gogomio → Starts HTTP server
# - CLI mode: /app/gogomio <command> → Executes CLI command
#
# Examples:
#   docker run gogomio:latest              # Starts HTTP server
#   docker run gogomio:latest gogomio status
#   docker-compose exec gogomio gogomio config get fps
#
# Run the application
ENTRYPOINT ["/app/docker-entrypoint.sh"]
