FROM ros:noetic-ros-base@sha256:72b8bc59035dc0a5b8e07aae28c16caa84192971d72d207c72ed734fb1d5e97d

SHELL ["/bin/bash", "-c"]

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3-pip \
        python3-rospy \
        python3-rostopic \
        python3-rosservice \
        python3-rosparam \
        python3-genpy \
        ros-noetic-tf2-msgs \
        ros-noetic-tf2-ros \
        ros-noetic-tf2-geometry-msgs \
        ros-noetic-sensor-msgs \
        ros-noetic-nav-msgs \
        ros-noetic-diagnostic-msgs \
        ros-noetic-std-srvs \
        ros-noetic-ackermann-msgs \
        ros-noetic-control-msgs \
        ros-noetic-mavros-msgs \
        tcpdump \
        iputils-ping \
        net-tools \
        iproute2 \
        curl \
        tini \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*

RUN echo "source /opt/ros/noetic/setup.bash" >> /root/.bashrc

COPY ros1/requirements.txt ros1/constraints.txt /tmp/
RUN pip3 install --no-deps -r /tmp/constraints.txt \
    && pip3 install --no-deps -r /tmp/requirements.txt -c /tmp/constraints.txt \
    && pip3 check \
    && rm /tmp/requirements.txt /tmp/constraints.txt

COPY shared/ /opt/rosario_shared/
RUN pip3 install /opt/rosario_shared/

COPY ros1/ /app
WORKDIR /app
RUN pip3 install -e . && pip3 check

# Query this worker by name so another worker's pong cannot mask a failure.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD bash -c "source /opt/ros/noetic/setup.bash && celery -A celery_worker inspect ping --timeout=5 --destination=worker-ros1@$(hostname) 2>/dev/null | grep -q pong" || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
# CELERY_CONCURRENCY and CELERY_LOGLEVEL configurable through env (docker-compose).
# --max-tasks-per-child=1: rospy.init_node() cannot be called twice in the same
# Python process. Recycling after each task guarantees a clean slate for the
# next ROS1 module, at the cost of extra process-start overhead per task.
ENV CELERY_CONCURRENCY=8 \
    CELERY_LOGLEVEL=info
CMD ["bash", "-lc", "source /opt/ros/noetic/setup.bash && exec celery -A celery_worker worker --queues=ros1,default --loglevel=${CELERY_LOGLEVEL} --concurrency=${CELERY_CONCURRENCY} --max-tasks-per-child=1 -n worker-ros1@%h"]
