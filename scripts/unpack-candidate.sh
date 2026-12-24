#!/usr/bin/env bash
# Use the same verified tarball in the upgrade, service and recovery jobs.
set -euo pipefail
cd "$(dirname "$0")/../release"
version="$(node -p 'require("../app/package.json").version')"
archive="lanchat-$version.tar.gz"
expected="$(awk -v name="$archive" '$2 == name { print $1 }' SHA256SUMS)"
if ! [[ "$expected" =~ ^[[:xdigit:]]{64}$ ]]; then
  echo "Missing or ambiguous checksum for $archive" >&2
  exit 1
fi
printf '%s  %s\n' "$expected" "$archive" | shasum -a 256 -c -
echo "Candidate SHA-256 $expected"
# Refuse to mix builds or overwrite a running test server.
mkdir candidate
tar -xzf "$archive" -C candidate --strip-components=1
test -f candidate/server.mjs
test -f candidate/app/dist/index.html
