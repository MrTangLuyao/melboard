#!/usr/bin/env python3
"""
Backward-compatible launcher for the real Plan A backend.

The old mock backend has been replaced by ../backend/server.js. Keeping this
file lets the previous local command continue to work while avoiding fake data.
"""

import os
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "backend" / "server.js"


def main():
    if not SERVER.exists():
        print(f"Cannot find backend server: {SERVER}", file=sys.stderr)
        return 1
    env = os.environ.copy()
    env.setdefault("PORT", "8000")
    print("mock-backend is deprecated; starting the real backend instead.")
    return subprocess.call(["node", str(SERVER)], cwd=str(ROOT / "backend"), env=env)


if __name__ == "__main__":
    raise SystemExit(main())
