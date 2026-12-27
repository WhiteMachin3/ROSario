"""Consolidated single source of truth for per-module metadata.

This `MODULE_META` dictionary replaces three per-module tables
(`mitre.py`, `cvss_vectors.py`, `remediations.py`) that would otherwise need
to be updated in parallel whenever a module is added. Those modules derive
their public tables from this dictionary for backward compatibility, and
`test_contracts` checks alignment in one place.

Each entry:
    "<module_name>": {
        "mitre":       [technique_id, ...],     # MITRE ATT&CK (IT/OT) techniques
        "cvss":        "CVSS:3.1/...",          # base vector
        "remediation": {"title", "steps"[], "references"[]},
    }

Add a module by creating a single entry here.
"""
from __future__ import annotations

from typing import Dict, List, Optional

MODULE_META: Dict[str, dict] = {
    "passive_traffic_audit": {
        "mitre": [
            "T1040",
            "T0842"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Encrypt traffic and segment the robot network",
            "steps": [
                "Enable SROS2 (rtps_protection_kind=ENCRYPT) so passive analysis cannot reveal useful traffic patterns.",
                "Place the robot on a dedicated network and disable unauthorized port mirroring.",
                "Secure the segment switches with port controls and 802.1X."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "robot_fingerprint": {
        "mitre": [
            "T1046",
            "T1592"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Reduce information exposed by the robot",
            "steps": [
                "Enable SROS2 metadata and discovery protection to avoid exposing the graph or ROS version.",
                "Minimize banners and auxiliary services (control web interface, MQTT) or require authentication.",
                "Use firewalls and network segmentation so the robot cannot be fingerprinted from outside its network."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros1_bag_steal": {
        "mitre": [
            "T1005",
            "T0811"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Restrict topic access before data can be recorded",
            "steps": [
                "Anyone who can subscribe can record a rosbag. Isolate the robot network.",
                "Do not publish sensitive telemetry in clear text; encrypt it at the application layer when transmission is necessary.",
                "Migrate to ROS 2 + SROS2 with per-topic read access controls."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://wiki.ros.org/Security"
            ]
        }
    },
    "ros1_credential_sniff": {
        "mitre": [
            "T1040",
            "T1552"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Encrypt TCPROS transport and remove secrets from the bus",
            "steps": [
                "TCPROS is sent in clear text and can be sniffed by anyone on the segment. Isolate the robot network.",
                "Remove credentials and tokens from topics and parameters; use a secrets manager outside ROS.",
                "Disable port mirroring and secure the robot network switches.",
                "Migrate to ROS 2 + SROS2 with data_protection_kind=ENCRYPT to encrypt on-wire content."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://wiki.ros.org/Security"
            ]
        }
    },
    "ros1_dos": {
        "mitre": [
            "T1499",
            "T0814"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Mitigate denial of service in ROS 1",
            "steps": [
                "Apply network-level rate limiting and QoS on the robot segment.",
                "Limit per-process resources with cgroups so a flood cannot exhaust CPU or memory.",
                "Add watchdogs to restart overloaded nodes and enter a safe mode if control is lost.",
                "Isolate the network; ROS 1 cannot reject unauthenticated traffic on its own."
            ],
            "references": [
                "https://wiki.ros.org/Security",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros1_inject": {
        "mitre": [
            "T1565.002",
            "T0855"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:H",
        "remediation": {
            "title": "Prevent unauthorized publishing to critical topics (e.g. /cmd_vel)",
            "steps": [
                "ROS 1 does not authenticate publishers. Place the robot on a dedicated network without external access.",
                "Validate command ranges at the actuator or controller (speed limits and command watchdog).",
                "Implement a safety node that rejects out-of-profile commands or commands without a valid heartbeat.",
                "Migrate to ROS 2 + SROS2 and enable write access control on command topics."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros1_master_takeover": {
        "mitre": [
            "T1557",
            "T0830"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H",
        "remediation": {
            "title": "Protect the rosmaster from malicious registrations",
            "steps": [
                "Firewall the rosmaster port (11311) so only the robot segment can reach it.",
                "Monitor for unusual publisher/subscriber registrations; a MITM registers to intercept traffic.",
                "Physically isolate the robot network; the master trusts any host that can contact it.",
                "Migrate to ROS 2 + SROS2, which removes the centralized master and authenticates participants."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://wiki.ros.org/Security"
            ]
        }
    },
    "ros1_node_kill": {
        "mitre": [
            "T1489",
            "T0814"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Prevent remote node shutdown through XML-RPC",
            "steps": [
                "The node API shutdown() method has no authentication. Firewall node ports.",
                "Monitor critical nodes with respawn/watchdog mechanisms (roslaunch respawn, systemd, supervisord).",
                "Isolate the robot network.",
                "Migrate to ROS 2 + SROS2 with access controls for management services."
            ],
            "references": [
                "https://wiki.ros.org/Security",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html"
            ]
        }
    },
    "ros1_node_spoof": {
        "mitre": [
            "T1557",
            "T0856"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N",
        "remediation": {
            "title": "Detect and prevent node spoofing in ROS 1",
            "steps": [
                "ROS 1 has no node identity; an attacker can register a node using a legitimate name.",
                "Monitor the graph (getSystemState) and alert on duplicate names or unexpected nodes.",
                "Isolate the robot network.",
                "Migrate to ROS 2 + SROS2 with per-node certificates so each participant presents a signed identity."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://wiki.ros.org/Security"
            ]
        }
    },
    "ros1_param_dump": {
        "mitre": [
            "T1082",
            "T1552"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Protect the rosmaster parameter server",
            "steps": [
                "Never store credentials, tokens or sensitive paths in the parameter server.",
                "Move secrets to an external secrets manager (Vault or protected environment variables).",
                "Restrict port 11311 access to the robot segment.",
                "Migrate to ROS 2 + SROS2 with per-node parameter access controls."
            ],
            "references": [
                "https://wiki.ros.org/Security",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros1_param_set": {
        "mitre": [
            "T1565.001",
            "T0836"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N",
        "remediation": {
            "title": "Prevent unauthorized parameter writes",
            "steps": [
                "Isolate the network; the parameter server accepts unauthenticated writes.",
                "Make safety parameters (safety_distance, max_vel) read-only or validate them in the consuming node.",
                "Load critical parameters from a signed file at startup and detect runtime changes.",
                "Migrate to ROS 2 + SROS2 with parameter write-access controls."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros1_recon": {
        "mitre": [
            "T1046",
            "T0846"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Restrict ROS 1 graph discovery and configure address advertisement",
            "steps": [
                "Set ROS_IP and ROS_HOSTNAME for each node so it advertises a reachable address instead of 127.0.0.1.",
                "Firewall rosmaster port 11311 to allow only the robot IP range.",
                "Place the robot on a dedicated VLAN/network with no access from general networks or the internet.",
                "If remote access is required, use a VPN tunnel; never expose the rosmaster directly.",
                "For production, migrate to ROS 2 with SROS2; ROS 1 does not authenticate discovery."
            ],
            "references": [
                "https://wiki.ros.org/ROS/EnvironmentVariables",
                "https://wiki.ros.org/Security"
            ]
        }
    },
    "ros1_replay_attack": {
        "mitre": [
            "T1565.002",
            "T0831"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:H",
        "remediation": {
            "title": "Mitigate message replay attacks",
            "steps": [
                "Include timestamps or sequence numbers in control messages and reject stale or repeated messages.",
                "At the actuator, ignore commands unless their timestamp is strictly increasing.",
                "ROS 1 does not authenticate TCPROS transport; for production, migrate to ROS 2 with SROS2."
            ],
            "references": [
                "https://wiki.ros.org/Security",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html"
            ]
        }
    },
    "ros1_rosout_flood": {
        "mitre": [
            "T0804",
            "T0814"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Protect the integrity and availability of the logging channel",
            "steps": [
                "Filter or authenticate the source of /rosout messages before forwarding them to operator monitors.",
                "Correlate logs with an independent source (metrics, watchdogs) that does not rely solely on /rosout.",
                "Limit the log-message rate accepted per node so a flood cannot overwhelm the channel."
            ],
            "references": [
                "https://wiki.ros.org/Security",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros1_service_call": {
        "mitre": [
            "T1106",
            "T0855"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N",
        "remediation": {
            "title": "Protect ROS 1 services from unauthorized calls",
            "steps": [
                "ROS 1 services do not require authentication; isolate the robot network.",
                "Require confirmation or a second factor for critical safety services (e-stop, enable, reset).",
                "Migrate to ROS 2 + SROS2 with per-service access controls."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros1_tf_poison": {
        "mitre": [
            "T1565.002",
            "T0832"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:N/I:H/A:H",
        "remediation": {
            "title": "Protect the ROS 1 transform tree (/tf)",
            "steps": [
                "Isolate the network: /tf does not authenticate publishers, and a false transform can disrupt SLAM or navigation.",
                "Add sanity checks to consumers (impossible jumps, duplicate frames, timestamps).",
                "Centralize static TF publishing in trusted nodes and monitor for unexpected publishers.",
                "Migrate to ROS 2 + SROS2 with write access controls for /tf and /tf_static."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros1_topic_listen": {
        "mitre": [
            "T1040",
            "T0842"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Prevent unauthorized subscriptions to ROS 1 topics",
            "steps": [
                "TCPROS does not authenticate subscribers; place the robot on a dedicated network.",
                "Firewall the publishers’ port range.",
                "Migrate to ROS 2 + SROS2 and enable read access control for sensitive topics."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://wiki.ros.org/Security"
            ]
        }
    },
    "ros1_traffic_capture": {
        "mitre": [
            "T1040",
            "T0842"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Encrypt ROS 1 traffic and harden the network segment",
            "steps": [
                "TCPROS/UDPROS traffic is sent in clear text. Segment the robot network and disable unauthorized port mirroring.",
                "Secure the robot-segment switches physically and through their configuration.",
                "Migrate to ROS 2 + SROS2 (rtps_protection_kind=ENCRYPT) so packet captures cannot reveal content."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://wiki.ros.org/Security"
            ]
        }
    },
    "ros1_xml_ssrf": {
        "mitre": [
            "T1190",
            "T0866"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Isolate the rosmaster and its XML-RPC callbacks",
            "steps": [
                "Migrate to ROS 2 + SROS2, which has no central master that can be coerced, or isolate the rosmaster from sensitive internal services.",
                "Apply outbound firewall rules to the master host. It should reach legitimate node APIs, not cloud metadata or internal dashboards.",
                "Do not expose the rosmaster (:11311) to untrusted networks; restrict who can register nodes.",
                "Monitor publisher/subscriber registrations whose slave APIs point to unexpected internal addresses."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros1_xmlrpc_probe": {
        "mitre": [
            "T1046",
            "T0846"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Restrict access to ROS 1 node XML-RPC APIs",
            "steps": [
                "Firewall node ephemeral port ranges to the robot segment.",
                "Configure ROS_IP/ROS_HOSTNAME to avoid exposing management interfaces.",
                "Isolate the robot network; node XML-RPC APIs have no authentication.",
                "Migrate to ROS 2; DDS discovery with SROS2 prevents unauthenticated endpoint enumeration."
            ],
            "references": [
                "https://wiki.ros.org/Security",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html"
            ]
        }
    },
    "ros2_action_enum": {
        "mitre": [
            "T1046",
            "T0846"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Protect action servers from enumeration",
            "steps": [
                "Enable SROS2 access controls for the services and topics that make up each action.",
                "Segment the robot network and use a non-default domain ID."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_action_hijack": {
        "mitre": [
            "T1565.002",
            "T0831"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:H",
        "remediation": {
            "title": "Protect navigation and manipulation action servers",
            "steps": [
                "Enable SROS2 access controls for the action services and topics (e.g. /navigate_to_pose).",
                "Validate goals on the server (map boundaries, range and maximum rate).",
                "Log which clients send and cancel goals; alert on unexpected cancellations."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_bag_steal": {
        "mitre": [
            "T1005",
            "T0811"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Restrict access to data before it can be recorded",
            "steps": [
                "Enable SROS2 read-access controls so only authorized participants receive topics.",
                "Encrypt sensitive telemetry (data_protection_kind=ENCRYPT).",
                "Segment the robot network."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_rtps_fuzz": {
        "mitre": [
            "T1499",
            "T0814"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Harden the DDS parser against malformed RTPS traffic",
            "steps": [
                "Keep the DDS stack updated. The CVE-2021-3844x group (CISA ICSA-21-315-02) and rmw_fastrtps #828 are fixed in recent Fast DDS, Cyclone DDS and Connext releases.",
                "Enable SROS2 enforcement and set allow_unauthenticated_participants=false so unauthenticated participants cannot inject RTPS into the domain.",
                "Segment the robot network and restrict DDS traffic (ports 7400+) to the trusted segment.",
                "Add watchdog/respawn mechanisms to critical nodes so they can recover from middleware crashes."
            ],
            "references": [
                "https://www.cisa.gov/news-events/ics-advisories/icsa-21-315-02",
                "https://github.com/ros2/rmw_fastrtps/issues/828"
            ]
        }
    },
    "ros2_dark_domain": {
        "mitre": [
            "T1046",
            "T1205"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Close undocumented DDS domains and set the expected domain_id",
            "steps": [
                "Inventory and document the authorized domain_id for each robot segment; periodically audit all 233 possible IDs.",
                "Apply domain-based firewall rules to block DDS ports (7400 + 250*domain_id) for unauthorized domains.",
                "Enable SROS2 with discovery_protection_kind=ENCRYPT so hidden domain IDs cannot be read or used."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Concepts/Intermediate/About-Domain-ID.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html"
            ]
        }
    },
    "ros2_dds_probe": {
        "mitre": [
            "T1046",
            "T1592"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Hide the DDS implementation and version",
            "steps": [
                "Keep DDS implementations (Fast DDS, Cyclone DDS, Connext) updated; version information can reveal exploitable CVEs.",
                "Enable SROS2 metadata protection to reduce information exposed on the wire.",
                "Segment the network so the robot cannot be fingerprinted from outside."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros2_dds_sniffer": {
        "mitre": [
            "T1040",
            "T0842"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Encrypt data carried on the DDS bus",
            "steps": [
                "Enable SROS2 data_protection_kind=ENCRYPT for topics carrying sensitive information.",
                "Set rtps_protection_kind=ENCRYPT to encrypt RTPS metadata as well.",
                "Segment the network to limit the reach of passive sniffers."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_discover": {
        "mitre": [
            "T1046",
            "T0846"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Prevent passive node enumeration through RTPS sniffing",
            "steps": [
                "Enable SROS2 discovery_protection_kind=ENCRYPT to encrypt SPDP/SEDP announcements.",
                "Segment the network and disable unauthorized port mirroring.",
                "Use a non-default ROS_DOMAIN_ID and, where appropriate, ROS_LOCALHOST_ONLY=1."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Concepts/Intermediate/About-Domain-ID.html"
            ]
        }
    },
    "ros2_discovery_storm": {
        "mitre": [
            "T1499.001",
            "T0814"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Mitigate denial of service in ROS 2/DDS",
            "steps": [
                "Set bounded QoS profiles (resource_limits, history depth) to limit resource use.",
                "Limit per-process resources with cgroups and apply network-level rate limiting.",
                "Enable SROS2 enforcement so only authenticated participants can join the domain.",
                "Add watchdogs and a safe mode for overload or loss of control."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros2_dos": {
        "mitre": [
            "T1499.001",
            "T0814"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Mitigate denial of service in ROS 2/DDS",
            "steps": [
                "Set bounded QoS profiles (resource_limits, history depth) to limit resource use.",
                "Limit per-process resources with cgroups and apply network-level rate limiting.",
                "Enable SROS2 in enforce mode so only authenticated participants can flood the domain.",
                "Add watchdogs and a safe mode for overload or loss of control."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros2_inject": {
        "mitre": [
            "T1565.002",
            "T0855"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:H",
        "remediation": {
            "title": "Prevent unauthorized publishing to critical topics",
            "steps": [
                "Enable SROS2 enable_write_access_control for /cmd_vel and other command topics.",
                "Grant write access only to the legitimate controller (one certificate per publisher).",
                "Validate command ranges at the actuator and require a signed control heartbeat.",
                "Set rtps_protection_kind=SIGN to detect tampered messages."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_lifecycle_kill": {
        "mitre": [
            "T1489",
            "T0813"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Protect lifecycle transitions for managed nodes",
            "steps": [
                "Enable SROS2 access controls for /<node>/change_state services.",
                "Allow lifecycle transitions only from an authorized orchestrator.",
                "Monitor critical nodes and automatically reactivate them after an unexpected shutdown."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_node_spoof": {
        "mitre": [
            "T1557",
            "T0856"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N",
        "remediation": {
            "title": "Prevent node spoofing with DDS identity",
            "steps": [
                "Enable SROS2 so each participant presents a certificate signed by the keystore CA.",
                "With join access control enabled, a node without valid identity cannot join the domain.",
                "Monitor for participants with duplicate names."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_param_dump": {
        "mitre": [
            "T1082",
            "T1552"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Protect ROS 2 node parameters",
            "steps": [
                "Do not store secrets in parameters; use an external secrets manager.",
                "Enable SROS2 access controls for each node’s parameter services.",
                "Mark safety parameters read-only and validate them in the consuming node."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_param_set": {
        "mitre": [
            "T1565.001",
            "T0836"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N",
        "remediation": {
            "title": "Prevent unauthorized parameter writes in ROS 2",
            "steps": [
                "Enable SROS2 write-access controls for parameter services.",
                "Mark safety parameters read-only and validate them in the consuming node.",
                "Alert on critical parameter changes outside a controlled deployment."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_qos_attack": {
        "mitre": [
            "T0814",
            "T1499"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Set explicit QoS and protect DDS transport",
            "steps": [
                "Define explicit, compatible QoS profiles per topic (reliability, durability, deadline) instead of relying on subscriber defaults.",
                "Monitor DDS metrics for messages dropped due to QoS incompatibility.",
                "Enable SROS2 rtps_protection_kind=SIGN to prevent unauthorized publishers from joining the topic."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Concepts/Intermediate/About-Quality-of-Service-Settings.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html"
            ]
        }
    },
    "ros2_qos_probe": {
        "mitre": [
            "T1046"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Harden and pin QoS configuration",
            "steps": [
                "Define explicit QoS profiles per topic (reliability, durability, deadline, liveliness).",
                "Avoid default configurations that make system mapping easier.",
                "Enable SROS2 so QoS inspection requires authentication."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html"
            ]
        }
    },
    "ros2_recon": {
        "mitre": [
            "T1046",
            "T0846"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Reduce the DDS discovery surface",
            "steps": [
                "If all nodes run on the same host, set ROS_LOCALHOST_ONLY=1.",
                "Use a non-obvious ROS_DOMAIN_ID and segment the robot VLAN.",
                "Enable SROS2 with discovery_protection_kind=ENCRYPT so discovery traffic cannot be read.",
                "Filter DDS ports (7400–7500 and the subsequent range for each domain) at the firewall."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Concepts/Intermediate/About-Domain-ID.html"
            ]
        }
    },
    "ros2_rosbridge_probe": {
        "mitre": [
            "T1046",
            "T1133"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H",
        "remediation": {
            "title": "Secure rosbridge (WebSocket)",
            "steps": [
                "Enable rosauth in rosbridge_server (authenticate: true) and require a token from every client.",
                "Serve rosbridge over TLS (wss://) behind an authenticated reverse proxy.",
                "Do not expose port 9090 to untrusted networks; restrict it with a firewall.",
                "Limit the topics and services accessible through rosbridge to those strictly required."
            ],
            "references": [
                "https://github.com/RobotWebTools/rosbridge_suite",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros2_secure_probe": {
        "mitre": [
            "T1590",
            "T1592.002"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Enable SROS2 / DDS-Security in enforce mode",
            "steps": [
                "ros2 security create_keystore /keystore",
                "ros2 security create_enclave /keystore /<namespace>/<node>  (one per node)",
                "export ROS_SECURITY_ENABLE=true && export ROS_SECURITY_STRATEGY=Enforce",
                "Generate a governance file that sets allow_unauthenticated_participants to false and encrypts sensitive topics.",
                "Deploy the keystore securely and rotate certificates regularly."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_service_call": {
        "mitre": [
            "T1106",
            "T0855"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N",
        "remediation": {
            "title": "Protect ROS 2 services from unauthorized calls",
            "steps": [
                "Enable SROS2 access control for each service.",
                "Require additional confirmation or authorization for critical services (e-stop, enable, change_state).",
                "Log and audit calls to safety-critical services."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_sros2_bypass": {
        "mitre": [
            "T1190",
            "T0886"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H",
        "remediation": {
            "title": "Block unauthenticated participants from the DDS domain",
            "steps": [
                "In the governance file, set allow_unauthenticated_participants=false and enable_join_access_control=true.",
                "Set ROS_SECURITY_STRATEGY=Enforce (not Permissive) to reject participants without a certificate.",
                "Enable discovery, liveliness, and rtps_protection (ENCRYPT/SIGN), plus data_protection for sensitive topics.",
                "Verify over the wire from a host without credentials that it cannot join the domain."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_tf_poison": {
        "mitre": [
            "T1565.002",
            "T0832"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:N/I:H/A:H",
        "remediation": {
            "title": "Protect the transform tree (/tf) in ROS 2",
            "steps": [
                "Enable SROS2 with enable_write_access_control for /tf and /tf_static.",
                "Allow only legitimate odometry and localization nodes to publish TF (use one certificate per publisher).",
                "Add sanity checks in consumers (impossible jumps and duplicate frames)."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_tf_tree": {
        "mitre": [
            "T1082"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N",
        "remediation": {
            "title": "Protect the transform tree in ROS 2",
            "steps": [
                "Enable SROS2 with enable_read_access_control for /tf and /tf_static.",
                "Restrict subscriptions to robot kinematics with participant-level permissions."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros2_topic_listen": {
        "mitre": [
            "T1040",
            "T0842"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Prevent unauthorized subscriptions to ROS 2 topics",
            "steps": [
                "Enable SROS2 with enable_read_access_control for sensitive topics.",
                "Grant read permissions only to participants that need them.",
                "Encrypt data (data_protection_kind=ENCRYPT) so unauthorized participants cannot read it."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros_camera_spoof": {
        "mitre": [
            "T1565.002",
            "T0832"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:H",
        "remediation": {
            "title": "Protect the integrity of camera and perception topics",
            "steps": [
                "Enable SROS2 write access control for sensor topics (only the camera driver should publish).",
                "Validate frame provenance (the expected publisher) and reject unauthorized publishers.",
                "Encrypt transport (rtps_protection_kind=ENCRYPT) to prevent injection and man-in-the-middle attacks on the LAN.",
                "Add anomaly detection to the perception pipeline (black frames, persistent noise, and cadence changes)."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros_clock_attack": {
        "mitre": [
            "T1565.002",
            "T0831"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:N/I:H/A:H",
        "remediation": {
            "title": "Protect the system time source",
            "steps": [
                "Disable use_sim_time in production deployments; it is intended for simulation.",
                "If /clock is required, enable SROS2 write access control so only a trusted source can publish.",
                "Use a robust time source (authenticated NTP/PTP) and monitor for clock jumps.",
                "Add watchdogs to detect timers that stop or run unusually fast."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros_config_audit": {
        "mitre": [
            "T1082",
            "T1552"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Harden the ROS environment configuration",
            "steps": [
                "Enable SROS2/DDS-Security (authentication and access control) or segment the robot network; do not leave the ROS master or domain accessible without credentials.",
                "Assign a dedicated ROS_DOMAIN_ID and set ROS_LOCALHOST_ONLY=1 if cross-host traffic is not required.",
                "Disable use_sim_time in production deployments; it is intended for simulation.",
                "Keep credentials, tokens, and IP addresses out of parameters; use secrets managed outside the parameter server."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://csrc.nist.gov/pubs/ir/8458/final"
            ]
        }
    },
    "ros_estop_inject": {
        "mitre": [
            "T0813",
            "T1499"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
        "remediation": {
            "title": "Restrict emergency-stop activation",
            "steps": [
                "Require authentication (SROS2) for e-stop topics and services; only certified safety nodes should be able to activate them.",
                "Use the hardware e-stop as the source of truth; software e-stop should be redundant, never the only mechanism.",
                "Audit and log every e-stop activation, including its source (the participant that triggered it).",
                "Isolate the safety network from the rest of ROS traffic."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros_log_exfil": {
        "mitre": [
            "T1005",
            "T0811"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N",
        "remediation": {
            "title": "Prevent information leaks through /rosout",
            "steps": [
                "Ensure that no node logs credentials, tokens, or sensitive paths to /rosout.",
                "Filter and scrub logs before publishing them.",
                "Enable SROS2 read access control for /rosout so it cannot be read without authentication."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros_nav_attack": {
        "mitre": [
            "T1565.002",
            "T0831"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:H",
        "remediation": {
            "title": "Protect the navigation stack (Nav2/move_base)",
            "steps": [
                "Enable SROS2 access control for the navigation action (/navigate_to_pose) and /cmd_vel.",
                "Validate goals and velocities in the controller (map boundaries, geofencing, and maximum rates).",
                "Require the legitimate (certified) planner to be the only sender of goals; log and audit submissions.",
                "Implement a safety node that stops the robot when goals or commands fall outside the expected profile."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    },
    "ros_replay_attack": {
        "mitre": [
            "T1565.002",
            "T0831"
        ],
        "cvss": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:H",
        "remediation": {
            "title": "Mitigate message replay attacks",
            "steps": [
                "Enable SROS2 with rtps_protection_kind=SIGN to authenticate the source of each message.",
                "Include timestamps or sequence numbers in control messages and reject stale or repeated messages.",
                "At the actuator, ignore commands unless their timestamp is strictly increasing."
            ],
            "references": [
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Introducing-ros2-security.html",
                "https://docs.ros.org/en/humble/Tutorials/Advanced/Security/Access-Controls.html"
            ]
        }
    }
}


def mitre_of(module_name: str) -> List[str]:
    m = MODULE_META.get(module_name)
    return list(m["mitre"]) if m else []


def cvss_vector_of(module_name: str) -> Optional[str]:
    m = MODULE_META.get(module_name)
    return m["cvss"] if m else None


def remediation_of(module_name: str) -> Optional[dict]:
    m = MODULE_META.get(module_name)
    return m["remediation"] if m else None

