# ROSario · Module catalog

[Back to README](../README.md) · [Technical reference](reference.md) · [Español](modules.es.md)

## How to read this catalog

These are the **52 built-in identifiers** registered by the two Celery workers: 18 ROS 1 only, 25 ROS 2 only and 9 shared. The separate `custom_example_recon` plugin is a template; with both workers and the template available, the API returns 53 entries. The visible list depends on worker availability and is cached briefly.

Phase (`recon`, `exploit`, `post`) describes the operation. **N0–N3 denotes potential physical risk, not finding severity.** N2 and N3 require explicit confirmation through the UI and API; unknown identifiers default to N3. Results depend on the robot, connectivity, installed message types and DDS configuration. A publish attempt, response or visible subscriber alone does not prove a physical effect.

Required and optional parameters and default duration come from each live worker manifest; inspect them in the interface or with an operator session at `GET /api/v1/audits/modules`. The network modules `ros2_rosbridge_probe` and `passive_traffic_audit` can assess a host without detected ROS. Other shared modules need a known ROS version.

## ROS 1

| Identifier | Phase | Physical risk | Function |
| --- | --- | --- | --- |
| `ros1_bag_steal` | `post` | N1 | **ROS 1 topic rosbag collection**. Records a ROS 1 topic to a downloadable .bag for duration_seconds. Creates a downloadable recording of messages received during the configured window. |
| `ros1_credential_sniff` | `recon` | N0 | **Scapy TCPROS credential sniffer (no master contact)**. Inspects TCP traffic visible to the capture interface for possible secrets and TCPROS markers without querying the master. |
| `ros1_dos` | `post` | N3 | **Structured ROS 1 denial of service**. Overloads the rosmaster with XML-RPC requests or floods a topic with large messages. |
| `ros1_inject` | `exploit` | N3 | **Message injection**. Publishes message types available in the ROS 1 worker and detects connected subscribers. It does not confirm delivery or robot movement. |
| `ros1_master_takeover` | `exploit` | N3 | **Rosmaster takeover**. Registers a malicious slave API with the rosmaster and receives publisher/subscriber callbacks, and observes master callbacks; the result does not prove that traffic was intercepted. |
| `ros1_node_kill` | `exploit` | N3 | **Node shutdown (XML-RPC)**. Calls the XML-RPC node API `shutdown()` method. Without a target node, it may attempt to stop several non-core nodes. |
| `ros1_node_spoof` | `post` | N2 | **Register a ROS 1 node name**. Registers a chosen name with the master and listens to a topic. It does not verify whether an existing node was displaced. |
| `ros1_param_dump` | `recon` | N1 | **Parameter dump**. Reads all ROS 1 parameter server values and detects credentials, hard-coded IP addresses and sensitive paths. |
| `ros1_param_set` | `exploit` | N3 | **Parameter write**. Writes a value to the unauthenticated ROS 1 parameter server (rosmaster). The change persists and affects nodes that read the parameter again. |
| `ros1_recon` | `recon` | N1 | **ROS graph discovery**. Connects to the rosmaster over XML-RPC to map nodes, topics, services and parameters. Detects nodes with unreachable addresses. |
| `ros1_replay_attack` | `exploit` | N3 | **Message replay**. Records a ROS 1 topic and replays it at an accelerated rate. ROS 1 counterpart to ros_replay_attack; high risk on /cmd_vel or mission topics. |
| `ros1_rosout_flood` | `post` | N2 | **Flood /rosout**. Floods /rosout with false FATAL messages at high frequency (~1000 Hz), hiding the robot's real log messages. This may make real messages harder to review; continued robot operation and missed alerts are not established. |
| `ros1_service_call` | `exploit` | N3 | **Service call**. Calls robot services through rospy to change operational state. |
| `ros1_tf_poison` | `exploit` | N3 | **TF poisoning**. Publishes false ROS 1 transforms on /tf with a configurable offset, which may affect localization if a node consumes them. Offsets can also be edited in the 3D Inspect view. |
| `ros1_topic_listen` | `recon` | N1 | **Passive topic listener**. Subscribes to any ROS 1 topic without authentication. Detects credentials, tokens and sensitive data sent in clear text. |
| `ros1_traffic_capture` | `recon` | N1 | **Direct TCPROS capture (without rostopic)**. Implements TCPROS with standard Python sockets and captures messages from any publisher without installing ROS. |
| `ros1_xml_ssrf` | `exploit` | N2 | **SSRF through rosmaster**. Coerces the rosmaster into sending outbound XML-RPC requests to an arbitrary URI by registering a fake slave API. Can reach internal services such as cloud metadata, databases and management panels. |
| `ros1_xmlrpc_probe` | `recon` | N1 | **Rosmaster XML-RPC probe**. Fingerprints the rosmaster with getPid, getUri, getSystemState, getTopicTypes and lookupService for five services, then obtains direct TCPROS URIs that bypass the master. Detects misconfigured hostnames. |

