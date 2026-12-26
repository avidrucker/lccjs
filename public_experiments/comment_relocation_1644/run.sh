#!/usr/bin/env bash
# Issue #1644: assemble+run each program in programs/ with LCC 6.3, LCC 6.5 and lccjs,
# the same way (`lcc <file>.a` in a fresh dir holding name.nnn, stdin empty, 5 s timeout).
# Saves every output file plus stdout/stderr and the exit code under results/<tool>/<program>/.
# Usage: LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc ./run.sh
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
rm -rf "$HERE/results"
for tool in lcc63 lcc65 lccjs; do
  case $tool in
    lcc63) cmd=("${LCC63:?set LCC63}");;
    lcc65) cmd=("${LCC65:?set LCC65}");;
    lccjs) cmd=(node "$REPO/src/cli/lcc.js");;
  esac
  for src in "$HERE"/programs/*.a; do
    name=$(basename "$src" .a)
    out="$HERE/results/$tool/$name"; mkdir -p "$out"
    work=$(mktemp -d); cp "$src" "$work/"; echo "TestUser" > "$work/name.nnn"
    (cd "$work" && timeout 5 "${cmd[@]}" "$name.a" </dev/null >stdout.txt 2>stderr.txt; echo $? > exit.txt)
    rm -f "$work/name.nnn" "$work/$name.a"; cp "$work"/* "$out/"; rm -rf "$work"
  done
done
