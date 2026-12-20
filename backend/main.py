from contextlib import asynccontextmanager
import os
from pathlib import Path
from typing import List, Optional
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from service import (
    build_backtest,
    build_chase_list,
    build_drilldown_lines,
    build_inbox,
    build_overview,
    build_vendor_reliability,
    get_health,
    get_tables,
    run_what_if,
)
from score_engine import PARAMS

@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_tables()
    yield


app = FastAPI(
    title="Destila Plan Readiness API",
    description="Plan Readiness Score Engine, Drill-down, What-If Simulator, Back-test, and Value Chain Inbox.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class Intervention(BaseModel):
    type: str  # po_arrives | po_approve | po_shift_days | raise_po | approve_bom
    po_id: Optional[str] = None
    so_id: Optional[str] = None
    rm_code: Optional[str] = None
    fg_code: Optional[str] = None
    delta_days: Optional[int] = None
    arrive_today: Optional[bool] = True


class WhatIfRequest(BaseModel):
    as_of: str = "2026-12-15"
    plan_version: str = "2026-12 final"
    mode: str = "within_month"
    interventions: List[Intervention]


@app.get("/api/health")
def health_check():
    t = get_tables()
    return dict(status="ok", tables_loaded=len(t), params=PARAMS)


@app.get("/api/data-health")
def data_health():
    return dict(issues=get_health(), params=PARAMS)


@app.get("/api/overview")
def overview(
    as_of: str = Query("2026-12-15"),
    plan_version: str = Query("2026-12 final"),
    mode: str = Query("within_month"),
):
    try:
        return build_overview(as_of, plan_version, mode)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/drilldown")
def drilldown(
    as_of: str = Query("2026-12-15"),
    plan_version: str = Query("2026-12 final"),
    mode: str = Query("within_month"),
    build_date: Optional[str] = Query(None),
    so_id: Optional[str] = Query(None),
    fg_code: Optional[str] = Query(None),
):
    try:
        return build_drilldown_lines(as_of, plan_version, mode, build_date, so_id, fg_code)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/chase-list")
def chase_list(
    as_of: str = Query("2026-12-15"),
    plan_version: str = Query("2026-12 final"),
    mode: str = Query("within_month"),
    top_n: int = Query(30, ge=1, le=200),
):
    try:
        return build_chase_list(as_of, plan_version, mode, top_n=top_n)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/what-if")
def what_if(req: WhatIfRequest):
    try:
        return run_what_if(
            req.as_of,
            req.plan_version,
            req.mode,
            [i.model_dump() for i in req.interventions],
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/backtest")
def backtest():
    return build_backtest()


@app.get("/api/vendors")
def vendors(as_of: str = Query("2026-12-15")):
    df = build_vendor_reliability(as_of)
    return dict(
        as_of=as_of,
        vendors=df.sort_values("median_lead_days", ascending=False, na_position="last")
        .fillna("")
        .to_dict(orient="records"),
    )


@app.get("/api/inbox")
def inbox(
    owner: Optional[str] = Query(None),
    stage: Optional[str] = Query(None),
    severity: Optional[str] = Query(None),
    customer: Optional[str] = Query(None),
    vendor: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
):
    return build_inbox(
        owner=owner,
        stage=stage,
        severity=severity,
        customer=customer,
        vendor=vendor,
        search=search,
    )


# Serve built React SPA directly when frontend/dist exists (enables single-process one-command run).
# In Docker compose, backend runs without frontend/dist and Nginx serves the frontend separately.
FRONTEND_DIST_DIR = Path(
    os.environ.get(
        "FRONTEND_DIST_DIR",
        str(Path(__file__).resolve().parent.parent / "frontend" / "dist"),
    )
)

if (FRONTEND_DIST_DIR / "index.html").is_file():
    _dist_root = FRONTEND_DIST_DIR.resolve()
    _assets_dir = _dist_root / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="frontend-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")
        if full_path:
            candidate = (_dist_root / full_path).resolve()
            if _dist_root in candidate.parents and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(_dist_root / "index.html")
