"""service_probe: check whether a ROS 2 service still exists in the
DDS graph WITHOUT invoking it — `ros2 service type` only resolves the type through
discovery; it does not call the service. Actually invoking it could cause side effects
real side effects (e.g. an e-stop or clear_costmaps service)."""
from __future__ import annotations

import os
import subprocess

from rosario_contracts import validate_ros_name


def probe_service(ros_domain_id: int, service_name: str) -> dict:
    try:
        validate_ros_name(service_name, "service_name")
    except ValueError as e:
        return {"exists": False, "error": str(e)}

    env = {**os.environ, "ROS_DOMAIN_ID": str(int(ros_domain_id))}
    try:
        result = subprocess.run(
            # service_name validated above (ROS_NAME_RE): safe as argv
            # posicional. Never interpolate into the string passed to bash -c.
            ["bash", "-c", 'source /opt/ros/humble/setup.bash && exec ros2 service type "$1"',
             "_", service_name],
            capture_output=True, text=True, timeout=8, env=env,
        )
    except subprocess.TimeoutExpired:
        return {"exists": False, "error": "timeout"}
    return {"exists": result.returncode == 0 and bool(result.stdout.strip())}
