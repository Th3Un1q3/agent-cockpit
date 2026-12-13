# Shared assertions for command-boundary tests.
# Source after setting up a temporary workspace; call report at the end.

passed=0
failed=0

check() {
  local name="$1"
  shift
  local output
  if output="$("$@" 2>&1)"; then
    printf 'ok   %s\n' "$name"
    passed=$((passed + 1))
  else
    printf 'FAIL %s\n' "$name"
    if [ -n "$output" ]; then
      printf '     %s\n' "$output"
    fi
    failed=$((failed + 1))
  fi
}

contains() {
  case "$1" in
    *"$2"*) return 0 ;;
    *) return 1 ;;
  esac
}
# Print a JSONC file as canonical JSON so jq can read it. The fixture helper is
# independent of scripts/, so tests observe files through the command boundary.
jsonc_cat() {
  node "$repo_root/tests/jsonc-cat.mjs" "$1"
}

report() {
  printf '\n%s passed, %s failed\n' "$passed" "$failed"
  [ "$failed" -eq 0 ]
}
