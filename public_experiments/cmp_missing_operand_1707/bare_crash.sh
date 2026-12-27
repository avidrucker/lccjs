#!/bin/sh
# Issue #1707 side finding: bare register-taking mnemonics on LCC 6.5 vs LCC 6.3.
# Usage: LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc ./bare_crash.sh
for m in blr jmp ldr str jsrr ld st lea; do
  for v in 63 65; do
    d=$(mktemp -d); cd "$d"; echo TestUser > name.nnn; printf "   $m\n   halt\n" > t.a
    eval "bin=\$LCC$v"; timeout 3 "$bin" t.a > out 2>&1 < /dev/null; e=$?
    echo "$m LCC $v: exit $e, last line: $(grep -v '^$' out | tail -1)"; cd - > /dev/null
  done
done
