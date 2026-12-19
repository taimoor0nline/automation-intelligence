#!/usr/bin/env bash
# Installs the official accessibility checkers for React, Vue and Angular, and axe-core + jsdom for HTML files, on the scanning server (the same host as
# OpenGrep, Trivy, Gitleaks; on a Windows laptop: inside WSL). Needs Node.js 22+ (node and npm on PATH).
#   bash server/services/codeIntelligence/tools/a11y-eslint/install.sh
# Installs into $CI_A11Y_TOOLS (default: $HOME/tn-tools/a11y-eslint) with the exact versions of package-lock.json.
# Package install scripts are not run (--ignore-scripts): only the checkers' own code is installed.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${CI_A11Y_TOOLS:-$HOME/tn-tools/a11y-eslint}"
command -v node >/dev/null || { echo "Node.js is not installed on this host (node not on PATH)." >&2; exit 1; }
mkdir -p "$DEST"
cp "$HERE/package.json" "$DEST/package.json"
if [ -f "$HERE/package-lock.json" ]; then
  cp "$HERE/package-lock.json" "$DEST/package-lock.json"
  (cd "$DEST" && npm ci --ignore-scripts --no-audit --no-fund)
else
  (cd "$DEST" && npm install --ignore-scripts --no-audit --no-fund)
  cp "$DEST/package-lock.json" "$HERE/package-lock.json"
fi
(cd "$DEST" && node node_modules/eslint/bin/eslint.js --version && node -p "'axe-core ' + require('axe-core/package.json').version + ' · jsdom ' + require('jsdom/package.json').version")
echo "Accessibility checkers installed in $DEST"
