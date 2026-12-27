"""ROS 2 worker network scanning subsystem.

Separated by responsibility so each component can be tested independently:

  - rtps.py          → DDS/RTPS logic (domain_id, active SPDP probe).
  - interfaces.py    → host network-interface enumeration.
  - net_discovery.py → ARP/OUI/MAC, reverse DNS, RTT/TTL, local IPs.
  - service_probe.py → web/TLS probing and service/OS extraction from nmap.
  - lan_scan.py      → `run_lan_scan_impl` orchestrator (nmap + sniffer + probes).

`ros2_discover.py` contains the module class (`ROS2DiscoverModule`) and re-exports
public symbols (`list_host_interfaces`, `run_lan_scan_impl`) for `celery_worker`."""
