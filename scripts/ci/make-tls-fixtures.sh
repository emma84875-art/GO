#!/usr/bin/env bash
# Creates throwaway TLS material for the CI PostgreSQL server: a CA, a server certificate for localhost (and 127.0.0.1 as
# an IP SAN, so a host-name mismatch can be tested), and an unrelated CA for the negative test. Written to the directory
# given as the first argument. Nothing here is committed, and the keys are for a disposable CI server only.
set -euo pipefail
OUT="${1:?usage: make-tls-fixtures.sh <output-dir>}"
mkdir -p "$OUT"
cd "$OUT"

make_ca() {
  local name="$1"
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=${name}" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -keyout "${name}.key" -out "${name}.crt" 2>/dev/null
}

make_ca go-ci-ca
make_ca go-ci-unrelated-ca

openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout server.key -out server.csr 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -in server.csr -CA go-ci-ca.crt -CAkey go-ci-ca.key -CAcreateserial -days 2 -extfile server.ext -out server.crt 2>/dev/null

# PostgreSQL refuses a key that other users can read. The server runs as the postgres user (uid 999 in the official image).
chmod 600 server.key
rm -f server.csr server.ext go-ci-ca.srl go-ci-unrelated-ca.key
echo "tls fixtures written: server.crt server.key go-ci-ca.crt go-ci-unrelated-ca.crt"
