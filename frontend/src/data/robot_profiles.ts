/**
 * Robot profiles group common modules and parameters for each hardware family.
 * `modules` is ordered by preference: selecting a profile preselects the first
 * module compatible with the target ROS version. Remaining modules are marked
 * as suggested. `defaultParams` applies only to the preselected module.
 */
export interface RobotProfile {
  id: string;
  label: string;
  description: string;
  modules: string[];
  defaultParams?: Partial<{
    topic: string;
    message_type: string;
    service_name: string;
    attack_mode: string;
  }>;
}

export const ROBOT_PROFILES: RobotProfile[] = [
  {
    id: "mobile",
    label: "Mobile robot (TurtleBot, Clearpath, AMR)",
    description: "Differential or holonomic navigation with Nav2 or move_base: cmd_vel, odometry and range sensors.",
    modules: ["ros2_recon", "ros1_recon", "ros2_param_dump", "ros1_param_dump", "ros2_inject", "ros1_inject", "ros_nav_attack"],
    defaultParams: { topic: "/cmd_vel", message_type: "geometry_msgs/Twist" },
  },
  {
    id: "manipulator",
    label: "Robot arm (UR, KUKA, Fanuc)",
    description: "Manipulator with a trajectory controller and enable/stop services.",
    modules: ["ros2_recon", "ros1_recon", "ros2_param_dump", "ros1_param_dump", "ros1_service_call", "ros2_service_call"],
    defaultParams: { service_name: "/robot_enable" },
  },
  {
    id: "drone",
    label: "Drone (PX4/ArduPilot through a ROS bridge)",
    description: "Aerial vehicle with critical dependencies on the clock (/clock) and navigation.",
    modules: ["ros2_recon", "ros1_recon", "ros2_param_dump", "ros_clock_attack", "ros_nav_attack"],
    defaultParams: { attack_mode: "freeze" },
  },
  {
    id: "agv",
    label: "Industrial AGV / AMR (MiR, Otto)",
    description: "Automated guided vehicle with an exposed e-stop and common non-ROS traffic (fleet management over MQTT/HTTP).",
    modules: ["ros2_recon", "ros1_recon", "passive_traffic_audit", "ros_estop_inject", "ros_nav_attack"],
  },
];
