#!/usr/bin/env bash
# Runs a forge command in contracts/ with the right skip flags for the machine's memory.
#
# The deploy script and the test stack helper each inline the whole stack deployment into one
# function, which makes them expensive for the IR optimiser. foundry.toml puts each in its own
# compilation unit, but forge compiles the units in parallel, so on a machine with less than
# about 4 GB of RAM the flags below keep only the unit the command actually needs:
#
#   forge build   -> stack helper unit + sources (no tests, no deploy script)
#   forge test    -> test unit; the stack helper must have been built once (forge build)
#   forge script  -> deploy script unit (no tests)
#
# Set FORGE_FULL=1 on a larger machine to run forge without any skip flag.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.foundry/bin:$PATH"
cd "$ROOT/contracts"

cmd="${1:-build}"
shift || true

if [ "${FORGE_FULL:-0}" = "1" ]; then
  exec forge "$cmd" "$@"
fi

case "$cmd" in
  build)
    exec forge build --skip test --skip script/Deploy.s.sol "$@"
    ;;
  test)
    if [ ! -f out/StackFactory.sol/StackFactory.json ]; then
      echo "building the stack helper first (needed by the tests)..."
      forge build --skip test --skip script/Deploy.s.sol >/dev/null
    fi
    exec forge test --skip script/Deploy.s.sol --skip test/utils/StackFactory.sol "$@"
    ;;
  script)
    exec forge script "$@" --skip test --skip test/utils/StackFactory.sol
    ;;
  *)
    exec forge "$cmd" "$@"
    ;;
esac
