"""Shared FastAPI auth dependencies.

Split out of main.py so route modules (app/routers/*) can import the role guards
without a circular dependency on main. main.py re-imports these too, so there is
one definition of each guard.
"""

from app.auth import (  # noqa: F401  (CurrentUser/get_current_user re-exported for routers)
    CurrentUser,
    get_current_user,
    require_role,
    require_ws_role,
)

# Role-guard dependencies (v1.2 + v4.0 per-workspace RBAC).
# Workspace-scoped guards enforce request.state.ws_role (while respecting demo
# viewer and globally read-only executive accounts).
require_read = require_ws_role("viewer", "analyst", "executive", "admin")
require_write = require_ws_role("analyst", "admin")            # viewer & executive excluded -> 403
require_member = require_ws_role("analyst", "executive", "admin")
require_ws_admin = require_ws_role("admin")                    # workspace owner / admin
# Platform-scoped admin (global user management, cross-workspace cost telemetry).
require_admin = require_role("admin")
