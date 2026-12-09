#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "==> Checking prerequisites (Python >= 3.11 and Node.js >= 18)..."

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 was not found on PATH. Please install Python 3.11 or newer." >&2
  exit 1
fi

if ! python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'; then
  PY_VER="$(python3 -c 'import sys; print(".".join(map(str, sys.version_info[:3])))')"
  echo "Error: Python >= 3.11 is required (found ${PY_VER})." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Error: Node.js (>= 18) and npm are required to build the web interface." >&2
  exit 1
fi

if ! node -e 'process.exit(parseInt(process.versions.node.split(".")[0], 10) >= 18 ? 0 : 1)'; then
  NODE_VER="$(node -v)"
  echo "Error: Node.js >= 18 is required (found ${NODE_VER})." >&2
  exit 1
fi

echo "==> Setting up Python virtual environment at ${REPO_ROOT}/.venv..."
if [ ! -d "${REPO_ROOT}/.venv" ]; then
  python3 -m venv "${REPO_ROOT}/.venv"
fi

"${REPO_ROOT}/.venv/bin/pip" install --upgrade pip >/dev/null
echo "==> Installing Socratic Studio Python package and dev tools..."
"${REPO_ROOT}/.venv/bin/pip" install -e "${REPO_ROOT}[dev]"

echo "==> Installing frontend dependencies and building Next.js web UI..."
(
  cd "${REPO_ROOT}/web"
  npm install
  npm run build
)

echo ""
echo "Socratic Studio setup complete!"
echo ""
echo "Next steps:"
echo "  1. Activate the environment:"
echo "       source .venv/bin/activate"
echo ""
echo "  2. Launch with the bundled 15-node public ML research demo:"
echo "       socratic-studio --demo"
echo ""
echo "     (Or point to your own local Markdown workspace:)"
echo "       socratic-studio --workspace /path/to/your/notes"
echo ""
echo "  3. Connect your MCP-capable coding agent (Antigravity / Claude Code / Cursor via socratic-studio-mcp):"
echo "       socratic-studio init-mcp --client antigravity"
echo "       # Add --write to safely merge into your client's MCP config file"
echo "       socratic-studio install-plugin"
echo ""
