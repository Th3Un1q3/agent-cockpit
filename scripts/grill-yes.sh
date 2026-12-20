#!/usr/bin/env bash
set -euo pipefail

input=$(cat)

if printf '%s' "$input" | tr -d '[:space:]' | grep -q .; then
  printf '%s\n\n%s' "$input" 'Yes to the remaining suggestions in the current batch of questions.'
else
  printf '%s' 'Yes to all suggestions in the current batch of questions.'
fi
