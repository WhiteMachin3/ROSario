<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: no-preference)" srcset="docs/media/banner-motion.svg">
    <img src="docs/media/banner.svg" alt="ROSario · Robotics security for ROS 1 and ROS 2" width="100%">
  </picture>
</p>

<p align="center">
  <a href="LICENSE.md"><img alt="Academic and non-commercial use" src="https://img.shields.io/badge/license-academic%20%26%20noncommercial-155e75?style=flat-square"></a>
  <img alt="ROS 1 Noetic" src="https://img.shields.io/badge/ROS_1-Noetic-0e7490?style=flat-square">
  <img alt="ROS 2 Humble" src="https://img.shields.io/badge/ROS_2-Humble-0e7490?style=flat-square">
  <img alt="English / Español" src="https://img.shields.io/badge/docs-EN%20%2F%20ES-263449?style=flat-square">
</p>

<p align="center">
  <strong>English</strong> · <a href="README.es.md">Español</a>　 /　 <a href="#gallery">Gallery</a> · <a href="docs/index.md">FAQ</a> · <a href="#capabilities">Capabilities</a> · <a href="#docker-compose">Docker Compose</a> · <a href="#architecture">Architecture</a> · <a href="docs/modules.md">Full catalog</a> · <a href="docs/reference.md">Technical reference</a> · <a href="SECURITY.md">Safety</a>
</p>

**ROSario** is a web application for reviewing the security of ROS 1 and ROS 2 systems. A campaign keeps the robot graph, recorded evidence and review decisions together, so you can trace a finding back to the robot and explain what needs to change.

