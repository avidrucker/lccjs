#!/usr/bin/env bash
# Issue #1712: assemble + run sweep.a with -x on LCC 6.3, LCC 6.5 and lccjs, each in a fresh
# dir with name.nnn. Saves per tool: out-<tool>.txt (program output only), sweep-<tool>.e,
# exit-<tool>.txt. Usage: LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc ./run.sh [suffix]
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../.." && pwd)"; SUF="${1:-}"
for tool in lcc63 lcc65 lccjs; do
  case $tool in lcc63) cmd=("${LCC63:?}");; lcc65) cmd=("${LCC65:?}");; lccjs) cmd=(node "$REPO/src/cli/lcc.js");; esac
  w=$(mktemp -d); cp "$HERE/sweep.a" "$w/"; echo TestUser > "$w/name.nnn"
  (cd "$w" && timeout 60 "${cmd[@]}" sweep.a -x </dev/null > raw.txt 2>&1; echo $? > exit.txt)
  awk 'f{print} /=+ ?Output/{f=1}' "$w/raw.txt" | sed -e '/^$/d' > "$HERE/out-$tool$SUF.txt"
  cp "$w/sweep.e" "$HERE/sweep-$tool$SUF.e" 2>/dev/null; cp "$w/exit.txt" "$HERE/exit-$tool$SUF.txt"
  # keep the first lines of raw output in case the run did not reach the output section
  head -5 "$w/raw.txt" > "$HERE/head-$tool$SUF.txt"; rm -rf "$w"
done
