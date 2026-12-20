#!/usr/bin/env python3
"""
One-command launcher for the Destila Plan Readiness Command Center.

Usage:
    python run.py                   # Boot full-stack app (UI + API) on http://localhost:8000
    python run.py --port 8080       # Use a specific port
    python run.py --data-dir ./data # Point to a custom data/ or data/tables/ folder
    python run.py --rebuild         # Force frontend rebuild before starting
    python run.py --test            # Run backend pytest suite and exit
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parent
BACKEND_DIR = ROOT / "backend"
FRONTEND_DIR = ROOT / "frontend"
FRONTEND_DIST = FRONTEND_DIR / "dist"


def die(message: str, code: int = 1) -> None:
    print(f"\n[ERROR] {message}\n", file=sys.stderr)
    sys.exit(code)


def venv_python(venv_dir: Path) -> Path:
    if os.name == "nt":
        return venv_dir / "Scripts" / "python.exe"
    return venv_dir / "bin" / "python"


def has_backend_deps(py_exe: Path, include_test: bool = False) -> bool:
    if not py_exe.is_file():
        return False
    modules = ["fastapi", "uvicorn", "pandas", "numpy", "pydantic"]
    if include_test:
        modules.extend(["pytest", "httpx"])
    check_code = "import " + ", ".join(modules)
    try:
        res = subprocess.run(
            [str(py_exe), "-c", check_code],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        return res.returncode == 0
    except OSError:
        return False


def resolve_data_paths(cli_data_dir: str | None) -> tuple[Path, Path | None]:
    raw = cli_data_dir or os.environ.get("DATA_DIR")
    candidates: list[Path] = []
    if raw:
        p = Path(raw).expanduser().resolve()
        candidates.extend([p / "tables", p])
    else:
        candidates.extend(
            [
                ROOT / "data" / "tables",
                ROOT.parent / "data" / "tables",
                Path.cwd() / "data" / "tables",
            ]
        )

    data_dir: Path | None = None
    for cand in candidates:
        if (cand / "purchase_orders.csv").is_file():
            data_dir = cand
            break

    if data_dir is None:
        die(
            "Could not find factory CSVs (purchase_orders.csv).\n"
            "Place the provided 'data/' folder in the project root (data/tables/*.csv)\n"
            "or run: python run.py --data-dir /path/to/data"
        )

    inbox_candidates: list[Path] = []
    if os.environ.get("BONUS_INBOX_PATH"):
        inbox_candidates.append(Path(os.environ["BONUS_INBOX_PATH"]).expanduser().resolve())
    inbox_candidates.extend(
        [
            data_dir.parent / "bonus" / "value_chain_inbox.csv",
            ROOT / "data" / "bonus" / "value_chain_inbox.csv",
            ROOT.parent / "data" / "bonus" / "value_chain_inbox.csv",
            Path.cwd() / "data" / "bonus" / "value_chain_inbox.csv",
        ]
    )
    inbox_path = next((p for p in inbox_candidates if p.is_file()), None)
    return data_dir, inbox_path


def ensure_python(include_test: bool = False) -> Path:
    req_file = BACKEND_DIR / "requirements.txt"
    existing_venvs = [BACKEND_DIR / ".venv", ROOT / ".venv"]

    # 1. Reuse an existing virtualenv if its Python has all required dependencies
    for vdir in existing_venvs:
        py = venv_python(vdir)
        if has_backend_deps(py, include_test=include_test):
            return py

    # 2. Reuse the invoking interpreter if dependencies are already installed (e.g. active conda/venv)
    current_py = Path(sys.executable)
    if has_backend_deps(current_py, include_test=include_test):
        return current_py

    # 3. Install into an existing same-OS virtualenv, or create a fresh one
    target_venv: Path | None = None
    for vdir in existing_venvs:
        if venv_python(vdir).is_file():
            target_venv = vdir
            break

    if target_venv is None:
        target_venv = BACKEND_DIR / ".venv" if not (BACKEND_DIR / ".venv").exists() else ROOT / ".venv"
        print(f"[setup] Creating Python virtual environment at {target_venv} ...")
        venv.EnvBuilder(with_pip=True).create(str(target_venv))

    py = venv_python(target_venv)
    print(f"[setup] Installing backend dependencies from {req_file.name} ...")
    res = subprocess.run([str(py), "-m", "pip", "install", "-r", str(req_file)], check=False)
    if res.returncode != 0:
        die("Failed to install Python dependencies from backend/requirements.txt.")
    if not has_backend_deps(py, include_test=include_test):
        die("Backend dependencies still failed to import after installation.")
    return py


def frontend_needs_build(dist_index: Path) -> bool:
    if not dist_index.is_file():
        return True
    dist_mtime = dist_index.stat().st_mtime
    watch_files = [
        FRONTEND_DIR / "index.html",
        FRONTEND_DIR / "package.json",
        FRONTEND_DIR / "vite.config.ts",
        FRONTEND_DIR / "tsconfig.json",
    ]
    src_dir = FRONTEND_DIR / "src"
    if src_dir.is_dir():
        watch_files.extend(p for p in src_dir.rglob("*") if p.is_file())
    return any(p.is_file() and p.stat().st_mtime > dist_mtime for p in watch_files)


def ensure_frontend(force_rebuild: bool = False) -> None:
    dist_index = FRONTEND_DIST / "index.html"
    if not force_rebuild and not frontend_needs_build(dist_index):
        return

    npm = shutil.which("npm")
    if npm is None:
        if dist_index.is_file():
            print("[warn] 'npm' not found on PATH; serving existing frontend/dist bundle.")
            return
        die(
            "Frontend build output (frontend/dist/index.html) is missing and 'npm' is not installed.\n"
            "Install Node.js 18+ and re-run 'python run.py', or run 'docker compose up --build'."
        )

    vite_bin = FRONTEND_DIR / "node_modules" / ".bin" / ("vite.cmd" if os.name == "nt" else "vite")
    if not vite_bin.is_file():
        lockfile = FRONTEND_DIR / "package-lock.json"
        if lockfile.is_file():
            print("[setup] Installing frontend dependencies (npm ci) ...")
            res = subprocess.run([npm, "ci"], cwd=str(FRONTEND_DIR), check=False)
            if res.returncode != 0:
                print("[setup] npm ci failed; retrying with npm install ...")
                res = subprocess.run([npm, "install"], cwd=str(FRONTEND_DIR), check=False)
        else:
            print("[setup] Installing frontend dependencies (npm install) ...")
            res = subprocess.run([npm, "install"], cwd=str(FRONTEND_DIR), check=False)
        if res.returncode != 0:
            die("Failed to install frontend npm dependencies.")

    print("[setup] Building React frontend (npm run build) ...")
    res = subprocess.run([npm, "run", "build"], cwd=str(FRONTEND_DIR), check=False)
    if res.returncode != 0 or not dist_index.is_file():
        die("Frontend build failed. Check TypeScript/Vite output above.")


def is_port_free(host: str, port: int) -> bool:
    # 1. Quick check whether something is already listening on loopback
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.2)
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            return False
    # 2. Verify we can bind to the target interface
    bind_host = "127.0.0.1" if host in ("", "localhost") else host
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind((bind_host, port))
            return True
        except OSError:
            return False


def pick_port(host: str, requested_port: int, strict: bool) -> int:
    if is_port_free(host, requested_port):
        return requested_port
    if strict:
        die(f"Port {requested_port} is already in use. Choose another port with --port.")
    for candidate in range(requested_port + 1, requested_port + 11):
        if is_port_free(host, candidate):
            print(f"[info] Port {requested_port} is busy; using available port {candidate}.")
            return candidate
    die(f"Ports {requested_port}-{requested_port + 10} are all in use. Specify --port <PORT>.")
    return requested_port  # unreachable


def main() -> None:
    if sys.version_info < (3, 9):
        die(f"Python 3.9+ is required (detected {sys.version.split()[0]}).")

    parser = argparse.ArgumentParser(
        description="Run the Destila Plan Readiness Command Center in one command."
    )
    parser.add_argument(
        "--host",
        default=os.environ.get("HOST", "127.0.0.1"),
        help="Bind host (default: 127.0.0.1)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help="Bind port (default: 8000, or next free port if busy)",
    )
    parser.add_argument(
        "--data-dir",
        default=None,
        help="Path to data/ or data/tables/ containing the 14 factory CSVs",
    )
    parser.add_argument(
        "--rebuild",
        action="store_true",
        help="Force rebuilding the React frontend before starting",
    )
    parser.add_argument(
        "--test",
        action="store_true",
        help="Run the backend pytest test suite and exit",
    )
    args = parser.parse_args()

    data_dir, inbox_path = resolve_data_paths(args.data_dir)
    py_exe = ensure_python(include_test=args.test)

    env = os.environ.copy()
    env["DATA_DIR"] = str(data_dir)
    if inbox_path is not None:
        env["BONUS_INBOX_PATH"] = str(inbox_path)
    env["FRONTEND_DIST_DIR"] = str(FRONTEND_DIST)
    env.setdefault("DB_PATH", str(BACKEND_DIR / "destila.db"))

    if args.test:
        print(f"[test] Running pytest using {py_exe} ...")
        res = subprocess.run(
            [str(py_exe), "-m", "pytest", "-v"],
            cwd=str(BACKEND_DIR),
            env=env,
            check=False,
        )
        sys.exit(res.returncode)

    ensure_frontend(force_rebuild=args.rebuild)

    env_port = int(os.environ["PORT"]) if os.environ.get("PORT") else 8000
    requested_port = args.port if args.port is not None else env_port
    port = pick_port(args.host, requested_port, strict=(args.port is not None))
    display_host = "localhost" if args.host in ("0.0.0.0", "127.0.0.1") else args.host

    print("\n" + "=" * 62)
    print("  Destila Plan Readiness Command Center")
    print(f"  App UI   : http://{display_host}:{port}")
    print(f"  API Docs : http://{display_host}:{port}/docs")
    print(f"  Data Dir : {data_dir}")
    print("  Press Ctrl+C to stop")
    print("=" * 62 + "\n", flush=True)

    cmd = [
        str(py_exe),
        "-m",
        "uvicorn",
        "main:app",
        "--host",
        args.host,
        "--port",
        str(port),
    ]
    try:
        res = subprocess.run(cmd, cwd=str(BACKEND_DIR), env=env, check=False)
        sys.exit(res.returncode)
    except KeyboardInterrupt:
        print("\nShutting down Destila Plan Readiness Command Center.")


if __name__ == "__main__":
    main()