> [!WARNING]
> Use ROSario only with explicit authorization. Some operations can interrupt services or move a physical robot. Follow the [physical safety guidance](SECURITY.md#physical-risk-levels) and change the initial operator password before allowing network access.

## Gallery

*The interface recordings use the React app with synthetic records and a simulated API. The LiDAR readings are generated for the demo. No robot is connected.*

![Campaign dashboard showing scores, worker health, resource usage, recurring findings and severity distribution.](docs/media/overview.gif)

<details>
<summary>Robot graph</summary>

![Selecting the lidar topic in the ROS graph, opening its details and switching to the namespace list.](docs/media/map.gif)

</details>

<details>
<summary>Sensor view</summary>

![A moving synthetic LiDAR outline switches to raw range values and back to the visual display.](docs/media/sensor.gif)

</details>

<details>
<summary>Report preview</summary>

![Searching for sensor data, expanding three affected hosts, opening a report, selecting address masking and reviewing evidence.](docs/media/evidence.gif)

</details>

<details>
<summary>Review board</summary>

![A reviewer moves an unsigned configuration finding from New to Verified, filters by High and returns to all findings.](docs/media/review.gif)

</details>

<details>
<summary>Language and safety settings</summary>

![Switching the interface to Spanish and reading the four physical risk levels and privacy guidance.](docs/media/guide.gif)

</details>

## Capabilities

**52 built-in modules** across ROS 1 and ROS 2 · **4 built-in playbooks** · **4 report formats** · **English and Spanish**

[Campaigns](#campaigns) · [Graph](#robot-graph) · [Sensors](#sensor-data) · [Modules](#module-catalog) · [Evidence](#findings-and-reports) · [Safety](#operator-controls)

### Campaigns

The dashboard answers two questions at a glance. Which robots need attention, and are the services collecting evidence healthy? The example below follows a three-robot campaign from its lowest score to the findings that recur across the lab.

| Workspace | What it covers |
| --- | --- |
| **Campaigns** | Create, name, switch, close and delete sessions. Keep a description, scope, targets, assessment history and reports together. Optional Slack, Discord or generic webhooks announce completed assessments. |
| **Discovery** | Review individual hosts or network ranges, select a network interface and scan profile, and revisit earlier scans. A lower-impact profile is available for physical systems. |
| **Inventory** | Switch between the target list and network topology. A robot profile brings together ROS version, domain or master, open ports, services, platform details, web and TLS information when available, and previous reports. |
| **Monitoring** | Check reachability, last contact and response time. Watch mode repeats checks. The dashboard tracks MITRE ATT&CK coverage, worker availability, network interfaces, CPU, memory, disk usage and running jobs. |

### Robot graph

The Atlas simulation connects seven nodes through five topics. Select a topic to see its message type and endpoints, then switch to the list to read the same graph by namespace.

Search nodes, topics and services. Filter entity types, group namespaces, inspect action clients and servers, highlight connections, hide ROSario nodes or export the canvas as PNG. Refresh the saved view and compare available snapshots to see additions, removals and topic type changes.

### Sensor data

The **Topic inspector** shows the same laser scan as a distance plot and as raw message fields. Pin several topics for comparison, pause the display and check message counts and rates.

- **Spatial data** includes images, laser scans, 3D point clouds, occupancy grids and coordinate transforms.
- **Telemetry** includes odometry, inertial measurements, velocity, battery state, diagnostics and text. Other message types have a generic view.
- **Recordings** support upload, offline analysis and playback of ROS 1 bags (`.bag`) and ROS 2 SQLite recordings (`.db3` and supported `.bag.tar.gz` archives). The jobs view tracks progress and results. Playback publishes data and can affect connected systems.

<details>
<summary><strong>See the robot graph and 3D inspector</strong> · Simulation screenshots</summary>

The graph traces camera data from `/atlas/camera` through `/atlas/perception` to `/atlas/navigation`.

![Atlas graph showing image, point cloud, battery, LiDAR and pose topics.](docs/media/graph.png)

The inspector displays 13,440 simulated points from `/atlas/points`.

<p align="center">
  <img src="docs/media/cloud.png" width="680" alt="A ring of colored points on the 3D grid in the Atlas topic inspector.">
</p>
</details>

### Module catalog

The ROS workers register **18 ROS 1 only modules, 25 ROS 2 only modules and 9 shared modules**. The [full catalog](docs/modules.md) lists all 52 identifiers with their function, phase and physical risk. The separate `custom_example_recon` plugin is a template; with both workers and that plugin available, the API offers 53 entries. The runtime list depends on worker availability.

Coverage extends beyond publishing messages: ROS 1 assessments include XML-RPC, the parameter server, TCPROS, credentials in transit, node registration and master availability. ROS 2 adds DDS discovery and domains, QoS profiles, SROS2 policies, actions, lifecycle nodes, TF trees and RTPS robustness. Shared modules examine configuration, non-ROS traffic, rosbridge, navigation, clock, camera, emergency stop interfaces and logs.

**What a run establishes.** Reports distinguish observations from effects: a visible subscriber, published message or service response does not itself prove a robot state change. Capture modules may produce downloadable PCAP or bag files. Reversible changes require a saved prior state and must be checked after recovery. N0–N3 indicates potential physical risk; a finding's severity describes the issue observed.

The catalog covers observation, active testing and evidence collection. Active tests include message injection, identity spoofing, replay and denial of service. Some can change robot state or interrupt control.

<details>
<summary><strong>Explore coverage by ROS version</strong> · 52 built-in modules</summary>

| Scope | Assessment areas |
| --- | --- |
| **ROS 1 · Discovery and data** | Computation graph, XML-RPC exposure, parameter visibility, topic contents, TCPROS captures, cleartext credential exposure and bag recording. |
| **ROS 1 · Integrity and availability** | Topic integrity, service calls, parameter changes, node identity and shutdown, master control, server-side requests, transform integrity, replay, resource exhaustion and log flooding. |
| **ROS 2 · Discovery and data** | Discovery traffic and domains, graph, parameters, actions, quality of service (QoS), DDS visibility and traffic, SROS2 policies, transform trees, topic contents and bag recording. |
| **ROS 2 · Integrity and availability** | Topic, parameter and service integrity, transforms, action control, lifecycle transitions, replay, QoS compatibility, node identity, service availability, discovery load and malformed RTPS traffic. |
| **Shared** | Robot identification, configuration, passive traffic, rosbridge exposure, time synchronization, navigation, camera data, emergency stop behavior and sensitive log content. |

The risk badge describes potential physical effects. A finding's severity describes the issue that was observed. For example, a passive review can reveal a critical data exposure.

**Identifier inventory** · [Function, phase and risk for each module](docs/modules.md)

- **ROS 1 (18):** `ros1_bag_steal`, `ros1_credential_sniff`, `ros1_dos`, `ros1_inject`, `ros1_master_takeover`, `ros1_node_kill`, `ros1_node_spoof`, `ros1_param_dump`, `ros1_param_set`, `ros1_recon`, `ros1_replay_attack`, `ros1_rosout_flood`, `ros1_service_call`, `ros1_tf_poison`, `ros1_topic_listen`, `ros1_traffic_capture`, `ros1_xml_ssrf`, `ros1_xmlrpc_probe`.
- **ROS 2 (25):** `ros2_action_enum`, `ros2_action_hijack`, `ros2_bag_steal`, `ros2_dark_domain`, `ros2_dds_probe`, `ros2_dds_sniffer`, `ros2_discover`, `ros2_discovery_storm`, `ros2_dos`, `ros2_inject`, `ros2_lifecycle_kill`, `ros2_node_spoof`, `ros2_param_dump`, `ros2_param_set`, `ros2_qos_attack`, `ros2_qos_probe`, `ros2_recon`, `ros2_rtps_fuzz`, `ros2_secure_probe`, `ros2_service_call`, `ros2_sros2_bypass`, `ros2_tf_poison`, `ros2_tf_tree`, `ros2_topic_listen`, `ros_replay_attack`.
- **Shared (9):** `passive_traffic_audit`, `robot_fingerprint`, `ros2_rosbridge_probe`, `ros_camera_spoof`, `ros_clock_attack`, `ros_config_audit`, `ros_estop_inject`, `ros_log_exfil`, `ros_nav_attack`.

</details>

| Assessment tools | Capabilities |
| --- | --- |
| **Audits** | Profiles for mobile robots, manipulators, drones and industrial AGVs or AMRs. Quick and detailed assessments, context-based suggestions, individual job status, live activity, log history, cancellation and before/after graph comparisons. |
| **Playbooks** | Four built-in sequences plus editable custom sequences. Steps can depend on earlier severity levels and use values from the graph. Each step retains its own result, including skipped or failed steps. |
| **Payload library** | Browse built-in examples by message type and manage custom message templates. Worker plugins extend the catalog. |
| **Recovery** | Restore supported changes from captured state for one assessment or across a campaign. Check each outcome. Some actions have no reverse operation. |

### Findings and reports

A finding can appear on several robots. **Findings** groups occurrences by title and severity. Search by title or address, filter by module or severity and expand the matching row to reach the original reports.

Reports can include evidence, confidence, CVSS vectors, MITRE ATT&CK techniques, remediation steps and references. Group reports by target, module or severity. Download logs, PCAP files and bags when available. Individual and campaign reports support **PDF, HTML, Markdown and JSON**.

**Triage** tracks the review decision separately. In this example, a reviewer verifies a location disclosure and filters the board by severity. Cards can also move into remediation, accepted risk, fixed or false positive. Notes preserve the reason for a decision.

### Operator controls

Open the command palette with **Ctrl+K** or **⌘K**. The built-in documentation covers the workflow, methodology, architecture and module reference. The [gallery](#gallery) recording switches to Spanish and opens the safety guide.

| Control | Behavior |
| --- | --- |
| **Physical risk** | N0 covers passive observation, N1 active observation, N2 possible interference and N3 possible movement, damage or service loss. N2 and N3 require explicit confirmation. Unknown modules default to N3. |
| **Access and scope** | Single operator password, signed sessions, TLS at the web proxy and rate limits. A network allowlist restricts assessments when configured. A campaign's scope field is descriptive. |
| **Administration** | Inspect worker and Redis statistics, recent errors and orphaned jobs. Administrators can stop jobs, restart workers, manage stored data and verify the SHA-256 chain of audit records. |
| **Data protection** | Backup and restore utilities, artifact retention limits, hidden webhook URLs and optional address masking in report exports. Review free text separately. |

## Docker Compose

![Terminal animation of the two Docker Compose alternatives from the original README, ROSario alone or with the simulator lab.](docs/media/preview.gif)

You need Docker with Compose and authorized access to the robot network. The worker images use ROS 1 Noetic and ROS 2 Humble. The five-service core stack needs roughly 3 GB of RAM. Before exposing the interface on a LAN, copy `.env.example` to `.env`, set `ADMIN_PASSWORD` and `REDIS_PASSWORD`, and define `ROSARIO_ALLOWED_NETWORKS` when the authorized scope is known. See [configuration and authentication](docs/reference.md#configuration).

From the repository root, choose one of the following options.

**ROSario only**

```sh
docker compose up -d --build
```

**ROSario with the simulator lab**

```sh
docker compose -f docker-compose.yml -f docker-compose.test.yml -f docker-compose.lab.yml up -d --build
```

Open `https://localhost:8443` (or the host IP), sign in with the configured password and change the initial password in **Admin → Security** if it is still `rosario`. Verify the self-signed certificate fingerprint or replace it with a trusted certificate before entering credentials from another machine. A typical path is **Campaign → Discovery → Graph → Audit → Findings → Report**.

See the [technical reference](docs/reference.md) for authentication, ports and storage, and the [data integrity and backup guide](docs/data-integrity.en.md) before restoring data. The repository includes [base simulators](docker-compose.test.yml) and [additional lab services](docker-compose.lab.yml).

## Architecture

[Service map, session flow and data lifecycle](docs/architecture.md)

The animation follows one background task for a ROS 2 campaign. The API sends work through Redis to the corresponding Celery worker. When the result comes back, the backend updates the campaign in SQLite and the browser displays the result.

![A request goes from React to FastAPI through Redis to the ROS 2 worker. The result returns to FastAPI, which writes to SQLite and updates React. ROS 1 has a separate worker.](docs/media/architecture.gif)

[React interface](frontend/src/) · [FastAPI backend](backend/app/) · [ROS workers](workers/) · [Compose configuration](docker-compose.yml)

### Components and data

| Component | Responsibility |
|---|---|
| [React](frontend/src/App.tsx) and [Nginx](frontend/nginx.conf) | Nginx serves the UI and forwards `/api/` and `/ws/` to FastAPI. React checks the session before requesting the active campaign. |
| [FastAPI](backend/app/main.py) | [Routers](backend/app/routers/) handle requests, [schemas](backend/app/schemas/) validate data, and [services](backend/app/services/) apply application rules. |
| [SQLite](backend/app/database.py) | The backend stores campaigns and results in `/data/rosario.db` on the `app_data` volume. [Startup coordination](backend/app/startup.py) ensures that only one process initializes and migrates the database. |
| [Redis](backend/app/config.py) and Celery | Logical database 0 holds the Celery queue and task results. Database 1 holds logs, activity and live streams. Both share the memory of one instance. Compose disables Redis snapshots. |

### Reading service health

In [Docker Compose](docker-compose.yml), `/nginx-health` checks Nginx and `/health` indicates whether the API responds. Compose checks backend health through `/health/deep`, which also checks SQLite, Redis and both workers. If either worker is missing, this endpoint returns HTTP 503 even when login works. See the [data integrity guide](docs/data-integrity.en.md) for backup and restore details.

<details>
<summary>Preview the bilingual documentation locally</summary>

The FAQ, architecture and recovery guides are also available as a standalone site. From the repository root, use a separate Python environment. The build output stays under `qa/prepublicacion/site/`.

```sh
python3 -m pip install mkdocs==1.6.1 mkdocs-material==9.8.3
python3 -m mkdocs serve
```

</details>

## Before sharing a report

The interface and report headings are available in English and Spanish. Evidence, operator notes and earlier records keep their original wording. Even with address masking enabled, review free text, screenshots and attachments for identifying details.

- [Privacy guide](PRIVACY.md) covers browser storage, server records, exports and webhooks.
- [Security policy](SECURITY.md) explains physical risk levels and how to report a vulnerability privately.

## License

ROSario uses the [Academic and Non-Commercial Use License](LICENSE.md). Commercial use requires prior written permission from the copyright holders. Keep the license and notices with redistributed copies.
