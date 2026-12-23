#!/usr/bin/env bash
# Builds the image that ships and prints its digest. Stores nothing anywhere but in <image.tar>.
#   deploy/phala/build.sh <image.tar>
# Made so that the same source gives the same digest on every computer: both base images, the Rust compiler in them and
# BuildKit are fixed, crates/Cargo.lock fixes the libraries, and every file in the image gets the same date.
# Needs Docker with buildx, about 10 GB of disk, and 15 minutes on 4 cores.
set -euo pipefail
out="$(cd "$(dirname "${1:?where to? deploy/phala/build.sh <image.tar>}")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/../.."
BUILDKIT=moby/buildkit:v0.35.2@sha256:806a47f64ca083ba5729962932a9a5221cce2caf09948e20e671161835091f0c
export SOURCE_DATE_EPOCH=1797984000 # 2026-12-23, newer than anything in the base images
builder="lathra-image-$$"
trap 'docker buildx rm --force "$builder" >/dev/null 2>&1 || true' EXIT
docker buildx create --name "$builder" --driver docker-container --driver-opt "image=$BUILDKIT" >/dev/null
# no provenance record: it holds the time of the build, so two builds would never match
docker buildx build --builder "$builder" --platform linux/amd64 --provenance=false --sbom=false \
  --output "type=oci,dest=$out,rewrite-timestamp=true" -f deploy/phala/Dockerfile . >&2
digest="$(tar -xOf "$out" index.json | grep -oE '"digest": ?"sha256:[0-9a-f]{64}"' | cut -d'"' -f4)"
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "expected one image in $out, found: $digest" >&2; exit 1; }
echo "$digest"
