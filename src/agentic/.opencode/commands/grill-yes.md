---
description: Accept the suggested options in the current grilling batch and continue the session
---

!`
input=$(cat <<'__OPENCODE_GRILL_YES_ARGS_8f3d2c1b__'
$ARGUMENTS
__OPENCODE_GRILL_YES_ARGS_8f3d2c1b__
)
if printf '%s' "$input" | tr -d '[:space:]' | grep -q .; then
  printf '%s\n\nYes to the remaining suggestions in the current batch of questions.' "$input"
else
  printf '%s' 'Yes to all suggestions in the current batch of questions.'
fi
`
