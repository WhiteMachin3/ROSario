FROM ros:humble-ros-base@sha256:c9216ad36f6d7c69994cb192df28f6d325766dc2e0851f0c2809f438d7e5c221

SHELL ["/bin/bash", "-c"]

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3-pip \
        ros-humble-tf2-ros \
        ros-humble-tf2-geometry-msgs \
        ros-humble-std-srvs \
        ros-humble-example-interfaces \
        ros-humble-sensor-msgs \
        ros-humble-nav-msgs \
        ros-humble-diagnostic-msgs \
        ros-humble-action-tutorials-interfaces \
        ros-humble-nav2-msgs \
        ros-humble-rosbag2-py \
        ros-humble-rosbag2-storage-default-plugins \
        ros-humble-ackermann-msgs \
        ros-humble-control-msgs \
        ros-humble-mavros-msgs \
        nmap \
        tcpdump \
        iputils-ping \
        net-tools \
        iproute2 \
        curl \
        tini \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*

RUN echo "source /opt/ros/humble/setup.bash" >> /root/.bashrc

# Pip cache: copy requirements first (change infrequently), then source code.
COPY ros2/requirements.txt ros2/constraints.txt /tmp/
RUN pip3 install --no-deps -r /tmp/constraints.txt \
    && pip3 install --no-deps -r /tmp/requirements.txt -c /tmp/constraints.txt \
    && pip3 check \
    && rm /tmp/requirements.txt /tmp/constraints.txt

# Shared package (rosario_contracts) — kept separate so module changes
# do not invalidate this layer.
COPY shared/ /opt/rosario_shared/
RUN pip3 install /opt/rosario_shared/

COPY ros2/ /app
WORKDIR /app
RUN pip3 install -e . && pip3 check

# Healthcheck: only this worker's pong proves it is connected and alive.
# source setup.bash is required: celery_worker.py imports rclpy which needs the ROS Python path.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD bash -c "source /opt/ros/humble/setup.bash && celery -A celery_worker inspect ping --timeout=5 --destination=worker-ros2@$(hostname) 2>/dev/null | grep -q pong" || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
# CELERY_CONCURRENCY and CELERY_LOGLEVEL configurable through env (docker-compose).
# Conservative defaults; increase if the host has free CPUs and attacks are
# short (recon). Decrease if memory is constrained.
# --max-tasks-per-child=1: rclpy.init() after rclpy.shutdown() can leave residual
# state between tasks (especially ros2_dos, which cycles participants). Recycling
# after each task ensures a clean DDS stack.
ENV CELERY_CONCURRENCY=4 \
    CELERY_LOGLEVEL=info
CMD ["bash", "-lc", "source /opt/ros/humble/setup.bash && exec celery -A celery_worker worker --queues=ros2,default --loglevel=${CELERY_LOGLEVEL} --concurrency=${CELERY_CONCURRENCY} --max-tasks-per-child=1 -n worker-ros2@%h"]
