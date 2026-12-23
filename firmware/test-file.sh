#!/usr/bin/env bash
# Runs one of Frost's host test files in its own copy of the tree, because the files share build outputs.
# usage: test-file.sh <copies folder> <test file>, from the Frost tree
set -uo pipefail
copy="$1/$2.tree"
log="$1/$2.log"
cp -R . "$copy" && cd "$copy" && mkdir -p build || exit 1
if timeout 900 python3 -m unittest discover -s tests -p "$2" >"$log" 2>&1; then
  echo "$2: $(tail -1 "$log")"
else
  echo "FAILED $2"
  tail -40 "$log"
  exit 1
fi