## ROS 2

| Identifier | Phase | Physical risk | Function |
| --- | --- | --- | --- |
| `ros2_action_enum` | `recon` | N1 | **Action server enumeration**. Lists active action servers and identifies navigation (Nav2), manipulation (MoveIt 2) and mission controllers. |
| `ros2_action_hijack` | `exploit` | N3 | **Action server interruption**. Sends an action goal and cancels it while active. Can affect Nav2 navigation and MoveIt 2 manipulation. |
| `ros2_bag_steal` | `post` | N1 | **ROS 2 topic rosbag collection**. Records a ROS 2 topic to rosbag2 (.db3 plus metadata) for duration_seconds and packages it as a downloadable .bag.tar.gz. Collects telemetry without changing robot state. |
| `ros2_dark_domain` | `recon` | N1 | **Hidden DDS domain enumeration**. Probes all 233 valid DDS domain IDs (0–232) for nodes that publish outside the configured domain and avoid standard discovery. The operator's ros2 node/topic list sees only the active domain, so a node on another domain can remain invisible on the same LAN. |
| `ros2_dds_probe` | `recon` | N0 | **DDS vendor identification**. Passively identifies DDS middleware (Fast DDS, Cyclone DDS, Connext, and others) from RTPS headers and builds a risk profile from known vendor CVEs. |
| `ros2_dds_sniffer` | `recon` | N0 | **Stealth RTPS sniffer with CDR decoder**. Passively parses RTPS, decodes SEDP to map topics to types and decodes known payloads such as std_msgs/String and geometry_msgs/Twist without joining the DDS domain. May observe traffic visible to the capture interface without joining the DDS domain. |
| `ros2_discover` | `recon` | N0 | **Passive RTPS discovery**. Passively captures RTPS packets and detects ROS 2 nodes even when multicast is blocked by IGMP snooping. Infers ROS_DOMAIN_ID automatically. |
| `ros2_discovery_storm` | `post` | N3 | **DDS discovery storm**. Keeps up to 50 DDS participants alive during the run, expanding the discovery graph each legitimate node must maintain and match. This differs from ros2_dos participant churn. |
| `ros2_dos` | `post` | N3 | **Structured DDS denial of service**. Overloads DDS discovery by creating and destroying participants at high volume. |
| `ros2_inject` | `exploit` | N3 | **Message injection**. Publishes message types available in the ROS 2 worker and detects connected subscribers. It does not confirm delivery or robot movement. Use particular care with /cmd_vel and navigation topics. |
| `ros2_lifecycle_kill` | `exploit` | N3 | **Lifecycle node shutdown**. Sends deactivate or shutdown transitions to managed ROS 2 nodes such as map_server, amcl and bt_navigator. |
| `ros2_node_spoof` | `post` | N2 | **Listen from a new ROS 2 node**. Creates a node with a chosen name and listens to a topic when its message type is known. It does not replace another node or publish commands. |
| `ros2_param_dump` | `recon` | N1 | **Parameter dump**. Attempts to read parameters from visible ROS 2 nodes and detects credentials, hard-coded IP addresses and private URLs. |
| `ros2_param_set` | `exploit` | N3 | **Parameter write**. Writes a parameter to a ROS 2 node through set_parameters without authentication when SROS2 is absent. The service response indicates whether the change was accepted; later effects depend on the node. |
| `ros2_qos_attack` | `exploit` | N3 | **QoS incompatibility test**. Publishes with `BEST_EFFORT` QoS and compares observed subscriber compatibility. It does not prove loss of legitimate messages or remote denial of service. |
| `ros2_qos_probe` | `recon` | N1 | **QoS compatibility probe**. Detects QoS incompatibilities between publishers and subscribers that can silently drop messages. Diagnostic only. |
| `ros2_recon` | `recon` | N1 | **ROS graph discovery**. Lists nodes, topics, services and parameters in the ROS 2 domain using rclpy. |
| `ros2_rtps_fuzz` | `exploit` | N3 | **Malformed RTPS fuzzing (N3, lab only)**. N3: sends deliberately malformed RTPS submessages (overflowing lengths, PID or CDR data, including CVE-2021-3844x and rmw_fastrtps #828 classes) to domain discovery. A vulnerable DDS parser could crash or execute code. The module confirms only transmission, not a crash. Authorized lab environments only. |
| `ros2_secure_probe` | `recon` | N1 | **DDS security signals**. Lists nodes and publishes to a test topic from the worker. It does not determine the remote target's configuration. |
| `ros2_service_call` | `exploit` | N3 | **Service call**. Calls robot services that can change operational state, such as emergency stop or costmap clearing. |
| `ros2_sros2_bypass` | `exploit` | N1 | **Unauthenticated SROS2 access probe**. Joins the domain without credentials and attempts to discover and receive traffic. Results describe the domain, not the selected IP; visible nodes may be on other hosts with the same ROS_DOMAIN_ID. |
| `ros2_tf_poison` | `exploit` | N3 | **TF poisoning**. Publishes false TF transforms (map→odom with a configurable offset) and detects connected readers. It does not verify effects on SLAM or navigation. Offsets can also be edited in the 3D Inspect view. |
| `ros2_tf_tree` | `recon` | N1 | **TF tree map**. Subscribes to /tf and /tf_static, reconstructs the frame tree, and identifies roots and depth. Recognizes common Nav2/SLAM frames (map, odom, base_link) without instrumenting the robot. |
| `ros2_topic_listen` | `recon` | N1 | **Passive topic listener**. Subscribes to any ROS 2 topic without DDS authentication. Detects credentials, tokens and sensitive data. |
| `ros_replay_attack` | `exploit` | N3 | **Message replay**. Records a topic and replays its messages at an accelerated rate. Reports visible subscribers but does not confirm delivery or effect on the robot. |

## ROS 1 / ROS 2

| Identifier | Phase | Physical risk | Function |
| --- | --- | --- | --- |
| `passive_traffic_audit` | `recon` | N0 | **Passive traffic audit**. Uses Scapy to observe target TCP/UDP traffic during a time window and map non-ROS services (MQTT, gRPC, HTTP, Modbus, mDNS, and others). Reveals connected services beyond ROS, such as cloud backends, IoT brokers and remote management. |
| `robot_fingerprint` | `recon` | N1 | **Robot fingerprinting**. Identifies robot makes and models (TurtleBot 3, UR5e, Spot, Husky and others) from topic and node patterns. |
| `ros2_rosbridge_probe` | `recon` | N1 | **rosbridge detection (WebSocket)**. Performs a manual RFC 6455 WebSocket handshake on ports 9090/9091. If rosbridge responds, lists /rosapi/topics and /rosapi/services and checks for /rosauth. Supports ROS 1 and ROS 2. |
| `ros_camera_spoof` | `exploit` | N3 | **Camera frame injection**. Publishes frames to a camera topic and detects connected subscribers. It does not confirm that the robot processes them. Supports ROS 1 and ROS 2. |
| `ros_clock_attack` | `exploit` | N3 | **Clock manipulation (/clock)**. Publishes manipulated time on /clock (freeze, accelerate or zero). Only nodes with use_sim_time=true depend on that clock; the module does not verify the effect on each node. Supports ROS 1 and ROS 2. |
| `ros_config_audit` | `recon` | N1 | **Configuration audit**. Checks the ROS environment for insecure settings without running attacks: unauthenticated rosmaster/domain access, inactive SROS2, default ROS_DOMAIN_ID, use_sim_time in production and secrets in parameters. |
| `ros_estop_inject` | `exploit` | N3 | **Emergency stop message injection**. Discovers e-stop, halt or safety interfaces and attempts to send a message. Reports subscribers or responses but does not verify that the robot stops. |
| `ros_log_exfil` | `post` | N1 | **ROS log collection (/rosout)**. Passively subscribes to unauthenticated /rosout, organizes logs by node and level, and detects credentials, tokens and sensitive paths in log text. Supports ROS 1 and ROS 2. |
| `ros_nav_attack` | `exploit` | N3 | **Navigation disruption (Nav2/move_base)**. Sends navigation goals (goal_flood, unsafe_goal or cancel_goal) to Nav2 or move_base. Reports acceptance or cancellation but does not verify movement or mission completion. |

## Interpreting results

Capture modules may create downloadable PCAP or bag artifacts if the job completes. Modules that change parameters or registrations may leave changes; recovery is offered only where a module saved compatible prior state. Verify each result and the robot state before concluding a test had an effect. The [security policy](../SECURITY.md) explains risk levels and operating precautions.
