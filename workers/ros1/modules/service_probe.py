"""service_probe: checks whether a ROS 1 service still exists on the
rosmaster WITHOUT invoking it — use lookupService() via XML-RPC (resolves the provider URI
without calling the service). Actually invoking it could cause side effects
actual side effects (e.g. an e-stop or clear_costmaps service)."""
from __future__ import annotations


def probe_service(master_uri: str, service_name: str) -> dict:
    from rosario_contracts import xmlrpc_proxy

    master = xmlrpc_proxy(master_uri)
    try:
        code, _, uri = master.lookupService("/rosario_service_probe", service_name)
    except Exception as e:
        return {"exists": False, "error": f"{type(e).__name__}: {e}"}
    return {"exists": code == 1 and bool(uri)}
