#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/bin:$HOME/.opencode/bin:$PATH"

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

for dir in "$HOME/.local" "$HOME/.local/bin" "$HOME/.local/state" "$HOME/.local/share/opencode" "$HOME/.local/share/browse"; do
    sudo mkdir -p "$dir"
    sudo chown -R "$(id -u):$(id -g)" "$dir"
done

if ! command -v pdftotext >/dev/null 2>&1; then
    sudo apt-get update && sudo apt-get install -y --no-install-recommends poppler-utils && sudo rm -rf /var/lib/apt/lists/*
fi

gitconfig="$repo_root/.devcontainer/gitconfig"
if [ -f "$gitconfig" ] && ! git config --global --get-all include.path | grep -Fxq "$gitconfig"; then
    git config --global --add include.path "$gitconfig"
fi

cd "$repo_root"
just doctor || true
