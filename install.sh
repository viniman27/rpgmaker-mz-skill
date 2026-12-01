#!/usr/bin/env sh
# Copies the skill into a Claude Code skills directory.
#   ./install.sh                 -> ~/.claude/skills/rpgmaker-mz   (all projects)
#   ./install.sh /path/to/game   -> /path/to/game/.claude/skills/rpgmaker-mz
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
if [ "${1:-}" != "" ]; then
  dest="$1/.claude/skills/rpgmaker-mz"
else
  dest="${HOME}/.claude/skills/rpgmaker-mz"
fi
mkdir -p "$(dirname "$dest")"
rm -rf "$dest"
cp -R "$here/skills/rpgmaker-mz" "$dest"
echo "Installed rpgmaker-mz skill to $dest"
echo "CLI: node \"$dest/scripts/rmmz.mjs\" help"
