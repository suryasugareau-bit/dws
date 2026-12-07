#!/usr/bin/env bash
set -e
fail=0

check() {
  local cmd="$1" min_major="$2" label="$3"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "FAIL: $label not found"
    fail=1
    return
  fi
  local raw major
  raw=$("$cmd" --version 2>&1 | head -1)
  major=$(echo "$raw" | grep -Eo '[0-9]+' | head -1)
  if [ "$major" -lt "$min_major" ]; then
    echo "FAIL: $label $raw (need >= $min_major)"
    fail=1
  else
    echo "OK: $label $raw"
  fi
}

check node 20 "Node.js"
check npm  10 "npm"
check git   2 "git"

if ! command -v python3 >/dev/null 2>&1; then
  echo "FAIL: Python 3 not found"
  fail=1
else
  py=$(python3 --version 2>&1)
  pymajor=$(echo "$py" | grep -Eo '[0-9]+' | head -1)
  pyminor=$(echo "$py" | grep -Eo '[0-9]+' | sed -n '2p')
  if [ "$pymajor" -lt 3 ] || { [ "$pymajor" -eq 3 ] && [ "$pyminor" -lt 10 ]; }; then
    echo "FAIL: Python $py (need >= 3.10)"
    fail=1
  else
    echo "OK: Python $py"
  fi
fi

exit $fail
